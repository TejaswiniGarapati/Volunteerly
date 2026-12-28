import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {globalErrorHandler, notFoundApiHandler} from '../backend/middleware/errorHandler.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Event} from '../backend/models/Event.ts';
import {EventQrSession} from '../backend/models/EventQrSession.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {OutdoorSafetyDeclaration} from '../backend/models/OutdoorSafetyDeclaration.ts';
import {QrCheckIn} from '../backend/models/QrCheckIn.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {StudentSafetyAcknowledgement} from '../backend/models/StudentSafetyAcknowledgement.ts';
import {User} from '../backend/models/User.ts';
import adminRouter from '../backend/routes/adminRoutes.ts';
import ngoRouter from '../backend/routes/ngoRoutes.ts';
import studentRouter from '../backend/routes/studentRoutes.ts';
import {
  confirmQrAttendanceRecord,
  generateEventQrSession,
  getNgoEventQrOverview,
  processStudentQrScan,
  revokeEventQrSession,
} from '../backend/services/qrAttendanceService.ts';
import {
  enumerateEventDays,
  formatLocalDateKey,
  getLocalDayBounds,
  resolveLocalDateTimeInTimezone,
} from '../backend/utils/eventDays.ts';

if (!env.jwtSecret) {
  (env as {jwtSecret: string}).jwtSecret = 'test-event-day-qr-secret-key-0123456789abcdef';
}

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/ngo', ngoRouter);
  app.use('/api/student', studentRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);
  return app;
}

type Doc = Record<string, any>;

function cloneDoc<T>(v: T): T {
  if (v === null || v === undefined) return v;
  if (v instanceof Date) return new Date(v.getTime()) as unknown as T;
  if (v instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(v.toHexString()) as unknown as T;
  if (Array.isArray(v)) return v.map(cloneDoc) as unknown as T;
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = cloneDoc(val);
    }
    return out as T;
  }
  return v;
}

function getByPath(obj: Doc, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') return (acc as Doc)[part];
    return undefined;
  }, obj);
}

function setByPath(obj: Doc, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur: Doc = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

function matches(doc: Doc, filter: Doc = {}): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(expected)) {
      if (!expected.some((sub) => matches(doc, sub))) return false;
      continue;
    }
    if (key === '$and' && Array.isArray(expected)) {
      if (!expected.every((sub) => matches(doc, sub))) return false;
      continue;
    }
    const actual = getByPath(doc, key);
    if (expected === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
    }
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !(expected instanceof mongoose.Types.ObjectId) &&
      !Array.isArray(expected)
    ) {
      const ops = expected as Doc;
      if ('$in' in ops) {
        const list = (ops.$in as unknown[]).map((x) => String(x));
        if (!list.includes(String(actual))) return false;
      }
      if ('$exists' in ops) {
        const exists = actual !== undefined && actual !== null;
        if (Boolean(ops.$exists) !== exists) return false;
      }
      continue;
    }
    if (actual instanceof Date && expected instanceof Date) {
      if (actual.getTime() !== expected.getTime()) return false;
      continue;
    }
    if (String(actual) !== String(expected)) return false;
  }
  return true;
}

function makeQuery<T>(resolve: () => T) {
  let limitVal: number | null = null;
  let sortSpec: Record<string, number> | null = null;
  const apply = (): any => {
    let val: any = resolve();
    if (Array.isArray(val)) {
      if (sortSpec) {
        const entries = Object.entries(sortSpec);
        val = [...val].sort((a, b) => {
          for (const [k, dir] of entries) {
            const av = a[k] instanceof Date ? a[k].getTime() : a[k] ?? '';
            const bv = b[k] instanceof Date ? b[k].getTime() : b[k] ?? '';
            if (av < bv) return -1 * dir;
            if (av > bv) return 1 * dir;
          }
          return 0;
        });
      }
      if (limitVal !== null) val = val.slice(0, limitVal);
    }
    return val;
  };
  const q: any = {
    select: () => q,
    sort: (s: Record<string, number>) => {
      sortSpec = s;
      return q;
    },
    limit: (n: number) => {
      limitVal = n;
      return q;
    },
    lean: async () => cloneDoc(apply()),
    then: (onFulfilled: any, onRejected: any) =>
      Promise.resolve(apply()).then(onFulfilled, onRejected),
  };
  return q;
}

function installMock(
  model: any,
  store: Doc[],
  options?: {uniqueKeys?: string[]}
): () => void {
  const keys = ['find', 'findOne', 'findById', 'create', 'updateOne', 'updateMany', 'findOneAndUpdate'];
  const orig = new Map<string, any>();
  for (const k of keys) orig.set(k, model[k]);

  const wrapDoc = (raw: Doc) => {
    const doc = cloneDoc(raw);
    doc.save = async () => {
      const idx = store.findIndex((r) => String(r._id) === String(doc._id));
      if (idx >= 0) store[idx] = cloneDoc({...doc, save: undefined, updatedAt: new Date()});
      else store.push(cloneDoc({...doc, save: undefined}));
      return doc;
    };
    return doc;
  };

  model.find = (filter: Doc = {}) => makeQuery(() => store.filter((d) => matches(d, filter)).map(wrapDoc));
  model.findOne = (filter: Doc = {}) =>
    makeQuery(() => {
      const hit = store.find((d) => matches(d, filter));
      return hit ? wrapDoc(hit) : null;
    });
  model.findById = (id: unknown) =>
    makeQuery(() => {
      const hit = store.find((d) => String(d._id) === String(id));
      return hit ? wrapDoc(hit) : null;
    });
  model.create = async (input: Doc) => {
    // Enforce simulated unique index atomically (synchronous check before push)
    if (options?.uniqueKeys?.length) {
      const conflict = store.find((existing) =>
        options.uniqueKeys!.every((k) => String(existing[k] ?? '') === String(input[k] ?? ''))
      );
      if (conflict) {
        const dup = new Error('E11000 duplicate key error');
        (dup as any).code = 11000;
        throw dup;
      }
    }
    const now = new Date();
    const doc: Doc = {
      _id: input._id || new mongoose.Types.ObjectId(),
      ...cloneDoc(input),
      createdAt: input.createdAt || now,
      updatedAt: input.updatedAt || now,
    };
    if (Array.isArray(doc.dailyRecords) === false && model === Attendance) {
      doc.dailyRecords = [];
    }
    store.push(doc);
    return wrapDoc(doc);
  };
  model.updateOne = async (filter: Doc, update: Doc) => {
    const hit = store.find((d) => matches(d, filter));
    if (!hit) return {matchedCount: 0, modifiedCount: 0};
    if (update.$set) for (const [k, v] of Object.entries(update.$set)) setByPath(hit, k, cloneDoc(v));
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc as Record<string, number>)) {
        setByPath(hit, k, Number(getByPath(hit, k) || 0) + Number(v));
      }
    }
    hit.updatedAt = new Date();
    return {matchedCount: 1, modifiedCount: 1};
  };
  model.updateMany = async (filter: Doc, update: Doc) => {
    let count = 0;
    for (const hit of store) {
      if (!matches(hit, filter)) continue;
      if (update.$set) for (const [k, v] of Object.entries(update.$set)) setByPath(hit, k, cloneDoc(v));
      hit.updatedAt = new Date();
      count++;
    }
    return {matchedCount: count, modifiedCount: count};
  };
  model.findOneAndUpdate = async (filter: Doc, update: Doc, opts?: {upsert?: boolean}) => {
    let hit = store.find((d) => matches(d, filter));
    if (!hit) {
      if (!opts?.upsert) return null;
      hit = {_id: new mongoose.Types.ObjectId(), ...cloneDoc(filter), createdAt: new Date()};
      store.push(hit);
    }
    if (update.$set) for (const [k, v] of Object.entries(update.$set)) setByPath(hit, k, cloneDoc(v));
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc as Record<string, number>)) {
        setByPath(hit, k, Number(getByPath(hit, k) || 0) + Number(v));
      }
    }
    hit.updatedAt = new Date();
    return wrapDoc(hit);
  };

  return () => {
    for (const [k, v] of orig.entries()) model[k] = v;
  };
}

function setupWorld() {
  const stores = {
    users: [] as Doc[],
    events: [] as Doc[],
    ngoProfiles: [] as Doc[],
    studentProfiles: [] as Doc[],
    registrations: [] as Doc[],
    qrSessions: [] as Doc[],
    qrCheckIns: [] as Doc[],
    attendances: [] as Doc[],
    auditLogs: [] as Doc[],
    safetyDecls: [] as Doc[],
    safetyAcks: [] as Doc[],
  };

  const prevReady = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', {value: 1, configurable: true});

  const restores = [
    installMock(User, stores.users),
    installMock(Event, stores.events),
    installMock(NgoProfile, stores.ngoProfiles),
    installMock(StudentProfile, stores.studentProfiles),
    installMock(Registration, stores.registrations),
    installMock(EventQrSession, stores.qrSessions, {uniqueKeys: ['tokenHash']}),
    installMock(QrCheckIn, stores.qrCheckIns, {uniqueKeys: ['eventId', 'studentUserId', 'eventDayKey']}),
    installMock(Attendance, stores.attendances, {uniqueKeys: ['eventId', 'studentUserId']}),
    installMock(AuditLog, stores.auditLogs),
    installMock(OutdoorSafetyDeclaration, stores.safetyDecls),
    installMock(StudentSafetyAcknowledgement, stores.safetyAcks),
  ];

  const ngoA = new mongoose.Types.ObjectId();
  const ngoB = new mongoose.Types.ObjectId();
  const studentA = new mongoose.Types.ObjectId();
  const studentB = new mongoose.Types.ObjectId();
  const admin = new mongoose.Types.ObjectId();

  stores.users.push(
    {_id: ngoA, email: 'ngoa@test.org', role: 'ngo', status: 'approved', mustChangePassword: false, isActive: true, tokenVersion: 0},
    {_id: ngoB, email: 'ngob@test.org', role: 'ngo', status: 'approved', mustChangePassword: false, isActive: true, tokenVersion: 0},
    {_id: studentA, email: 'studenta@test.edu', role: 'student', status: 'approved', mustChangePassword: false, isActive: true, tokenVersion: 0},
    {_id: studentB, email: 'studentb@test.edu', role: 'student', status: 'approved', mustChangePassword: false, isActive: true, tokenVersion: 0},
    {_id: admin, email: 'admin@test.org', role: 'admin', status: 'approved', mustChangePassword: false, isActive: true, tokenVersion: 0}
  );
  stores.ngoProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: ngoA, organizationName: 'Alpha Relief NGO'},
    {_id: new mongoose.Types.ObjectId(), userId: ngoB, organizationName: 'Beta Relief NGO'}
  );
  stores.studentProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: studentA, fullName: 'Aarav Patel', institution: 'IIT Delhi'},
    {_id: new mongoose.Types.ObjectId(), userId: studentB, fullName: 'Maya Singh', institution: 'DU'}
  );

  const tokens = {
    ngoA: signSessionToken({userId: String(ngoA), role: 'ngo', scope: 'full', tokenVersion: 0}),
    ngoB: signSessionToken({userId: String(ngoB), role: 'ngo', scope: 'full', tokenVersion: 0}),
    studentA: signSessionToken({userId: String(studentA), role: 'student', scope: 'full', tokenVersion: 0}),
    studentB: signSessionToken({userId: String(studentB), role: 'student', scope: 'full', tokenVersion: 0}),
    admin: signSessionToken({userId: String(admin), role: 'admin', scope: 'full', tokenVersion: 0}),
  };

  const restore = () => {
    restores.forEach((r) => r());
    Object.defineProperty(mongoose.connection, 'readyState', {value: prevReady, configurable: true});
  };

  return {stores, ids: {ngoA, ngoB, studentA, studentB, admin}, tokens, restore};
}

function makeEvent(
  ngoUserId: mongoose.Types.ObjectId,
  startIso: string,
  endIso: string,
  extra: Partial<Doc> = {}
): Doc {
  return {
    _id: new mongoose.Types.ObjectId(),
    ngoUserId,
    title: 'Event Day QR Test Drive',
    description: 'Testing strict event-day QR attendance.',
    category: 'Community',
    location: 'Delhi',
    startDate: new Date(startIso),
    endDate: new Date(endIso),
    eventTimezone: 'Asia/Kolkata',
    status: 'published',
    isOutdoor: false,
    maxVolunteers: 50,
    registeredCount: 1,
    ...extra,
  };
}

test('Scenarios 1–8: 1-day, 2-day, 3-day events enforce exact event-day generation and cross-day QR rejection', async () => {
  const w = setupWorld();
  try {
    // 1-day event: 2026-06-10 in Asia/Kolkata
    const oneDay = makeEvent(
      w.ids.ngoA,
      resolveLocalDateTimeInTimezone('2026-06-10', 9, 0, 0, 0, 'Asia/Kolkata').toISOString(),
      resolveLocalDateTimeInTimezone('2026-06-10', 17, 0, 0, 0, 'Asia/Kolkata').toISOString()
    );
    w.stores.events.push(oneDay);
    w.stores.registrations.push({_id: new mongoose.Types.ObjectId(), eventId: oneDay._id, studentUserId: w.ids.studentA, status: 'approved'});

    const dayBefore = resolveLocalDateTimeInTimezone('2026-06-09', 23, 59, 0, 0, 'Asia/Kolkata');
    const onDay = resolveLocalDateTimeInTimezone('2026-06-10', 10, 0, 0, 0, 'Asia/Kolkata');
    const onDayOut = resolveLocalDateTimeInTimezone('2026-06-10', 14, 0, 0, 0, 'Asia/Kolkata');
    const dayAfter = resolveLocalDateTimeInTimezone('2026-06-11', 0, 1, 0, 0, 'Asia/Kolkata');

    // Scenario 4: before event day rejected
    const earlyGen = await generateEventQrSession({eventId: String(oneDay._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', now: dayBefore});
    assert.equal(earlyGen.ok, false);
    assert.equal(earlyGen.errorCode, 'QR_BEFORE_EVENT_DAY');

    // Scenario 5: correct event day succeeds
    const validIn = await generateEventQrSession({eventId: String(oneDay._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', ttlMinutes: 300, now: onDay});
    assert.equal(validIn.ok, true);
    assert.equal(validIn.session.eventDayKey, '2026-06-10');
    assert.equal(validIn.session.eventDayNumber, 1);
    assert.equal(validIn.session.totalDays, 1);
    assert.ok(validIn.session.token.startsWith('VQ2.'));

    const scanIn1 = await processStudentQrScan({studentUserId: w.ids.studentA, token: validIn.session.token, now: onDay});
    assert.equal(scanIn1.ok, true);
    assert.equal(scanIn1.action, 'checked_in');
    assert.equal(scanIn1.record.eventDayKey, '2026-06-10');

    const validOut = await generateEventQrSession({eventId: String(oneDay._id), ngoUserId: w.ids.ngoA, purpose: 'check_out', ttlMinutes: 120, now: onDayOut});
    assert.equal(validOut.ok, true);
    const scanOut1 = await processStudentQrScan({studentUserId: w.ids.studentA, token: validOut.session.token, now: onDayOut});
    assert.equal(scanOut1.ok, true);
    assert.equal(scanOut1.record.calculatedHours, 4);

    // Scenario 6: after event day rejected
    const lateGen = await generateEventQrSession({eventId: String(oneDay._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', now: dayAfter});
    assert.equal(lateGen.ok, false);
    assert.equal(lateGen.errorCode, 'QR_AFTER_EVENT_DAY');

    // 2-day event: 2026-07-01 to 2026-07-02
    const twoDay = makeEvent(
      w.ids.ngoA,
      resolveLocalDateTimeInTimezone('2026-07-01', 9, 0, 0, 0, 'Asia/Kolkata').toISOString(),
      resolveLocalDateTimeInTimezone('2026-07-02', 17, 0, 0, 0, 'Asia/Kolkata').toISOString()
    );
    w.stores.events.push(twoDay);
    w.stores.registrations.push({_id: new mongoose.Types.ObjectId(), eventId: twoDay._id, studentUserId: w.ids.studentA, status: 'approved'});

    const d1 = resolveLocalDateTimeInTimezone('2026-07-01', 9, 30, 0, 0, 'Asia/Kolkata');
    const d2 = resolveLocalDateTimeInTimezone('2026-07-02', 9, 30, 0, 0, 'Asia/Kolkata');

    const twoD1 = await generateEventQrSession({eventId: String(twoDay._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', ttlMinutes: 480, now: d1});
    const twoD2 = await generateEventQrSession({eventId: String(twoDay._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', ttlMinutes: 480, now: d2});
    assert.equal(twoD1.ok, true);
    assert.equal(twoD2.ok, true);
    assert.notEqual(twoD1.session.token, twoD2.session.token);
    assert.equal(twoD1.session.eventDayNumber, 1);
    assert.equal(twoD2.session.eventDayNumber, 2);
    assert.equal(twoD2.session.totalDays, 2);

    // Scenario 7: previous-day QR fails next day
    // Also force session expiry artificially forward to verify event-day check rejects even if unexpired!
    const d1SessionRow = w.stores.qrSessions.find((s) => String(s._id) === twoD1.session.id)!;
    d1SessionRow.expiresAt = new Date(d2.getTime() + 3600_000);
    // Re-sign is NOT needed — token still has dayEnd expiry, so test with d1 token at d2 midnight+1s where expiry is bypassed? Wait: we test valid check using real d1 token where day has rolled over
    const d1Late = resolveLocalDateTimeInTimezone('2026-07-01', 23, 55, 0, 0, 'Asia/Kolkata');
    const clampedD1 = await generateEventQrSession({eventId: String(twoDay._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', ttlMinutes: 480, now: d1Late});
    assert.equal(clampedD1.ok, true);
    // Expiry strictly clamped inside 2026-07-01
    assert.equal(formatLocalDateKey(clampedD1.session.expiresAt, 'Asia/Kolkata'), '2026-07-01');

    // Construct an unexpired VQ2 token pointing to Day 1 and present it on Day 2 -> must reject QR_WRONG_DAY_PAST
    const futureExp = d2.getTime() + 3600_000;
    const noncePast = crypto.randomBytes(16).toString('base64url');
    const payloadPast = `VQ2.${twoDay._id}.2026-07-01.1.check_in.${noncePast}.${futureExp}`;
    const sigPast = crypto.createHmac('sha256', env.jwtSecret || '').update(payloadPast).digest('base64url');
    const tokenPast = `${payloadPast}.${sigPast}`;
    w.stores.qrSessions.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: twoDay._id,
      ngoUserId: w.ids.ngoA,
      purpose: 'check_in',
      eventDayKey: '2026-07-01',
      eventDayNumber: 1,
      eventTimezone: 'Asia/Kolkata',
      tokenHash: crypto.createHash('sha256').update(tokenPast).digest('hex'),
      nonce: noncePast,
      validFrom: d1,
      expiresAt: new Date(futureExp),
      revokedAt: null,
      usedCount: 0,
    });
    const wrongPast = await processStudentQrScan({studentUserId: w.ids.studentA, token: tokenPast, now: d2});
    assert.equal(wrongPast.ok, false);
    assert.equal(wrongPast.errorCode, 'QR_WRONG_DAY_PAST');

    // Scenario 8: future-day QR fails early (QR_WRONG_DAY_FUTURE)
    const wrongFuture = await processStudentQrScan({studentUserId: w.ids.studentA, token: twoD2.session.token, now: d1});
    assert.equal(wrongFuture.ok, false);
    assert.equal(wrongFuture.errorCode, 'QR_WRONG_DAY_FUTURE');

    // Scenario 3: 3-day event with 3 distinct QRs & per-day summary
    const threeDay = makeEvent(
      w.ids.ngoA,
      resolveLocalDateTimeInTimezone('2026-08-10', 8, 0, 0, 0, 'Asia/Kolkata').toISOString(),
      resolveLocalDateTimeInTimezone('2026-08-12', 18, 0, 0, 0, 'Asia/Kolkata').toISOString()
    );
    w.stores.events.push(threeDay);
    const issuedTokens = new Set<string>();
    for (const dayStr of ['2026-08-10', '2026-08-11', '2026-08-12']) {
      const r = await generateEventQrSession({
        eventId: String(threeDay._id),
        ngoUserId: w.ids.ngoA,
        purpose: 'check_in',
        now: resolveLocalDateTimeInTimezone(dayStr, 10, 0, 0, 0, 'Asia/Kolkata'),
      });
      assert.equal(r.ok, true);
      issuedTokens.add(r.session.token);
    }
    assert.equal(issuedTokens.size, 3);
    const ov = await getNgoEventQrOverview({
      eventId: String(threeDay._id),
      ngoUserId: w.ids.ngoA,
      now: resolveLocalDateTimeInTimezone('2026-08-11', 12, 0, 0, 0, 'Asia/Kolkata'),
    });
    assert.equal(ov.ok, true);
    assert.equal(ov.days.length, 3);
    assert.equal(ov.event.currentDayNumber, 2);
  } finally {
    w.restore();
  }
});

test('Scenarios 9–10: Timezone, midnight boundary, and DST spring-forward/fall-back handling', async () => {
  const w = setupWorld();
  try {
    // 2026-03-08 is US DST spring-forward in America/New_York (23-hour day)
    const springBounds = getLocalDayBounds('2026-03-08', 'America/New_York');
    const springHours = (springBounds.dayEnd.getTime() + 1 - springBounds.dayStart.getTime()) / 3600_000;
    assert.equal(springHours, 23);

    // 2026-11-01 is US DST fall-back in America/New_York (25-hour day)
    const fallBounds = getLocalDayBounds('2026-11-01', 'America/New_York');
    const fallHours = (fallBounds.dayEnd.getTime() + 1 - fallBounds.dayStart.getTime()) / 3600_000;
    assert.equal(fallHours, 25);

    // Midnight boundary difference: 2026-06-10 23:00 UTC is 2026-06-11 04:30 IST, but 2026-06-10 19:00 EDT
    const utcMoment = new Date('2026-06-10T23:00:00.000Z');
    assert.equal(formatLocalDateKey(utcMoment, 'Asia/Kolkata'), '2026-06-11');
    assert.equal(formatLocalDateKey(utcMoment, 'America/New_York'), '2026-06-10');

    const nyEvent = makeEvent(
      w.ids.ngoA,
      resolveLocalDateTimeInTimezone('2026-06-10', 8, 0, 0, 0, 'America/New_York').toISOString(),
      resolveLocalDateTimeInTimezone('2026-06-10', 22, 0, 0, 0, 'America/New_York').toISOString(),
      {eventTimezone: 'America/New_York'}
    );
    w.stores.events.push(nyEvent);

    // Succeeds in America/New_York at 2026-06-10T23:00Z (still June 10 EDT!)
    const nyOk = await generateEventQrSession({
      eventId: String(nyEvent._id),
      ngoUserId: w.ids.ngoA,
      purpose: 'check_in',
      ttlMinutes: 480,
      now: utcMoment,
    });
    assert.equal(nyOk.ok, true);
    assert.equal(nyOk.session.eventDayKey, '2026-06-10');
    assert.equal(formatLocalDateKey(nyOk.session.expiresAt, 'America/New_York'), '2026-06-10');

    // Verify enumerateEventDays handles multi-day across DST cleanly
    const dstDays = enumerateEventDays({
      startDate: resolveLocalDateTimeInTimezone('2026-03-07', 10, 0, 0, 0, 'America/New_York'),
      endDate: resolveLocalDateTimeInTimezone('2026-03-09', 15, 0, 0, 0, 'America/New_York'),
      eventTimezone: 'America/New_York',
    });
    assert.deepEqual(dstDays.map((d) => d.dateKey), ['2026-03-07', '2026-03-08', '2026-03-09']);
  } finally {
    w.restore();
  }
});

test('Scenarios 11–15, 18: Permissions, duplicates, multi-day Attendance totals, revocation/reissue, and concurrent scans', async () => {
  const w = setupWorld();
  try {
    const ev = makeEvent(
      w.ids.ngoA,
      resolveLocalDateTimeInTimezone('2026-09-01', 9, 0, 0, 0, 'Asia/Kolkata').toISOString(),
      resolveLocalDateTimeInTimezone('2026-09-02', 18, 0, 0, 0, 'Asia/Kolkata').toISOString()
    );
    w.stores.events.push(ev);
    w.stores.registrations.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: ev._id,
      studentUserId: w.ids.studentA,
      status: 'approved',
    });

    const d1In = resolveLocalDateTimeInTimezone('2026-09-01', 9, 0, 0, 0, 'Asia/Kolkata');
    const d1Out = resolveLocalDateTimeInTimezone('2026-09-01', 12, 0, 0, 0, 'Asia/Kolkata'); // 3h
    const d2In = resolveLocalDateTimeInTimezone('2026-09-02', 10, 0, 0, 0, 'Asia/Kolkata');
    const d2Out = resolveLocalDateTimeInTimezone('2026-09-02', 14, 0, 0, 0, 'Asia/Kolkata'); // 4h

    // Scenario 11: Cross-NGO forbidden
    const crossGen = await generateEventQrSession({
      eventId: String(ev._id),
      ngoUserId: w.ids.ngoB,
      purpose: 'check_in',
      now: d1In,
    });
    assert.equal(crossGen.ok, false);
    assert.equal(crossGen.status, 403);

    // Issue Day 1 QR, then revoke with reason, then reissue
    const first = await generateEventQrSession({eventId: String(ev._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', now: d1In});
    assert.equal(first.ok, true);

    const crossRevoke = await revokeEventQrSession({sessionId: first.session.id, ngoUserId: w.ids.ngoB, reason: 'Unauthorized'});
    assert.equal(crossRevoke.ok, false);
    assert.equal(crossRevoke.status, 403);

    // Scenario 15: reissue revokes previous & links replacedSessionId
    const second = await generateEventQrSession({eventId: String(ev._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', reason: 'Rotated at gate', now: d1In});
    assert.equal(second.ok, true);
    assert.equal(second.session.replacedSessionId, first.session.id);

    const oldBlocked = await processStudentQrScan({studentUserId: w.ids.studentA, token: first.session.token, now: d1In});
    assert.equal(oldBlocked.ok, false);
    assert.equal(oldBlocked.errorCode, 'QR_REVOKED');

    // Scenario 12: Unregistered student B blocked
    const unreg = await processStudentQrScan({studentUserId: w.ids.studentB, token: second.session.token, now: d1In});
    assert.equal(unreg.ok, false);
    assert.equal(unreg.status, 403);

    // Scenario 18: Concurrent check-in attempts produce exactly ONE record
    const [race1, race2] = await Promise.all([
      processStudentQrScan({studentUserId: w.ids.studentA, token: second.session.token, now: d1In}),
      processStudentQrScan({studentUserId: w.ids.studentA, token: second.session.token, now: d1In}),
    ]);
    assert.equal([race1, race2].filter((r) => r.ok).length, 1);
    assert.equal([race1, race2].filter((r) => !r.ok && r.status === 409).length, 1);
    assert.equal(w.stores.qrCheckIns.filter((c) => c.eventDayKey === '2026-09-01').length, 1);

    // Scenario 13: Duplicate same-day check-in rejected
    const dupIn = await processStudentQrScan({studentUserId: w.ids.studentA, token: second.session.token, now: d1In});
    assert.equal(dupIn.ok, false);
    assert.equal(dupIn.status, 409);

    // Check-out Day 1 concurrently
    const qOut1 = await generateEventQrSession({eventId: String(ev._id), ngoUserId: w.ids.ngoA, purpose: 'check_out', now: d1Out});
    assert.equal(qOut1.ok, true);
    const [outRace1, outRace2] = await Promise.all([
      processStudentQrScan({studentUserId: w.ids.studentA, token: qOut1.session.token, now: d1Out}),
      processStudentQrScan({studentUserId: w.ids.studentA, token: qOut1.session.token, now: d1Out}),
    ]);
    assert.equal([outRace1, outRace2].filter((r) => r.ok).length, 1);
    assert.equal([outRace1, outRace2].filter((r) => !r.ok && r.status === 409).length, 1);

    // Scenario 14: Day 2 check-in & out + confirm both days => summed hoursServed = 7h
    const qIn2 = await generateEventQrSession({eventId: String(ev._id), ngoUserId: w.ids.ngoA, purpose: 'check_in', now: d2In});
    assert.equal(qIn2.ok, true);
    assert.equal((await processStudentQrScan({studentUserId: w.ids.studentA, token: qIn2.session.token, now: d2In})).ok, true);
    const qOut2 = await generateEventQrSession({eventId: String(ev._id), ngoUserId: w.ids.ngoA, purpose: 'check_out', now: d2Out});
    assert.equal(qOut2.ok, true);
    assert.equal((await processStudentQrScan({studentUserId: w.ids.studentA, token: qOut2.session.token, now: d2Out})).ok, true);

    assert.equal(w.stores.qrCheckIns.length, 2);
    const d1Rec = w.stores.qrCheckIns.find((c) => c.eventDayKey === '2026-09-01')!;
    const d2Rec = w.stores.qrCheckIns.find((c) => c.eventDayKey === '2026-09-02')!;

    const conf1 = await confirmQrAttendanceRecord({ngoUserId: w.ids.ngoA, qrCheckInId: String(d1Rec._id), now: d1Out});
    assert.equal(conf1.ok, true);
    assert.equal(conf1.attendance.hoursServed, 3);
    assert.equal(conf1.attendance.attendedDaysCount, 1);

    const conf2 = await confirmQrAttendanceRecord({ngoUserId: w.ids.ngoA, qrCheckInId: String(d2Rec._id), now: d2Out});
    assert.equal(conf2.ok, true);
    assert.equal(conf2.attendance.hoursServed, 7);
    assert.equal(conf2.attendance.attendedDaysCount, 2);
    assert.equal(conf2.attendance.dailyRecords?.length, 2);

    // Reconfirming Day 1 updates only Day 1 entry (3.5 + 4 = 7.5h)
    const reconf1 = await confirmQrAttendanceRecord({ngoUserId: w.ids.ngoA, qrCheckInId: String(d1Rec._id), overrideHours: 3.5, now: d1Out});
    assert.equal(reconf1.ok, true);
    assert.equal(reconf1.attendance.hoursServed, 7.5);
  } finally {
    w.restore();
  }
});

test('Scenarios 16, 17, 19, 20: Tampering, outdoor safety gates, legacy VQ1 compatibility, Admin oversight RBAC & audit logs', async () => {
  const w = setupWorld();
  const app = buildTestApp();
  const server = app.listen(0);
  const {port} = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // Scenario 16: manipulated / invalid tokens rejected
    const badFmt = await processStudentQrScan({studentUserId: w.ids.studentA, token: 'NOT.A.TOKEN'});
    assert.equal(badFmt.ok, false);
    assert.equal(badFmt.status, 400);

    const outdoorEvent = makeEvent(
      w.ids.ngoA,
      new Date().toISOString(),
      new Date(Date.now() + 2 * 3600_000).toISOString(),
      {isOutdoor: true}
    );
    w.stores.events.push(outdoorEvent);
    w.stores.registrations.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: outdoorEvent._id,
      studentUserId: w.ids.studentA,
      status: 'approved',
    });

    // Scenario 17: NGO cannot issue outdoor QR without completed OutdoorSafetyDeclaration
    const blockedIssue = await generateEventQrSession({
      eventId: String(outdoorEvent._id),
      ngoUserId: w.ids.ngoA,
      purpose: 'check_in',
    });
    assert.equal(blockedIssue.ok, false);
    assert.equal(blockedIssue.status, 403);
    assert.equal(blockedIssue.errorCode, 'OUTDOOR_SAFETY_INCOMPLETE');

    w.stores.safetyDecls.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: outdoorEvent._id,
      ngoUserId: w.ids.ngoA,
      disclaimerAcknowledged: true,
      adminReviewStatus: 'approved',
      declarationResponses: {
        safeVenueAndPermissions: true,
        riskAssessmentAndWeather: true,
        volunteerSupervision: true,
        firstAidAndEmergency: true,
        emergencyContactName: 'Safety Lead',
        emergencyContactPhone: '9876543210',
        attendanceAndSafeDeparture: true,
        incidentReportingAndEscalation: true,
        volunteerReleaseProcedures: true,
        transportationProvided: false,
        transportationSafety: false,
      },
    });

    const okIssue = await generateEventQrSession({
      eventId: String(outdoorEvent._id),
      ngoUserId: w.ids.ngoA,
      purpose: 'check_in',
    });
    assert.equal(okIssue.ok, true);

    // Tampered signature rejected (401)
    const tampered = okIssue.session.token.slice(0, -3) + 'AAA';
    const tamperedRes = await processStudentQrScan({studentUserId: w.ids.studentA, token: tampered});
    assert.equal(tamperedRes.ok, false);
    assert.equal(tamperedRes.status, 401);

    // Student scan blocked until outdoor safety instructions acknowledged
    const noAck = await processStudentQrScan({studentUserId: w.ids.studentA, token: okIssue.session.token});
    assert.equal(noAck.ok, false);
    assert.equal(noAck.errorCode, 'SAFETY_ACK_REQUIRED');

    w.stores.safetyAcks.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: outdoorEvent._id,
      studentUserId: w.ids.studentA,
      acknowledgedAt: new Date(),
    });

    // HTTP route ignores client-spoofed eventId, studentUserId, eventDayKey, hoursServed
    const httpScan = await fetch(`${baseUrl}/api/student/qr-attendance/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${w.tokens.studentA}`,
      },
      body: JSON.stringify({
        token: okIssue.session.token,
        eventId: String(new mongoose.Types.ObjectId()),
        studentUserId: String(w.ids.studentB),
        eventDayKey: '1999-01-01',
        hoursServed: 24,
      }),
    });
    assert.equal(httpScan.status, 200);
    const httpScanJson = (await httpScan.json()) as any;
    assert.equal(httpScanJson.record.eventId, String(outdoorEvent._id));
    assert.equal(w.stores.qrCheckIns[0].studentUserId.toString(), String(w.ids.studentA));

    // Scenario 19: Legacy VQ1 token is still validated against session's local event day
    const legacyNow = new Date();
    const legacyDayKey = formatLocalDateKey(legacyNow, 'Asia/Kolkata');
    const legacyExp = legacyNow.getTime() + 3600_000;
    const legacyNonce = crypto.randomBytes(12).toString('base64url');
    const legacyPayload = `VQ1.${outdoorEvent._id}.check_in.${legacyNonce}.${legacyExp}`;
    const legacySig = crypto.createHmac('sha256', env.jwtSecret || '').update(legacyPayload).digest('base64url');
    const legacyToken = `${legacyPayload}.${legacySig}`;
    w.stores.qrSessions.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: outdoorEvent._id,
      ngoUserId: w.ids.ngoA,
      purpose: 'check_in',
      tokenHash: crypto.createHash('sha256').update(legacyToken).digest('hex'),
      nonce: legacyNonce,
      validFrom: new Date(legacyNow.getTime() - 24 * 3600_000), // yesterday!
      expiresAt: new Date(legacyExp),
      revokedAt: null,
      usedCount: 0,
    });
    const legacyWrongDay = await processStudentQrScan({
      studentUserId: w.ids.studentA,
      token: legacyToken,
      now: legacyNow,
    });
    assert.equal(legacyWrongDay.ok, false);
    assert.equal(legacyWrongDay.errorCode, 'QR_WRONG_DAY_PAST');

    // Scenario 20: Admin oversight RBAC + audit logs
    const unauthRes = await fetch(`${baseUrl}/api/admin/qr-oversight`);
    assert.equal(unauthRes.status, 401);

    const stuRes = await fetch(`${baseUrl}/api/admin/qr-oversight`, {
      headers: {Authorization: `Bearer ${w.tokens.studentA}`},
    });
    assert.equal(stuRes.status, 403);

    const ngoRes = await fetch(`${baseUrl}/api/admin/qr-oversight`, {
      headers: {Authorization: `Bearer ${w.tokens.ngoA}`},
    });
    assert.equal(ngoRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/api/admin/qr-oversight?dayKey=${legacyDayKey}`, {
      headers: {Authorization: `Bearer ${w.tokens.admin}`},
    });
    assert.equal(adminRes.status, 200);
    const adminJson = (await adminRes.json()) as any;
    assert.equal(adminJson.success, true);
    assert.ok(adminJson.summary.totalSessions >= 1);
    assert.ok(adminJson.summary.totalCheckIns >= 1);
    assert.ok(adminJson.auditLogs.some((a: any) => a.action === 'NGO_QR_SESSION_ISSUED'));
    assert.ok(adminJson.auditLogs.some((a: any) => a.action === 'STUDENT_QR_CHECK_IN'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    w.restore();
  }
});
