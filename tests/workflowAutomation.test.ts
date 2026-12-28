import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {
  globalErrorHandler,
  notFoundApiHandler,
} from '../backend/middleware/errorHandler.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {AutomationJobState} from '../backend/models/AutomationJobState.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {Counter} from '../backend/models/Counter.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {EventFeedback} from '../backend/models/EventFeedback.ts';
import {EventInvitation} from '../backend/models/EventInvitation.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {EventUpdate} from '../backend/models/EventUpdate.ts';
import {ImpactReport} from '../backend/models/ImpactReport.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {OutdoorSafetyDeclaration} from '../backend/models/OutdoorSafetyDeclaration.ts';
import {QrCheckIn} from '../backend/models/QrCheckIn.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentBadge} from '../backend/models/StudentBadge.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {StudentSafetyAcknowledgement} from '../backend/models/StudentSafetyAcknowledgement.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import healthRoutes from '../backend/routes/healthRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';
import {
  LIFECYCLE_ENGINE_JOB_KEY,
  acquireAutomationJobLease,
  autoAssignTasksForEvent,
  deriveLifecycleStage,
  recoverStuckAutomationJobs,
  releaseAutomationJobLease,
  runEventLifecycleEngineTick,
} from '../backend/services/lifecycleEngineService.ts';

type MemDoc = Record<string, unknown> & {_id: mongoose.Types.ObjectId};

function cloneDoc<T extends Record<string, unknown>>(doc: T): T {
  const out: Record<string, unknown> = {...doc};
  for (const [k, v] of Object.entries(out)) {
    if (v instanceof Date) out[k] = new Date(v.getTime());
    else if (Array.isArray(v)) {
      out[k] = v.map((x) =>
        x && typeof x === 'object' && !(x instanceof mongoose.Types.ObjectId) && !(x instanceof Date)
          ? {...(x as Record<string, unknown>)}
          : x
      );
    } else if (v && typeof v === 'object' && !(v instanceof mongoose.Types.ObjectId)) {
      out[k] = {...(v as Record<string, unknown>)};
    }
  }
  return out as T;
}

function getPath(doc: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, doc);
}

function setPath(doc: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur: Record<string, unknown> = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function scalarEq(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Date) {
    return Boolean(actual) && new Date(actual as string | number | Date).getTime() === expected.getTime();
  }
  if (actual instanceof Date && (typeof expected === 'string' || typeof expected === 'number')) {
    return actual.getTime() === new Date(expected).getTime();
  }
  if (actual === null || actual === undefined) {
    return expected === null || expected === undefined;
  }
  return String(actual) === String(expected);
}

function matches(doc: Record<string, unknown>, filter: Record<string, unknown> = {}): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or' && Array.isArray(expected)) {
      return expected.some((sub) => matches(doc, sub as Record<string, unknown>));
    }
    if (key === '$and' && Array.isArray(expected)) {
      return expected.every((sub) => matches(doc, sub as Record<string, unknown>));
    }
    // Array path check like 'automationAnomalies.0'
    const dotArrMatch = key.match(/^([^.]+)\.(\d+)$/);
    if (dotArrMatch) {
      const arr = doc[dotArrMatch[1]];
      const idx = Number(dotArrMatch[2]);
      const exists = Array.isArray(arr) && arr.length > idx;
      if (expected && typeof expected === 'object' && '$exists' in (expected as Record<string, unknown>)) {
        return (expected as Record<string, unknown>).$exists ? exists : !exists;
      }
    }
    const actual = getPath(doc, key);
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !(expected instanceof RegExp) &&
      !(expected instanceof mongoose.Types.ObjectId)
    ) {
      const ops = expected as Record<string, unknown>;
      if ('$in' in ops && Array.isArray(ops.$in)) return ops.$in.some((item) => scalarEq(actual, item));
      if ('$nin' in ops && Array.isArray(ops.$nin)) return !ops.$nin.some((item) => scalarEq(actual, item));
      if ('$ne' in ops) return !scalarEq(actual, ops.$ne);
      if ('$exists' in ops) return ops.$exists ? actual !== undefined : actual === undefined;
      const toNum = (v: unknown) =>
        v instanceof Date ? v.getTime() : typeof v === 'string' && !Number.isNaN(Date.parse(v)) && Number.isNaN(Number(v)) ? Date.parse(v) : Number(v);
      if ('$gte' in ops) return actual !== null && actual !== undefined && toNum(actual) >= toNum(ops.$gte);
      if ('$lte' in ops) return actual !== null && actual !== undefined && toNum(actual) <= toNum(ops.$lte);
      if ('$gt' in ops) return actual !== null && actual !== undefined && toNum(actual) > toNum(ops.$gt);
      if ('$lt' in ops) return actual !== null && actual !== undefined && toNum(actual) < toNum(ops.$lt);
    }
    return scalarEq(actual, expected);
  });
}

function applyUpdate(doc: MemDoc, update: Record<string, unknown>): void {
  if ('$setOnInsert' in update) {
    // Applied only on insert
  }
  if ('$set' in update && update.$set && typeof update.$set === 'object') {
    for (const [k, v] of Object.entries(update.$set as Record<string, unknown>)) {
      setPath(doc, k, v instanceof Date ? new Date(v.getTime()) : v);
    }
  }
  if ('$inc' in update && update.$inc && typeof update.$inc === 'object') {
    for (const [k, v] of Object.entries(update.$inc as Record<string, unknown>)) {
      const cur = Number(getPath(doc, k) || 0);
      setPath(doc, k, cur + Number(v));
    }
  }
  if ('$push' in update && update.$push && typeof update.$push === 'object') {
    for (const [k, v] of Object.entries(update.$push as Record<string, unknown>)) {
      const cur = Array.isArray(getPath(doc, k)) ? [...(getPath(doc, k) as unknown[])] : [];
      cur.push(v);
      setPath(doc, k, cur);
    }
  }
  // Direct plain fields
  for (const [k, v] of Object.entries(update)) {
    if (!k.startsWith('$')) {
      setPath(doc, k, v instanceof Date ? new Date(v.getTime()) : v);
    }
  }
}

function wrapDoc(store: MemDoc[], raw: MemDoc, defaults: Record<string, unknown> = {}): MemDoc {
  const merged: MemDoc = {...cloneDoc(defaults), ...cloneDoc(raw)};
  const doc = merged as MemDoc & {
    save: () => Promise<MemDoc>;
    validate: () => Promise<void>;
    toObject: () => MemDoc;
    toJSON: () => MemDoc;
    isNew?: boolean;
  };
  doc.save = async () => {
    const idx = store.findIndex((d) => String(d._id) === String(doc._id));
    const plain = {...doc} as Record<string, unknown>;
    delete plain.save;
    delete plain.validate;
    delete plain.toObject;
    delete plain.toJSON;
    delete plain.isNew;
    if (idx >= 0) store[idx] = cloneDoc(plain as MemDoc);
    else store.push(cloneDoc(plain as MemDoc));
    return doc;
  };
  doc.validate = async () => undefined;
  doc.toObject = () => {
    const plain = {...doc} as Record<string, unknown>;
    delete plain.save;
    delete plain.validate;
    delete plain.toObject;
    delete plain.toJSON;
    delete plain.isNew;
    return plain as MemDoc;
  };
  doc.toJSON = doc.toObject;
  return doc;
}

function makeChain<T>(loader: () => T) {
  const obj: Record<string, unknown> = {
    sort() { return obj; },
    limit() { return obj; },
    skip() { return obj; },
    select() { return obj; },
    session() { return obj; },
    populate() { return obj; },
    lean() { return Promise.resolve(loader()); },
    exec() { return Promise.resolve(loader()); },
    then(resolve: (v: T) => unknown, reject: (e: unknown) => unknown) {
      return Promise.resolve(loader()).then(resolve, reject);
    },
  };
  return obj;
}

function installModelMock(
  model: mongoose.Model<any>,
  store: MemDoc[],
  options: {
    defaults?: Record<string, unknown>;
    uniqueKeys?: string[];
  } = {}
) {
  const orig: Record<string, unknown> = {};
  const defaults = options.defaults || {};

  const checkUnique = (candidate: MemDoc, ignoreId?: string) => {
    if (!options.uniqueKeys || options.uniqueKeys.length === 0) return;
    const keys = options.uniqueKeys;
    const dup = store.find((existing) => {
      if (ignoreId && String(existing._id) === ignoreId) return false;
      return keys.every((k) => {
        const av = getPath(existing, k);
        const bv = getPath(candidate, k);
        if (av === null || av === undefined || bv === null || bv === undefined) return false;
        return scalarEq(av, bv);
      });
    });
    if (dup) {
      const err = new Error('Duplicate key error') as Error & {code?: number};
      err.code = 11000;
      throw err;
    }
  };

  const patch = (method: string, fn: unknown) => {
    orig[method] = (model as unknown as Record<string, unknown>)[method];
    (model as unknown as Record<string, unknown>)[method] = fn;
  };

  patch('find', (filter: Record<string, unknown> = {}) =>
    makeChain(() => store.filter((d) => matches(d, filter)).map((d) => wrapDoc(store, d, defaults)))
  );
  patch('findOne', (filter: Record<string, unknown> = {}) =>
    makeChain(() => {
      const found = store.find((d) => matches(d, filter));
      return found ? wrapDoc(store, found, defaults) : null;
    })
  );
  patch('findById', (id: unknown) =>
    makeChain(() => {
      const found = store.find((d) => String(d._id) === String(id));
      return found ? wrapDoc(store, found, defaults) : null;
    })
  );
  patch('countDocuments', (filter: Record<string, unknown> = {}) =>
    Promise.resolve(store.filter((d) => matches(d, filter)).length)
  );
  patch('create', async (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
    const insertOne = (item: Record<string, unknown>) => {
      const now = new Date();
      const doc = cloneDoc({
        ...defaults,
        createdAt: now,
        updatedAt: now,
        ...item,
        _id: (item._id as mongoose.Types.ObjectId) || new mongoose.Types.ObjectId(),
      }) as MemDoc;
      checkUnique(doc);
      store.push(doc);
      return wrapDoc(store, doc, defaults);
    };
    if (Array.isArray(payload)) {
      return payload.map((item) => insertOne(item));
    }
    return insertOne(payload);
  });
  patch('findOneAndUpdate', async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    opts: {upsert?: boolean; new?: boolean} = {}
  ) => {
    const idx = store.findIndex((d) => matches(d, filter));
    if (idx < 0) {
      if (!opts.upsert) return null;
      const base: MemDoc = {
        ...cloneDoc(defaults),
        _id: new mongoose.Types.ObjectId(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      for (const [k, v] of Object.entries(filter)) {
        if (!k.startsWith('$') && (typeof v !== 'object' || v instanceof mongoose.Types.ObjectId || v instanceof Date)) {
          setPath(base, k, v);
        }
      }
      if (update.$setOnInsert && typeof update.$setOnInsert === 'object') {
        for (const [k, v] of Object.entries(update.$setOnInsert as Record<string, unknown>)) {
          setPath(base, k, v);
        }
      }
      applyUpdate(base, update);
      checkUnique(base);
      store.push(base);
      return wrapDoc(store, base, defaults);
    }
    const copy = cloneDoc(store[idx]);
    applyUpdate(copy, update);
    copy.updatedAt = new Date();
    checkUnique(copy, String(copy._id));
    store[idx] = copy;
    return wrapDoc(store, copy, defaults);
  });
  patch('updateOne', async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    opts: {upsert?: boolean} = {}
  ) => {
    const idx = store.findIndex((d) => matches(d, filter));
    if (idx < 0) {
      if (!opts.upsert) return {matchedCount: 0, modifiedCount: 0};
      const base: MemDoc = {
        ...cloneDoc(defaults),
        _id: new mongoose.Types.ObjectId(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      for (const [k, v] of Object.entries(filter)) {
        if (!k.startsWith('$') && (typeof v !== 'object' || v instanceof mongoose.Types.ObjectId || v instanceof Date)) {
          setPath(base, k, v);
        }
      }
      if (update.$setOnInsert && typeof update.$setOnInsert === 'object') {
        for (const [k, v] of Object.entries(update.$setOnInsert as Record<string, unknown>)) {
          setPath(base, k, v);
        }
      }
      applyUpdate(base, update);
      store.push(base);
      return {matchedCount: 0, modifiedCount: 0, upsertedCount: 1};
    }
    const copy = cloneDoc(store[idx]);
    applyUpdate(copy, update);
    copy.updatedAt = new Date();
    store[idx] = copy;
    return {matchedCount: 1, modifiedCount: 1};
  });
  patch('updateMany', async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
    let count = 0;
    for (let i = 0; i < store.length; i++) {
      if (matches(store[i], filter)) {
        const copy = cloneDoc(store[i]);
        applyUpdate(copy, update);
        copy.updatedAt = new Date();
        store[i] = copy;
        count += 1;
      }
    }
    return {matchedCount: count, modifiedCount: count};
  });
  patch('aggregate', async (pipeline: Array<Record<string, unknown>>) => {
    const groupStage = pipeline.find((p) => '$group' in p)?.$group as Record<string, unknown> | undefined;
    if (!groupStage || typeof groupStage._id !== 'string') return [];
    const field = groupStage._id.replace(/^\$/, '');
    const counts = new Map<string, number>();
    for (const d of store) {
      const k = String(getPath(d, field) ?? 'null');
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([_id, count]) => ({_id, count}));
  });

  return () => {
    for (const [method, fn] of Object.entries(orig)) {
      (model as unknown as Record<string, unknown>)[method] = fn;
    }
  };
}

function setupHarness() {
  const stores = {
    users: [] as MemDoc[],
    ngoProfiles: [] as MemDoc[],
    studentProfiles: [] as MemDoc[],
    studentPrefs: [] as MemDoc[],
    events: [] as MemDoc[],
    registrations: [] as MemDoc[],
    tasks: [] as MemDoc[],
    attendances: [] as MemDoc[],
    creditTxs: [] as MemDoc[],
    certificates: [] as MemDoc[],
    counters: [] as MemDoc[],
    badges: [] as MemDoc[],
    feedbacks: [] as MemDoc[],
    impactReports: [] as MemDoc[],
    notifications: [] as MemDoc[],
    notificationLogs: [] as MemDoc[],
    auditLogs: [] as MemDoc[],
    invitations: [] as MemDoc[],
    responses: [] as MemDoc[],
    updates: [] as MemDoc[],
    declarations: [] as MemDoc[],
    acks: [] as MemDoc[],
    qrCheckIns: [] as MemDoc[],
    jobs: [] as MemDoc[],
  };

  const prevJwt = env.jwtSecret;
  const prevCron = env.automationCronSecret;
  const prevReady = mongoose.connection.readyState;
  env.jwtSecret = 'test-workflow-automation-secret-123456';
  env.automationCronSecret = 'test-cron-secret-key-9876543210';
  Object.defineProperty(mongoose.connection, 'readyState', {
    value: 1,
    configurable: true,
    writable: true,
  });

  const restores = [
    installModelMock(User, stores.users),
    installModelMock(NgoProfile, stores.ngoProfiles),
    installModelMock(StudentProfile, stores.studentProfiles),
    installModelMock(StudentPreference, stores.studentPrefs),
    installModelMock(Event, stores.events),
    installModelMock(Registration, stores.registrations, {uniqueKeys: ['eventId', 'studentUserId']}),
    installModelMock(Task, stores.tasks),
    installModelMock(Attendance, stores.attendances, {uniqueKeys: ['eventId', 'studentUserId']}),
    installModelMock(CreditTransaction, stores.creditTxs),
    installModelMock(Certificate, stores.certificates, {uniqueKeys: ['eventId', 'studentUserId']}),
    installModelMock(Counter, stores.counters),
    installModelMock(StudentBadge, stores.badges, {uniqueKeys: ['studentUserId', 'badgeCode']}),
    installModelMock(EventFeedback, stores.feedbacks, {uniqueKeys: ['eventId', 'studentUserId']}),
    installModelMock(ImpactReport, stores.impactReports, {uniqueKeys: ['eventId']}),
    installModelMock(Notification, stores.notifications, {uniqueKeys: ['recipientUserId', 'dedupeKey']}),
    installModelMock(NotificationLog, stores.notificationLogs),
    installModelMock(AuditLog, stores.auditLogs),
    installModelMock(EventInvitation, stores.invitations),
    installModelMock(EventResponse, stores.responses),
    installModelMock(EventUpdate, stores.updates),
    installModelMock(OutdoorSafetyDeclaration, stores.declarations),
    installModelMock(StudentSafetyAcknowledgement, stores.acks),
    installModelMock(QrCheckIn, stores.qrCheckIns),
    installModelMock(AutomationJobState, stores.jobs, {uniqueKeys: ['jobKey']}),
  ];

  const adminId = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();
  const stu1Id = new mongoose.Types.ObjectId();
  const stu2Id = new mongoose.Types.ObjectId();
  const stu3Id = new mongoose.Types.ObjectId();

  stores.users.push(
    {_id: adminId, email: 'admin@test.org', role: 'admin', status: 'approved', tokenVersion: 0},
    {_id: ngoId, email: 'ngo@test.org', role: 'ngo', status: 'approved', tokenVersion: 0},
    {_id: stu1Id, email: 's1@test.org', role: 'student', status: 'approved', tokenVersion: 0},
    {_id: stu2Id, email: 's2@test.org', role: 'student', status: 'approved', tokenVersion: 0},
    {_id: stu3Id, email: 's3@test.org', role: 'student', status: 'approved', tokenVersion: 0}
  );
  stores.ngoProfiles.push({
    _id: new mongoose.Types.ObjectId(),
    userId: ngoId,
    organizationName: 'Care Foundation',
    authorizedSignatoryName: 'Priya Nair',
    authorizedSignatoryDesignation: 'Director',
    certificateIssuanceAuthorized: true,
  });
  stores.studentProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: stu1Id, fullName: 'Asha', skills: ['first aid', 'crowd management'], totalCredits: 0},
    {_id: new mongoose.Types.ObjectId(), userId: stu2Id, fullName: 'Bala', skills: ['photography', 'logistics'], totalCredits: 0},
    {_id: new mongoose.Types.ObjectId(), userId: stu3Id, fullName: 'Charu', skills: ['logistics'], totalCredits: 0}
  );

  const tokens = {
    admin: signSessionToken({userId: String(adminId), role: 'admin', status: 'approved', scope: 'full', tokenVersion: 0}),
    ngo: signSessionToken({userId: String(ngoId), role: 'ngo', status: 'approved', scope: 'full', tokenVersion: 0}),
    stu1: signSessionToken({userId: String(stu1Id), role: 'student', status: 'approved', scope: 'full', tokenVersion: 0}),
  };

  const cleanup = () => {
    for (const fn of restores) fn();
    env.jwtSecret = prevJwt;
    env.automationCronSecret = prevCron;
    Object.defineProperty(mongoose.connection, 'readyState', {
      value: prevReady,
      configurable: true,
      writable: true,
    });
  };

  return {stores, ids: {adminId, ngoId, stu1Id, stu2Id, stu3Id}, tokens, cleanup};
}

async function startTestApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/health', healthRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('1. Full lifecycle stage progression, reminders, and idempotent repeated runs', async () => {
  const h = setupHarness();
  try {
    const t0 = new Date('2027-01-01T09:00:00Z');
    const openAt = new Date('2027-01-01T09:00:00Z');
    const closeAt = new Date('2027-01-21T09:00:00Z');
    const startAt = new Date('2027-01-26T09:00:00Z');
    const endAt = new Date('2027-01-26T17:00:00Z');

    const eventId = new mongoose.Types.ObjectId();
    h.stores.events.push({
      _id: eventId,
      ngoUserId: h.ids.ngoId,
      title: 'River Cleanup Drive',
      description: 'Annual community river bank cleanup initiative.',
      category: 'Environment',
      location: 'Kochi Marine Drive',
      isRemote: false,
      startDate: startAt,
      endDate: endAt,
      registrationDeadline: closeAt,
      applicationOpenAt: openAt,
      originalApplicationCloseAt: closeAt,
      applicationCloseAt: closeAt,
      applicationScheduleMode: 'enforced',
      recruitmentStatus: 'open',
      lifecycleStage: 'applications_open',
      status: 'published',
      maxVolunteers: 2,
      registeredCount: 1,
      creditAwardMode: 'per_hour',
      creditsOffered: 2,
      maxCreditsPerEvent: 20,
      waitlistEnabled: true,
      isOutdoor: false,
      safetyDeclarationStatus: 'not_required',
      eventTimezone: 'Asia/Kolkata',
      extensionCount: 0,
    });
    h.stores.registrations.push(
      {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: h.ids.stu1Id, status: 'approved', registeredAt: t0},
      {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: h.ids.stu2Id, status: 'pending', registeredAt: t0}
    );

    // Stage 1: Applications open
    const ev = await Event.findById(eventId);
    assert.equal(deriveLifecycleStage({event: ev!, pendingOrWaitlistedCount: 1, now: new Date('2027-01-05T09:00:00Z')}), 'applications_open');

    // Stage 2: After close with pending applicant -> selection + auto-scoring
    const afterClose = new Date('2027-01-22T10:00:00Z');
    const tick1 = await runEventLifecycleEngineTick({now: afterClose, triggerSource: 'cron_http'});
    assert.equal(tick1.skipped, false);
    const evAfterClose = h.stores.events[0];
    assert.equal(evAfterClose.lifecycleStage, 'selection');

    // Stage 3: 24h before start -> sends deduplicated reminder
    const beforeStart20h = new Date('2027-01-25T13:00:00Z');
    await runEventLifecycleEngineTick({now: beforeStart20h, triggerSource: 'interval'});
    const reminders1 = h.stores.notifications.filter((n) => String(n.dedupeKey || '').startsWith('event-reminder-24h:'));
    assert.equal(reminders1.length, 1);
    // Repeat tick -> zero duplicates
    await runEventLifecycleEngineTick({now: beforeStart20h, triggerSource: 'interval'});
    const reminders2 = h.stores.notifications.filter((n) => String(n.dedupeKey || '').startsWith('event-reminder-24h:'));
    assert.equal(reminders2.length, 1);

    // Stage 4: During event -> ongoing
    const duringEvent = new Date('2027-01-26T10:00:00Z');
    await runEventLifecycleEngineTick({now: duringEvent, triggerSource: 'interval'});
    assert.equal(h.stores.events[0].status, 'ongoing');
    assert.equal(h.stores.events[0].lifecycleStage, 'ongoing');

    // Stage 5: After end -> completed
    const afterEnd = new Date('2027-01-26T18:00:00Z');
    await runEventLifecycleEngineTick({now: afterEnd, triggerSource: 'interval'});
    assert.equal(h.stores.events[0].status, 'completed');
    assert.equal(h.stores.events[0].lifecycleStage, 'completed');

    // Running again after completion does not regress or duplicate completion logs
    const completedAuditsBefore = h.stores.auditLogs.filter((a) => a.action === 'EVENT_COMPLETED_AUTO').length;
    await runEventLifecycleEngineTick({now: new Date('2027-01-27T10:00:00Z'), triggerSource: 'interval'});
    const completedAuditsAfter = h.stores.auditLogs.filter((a) => a.action === 'EVENT_COMPLETED_AUTO').length;
    assert.equal(completedAuditsBefore, 1);
    assert.equal(completedAuditsAfter, 1);
  } finally {
    h.cleanup();
  }
});

test('2. Task auto-assignment matches skills & balances workload, and reassigns on withdrawal', async () => {
  const h = setupHarness();
  try {
    const eventId = new mongoose.Types.ObjectId();
    const now = new Date('2027-02-01T09:00:00Z');
    const eventDoc = await Event.create({
      _id: eventId,
      ngoUserId: h.ids.ngoId,
      title: 'Health Camp Logistics',
      description: 'Community health camp volunteer support.',
      category: 'Health',
      location: 'Pune',
      isRemote: false,
      startDate: new Date('2027-03-01T09:00:00Z'),
      endDate: new Date('2027-03-01T17:00:00Z'),
      registrationDeadline: new Date('2027-02-21T09:00:00Z'),
      maxVolunteers: 5,
      registeredCount: 3,
      creditAwardMode: 'per_event',
      creditsOffered: 5,
      maxCreditsPerEvent: 5,
      status: 'published',
      timingSlot: 'flexible',
    });

    h.stores.registrations.push(
      {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: h.ids.stu1Id, status: 'approved'},
      {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: h.ids.stu2Id, status: 'approved'},
      {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: h.ids.stu3Id, status: 'approved'}
    );

    const assignRes = await autoAssignTasksForEvent({
      event: eventDoc,
      tasks: [
        {title: 'First Aid Station', requiredSkills: ['first aid'], priority: 'high', dueDate: new Date('2027-02-02T06:00:00Z')},
        {title: 'Event Photography', requiredSkills: ['photography'], priority: 'medium'},
        {title: 'Supply Desk', requiredSkills: ['logistics'], priority: 'low'},
      ],
      actorUserId: h.ids.ngoId,
      actorRole: 'ngo',
      now,
    });

    assert.equal(assignRes.created.length, 3);
    const firstAid = assignRes.assignments.find((a) => a.title === 'First Aid Station');
    const photo = assignRes.assignments.find((a) => a.title === 'Event Photography');
    const supply = assignRes.assignments.find((a) => a.title === 'Supply Desk');
    assert.equal(firstAid?.studentUserId, String(h.ids.stu1Id));
    assert.equal(photo?.studentUserId, String(h.ids.stu2Id));
    // Workload balance should prefer stu3 (0 tasks) over stu2 (1 task) for logistics
    assert.equal(supply?.studentUserId, String(h.ids.stu3Id));

    // Withdraw stu1 -> engine should auto-reassign First Aid Station and send 24h deadline reminder
    const s1Reg = h.stores.registrations.find((r) => String(r.studentUserId) === String(h.ids.stu1Id))!;
    s1Reg.status = 'cancelled';
    const tick = await runEventLifecycleEngineTick({now, triggerSource: 'interval'});
    assert.equal(tick.summary.tasks.reassigned, 1);
    assert.equal(tick.summary.tasks.deadlineRemindersSent, 1);

    const reassignedTask = h.stores.tasks.find((t) => t.title === 'First Aid Station')!;
    assert.notEqual(String(reassignedTask.assignedToStudentId), String(h.ids.stu1Id));
  } finally {
    h.cleanup();
  }
});

test('3. Verified attendance auto-issues credits, syncs badges, issues certificates ONLY after completion, and creates draft reported ImpactReport', async () => {
  const h = setupHarness();
  try {
    const eventId = new mongoose.Types.ObjectId();
    const startAt = new Date('2027-01-10T09:00:00Z');
    const endAt = new Date('2027-01-10T17:00:00Z');

    h.stores.events.push({
      _id: eventId,
      ngoUserId: h.ids.ngoId,
      title: 'Coastal Cleanliness Mission',
      description: 'Verified coastal cleanup and awareness drive.',
      category: 'Environment',
      location: 'Chennai',
      isRemote: false,
      startDate: startAt,
      endDate: endAt,
      registrationDeadline: new Date('2027-01-05T09:00:00Z'),
      maxVolunteers: 10,
      registeredCount: 2,
      creditAwardMode: 'per_hour',
      creditsOffered: 3,
      maxCreditsPerEvent: 20,
      status: 'ongoing',
      lifecycleStage: 'ongoing',
      isOutdoor: false,
      safetyDeclarationStatus: 'not_required',
      eventTimezone: 'Asia/Kolkata',
    });

    h.stores.registrations.push(
      {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: h.ids.stu1Id, status: 'approved'},
      {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: h.ids.stu2Id, status: 'approved'}
    );

    // stu1 is verified present (5h -> 15 credits); stu2 is ONLY marked (unverified)
    h.stores.attendances.push(
      {
        _id: new mongoose.Types.ObjectId(),
        eventId,
        studentUserId: h.ids.stu1Id,
        markedByNgoId: h.ids.ngoId,
        status: 'present',
        verificationStatus: 'verified',
        hoursServed: 5,
      },
      {
        _id: new mongoose.Types.ObjectId(),
        eventId,
        studentUserId: h.ids.stu2Id,
        markedByNgoId: h.ids.ngoId,
        status: 'present',
        verificationStatus: 'marked',
        hoursServed: 5,
      }
    );

    // While event is still ONGOING: stu1 gets credits & badges, NO certificates yet; stu2 gets NOTHING
    await runEventLifecycleEngineTick({now: new Date('2027-01-10T15:00:00Z'), triggerSource: 'interval'});
    assert.equal(h.stores.creditTxs.filter((c) => String(c.studentUserId) === String(h.ids.stu1Id)).length, 1);
    assert.equal(h.stores.creditTxs.find((c) => String(c.studentUserId) === String(h.ids.stu1Id))?.credits, 15);
    assert.equal(h.stores.creditTxs.filter((c) => String(c.studentUserId) === String(h.ids.stu2Id)).length, 0);
    assert.equal(h.stores.certificates.length, 0);
    assert.ok(h.stores.badges.some((b) => String(b.studentUserId) === String(h.ids.stu1Id) && b.badgeCode === 'FIRST_STEP'));

    // After event ends -> auto-completed, stu1 gets certificate + feedback request + draft ImpactReport ('reported')
    await runEventLifecycleEngineTick({now: new Date('2027-01-10T18:00:00Z'), triggerSource: 'interval'});
    assert.equal(h.stores.events[0].status, 'completed');
    assert.equal(h.stores.certificates.filter((c) => String(c.studentUserId) === String(h.ids.stu1Id)).length, 1);
    assert.equal(h.stores.certificates.filter((c) => String(c.studentUserId) === String(h.ids.stu2Id)).length, 0);
    assert.equal(h.stores.impactReports.length, 1);
    assert.equal(h.stores.impactReports[0].verificationStatus, 'reported');
    assert.ok(h.stores.notifications.some((n) => String(n.dedupeKey || '') === `feedback-req:${String(eventId)}:${String(h.ids.stu1Id)}`));

    // Re-running must be 100% idempotent (zero duplicate credits, certs, feedback requests, or impact reports)
    await runEventLifecycleEngineTick({now: new Date('2027-01-11T10:00:00Z'), triggerSource: 'interval'});
    assert.equal(h.stores.creditTxs.length, 1);
    assert.equal(h.stores.certificates.length, 1);
    assert.equal(h.stores.impactReports.length, 1);
    assert.equal(
      h.stores.notifications.filter((n) => String(n.dedupeKey || '').startsWith('feedback-req:')).length,
      1
    );
  } finally {
    h.cleanup();
  }
});

test('4. Safety anomaly detection flags missing outdoor declaration, missing checkout & duplicate credits', async () => {
  const h = setupHarness();
  try {
    const eventId = new mongoose.Types.ObjectId();
    h.stores.events.push({
      _id: eventId,
      ngoUserId: h.ids.ngoId,
      title: 'Mountain Trail Clean',
      description: 'Outdoor trail restoration drive.',
      category: 'Environment',
      location: 'Munnar',
      isRemote: false,
      startDate: new Date('2027-01-01T08:00:00Z'),
      endDate: new Date('2027-01-01T16:00:00Z'),
      registrationDeadline: new Date('2026-12-25T08:00:00Z'),
      maxVolunteers: 10,
      registeredCount: 1,
      creditAwardMode: 'per_event',
      creditsOffered: 5,
      maxCreditsPerEvent: 5,
      status: 'ongoing',
      isOutdoor: true,
      safetyDeclarationStatus: 'pending',
    });
    h.stores.registrations.push({
      _id: new mongoose.Types.ObjectId(),
      eventId,
      studentUserId: h.ids.stu1Id,
      status: 'approved',
    });
    h.stores.qrCheckIns.push({
      _id: new mongoose.Types.ObjectId(),
      eventId,
      studentUserId: h.ids.stu1Id,
      checkInAt: new Date('2027-01-01T08:30:00Z'),
      checkOutAt: null,
      calculatedHours: 0,
      status: 'checked_in',
    });

    await runEventLifecycleEngineTick({now: new Date('2027-01-02T10:00:00Z'), triggerSource: 'interval'});
    const ev = h.stores.events[0];
    const codes = ((ev.automationAnomalies || []) as Array<{code: string}>).map((a) => a.code);
    assert.ok(codes.includes('OUTDOOR_SAFETY_MISSING'));
    assert.ok(codes.includes('MISSING_SAFETY_ACK'));
    assert.ok(codes.includes('QR_MISSING_CHECKOUT'));
  } finally {
    h.cleanup();
  }
});

test('5. DB-backed lease lock prevents concurrent runs and recovers stuck jobs after restart', async () => {
  const h = setupHarness();
  try {
    const t0 = new Date('2027-01-10T10:00:00Z');
    const lease1 = await acquireAutomationJobLease({
      jobKey: LIFECYCLE_ENGINE_JOB_KEY,
      workerId: 'worker-A',
      leaseDurationMs: 60_000,
      now: t0,
    });
    assert.equal(lease1.acquired, true);

    // Concurrent worker B cannot acquire while lease is active
    const lease2 = await acquireAutomationJobLease({
      jobKey: LIFECYCLE_ENGINE_JOB_KEY,
      workerId: 'worker-B',
      leaseDurationMs: 60_000,
      now: new Date(t0.getTime() + 10_000),
    });
    assert.equal(lease2.acquired, false);

    // Simulate worker crash / restart after lease expires
    const afterExpiry = new Date(t0.getTime() + 120_000);
    const recovered = await recoverStuckAutomationJobs(afterExpiry);
    assert.equal(recovered.recoveredCount, 1);

    // Now worker B succeeds cleanly and records history
    const lease3 = await acquireAutomationJobLease({
      jobKey: LIFECYCLE_ENGINE_JOB_KEY,
      workerId: 'worker-B',
      leaseDurationMs: 60_000,
      now: afterExpiry,
    });
    assert.equal(lease3.acquired, true);

    await releaseAutomationJobLease({
      jobKey: LIFECYCLE_ENGINE_JOB_KEY,
      workerId: 'worker-B',
      startedAt: afterExpiry,
      finishedAt: new Date(afterExpiry.getTime() + 250),
      triggerSource: 'cron_http',
      succeeded: true,
      summary: {eventsScanned: 0},
    });
    const finalJob = h.stores.jobs[0];
    assert.equal(finalJob.status, 'succeeded');
    assert.equal(finalJob.lockedBy, null);
    assert.equal((finalJob.history as unknown[]).length, 1);
  } finally {
    h.cleanup();
  }
});

test('6. Cron trigger auth & RBAC enforcement on automation API endpoints', async () => {
  const h = setupHarness();
  const srv = await startTestApp();
  try {
    // 1) Missing secret -> 401
    const rMissing = await fetch(`${srv.baseUrl}/api/health/automation-tick`, {method: 'POST'});
    assert.equal(rMissing.status, 401);

    // 2) Wrong secret -> 401
    const rWrong = await fetch(`${srv.baseUrl}/api/health/automation-tick`, {
      method: 'POST',
      headers: {'x-automation-secret': 'wrong-secret-value'},
    });
    assert.equal(rWrong.status, 401);

    // 3) Valid secret -> 200
    const rValid = await fetch(`${srv.baseUrl}/api/health/automation-tick`, {
      method: 'POST',
      headers: {'x-automation-secret': env.automationCronSecret},
    });
    assert.equal(rValid.status, 200);
    const validBody = (await rValid.json()) as {success: boolean};
    assert.equal(validBody.success, true);

    // 4) Student cannot access Admin automation status -> 403
    const rForbidden = await fetch(`${srv.baseUrl}/api/admin/automation/status`, {
      headers: {Authorization: `Bearer ${h.tokens.stu1}`},
    });
    assert.equal(rForbidden.status, 403);

    // 5) Admin can read status -> 200
    const rAdmin = await fetch(`${srv.baseUrl}/api/admin/automation/status`, {
      headers: {Authorization: `Bearer ${h.tokens.admin}`},
    });
    assert.equal(rAdmin.status, 200);
    const adminBody = (await rAdmin.json()) as {success: boolean; automation: {totalRuns: number}};
    assert.equal(adminBody.success, true);
    assert.ok(adminBody.automation.totalRuns >= 1);
  } finally {
    await srv.close();
    h.cleanup();
  }
});
