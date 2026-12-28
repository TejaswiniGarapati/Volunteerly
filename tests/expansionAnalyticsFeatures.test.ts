import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {env} from '../backend/config/env.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {
  globalErrorHandler,
  notFoundApiHandler,
} from '../backend/middleware/errorHandler.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {EventFeedback} from '../backend/models/EventFeedback.ts';
import {EventQrSession} from '../backend/models/EventQrSession.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {ImpactReport} from '../backend/models/ImpactReport.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {QrCheckIn} from '../backend/models/QrCheckIn.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentBadge} from '../backend/models/StudentBadge.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import authRoutes from '../backend/routes/authRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import portfolioRoutes from '../backend/routes/portfolioRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';
import {syncStudentBadges} from '../backend/services/badgeService.ts';
import {
  buildEventIcs,
  buildGoogleCalendarUrl,
} from '../backend/services/calendarService.ts';
import {
  buildCsvDocument,
  buildStructuredPdfReport,
} from '../backend/services/impactReportPdfService.ts';
import {AuthProvider} from '../frontend/src/context/AuthContext.tsx';
import {SignInPanel} from '../frontend/src/components/AuthViews.tsx';

type MemDoc = Record<string, unknown> & {_id: mongoose.Types.ObjectId};

function cloneDoc<T extends Record<string, unknown>>(doc: T): T {
  const out: Record<string, unknown> = {...doc};
  for (const [k, v] of Object.entries(out)) {
    if (v instanceof Date) out[k] = new Date(v.getTime());
    else if (Array.isArray(v)) {
      out[k] = v.map((x) =>
        x && typeof x === 'object' && !(x instanceof mongoose.Types.ObjectId) && !(x instanceof Date)
          ? {...x}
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
        return actual !== undefined && actual !== null && Number(actual) > Number(ops.$gt);
      }
      if ('$gte' in ops) {
        return actual !== undefined && actual !== null && Number(actual) >= Number(ops.$gte);
      }
      if ('$lt' in ops) {
        return actual !== undefined && actual !== null && Number(actual) < Number(ops.$lt);
      }
      if ('$lte' in ops) {
        return actual !== undefined && actual !== null && Number(actual) <= Number(ops.$lte);
      }
      if ('$exists' in ops) {
        return ops.$exists ? actual !== undefined && actual !== null : actual === undefined || actual === null;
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
      for (const tok of tokens) {
        delete out[tok.slice(1)];
      }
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
      if (rows.length === 0) return null;
      return rows[0];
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
  return doc;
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
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'deleteOne',
    'deleteMany',
  ];
  for (const m of methods) {
    originals[m] = model[m];
  }

  model.find = (filter: Record<string, unknown> = {}) =>
    makeQuery(
      () => store.filter((d) => matches(d, filter)),
      {store}
    );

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
      if (update.$set && typeof update.$set === 'object') {
        Object.assign(created, update.$set);
      }
      if (update.$inc && typeof update.$inc === 'object') {
        for (const [k, v] of Object.entries(update.$inc as Record<string, number>)) {
          created[k] = Number(created[k] ?? 0) + Number(v);
        }
      }
      const saved = attachSave(created as MemDoc, store);
      store.push(cloneDoc(saved));
      return {matchedCount: 0, modifiedCount: 0, upsertedCount: 1};
    }
    const target = cloneDoc(store[idx]);
    if (update.$set && typeof update.$set === 'object') {
      Object.assign(target, update.$set);
    }
    if (update.$inc && typeof update.$inc === 'object') {
      for (const [k, v] of Object.entries(update.$inc as Record<string, number>)) {
        target[k] = Number(target[k] ?? 0) + Number(v);
      }
    }
    target.updatedAt = new Date();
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
        if (update.$set && typeof update.$set === 'object') {
          Object.assign(target, update.$set);
        }
        target.updatedAt = new Date();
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
      if (update.$set && typeof update.$set === 'object') {
        Object.assign(created, update.$set);
      }
      const saved = attachSave(created as MemDoc, store);
      store.push(cloneDoc(saved));
      return saved;
    }
    const before = cloneDoc(store[idx]);
    const target = cloneDoc(store[idx]);
    if (update.$set && typeof update.$set === 'object') {
      Object.assign(target, update.$set);
    }
    if (update.$inc && typeof update.$inc === 'object') {
      for (const [k, v] of Object.entries(update.$inc as Record<string, number>)) {
        target[k] = Number(target[k] ?? 0) + Number(v);
      }
    }
    target.updatedAt = new Date();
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
    for (const m of methods) {
      model[m] = originals[m];
    }
  };
}

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/auth', authRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/portfolios', portfolioRoutes);
  app.use(notFoundApiHandler);
  app.use(globalErrorHandler);
  return app;
}

async function startServer(app: express.Express) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as {port: number};
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function reqJson(
  url: string,
  options: {method?: string; token?: string; body?: unknown} = {}
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = {raw: text};
  }
  return {status: res.status, headers: res.headers, data, text};
}

function setupWorld() {
  const prevSecret = env.jwtSecret;
  env.jwtSecret = 'expansion-test-secret-key-at-least-32-chars!!';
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
    certificates: [] as MemDoc[],
    credits: [] as MemDoc[],
    qrSessions: [] as MemDoc[],
    qrCheckIns: [] as MemDoc[],
    feedbacks: [] as MemDoc[],
    badges: [] as MemDoc[],
    impactReports: [] as MemDoc[],
    auditLogs: [] as MemDoc[],
    eventResponses: [] as MemDoc[],
  };

  const restores = [
    installModelMock(User as unknown as Record<string, unknown>, stores.users),
    installModelMock(StudentProfile as unknown as Record<string, unknown>, stores.studentProfiles),
    installModelMock(NgoProfile as unknown as Record<string, unknown>, stores.ngoProfiles),
    installModelMock(Event as unknown as Record<string, unknown>, stores.events),
    installModelMock(Registration as unknown as Record<string, unknown>, stores.registrations),
    installModelMock(Attendance as unknown as Record<string, unknown>, stores.attendances),
    installModelMock(Certificate as unknown as Record<string, unknown>, stores.certificates),
    installModelMock(CreditTransaction as unknown as Record<string, unknown>, stores.credits),
    installModelMock(EventQrSession as unknown as Record<string, unknown>, stores.qrSessions),
    installModelMock(QrCheckIn as unknown as Record<string, unknown>, stores.qrCheckIns),
    installModelMock(EventFeedback as unknown as Record<string, unknown>, stores.feedbacks),
    installModelMock(StudentBadge as unknown as Record<string, unknown>, stores.badges),
    installModelMock(ImpactReport as unknown as Record<string, unknown>, stores.impactReports),
    installModelMock(AuditLog as unknown as Record<string, unknown>, stores.auditLogs),
    installModelMock(EventResponse as unknown as Record<string, unknown>, stores.eventResponses),
  ];

  const adminId = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();
  const otherNgoId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const otherStudentId = new mongoose.Types.ObjectId();
  const activeEventId = new mongoose.Types.ObjectId();
  const completedEventId = new mongoose.Types.ObjectId();
  const cancelledEventId = new mongoose.Types.ObjectId();

  stores.users.push(
    {_id: adminId, email: 'admin@vol.test', role: 'admin', status: 'approved', tokenVersion: 0},
    {_id: ngoId, email: 'ngo@vol.test', role: 'ngo', status: 'approved', tokenVersion: 0},
    {_id: otherNgoId, email: 'ngo2@vol.test', role: 'ngo', status: 'approved', tokenVersion: 0},
    {_id: studentId, email: 'student@vol.test', role: 'student', status: 'approved', tokenVersion: 0},
    {_id: otherStudentId, email: 'student2@vol.test', role: 'student', status: 'approved', tokenVersion: 0}
  );

  stores.studentProfiles.push({
    _id: new mongoose.Types.ObjectId(),
    userId: studentId,
    fullName: 'Asha Rao',
    email: 'student@vol.test',
    phone: '9999999999',
    rollNumber: '24CS001',
    institution: 'Campus Tech',
    department: 'CSE',
    yearOfStudy: '3',
    bio: 'Committed volunteer',
    skills: ['Teaching', 'First Aid'],
    totalCredits: 55,
    portfolioPublic: false,
    portfolioSlug: 'asha-rao',
    portfolioHeadline: 'Community Educator',
    portfolioShowSkills: true,
    portfolioShowCertificates: true,
    portfolioShowEvents: true,
    portfolioShowBadges: true,
  });

  stores.studentProfiles.push({
    _id: new mongoose.Types.ObjectId(),
    userId: otherStudentId,
    fullName: 'Rohan Mehta',
    institution: 'Campus Tech',
    department: 'ECE',
    yearOfStudy: '2',
    skills: ['Logistics'],
    portfolioPublic: false,
    portfolioSlug: 'rohan-mehta',
  });

  stores.ngoProfiles.push({
    _id: new mongoose.Types.ObjectId(),
    userId: ngoId,
    organizationName: 'Green Canopy Foundation',
  });

  const now = Date.now();
  stores.events.push(
    {
      _id: activeEventId,
      ngoUserId: ngoId,
      title: 'Urban Tree Plantation',
      description: 'Planting native saplings across city parks.',
      category: 'Environment',
      location: 'City Park Gate 2',
      isRemote: false,
      startDate: new Date(now),
      endDate: new Date(now + 2 * 3600_000),
      eventTimezone: 'Asia/Kolkata',
      status: 'published',
      maxVolunteers: 20,
      registeredCount: 1,
      updatedAt: new Date(now),
    },
    {
      _id: completedEventId,
      ngoUserId: ngoId,
      title: 'Digital Literacy Camp',
      description: 'Teaching basics of computing.',
      category: 'Education',
      location: 'Community Hall',
      isRemote: false,
      startDate: new Date(now - 72 * 3600_000),
      endDate: new Date(now - 68 * 3600_000),
      status: 'completed',
      maxVolunteers: 15,
      registeredCount: 1,
      updatedAt: new Date(now - 48 * 3600_000),
    },
    {
      _id: cancelledEventId,
      ngoUserId: ngoId,
      title: 'Cancelled River Cleanup',
      description: 'Cancelled due to weather advisory.',
      category: 'Environment',
      location: 'Riverfront',
      isRemote: false,
      startDate: new Date(now + 96 * 3600_000),
      endDate: new Date(now + 100 * 3600_000),
      status: 'cancelled',
      maxVolunteers: 20,
      registeredCount: 0,
      updatedAt: new Date(now - 3600_000),
    }
  );

  stores.registrations.push(
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: activeEventId,
      studentUserId: studentId,
      status: 'approved',
      registeredAt: new Date(now - 48 * 3600_000),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: completedEventId,
      studentUserId: studentId,
      status: 'approved',
      registeredAt: new Date(now - 120 * 3600_000),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: cancelledEventId,
      studentUserId: studentId,
      status: 'cancelled',
      registeredAt: new Date(now - 96 * 3600_000),
    }
  );

  stores.eventResponses.push({
    _id: new mongoose.Types.ObjectId(),
    eventId: activeEventId,
    studentUserId: otherStudentId,
    response: 'no',
    declineReason: 'schedule_conflict',
  });

  const tokens = {
    admin: signSessionToken({userId: String(adminId), role: 'admin', scope: 'full', tokenVersion: 0}),
    ngo: signSessionToken({userId: String(ngoId), role: 'ngo', scope: 'full', tokenVersion: 0}),
    otherNgo: signSessionToken({userId: String(otherNgoId), role: 'ngo', scope: 'full', tokenVersion: 0}),
    student: signSessionToken({userId: String(studentId), role: 'student', scope: 'full', tokenVersion: 0}),
    otherStudent: signSessionToken({userId: String(otherStudentId), role: 'student', scope: 'full', tokenVersion: 0}),
  };

  return {
    stores,
    ids: {
      adminId,
      ngoId,
      otherNgoId,
      studentId,
      otherStudentId,
      activeEventId,
      completedEventId,
      cancelledEventId,
    },
    tokens,
    cleanup() {
      env.jwtSecret = prevSecret;
      for (const fn of restores) fn();
      if (origReadyState) {
        Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
      }
    },
  };
}

test('QR Attendance lifecycle: signed token, check-in, duplicate guard, check-out, tamper/expiry/revoke/RBAC, NGO confirm', async () => {
  const world = setupWorld();
  const {baseUrl, close} = await startServer(buildTestApp());
  try {
    // Generate check-in QR session
    const genIn = await reqJson(
      `${baseUrl}/api/ngo/events/${world.ids.activeEventId}/qr-sessions`,
      {method: 'POST', token: world.tokens.ngo, body: {purpose: 'check_in', ttlMinutes: 60}}
    );
    assert.equal(genIn.status, 201);
    const inSession = genIn.data.session as Record<string, unknown>;
    const inToken = String(inSession.token || '');
    assert.ok(inToken.startsWith('VQ2.'));
    const inSessionId = String(inSession.id);

    // Cross-NGO cannot revoke session
    const badRevoke = await reqJson(
      `${baseUrl}/api/ngo/qr-sessions/${inSessionId}/revoke`,
      {method: 'POST', token: world.tokens.otherNgo}
    );
    assert.equal(badRevoke.status, 403);

    // Tampered signature rejected
    const tampered = `${inToken.slice(0, -3)}xyz`;
    const badSig = await reqJson(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      token: world.tokens.student,
      body: {token: tampered},
    });
    assert.equal(badSig.status, 401);

    // Non-registered student rejected
    const unregScan = await reqJson(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      token: world.tokens.otherStudent,
      body: {token: inToken},
    });
    assert.equal(unregScan.status, 403);

    // Valid check-in
    const scanIn = await reqJson(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      token: world.tokens.student,
      body: {token: inToken},
    });
    assert.equal(scanIn.status, 200);
    assert.equal((scanIn.data.record as Record<string, unknown>).status, 'checked_in');
    const qrCheckInId = String((scanIn.data.record as Record<string, unknown>).id);

    // Duplicate check-in blocked
    const dupIn = await reqJson(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      token: world.tokens.student,
      body: {token: inToken},
    });
    assert.equal(dupIn.status, 409);

    // Revoke session and verify blocked
    const rev = await reqJson(`${baseUrl}/api/ngo/qr-sessions/${inSessionId}/revoke`, {
      method: 'POST',
      token: world.tokens.ngo,
    });
    assert.equal(rev.status, 200);
    const afterRevoke = await reqJson(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      token: world.tokens.student,
      body: {token: inToken},
    });
    assert.equal(afterRevoke.status, 400);

    // Simulate check-in 2 hours ago, then generate & scan check-out
    world.stores.qrCheckIns[0].checkInAt = new Date(Date.now() - 2 * 3600_000);
    const genOut = await reqJson(
      `${baseUrl}/api/ngo/events/${world.ids.activeEventId}/qr-sessions`,
      {method: 'POST', token: world.tokens.ngo, body: {purpose: 'check_out', ttlMinutes: 60}}
    );
    assert.equal(genOut.status, 201);
    const outToken = String((genOut.data.session as Record<string, unknown>).token || '');

    const scanOut = await reqJson(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      token: world.tokens.student,
      body: {token: outToken},
    });
    assert.equal(scanOut.status, 200);
    const outRec = scanOut.data.record as Record<string, unknown>;
    assert.equal(outRec.status, 'checked_out');
    assert.ok(Number(outRec.calculatedHours) >= 1.9 && Number(outRec.calculatedHours) <= 2.1);

    // Duplicate check-out blocked
    const dupOut = await reqJson(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      token: world.tokens.student,
      body: {token: outToken},
    });
    assert.equal(dupOut.status, 409);

    // Cross-NGO cannot confirm
    const badConfirm = await reqJson(
      `${baseUrl}/api/ngo/qr-check-ins/${qrCheckInId}/confirm`,
      {method: 'POST', token: world.tokens.otherNgo}
    );
    assert.equal(badConfirm.status, 403);

    // Owner NGO confirms into verified Attendance with checkInMethod: 'qr'
    const okConfirm = await reqJson(
      `${baseUrl}/api/ngo/qr-check-ins/${qrCheckInId}/confirm`,
      {method: 'POST', token: world.tokens.ngo, body: {notes: 'Verified at gate'}}
    );
    assert.equal(okConfirm.status, 200);
    assert.equal(world.stores.attendances.length, 1);
    assert.equal(world.stores.attendances[0].checkInMethod, 'qr');
    assert.equal(world.stores.attendances[0].verificationStatus, 'verified');
  } finally {
    await close();
    world.cleanup();
  }
});

test('Feedback & Ratings: completed-only, participant-only, duplicate prevention, anonymized NGO view, admin moderation + AuditLog', async () => {
  const world = setupWorld();
  const {baseUrl, close} = await startServer(buildTestApp());
  try {
    // Active (non-completed) event rejected
    const notDone = await reqJson(
      `${baseUrl}/api/student/events/${world.ids.activeEventId}/feedback`,
      {
        method: 'POST',
        token: world.tokens.student,
        body: {organizationRating: 5, managementRating: 4, communicationRating: 5, safetyRating: 5},
      }
    );
    assert.equal(notDone.status, 400);

    // Non-participant rejected
    const nonPart = await reqJson(
      `${baseUrl}/api/student/events/${world.ids.completedEventId}/feedback`,
      {
        method: 'POST',
        token: world.tokens.otherStudent,
        body: {organizationRating: 4, managementRating: 4, communicationRating: 4, safetyRating: 4},
      }
    );
    assert.equal(nonPart.status, 403);

    // Valid submission
    const ok = await reqJson(
      `${baseUrl}/api/student/events/${world.ids.completedEventId}/feedback`,
      {
        method: 'POST',
        token: world.tokens.student,
        body: {
          organizationRating: 5,
          managementRating: 4,
          communicationRating: 5,
          safetyRating: 5,
          comment: 'Well organized camp!',
        },
      }
    );
    assert.equal(ok.status, 201);
    const feedbackId = String((ok.data.feedback as Record<string, unknown>).id);

    // Duplicate blocked
    const dup = await reqJson(
      `${baseUrl}/api/student/events/${world.ids.completedEventId}/feedback`,
      {
        method: 'POST',
        token: world.tokens.student,
        body: {organizationRating: 5, managementRating: 5, communicationRating: 5, safetyRating: 5},
      }
    );
    assert.equal(dup.status, 409);

    // NGO sees anonymized feedback (zero student PII)
    const ngoFb = await reqJson(
      `${baseUrl}/api/ngo/events/${world.ids.completedEventId}/feedback`,
      {token: world.tokens.ngo}
    );
    assert.equal(ngoFb.status, 200);
    const serialized = JSON.stringify(ngoFb.data);
    assert.ok(!serialized.includes('student@vol.test'));
    assert.ok(!serialized.includes('Asha Rao'));
    assert.ok(!serialized.includes('24CS001'));

    // Admin moderates feedback and logs AuditLog
    const mod = await reqJson(
      `${baseUrl}/api/admin/feedback/${feedbackId}/moderate`,
      {
        method: 'PATCH',
        token: world.tokens.admin,
        body: {moderationStatus: 'flagged', moderationNote: 'Routine review'},
      }
    );
    assert.equal(mod.status, 200);
    assert.equal(world.stores.feedbacks[0].moderationStatus, 'flagged');
    assert.ok(world.stores.auditLogs.some((l) => l.action === 'ADMIN_FEEDBACK_MODERATED'));
  } finally {
    await close();
    world.cleanup();
  }
});

test('Badges & Public Portfolio: verified-only idempotent badges, private 404, PII stripped, section toggles, duplicate slug 409', async () => {
  const world = setupWorld();
  const {baseUrl, close} = await startServer(buildTestApp());
  try {
    // Unverified ('marked') attendance must NOT award badges
    world.stores.attendances.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: world.ids.completedEventId,
      studentUserId: world.ids.studentId,
      status: 'present',
      verificationStatus: 'marked',
      hoursServed: 12,
    });
    const unverifiedSync = await syncStudentBadges(world.ids.studentId);
    assert.equal(unverifiedSync.metrics.verifiedEvents, 0);
    assert.equal(unverifiedSync.awarded.length, 0);

    // Verified attendance + certificate + credits award badges idempotently
    world.stores.attendances[0].verificationStatus = 'verified';
    world.stores.attendances[0].verifiedAt = new Date();
    world.stores.certificates.push({
      _id: new mongoose.Types.ObjectId(),
      studentUserId: world.ids.studentId,
      status: 'issued',
      certificateCode: 'CERT-2026-001',
      eventTitle: 'Digital Literacy Camp',
      ngoName: 'Green Canopy Foundation',
      hoursServed: 12,
      issuedAt: new Date(),
    });
    world.stores.credits.push({
      _id: new mongoose.Types.ObjectId(),
      studentUserId: world.ids.studentId,
      credits: 55,
    });

    const first = await syncStudentBadges(world.ids.studentId);
    const second = await syncStudentBadges(world.ids.studentId);
    assert.equal(first.awarded.length, second.awarded.length);
    assert.ok(first.awarded.some((b) => b.code === 'FIRST_STEP'));
    assert.ok(first.awarded.some((b) => b.code === 'FIVE_HOURS'));
    assert.ok(first.awarded.some((b) => b.code === 'CERTIFIED_VOLUNTEER'));
    assert.ok(first.awarded.some((b) => b.code === 'CREDIT_BUILDER_50'));

    // Private portfolio returns 404
    const priv = await reqJson(`${baseUrl}/api/portfolios/asha-rao`);
    assert.equal(priv.status, 404);

    // Duplicate slug rejected
    const dupSlug = await reqJson(`${baseUrl}/api/student/portfolio`, {
      method: 'PUT',
      token: world.tokens.student,
      body: {portfolioPublic: true, portfolioSlug: 'rohan-mehta'},
    });
    assert.equal(dupSlug.status, 409);

    // Publish with skills hidden
    const pub = await reqJson(`${baseUrl}/api/student/portfolio`, {
      method: 'PUT',
      token: world.tokens.student,
      body: {portfolioPublic: true, portfolioSlug: 'asha-rao', portfolioShowSkills: false},
    });
    assert.equal(pub.status, 200);

    const view = await reqJson(`${baseUrl}/api/portfolios/asha-rao`);
    assert.equal(view.status, 200);
    const bodyStr = JSON.stringify(view.data);
    assert.ok(!bodyStr.includes('student@vol.test'));
    assert.ok(!bodyStr.includes('9999999999'));
    assert.ok(!bodyStr.includes('24CS001'));
    const portfolio = view.data.portfolio as Record<string, unknown>;
    assert.equal(portfolio.fullName, 'Asha Rao');
    assert.deepEqual(portfolio.skills, []);
    assert.ok(Array.isArray(portfolio.certificates) && portfolio.certificates.length === 1);
  } finally {
    await close();
    world.cleanup();
  }
});

test('Impact Reports & Exports: reported vs verified workflow, edit resets status, cross-NGO 403, CSV formula neutralization, valid PDF', async () => {
  const world = setupWorld();
  const {baseUrl, close} = await startServer(buildTestApp());
  try {
    // Cross-NGO denied
    const badNgo = await reqJson(
      `${baseUrl}/api/ngo/events/${world.ids.completedEventId}/impact-report`,
      {
        method: 'PUT',
        token: world.tokens.otherNgo,
        body: {beneficiariesReached: 100, activitiesSummary: 'Unauthorized update attempt'},
      }
    );
    assert.equal(badNgo.status, 403);

    // Owner NGO submits report -> status 'reported'
    const save1 = await reqJson(
      `${baseUrl}/api/ngo/events/${world.ids.completedEventId}/impact-report`,
      {
        method: 'PUT',
        token: world.tokens.ngo,
        body: {
          beneficiariesReached: 120,
          activitiesSummary: 'Conducted four hands-on digital literacy workshops for elders.',
          measurableOutcomes: [{metric: 'Devices configured', value: '45', unit: 'phones'}],
          evidenceUrls: ['https://example.org/evidence-report'],
        },
      }
    );
    assert.equal(save1.status, 200);
    const rep = save1.data.report as Record<string, unknown>;
    assert.equal(rep.verificationStatus, 'reported');
    const reportId = String(rep._id);

    // Admin verifies report -> AuditLog created
    const verify = await reqJson(
      `${baseUrl}/api/admin/impact-reports/${reportId}/verify`,
      {
        method: 'PATCH',
        token: world.tokens.admin,
        body: {verificationStatus: 'verified', verificationNote: 'Verified against attendance sheet'},
      }
    );
    assert.equal(verify.status, 200);
    assert.equal(world.stores.impactReports[0].verificationStatus, 'verified');
    assert.ok(world.stores.auditLogs.some((l) => l.action === 'ADMIN_IMPACT_REPORT_REVIEWED'));

    // Admin analytics reflects verified beneficiaries distinctly from total reported
    const adminAn = await reqJson(`${baseUrl}/api/admin/analytics`, {token: world.tokens.admin});
    assert.equal(adminAn.status, 200);
    const adminAnalytics = adminAn.data.analytics as Record<string, unknown>;
    const impact = adminAnalytics.impact as Record<string, unknown>;
    assert.equal(impact.verifiedBeneficiaries, 120);
    assert.equal(impact.reportedBeneficiaries, 120);

    // NGO edits report after verification -> resets to 'reported'
    const save2 = await reqJson(
      `${baseUrl}/api/ngo/events/${world.ids.completedEventId}/impact-report`,
      {
        method: 'PUT',
        token: world.tokens.ngo,
        body: {
          beneficiariesReached: 150,
          activitiesSummary: 'Updated beneficiary count after adding evening session.',
        },
      }
    );
    assert.equal(save2.status, 200);
    assert.equal((save2.data.report as Record<string, unknown>).verificationStatus, 'reported');

    const adminAnAfter = await reqJson(`${baseUrl}/api/admin/analytics`, {token: world.tokens.admin});
    assert.equal(adminAnAfter.status, 200);
    const impactAfter = (adminAnAfter.data.analytics as Record<string, unknown>).impact as Record<string, unknown>;
    assert.equal(impactAfter.reportedBeneficiaries, 150);
    assert.equal(impactAfter.verifiedBeneficiaries, 0);

    // CSV formula neutralization
    const csv = buildCsvDocument(['Name', 'Formula'], [['Safe', '=cmd|"/C calc"!A0']]);
    assert.ok(csv.includes(`"'=cmd|`));

    // PDF export starts with %PDF-
    const pdfBytes = await buildStructuredPdfReport({
      title: 'Impact Summary',
      subtitle: 'Unit test report',
      verificationLabel: 'Reported',
      sections: [{heading: 'Overview', lines: ['Beneficiaries: 150']}],
    });
    assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');

    const dlPdf = await reqJson(
      `${baseUrl}/api/ngo/events/${world.ids.completedEventId}/impact-report/export?format=pdf`,
      {token: world.tokens.ngo}
    );
    assert.equal(dlPdf.status, 200);
    assert.ok(dlPdf.headers.get('content-type')?.includes('application/pdf'));
    assert.ok(dlPdf.text.startsWith('%PDF-'));
  } finally {
    await close();
    world.cleanup();
  }
});

test('Calendar integration: ICS VALARM reminders, SEQUENCE, cancellation METHOD:CANCEL, Google URL null on cancel', async () => {
  const world = setupWorld();
  const {baseUrl, close} = await startServer(buildTestApp());
  try {
    const start = new Date('2026-12-28T09:00:00Z');
    const end = new Date('2026-12-28T12:00:00Z');

    const activeIcs = buildEventIcs({
      eventId: 'evt1',
      title: 'Park Cleanup',
      description: 'Bring gloves',
      location: 'Main Gate',
      isRemote: false,
      startDate: start,
      endDate: end,
      status: 'published',
      organizerName: 'Green Canopy',
      updatedAt: start,
    });
    assert.ok(activeIcs.content.includes('BEGIN:VALARM'));
    assert.ok(activeIcs.content.includes('TRIGGER:-P1D'));
    assert.ok(activeIcs.content.includes('TRIGGER:-PT1H'));
    assert.ok(activeIcs.content.includes('SEQUENCE:'));
    assert.ok(activeIcs.content.includes('METHOD:PUBLISH'));

    const cancelIcs = buildEventIcs({
      eventId: 'evt1',
      title: 'Park Cleanup',
      description: 'Cancelled',
      location: 'Main Gate',
      isRemote: false,
      startDate: start,
      endDate: end,
      status: 'cancelled',
      updatedAt: end,
    });
    assert.ok(cancelIcs.content.includes('METHOD:CANCEL'));
    assert.ok(cancelIcs.content.includes('STATUS:CANCELLED'));
    assert.ok(!cancelIcs.content.includes('BEGIN:VALARM'));

    assert.ok(
      buildGoogleCalendarUrl({
        eventId: 'evt1',
        title: 'Park Cleanup',
        description: 'Bring gloves',
        location: 'Main Gate',
        isRemote: false,
        startDate: start,
        endDate: end,
        status: 'published',
      })?.startsWith('https://calendar.google.com/calendar/render?')
    );
    assert.equal(
      buildGoogleCalendarUrl({
        eventId: 'evt1',
        title: 'Park Cleanup',
        description: 'Cancelled',
        location: 'Main Gate',
        isRemote: false,
        startDate: start,
        endDate: end,
        status: 'cancelled',
      }),
      null
    );

    // Endpoint test for active vs cancelled events
    const linkRes = await reqJson(
      `${baseUrl}/api/student/events/${world.ids.cancelledEventId}/calendar-links`,
      {token: world.tokens.student}
    );
    assert.equal(linkRes.status, 200);
    assert.equal(linkRes.data.googleCalendarUrl, null);

    const icsRes = await reqJson(
      `${baseUrl}/api/student/events/${world.ids.activeEventId}/calendar.ics`,
      {token: world.tokens.student}
    );
    assert.equal(icsRes.status, 200);
    assert.ok(icsRes.headers.get('content-type')?.includes('text/calendar'));
    assert.ok(icsRes.text.includes('BEGIN:VCALENDAR'));
  } finally {
    await close();
    world.cleanup();
  }
});

test('Analytics RBAC checks & NGO decline reasons aggregation from EventResponse', async () => {
  const world = setupWorld();
  const {baseUrl, close} = await startServer(buildTestApp());
  try {
    // Student blocked from NGO & Admin analytics
    const sToNgo = await reqJson(`${baseUrl}/api/ngo/analytics`, {token: world.tokens.student});
    assert.equal(sToNgo.status, 403);
    const sToAdmin = await reqJson(`${baseUrl}/api/admin/analytics`, {token: world.tokens.student});
    assert.equal(sToAdmin.status, 403);

    // NGO blocked from Admin analytics
    const nToAdmin = await reqJson(`${baseUrl}/api/admin/analytics`, {token: world.tokens.ngo});
    assert.equal(nToAdmin.status, 403);

    // NGO analytics aggregates decline reasons from EventResponse
    const ngoAn = await reqJson(`${baseUrl}/api/ngo/analytics`, {token: world.tokens.ngo});
    assert.equal(ngoAn.status, 200);
    const ngoAnalytics = ngoAn.data.analytics as Record<string, unknown>;
    assert.deepEqual(ngoAnalytics.declineReasonCounts, {schedule_conflict: 1});
  } finally {
    await close();
    world.cleanup();
  }
});

test('SignInPanel SSR omits Administrator Initialization panel while backend /api/auth/bootstrap-status remains active', async () => {
  const world = setupWorld();
  const {baseUrl, close} = await startServer(buildTestApp());
  try {
    const html = renderToStaticMarkup(
      React.createElement(
        AuthProvider,
        null,
        React.createElement(SignInPanel, {
          onSwitchToRegister: () => undefined,
          onSwitchToResubmit: () => undefined,
        })
      )
    );
    assert.ok(html.includes('Sign in to VOLUNTEERLY'));
    assert.ok(!html.includes('Administrator Initialization'));
    assert.ok(!html.includes('ADMIN_BOOTSTRAP_KEY'));

    // Backend bootstrap status route remains intact
    const bs = await reqJson(`${baseUrl}/api/auth/bootstrap-status`);
    assert.equal(bs.status, 200);
    assert.equal(bs.data.success, true);
  } finally {
    await close();
    world.cleanup();
  }
});
