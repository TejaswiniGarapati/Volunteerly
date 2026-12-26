import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import http from 'node:http';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import type {IEvent} from '../backend/models/Event.ts';
import {EventInvitation, type IEventInvitation} from '../backend/models/EventInvitation.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import adminRouter from '../backend/routes/adminRoutes.ts';
import notificationRouter from '../backend/routes/notificationRoutes.ts';
import {
  enqueueNotification,
  evaluateEmailNotificationPolicy,
  mailerGateway,
  notifyEventInvitation,
  notifyEventUpdate,
  notifyInvitationResponseFollowup,
  notifyRegistrationStatus,
  sanitizeMailerError,
} from '../backend/services/notificationService.ts';
import {
  computeExponentialBackoffMs,
  formatLocalDateKey,
  generatePendingDigests,
  processNotificationBatch,
  recoverStuckNotificationJobs,
} from '../backend/services/notificationWorker.ts';
import {buildEventInvitationEmail} from '../backend/utils/emailTemplates.ts';

type AnyDoc = Record<string, unknown> & {_id: mongoose.Types.ObjectId};

function getByPath(obj: Record<string, unknown>, path: string): unknown {
  if (path in obj) return obj[path];
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function setByPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  if (parts.length === 1) {
    obj[path] = value;
    return;
  }
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    const next = cur[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function matches(doc: AnyDoc, filter: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matches(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    const actual = getByPath(doc, k);
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      !(v instanceof Date) &&
      !(v instanceof mongoose.Types.ObjectId) &&
      !(v instanceof RegExp)
    ) {
      const op = v as Record<string, unknown>;
      if ('$in' in op && Array.isArray(op.$in)) {
        if (!op.$in.some((item) => String(item) === String(actual))) return false;
        continue;
      }
      if ('$nin' in op && Array.isArray(op.$nin)) {
        if (op.$nin.some((item) => String(item) === String(actual))) return false;
        continue;
      }
      if ('$ne' in op) {
        if (op.$ne === null) {
          if (actual === null || actual === undefined) return false;
        } else if (actual === op.$ne) {
          return false;
        }
        continue;
      }
      if ('$gt' in op) {
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$gt instanceof Date ? op.$gt.getTime() : Number(op.$gt);
        if (!(a > b)) return false;
        continue;
      }
      if ('$gte' in op) {
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$gte instanceof Date ? op.$gte.getTime() : Number(op.$gte);
        if (!(a >= b)) return false;
        continue;
      }
      if ('$lt' in op) {
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$lt instanceof Date ? op.$lt.getTime() : Number(op.$lt);
        if (!(a < b)) return false;
        continue;
      }
      if ('$lte' in op) {
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$lte instanceof Date ? op.$lte.getTime() : Number(op.$lte);
        if (!(a <= b)) return false;
        continue;
      }
    }
    if (v === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
    }
    if (typeof v === 'boolean') {
      if (Boolean(actual) !== v) return false;
      continue;
    }
    if (String(actual ?? '') !== String(v ?? '')) return false;
  }
  return true;
}

function makeQueryChain(rows: AnyDoc[]) {
  let result = [...rows];
  const chain = {
    select(_f: string) {
      return chain;
    },
    sort(spec: Record<string, number>) {
      const entries = Object.entries(spec);
      result.sort((a, b) => {
        for (const [k, dir] of entries) {
          const rawA = getByPath(a, k);
          const rawB = getByPath(b, k);
          if (k === 'priority') {
            const rank = (p: unknown) => (p === 'important' ? 0 : 1);
            const diff = rank(rawA) - rank(rawB);
            if (diff !== 0) return dir < 0 ? -diff : diff;
            continue;
          }
          const av = rawA instanceof Date ? rawA.getTime() : Number(rawA ?? 0);
          const bv = rawB instanceof Date ? rawB.getTime() : Number(rawB ?? 0);
          if (av !== bv) return dir < 0 ? bv - av : av - bv;
        }
        return 0;
      });
      return chain;
    },
    skip(n: number) {
      result = result.slice(n);
      return chain;
    },
    limit(n: number) {
      result = result.slice(0, n);
      return chain;
    },
    lean() {
      return Promise.resolve(result.map((r) => ({...r})));
    },
    then<TResult1 = AnyDoc[], TResult2 = never>(
      onfulfilled?: ((value: AnyDoc[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(result).then(onfulfilled, onrejected);
    },
  };
  return chain;
}

function makeSingleChain(doc: AnyDoc | null) {
  const chain = {
    select(_f: string) {
      return chain;
    },
    lean() {
      return Promise.resolve(doc ? {...doc} : null);
    },
    then<TResult1 = AnyDoc | null, TResult2 = never>(
      onfulfilled?: ((value: AnyDoc | null) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(doc).then(onfulfilled, onrejected);
    },
  };
  return chain;
}

function applyUpdate(doc: AnyDoc, update: Record<string, unknown>) {
  if (update.$set && typeof update.$set === 'object') {
    for (const [k, v] of Object.entries(update.$set as Record<string, unknown>)) {
      setByPath(doc, k, v);
    }
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, delta] of Object.entries(update.$inc as Record<string, number>)) {
      doc[k] = Number(doc[k] ?? 0) + Number(delta);
    }
  }
  doc.updatedAt = new Date();
}

function createPhase5Harness() {
  const users: AnyDoc[] = [];
  const studentProfiles: AnyDoc[] = [];
  const studentPrefs: AnyDoc[] = [];
  const registrations: AnyDoc[] = [];
  const invitations: AnyDoc[] = [];
  const notifications: AnyDoc[] = [];
  const notificationLogs: AnyDoc[] = [];
  const auditLogs: AnyDoc[] = [];
  const sentEmails: Array<{to: string; subject: string; html: string; text: string}> = [];

  const orig = {
    userFindById: User.findById,
    profileFindOne: StudentProfile.findOne,
    prefFindOne: StudentPreference.findOne,
    prefFind: StudentPreference.find,
    prefFindOneAndUpdate: StudentPreference.findOneAndUpdate,
    regFind: Registration.find,
    invFind: EventInvitation.find,
    notifCreate: Notification.create,
    notifFind: Notification.find,
    notifFindById: Notification.findById,
    notifFindOneAndUpdate: Notification.findOneAndUpdate,
    notifCountDocuments: Notification.countDocuments,
    notifUpdateMany: Notification.updateMany,
    logCreate: NotificationLog.create,
    logFind: NotificationLog.find,
    logFindOne: NotificationLog.findOne,
    logFindOneAndUpdate: NotificationLog.findOneAndUpdate,
    logUpdateMany: NotificationLog.updateMany,
    logCountDocuments: NotificationLog.countDocuments,
    auditCreate: AuditLog.create,
    mailerSend: mailerGateway.send,
  };

  function makeDuplicateError() {
    const err = new Error('E11000 duplicate key error') as Error & {code: number};
    err.code = 11000;
    return err;
  }

  function hydrateNotification(doc: AnyDoc) {
    return {
      ...doc,
      save: async () => {
        Object.assign(doc, {updatedAt: new Date()});
        return doc;
      },
    };
  }

  function hydrateLog(doc: AnyDoc) {
    return {
      ...doc,
      save: async () => {
        Object.assign(doc, {updatedAt: new Date()});
        return doc;
      },
    };
  }

  (User as unknown as Record<string, unknown>).findById = (id: unknown) =>
    makeSingleChain(users.find((u) => String(u._id) === String(id)) || null);

  (StudentProfile as unknown as Record<string, unknown>).findOne = (
    filter: Record<string, unknown>
  ) => makeSingleChain(studentProfiles.find((p) => matches(p, filter)) || null);

  (StudentPreference as unknown as Record<string, unknown>).findOne = (
    filter: Record<string, unknown>
  ) => makeSingleChain(studentPrefs.find((p) => matches(p, filter)) || null);

  (StudentPreference as unknown as Record<string, unknown>).find = (
    filter: Record<string, unknown>
  ) => makeQueryChain(studentPrefs.filter((p) => matches(p, filter)));

  (StudentPreference as unknown as Record<string, unknown>).findOneAndUpdate = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    const doc = studentPrefs.find((p) => matches(p, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return doc;
  };

  (Registration as unknown as Record<string, unknown>).find = (
    filter: Record<string, unknown>
  ) => makeQueryChain(registrations.filter((r) => matches(r, filter)));

  (EventInvitation as unknown as Record<string, unknown>).find = (
    filter: Record<string, unknown>
  ) => makeQueryChain(invitations.filter((inv) => matches(inv, filter)));

  (Notification as unknown as Record<string, unknown>).create = async (
    data: Record<string, unknown>
  ) => {
    if (
      data.dedupeKey &&
      notifications.some(
        (n) =>
          String(n.recipientUserId) === String(data.recipientUserId) &&
          n.dedupeKey === data.dedupeKey
      )
    ) {
      throw makeDuplicateError();
    }
    const now = new Date();
    const doc: AnyDoc = {
      _id: new mongoose.Types.ObjectId(),
      isRead: false,
      emailSent: false,
      emailError: null,
      createdAt: now,
      updatedAt: now,
      ...data,
    };
    notifications.push(doc);
    return hydrateNotification(doc);
  };

  (Notification as unknown as Record<string, unknown>).find = (
    filter: Record<string, unknown>
  ) => makeQueryChain(notifications.filter((n) => matches(n, filter)));

  (Notification as unknown as Record<string, unknown>).findById = (id: unknown) => {
    const found = notifications.find((n) => String(n._id) === String(id)) || null;
    return makeSingleChain(found ? (hydrateNotification(found) as unknown as AnyDoc) : null);
  };

  (Notification as unknown as Record<string, unknown>).findOneAndUpdate = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    const doc = notifications.find((n) => matches(n, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return doc;
  };

  (Notification as unknown as Record<string, unknown>).countDocuments = async (
    filter: Record<string, unknown> = {}
  ) => notifications.filter((n) => matches(n, filter)).length;

  (Notification as unknown as Record<string, unknown>).updateMany = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    let modifiedCount = 0;
    for (const n of notifications.filter((row) => matches(row, filter))) {
      applyUpdate(n, update);
      modifiedCount += 1;
    }
    return {modifiedCount};
  };

  (NotificationLog as unknown as Record<string, unknown>).create = async (
    data: Record<string, unknown>
  ) => {
    if (
      data.dedupeKey &&
      notificationLogs.some(
        (l) =>
          String(l.recipientUserId) === String(data.recipientUserId) &&
          l.channel === (data.channel || 'email') &&
          l.dedupeKey === data.dedupeKey
      )
    ) {
      throw makeDuplicateError();
    }
    const now = new Date();
    const doc: AnyDoc = {
      _id: new mongoose.Types.ObjectId(),
      channel: 'email',
      status: 'pending',
      attempts: 0,
      maxAttempts: 3,
      digestForDate: null,
      lockedAt: null,
      lastError: null,
      nextAttemptAt: null,
      sentAt: null,
      metadata: {},
      createdAt: now,
      updatedAt: now,
      ...data,
    };
    notificationLogs.push(doc);
    return hydrateLog(doc);
  };

  (NotificationLog as unknown as Record<string, unknown>).find = (
    filter: Record<string, unknown>
  ) => makeQueryChain(notificationLogs.filter((l) => matches(l, filter)));

  (NotificationLog as unknown as Record<string, unknown>).findOne = (
    filter: Record<string, unknown>
  ) => makeSingleChain(notificationLogs.find((l) => matches(l, filter)) || null);

  (NotificationLog as unknown as Record<string, unknown>).findOneAndUpdate = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: {new?: boolean; sort?: Record<string, number>}
  ) => {
    const candidates = notificationLogs.filter((l) => matches(l, filter));
    if (options?.sort) {
      const entries = Object.entries(options.sort);
      candidates.sort((a, b) => {
        for (const [k, dir] of entries) {
          const rawA = getByPath(a, k);
          const rawB = getByPath(b, k);
          if (k === 'priority') {
            const rank = (p: unknown) => (p === 'important' ? 0 : 1);
            const diff = rank(rawA) - rank(rawB);
            if (diff !== 0) return dir < 0 ? -diff : diff;
            continue;
          }
          const av = rawA instanceof Date ? rawA.getTime() : Number(rawA ?? 0);
          const bv = rawB instanceof Date ? rawB.getTime() : Number(rawB ?? 0);
          if (av !== bv) return dir < 0 ? bv - av : av - bv;
        }
        return 0;
      });
    }
    const doc = candidates[0];
    if (!doc) return null;
    applyUpdate(doc, update);
    return options?.new ? {...doc} : doc;
  };

  (NotificationLog as unknown as Record<string, unknown>).updateMany = async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    let modifiedCount = 0;
    for (const l of notificationLogs.filter((row) => matches(row, filter))) {
      applyUpdate(l, update);
      modifiedCount += 1;
    }
    return {modifiedCount};
  };

  (NotificationLog as unknown as Record<string, unknown>).countDocuments = async (
    filter: Record<string, unknown> = {}
  ) => notificationLogs.filter((l) => matches(l, filter)).length;

  (AuditLog as unknown as Record<string, unknown>).create = async (
    data: Record<string, unknown>
  ) => {
    const doc: AnyDoc = {_id: new mongoose.Types.ObjectId(), createdAt: new Date(), ...data};
    auditLogs.push(doc);
    return doc;
  };

  mailerGateway.send = async (params) => {
    sentEmails.push(params);
    return {sent: true, messageId: `mock-msg-${sentEmails.length}`};
  };

  function restore() {
    (User as unknown as Record<string, unknown>).findById = orig.userFindById;
    (StudentProfile as unknown as Record<string, unknown>).findOne = orig.profileFindOne;
    (StudentPreference as unknown as Record<string, unknown>).findOne = orig.prefFindOne;
    (StudentPreference as unknown as Record<string, unknown>).find = orig.prefFind;
    (StudentPreference as unknown as Record<string, unknown>).findOneAndUpdate =
      orig.prefFindOneAndUpdate;
    (Registration as unknown as Record<string, unknown>).find = orig.regFind;
    (EventInvitation as unknown as Record<string, unknown>).find = orig.invFind;
    (Notification as unknown as Record<string, unknown>).create = orig.notifCreate;
    (Notification as unknown as Record<string, unknown>).find = orig.notifFind;
    (Notification as unknown as Record<string, unknown>).findById = orig.notifFindById;
    (Notification as unknown as Record<string, unknown>).findOneAndUpdate =
      orig.notifFindOneAndUpdate;
    (Notification as unknown as Record<string, unknown>).countDocuments =
      orig.notifCountDocuments;
    (Notification as unknown as Record<string, unknown>).updateMany = orig.notifUpdateMany;
    (NotificationLog as unknown as Record<string, unknown>).create = orig.logCreate;
    (NotificationLog as unknown as Record<string, unknown>).find = orig.logFind;
    (NotificationLog as unknown as Record<string, unknown>).findOne = orig.logFindOne;
    (NotificationLog as unknown as Record<string, unknown>).findOneAndUpdate =
      orig.logFindOneAndUpdate;
    (NotificationLog as unknown as Record<string, unknown>).updateMany = orig.logUpdateMany;
    (NotificationLog as unknown as Record<string, unknown>).countDocuments =
      orig.logCountDocuments;
    (AuditLog as unknown as Record<string, unknown>).create = orig.auditCreate;
    mailerGateway.send = orig.mailerSend;
  }

  function seedUser(role: 'student' | 'ngo' | 'admin', email: string, fullName: string) {
    const _id = new mongoose.Types.ObjectId();
    users.push({_id, email, role, status: 'approved', tokenVersion: 0});
    if (role === 'student') {
      studentProfiles.push({_id: new mongoose.Types.ObjectId(), userId: _id, fullName});
    }
    return _id;
  }

  function makeEvent(ngoUserId: mongoose.Types.ObjectId, overrides: Partial<IEvent> = {}): IEvent {
    return {
      _id: new mongoose.Types.ObjectId(),
      ngoUserId,
      title: 'Coastal Clean-up Drive',
      description: 'Help restore the shoreline.',
      category: 'Environment',
      location: 'Marina Beach',
      isRemote: false,
      startDate: new Date('2027-02-10T09:00:00.000Z'),
      endDate: new Date('2027-02-10T13:00:00.000Z'),
      registrationDeadline: new Date('2027-02-08T18:00:00.000Z'),
      maxVolunteers: 20,
      registeredCount: 5,
      status: 'published',
      ...overrides,
    } as unknown as IEvent;
  }

  return {
    users,
    studentProfiles,
    studentPrefs,
    registrations,
    invitations,
    notifications,
    notificationLogs,
    auditLogs,
    sentEmails,
    seedUser,
    makeEvent,
    restore,
  };
}

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/notifications', notificationRouter);
  app.use('/api/admin', adminRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as {port: number};
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function signAuthToken(userId: mongoose.Types.ObjectId, role: 'student' | 'ngo' | 'admin') {
  return signSessionToken({
    userId: String(userId),
    role,
    scope: 'full',
    tokenVersion: 0,
  });
}

test('1. event invitation notification queues email safely, escapes HTML, blocks javascript URLs, and only flips emailSent after send', async () => {
  const h = createPhase5Harness();
  try {
    const ngoId = h.seedUser('ngo', 'ngo@example.org', 'Green Earth');
    const studentId = h.seedUser('student', 'alice@example.edu', 'Alice <script>');
    const event = h.makeEvent(ngoId, {
      title: 'Beach Cleanup <img src=x onerror=alert(1)>',
    });
    const invitation = {
      _id: new mongoose.Types.ObjectId(),
      eventId: event._id,
      studentUserId: studentId,
      matchScore: 92,
      matchReasons: ['Matches your Environment interest', 'Near Marina Beach'],
      round: 1,
      source: 'auto',
    } as unknown as IEventInvitation;

    // Direct template XSS + javascript URL guard check
    const unsafeEmail = buildEventInvitationEmail({
      recipientName: '<b>Bob</b>',
      eventTitle: '<script>evil()</script>',
      ngoName: 'NGO & Co',
      category: 'Environment',
      location: 'Bay Area',
      isRemote: false,
      startDate: new Date('2027-02-10T09:00:00.000Z'),
      matchScore: 88,
      matchReasons: ['<b>Top match</b>'],
      actionUrl: 'javascript:alert(1)',
    });
    assert.ok(!unsafeEmail.html.includes('<script>evil()</script>'));
    assert.ok(unsafeEmail.html.includes('&lt;script&gt;evil()&lt;/script&gt;'));
    assert.ok(!unsafeEmail.html.toLowerCase().includes('javascript:'));

    await notifyEventInvitation({invitation, event, ngoName: 'Green Earth <NGO>'});

    assert.equal(h.notifications.length, 1);
    assert.equal(h.notifications[0].type, 'invitation');
    assert.equal(h.notifications[0].emailSent, false);
    assert.equal(h.notificationLogs.length, 1);
    assert.equal(h.notificationLogs[0].status, 'pending');
    assert.equal(h.sentEmails.length, 0);
    assert.ok(!String(h.notificationLogs[0].bodyHtml).includes('<img src=x onerror=alert(1)>'));
    assert.ok(String(h.notificationLogs[0].bodyHtml).includes('&lt;img src=x onerror=alert(1)&gt;'));

    const outcome = await processNotificationBatch({batchSize: 5, minDelayMs: 0});
    assert.equal(outcome.claimed, 1);
    assert.equal(outcome.sent, 1);
    assert.equal(h.sentEmails.length, 1);
    assert.equal(h.notifications[0].emailSent, true);
    assert.equal(h.notificationLogs[0].status, 'sent');
  } finally {
    h.restore();
  }
});

test('2. YES/NO/MAYBE response follow-up notifications only trigger on yes and reminder-requested maybe', async () => {
  const h = createPhase5Harness();
  try {
    const ngoId = h.seedUser('ngo', 'ngo@example.org', 'Helping Hands');
    const studentId = h.seedUser('student', 'bob@example.edu', 'Bob');
    const event = h.makeEvent(ngoId);
    const invYes = {_id: new mongoose.Types.ObjectId(), eventId: event._id, studentUserId: studentId} as unknown as IEventInvitation;
    const invNo = {_id: new mongoose.Types.ObjectId(), eventId: event._id, studentUserId: studentId} as unknown as IEventInvitation;
    const invMaybeNoRem = {_id: new mongoose.Types.ObjectId(), eventId: event._id, studentUserId: studentId} as unknown as IEventInvitation;
    const invMaybeRem = {_id: new mongoose.Types.ObjectId(), eventId: event._id, studentUserId: studentId} as unknown as IEventInvitation;

    await notifyInvitationResponseFollowup({invitation: invYes, event, response: 'yes'});
    await notifyInvitationResponseFollowup({invitation: invNo, event, response: 'no'});
    await notifyInvitationResponseFollowup({
      invitation: invMaybeNoRem,
      event,
      response: 'maybe',
      reminderRequested: false,
    });
    await notifyInvitationResponseFollowup({
      invitation: invMaybeRem,
      event,
      response: 'maybe',
      reminderRequested: true,
    });

    assert.equal(h.notifications.length, 2);
    assert.ok(String(h.notifications[0].title).includes('Next Step: Register'));
    assert.ok(String(h.notifications[1].title).includes('Reminder Saved'));
  } finally {
    h.restore();
  }
});

test('3. event date and location changes notify active participants and YES/MAYBE invitees with previous and updated values', async () => {
  const h = createPhase5Harness();
  try {
    const ngoId = h.seedUser('ngo', 'ngo@example.org', 'Civic Org');
    const activeStudent = h.seedUser('student', 'active@example.edu', 'Active Sam');
    const yesStudent = h.seedUser('student', 'yes@example.edu', 'Yes Maya');
    const noStudent = h.seedUser('student', 'no@example.edu', 'No Dan');
    const event = h.makeEvent(ngoId);

    h.registrations.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: event._id,
      studentUserId: activeStudent,
      status: 'approved',
    });
    h.invitations.push(
      {_id: new mongoose.Types.ObjectId(), eventId: event._id, studentUserId: yesStudent, status: 'yes'},
      {_id: new mongoose.Types.ObjectId(), eventId: event._id, studentUserId: noStudent, status: 'no'}
    );

    const res = await notifyEventUpdate({
      event,
      changeType: 'location_change',
      summary: 'Venue moved indoors due to rain.',
      previousValues: {location: 'Marina Beach'},
      newValues: {location: 'Community Hall B'},
      now: new Date('2027-01-10T10:00:00.000Z'),
    });

    assert.equal(res.notifiedCount, 2);
    assert.equal(h.notifications.length, 2);
    assert.equal(h.notificationLogs.length, 2);
    for (const log of h.notificationLogs) {
      assert.equal(log.category, 'transactional');
      assert.equal(log.priority, 'important');
      assert.ok(String(log.bodyHtml).includes('Marina Beach'));
      assert.ok(String(log.bodyHtml).includes('Community Hall B'));
      assert.ok(String(log.bodyText).includes('Marina Beach'));
      assert.ok(String(log.bodyText).includes('Community Hall B'));
    }
    const recipients = h.notifications.map((n) => String(n.recipientUserId));
    assert.ok(recipients.includes(String(activeStudent)));
    assert.ok(recipients.includes(String(yesStudent)));
    assert.ok(!recipients.includes(String(noStudent)));
  } finally {
    h.restore();
  }
});

test('4. event cancellations notify just-cancelled participants via extraRecipientIds without duplicating in-app rows', async () => {
  const h = createPhase5Harness();
  try {
    const ngoId = h.seedUser('ngo', 'ngo@example.org', 'Relief NGO');
    const cancelledStudent = h.seedUser('student', 'cancelled@example.edu', 'Jane');
    const event = h.makeEvent(ngoId, {status: 'cancelled'});

    // Simulate legacy in-app notification already created by transitionOwnedEvent
    const res = await notifyEventUpdate({
      event,
      changeType: 'cancelled',
      summary: 'Severe weather warning.',
      newValues: {cancellationReason: 'Severe weather warning.'},
      extraRecipientIds: [cancelledStudent],
      skipInAppForIds: [cancelledStudent],
      now: new Date('2027-01-11T10:00:00.000Z'),
    });

    assert.equal(res.notifiedCount, 1);
    assert.equal(h.notifications.length, 0, 'Must not duplicate in-app row for skipped recipient');
    assert.equal(h.notificationLogs.length, 1);
    assert.equal(h.notificationLogs[0].category, 'transactional');
    assert.equal(h.notificationLogs[0].priority, 'important');
    assert.ok(String(h.notificationLogs[0].subject).toLowerCase().includes('cancelled'));
  } finally {
    h.restore();
  }
});

test('5. quiet hours defer normal emails until after exit time and process once due', async () => {
  const h = createPhase5Harness();
  try {
    const studentId = h.seedUser('student', 'quiet@example.edu', 'Quiet Leo');
    h.studentPrefs.push({
      _id: new mongoose.Types.ObjectId(),
      studentUserId: studentId,
      notificationPreferences: {
        frequency: 'immediate',
        pausePromotional: false,
        emailEnabled: true,
        quietHours: {enabled: true, startHour: 22, endHour: 7, timezone: 'UTC'},
      },
    });

    const duringQuiet = new Date('2027-01-12T23:30:00.000Z');
    const queued = await enqueueNotification({
      recipientUserId: studentId,
      type: 'reminder',
      category: 'promotional',
      priority: 'normal',
      title: 'Upcoming Drive',
      message: 'Check out a new drive.',
      email: {subject: 'Upcoming Drive', html: '<p>Hi</p>', text: 'Hi'},
      now: duringQuiet,
    });

    assert.equal(queued.emailLog?.status, 'skipped_quiet_hours');
    assert.ok(queued.emailLog?.nextAttemptAt instanceof Date);
    assert.ok((queued.emailLog!.nextAttemptAt as Date).getTime() > duringQuiet.getTime());

    // Attempting to process before quiet hours end leaves it untouched
    const earlyBatch = await processNotificationBatch({
      batchSize: 5,
      minDelayMs: 0,
      now: new Date('2027-01-13T03:00:00.000Z'),
    });
    assert.equal(earlyBatch.claimed, 0);

    // Processing after quiet hours end sends it
    const dueBatch = await processNotificationBatch({
      batchSize: 5,
      minDelayMs: 0,
      now: new Date('2027-01-13T08:00:00.000Z'),
    });
    assert.equal(dueBatch.sent, 1);
    assert.equal(h.notifications[0].emailSent, true);
  } finally {
    h.restore();
  }
});

test('6 & 7. promotional pause suppresses invitations while important transactional notifications always bypass pause, quiet hours, important_only, and digest mode', async () => {
  const h = createPhase5Harness();
  try {
    const ngoId = h.seedUser('ngo', 'ngo@example.org', 'Eco NGO');
    const studentId = h.seedUser('student', 'strict@example.edu', 'Strict Nora');
    h.studentPrefs.push({
      _id: new mongoose.Types.ObjectId(),
      studentUserId: studentId,
      notificationPreferences: {
        frequency: 'important_only',
        pausePromotional: true,
        emailEnabled: false,
        quietHours: {enabled: true, startHour: 0, endHour: 23, timezone: 'UTC'},
      },
    });
    const event = h.makeEvent(ngoId);

    // Direct policy check
    const promoDecision = evaluateEmailNotificationPolicy({
      prefs: {
        frequency: 'immediate',
        pausePromotional: true,
        emailEnabled: true,
        quietHours: {enabled: false, startHour: 22, endHour: 7, timezone: 'UTC'},
      },
      category: 'promotional',
      priority: 'normal',
    });
    assert.equal(promoDecision.status, 'skipped_pref');

    // Invitation (promotional) is suppressed
    await notifyEventInvitation({
      invitation: {
        _id: new mongoose.Types.ObjectId(),
        eventId: event._id,
        studentUserId: studentId,
        matchScore: 80,
        matchReasons: ['Interest'],
        round: 1,
        source: 'auto',
      } as unknown as IEventInvitation,
      event,
      now: new Date('2027-01-14T12:00:00.000Z'),
    });

    // Critical waitlist seat offer & registration decision bypass ALL suppressions
    await notifyRegistrationStatus({
      recipientUserId: studentId,
      event,
      stage: 'seat_offered',
      registrationId: new mongoose.Types.ObjectId(),
      expiresAt: new Date('2027-01-15T12:00:00.000Z'),
      now: new Date('2027-01-14T12:00:00.000Z'),
    });
    await notifyRegistrationStatus({
      recipientUserId: studentId,
      event,
      stage: 'approved',
      now: new Date('2027-01-14T12:00:00.000Z'),
    });
    await notifyEventUpdate({
      event,
      changeType: 'cancelled',
      summary: 'Cancelled',
      extraRecipientIds: [studentId],
      now: new Date('2027-01-14T12:00:00.000Z'),
    });

    const inviteLog = h.notificationLogs.find((l) => l.notificationType === 'invitation');
    assert.equal(inviteLog?.status, 'skipped_pref');

    const criticalLogs = h.notificationLogs.filter((l) => l.priority === 'important');
    assert.equal(criticalLogs.length, 3);
    for (const log of criticalLogs) {
      assert.equal(log.status, 'pending');
    }
  } finally {
    h.restore();
  }
});

test('8. daily and weekly digests are timezone-aware, skip empty digests, prevent duplicates, and do not prematurely mark bundled items sent', async () => {
  const h = createPhase5Harness();
  try {
    const dailyStudent = h.seedUser('student', 'daily@example.edu', 'Daily Priya');
    const emptyStudent = h.seedUser('student', 'empty@example.edu', 'Empty Raj');
    const weeklyStudent = h.seedUser('student', 'weekly@example.edu', 'Weekly Zoe');

    h.studentPrefs.push(
      {
        _id: new mongoose.Types.ObjectId(),
        studentUserId: dailyStudent,
        notificationPreferences: {
          frequency: 'daily',
          pausePromotional: false,
          emailEnabled: true,
          quietHours: {enabled: false, startHour: 22, endHour: 7, timezone: 'Asia/Kolkata'},
        },
        lastDigestSentAt: null,
      },
      {
        _id: new mongoose.Types.ObjectId(),
        studentUserId: emptyStudent,
        notificationPreferences: {
          frequency: 'daily',
          pausePromotional: false,
          emailEnabled: true,
          quietHours: {enabled: false, startHour: 22, endHour: 7, timezone: 'UTC'},
        },
        lastDigestSentAt: null,
      },
      {
        _id: new mongoose.Types.ObjectId(),
        studentUserId: weeklyStudent,
        notificationPreferences: {
          frequency: 'weekly',
          pausePromotional: false,
          emailEnabled: true,
          quietHours: {enabled: false, startHour: 22, endHour: 7, timezone: 'America/Los_Angeles'},
        },
        lastDigestSentAt: null,
      }
    );

    // 2027-01-14T22:00:00Z is already 2027-01-15 in Asia/Kolkata (+05:30)
    const now = new Date('2027-01-14T22:00:00.000Z');
    assert.equal(formatLocalDateKey(now, 'Asia/Kolkata', 'daily'), '2027-01-15');
    assert.equal(formatLocalDateKey(now, 'UTC', 'daily'), '2027-01-14');
    assert.match(formatLocalDateKey(now, 'America/Los_Angeles', 'weekly'), /^\d{4}-W\d{2}$/);

    await enqueueNotification({
      recipientUserId: dailyStudent,
      type: 'invitation',
      category: 'promotional',
      priority: 'normal',
      title: 'Tree Planting',
      message: 'Join us',
      email: {subject: 'Tree Planting Invite', html: '<p>Join us</p>', text: 'Join us'},
      now,
    });
    await enqueueNotification({
      recipientUserId: weeklyStudent,
      type: 'invitation',
      category: 'promotional',
      priority: 'normal',
      title: 'Blood Camp',
      message: 'Donate',
      email: {subject: 'Blood Camp Invite', html: '<p>Donate</p>', text: 'Donate'},
      now,
    });

    const dailyRun1 = await generatePendingDigests({frequency: 'daily', now});
    assert.equal(dailyRun1.digestsQueued, 1);
    assert.equal(dailyRun1.skippedEmpty, 1);
    assert.equal(dailyRun1.skippedDuplicate, 0);

    // Re-running daily digest skips duplicate
    const dailyRun2 = await generatePendingDigests({frequency: 'daily', now});
    assert.equal(dailyRun2.digestsQueued, 0);
    assert.equal(dailyRun2.skippedDuplicate, 1);

    // Bundled deferred row stays 'deferred_digest' (not marked 'sent' prematurely)
    const bundledItem = h.notificationLogs.find(
      (l) => String(l.recipientUserId) === String(dailyStudent) && l.status === 'deferred_digest'
    );
    assert.ok(bundledItem);
    assert.equal(bundledItem.digestForDate, '2027-01-15');
    assert.ok((bundledItem.metadata as Record<string, unknown>).bundledInDigestId);

    const dailyPref = h.studentPrefs.find((p) => String(p.studentUserId) === String(dailyStudent));
    assert.ok(dailyPref?.lastDigestSentAt instanceof Date);

    const weeklyRun = await generatePendingDigests({frequency: 'weekly', now});
    assert.equal(weeklyRun.digestsQueued, 1);
  } finally {
    h.restore();
  }
});

test('9. duplicate prevention skips duplicate in-app notifications and email queue logs', async () => {
  const h = createPhase5Harness();
  try {
    const studentId = h.seedUser('student', 'dup@example.edu', 'Dup');
    const first = await enqueueNotification({
      recipientUserId: studentId,
      type: 'invitation',
      title: 'Invite A',
      message: 'Hello',
      dedupeKey: 'invite:event1:user1',
      email: {subject: 'Invite A', html: '<p>Hi</p>', text: 'Hi'},
    });
    const second = await enqueueNotification({
      recipientUserId: studentId,
      type: 'invitation',
      title: 'Invite A',
      message: 'Hello',
      dedupeKey: 'invite:event1:user1',
      email: {subject: 'Invite A', html: '<p>Hi</p>', text: 'Hi'},
    });

    assert.equal(first.skippedDuplicate, false);
    assert.equal(second.skippedDuplicate, true);
    assert.equal(h.notifications.length, 1);
    assert.equal(h.notificationLogs.length, 1);
  } finally {
    h.restore();
  }
});

test('10. failed emails retry with exponential backoff and mark failed + emailError after maxAttempts', async () => {
  const h = createPhase5Harness();
  try {
    assert.equal(computeExponentialBackoffMs(1, 1000), 1000);
    assert.equal(computeExponentialBackoffMs(2, 1000), 2000);
    assert.equal(computeExponentialBackoffMs(3, 1000), 4000);

    const studentId = h.seedUser('student', 'retry@example.edu', 'Retry User');
    await enqueueNotification({
      recipientUserId: studentId,
      type: 'event',
      title: 'Decision',
      message: 'Approved',
      email: {subject: 'Decision', html: '<p>Approved</p>', text: 'Approved', maxAttempts: 3},
    });

    mailerGateway.send = async () => ({sent: false, error: 'Temporary 429 rate limit'});

    const t0 = new Date('2027-01-20T10:00:00.000Z');
    const b1 = await processNotificationBatch({batchSize: 5, minDelayMs: 0, baseBackoffMs: 1000, now: t0});
    assert.equal(b1.retried, 1);
    assert.equal(h.notificationLogs[0].attempts, 1);
    assert.equal(h.notificationLogs[0].status, 'pending');
    assert.equal((h.notificationLogs[0].nextAttemptAt as Date).getTime(), t0.getTime() + 1000);

    const b2 = await processNotificationBatch({
      batchSize: 5,
      minDelayMs: 0,
      baseBackoffMs: 1000,
      now: new Date(t0.getTime() + 2000),
    });
    assert.equal(b2.retried, 1);
    assert.equal(h.notificationLogs[0].attempts, 2);

    const b3 = await processNotificationBatch({
      batchSize: 5,
      minDelayMs: 0,
      baseBackoffMs: 1000,
      now: new Date(t0.getTime() + 10000),
    });
    assert.equal(b3.failed, 1);
    assert.equal(h.notificationLogs[0].attempts, 3);
    assert.equal(h.notificationLogs[0].status, 'failed');
    assert.equal(h.notifications[0].emailSent, false);
    assert.ok(String(h.notifications[0].emailError).includes('429'));
  } finally {
    h.restore();
  }
});

test('11. worker restart recovery resets stale processing jobs and marks exhausted ones failed with AuditLog', async () => {
  const h = createPhase5Harness();
  try {
    const studentId = h.seedUser('student', 'stuck@example.edu', 'Stuck');
    const now = new Date('2027-01-21T12:00:00.000Z');
    const oldLock = new Date(now.getTime() - 10 * 60_000);

    h.notificationLogs.push(
      {
        _id: new mongoose.Types.ObjectId(),
        recipientUserId: studentId,
        channel: 'email',
        status: 'processing',
        attempts: 1,
        maxAttempts: 3,
        lockedAt: oldLock,
        subject: 'Stuck recoverable',
        bodyHtml: '',
        bodyText: '',
      },
      {
        _id: new mongoose.Types.ObjectId(),
        recipientUserId: studentId,
        channel: 'email',
        status: 'processing',
        attempts: 3,
        maxAttempts: 3,
        lockedAt: oldLock,
        subject: 'Stuck exhausted',
        bodyHtml: '',
        bodyText: '',
      }
    );

    const result = await recoverStuckNotificationJobs({staleMs: 5 * 60_000, now});
    assert.equal(result.recoveredCount, 1);
    assert.equal(result.failedCount, 1);
    assert.equal(h.notificationLogs[0].status, 'pending');
    assert.equal(h.notificationLogs[0].lockedAt, null);
    assert.equal(h.notificationLogs[1].status, 'failed');
    assert.equal(h.auditLogs.some((a) => a.action === 'NOTIFICATION_JOBS_RECOVERED'), true);
  } finally {
    h.restore();
  }
});

test('12. multiple controlled batches process queue completely with zero double-sends under concurrency', async () => {
  const h = createPhase5Harness();
  try {
    const studentId = h.seedUser('student', 'batch@example.edu', 'Batch User');
    for (let i = 0; i < 7; i += 1) {
      await enqueueNotification({
        recipientUserId: studentId,
        type: 'event',
        title: `Event ${i}`,
        message: `Details ${i}`,
        dedupeKey: `batch-test-${i}`,
        email: {subject: `Event ${i}`, html: `<p>${i}</p>`, text: `${i}`},
      });
    }

    const r1 = await processNotificationBatch({batchSize: 3, minDelayMs: 0});
    assert.equal(r1.sent, 3);

    const [r2, r3] = await Promise.all([
      processNotificationBatch({batchSize: 2, minDelayMs: 0}),
      processNotificationBatch({batchSize: 5, minDelayMs: 0}),
    ]);
    assert.equal(r2.sent + r3.sent, 4);
    assert.equal(h.sentEmails.length, 7);
    const uniqueSubjects = new Set(h.sentEmails.map((e) => e.subject));
    assert.equal(uniqueSubjects.size, 7);
  } finally {
    h.restore();
  }
});

test('13. cross-user privacy and admin RBAC protect notifications and admin metrics/logs omit secrets and raw HTML', async () => {
  const prevJwtSecret = env.jwtSecret;
  const prevReadyStateDesc = Object.getOwnPropertyDescriptor(
    mongoose.connection,
    'readyState'
  );
  env.jwtSecret = 'phase5-test-jwt-secret-at-least-32-chars';
  Object.defineProperty(mongoose.connection, 'readyState', {
    value: 1,
    configurable: true,
  });
  const h = createPhase5Harness();
  const srv = await startTestServer();
  try {
    const studentA = h.seedUser('student', 'a@example.edu', 'Student A');
    const studentB = h.seedUser('student', 'b@example.edu', 'Student B');
    const adminId = h.seedUser('admin', 'admin@volunteerly.org', 'Admin');

    const {notification} = await enqueueNotification({
      recipientUserId: studentA,
      type: 'invitation',
      title: 'Private Invite',
      message: 'Only for A',
      email: {
        subject: 'Private Invite',
        html: '<div class="secret-body">RAW_HTML_SHOULD_NOT_LEAK</div>',
        text: 'RAW_TEXT_SHOULD_NOT_LEAK',
      },
    });
    assert.ok(notification);

    const tokenA = signAuthToken(studentA, 'student');
    const tokenB = signAuthToken(studentB, 'student');
    const adminToken = signAuthToken(adminId, 'admin');

    // Student B cannot mark Student A's notification read
    const crossRead = await fetch(
      `${srv.baseUrl}/api/notifications/${String(notification._id)}/read`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${tokenB}`},
      }
    );
    assert.equal(crossRead.status, 403);

    // Non-admin blocked from admin notification metrics & logs
    const studentAdminMetrics = await fetch(`${srv.baseUrl}/api/admin/notifications/metrics`, {
      headers: {Authorization: `Bearer ${tokenA}`},
    });
    assert.equal(studentAdminMetrics.status, 403);

    const studentAdminLogs = await fetch(`${srv.baseUrl}/api/admin/notifications/logs`, {
      headers: {Authorization: `Bearer ${tokenA}`},
    });
    assert.equal(studentAdminLogs.status, 403);

    // Admin metrics & logs succeed and omit tokens, credentials, and raw HTML/text
    const adminMetricsRes = await fetch(`${srv.baseUrl}/api/admin/notifications/metrics`, {
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    assert.equal(adminMetricsRes.status, 200);
    const metricsBody = await adminMetricsRes.json();
    assert.equal(metricsBody.success, true);
    assert.equal(metricsBody.metrics.totalNotifications, 1);
    assert.ok(metricsBody.metrics.mailer);
    const metricsStr = JSON.stringify(metricsBody);
    assert.ok(!metricsStr.includes('GMAIL_REFRESH_TOKEN'));
    assert.ok(!metricsStr.includes('GOCSPX-'));

    const adminLogsRes = await fetch(`${srv.baseUrl}/api/admin/notifications/logs`, {
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    assert.equal(adminLogsRes.status, 200);
    const logsBody = await adminLogsRes.json();
    assert.equal(logsBody.logs.length, 1);
    const logsStr = JSON.stringify(logsBody);
    assert.ok(!logsStr.includes('RAW_HTML_SHOULD_NOT_LEAK'));
    assert.ok(!logsStr.includes('RAW_TEXT_SHOULD_NOT_LEAK'));
    assert.ok(!logsStr.includes('a@example.edu'));
  } finally {
    env.jwtSecret = prevJwtSecret;
    if (prevReadyStateDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', prevReadyStateDesc);
    } else {
      delete (mongoose.connection as unknown as Record<string, unknown>).readyState;
    }
    await srv.close();
    h.restore();
  }
});

test('14. Gmail API OAuth failure is classified safely, strips secrets/tokens, and keeps Notification.emailSent false', async () => {
  const h = createPhase5Harness();
  try {
    const rawSecretError =
      '401 invalid_grant Bearer ya29.abcSECRETtoken123 refresh=1//0gREALREFRESHsecret client=GOCSPX-superSecret99 resend=re_liveKey99';
    const sanitized = sanitizeMailerError(rawSecretError);
    assert.ok(sanitized.startsWith('GMAIL_AUTH_ERROR:'));
    assert.ok(!sanitized.includes('ya29.abcSECRETtoken123'));
    assert.ok(!sanitized.includes('1//0gREALREFRESHsecret'));
    assert.ok(!sanitized.includes('GOCSPX-superSecret99'));
    assert.ok(!sanitized.includes('re_liveKey99'));

    const studentId = h.seedUser('student', 'oauth@example.edu', 'OAuth Test');
    await enqueueNotification({
      recipientUserId: studentId,
      type: 'event',
      title: 'Schedule Change',
      message: 'Moved',
      email: {subject: 'Schedule Change', html: '<p>Moved</p>', text: 'Moved', maxAttempts: 1},
    });

    mailerGateway.send = async () => {
      throw new Error(rawSecretError);
    };

    const res = await processNotificationBatch({batchSize: 5, minDelayMs: 0});
    assert.equal(res.failed, 1);
    assert.equal(h.notifications[0].emailSent, false);
    assert.ok(String(h.notificationLogs[0].lastError).startsWith('GMAIL_AUTH_ERROR:'));
    assert.ok(!String(h.notificationLogs[0].lastError).includes('ya29.abcSECRETtoken123'));
    assert.ok(!String(h.notificationLogs[0].lastError).includes('GOCSPX-superSecret99'));
  } finally {
    h.restore();
  }
});
