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
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {EventInvitation} from '../backend/models/EventInvitation.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {EventUpdate} from '../backend/models/EventUpdate.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {OutdoorSafetyDeclaration} from '../backend/models/OutdoorSafetyDeclaration.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {StudentSafetyAcknowledgement} from '../backend/models/StudentSafetyAcknowledgement.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import eventRoutes from '../backend/routes/eventRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';
import {runRecruitmentAutomationSweep} from '../backend/services/recruitmentService.ts';
import {
  OFFLINE_APPLICATION_WINDOW_DAYS,
  OFFLINE_EXTENSION_DAYS,
  OFFLINE_MIN_ADVANCE_DAYS,
  ONLINE_MIN_ADVANCE_DAYS,
  addCalendarDaysInTimezone,
  calendarDaysBetween,
  getCalendarDateKey,
  validateEventSchedulePolicy,
} from '../backend/utils/recruitmentTimeline.ts';

type MemDoc = Record<string, unknown> & {_id: mongoose.Types.ObjectId};

function cloneDoc<T extends Record<string, unknown>>(doc: T): T {
  const out: Record<string, unknown> = {...doc};
  for (const [k, v] of Object.entries(out)) {
    if (v instanceof Date) out[k] = new Date(v.getTime());
    else if (Array.isArray(v)) out[k] = v.map((x) => (x && typeof x === 'object' && !(x instanceof mongoose.Types.ObjectId) && !(x instanceof Date) ? {...(x as Record<string, unknown>)} : x));
    else if (v && typeof v === 'object' && !(v instanceof mongoose.Types.ObjectId)) out[k] = {...(v as Record<string, unknown>)};
  }
  return out as T;
}

function getPath(doc: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, doc);
}

function scalarEq(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Date) return Boolean(actual) && new Date(String(actual)).getTime() === expected.getTime();
  if (actual instanceof Date && typeof expected === 'string') return actual.getTime() === new Date(expected).getTime();
  return String(actual ?? '') === String(expected ?? '');
}

function matches(doc: Record<string, unknown>, filter: Record<string, unknown> = {}): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or' && Array.isArray(expected)) return expected.some((sub) => matches(doc, sub as Record<string, unknown>));
    if (key === '$and' && Array.isArray(expected)) return expected.every((sub) => matches(doc, sub as Record<string, unknown>));
    const actual = getPath(doc, key);
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !(expected instanceof RegExp) && !(expected instanceof mongoose.Types.ObjectId)) {
      const ops = expected as Record<string, unknown>;
      if ('$in' in ops && Array.isArray(ops.$in)) return ops.$in.some((item) => scalarEq(actual, item));
      if ('$nin' in ops && Array.isArray(ops.$nin)) return !ops.$nin.some((item) => scalarEq(actual, item));
      if ('$ne' in ops) return !scalarEq(actual, ops.$ne);
      if ('$exists' in ops) return ops.$exists ? actual !== undefined : actual === undefined;
      if ('$gte' in ops) return Number(actual) >= Number(ops.$gte);
      if ('$lte' in ops) return Number(actual) <= Number(ops.$lte);
      if ('$gt' in ops) return Number(actual) > Number(ops.$gt);
      if ('$lt' in ops) return Number(actual) < Number(ops.$lt);
    }
    return scalarEq(actual, expected);
  });
}

function wrapDoc(store: MemDoc[], raw: MemDoc): MemDoc {
  const doc = cloneDoc(raw) as MemDoc & {
    save: () => Promise<MemDoc>;
    validate: () => Promise<void>;
    toObject: () => MemDoc;
    toJSON: () => MemDoc;
  };
  doc.save = async () => {
    const idx = store.findIndex((d) => String(d._id) === String(doc._id));
    const plain = {...doc} as Record<string, unknown>;
    delete plain.save;
    delete plain.validate;
    delete plain.toObject;
    delete plain.toJSON;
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
    return plain as MemDoc;
  };
  doc.toJSON = doc.toObject;
  return doc;
}

function makeQuery(store: MemDoc[], filter: Record<string, unknown> = {}, single = false) {
  let leanMode = false;
  let limitVal = Infinity;
  let skipVal = 0;
  const exec = async () => {
    const matched = store.filter((d) => matches(d, filter));
    const sliced = matched.slice(skipVal, skipVal + (Number.isFinite(limitVal) ? limitVal : matched.length));
    if (single) return sliced[0] ? (leanMode ? cloneDoc(sliced[0]) : wrapDoc(store, sliced[0])) : null;
    return sliced.map((d) => (leanMode ? cloneDoc(d) : wrapDoc(store, d)));
  };
  const q = {
    select: () => q,
    sort: () => q,
    skip: (n: number) => { skipVal = n; return q; },
    limit: (n: number) => { limitVal = n; return q; },
    populate: () => q,
    lean: () => { leanMode = true; return q; },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => exec().then(res, rej),
    catch: (rej: (e: unknown) => unknown) => exec().catch(rej),
  };
  return q;
}

function patchModel(model: Record<string, unknown>, store: MemDoc[]) {
  const originals = new Map<string, unknown>();
  const set = (name: string, fn: unknown) => {
    originals.set(name, model[name]);
    model[name] = fn;
  };
  set('find', (filter: Record<string, unknown> = {}) => makeQuery(store, filter, false));
  set('findOne', (filter: Record<string, unknown> = {}) => makeQuery(store, filter, true));
  set('findById', (id: unknown) => makeQuery(store, {_id: id}, true));
  set('countDocuments', async (filter: Record<string, unknown> = {}) => store.filter((d) => matches(d, filter)).length);
  set('exists', async (filter: Record<string, unknown> = {}) => {
    const found = store.find((d) => matches(d, filter));
    return found ? {_id: found._id} : null;
  });
  set('create', async (doc: Record<string, unknown>) => {
    const now = new Date();
    const created: MemDoc = {
      ...doc,
      _id: (doc._id as mongoose.Types.ObjectId) || new mongoose.Types.ObjectId(),
      createdAt: doc.createdAt || now,
      updatedAt: doc.updatedAt || now,
    };
    store.push(cloneDoc(created));
    return wrapDoc(store, created);
  });
  set('findOneAndUpdate', async (filter: Record<string, unknown>, update: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
    let found = store.find((d) => matches(d, filter));
    if (!found && opts.upsert) {
      found = {_id: new mongoose.Types.ObjectId(), ...((update.$setOnInsert as Record<string, unknown>) || {})};
      store.push(found);
    }
    if (!found) return null;
    if (update.$set) Object.assign(found, update.$set);
    return wrapDoc(store, found);
  });
  return () => {
    for (const [k, v] of originals.entries()) model[k] = v;
  };
}

async function setupEnv() {
  const ngoId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();

  const stores = {
    users: [
      {_id: ngoId, name: 'Green Hands NGO', email: 'ngo@test.edu', role: 'ngo', status: 'approved', isVerified: true, mustChangePassword: false},
      {_id: studentId, name: 'Asha Student', email: 'student@test.edu', role: 'student', status: 'approved', isVerified: true, mustChangePassword: false},
      {_id: adminId, name: 'Platform Admin', email: 'admin@test.edu', role: 'admin', status: 'approved', isVerified: true, mustChangePassword: false},
    ] as MemDoc[],
    ngoProfiles: [{_id: new mongoose.Types.ObjectId(), userId: ngoId, organizationName: 'Green Hands', city: 'Hyderabad', verificationStatus: 'verified'}] as MemDoc[],
    studentProfiles: [{_id: new mongoose.Types.ObjectId(), userId: studentId, fullName: 'Asha Student', institution: 'Test University', department: 'CS', yearOfStudy: '3', skills: ['First Aid']}] as MemDoc[],
    events: [] as MemDoc[],
    registrations: [] as MemDoc[],
    notifications: [] as MemDoc[],
    notificationLogs: [] as MemDoc[],
    auditLogs: [] as MemDoc[],
    eventUpdates: [] as MemDoc[],
    invitations: [] as MemDoc[],
    responses: [] as MemDoc[],
    preferences: [] as MemDoc[],
    safetyDecls: [] as MemDoc[],
    safetyAcks: [] as MemDoc[],
    attendances: [] as MemDoc[],
    tasks: [] as MemDoc[],
    credits: [] as MemDoc[],
  };

  const restores = [
    patchModel(User as unknown as Record<string, unknown>, stores.users),
    patchModel(NgoProfile as unknown as Record<string, unknown>, stores.ngoProfiles),
    patchModel(StudentProfile as unknown as Record<string, unknown>, stores.studentProfiles),
    patchModel(Event as unknown as Record<string, unknown>, stores.events),
    patchModel(Registration as unknown as Record<string, unknown>, stores.registrations),
    patchModel(Notification as unknown as Record<string, unknown>, stores.notifications),
    patchModel(NotificationLog as unknown as Record<string, unknown>, stores.notificationLogs),
    patchModel(AuditLog as unknown as Record<string, unknown>, stores.auditLogs),
    patchModel(EventUpdate as unknown as Record<string, unknown>, stores.eventUpdates),
    patchModel(EventInvitation as unknown as Record<string, unknown>, stores.invitations),
    patchModel(EventResponse as unknown as Record<string, unknown>, stores.responses),
    patchModel(StudentPreference as unknown as Record<string, unknown>, stores.preferences),
    patchModel(OutdoorSafetyDeclaration as unknown as Record<string, unknown>, stores.safetyDecls),
    patchModel(StudentSafetyAcknowledgement as unknown as Record<string, unknown>, stores.safetyAcks),
    patchModel(Attendance as unknown as Record<string, unknown>, stores.attendances),
    patchModel(Task as unknown as Record<string, unknown>, stores.tasks),
    patchModel(CreditTransaction as unknown as Record<string, unknown>, stores.credits),
  ];

  const origJwt = env.jwtSecret;
  env.jwtSecret = 'test-secret-strict-scheduling-1234567890';
  const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    get: () => 1,
  });

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/events', eventRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address() as {port: number};
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    stores,
    ids: {ngoId, studentId, adminId},
    tokens: {
      ngo: signSessionToken({userId: String(ngoId), role: 'ngo', scope: 'full', tokenVersion: 0}),
      student: signSessionToken({userId: String(studentId), role: 'student', scope: 'full', tokenVersion: 0}),
      admin: signSessionToken({userId: String(adminId), role: 'admin', scope: 'full', tokenVersion: 0}),
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
    restore: () => {
      env.jwtSecret = origJwt;
      if (origReadyState) {
        Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
      }
      restores.forEach((fn) => fn());
    },
  };
}

async function reqJson(baseUrl: string, path: string, opts: {method?: string; token?: string; body?: unknown} = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? {Authorization: `Bearer ${opts.token}`} : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = (await res.json()) as Record<string, unknown>;
  return {status: res.status, json};
}

function buildOffsetDate(base: Date, days: number, tz = 'Asia/Kolkata'): Date {
  return addCalendarDaysInTimezone(base, days, tz);
}

test('1-2. Offline events: exactly 25 calendar days accepted; 24 calendar days rejected (create & publish & legacy bypass blocked)', async () => {
  const fx = await setupEnv();
  try {
    const now = new Date();
    const tz = 'Asia/Kolkata';

    // Exactly 25 calendar days -> ACCEPTED & opens immediately with 20-day window
    const start25 = buildOffsetDate(now, 25, tz);
    const end25 = new Date(start25.getTime() + 4 * 3_600_000);
    const ok25 = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Offline 25d Exact',
        description: 'Published exactly 25 calendar days ahead.',
        category: 'Environment',
        sector: 'Environment',
        applicantCategory: 'both',
        location: 'Hyderabad',
        isRemote: false,
        eventTimezone: tz,
        applicationScheduleMode: 'legacy', // Attempt legacy bypass -> must be forced to enforced
        startDate: start25.toISOString(),
        endDate: end25.toISOString(),
        registrationDeadline: buildOffsetDate(now, 5, tz).toISOString(), // Ignored for offline; server sets +20 cal days
        maxVolunteers: 20,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(ok25.status, 201);
    const created = ok25.json.event as MemDoc;
    assert.equal(created.applicationScheduleMode, 'enforced');
    assert.ok(created.applicationOpenAt);
    assert.ok(created.originalApplicationCloseAt);
    assert.equal(created.extendedApplicationCloseAt, null);
    assert.equal(
      calendarDaysBetween(
        new Date(created.applicationOpenAt as string),
        new Date(created.originalApplicationCloseAt as string),
        tz
      ),
      OFFLINE_APPLICATION_WINDOW_DAYS
    );
    // Applications Opened notification sent
    assert.ok(fx.stores.notifications.some((n) => String(n.title).includes('Applications Opened')));

    // Exactly 24 calendar days -> REJECTED on publish and draft
    const start24 = buildOffsetDate(now, 24, tz);
    const end24 = new Date(start24.getTime() + 4 * 3_600_000);
    for (const status of ['published', 'draft'] as const) {
      const rej24 = await reqJson(fx.baseUrl, '/api/ngo/events', {
        method: 'POST',
        token: fx.tokens.ngo,
        body: {
          title: `Offline 24d ${status}`,
          description: 'Only 24 calendar days ahead.',
          category: 'Environment',
          sector: 'Environment',
          applicantCategory: 'both',
          location: 'Hyderabad',
          isRemote: false,
          eventTimezone: tz,
          applicationScheduleMode: 'legacy',
          startDate: start24.toISOString(),
          endDate: end24.toISOString(),
          registrationDeadline: buildOffsetDate(now, 10, tz).toISOString(),
          maxVolunteers: 20,
          creditAwardMode: 'per_event',
          creditsOffered: 5,
          maxCreditsPerEvent: 5,
          status,
        },
      });
      assert.equal(rej24.status, 400);
      assert.equal(rej24.json.code, 'OFFLINE_MIN_ADVANCE_REQUIRED');
    }

    // Old legacy draft with <25 calendar days cannot be published
    const legacyDraftId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: legacyDraftId,
      ngoUserId: fx.ids.ngoId,
      title: 'Old Legacy Offline Draft',
      description: 'Created before strict policy.',
      category: 'Education',
      sector: 'Education',
      applicantCategory: 'both',
      applicantCategoryDefaulted: false,
      location: 'Hyderabad',
      isRemote: false,
      eventTimezone: tz,
      applicationScheduleMode: 'legacy',
      status: 'draft',
      startDate: start24,
      endDate: end24,
      registrationDeadline: buildOffsetDate(now, 10, tz),
      maxVolunteers: 10,
      registeredCount: 0,
      extensionCount: 0,
    });
    const pubLegacyDraft = await reqJson(fx.baseUrl, `/api/ngo/events/${legacyDraftId}/publish`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {nextStatus: 'published'},
    });
    assert.equal(pubLegacyDraft.status, 400);
    assert.equal(pubLegacyDraft.json.code, 'OFFLINE_MIN_ADVANCE_REQUIRED');
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('3-5. Offline 20-day window, single 2-calendar-day extension accepted, 2nd & arbitrary extensions rejected', async () => {
  const fx = await setupEnv();
  try {
    const now = new Date();
    const tz = 'Asia/Kolkata';
    const start = buildOffsetDate(now, 26, tz);
    const end = new Date(start.getTime() + 4 * 3_600_000);

    const createdRes = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Window & Extension Test',
        description: 'Testing 20-day window and single 2-day extension.',
        category: 'Education',
        sector: 'Education',
        applicantCategory: 'both',
        location: 'Hyderabad',
        isRemote: false,
        eventTimezone: tz,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        registrationDeadline: buildOffsetDate(now, 20, tz).toISOString(),
        maxVolunteers: 15,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(createdRes.status, 201);
    const eventId = String((createdRes.json.event as MemDoc)._id);
    const origClose = new Date((createdRes.json.event as MemDoc).originalApplicationCloseAt as string);
    assert.equal(
      calendarDaysBetween(
        new Date((createdRes.json.event as MemDoc).applicationOpenAt as string),
        origClose,
        tz
      ),
      20
    );

    // Arbitrary deadline edit via PATCH /api/ngo/events/:id blocked
    const patchDeadline = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {registrationDeadline: buildOffsetDate(now, 24, tz).toISOString()},
    });
    assert.equal(patchDeadline.status, 400);
    assert.equal(patchDeadline.json.code, 'DEADLINE_LOCKED_BY_POLICY');

    // Arbitrary +4 day extension via PATCH /api/ngo/events/:id/deadline blocked
    const arbExt = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/deadline`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {registrationDeadline: buildOffsetDate(origClose, 4, tz).toISOString()},
    });
    assert.equal(arbExt.status, 400);
    assert.equal(arbExt.json.code, 'STRICT_EXTENSION_LIMIT');

    // Single 2-calendar-day extension ACCEPTED
    const ext1 = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/extend-two-days`, {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {reason: 'Insufficient applications; applying single 2-day extension.'},
    });
    assert.equal(ext1.status, 200);
    const evAfter1 = fx.stores.events.find((e) => String(e._id) === eventId)!;
    assert.equal(evAfter1.extensionCount, 1);
    assert.equal(new Date(evAfter1.originalApplicationCloseAt as Date).getTime(), origClose.getTime());
    const extClose = new Date(evAfter1.extendedApplicationCloseAt as Date);
    assert.equal(calendarDaysBetween(origClose, extClose, tz), OFFLINE_EXTENSION_DAYS);

    // EventUpdate recorded & AuditLog created
    assert.ok(fx.stores.eventUpdates.some((u) => u.changeType === 'deadline_extended'));
    assert.ok(fx.stores.auditLogs.some((a) => a.action === 'EVENT_TWO_DAY_EXTENSION_APPLIED'));

    // Second extension REJECTED on both endpoints
    const ext2a = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/extend-two-days`, {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {reason: 'Second attempt.'},
    });
    assert.equal(ext2a.status, 403);
    assert.equal(ext2a.json.code, 'EXTENSION_LIMIT_REACHED');

    const ext2b = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/deadline`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {registrationDeadline: buildOffsetDate(extClose, 1, tz).toISOString()},
    });
    assert.equal(ext2b.status, 403);
    assert.equal(ext2b.json.code, 'EXTENSION_LIMIT_REACHED');

    // Applications accepted after original close but within extended close?
    // Simulate closing by setting extended close in the past and running sweep -> notification fired
    evAfter1.extendedApplicationCloseAt = new Date(now.getTime() - 3_600_000);
    evAfter1.applicationCloseAt = new Date(now.getTime() - 3_600_000);
    evAfter1.registrationDeadline = new Date(now.getTime() - 3_600_000);
    const sweepRes = await runRecruitmentAutomationSweep(new Date());
    assert.ok(
      fx.stores.notifications.some((n) => String(n.title).includes('Applications Closed')),
      `Expected Applications Closed notification. sweep=${JSON.stringify(sweepRes)}, notifications=${JSON.stringify(fx.stores.notifications.map((n) => n.title))}, ev=${JSON.stringify({status: evAfter1.status, recruitmentStatus: evAfter1.recruitmentStatus, extClose: evAfter1.extendedApplicationCloseAt, appClose: evAfter1.applicationCloseAt, regClose: evAfter1.registrationDeadline})}`
    );
    const lateReg = await reqJson(fx.baseUrl, `/api/events/${eventId}/register`, {
      method: 'POST',
      token: fx.tokens.student,
      body: {motivationNote: 'Trying after final extended deadline.'},
    });
    assert.equal(lateReg.status, 400);
    assert.equal(lateReg.json.code, 'APPLICATIONS_CLOSED');
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('6-7. Online events: exactly 10 calendar days accepted; 9 calendar days rejected', async () => {
  const fx = await setupEnv();
  try {
    const now = new Date();
    const tz = 'Asia/Kolkata';

    // Exactly 10 calendar days -> ACCEPTED
    const start10 = buildOffsetDate(now, ONLINE_MIN_ADVANCE_DAYS, tz);
    const end10 = new Date(start10.getTime() + 2 * 3_600_000);
    const deadline10 = buildOffsetDate(now, 8, tz);
    const ok10 = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Online 10d Exact',
        description: 'Published exactly 10 calendar days ahead.',
        category: 'Education',
        sector: 'Education',
        applicantCategory: 'both',
        location: 'Online',
        isRemote: true,
        eventTimezone: tz,
        startDate: start10.toISOString(),
        endDate: end10.toISOString(),
        registrationDeadline: deadline10.toISOString(),
        maxVolunteers: 30,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(ok10.status, 201);
    assert.equal((ok10.json.event as MemDoc).applicationScheduleMode, 'enforced');

    // Exactly 9 calendar days -> REJECTED on publish
    const start9 = buildOffsetDate(now, 9, tz);
    const end9 = new Date(start9.getTime() + 2 * 3_600_000);
    const rej9 = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Online 9d Too Soon',
        description: 'Only 9 calendar days ahead.',
        category: 'Education',
        sector: 'Education',
        applicantCategory: 'both',
        location: 'Online',
        isRemote: true,
        eventTimezone: tz,
        startDate: start9.toISOString(),
        endDate: end9.toISOString(),
        registrationDeadline: buildOffsetDate(now, 5, tz).toISOString(),
        maxVolunteers: 30,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(rej9.status, 400);
    assert.equal(rej9.json.code, 'ONLINE_MIN_ADVANCE_REQUIRED');
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('8. Date changes and online/offline type changes cannot bypass scheduling restrictions', async () => {
  const fx = await setupEnv();
  try {
    const now = new Date();
    const tz = 'Asia/Kolkata';

    // Publish valid online event 12 days out
    const onlineStart = buildOffsetDate(now, 12, tz);
    const onlineRes = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Bypass Attempt Online',
        description: 'Trying to switch to offline or shorten startDate.',
        category: 'Education',
        sector: 'Education',
        applicantCategory: 'both',
        location: 'Online',
        isRemote: true,
        eventTimezone: tz,
        startDate: onlineStart.toISOString(),
        endDate: new Date(onlineStart.getTime() + 2 * 3_600_000).toISOString(),
        registrationDeadline: buildOffsetDate(now, 8, tz).toISOString(),
        maxVolunteers: 20,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(onlineRes.status, 201);
    const onlineId = String((onlineRes.json.event as MemDoc)._id);

    // Switching online -> offline after publish blocked
    const flipType = await reqJson(fx.baseUrl, `/api/ngo/events/${onlineId}`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {isRemote: false},
    });
    assert.equal(flipType.status, 400);
    assert.equal(flipType.json.code, 'EVENT_TYPE_CHANGE_NOT_ALLOWED_AFTER_PUBLISH');

    // Moving online startDate closer to 9 calendar days blocked
    const shortenOnline = await reqJson(fx.baseUrl, `/api/ngo/events/${onlineId}`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {
        startDate: buildOffsetDate(now, 9, tz).toISOString(),
        endDate: new Date(buildOffsetDate(now, 9, tz).getTime() + 2 * 3_600_000).toISOString(),
      },
    });
    assert.equal(shortenOnline.status, 400);
    assert.equal(shortenOnline.json.code, 'ONLINE_MIN_ADVANCE_REQUIRED');

    // Online draft 12 days out cannot switch to offline (needs >=25 days)
    const onlineDraftRes = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Online Draft 12d',
        description: 'Attempt draft flip to offline.',
        category: 'Education',
        sector: 'Education',
        applicantCategory: 'both',
        location: 'Online',
        isRemote: true,
        eventTimezone: tz,
        startDate: onlineStart.toISOString(),
        endDate: new Date(onlineStart.getTime() + 2 * 3_600_000).toISOString(),
        registrationDeadline: buildOffsetDate(now, 8, tz).toISOString(),
        maxVolunteers: 20,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'draft',
      },
    });
    assert.equal(onlineDraftRes.status, 201);
    const draftId = String((onlineDraftRes.json.event as MemDoc)._id);
    const flipDraftToOffline = await reqJson(fx.baseUrl, `/api/ngo/events/${draftId}`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {isRemote: false},
    });
    assert.equal(flipDraftToOffline.status, 400);
    assert.equal(flipDraftToOffline.json.code, 'OFFLINE_MIN_ADVANCE_REQUIRED');

    // Attempting to downgrade schedule mode to legacy via PATCH blocked
    const downgrade = await reqJson(fx.baseUrl, `/api/ngo/events/${onlineId}`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {applicationScheduleMode: 'legacy'},
    });
    assert.equal(downgrade.status, 400);
    assert.equal(downgrade.json.code, 'SCHEDULE_MODE_LOCKED');

    // Published offline event cannot shorten startDate below 25 days from publication
    const offStart = buildOffsetDate(now, 28, tz);
    const offRes = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Offline Date Shorten Test',
        description: 'Published 28d out then moved to 20d out.',
        category: 'Environment',
        sector: 'Environment',
        applicantCategory: 'both',
        location: 'Hyderabad',
        isRemote: false,
        eventTimezone: tz,
        startDate: offStart.toISOString(),
        endDate: new Date(offStart.getTime() + 3 * 3_600_000).toISOString(),
        registrationDeadline: buildOffsetDate(now, 20, tz).toISOString(),
        maxVolunteers: 20,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(offRes.status, 201);
    const offId = String((offRes.json.event as MemDoc)._id);
    const shortenOff = await reqJson(fx.baseUrl, `/api/ngo/events/${offId}`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {
        startDate: buildOffsetDate(now, 20, tz).toISOString(),
        endDate: new Date(buildOffsetDate(now, 20, tz).getTime() + 3 * 3_600_000).toISOString(),
      },
    });
    assert.equal(shortenOff.status, 400);
    assert.equal(shortenOff.json.code, 'OFFLINE_MIN_ADVANCE_REQUIRED');
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('9. Timezone, midnight boundary, and DST spring-forward/fall-back calendar-day accuracy', () => {
  // Midnight boundary difference: 2027-06-01T20:00Z is 2027-06-02 01:30 IST, but 2027-06-01 16:00 EDT
  const refInstant = new Date('2027-06-01T20:00:00Z');
  assert.equal(getCalendarDateKey(refInstant, 'Asia/Kolkata'), '2027-06-02');
  assert.equal(getCalendarDateKey(refInstant, 'America/New_York'), '2027-06-01');

  const eventInstant = new Date('2027-06-26T10:00:00Z'); // 2027-06-26 in both
  // From IST (June 2 -> June 26 = 24 days -> REJECT offline)
  const istCheck = validateEventSchedulePolicy({
    isRemote: false,
    startDate: eventInstant,
    endDate: new Date(eventInstant.getTime() + 3_600_000),
    eventTimezone: 'Asia/Kolkata',
    now: refInstant,
  });
  assert.equal(istCheck.valid, false);
  assert.equal(istCheck.daysBeforeStart, 24);

  // From NY (June 1 -> June 26 = 25 days -> ACCEPT offline)
  const nyCheck = validateEventSchedulePolicy({
    isRemote: false,
    startDate: eventInstant,
    endDate: new Date(eventInstant.getTime() + 3_600_000),
    eventTimezone: 'America/New_York',
    now: refInstant,
  });
  assert.equal(nyCheck.valid, true);
  assert.equal(nyCheck.daysBeforeStart, 25);

  // DST spring-forward (America/New_York 2027-03-14): 2 calendar days across 47h
  const beforeSpring = new Date('2027-03-13T14:00:00Z'); // 09:00 EST
  const afterSpring = addCalendarDaysInTimezone(beforeSpring, 2, 'America/New_York');
  assert.equal(afterSpring.toISOString(), '2027-03-15T13:00:00.000Z'); // 09:00 EDT
  assert.equal(calendarDaysBetween(beforeSpring, afterSpring, 'America/New_York'), 2);

  // DST fall-back (America/New_York 2027-11-07): 2 calendar days across 49h
  const beforeFall = new Date('2027-11-06T13:00:00Z'); // 09:00 EDT
  const afterFall = addCalendarDaysInTimezone(beforeFall, 2, 'America/New_York');
  assert.equal(afterFall.toISOString(), '2027-11-08T14:00:00.000Z'); // 09:00 EST
  assert.equal(calendarDaysBetween(beforeFall, afterFall, 'America/New_York'), 2);
});

test('10. Existing published legacy events remain readable and manageable without weakening new-event rules', async () => {
  const fx = await setupEnv();
  try {
    const now = new Date();
    const legacyId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: legacyId,
      ngoUserId: fx.ids.ngoId,
      title: 'Existing Published Legacy Drive',
      description: 'Published before strict scheduling rules.',
      category: 'Health',
      location: 'Hyderabad',
      isRemote: false,
      eventTimezone: 'Asia/Kolkata',
      applicationScheduleMode: 'legacy',
      status: 'published',
      publishedAt: new Date(now.getTime() - 2 * 86_400_000),
      startDate: new Date(now.getTime() + 5 * 86_400_000),
      endDate: new Date(now.getTime() + 5 * 86_400_000 + 3_600_000),
      registrationDeadline: new Date(now.getTime() + 3 * 86_400_000),
      maxVolunteers: 15,
      registeredCount: 2,
      creditAwardMode: 'per_event',
      creditsOffered: 5,
      maxCreditsPerEvent: 5,
      extensionCount: 0,
    });

    // Legacy event remains readable in NGO detail & Student recruitment info
    const ngoDetail = await reqJson(fx.baseUrl, `/api/ngo/events/${legacyId}`, {
      token: fx.tokens.ngo,
    });
    assert.equal(ngoDetail.status, 200);
    assert.equal((ngoDetail.json.event as MemDoc).title, 'Existing Published Legacy Drive');

    const studentRec = await reqJson(fx.baseUrl, `/api/student/events/${legacyId}/recruitment`, {
      token: fx.tokens.student,
    });
    assert.equal(studentRec.status, 200);
    assert.equal((studentRec.json.recruitment as Record<string, unknown>).applicationScheduleMode, 'legacy');

    // Legacy event metadata remains editable without failing schedule validation
    const editMeta = await reqJson(fx.baseUrl, `/api/ngo/events/${legacyId}`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {description: 'Updated description for legacy drive.'},
    });
    assert.equal(editMeta.status, 200);

    // New event created right after STILL strictly enforced
    const newBadOffline = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'New Non-Compliant Offline Event',
        description: 'Cannot reuse legacy mode.',
        category: 'Health',
        sector: 'Healthcare',
        applicantCategory: 'both',
        location: 'Hyderabad',
        isRemote: false,
        applicationScheduleMode: 'legacy',
        startDate: new Date(now.getTime() + 5 * 86_400_000).toISOString(),
        endDate: new Date(now.getTime() + 5 * 86_400_000 + 3_600_000).toISOString(),
        registrationDeadline: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
        maxVolunteers: 15,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(newBadOffline.status, 400);
    assert.equal(newBadOffline.json.code, 'OFFLINE_MIN_ADVANCE_REQUIRED');
    assert.equal(OFFLINE_MIN_ADVANCE_DAYS, 25);
  } finally {
    await fx.close();
    fx.restore();
  }
});
