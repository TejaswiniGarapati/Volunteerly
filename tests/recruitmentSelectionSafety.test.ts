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
import {Event} from '../backend/models/Event.ts';
import {EventInvitation} from '../backend/models/EventInvitation.ts';
import {EventQrSession} from '../backend/models/EventQrSession.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {OutdoorSafetyDeclaration} from '../backend/models/OutdoorSafetyDeclaration.ts';
import {QrCheckIn} from '../backend/models/QrCheckIn.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {StudentRecommendation} from '../backend/models/StudentRecommendation.ts';
import {StudentSafetyAcknowledgement} from '../backend/models/StudentSafetyAcknowledgement.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import eventRoutes from '../backend/routes/eventRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';
import {
  distanceEstimateToRatio,
  estimateApproximateDistance,
} from '../backend/services/locationService.ts';
import {
  generateEventQrSession,
  processStudentQrScan,
} from '../backend/services/qrAttendanceService.ts';
import {
  computeApplicantSelectionScore,
  runRecruitmentAutomationSweep,
} from '../backend/services/recruitmentService.ts';
import {
  APPLICATION_CLOSE_DAYS_BEFORE,
  APPLICATION_OPEN_DAYS_BEFORE,
  computeApplicationWindow,
  isValidIanaTimezone,
} from '../backend/utils/recruitmentTimeline.ts';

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

function scalarEq(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Date) {
    if (!actual) return false;
    return new Date(String(actual)).getTime() === expected.getTime();
  }
  if (actual instanceof Date && typeof expected === 'string') {
    return actual.getTime() === new Date(expected).getTime();
  }
  return String(actual ?? '') === String(expected ?? '');
}

function matches(doc: Record<string, unknown>, filter: Record<string, unknown> = {}): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or' && Array.isArray(expected)) {
      return expected.some((sub) => matches(doc, sub as Record<string, unknown>));
    }
    if (key === '$and' && Array.isArray(expected)) {
      return expected.every((sub) => matches(doc, sub as Record<string, unknown>));
    }
    if (key === '$expr' && expected && typeof expected === 'object') {
      const expr = expected as Record<string, unknown>;
      if ('$lt' in expr && Array.isArray(expr.$lt) && expr.$lt.length === 2) {
        const resolveOperand = (op: unknown) =>
          typeof op === 'string' && op.startsWith('$') ? doc[op.slice(1)] : op;
        return Number(resolveOperand(expr.$lt[0]) ?? 0) < Number(resolveOperand(expr.$lt[1]) ?? 0);
      }
      return true;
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
      if ('$in' in ops && Array.isArray(ops.$in)) {
        return ops.$in.some((item) => scalarEq(actual, item));
      }
      if ('$nin' in ops && Array.isArray(ops.$nin)) {
        return !ops.$nin.some((item) => scalarEq(actual, item));
      }
      if ('$ne' in ops) {
        return !scalarEq(actual, ops.$ne);
      }
      if ('$gt' in ops) {
        if (actual === undefined || actual === null) return false;
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$gt instanceof Date ? ops.$gt.getTime() : Number(ops.$gt);
        return av > ev;
      }
      if ('$gte' in ops) {
        if (actual === undefined || actual === null) return false;
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$gte instanceof Date ? ops.$gte.getTime() : Number(ops.$gte);
        return av >= ev;
      }
      if ('$lt' in ops) {
        if (actual === undefined || actual === null) return false;
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$lt instanceof Date ? ops.$lt.getTime() : Number(ops.$lt);
        return av < ev;
      }
      if ('$lte' in ops) {
        if (actual === undefined || actual === null) return false;
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$lte instanceof Date ? ops.$lte.getTime() : Number(ops.$lte);
        return av <= ev;
      }
      if ('$exists' in ops) {
        return ops.$exists
          ? actual !== undefined && actual !== null
          : actual === undefined || actual === null;
      }
    }
    if (expected instanceof RegExp) {
      return expected.test(String(actual ?? ''));
    }
    return scalarEq(actual, expected);
  });
}

function applySelect(doc: MemDoc, selectSpec?: string | Record<string, number>): MemDoc {
  const out = cloneDoc(doc);
  if (!selectSpec) return out;
  if (typeof selectSpec === 'string') {
    const tokens = selectSpec.trim().split(/\s+/).filter(Boolean);
    const hasInclude = tokens.some((t) => !t.startsWith('-'));
    if (!hasInclude) {
      for (const tok of tokens) delete out[tok.slice(1)];
      return out;
    }
    const picked: Record<string, unknown> = {_id: out._id};
    for (const tok of tokens) {
      if (!tok.startsWith('-') && tok in out) picked[tok] = out[tok];
    }
    return picked as MemDoc;
  }
  return out;
}

function attachSave(doc: MemDoc, store: MemDoc[]): MemDoc {
  if (!doc._id) doc._id = new mongoose.Types.ObjectId();
  if (!('createdAt' in doc)) doc.createdAt = new Date();
  doc.updatedAt = new Date();
  Object.defineProperty(doc, 'save', {
    enumerable: false,
    configurable: true,
    value: async function save() {
      this.updatedAt = new Date();
      const idx = store.findIndex((r) => scalarEq(r._id, this._id));
      const snap = cloneDoc(this as MemDoc);
      if (idx >= 0) store[idx] = snap;
      else store.push(snap);
      return this;
    },
  });
  Object.defineProperty(doc, 'toObject', {
    enumerable: false,
    configurable: true,
    value: function toObject() {
      return cloneDoc(this as MemDoc);
    },
  });
  Object.defineProperty(doc, 'validate', {
    enumerable: false,
    configurable: true,
    value: async function validate() {
      return undefined;
    },
  });
  return doc;
}

function makeQuery<T>(
  resolveRows: () => T[],
  options: {single?: boolean; store?: MemDoc[]} = {}
) {
  let sortSpec: Record<string, number> | null = null;
  let limitVal: number | null = null;
  let skipVal = 0;
  let selectSpec: string | Record<string, number> | undefined;
  let leanMode = false;

  const exec = () => {
    let rows = resolveRows().map((r) => cloneDoc(r as MemDoc));
    if (sortSpec) {
      const entries = Object.entries(sortSpec);
      rows.sort((a, b) => {
        for (const [k, dir] of entries) {
          const av = a[k];
          const bv = b[k];
          const an = av instanceof Date ? av.getTime() : av;
          const bn = bv instanceof Date ? bv.getTime() : bv;
          if (an === bn) continue;
          if (an === undefined || an === null) return 1;
          if (bn === undefined || bn === null) return -1;
          return (an > bn ? 1 : -1) * dir;
        }
        return 0;
      });
    }
    if (skipVal > 0) rows = rows.slice(skipVal);
    if (limitVal !== null) rows = rows.slice(0, limitVal);
    if (selectSpec) rows = rows.map((r) => applySelect(r, selectSpec));
    if (!leanMode && options.store) {
      rows = rows.map((r) => attachSave(r, options.store!));
    }
    if (options.single) {
      return rows.length === 0 ? null : rows[0];
    }
    return rows;
  };

  const q: Record<string, unknown> = {
    sort(spec: Record<string, number>) {
      sortSpec = spec;
      return q;
    },
    limit(n: number) {
      limitVal = n;
      return q;
    },
    skip(n: number) {
      skipVal = n;
      return q;
    },
    select(spec: string | Record<string, number>) {
      selectSpec = spec;
      return q;
    },
    populate() {
      return q;
    },
    lean() {
      leanMode = true;
      return q;
    },
    setOptions() {
      return q;
    },
    exec: async () => exec(),
    then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
      return Promise.resolve(exec()).then(onFulfilled, onRejected);
    },
  };
  return q;
}

function applyUpdateOps(target: MemDoc, update: Record<string, unknown>) {
  if (update.$set && typeof update.$set === 'object') {
    Object.assign(target, update.$set);
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, v] of Object.entries(update.$inc as Record<string, number>)) {
      target[k] = Number(target[k] ?? 0) + Number(v);
    }
  }
  if (update.$push && typeof update.$push === 'object') {
    for (const [k, v] of Object.entries(update.$push as Record<string, unknown>)) {
      const existing = Array.isArray(target[k]) ? [...(target[k] as unknown[])] : [];
      existing.push(v);
      target[k] = existing;
    }
  }
  target.updatedAt = new Date();
}

function installModelMock(model: Record<string, unknown>, store: MemDoc[]) {
  const originals: Record<string, unknown> = {};
  const methods = [
    'find',
    'findOne',
    'findById',
    'exists',
    'countDocuments',
    'create',
    'insertMany',
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'deleteOne',
    'deleteMany',
  ];
  for (const m of methods) originals[m] = model[m];

  model.find = (filter: Record<string, unknown> = {}) =>
    makeQuery(() => store.filter((d) => matches(d, filter)), {store});

  model.findOne = (filter: Record<string, unknown> = {}) =>
    makeQuery(
      () => {
        const hit = store.find((d) => matches(d, filter));
        return hit ? [hit] : [];
      },
      {single: true, store}
    );

  model.findById = (id: unknown) =>
    makeQuery(
      () => {
        const hit = store.find((d) => scalarEq(d._id, id));
        return hit ? [hit] : [];
      },
      {single: true, store}
    );

  model.exists = async (filter: Record<string, unknown> = {}) => {
    const hit = store.find((d) => matches(d, filter));
    return hit ? {_id: hit._id} : null;
  };

  model.countDocuments = async (filter: Record<string, unknown> = {}) =>
    store.filter((d) => matches(d, filter)).length;

  model.create = async (input: Record<string, unknown> | Array<Record<string, unknown>>) => {
    const createOne = (raw: Record<string, unknown>) => {
      const doc = attachSave(cloneDoc(raw as MemDoc), store);
      store.push(cloneDoc(doc));
      return doc;
    };
    return Array.isArray(input) ? input.map(createOne) : createOne(input);
  };

  model.insertMany = async (inputs: Array<Record<string, unknown>>) =>
    inputs.map((raw) => {
      const doc = attachSave(cloneDoc(raw as MemDoc), store);
      store.push(cloneDoc(doc));
      return doc;
    });

  model.updateOne = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    opts: {upsert?: boolean} = {}
  ) => {
    const idx = store.findIndex((d) => matches(d, filter));
    if (idx < 0) {
      if (!opts.upsert) return {matchedCount: 0, modifiedCount: 0, upsertedCount: 0};
      const created: Record<string, unknown> = {_id: new mongoose.Types.ObjectId(), ...filter};
      if (update.$setOnInsert && typeof update.$setOnInsert === 'object') {
        Object.assign(created, update.$setOnInsert);
      }
      applyUpdateOps(created as MemDoc, update);
      const saved = attachSave(created as MemDoc, store);
      store.push(cloneDoc(saved));
      return {matchedCount: 0, modifiedCount: 0, upsertedCount: 1};
    }
    const target = cloneDoc(store[idx]);
    applyUpdateOps(target, update);
    store[idx] = target;
    return {matchedCount: 1, modifiedCount: 1, upsertedCount: 0};
  };

  model.updateMany = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    let modified = 0;
    for (let i = 0; i < store.length; i += 1) {
      if (matches(store[i], filter)) {
        const target = cloneDoc(store[i]);
        applyUpdateOps(target, update);
        store[i] = target;
        modified += 1;
      }
    }
    return {matchedCount: modified, modifiedCount: modified};
  };

  model.findOneAndUpdate = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    opts: {upsert?: boolean; new?: boolean} = {}
  ) => {
    const idx = store.findIndex((d) => matches(d, filter));
    if (idx < 0) {
      if (!opts.upsert) return null;
      const created: Record<string, unknown> = {_id: new mongoose.Types.ObjectId(), ...filter};
      if (update.$setOnInsert && typeof update.$setOnInsert === 'object') {
        Object.assign(created, update.$setOnInsert);
      }
      applyUpdateOps(created as MemDoc, update);
      const saved = attachSave(created as MemDoc, store);
      store.push(cloneDoc(saved));
      return saved;
    }
    const before = cloneDoc(store[idx]);
    const target = cloneDoc(store[idx]);
    applyUpdateOps(target, update);
    store[idx] = target;
    return attachSave(opts.new ? cloneDoc(target) : before, store);
  };

  model.deleteOne = async (filter: Record<string, unknown>) => {
    const idx = store.findIndex((d) => matches(d, filter));
    if (idx < 0) return {deletedCount: 0};
    store.splice(idx, 1);
    return {deletedCount: 1};
  };

  model.deleteMany = async (filter: Record<string, unknown>) => {
    const before = store.length;
    for (let i = store.length - 1; i >= 0; i -= 1) {
      if (matches(store[i], filter)) store.splice(i, 1);
    }
    return {deletedCount: before - store.length};
  };

  return () => {
    for (const m of methods) model[m] = originals[m];
  };
}

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/events', eventRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/admin', adminRoutes);
  app.use(notFoundApiHandler);
  app.use(globalErrorHandler);
  return app;
}

async function startServer(app: express.Express) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as {port: number};
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function reqJson(
  baseUrl: string,
  path: string,
  options: {method?: string; token?: string; body?: unknown} = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.body !== undefined ? {'Content-Type': 'application/json'} : {}),
      ...(options.token ? {Authorization: `Bearer ${options.token}`} : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return {status: res.status, json};
}

interface EnvFixtures {
  baseUrl: string;
  close: () => Promise<void>;
  restore: () => void;
  stores: {
    users: MemDoc[];
    studentProfiles: MemDoc[];
    ngoProfiles: MemDoc[];
    events: MemDoc[];
    registrations: MemDoc[];
    attendances: MemDoc[];
    studentPrefs: MemDoc[];
    invitations: MemDoc[];
    recommendations: MemDoc[];
    responses: MemDoc[];
    notifications: MemDoc[];
    notificationLogs: MemDoc[];
    auditLogs: MemDoc[];
    safetyDeclarations: MemDoc[];
    safetyAcks: MemDoc[];
    qrSessions: MemDoc[];
    qrCheckIns: MemDoc[];
  };
  ids: {
    adminId: mongoose.Types.ObjectId;
    ngoId: mongoose.Types.ObjectId;
    otherNgoId: mongoose.Types.ObjectId;
    studentAId: mongoose.Types.ObjectId;
    studentBId: mongoose.Types.ObjectId;
  };
  tokens: {
    admin: string;
    ngo: string;
    otherNgo: string;
    studentA: string;
    studentB: string;
  };
}

async function setupEnv(): Promise<EnvFixtures> {
  const origJwt = env.jwtSecret;
  env.jwtSecret = 'test-recruitment-safety-secret-key-2026';
  const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    get: () => 1,
  });

  const stores = {
    users: [] as MemDoc[],
    studentProfiles: [] as MemDoc[],
    ngoProfiles: [] as MemDoc[],
    events: [] as MemDoc[],
    registrations: [] as MemDoc[],
    attendances: [] as MemDoc[],
    studentPrefs: [] as MemDoc[],
    invitations: [] as MemDoc[],
    recommendations: [] as MemDoc[],
    responses: [] as MemDoc[],
    notifications: [] as MemDoc[],
    notificationLogs: [] as MemDoc[],
    auditLogs: [] as MemDoc[],
    safetyDeclarations: [] as MemDoc[],
    safetyAcks: [] as MemDoc[],
    qrSessions: [] as MemDoc[],
    qrCheckIns: [] as MemDoc[],
  };

  const restorers = [
    installModelMock(User as unknown as Record<string, unknown>, stores.users),
    installModelMock(StudentProfile as unknown as Record<string, unknown>, stores.studentProfiles),
    installModelMock(NgoProfile as unknown as Record<string, unknown>, stores.ngoProfiles),
    installModelMock(Event as unknown as Record<string, unknown>, stores.events),
    installModelMock(Registration as unknown as Record<string, unknown>, stores.registrations),
    installModelMock(Attendance as unknown as Record<string, unknown>, stores.attendances),
    installModelMock(StudentPreference as unknown as Record<string, unknown>, stores.studentPrefs),
    installModelMock(EventInvitation as unknown as Record<string, unknown>, stores.invitations),
    installModelMock(StudentRecommendation as unknown as Record<string, unknown>, stores.recommendations),
    installModelMock(EventResponse as unknown as Record<string, unknown>, stores.responses),
    installModelMock(Notification as unknown as Record<string, unknown>, stores.notifications),
    installModelMock(NotificationLog as unknown as Record<string, unknown>, stores.notificationLogs),
    installModelMock(AuditLog as unknown as Record<string, unknown>, stores.auditLogs),
    installModelMock(OutdoorSafetyDeclaration as unknown as Record<string, unknown>, stores.safetyDeclarations),
    installModelMock(StudentSafetyAcknowledgement as unknown as Record<string, unknown>, stores.safetyAcks),
    installModelMock(EventQrSession as unknown as Record<string, unknown>, stores.qrSessions),
    installModelMock(QrCheckIn as unknown as Record<string, unknown>, stores.qrCheckIns),
  ];

  const adminId = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();
  const otherNgoId = new mongoose.Types.ObjectId();
  const studentAId = new mongoose.Types.ObjectId();
  const studentBId = new mongoose.Types.ObjectId();

  stores.users.push(
    {_id: adminId, email: 'admin@volunteerly.test', role: 'admin', status: 'approved', tokenVersion: 0, mustChangePassword: false, isEmailVerified: true},
    {_id: ngoId, email: 'ngo1@volunteerly.test', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false, isEmailVerified: true},
    {_id: otherNgoId, email: 'ngo2@volunteerly.test', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false, isEmailVerified: true},
    {_id: studentAId, email: 'alice@volunteerly.test', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false, isEmailVerified: true},
    {_id: studentBId, email: 'bob@volunteerly.test', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false, isEmailVerified: true}
  );
  stores.ngoProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: ngoId, organizationName: 'Green Canopy Foundation', verificationStatus: 'verified', city: 'Hyderabad'},
    {_id: new mongoose.Types.ObjectId(), userId: otherNgoId, organizationName: 'City Aid Trust', verificationStatus: 'verified', city: 'Mumbai'}
  );
  stores.studentProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: studentAId, fullName: 'Alice Rao', institution: 'VNR College', department: 'CSE', yearOfStudy: '3rd', verificationStatus: 'verified', skills: ['First Aid', 'Teaching']},
    {_id: new mongoose.Types.ObjectId(), userId: studentBId, fullName: 'Bob Nair', institution: 'CBIT', department: 'ECE', yearOfStudy: '2nd', verificationStatus: 'verified', skills: []}
  );

  const tokens = {
    admin: signSessionToken({userId: String(adminId), email: 'admin@volunteerly.test', role: 'admin', scope: 'full'}),
    ngo: signSessionToken({userId: String(ngoId), email: 'ngo1@volunteerly.test', role: 'ngo', scope: 'full'}),
    otherNgo: signSessionToken({userId: String(otherNgoId), email: 'ngo2@volunteerly.test', role: 'ngo', scope: 'full'}),
    studentA: signSessionToken({userId: String(studentAId), email: 'alice@volunteerly.test', role: 'student', scope: 'full'}),
    studentB: signSessionToken({userId: String(studentBId), email: 'bob@volunteerly.test', role: 'student', scope: 'full'}),
  };

  const server = await startServer(buildTestApp());

  return {
    baseUrl: server.baseUrl,
    close: server.close,
    restore: () => {
      for (const r of restorers) r();
      env.jwtSecret = origJwt;
      if (origReadyState) {
        Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
      }
    },
    stores,
    ids: {adminId, ngoId, otherNgoId, studentAId, studentBId},
    tokens,
  };
}

function fullSafetyResponses(overrides: Record<string, unknown> = {}) {
  return {
    safeVenueAndPermissions: true,
    safeVenueNotes: 'Municipal park permit confirmed',
    riskAssessmentAndWeather: true,
    riskAssessmentNotes: 'Shade canopy and weather check scheduled',
    volunteerSupervision: true,
    supervisionNotes: '2 coordinators per 15 volunteers',
    firstAidAndEmergency: true,
    firstAidNotes: 'Certified first-aid kit on site',
    emergencyContactName: 'Priya Sharma',
    emergencyContactPhone: '+919876543210',
    emergencyContactRole: 'Field Lead',
    transportationProvided: false,
    transportationSafety: true,
    transportationNotes: '',
    attendanceAndSafeDeparture: true,
    departureNotes: 'QR check-in and sign-out sheet',
    incidentReportingAndEscalation: true,
    incidentNotes: 'Immediate call to emergency contact and college mentor',
    volunteerReleaseProcedures: true,
    releaseNotes: 'Group dismissal after debrief',
    ...overrides,
  };
}

test('Timeline utility computes exact 25d advance / 20d open window across timezones and DST', () => {
  assert.equal(APPLICATION_OPEN_DAYS_BEFORE, 25);
  assert.equal(APPLICATION_CLOSE_DAYS_BEFORE, 5);
  assert.equal(isValidIanaTimezone('Asia/Kolkata'), true);
  assert.equal(isValidIanaTimezone('America/New_York'), true);
  assert.equal(isValidIanaTimezone('Mars/Olympus_Mons'), false);

  const pubIst = new Date('2027-06-05T09:00:00+05:30');
  const eventStartIst = new Date('2027-06-30T09:00:00+05:30');
  const winIst = computeApplicationWindow(eventStartIst, 'Asia/Kolkata', pubIst, {isRemote: false});
  assert.equal(winIst.windowDays, 20);
  assert.equal(winIst.daysBeforeStart, 25);
  assert.equal(winIst.requiresAdminException, false);
  assert.equal(winIst.applicationOpenAt.toISOString(), pubIst.toISOString());
  assert.equal(winIst.applicationCloseAt.toISOString(), new Date('2027-06-25T09:00:00+05:30').toISOString());

  // Crosses US spring-forward DST (March 14, 2027) in America/New_York
  const pubDst = new Date('2027-03-01T15:00:00Z'); // 10:00 AM EST
  const eventStartDst = new Date('2027-03-26T14:00:00Z'); // 10:00 AM EDT
  const winDst = computeApplicationWindow(eventStartDst, 'America/New_York', pubDst, {isRemote: false});
  assert.equal(winDst.windowDays, 20);
  assert.equal(winDst.daysBeforeStart, 25);
  assert.equal(winDst.applicationOpenAt.toISOString(), pubDst.toISOString());
  assert.equal(winDst.applicationCloseAt.toISOString(), new Date('2027-03-21T14:00:00Z').toISOString());
  assert.ok(winDst.applicationOpenAt < winDst.applicationCloseAt);
  assert.ok(winDst.applicationCloseAt < eventStartDst);
});

test('Offline <25d event rejects create/publish unconditionally and blocks exception/legacy bypass', async () => {
  const fx = await setupEnv();
  try {
    const startSoon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const endSoon = new Date(startSoon.getTime() + 4 * 60 * 60 * 1000);
    const deadlineSoon = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);

    // Invalid timezone rejected
    const badTz = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Bad TZ Event',
        description: 'Testing timezone validation.',
        category: 'Education',
        location: 'Hyderabad',
        eventTimezone: 'Invalid/Zone',
        startDate: startSoon.toISOString(),
        endDate: endSoon.toISOString(),
        registrationDeadline: deadlineSoon.toISOString(),
        maxVolunteers: 10,
        status: 'draft',
      },
    });
    assert.equal(badTz.status, 400);

    // Direct publish <25d ahead blocked unconditionally
    const blocked = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Urgent Relief Drive',
        description: 'Created less than 25 days before start.',
        category: 'Health',
        location: 'Hyderabad',
        eventTimezone: 'Asia/Kolkata',
        applicationScheduleMode: 'enforced',
        startDate: startSoon.toISOString(),
        endDate: endSoon.toISOString(),
        registrationDeadline: deadlineSoon.toISOString(),
        maxVolunteers: 20,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(blocked.status, 400);
    assert.equal(blocked.json.code, 'OFFLINE_MIN_ADVANCE_REQUIRED');

    // Draft offline <25d ahead ALSO blocked unconditionally even with legacy mode hint
    const drafted = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Urgent Relief Drive',
        description: 'Created less than 25 days before start.',
        category: 'Health',
        location: 'Hyderabad',
        eventTimezone: 'Asia/Kolkata',
        applicationScheduleMode: 'legacy',
        startDate: startSoon.toISOString(),
        endDate: endSoon.toISOString(),
        registrationDeadline: deadlineSoon.toISOString(),
        maxVolunteers: 20,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'draft',
      },
    });
    assert.equal(drafted.status, 400);
    assert.equal(drafted.json.code, 'OFFLINE_MIN_ADVANCE_REQUIRED');

    // Valid offline draft (>= 25 calendar days) succeeds and can be published
    const startOk = new Date(Date.now() + 26 * 24 * 60 * 60 * 1000);
    const endOk = new Date(startOk.getTime() + 4 * 60 * 60 * 1000);
    const validDraft = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'Compliant Relief Drive',
        description: 'Scheduled at least 25 days in advance.',
        category: 'Health',
        location: 'Hyderabad',
        eventTimezone: 'Asia/Kolkata',
        startDate: startOk.toISOString(),
        endDate: endOk.toISOString(),
        registrationDeadline: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString(),
        maxVolunteers: 20,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'draft',
      },
    });
    assert.equal(validDraft.status, 201);
    const eventId = String((validDraft.json.event as MemDoc)._id);

    // Exception request route cannot bypass mandatory rules
    const reqEx = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/request-exception`, {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {reason: 'Trying to request schedule exception bypass.'},
    });
    assert.equal(reqEx.status, 403);
    assert.equal(reqEx.json.code, 'MANDATORY_SCHEDULE_POLICY');

    // Admin approve exception also blocked
    const appEx = await reqJson(fx.baseUrl, `/api/admin/events/${eventId}/schedule-exception`, {
      method: 'PATCH',
      token: fx.tokens.admin,
      body: {decision: 'approved', note: 'Attempt bypass.'},
    });
    assert.equal(appEx.status, 403);
    assert.equal(appEx.json.code, 'MANDATORY_SCHEDULE_POLICY');

    // Publishing the valid >=25d draft succeeds
    const pub = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/publish`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {nextStatus: 'published'},
    });
    assert.equal(pub.status, 200);
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('Registration window rejects applications before open and auto-closes after close', async () => {
  const fx = await setupEnv();
  try {
    const now = Date.now();
    const notOpenEventId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: notOpenEventId,
      ngoUserId: fx.ids.ngoId,
      title: 'Future Campus Drive',
      description: 'Applications open in 10 days.',
      category: 'Education',
      location: 'Hyderabad',
      status: 'published',
      applicationScheduleMode: 'enforced',
      applicationOpenAt: new Date(now + 10 * 86_400_000),
      applicationCloseAt: new Date(now + 15 * 86_400_000),
      registrationDeadline: new Date(now + 15 * 86_400_000),
      startDate: new Date(now + 35 * 86_400_000),
      endDate: new Date(now + 35 * 86_400_000 + 3 * 3_600_000),
      maxVolunteers: 10,
      minVolunteers: 3,
      registeredCount: 0,
      recruitmentStatus: 'scheduled',
    });

    const tooEarly = await reqJson(fx.baseUrl, `/api/events/${notOpenEventId}/register`, {
      method: 'POST',
      token: fx.tokens.studentA,
    });
    assert.equal(tooEarly.status, 400);
    assert.equal(tooEarly.json.code, 'APPLICATIONS_NOT_OPEN');

    const closedEventId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: closedEventId,
      ngoUserId: fx.ids.ngoId,
      title: 'Already Closed Drive',
      description: 'Applications closed yesterday.',
      category: 'Environment',
      location: 'Hyderabad',
      status: 'published',
      applicationScheduleMode: 'enforced',
      applicationOpenAt: new Date(now - 6 * 86_400_000),
      applicationCloseAt: new Date(now - 86_400_000),
      registrationDeadline: new Date(now - 86_400_000),
      startDate: new Date(now + 19 * 86_400_000),
      endDate: new Date(now + 19 * 86_400_000 + 3 * 3_600_000),
      maxVolunteers: 10,
      minVolunteers: 3,
      registeredCount: 3,
      recruitmentStatus: 'open',
    });

    const tooLate = await reqJson(fx.baseUrl, `/api/events/${closedEventId}/register`, {
      method: 'POST',
      token: fx.tokens.studentA,
    });
    assert.equal(tooLate.status, 400);
    assert.equal(tooLate.json.code, 'APPLICATIONS_CLOSED');

    const updatedClosed = fx.stores.events.find((e) => String(e._id) === String(closedEventId));
    assert.equal(updatedClosed?.recruitmentStatus, 'closed');

    // Closed event below minVolunteers transitions to underflow
    const shortEventId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: shortEventId,
      ngoUserId: fx.ids.ngoId,
      title: 'Closed Short Drive',
      description: 'Closed under minimum capacity.',
      category: 'Environment',
      location: 'Hyderabad',
      status: 'published',
      applicationScheduleMode: 'enforced',
      applicationOpenAt: new Date(now - 6 * 86_400_000),
      applicationCloseAt: new Date(now - 86_400_000),
      registrationDeadline: new Date(now - 86_400_000),
      startDate: new Date(now + 19 * 86_400_000),
      endDate: new Date(now + 19 * 86_400_000 + 3 * 3_600_000),
      maxVolunteers: 10,
      minVolunteers: 3,
      registeredCount: 0,
      recruitmentStatus: 'open',
    });
    const tooLateShort = await reqJson(fx.baseUrl, `/api/events/${shortEventId}/register`, {
      method: 'POST',
      token: fx.tokens.studentA,
    });
    assert.equal(tooLateShort.status, 400);
    assert.equal(tooLateShort.json.code, 'APPLICATIONS_CLOSED');
    assert.equal(
      fx.stores.events.find((e) => String(e._id) === String(shortEventId))?.recruitmentStatus,
      'underflow'
    );
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('Location matching handles city/pincode/remote and neutral missing baseline without penalty', async () => {
  const sameArea = estimateApproximateDistance({
    student: {city: 'Hyderabad', area: 'Madhapur', pincode: '500081'},
    event: {city: 'Hyderabad', area: 'Madhapur', pincode: '500081'},
  });
  assert.equal(sameArea.distanceKm, 2);
  assert.equal(distanceEstimateToRatio(sameArea, 20), 1);

  const crossCity = estimateApproximateDistance({
    student: {city: 'Hyderabad'},
    event: {city: 'Mumbai'},
  });
  assert.ok(crossCity.distanceKm !== null && crossCity.distanceKm > 500);
  assert.ok(distanceEstimateToRatio(crossCity, 25) < 0.5);

  const remote = estimateApproximateDistance({
    student: {city: 'Hyderabad'},
    event: {city: 'Delhi'},
    isRemote: true,
  });
  assert.equal(remote.distanceKm, 0);
  assert.equal(distanceEstimateToRatio(remote, 10), 1);

  const missing = estimateApproximateDistance({
    student: {},
    event: {city: 'Hyderabad'},
  });
  assert.equal(missing.distanceKm, null);
  assert.equal(distanceEstimateToRatio(missing, 25), 0.6);

  // Student preferences PUT and RESET preserve privacy and allow clearing coarse location
  const fx = await setupEnv();
  try {
    fx.stores.studentPrefs.push({
      _id: new mongoose.Types.ObjectId(),
      studentUserId: fx.ids.studentAId,
      preferredCategories: [],
      skills: [],
      qualifications: [],
      preferredLocations: [],
      homeCity: '',
      homeArea: '',
      homePincode: '',
      maxTravelDistanceKm: null,
      preferredDays: [],
      preferredTimings: [],
      volunteeringMode: 'both',
      notificationPreferences: {},
      learnedAffinities: {},
    });
    const putPref = await reqJson(fx.baseUrl, '/api/student/preferences', {
      method: 'PUT',
      token: fx.tokens.studentA,
      body: {
        homeCity: 'Hyderabad',
        homeArea: 'Gachibowli',
        homePincode: '500032',
        maxTravelDistanceKm: 15,
      },
    });
    assert.equal(putPref.status, 200);
    const savedPref = putPref.json.preferences as Record<string, unknown>;
    assert.equal(savedPref.homeCity, 'Hyderabad');
    assert.equal(savedPref.homePincode, '500032');
    assert.equal(savedPref.maxTravelDistanceKm, 15);

    const badPin = await reqJson(fx.baseUrl, '/api/student/preferences', {
      method: 'PUT',
      token: fx.tokens.studentA,
      body: {homePincode: 'ABC12'},
    });
    assert.equal(badPin.status, 400);

    const resetPref = await reqJson(fx.baseUrl, '/api/student/preferences/reset', {
      method: 'POST',
      token: fx.tokens.studentA,
      body: {confirm: true},
    });
    assert.equal(resetPref.status, 200);
    const cleared = resetPref.json.preferences as Record<string, unknown>;
    assert.equal(cleared.homeCity, '');
    assert.equal(cleared.homePincode, '');
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('Selection scoring uses 25/20/20/20/15 weights, newcomer neutral baseline, waitlist, approve/reject history & audits', async () => {
  const fx = await setupEnv();
  try {
    const start = new Date(Date.now() + 22 * 86_400_000);
    const eventId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: eventId,
      ngoUserId: fx.ids.ngoId,
      title: 'Community Health Camp',
      description: 'Health screening support.',
      category: 'Health',
      location: 'Madhapur, Hyderabad',
      eventCity: 'Hyderabad',
      eventArea: 'Madhapur',
      eventPincode: '500081',
      requiredSkills: ['First Aid'],
      status: 'published',
      applicationScheduleMode: 'enforced',
      applicationOpenAt: new Date(Date.now() - 2 * 86_400_000),
      applicationCloseAt: new Date(Date.now() + 3 * 86_400_000),
      registrationDeadline: new Date(Date.now() + 3 * 86_400_000),
      startDate: start,
      endDate: new Date(start.getTime() + 4 * 3_600_000),
      maxVolunteers: 1,
      minVolunteers: 1,
      registeredCount: 0,
      recruitmentStatus: 'open',
    });

    fx.stores.studentPrefs.push({
      _id: new mongoose.Types.ObjectId(),
      studentUserId: fx.ids.studentAId,
      skills: ['First Aid', 'Teaching'],
      qualifications: ['CPR'],
      homeCity: 'Hyderabad',
      homeArea: 'Madhapur',
      homePincode: '500081',
      maxTravelDistanceKm: 20,
      preferredDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      preferredTimings: ['morning', 'afternoon', 'evening'],
    });

    // Give student A verified past attendance
    fx.stores.attendances.push({
      _id: new mongoose.Types.ObjectId(),
      studentUserId: fx.ids.studentAId,
      eventId: new mongoose.Types.ObjectId(),
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 6,
    });

    const eventDoc = fx.stores.events[0];
    const scoreA = await computeApplicantSelectionScore({
      event: eventDoc as unknown as Parameters<typeof computeApplicantSelectionScore>[0]['event'],
      studentUserId: fx.ids.studentAId,
    });
    const scoreB = await computeApplicantSelectionScore({
      event: eventDoc as unknown as Parameters<typeof computeApplicantSelectionScore>[0]['event'],
      studentUserId: fx.ids.studentBId,
    });

    // Breakdown weights must sum to totalScore and respect max caps (25/20/20/20/15)
    assert.ok(scoreA.breakdown.skillsQualifications <= 25);
    assert.ok(scoreA.breakdown.volunteeringExperience <= 20);
    assert.ok(scoreA.breakdown.distance <= 20);
    assert.ok(scoreA.breakdown.availability <= 20);
    assert.ok(scoreA.breakdown.reliability <= 15);
    assert.ok(scoreA.totalScore > scoreB.totalScore);
    // Newcomer B must receive a fair non-zero neutral baseline (not 0)
    assert.ok(scoreB.totalScore >= 30);

    const regAId = new mongoose.Types.ObjectId();
    const regBId = new mongoose.Types.ObjectId();
    fx.stores.registrations.push(
      {_id: regAId, eventId, studentUserId: fx.ids.studentAId, status: 'pending', registeredAt: new Date()},
      {_id: regBId, eventId, studentUserId: fx.ids.studentBId, status: 'pending', registeredAt: new Date()}
    );

    // NGO views selection board & recalculates scores
    const boardRes = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/selection-board?refresh=true`, {
      token: fx.tokens.ngo,
    });
    assert.equal(boardRes.status, 200);
    const candidates = boardRes.json.candidates as Array<Record<string, unknown>>;
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].studentName, 'Alice Rao');

    // Cross-NGO forbidden
    const crossNgo = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/selection-board`, {
      token: fx.tokens.otherNgo,
    });
    assert.equal(crossNgo.status, 403);

    // NGO waitlists Bob manually (never auto-rejected solely by score)
    const waitlistRes = await reqJson(fx.baseUrl, `/api/ngo/registrations/${regBId}/waitlist`, {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {reason: 'Waitlisted due to single seat limit.'},
    });
    assert.equal(waitlistRes.status, 200);

    // NGO approves Alice -> fills capacity (overflow)
    const approveRes = await reqJson(fx.baseUrl, `/api/ngo/registrations/${regAId}/approve`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
    });
    assert.equal(approveRes.status, 200);
    const evAfter = fx.stores.events.find((e) => String(e._id) === String(eventId));
    assert.equal(evAfter?.recruitmentStatus, 'overflow');

    // Check decisionHistory on both registrations and AuditLog
    const regAAfter = fx.stores.registrations.find((r) => String(r._id) === String(regAId));
    const regBAfter = fx.stores.registrations.find((r) => String(r._id) === String(regBId));
    assert.ok(Array.isArray(regAAfter?.decisionHistory) && (regAAfter.decisionHistory as unknown[]).length >= 1);
    assert.ok(Array.isArray(regBAfter?.decisionHistory) && (regBAfter.decisionHistory as unknown[]).length >= 1);
    assert.ok(fx.stores.auditLogs.some((a) => a.action === 'REGISTRATION_APPROVED'));
    assert.ok(fx.stores.auditLogs.some((a) => a.action === 'VOLUNTEER_WAITLISTED'));

    // Also verify rejectNgoRegistration writes decisionHistory
    const regCId = new mongoose.Types.ObjectId();
    fx.stores.registrations.push({
      _id: regCId,
      eventId,
      studentUserId: new mongoose.Types.ObjectId(),
      status: 'pending',
      registeredAt: new Date(),
    });
    const rejRes = await reqJson(fx.baseUrl, `/api/ngo/registrations/${regCId}/reject`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {rejectionReason: 'Event already reached full volunteer capacity.'},
    });
    assert.equal(rejRes.status, 200);
    const regCAfter = fx.stores.registrations.find((r) => String(r._id) === String(regCId));
    assert.ok(
      Array.isArray(regCAfter?.decisionHistory) &&
        (regCAfter.decisionHistory as Array<Record<string, unknown>>)[0]?.decision === 'rejected'
    );
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('Underflow 2-day extension, 2nd extension admin gate, beyond-startDate block, and automation sweep', async () => {
  const fx = await setupEnv();
  try {
    const now = Date.now();
    const start = new Date(now + 10 * 86_400_000);
    const origClose = new Date(now + 2 * 86_400_000);
    const eventId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: eventId,
      ngoUserId: fx.ids.ngoId,
      title: 'Book Sorting Drive',
      description: 'Need more volunteers.',
      category: 'Education',
      location: 'Hyderabad',
      status: 'published',
      applicationScheduleMode: 'enforced',
      applicationOpenAt: new Date(now - 3 * 86_400_000),
      applicationCloseAt: origClose,
      registrationDeadline: origClose,
      startDate: start,
      endDate: new Date(start.getTime() + 4 * 3_600_000),
      minVolunteers: 5,
      maxVolunteers: 15,
      registeredCount: 1,
      extensionCount: 0,
      adminApprovedExtensionAllowance: 0,
      recruitmentStatus: 'underflow',
    });

    // 1st self 2-day extension succeeds (+48h)
    const ext1 = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/extend-two-days`, {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {reason: 'Below minimum target; extending by 2 days.'},
    });
    assert.equal(ext1.status, 200);
    const ev1 = fx.stores.events.find((e) => String(e._id) === String(eventId));
    assert.equal(ev1?.extensionCount, 1);
    assert.equal(
      new Date(ev1?.applicationCloseAt as Date).getTime(),
      Math.floor(origClose.getTime() / 1000) * 1000 + 2 * 86_400_000
    );

    // 2nd self extension blocked unconditionally under strict 1-extension rule
    const ext2Blocked = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/extend-two-days`, {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {reason: 'Need another extension.'},
    });
    assert.equal(ext2Blocked.status, 403);
    assert.equal(ext2Blocked.json.code, 'EXTENSION_LIMIT_REACHED');

    // Admin extra extension also blocked once the single 2-calendar-day extension has been used
    const adminExt = await reqJson(fx.baseUrl, `/api/admin/events/${eventId}/authorize-extension`, {
      method: 'POST',
      token: fx.tokens.admin,
      body: {applyImmediately: true, note: 'Attempt extra extension.'},
    });
    assert.equal(adminExt.status, 403);
    assert.equal(adminExt.json.code, 'EXTENSION_LIMIT_REACHED');
    const ev2 = fx.stores.events.find((e) => String(e._id) === String(eventId));
    assert.equal(ev2?.extensionCount, 1);

    // Extension beyond event startDate is blocked
    const nearEventId = new mongoose.Types.ObjectId();
    fx.stores.events.push({
      _id: nearEventId,
      ngoUserId: fx.ids.ngoId,
      title: 'Tomorrow Event',
      description: 'Starts too soon to extend 48h.',
      category: 'Education',
      location: 'Hyderabad',
      status: 'published',
      applicationScheduleMode: 'enforced',
      applicationOpenAt: new Date(now - 2 * 86_400_000),
      applicationCloseAt: new Date(now + 6 * 3_600_000),
      registrationDeadline: new Date(now + 6 * 3_600_000),
      startDate: new Date(now + 24 * 3_600_000),
      endDate: new Date(now + 28 * 3_600_000),
      minVolunteers: 5,
      maxVolunteers: 10,
      registeredCount: 0,
      extensionCount: 0,
      adminApprovedExtensionAllowance: 0,
      recruitmentStatus: 'underflow',
    });
    const beyond = await reqJson(fx.baseUrl, `/api/ngo/events/${nearEventId}/extend-two-days`, {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {reason: 'Attempt beyond startDate.'},
    });
    assert.equal(beyond.status, 400);
    assert.equal(beyond.json.code, 'BEYOND_EVENT_DATE');

    // Automation sweep transitions scheduled -> open and past-close -> underflow
    const schedId = new mongoose.Types.ObjectId();
    const expireId = new mongoose.Types.ObjectId();
    fx.stores.events.push(
      {
        _id: schedId,
        ngoUserId: fx.ids.ngoId,
        title: 'Opening Now',
        description: 'Should flip scheduled to open.',
        category: 'Education',
        location: 'Hyderabad',
        status: 'published',
        applicationScheduleMode: 'enforced',
        applicationOpenAt: new Date(now - 3_600_000),
        applicationCloseAt: new Date(now + 4 * 86_400_000),
        registrationDeadline: new Date(now + 4 * 86_400_000),
        startDate: new Date(now + 24 * 86_400_000),
        endDate: new Date(now + 24 * 86_400_000 + 3_600_000),
        minVolunteers: 2,
        maxVolunteers: 10,
        registeredCount: 0,
        recruitmentStatus: 'scheduled',
      },
      {
        _id: expireId,
        ngoUserId: fx.ids.ngoId,
        title: 'Closing Short',
        description: 'Should detect underflow.',
        category: 'Environment',
        location: 'Hyderabad',
        status: 'published',
        applicationScheduleMode: 'enforced',
        applicationOpenAt: new Date(now - 6 * 86_400_000),
        applicationCloseAt: new Date(now - 3_600_000),
        registrationDeadline: new Date(now - 3_600_000),
        startDate: new Date(now + 19 * 86_400_000),
        endDate: new Date(now + 19 * 86_400_000 + 3_600_000),
        minVolunteers: 5,
        maxVolunteers: 15,
        registeredCount: 1,
        recruitmentStatus: 'open',
      }
    );
    await runRecruitmentAutomationSweep(new Date(now));
    assert.equal(fx.stores.events.find((e) => String(e._id) === String(schedId))?.recruitmentStatus, 'open');
    assert.equal(fx.stores.events.find((e) => String(e._id) === String(expireId))?.recruitmentStatus, 'underflow');
  } finally {
    await fx.close();
    fx.restore();
  }
});

test('Outdoor event safety declaration blocks publish, validates transport & disclaimer, gates QR check-in, and supports Admin review', async () => {
  const fx = await setupEnv();
  try {
    const start = new Date(Date.now() + 30 * 86_400_000);
    const end = new Date(start.getTime() + 4 * 3_600_000);
    const deadline = new Date(start.getTime() - 20 * 86_400_000);

    // Direct publish of outdoor event blocked
    const directPub = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'City Lake Cleanup',
        description: 'Outdoor cleanup drive.',
        category: 'Environment',
        location: 'Hussain Sagar, Hyderabad',
        isOutdoor: true,
        applicationScheduleMode: 'enforced',
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        registrationDeadline: deadline.toISOString(),
        maxVolunteers: 30,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'published',
      },
    });
    assert.equal(directPub.status, 400);
    assert.equal(directPub.json.code, 'OUTDOOR_SAFETY_REQUIRED');

    // Create as draft
    const draft = await reqJson(fx.baseUrl, '/api/ngo/events', {
      method: 'POST',
      token: fx.tokens.ngo,
      body: {
        title: 'City Lake Cleanup',
        description: 'Outdoor cleanup drive.',
        category: 'Environment',
        location: 'Hussain Sagar, Hyderabad',
        isOutdoor: true,
        applicationScheduleMode: 'enforced',
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        registrationDeadline: deadline.toISOString(),
        maxVolunteers: 30,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 5,
        maxCreditsPerEvent: 5,
        status: 'draft',
      },
    });
    assert.equal(draft.status, 201);
    const eventId = String((draft.json.event as MemDoc)._id);

    // Draft publish blocked until agreement accepted
    const pubBlocked = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/publish`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {nextStatus: 'published'},
    });
    assert.equal(pubBlocked.status, 400);
    assert.equal(pubBlocked.json.code, 'OUTDOOR_SAFETY_REQUIRED');

    // Transport safety check required when transportationProvided=true
    const badTransport = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/safety-declaration`, {
      method: 'PUT',
      token: fx.tokens.ngo,
      body: {
        disclaimerAcknowledged: true,
        safetyInstructions: 'Wear closed shoes and carry water.',
        supportingDocumentUrls: [],
        declarationResponses: fullSafetyResponses({
          transportationProvided: true,
          transportationSafety: false,
        }),
      },
    });
    assert.equal(badTransport.status, 400);

    // Disclaimer required
    const badDisclaimer = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/safety-declaration`, {
      method: 'PUT',
      token: fx.tokens.ngo,
      body: {
        disclaimerAcknowledged: false,
        safetyInstructions: 'Wear closed shoes and carry water.',
        supportingDocumentUrls: [],
        declarationResponses: fullSafetyResponses(),
      },
    });
    assert.equal(badDisclaimer.status, 400);

    // Complete valid outdoor safety declaration
    const submitDecl = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/safety-declaration`, {
      method: 'PUT',
      token: fx.tokens.ngo,
      body: {
        disclaimerAcknowledged: true,
        safetyInstructions: 'Wear closed shoes, gloves, and carry 1L water.',
        supportingDocumentUrls: ['https://example.com/permit.pdf'],
        declarationResponses: fullSafetyResponses(),
      },
    });
    assert.equal(submitDecl.status, 200);
    const declarationId = String((submitDecl.json.declaration as MemDoc)._id);
    assert.ok(fx.stores.auditLogs.some((a) => a.action === 'OUTDOOR_SAFETY_DECLARATION_ACCEPTED'));

    // Now publishing succeeds
    const pubOk = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/publish`, {
      method: 'PATCH',
      token: fx.tokens.ngo,
      body: {nextStatus: 'published'},
    });
    assert.equal(pubOk.status, 200);

    // Approve Alice and verify outdoor QR check-in is blocked until safety instructions acknowledged
    fx.stores.registrations.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: new mongoose.Types.ObjectId(eventId),
      studentUserId: fx.ids.studentAId,
      status: 'approved',
      registeredAt: new Date(),
    });
    // QR generation before the event day must be rejected server-side
    const qrTooEarly = await generateEventQrSession({
      eventId,
      ngoUserId: fx.ids.ngoId,
      purpose: 'check_in',
      ttlMinutes: 60,
    });
    assert.equal(qrTooEarly.ok, false);
    assert.equal(qrTooEarly.status, 400);
    assert.equal(qrTooEarly.errorCode, 'QR_BEFORE_EVENT_DAY');

    // On the actual event day, generation succeeds and outdoor safety ack gates scan
    const qrSession = await generateEventQrSession({
      eventId,
      ngoUserId: fx.ids.ngoId,
      purpose: 'check_in',
      ttlMinutes: 60,
      now: start,
    });
    assert.equal(qrSession.ok, true);
    const qrBlocked = await processStudentQrScan({
      token: qrSession.session.token,
      studentUserId: fx.ids.studentAId,
      now: start,
    });
    assert.equal(qrBlocked.ok, false);
    assert.equal(qrBlocked.status, 403);

    // Student acknowledges safety instructions
    const ackRes = await reqJson(fx.baseUrl, `/api/student/events/${eventId}/safety-acknowledge`, {
      method: 'POST',
      token: fx.tokens.studentA,
      body: {accepted: true},
    });
    assert.equal(ackRes.status, 200);

    // QR check-in now succeeds on the event day
    const qrOk = await processStudentQrScan({
      token: qrSession.session.token,
      studentUserId: fx.ids.studentAId,
      now: start,
    });
    assert.equal(qrOk.ok, true);

    // Admin oversight & safety review (approve / flag)
    const oversight = await reqJson(fx.baseUrl, '/api/admin/recruitment-oversight', {
      token: fx.tokens.admin,
    });
    assert.equal(oversight.status, 200);

    const reviewRes = await reqJson(fx.baseUrl, `/api/admin/safety-declarations/${declarationId}/review`, {
      method: 'PATCH',
      token: fx.tokens.admin,
      body: {status: 'approved', note: 'Permit and emergency plan verified.'},
    });
    assert.equal(reviewRes.status, 200);
    assert.ok(fx.stores.auditLogs.some((a) => a.action === 'OUTDOOR_SAFETY_REVIEWED'));

    // RBAC: student cannot access NGO selection board or Admin oversight
    const sBlockNgo = await reqJson(fx.baseUrl, `/api/ngo/events/${eventId}/selection-board`, {
      token: fx.tokens.studentA,
    });
    assert.equal(sBlockNgo.status, 403);
    const sBlockAdmin = await reqJson(fx.baseUrl, '/api/admin/recruitment-oversight', {
      token: fx.tokens.studentA,
    });
    assert.equal(sBlockAdmin.status, 403);
  } finally {
    await fx.close();
    fx.restore();
  }
});
