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
import {EventInvitation} from '../backend/models/EventInvitation.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {EventUpdate} from '../backend/models/EventUpdate.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {StudentRecommendation} from '../backend/models/StudentRecommendation.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import notificationRoutes from '../backend/routes/notificationRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';
import {AdminEngagementMonitoringPanel} from '../frontend/src/components/AdminEngagementMonitoringPanel.tsx';
import {NgoEngagementPanel} from '../frontend/src/components/NgoEngagementPanel.tsx';
import {
  isImportantNotification,
  isPromotionalNotification,
  NotificationBell,
} from '../frontend/src/components/NotificationBell.tsx';
import {
  EngagementHistorySection,
  InterestManagementSection,
  NotificationPreferencesSection,
  RecommendedEventsSection,
  StudentInvitationsSection,
} from '../frontend/src/components/StudentEngagementPanels.tsx';
import {
  adjustNgoEventCapacityApi,
  extendNgoEventDeadlineApi,
  fetchAdminEngagementOverviewApi,
  fetchAdminNotificationLogsApi,
  fetchAdminNotificationMetricsApi,
  fetchNgoEventInvitationsApi,
  fetchNgoEventShortageApi,
  fetchNgoEventUpdatesApi,
  fetchNgoEventWaitlistApi,
  fetchNotificationsApi,
  fetchStudentEngagementHistoryApi,
  fetchStudentInvitationsApi,
  fetchStudentPreferencesApi,
  fetchStudentRecommendationsApi,
  promoteNgoEventWaitlistApi,
  respondToInvitationApi,
  retryAdminNotificationLogApi,
  updateStudentPreferencesApi,
  type EventDto,
  type NotificationDto,
} from '../frontend/src/services/api.ts';

type MemDoc = Record<string, unknown> & {_id: mongoose.Types.ObjectId};

function cloneDoc<T extends Record<string, unknown>>(doc: T): T {
  const out: Record<string, unknown> = {...doc};
  for (const [k, v] of Object.entries(out)) {
    if (v instanceof Date) out[k] = new Date(v.getTime());
    else if (Array.isArray(v)) out[k] = v.map((x) => (x && typeof x === 'object' && !(x instanceof mongoose.Types.ObjectId) && !(x instanceof Date) ? {...x} : x));
    else if (v && typeof v === 'object' && !(v instanceof mongoose.Types.ObjectId)) {
      out[k] = {...(v as Record<string, unknown>)};
    }
  }
  return out as T;
}

function scalarEq(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Date) {
    if (!actual) return false;
    return new Date(String(actual)).getTime() === expected.getTime();
  }
  return String(actual ?? '') === String(expected ?? '');
}

function getPath(doc: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, doc);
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
      if (Array.isArray(expr.$lt) && expr.$lt.length === 2) {
        const resolveOperand = (op: unknown): number => {
          if (typeof op === 'string' && op.startsWith('$')) {
            return Number(getPath(doc, op.slice(1)) ?? 0);
          }
          return Number(op);
        };
        return resolveOperand(expr.$lt[0]) < resolveOperand(expr.$lt[1]);
      }
      return true;
    }
    const actual = key.includes('.') ? getPath(doc, key) : doc[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !(expected instanceof mongoose.Types.ObjectId) &&
      !(expected instanceof RegExp)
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
      if ('$gte' in ops) {
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$gte instanceof Date ? ops.$gte.getTime() : Number(ops.$gte);
        if (!(av >= ev)) return false;
      }
      if ('$lte' in ops) {
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$lte instanceof Date ? ops.$lte.getTime() : Number(ops.$lte);
        if (!(av <= ev)) return false;
      }
      if ('$gt' in ops) {
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$gt instanceof Date ? ops.$gt.getTime() : Number(ops.$gt);
        if (!(av > ev)) return false;
      }
      if ('$lt' in ops) {
        const av = actual instanceof Date ? actual.getTime() : Number(actual);
        const ev = ops.$lt instanceof Date ? ops.$lt.getTime() : Number(ops.$lt);
        if (!(av < ev)) return false;
      }
      if ('$exists' in ops) {
        return ops.$exists ? actual !== undefined : actual === undefined;
      }
      return true;
    }
    if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
    return scalarEq(actual, expected);
  });
}

function setPath(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.');
  let cur: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function applyUpdate(doc: MemDoc, update: Record<string, unknown>) {
  const set = (update.$set as Record<string, unknown>) || {};
  for (const [k, v] of Object.entries(set)) setPath(doc, k, v);
  const unset = (update.$unset as Record<string, unknown>) || {};
  for (const k of Object.keys(unset)) delete doc[k];
  const inc = (update.$inc as Record<string, number>) || {};
  for (const [k, v] of Object.entries(inc)) {
    const prev = Number(getPath(doc, k) ?? 0);
    setPath(doc, k, prev + v);
  }
  const push = (update.$push as Record<string, unknown>) || {};
  for (const [k, v] of Object.entries(push)) {
    const arr = Array.isArray(doc[k]) ? [...(doc[k] as unknown[])] : [];
    arr.push(v);
    doc[k] = arr;
  }
  for (const [k, v] of Object.entries(update)) {
    if (!k.startsWith('$')) setPath(doc, k, v);
  }
  doc.updatedAt = new Date();
}

function makeChain<T>(resolveValue: () => T) {
  const ops: {
    sortSpec?: Record<string, 1 | -1>;
    skipN?: number;
    limitN?: number;
  } = {};
  const chain: Record<string, unknown> = {
    select: () => chain,
    session: () => chain,
    populate: () => chain,
    sort: (s: Record<string, 1 | -1>) => {
      ops.sortSpec = s;
      return chain;
    },
    skip: (n: number) => {
      ops.skipN = n;
      return chain;
    },
    limit: (n: number) => {
      ops.limitN = n;
      return chain;
    },
    lean: () => Promise.resolve(run(true)),
    exec: () => Promise.resolve(run(false)),
    then: (onFulfilled?: (v: T) => unknown, onRejected?: (e: unknown) => unknown) =>
      Promise.resolve().then(() => run(false)).then(onFulfilled, onRejected),
    catch: (onRejected?: (e: unknown) => unknown) =>
      Promise.resolve().then(() => run(false)).catch(onRejected),
  };

  function run(isLean: boolean): T {
    const raw = resolveValue();
    if (!Array.isArray(raw)) {
      if (raw && typeof raw === 'object' && isLean) return cloneDoc(raw as MemDoc) as unknown as T;
      return raw;
    }
    let arr = (isLean ? raw.map((d) => ({...cloneDoc(d as MemDoc)})) : [...raw]) as unknown as MemDoc[];
    if (ops.sortSpec) {
      const entries = Object.entries(ops.sortSpec);
      arr.sort((a, b) => {
        for (const [f, dir] of entries) {
          const av = a[f] instanceof Date ? (a[f] as Date).getTime() : a[f];
          const bv = b[f] instanceof Date ? (b[f] as Date).getTime() : b[f];
          if (av === bv) continue;
          if (av == null) return 1;
          if (bv == null) return -1;
          if (typeof av === 'number' && typeof bv === 'number') {
            return dir === -1 ? bv - av : av - bv;
          }
          return dir === -1
            ? String(bv).localeCompare(String(av))
            : String(av).localeCompare(String(bv));
        }
        return 0;
      });
    }
    if (ops.skipN) arr = arr.slice(ops.skipN);
    if (ops.limitN !== undefined) arr = arr.slice(0, ops.limitN);
    return (isLean ? arr : arr.map((d) => attachDocMethods(d))) as unknown as T;
  }

  return chain;
}

const modelStore = new Map<unknown, MemDoc[]>();

function attachDocMethods(doc: MemDoc): MemDoc {
  const storeRef = doc;
  Object.defineProperty(storeRef, 'save', {
    enumerable: false,
    configurable: true,
    value: async function () {
      storeRef.updatedAt = new Date();
      return storeRef;
    },
  });
  Object.defineProperty(storeRef, 'validate', {
    enumerable: false,
    configurable: true,
    value: async function () {
      return undefined;
    },
  });
  Object.defineProperty(storeRef, 'markModified', {
    enumerable: false,
    configurable: true,
    value: function () {
      return undefined;
    },
  });
  Object.defineProperty(storeRef, 'toObject', {
    enumerable: false,
    configurable: true,
    value: function () {
      return cloneDoc(storeRef);
    },
  });
  return storeRef;
}

function patchModel(model: Record<string, unknown>, store: MemDoc[]) {
  modelStore.set(model, store);
  const orig = {
    find: model.find,
    findOne: model.findOne,
    findById: model.findById,
    countDocuments: model.countDocuments,
    create: model.create,
    findOneAndUpdate: model.findOneAndUpdate,
    findByIdAndUpdate: model.findByIdAndUpdate,
    updateMany: model.updateMany,
    updateOne: model.updateOne,
    deleteMany: model.deleteMany,
    aggregate: model.aggregate,
  };

  model.find = (filter: Record<string, unknown> = {}) =>
    makeChain(() => store.filter((d) => matches(d, filter)));
  model.findOne = (filter: Record<string, unknown> = {}) =>
    makeChain(() => {
      const hit = store.find((d) => matches(d, filter)) || null;
      return hit ? attachDocMethods(hit) : null;
    });
  model.findById = (id: unknown) =>
    makeChain(() => {
      const hit = store.find((d) => String(d._id) === String(id)) || null;
      return hit ? attachDocMethods(hit) : null;
    });
  model.countDocuments = async (filter: Record<string, unknown> = {}) =>
    store.filter((d) => matches(d, filter)).length;
  model.create = async (input: Record<string, unknown> | Array<Record<string, unknown>>) => {
    const insertOne = (obj: Record<string, unknown>) => {
      const now = new Date();
      const doc: MemDoc = {
        ...cloneDoc(obj),
        _id: (obj._id as mongoose.Types.ObjectId) || new mongoose.Types.ObjectId(),
        createdAt: (obj.createdAt as Date) || now,
        updatedAt: (obj.updatedAt as Date) || now,
      };
      store.push(doc);
      return attachDocMethods(doc);
    };
    if (Array.isArray(input)) return input.map(insertOne);
    return insertOne(input);
  };
  model.findOneAndUpdate = (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options: Record<string, unknown> = {}
  ) =>
    makeChain(() => {
      let hit = store.find((d) => matches(d, filter));
      if (!hit && options.upsert) {
        const now = new Date();
        hit = {
          _id: new mongoose.Types.ObjectId(),
          ...cloneDoc(filter),
          createdAt: now,
          updatedAt: now,
        };
        store.push(hit);
      }
      if (!hit) return null;
      applyUpdate(hit, update);
      return attachDocMethods(hit);
    });
  model.findByIdAndUpdate = (
    id: unknown,
    update: Record<string, unknown>,
    _options: Record<string, unknown> = {}
  ) =>
    makeChain(() => {
      const hit = store.find((d) => String(d._id) === String(id));
      if (!hit) return null;
      applyUpdate(hit, update);
      return attachDocMethods(hit);
    });
  model.updateOne = async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
    const hit = store.find((d) => matches(d, filter));
    if (!hit) return {matchedCount: 0, modifiedCount: 0};
    applyUpdate(hit, update);
    return {matchedCount: 1, modifiedCount: 1};
  };
  model.updateMany = async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
    const hits = store.filter((d) => matches(d, filter));
    hits.forEach((h) => applyUpdate(h, update));
    return {matchedCount: hits.length, modifiedCount: hits.length};
  };
  model.deleteMany = async (filter: Record<string, unknown> = {}) => {
    const before = store.length;
    const remain = store.filter((d) => !matches(d, filter));
    store.splice(0, store.length, ...remain);
    return {deletedCount: before - remain.length};
  };
  model.aggregate = async (pipeline: Array<Record<string, unknown>>) => {
    let rows = [...store];
    for (const stage of pipeline) {
      if (stage.$match) {
        rows = rows.filter((d) => matches(d, stage.$match as Record<string, unknown>));
      } else if (stage.$group) {
        const g = stage.$group as Record<string, unknown>;
        const groups = new Map<string, Record<string, unknown>>();
        for (const r of rows) {
          const idExpr = g._id;
          const key =
            idExpr === null
              ? '__all__'
              : typeof idExpr === 'string' && idExpr.startsWith('$')
                ? String(getPath(r, idExpr.slice(1)) ?? '')
                : JSON.stringify(idExpr);
          if (!groups.has(key)) {
            const init: Record<string, unknown> = {
              _id:
                idExpr === null
                  ? null
                  : typeof idExpr === 'string' && idExpr.startsWith('$')
                    ? getPath(r, idExpr.slice(1)) ?? null
                    : idExpr,
            };
            for (const [accName] of Object.entries(g)) {
              if (accName !== '_id') init[accName] = 0;
            }
            groups.set(key, init);
          }
          const bucket = groups.get(key)!;
          for (const [accName, expr] of Object.entries(g)) {
            if (accName === '_id') continue;
            const eObj = expr as Record<string, unknown>;
            if ('$sum' in eObj) {
              const sumArg = eObj.$sum;
              if (sumArg === 1) bucket[accName] = Number(bucket[accName]) + 1;
              else if (typeof sumArg === 'string' && sumArg.startsWith('$')) {
                bucket[accName] =
                  Number(bucket[accName]) + Number(getPath(r, sumArg.slice(1)) ?? 0);
              }
            }
          }
        }
        return Array.from(groups.values());
      }
    }
    return rows;
  };

  return () => {
    Object.assign(model, orig);
  };
}

test('Phase 6 — NotificationBell helpers classify important vs promotional accurately', () => {
  const base: NotificationDto = {
    _id: 'n1',
    type: 'invitation',
    title: 'New Invite',
    message: 'You are invited',
    isRead: false,
    createdAt: new Date().toISOString(),
    priority: 'normal',
    category: 'promotional',
  };
  assert.equal(isPromotionalNotification(base), true);
  assert.equal(isImportantNotification(base), false);

  const urgent: NotificationDto = {
    ...base,
    _id: 'n2',
    type: 'event_update',
    priority: 'important',
    category: 'transactional',
  };
  assert.equal(isImportantNotification(urgent), true);
  assert.equal(isPromotionalNotification(urgent), false);

  const bellHtml = renderToStaticMarkup(
    React.createElement(NotificationBell, {token: null})
  );
  assert.match(bellHtml, /aria-label="Notifications"/);
});

test('Phase 6 — Engagement UI panels render cleanly via SSR without fake data or raw HTML injection', () => {
  const sampleEvent: EventDto = {
    _id: 'evt-1',
    ngoUserId: 'ngo-1',
    title: 'River Cleanup <script>alert(1)</script>',
    description: 'Clean up along the riverbank',
    category: 'Environment',
    location: 'Pune',
    isRemote: false,
    startDate: new Date(Date.now() + 86400000 * 5).toISOString(),
    endDate: new Date(Date.now() + 86400000 * 5 + 7200000).toISOString(),
    registrationDeadline: new Date(Date.now() + 86400000 * 3).toISOString(),
    maxVolunteers: 20,
    minVolunteers: 10,
    requiredSkills: ['Teamwork'],
    creditAwardMode: 'per_event',
    creditsOffered: 5,
    maxCreditsPerEvent: 5,
    status: 'published',
    registeredCount: 8,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const recHtml = renderToStaticMarkup(
    React.createElement(RecommendedEventsSection, {
      token: null,
      onOpenEventDetail: () => undefined,
      onBanner: () => undefined,
    })
  );
  assert.match(recHtml, /Recommended Events/i);

  const invHtml = renderToStaticMarkup(
    React.createElement(StudentInvitationsSection, {
      token: null,
      onOpenEventDetail: () => undefined,
      onBanner: () => undefined,
    })
  );
  assert.match(invHtml, /Event Invitations/i);

  const intHtml = renderToStaticMarkup(
    React.createElement(InterestManagementSection, {
      token: null,
      onBanner: () => undefined,
    })
  );
  assert.match(intHtml, /animate-pulse|Interest|Preferences/i);

  const prefHtml = renderToStaticMarkup(
    React.createElement(NotificationPreferencesSection, {
      token: null,
      onBanner: () => undefined,
    })
  );
  assert.match(prefHtml, /animate-pulse|Notification Preferences/i);

  const histHtml = renderToStaticMarkup(
    React.createElement(EngagementHistorySection, {
      token: null,
      onNavigateTab: () => undefined,
    })
  );
  assert.match(histHtml, /animate-pulse|Engagement History/i);

  const ngoHtml = renderToStaticMarkup(
    React.createElement(NgoEngagementPanel, {
      token: null,
      event: sampleEvent,
    })
  );
  assert.match(ngoHtml, /Engagement, Shortage/i);
  assert.match(ngoHtml, /Analytics &amp; Declines/i);
  assert.match(ngoHtml, /Shortage Recruitment/i);
  assert.match(ngoHtml, /Waitlist Queue/i);
  assert.match(ngoHtml, /Update History/i);
  assert.doesNotMatch(ngoHtml, /<script>alert\(1\)<\/script>/);

  const adminHtml = renderToStaticMarkup(
    React.createElement(AdminEngagementMonitoringPanel, {token: null})
  );
  assert.match(adminHtml, /Platform Engagement &amp; Notification Monitoring/i);
  assert.match(adminHtml, /Process Queue Batch/i);
  assert.match(adminHtml, /Run Digests/i);
  assert.match(adminHtml, /Sanitized Notification Logs/i);
});

test('Phase 6 — Full end-to-end API contracts across Student, NGO, Admin, RBAC & AuditLog', async () => {
  const prevSecret = env.jwtSecret;
  const prevReadyState = mongoose.connection.readyState;
  const prevFetch = globalThis.fetch;

  env.jwtSecret = 'phase6-test-secret-key-at-least-32-chars!!';
  Object.defineProperty(mongoose.connection, 'readyState', {
    value: 1,
    configurable: true,
  });

  const adminId = new mongoose.Types.ObjectId();
  const ngoAId = new mongoose.Types.ObjectId();
  const ngoBId = new mongoose.Types.ObjectId();
  const studentAId = new mongoose.Types.ObjectId();
  const studentBId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const recEventId = new mongoose.Types.ObjectId();
  const invitationId = new mongoose.Types.ObjectId();
  const waitlistRegId = new mongoose.Types.ObjectId();
  const failedLogId = new mongoose.Types.ObjectId();

  const users: MemDoc[] = [
    {_id: adminId, email: 'admin@volunteerly.test', role: 'admin', status: 'approved', isVerified: true, mustChangePassword: false},
    {_id: ngoAId, email: 'ngoa@volunteerly.test', role: 'ngo', status: 'approved', isVerified: true, mustChangePassword: false},
    {_id: ngoBId, email: 'ngob@volunteerly.test', role: 'ngo', status: 'approved', isVerified: true, mustChangePassword: false},
    {_id: studentAId, email: 'stua@volunteerly.test', role: 'student', status: 'approved', isVerified: true, mustChangePassword: false},
    {_id: studentBId, email: 'stub@volunteerly.test', role: 'student', status: 'approved', isVerified: true, mustChangePassword: false},
  ];
  const studentProfiles: MemDoc[] = [
    {_id: new mongoose.Types.ObjectId(), userId: studentAId, fullName: 'Asha Rao', institution: 'COEP', department: 'CS', yearOfStudy: '3rd', skills: ['First Aid', 'Coordination'], totalCredits: 12, uniquePlatformId: 'VOL-S-001'},
    {_id: new mongoose.Types.ObjectId(), userId: studentBId, fullName: 'Vikram Dev', institution: 'PICT', department: 'IT', yearOfStudy: '2nd', skills: ['Teaching'], totalCredits: 8, uniquePlatformId: 'VOL-S-002'},
  ];
  const ngoProfiles: MemDoc[] = [
    {_id: new mongoose.Types.ObjectId(), userId: ngoAId, organizationName: 'Green Earth NGO', organizationType: 'Environmental', city: 'Pune', state: 'MH'},
    {_id: new mongoose.Types.ObjectId(), userId: ngoBId, organizationName: 'Other NGO', organizationType: 'Education', city: 'Mumbai', state: 'MH'},
  ];
  const now = Date.now();
  const events: MemDoc[] = [
    {
      _id: eventId,
      ngoUserId: ngoAId,
      title: 'Pune Tree Plantation Drive',
      description: 'Plant 200 native saplings.',
      category: 'Environment',
      location: 'Pune',
      isRemote: false,
      startDate: new Date(now + 86400000 * 10),
      endDate: new Date(now + 86400000 * 10 + 10800000),
      registrationDeadline: new Date(now + 86400000 * 5),
      maxVolunteers: 20,
      minVolunteers: 10,
      requiredSkills: ['Coordination'],
      creditAwardMode: 'per_event',
      creditsOffered: 5,
      maxCreditsPerEvent: 5,
      status: 'published',
      registeredCount: 2,
      waitlistEnabled: true,
      createdAt: new Date(now - 86400000),
    },
    {
      _id: recEventId,
      ngoUserId: ngoAId,
      title: 'Pune Community Health Camp',
      description: 'Assist local doctors and welcome attendees.',
      category: 'Health',
      location: 'Pune',
      isRemote: false,
      startDate: new Date(now + 86400000 * 12),
      endDate: new Date(now + 86400000 * 12 + 14400000),
      registrationDeadline: new Date(now + 86400000 * 6),
      maxVolunteers: 15,
      minVolunteers: 5,
      requiredSkills: ['First Aid'],
      creditAwardMode: 'per_event',
      creditsOffered: 6,
      maxCreditsPerEvent: 6,
      status: 'published',
      registeredCount: 3,
      waitlistEnabled: true,
      createdAt: new Date(now - 43200000),
    },
  ];
  const preferences: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      studentUserId: studentAId,
      interests: ['Environment'],
      skills: ['Coordination'],
      qualifications: [],
      preferredLocations: ['Pune'],
      preferredDays: ['Saturday'],
      preferredTimings: ['Morning'],
      preferredMode: 'both',
      learnedAffinities: {Environment: 0.4},
      notificationPreferences: {
        frequency: 'immediate',
        pausePromotional: false,
        emailEnabled: true,
        quietHours: {enabled: false, startHour: 22, endHour: 7, timezone: 'UTC'},
      },
    },
  ];
  const recommendations: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      studentUserId: studentAId,
      eventId: recEventId,
      score: 88,
      breakdown: {interests: 30, skills: 25, location: 20, availability: 13},
      matchReasons: ['Matches your Health interest', 'Located in Pune'],
      eligibilityPassed: true,
      isDismissed: false,
      computedAt: new Date(),
    },
  ];
  const invitations: MemDoc[] = [
    {
      _id: invitationId,
      eventId,
      ngoUserId: ngoAId,
      studentUserId: studentAId,
      matchScore: 88,
      matchReasons: ['Matches your Environment interest'],
      round: 1,
      source: 'auto_publish',
      status: 'unanswered',
      invitedAt: new Date(now - 3600000),
      responseHistory: [],
    },
  ];
  const responses: MemDoc[] = [];
  const registrations: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      eventId,
      studentUserId: studentBId,
      status: 'approved',
      motivationNote: 'Ready to help',
      registeredAt: new Date(now - 7200000),
    },
    {
      _id: waitlistRegId,
      eventId,
      studentUserId: studentAId,
      status: 'waitlisted',
      waitlistPosition: 1,
      waitlistedAt: new Date(now - 1800000),
      motivationNote: 'Waitlisted',
      registeredAt: new Date(now - 1800000),
    },
  ];
  const attendances: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      eventId,
      studentUserId: studentBId,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 3,
    },
  ];
  const credits: MemDoc[] = [];
  const certs: MemDoc[] = [];
  const updates: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      eventId,
      ngoUserId: ngoAId,
      updatedByUserId: ngoAId,
      changeType: 'deadline_extended',
      summary: 'Extended registration deadline by 2 days',
      previousValues: {registrationDeadline: new Date(now + 86400000 * 3).toISOString()},
      newValues: {registrationDeadline: new Date(now + 86400000 * 5).toISOString()},
      affectedCount: 2,
      notifiedCount: 2,
      createdAt: new Date(now - 900000),
    },
  ];
  const notifications: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      recipientUserId: studentAId,
      type: 'event_update',
      title: 'Deadline Extended',
      message: 'Pune Tree Plantation Drive deadline moved forward.',
      category: 'transactional',
      priority: 'important',
      isRead: false,
      emailSent: true,
      eventId,
      deepLink: `/?tab=discover&eventId=${eventId}`,
      createdAt: new Date(now - 600000),
    },
  ];
  const notificationLogs: MemDoc[] = [
    {
      _id: failedLogId,
      recipientUserId: studentAId,
      notificationId: notifications[0]._id,
      channel: 'email',
      category: 'transactional',
      priority: 'important',
      notificationType: 'event_update',
      subject: 'Update: Pune Tree Plantation Drive',
      recipientEmail: 'secret-should-not-leak@volunteerly.test',
      htmlBody: '<p>secret body</p>',
      status: 'failed',
      attempts: 3,
      maxAttempts: 3,
      lastError: 'Temporary Gmail 429 rate limit',
      createdAt: new Date(now - 500000),
      updatedAt: new Date(now - 300000),
    },
  ];
  const auditLogs: MemDoc[] = [];

  const restores = [
    patchModel(User as unknown as Record<string, unknown>, users),
    patchModel(StudentProfile as unknown as Record<string, unknown>, studentProfiles),
    patchModel(NgoProfile as unknown as Record<string, unknown>, ngoProfiles),
    patchModel(Event as unknown as Record<string, unknown>, events),
    patchModel(StudentPreference as unknown as Record<string, unknown>, preferences),
    patchModel(StudentRecommendation as unknown as Record<string, unknown>, recommendations),
    patchModel(EventInvitation as unknown as Record<string, unknown>, invitations),
    patchModel(EventResponse as unknown as Record<string, unknown>, responses),
    patchModel(Registration as unknown as Record<string, unknown>, registrations),
    patchModel(Attendance as unknown as Record<string, unknown>, attendances),
    patchModel(CreditTransaction as unknown as Record<string, unknown>, credits),
    patchModel(Certificate as unknown as Record<string, unknown>, certs),
    patchModel(EventUpdate as unknown as Record<string, unknown>, updates),
    patchModel(Notification as unknown as Record<string, unknown>, notifications),
    patchModel(NotificationLog as unknown as Record<string, unknown>, notificationLogs),
    patchModel(AuditLog as unknown as Record<string, unknown>, auditLogs),
  ];

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/student', studentRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use(notFoundApiHandler);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as {port: number};
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (urlStr.startsWith('/')) {
      return prevFetch(`${baseUrl}${urlStr}`, init);
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  const studentAToken = signSessionToken({
    userId: String(studentAId),
    role: 'student',
    scope: 'full',
    tokenVersion: 0,
  });
  const studentBToken = signSessionToken({
    userId: String(studentBId),
    role: 'student',
    scope: 'full',
    tokenVersion: 0,
  });
  const ngoAToken = signSessionToken({
    userId: String(ngoAId),
    role: 'ngo',
    scope: 'full',
    tokenVersion: 0,
  });
  const ngoBToken = signSessionToken({
    userId: String(ngoBId),
    role: 'ngo',
    scope: 'full',
    tokenVersion: 0,
  });
  const adminToken = signSessionToken({
    userId: String(adminId),
    role: 'admin',
    scope: 'full',
    tokenVersion: 0,
  });

  try {
    // 1. Student updates interests & 5. notification preferences
    const prefRes = await fetchStudentPreferencesApi(studentAToken);
    assert.equal(prefRes.success, true);
    const updatedPref = await updateStudentPreferencesApi(studentAToken, {
      interests: ['Environment', 'Health'],
      skills: ['Coordination', 'First Aid'],
      preferredMode: 'offline',
      notificationPreferences: {
        frequency: 'daily',
        pausePromotional: true,
        emailEnabled: true,
        quietHours: {enabled: true, startHour: 22, endHour: 6, timezone: 'Asia/Kolkata'},
      },
    });
    assert.equal(updatedPref.success, true);
    assert.equal(updatedPref.preferences.notificationPreferences.frequency, 'daily');
    assert.equal(updatedPref.preferences.notificationPreferences.pausePromotional, true);

    // 2. Student sees recommendations
    const recRes = await fetchStudentRecommendationsApi(studentAToken, {page: 1, limit: 6});
    assert.equal(recRes.success, true);
    assert.equal(recRes.recommendations.length, 1);
    assert.ok(recRes.recommendations[0].score > 0);
    assert.ok(recRes.recommendations[0].matchReasons.length > 0);

    // 3. Student receives invitations
    const invRes = await fetchStudentInvitationsApi(studentAToken);
    assert.equal(invRes.success, true);
    assert.equal(invRes.invitations.length, 1);

    // 4. Student responds MAYBE -> NO -> YES
    const maybeRes = await respondToInvitationApi(studentAToken, String(invitationId), {
      response: 'maybe',
      reminderRequested: true,
    });
    assert.equal(maybeRes.success, true);
    assert.equal(maybeRes.invitation.status, 'maybe');

    const noRes = await respondToInvitationApi(studentAToken, String(invitationId), {
      response: 'no',
      declineReason: 'not_interested_activity',
      note: 'Exam prep',
    });
    assert.equal(noRes.invitation.status, 'no');
    // Single NO must not permanently lower category affinity
    assert.equal(
      (preferences[0].learnedAffinities as Record<string, number>).Environment,
      0.4
    );

    const yesRes = await respondToInvitationApi(studentAToken, String(invitationId), {
      response: 'yes',
    });
    assert.equal(yesRes.invitation.status, 'yes');

    // 6. Student views engagement history
    const histRes = await fetchStudentEngagementHistoryApi(studentAToken);
    assert.equal(histRes.success, true);
    assert.ok(histRes.responses.length >= 1);

    // 7. Student receives event update notifications
    const notifRes = await fetchNotificationsApi(studentAToken);
    assert.equal(notifRes.success, true);
    assert.ok(notifRes.unreadCount >= 1);
    assert.ok(notifRes.notifications.some((n) => n.priority === 'important'));

    // 8. NGO views analytics & aggregated decline reasons (no individual preference leak)
    const ngoInvRes = await fetchNgoEventInvitationsApi(ngoAToken, String(eventId));
    assert.equal(ngoInvRes.success, true);
    assert.equal(ngoInvRes.summary.statusCounts.total, 1);
    const ngoJson = JSON.stringify(ngoInvRes);
    assert.doesNotMatch(ngoJson, /learnedAffinities|quietHours|pausePromotional/);

    // 9. NGO shortage, deadline, capacity, waitlist & promote
    const shortageRes = await fetchNgoEventShortageApi(ngoAToken, String(eventId));
    assert.equal(shortageRes.success, true);
    assert.equal(shortageRes.shortage.completedCount, 1);
    assert.equal(shortageRes.shortage.waitlistedCount, 1);

    const deadlineRes = await extendNgoEventDeadlineApi(
      ngoAToken,
      String(eventId),
      new Date(now + 86400000 * 7).toISOString()
    );
    assert.equal(deadlineRes.success, true);

    const capRes = await adjustNgoEventCapacityApi(ngoAToken, String(eventId), {
      maxVolunteers: 25,
      minVolunteers: 10,
    });
    assert.equal(capRes.success, true);
    assert.equal(capRes.event.maxVolunteers, 25);

    const wlRes = await fetchNgoEventWaitlistApi(ngoAToken, String(eventId));
    assert.equal(wlRes.waitlist.length, 1);
    assert.equal(wlRes.waitlist[0].waitlistPosition, 1);

    const promoteRes = await promoteNgoEventWaitlistApi(ngoAToken, String(eventId), 1);
    assert.equal(promoteRes.success, true);
    assert.ok(
      wlRes.waitlist[0].offerStatus === 'active' || promoteRes.offeredCount === 1
    );

    // 10. NGO views event update history
    const updRes = await fetchNgoEventUpdatesApi(ngoAToken, String(eventId));
    assert.equal(updRes.success, true);
    assert.ok(updRes.updates.length >= 1);

    // 11. Admin monitors platform engagement & sanitized notification logs
    const ovRes = await fetchAdminEngagementOverviewApi(adminToken);
    assert.equal(ovRes.success, true);
    assert.equal(ovRes.overview.invitations.total, 1);
    assert.equal(ovRes.overview.events.published, 2);
    assert.equal(ovRes.overview.participation.completedParticipants, 1);

    const metricsRes = await fetchAdminNotificationMetricsApi(adminToken);
    assert.equal(metricsRes.success, true);
    assert.equal(metricsRes.metrics.emails.failed, 1);

    const logsRes = await fetchAdminNotificationLogsApi(adminToken, {status: 'failed'});
    assert.equal(logsRes.logs.length, 1);
    const skippedPrefRes = await fetchAdminNotificationLogsApi(adminToken, {
      status: 'skipped_pref',
    });
    assert.equal(skippedPrefRes.success, true);
    const serializedLogs = JSON.stringify(logsRes);
    assert.doesNotMatch(serializedLogs, /secret-should-not-leak@volunteerly\.test/);
    assert.doesNotMatch(serializedLogs, /<p>secret body<\/p>/);

    // 12. Admin retries a failed email notification -> pending + AuditLog written
    const retryRes = await retryAdminNotificationLogApi(adminToken, String(failedLogId));
    assert.equal(retryRes.success, true);
    assert.equal(notificationLogs[0].status, 'pending');
    assert.equal(notificationLogs[0].maxAttempts, 4);
    assert.ok(
      auditLogs.some((a) => a.action === 'ADMIN_NOTIFICATION_RETRY_QUEUED')
    );

    // 13. Cross-user & cross-NGO RBAC isolation
    await assert.rejects(
      () => fetchNgoEventInvitationsApi(ngoBToken, String(eventId)),
      /403|not authorized|permission|own/i
    );
    await assert.rejects(
      () => respondToInvitationApi(studentBToken, String(invitationId), {response: 'yes'}),
      /403|404|forbidden|not found|not authorized|own/i
    );
    await assert.rejects(
      () => fetchAdminEngagementOverviewApi(studentAToken),
      /403|forbidden|admin/i
    );
    await assert.rejects(
      () => retryAdminNotificationLogApi(ngoAToken, String(failedLogId)),
      /403|forbidden|admin/i
    );

    // 14. Existing student/NGO/notification dashboard endpoints still intact
    // (Student B is approved on eventId and receives event deadline/capacity updates)
    const stuNotif2 = await fetchNotificationsApi(studentBToken);
    assert.equal(stuNotif2.success, true);
    assert.ok(stuNotif2.unreadCount >= 1);
  } finally {
    globalThis.fetch = prevFetch;
    env.jwtSecret = prevSecret;
    Object.defineProperty(mongoose.connection, 'readyState', {
      value: prevReadyState,
      configurable: true,
    });
    restores.forEach((fn) => fn());
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
