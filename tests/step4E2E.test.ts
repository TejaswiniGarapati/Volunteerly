import assert from 'node:assert/strict';
import http from 'node:http';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {v2 as cloudinary} from 'cloudinary';
import cookieParser from 'cookie-parser';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {resendTransport} from '../backend/config/mailer.ts';
import {globalErrorHandler, notFoundApiHandler} from '../backend/middleware/errorHandler.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {Counter} from '../backend/models/Counter.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {EventInvitation} from '../backend/models/EventInvitation.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {EventUpdate} from '../backend/models/EventUpdate.ts';
import {McaDatasetImport} from '../backend/models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../backend/models/McaDatasetRecord.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {StudentRecommendation} from '../backend/models/StudentRecommendation.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import {VerificationLog} from '../backend/models/VerificationLog.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import authRoutes from '../backend/routes/authRoutes.ts';
import eventRoutes from '../backend/routes/eventRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';

interface MemDoc extends Record<string, unknown> {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  validate?: () => Promise<void>;
  save?: (opts?: unknown) => Promise<MemDoc>;
}

function deepClone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (value instanceof mongoose.Types.ObjectId) return value;
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'save' || k === 'validate') continue;
      out[k] = deepClone(v);
    }
    return out as T;
  }
  return value;
}

function applySelect(doc: Record<string, unknown>, projection?: string): Record<string, unknown> {
  const cloned = deepClone(doc);
  if (!projection || !projection.trim()) return cloned;
  const tokens = projection.trim().split(/\s+/);
  const exclusions = tokens.filter((t) => t.startsWith('-')).map((t) => t.slice(1));
  const inclusions = tokens.filter((t) => !t.startsWith('-') && t.length > 0);
  if (exclusions.length > 0) {
    for (const path of exclusions) {
      if (path === 'documents.cloudinaryPublicId' && Array.isArray(cloned.documents)) {
        cloned.documents = cloned.documents.map((d) => {
          const copy = {...(d as Record<string, unknown>)};
          delete copy.cloudinaryPublicId;
          return copy;
        });
      } else {
        delete cloned[path];
      }
    }
  }
  if (inclusions.length > 0) {
    const picked: Record<string, unknown> = {_id: cloned._id};
    for (const field of inclusions) {
      if (field in cloned) picked[field] = cloned[field];
    }
    return picked;
  }
  return cloned;
}

function compareScalar(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Date) {
    return new Date(String(actual)).getTime() === expected.getTime();
  }
  return String(actual ?? '') === String(expected ?? '');
}

function matchesCondition(actual: unknown, condition: unknown): boolean {
  if (condition instanceof RegExp) {
    if (Array.isArray(actual)) return actual.some((entry) => condition.test(String(entry)));
    return condition.test(String(actual ?? ''));
  }
  if (
    condition &&
    typeof condition === 'object' &&
    !(condition instanceof Date) &&
    !(condition instanceof mongoose.Types.ObjectId)
  ) {
    const ops = condition as Record<string, unknown>;
    if ('$ne' in ops) {
      if (ops.$ne === null) return actual !== null && actual !== undefined;
      return !compareScalar(actual, ops.$ne);
    }
    if ('$in' in ops) {
      const list = Array.isArray(ops.$in) ? ops.$in : [];
      if (Array.isArray(actual)) {
        return actual.some((item) => list.some((c) => compareScalar(item, c)));
      }
      return list.some((c) => compareScalar(actual, c));
    }
    if ('$gt' in ops || '$gte' in ops || '$lt' in ops || '$lte' in ops) {
      const actualVal = actual instanceof Date ? actual.getTime() : Number(actual);
      if ('$gt' in ops) {
        const cmp = ops.$gt instanceof Date ? ops.$gt.getTime() : Number(ops.$gt);
        if (!(actualVal > cmp)) return false;
      }
      if ('$gte' in ops) {
        const cmp = ops.$gte instanceof Date ? ops.$gte.getTime() : Number(ops.$gte);
        if (!(actualVal >= cmp)) return false;
      }
      if ('$lt' in ops) {
        const cmp = ops.$lt instanceof Date ? ops.$lt.getTime() : Number(ops.$lt);
        if (!(actualVal < cmp)) return false;
      }
      if ('$lte' in ops) {
        const cmp = ops.$lte instanceof Date ? ops.$lte.getTime() : Number(ops.$lte);
        if (!(actualVal <= cmp)) return false;
      }
      return true;
    }
  }
  if (Array.isArray(actual) && typeof condition !== 'object') {
    return actual.some((item) => compareScalar(item, condition));
  }
  return compareScalar(actual, condition);
}

function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      const clauses = Array.isArray(expected) ? (expected as Array<Record<string, unknown>>) : [];
      if (!clauses.some((c) => matchesFilter(doc, c))) return false;
      continue;
    }
    if (key === '$expr') {
      const expr = expected as {$lt?: [string, string]};
      if (expr?.$lt) {
        const [leftRef, rightRef] = expr.$lt;
        const leftVal = Number(doc[leftRef.replace(/^\$/, '')] ?? 0);
        const rightVal = Number(doc[rightRef.replace(/^\$/, '')] ?? 0);
        if (!(leftVal < rightVal)) return false;
      }
      continue;
    }
    if (!matchesCondition(doc[key], expected)) return false;
  }
  return true;
}

function makeQueryChain<T extends MemDoc>(rows: T[]) {
  let result = [...rows];
  let projection: string | undefined;
  const chain = {
    session(_s: unknown) {
      return chain;
    },
    select(proj: string) {
      projection = proj;
      return chain;
    },
    sort(spec: Record<string, 1 | -1>) {
      const entries = Object.entries(spec);
      result = [...result].sort((a, b) => {
        for (const [field, dir] of entries) {
          const av = a[field] instanceof Date ? (a[field] as Date).getTime() : a[field];
          const bv = b[field] instanceof Date ? (b[field] as Date).getTime() : b[field];
          if (av === bv) continue;
          if (typeof av === 'number' && typeof bv === 'number') {
            return dir === -1 ? bv - av : av - bv;
          }
          const as = String(av ?? '');
          const bs = String(bv ?? '');
          if (as === bs) continue;
          return dir === -1 ? (as < bs ? 1 : -1) : as > bs ? 1 : -1;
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
      return Promise.resolve(result.map((r) => applySelect(r, projection)));
    },
    then<TResult1 = T[], TResult2 = never>(
      onfulfilled?: ((value: T[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(result.map((r) => (projection ? (applySelect(r, projection) as T) : r))).then(
        onfulfilled,
        onrejected
      );
    },
  };
  return chain;
}

function makeSingleChain<T extends MemDoc>(doc: T | null) {
  let projection: string | undefined;
  const chain = {
    session(_s: unknown) {
      return chain;
    },
    select(proj: string) {
      projection = proj;
      return chain;
    },
    sort(_spec: Record<string, 1 | -1>) {
      return chain;
    },
    lean() {
      return Promise.resolve(doc ? applySelect(doc, projection) : null);
    },
    then<TResult1 = T | null, TResult2 = never>(
      onfulfilled?: ((value: T | null) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(doc ? (projection ? (applySelect(doc, projection) as T) : doc) : null).then(
        onfulfilled,
        onrejected
      );
    },
  };
  return chain;
}

function applyUpdate(doc: MemDoc, update: Record<string, unknown>): void {
  if (update.$set && typeof update.$set === 'object') Object.assign(doc, update.$set);
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, delta] of Object.entries(update.$inc as Record<string, number>)) {
      doc[k] = Number(doc[k] ?? 0) + Number(delta);
    }
  }
  doc.updatedAt = new Date();
}

function createTestPdfBlob(): Blob {
  return new Blob([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')], {
    type: 'application/pdf',
  });
}

async function setupFullE2EHarness(t: test.TestContext) {
  const users: MemDoc[] = [];
  const studentProfiles: MemDoc[] = [];
  const ngoProfiles: MemDoc[] = [];
  const verificationLogs: MemDoc[] = [];
  const events: MemDoc[] = [];
  const registrations: MemDoc[] = [];
  const tasks: MemDoc[] = [];
  const attendances: MemDoc[] = [];
  const creditTransactions: MemDoc[] = [];
  const auditLogs: MemDoc[] = [];
  const notifications: MemDoc[] = [];
  const counters = new Map<string, number>();
  const sentEmails: Array<{to: string; subject: string; text: string; html: string}> = [];

  const attachMethods = (
    collection: MemDoc[],
    doc: MemDoc,
    ModelCtor?: mongoose.Model<any>
  ): MemDoc => {
    doc.validate = async () => {
      if (ModelCtor) {
        const instance = new ModelCtor(deepClone(doc));
        await instance.validate();
        Object.assign(doc, instance.toObject());
      }
    };
    doc.save = async () => {
      if (ModelCtor) {
        const instance = new ModelCtor(deepClone(doc));
        await instance.validate();
        Object.assign(doc, instance.toObject());
      }
      doc.updatedAt = new Date();
      const idx = collection.findIndex((item) => String(item._id) === String(doc._id));
      if (idx >= 0) collection[idx] = doc;
      else collection.push(doc);
      return doc;
    };
    return doc;
  };

  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  const origEnvSnapshot = {
    jwtSecret: env.jwtSecret,
    adminBootstrapKey: env.adminBootstrapKey,
    cloudinary: {...env.cloudinary},
    resend: {...env.resend},
    dataGovIn: {...env.dataGovIn},
  };

  env.jwtSecret = 'e2e_isolated_jwt_secret_key_volunteerly_4d';
  env.adminBootstrapKey = 'e2e_bootstrap_secret_4d';
  env.cloudinary.cloudName = 'e2e-mock-cloud';
  env.cloudinary.apiKey = 'e2e-mock-key';
  env.cloudinary.apiSecret = 'e2e-mock-secret';
  env.resend.apiKey = 're_e2e_mock_key_123456';
  env.resend.fromEmail = 'onboarding@resend.dev';
  env.dataGovIn.apiKey = '';
  env.dataGovIn.mcaResourceId = '';

  // Mongoose model mocks (fully isolated in-memory, zero production DB mutations)
  t.mock.method(User, 'exists', async (filter: Record<string, unknown>) => {
    const found = users.find((u) => matchesFilter(u, filter));
    return found ? {_id: found._id} : null;
  });
  t.mock.method(User, 'findById', (id: unknown) =>
    makeSingleChain(users.find((u) => String(u._id) === String(id)) || null)
  );
  t.mock.method(User, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(users.find((u) => matchesFilter(u, filter)) || null)
  );
  t.mock.method(User, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(users.filter((u) => matchesFilter(u, filter)))
  );
  t.mock.method(User, 'countDocuments', async (filter: Record<string, unknown> = {}) =>
    users.filter((u) => matchesFilter(u, filter)).length
  );
  t.mock.method(User, 'create', async (payload: Record<string, unknown>) => {
    const dup = users.find((u) => String(u.email) === String(payload.email));
    if (dup) {
      const err = new Error('E11000 duplicate email') as Error & {code: number};
      err.code = 11000;
      throw err;
    }
    const obj = attachMethods(users, {
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date(Date.now() + users.length),
      updatedAt: new Date(),
      ...payload,
    });
    users.push(obj);
    return obj;
  });
  t.mock.method(
    User,
    'findOneAndUpdate',
    async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const target = users.find((u) => matchesFilter(u, filter)) || null;
      if (!target) return null;
      applyUpdate(target, update);
      return target;
    }
  );
  t.mock.method(User, 'deleteOne', async (filter: Record<string, unknown>) => {
    const idx = users.findIndex((u) => matchesFilter(u, filter));
    if (idx >= 0) users.splice(idx, 1);
    return {deletedCount: idx >= 0 ? 1 : 0};
  });

  t.mock.method(StudentProfile, 'exists', async (filter: Record<string, unknown>) => {
    const found = studentProfiles.find((p) => matchesFilter(p, filter));
    return found ? {_id: found._id} : null;
  });
  t.mock.method(StudentProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(studentProfiles.find((p) => matchesFilter(p, filter)) || null)
  );
  t.mock.method(StudentProfile, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(studentProfiles.filter((p) => matchesFilter(p, filter)))
  );
  t.mock.method(StudentProfile, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new StudentProfile(payload);
    await modelDoc.validate();
    const obj = attachMethods(
      studentProfiles,
      {
        ...modelDoc.toObject(),
        createdAt: new Date(Date.now() + studentProfiles.length),
        updatedAt: new Date(),
      } as unknown as MemDoc,
      StudentProfile
    );
    studentProfiles.push(obj);
    return obj;
  });
  t.mock.method(
    StudentProfile,
    'findOneAndUpdate',
    async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const target = studentProfiles.find((p) => matchesFilter(p, filter)) || null;
      if (!target) return null;
      applyUpdate(target, update);
      return target;
    }
  );

  t.mock.method(NgoProfile, 'exists', async (filter: Record<string, unknown>) => {
    const found = ngoProfiles.find((p) => matchesFilter(p, filter));
    return found ? {_id: found._id} : null;
  });
  t.mock.method(NgoProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(ngoProfiles.find((p) => matchesFilter(p, filter)) || null)
  );
  t.mock.method(NgoProfile, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(ngoProfiles.filter((p) => matchesFilter(p, filter)))
  );
  t.mock.method(NgoProfile, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new NgoProfile(payload);
    await modelDoc.validate();
    const obj = attachMethods(
      ngoProfiles,
      {
        ...modelDoc.toObject(),
        createdAt: new Date(Date.now() + ngoProfiles.length),
        updatedAt: new Date(),
      } as unknown as MemDoc,
      NgoProfile
    );
    ngoProfiles.push(obj);
    return obj;
  });

  t.mock.method(VerificationLog, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new VerificationLog(payload);
    await modelDoc.validate();
    const obj = attachMethods(
      verificationLogs,
      {
        ...modelDoc.toObject(),
        createdAt: new Date(Date.now() + verificationLogs.length),
        updatedAt: new Date(),
      } as unknown as MemDoc,
      VerificationLog
    );
    verificationLogs.push(obj);
    return obj;
  });
  t.mock.method(VerificationLog, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(verificationLogs.filter((l) => matchesFilter(l, filter)))
  );

  t.mock.method(Counter, 'findOneAndUpdate', async (filter: {key: string}) => {
    const next = (counters.get(filter.key) || 0) + 1;
    counters.set(filter.key, next);
    return {key: filter.key, seq: next};
  });

  t.mock.method(McaDatasetRecord, 'findOne', () => makeSingleChain(null));
  t.mock.method(McaDatasetRecord, 'countDocuments', async () => 0);
  t.mock.method(McaDatasetImport, 'findOne', () => makeSingleChain(null));
  t.mock.method(McaDatasetImport, 'find', () => makeQueryChain([]));

  t.mock.method(Event, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new Event(payload);
    await modelDoc.validate();
    const obj = attachMethods(
      events,
      {
        ...modelDoc.toObject(),
        createdAt: new Date(Date.now() + events.length),
        updatedAt: new Date(),
      } as unknown as MemDoc,
      Event
    );
    events.push(obj);
    return obj;
  });
  t.mock.method(Event, 'findById', (id: unknown) =>
    makeSingleChain(events.find((e) => String(e._id) === String(id)) || null)
  );
  t.mock.method(Event, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(events.filter((e) => matchesFilter(e, filter)))
  );
  t.mock.method(Event, 'countDocuments', async (filter: Record<string, unknown>) =>
    events.filter((e) => matchesFilter(e, filter)).length
  );
  t.mock.method(
    Event,
    'findOneAndUpdate',
    async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const target = events.find((e) => matchesFilter(e, filter)) || null;
      if (!target) return null;
      applyUpdate(target, update);
      return target;
    }
  );

  t.mock.method(Registration, 'create', async (payload: Record<string, unknown>) => {
    const dup = registrations.find(
      (r) =>
        String(r.eventId) === String(payload.eventId) &&
        String(r.studentUserId) === String(payload.studentUserId)
    );
    if (dup) {
      const err = new Error('E11000 duplicate registration') as Error & {code: number};
      err.code = 11000;
      throw err;
    }
    const modelDoc = new Registration(payload);
    await modelDoc.validate();
    const obj = attachMethods(
      registrations,
      {
        ...modelDoc.toObject(),
        createdAt: new Date(Date.now() + registrations.length),
        updatedAt: new Date(),
      } as unknown as MemDoc,
      Registration
    );
    registrations.push(obj);
    return obj;
  });
  t.mock.method(Registration, 'findById', (id: unknown) =>
    makeSingleChain(registrations.find((r) => String(r._id) === String(id)) || null)
  );
  t.mock.method(Registration, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(registrations.find((r) => matchesFilter(r, filter)) || null)
  );
  t.mock.method(Registration, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(registrations.filter((r) => matchesFilter(r, filter)))
  );
  t.mock.method(Registration, 'countDocuments', async (filter: Record<string, unknown>) =>
    registrations.filter((r) => matchesFilter(r, filter)).length
  );
  t.mock.method(
    Registration,
    'findOneAndUpdate',
    async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const target = registrations.find((r) => matchesFilter(r, filter)) || null;
      if (!target) return null;
      applyUpdate(target, update);
      return target;
    }
  );
  t.mock.method(
    Registration,
    'updateMany',
    async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      let modifiedCount = 0;
      for (const reg of registrations) {
        if (matchesFilter(reg, filter)) {
          applyUpdate(reg, update);
          modifiedCount++;
        }
      }
      return {modifiedCount};
    }
  );

  t.mock.method(Task, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new Task(payload);
    await modelDoc.validate();
    const obj = attachMethods(
      tasks,
      {
        ...modelDoc.toObject(),
        createdAt: new Date(Date.now() + tasks.length),
        updatedAt: new Date(),
      } as unknown as MemDoc,
      Task
    );
    tasks.push(obj);
    return obj;
  });
  t.mock.method(Task, 'findById', (id: unknown) =>
    makeSingleChain(tasks.find((item) => String(item._id) === String(id)) || null)
  );
  t.mock.method(Task, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(tasks.filter((item) => matchesFilter(item, filter)))
  );
  t.mock.method(Task, 'countDocuments', async (filter: Record<string, unknown>) =>
    tasks.filter((item) => matchesFilter(item, filter)).length
  );
  t.mock.method(Task, 'deleteOne', async (filter: Record<string, unknown>) => {
    const idx = tasks.findIndex((item) => matchesFilter(item, filter));
    if (idx >= 0) tasks.splice(idx, 1);
    return {deletedCount: idx >= 0 ? 1 : 0};
  });

  t.mock.method(Attendance.prototype, 'save', async function (this: mongoose.Document) {
    await this.validate();
    const plain = this.toObject() as unknown as MemDoc;
    const idx = attendances.findIndex((a) => String(a._id) === String(plain._id));
    if (idx >= 0) {
      Object.assign(attendances[idx], plain, {updatedAt: new Date()});
      return attendances[idx];
    }
    const stored = attachMethods(
      attendances,
      {
        ...plain,
        createdAt: new Date(Date.now() + attendances.length),
        updatedAt: new Date(),
      },
      Attendance
    );
    attendances.push(stored);
    return stored;
  });
  t.mock.method(Attendance, 'findById', (id: unknown) =>
    makeSingleChain(attendances.find((a) => String(a._id) === String(id)) || null)
  );
  t.mock.method(Attendance, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(attendances.find((a) => matchesFilter(a, filter)) || null)
  );
  t.mock.method(Attendance, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(attendances.filter((a) => matchesFilter(a, filter)))
  );
  t.mock.method(Attendance, 'countDocuments', async (filter: Record<string, unknown>) =>
    attendances.filter((a) => matchesFilter(a, filter)).length
  );

  t.mock.method(CreditTransaction, 'exists', async (filter: Record<string, unknown>) => {
    const found = creditTransactions.find((tx) => matchesFilter(tx, filter));
    return found ? {_id: found._id} : null;
  });
  t.mock.method(CreditTransaction, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(creditTransactions.find((tx) => matchesFilter(tx, filter)) || null)
  );
  t.mock.method(CreditTransaction, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(creditTransactions.filter((tx) => matchesFilter(tx, filter)))
  );
  t.mock.method(
    CreditTransaction,
    'countDocuments',
    async (filter: Record<string, unknown>) =>
      creditTransactions.filter((tx) => matchesFilter(tx, filter)).length
  );
  t.mock.method(
    CreditTransaction,
    'create',
    async (payloadOrArr: Record<string, unknown> | Array<Record<string, unknown>>) => {
      const items = Array.isArray(payloadOrArr) ? payloadOrArr : [payloadOrArr];
      const created: MemDoc[] = [];
      for (const item of items) {
        if (
          item.type === 'earned' &&
          creditTransactions.some(
            (tx) =>
              tx.type === 'earned' &&
              String(tx.eventId) === String(item.eventId) &&
              String(tx.studentUserId) === String(item.studentUserId)
          )
        ) {
          const dupErr = new Error('E11000 duplicate earned') as Error & {code: number};
          dupErr.code = 11000;
          throw dupErr;
        }
        if (
          item.type === 'reversal' &&
          creditTransactions.some(
            (tx) =>
              tx.type === 'reversal' &&
              String(tx.reversedTransactionId) === String(item.reversedTransactionId)
          )
        ) {
          const dupErr = new Error('E11000 duplicate reversal') as Error & {code: number};
          dupErr.code = 11000;
          throw dupErr;
        }
        const instance = new CreditTransaction(item);
        await instance.validate();
        const obj: MemDoc = {
          ...instance.toObject(),
          createdAt: new Date(Date.now() + creditTransactions.length),
          updatedAt: new Date(),
        } as unknown as MemDoc;
        creditTransactions.push(obj);
        created.push(obj);
      }
      return Array.isArray(payloadOrArr) ? created : created[0];
    }
  );

  t.mock.method(AuditLog, 'create', async (payload: Record<string, unknown>) => {
    const obj: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date(Date.now() + auditLogs.length),
      updatedAt: new Date(),
      ...payload,
    };
    auditLogs.push(obj);
    return obj;
  });
  t.mock.method(AuditLog, 'find', (filter: Record<string, unknown> = {}) =>
    makeQueryChain(auditLogs.filter((a) => matchesFilter(a, filter)))
  );
  t.mock.method(AuditLog, 'countDocuments', async (filter: Record<string, unknown> = {}) =>
    auditLogs.filter((a) => matchesFilter(a, filter)).length
  );

  t.mock.method(Notification, 'create', async (payload: Record<string, unknown>) => {
    const obj: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date(Date.now() + notifications.length),
      updatedAt: new Date(),
      ...payload,
    };
    notifications.push(obj);
    return obj;
  });

  t.mock.method(Certificate, 'findOne', () => makeSingleChain(null));

  // Stub Phase 2-5 engagement collections so real controllers do not hit 10s Mongoose buffer timeouts
  const engagementInvitations: MemDoc[] = [];
  const engagementUpdates: MemDoc[] = [];
  const engagementNotificationLogs: MemDoc[] = [];
  const engagementPreferences: MemDoc[] = [];
  t.mock.method(Notification, 'findOne', () => makeSingleChain(null));
  t.mock.method(NotificationLog, 'findOne', () => makeSingleChain(null));
  t.mock.method(NotificationLog, 'find', () => makeQueryChain([]));
  t.mock.method(NotificationLog, 'countDocuments', async () => 0);
  t.mock.method(NotificationLog, 'create', async (payload: Record<string, unknown>) => {
    const obj: MemDoc = {_id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...payload};
    engagementNotificationLogs.push(obj);
    return obj;
  });
  t.mock.method(NotificationLog, 'findOneAndUpdate', () => makeSingleChain(null));
  t.mock.method(NotificationLog, 'updateMany', async () => ({matchedCount: 0, modifiedCount: 0}));
  t.mock.method(StudentPreference, 'findOne', (filter: Record<string, unknown> = {}) =>
    makeSingleChain(engagementPreferences.find((p) => matchesFilter(p, filter)) || null)
  );
  t.mock.method(StudentPreference, 'find', () => makeQueryChain([]));
  t.mock.method(StudentRecommendation, 'find', () => makeQueryChain([]));
  t.mock.method(StudentRecommendation, 'findOneAndUpdate', () => makeSingleChain(null));
  t.mock.method(EventInvitation, 'find', (filter: Record<string, unknown> = {}) =>
    makeQueryChain(engagementInvitations.filter((i) => matchesFilter(i, filter)))
  );
  t.mock.method(EventInvitation, 'findOne', (filter: Record<string, unknown> = {}) =>
    makeSingleChain(engagementInvitations.find((i) => matchesFilter(i, filter)) || null)
  );
  t.mock.method(EventInvitation, 'countDocuments', async () => 0);
  t.mock.method(EventInvitation, 'create', async (payload: Record<string, unknown>) => {
    const obj: MemDoc = {_id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...payload};
    engagementInvitations.push(obj);
    return obj;
  });
  t.mock.method(EventInvitation, 'updateMany', async () => ({matchedCount: 0, modifiedCount: 0}));
  t.mock.method(EventResponse, 'find', () => makeQueryChain([]));
  t.mock.method(EventResponse, 'findOne', () => makeSingleChain(null));
  t.mock.method(EventUpdate, 'find', () => makeQueryChain(engagementUpdates));
  t.mock.method(EventUpdate, 'create', async (payload: Record<string, unknown>) => {
    const obj: MemDoc = {_id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...payload};
    engagementUpdates.push(obj);
    return obj;
  });

  // Mock Cloudinary upload/preview + Nodemailer transport in-process
  t.mock.method(cloudinary, 'config', () => ({}));
  t.mock.method(
    cloudinary.uploader,
    'upload_stream',
    (
      opts: Record<string, unknown>,
      cb: (err: Error | null, res?: Record<string, unknown>) => void
    ) => {
      const stream = new PassThrough();
      stream.on('finish', () => {
        cb(null, {
          public_id: `${String(opts.folder || 'volunteerly/mock')}/${String(opts.public_id || Date.now())}`,
          resource_type: 'raw',
          format: 'pdf',
          bytes: 256,
        });
      });
      return stream;
    }
  );
  t.mock.method(cloudinary.uploader, 'destroy', async () => ({result: 'ok'}));
  t.mock.method(
    cloudinary,
    'url',
    (publicId: string) => `https://mock-cloudinary.local/${encodeURIComponent(publicId)}`
  );

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    if (urlStr.startsWith('https://mock-cloudinary.local/')) {
      const pdfBytes = Buffer.from('%PDF-1.4\n%E2E-PRIVATE-DOC\n%%EOF\n');
      return new Response(pdfBytes, {
        status: 200,
        headers: {'content-type': 'application/pdf'},
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  t.mock.method(resendTransport, 'createClient', () => ({
    domains: {
      list: async () => ({data: [], error: null}),
    },
    emails: {
      send: async (mail: {
        from: string;
        to: string | string[];
        subject: string;
        text: string;
        html: string;
      }) => {
        sentEmails.push({
          to: Array.isArray(mail.to) ? mail.to.join(',') : mail.to,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
        });
        return {data: {id: `mock-msg-${sentEmails.length}`}, error: null};
      },
    },
  }));

  const app = express();
  app.use(express.json({limit: '1mb'}));
  app.use(express.urlencoded({extended: true, limit: '1mb'}));
  app.use(cookieParser());
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/events', eventRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const cleanup = async () => {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    } else {
      delete (mongoose.connection as unknown as {readyState?: number}).readyState;
    }
    env.jwtSecret = origEnvSnapshot.jwtSecret;
    env.adminBootstrapKey = origEnvSnapshot.adminBootstrapKey;
    env.cloudinary = origEnvSnapshot.cloudinary;
    env.resend = origEnvSnapshot.resend;
    env.dataGovIn = origEnvSnapshot.dataGovIn;
  };

  return {
    baseUrl,
    sentEmails,
    store: {
      users,
      studentProfiles,
      ngoProfiles,
      verificationLogs,
      events,
      registrations,
      tasks,
      attendances,
      creditTransactions,
      auditLogs,
      notifications,
    },
    cleanup,
  };
}

function extractTempPassword(emailText: string): string {
  const match = emailText.match(/Temporary Password:\s*([^\s\r\n]+)/i);
  assert.ok(match && match[1], `Could not find Temporary Password in email:\n${emailText}`);
  return match[1].trim();
}

function extractResubmitToken(emailText: string): string {
  const match = emailText.match(/resubmitToken=([^&\s\r\n]+)/i);
  assert.ok(match && match[1], `Could not find resubmitToken in email:\n${emailText}`);
  return decodeURIComponent(match[1].trim());
}

test('Sub-Phase 4D E2E: Authentication, Role Guards, Complete Student & NGO & Admin Workflows, Negative Tests & Data Integrity', async (t) => {
  const ctx = await setupFullE2EHarness(t);

  try {
    // =========================================================================
    // 1. ADMIN BOOTSTRAP, LOGIN, INVALID & EXPIRED JWTs
    // =========================================================================
    const bs = await fetch(`${ctx.baseUrl}/api/auth/admin-bootstrap`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        bootstrapKey: 'e2e_bootstrap_secret_4d',
        email: 'e2e.admin@volunteerly.test',
        password: 'AdminStrong!2026',
      }),
    });
    assert.equal(bs.status, 201);
    const bsJson = (await bs.json()) as {token: string; user: {id: string; role: string}};
    assert.equal(bsJson.user.role, 'admin');

    // Admin login & session cookie verification
    const adminLoginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        identifier: 'e2e.admin@volunteerly.test',
        password: 'AdminStrong!2026',
      }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get('set-cookie') || '';
    assert.match(adminCookie, /volunteerly_session=/);
    const adminToken = ((await adminLoginRes.json()) as {token: string}).token;

    // Invalid & expired JWT rejection
    const invalidJwtRes = await fetch(`${ctx.baseUrl}/api/admin/verifications`, {
      headers: {Authorization: 'Bearer invalid.jwt.token'},
    });
    assert.equal(invalidJwtRes.status, 401);

    const expiredJwt = jwt.sign(
      {userId: bsJson.user.id, role: 'admin', scope: 'full'},
      env.jwtSecret,
      {expiresIn: -10}
    );
    const expiredJwtRes = await fetch(`${ctx.baseUrl}/api/admin/verifications`, {
      headers: {Authorization: `Bearer ${expiredJwt}`},
    });
    assert.equal(expiredJwtRes.status, 401);

    // =========================================================================
    // 2. ADMIN WORKFLOW: REQUEST MORE DOCS + RESUBMIT + REJECT + APPROVALS
    // =========================================================================
    // Register Student 1 (primary E2E student), Student 2 (secondary), and Student 3 (rejected flow)
    const buildStudentFd = (name: string, email: string, roll: string) => {
      const fd = new FormData();
      fd.append('fullName', name);
      fd.append('email', email);
      fd.append('phone', '9876543210');
      fd.append('institution', 'E2E Test Institute');
      fd.append('department', 'Computer Science');
      fd.append('yearOfStudy', '3rd Year');
      fd.append('studentRollNumber', roll);
      fd.append('academicDocType', 'college_id_card');
      fd.append('identityDocType', 'masked_aadhaar');
      fd.append('identityConsent', 'true');
      fd.append('maskedAadhaarConfirmed', 'true');
      fd.append('maskedLast4', '4321');
      fd.append('skills', 'First Aid, Teaching');
      fd.append('bio', 'E2E volunteer applicant.');
      fd.append('academicProof', createTestPdfBlob(), `${roll}.pdf`);
      fd.append('identityProof', createTestPdfBlob(), `${roll}_masked_aadhaar.pdf`);
      return fd;
    };

    const s1RegRes = await fetch(`${ctx.baseUrl}/api/auth/register/student`, {
      method: 'POST',
      body: buildStudentFd('E2E Priya Nair', 'e2e.priya@college.edu', 'E2E-STU-001'),
    });
    assert.equal(s1RegRes.status, 201);
    const s1UserId = ((await s1RegRes.json()) as {application: {userId: string}}).application.userId;

    const s2RegRes = await fetch(`${ctx.baseUrl}/api/auth/register/student`, {
      method: 'POST',
      body: buildStudentFd('E2E Arjun Rao', 'e2e.arjun@college.edu', 'E2E-STU-002'),
    });
    assert.equal(s2RegRes.status, 201);
    const s2UserId = ((await s2RegRes.json()) as {application: {userId: string}}).application.userId;

    const s3RegRes = await fetch(`${ctx.baseUrl}/api/auth/register/student`, {
      method: 'POST',
      body: buildStudentFd('E2E Reject Test', 'e2e.reject@college.edu', 'E2E-STU-003'),
    });
    assert.equal(s3RegRes.status, 201);
    const s3UserId = ((await s3RegRes.json()) as {application: {userId: string}}).application.userId;

    // Pending student login must return generic 401 without leaking status
    const pendingLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({identifier: 'e2e.priya@college.edu', password: 'anything'}),
    });
    assert.equal(pendingLogin.status, 401);
    const pendingJson = (await pendingLogin.json()) as {error?: string; code?: string};
    assert.equal(pendingJson.error, 'Invalid credentials.');
    assert.equal(pendingJson.code, undefined);

    // Admin queues student verifications & previews private document
    const stuQueueRes = await fetch(
      `${ctx.baseUrl}/api/admin/verifications?role=student&status=pending`,
      {headers: {Authorization: `Bearer ${adminToken}`}}
    );
    assert.equal(stuQueueRes.status, 200);
    const stuQueue = (await stuQueueRes.json()) as {
      items: Array<{
        user: {id: string};
        profile: {documents: Array<{_id: string; cloudinaryPublicId?: string}>};
      }>;
    };
    const s1QueueItem = stuQueue.items.find((i) => i.user.id === s1UserId)!;
    assert.ok(s1QueueItem);
    assert.equal(s1QueueItem.profile.documents[0].cloudinaryPublicId, undefined);

    // Admin previews private document with no-store header
    const docId = s1QueueItem.profile.documents[0]._id;
    const previewRes = await fetch(
      `${ctx.baseUrl}/api/admin/verifications/${s1UserId}/documents/${docId}/preview`,
      {headers: {Authorization: `Bearer ${adminToken}`}}
    );
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get('cache-control') || '', /no-store/);
    const previewBytes = await previewRes.text();
    assert.match(previewBytes, /%PDF-1\.4/);

    // Request additional documents from Student 1 -> Resubmit -> Back to pending
    const reqDocsRes = await fetch(
      `${ctx.baseUrl}/api/admin/verifications/${s1UserId}/request-documents`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({remarks: 'Upload clearer semester ID.'}),
      }
    );
    assert.equal(reqDocsRes.status, 200);
    const reqDocsEmail = ctx.sentEmails.at(-1)!;
    const resubmitToken = extractResubmitToken(reqDocsEmail.text);

    const resubmitFd = new FormData();
    resubmitFd.append('email', 'e2e.priya@college.edu');
    resubmitFd.append('token', resubmitToken);
    resubmitFd.append('documents', createTestPdfBlob(), 'clearer_id.pdf');
    const resubmitRes = await fetch(`${ctx.baseUrl}/api/auth/resubmit-documents`, {
      method: 'POST',
      body: resubmitFd,
    });
    assert.equal(resubmitRes.status, 200);

    // Admin rejects Student 3 -> login blocked with APPLICATION_REJECTED
    const rejectS3 = await fetch(
      `${ctx.baseUrl}/api/admin/verifications/${s3UserId}/reject`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({reason: 'Unverified college roll document.'}),
      }
    );
    assert.equal(rejectS3.status, 200);
    const s3LoginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({identifier: 'e2e.reject@college.edu', password: 'Test'}),
    });
    assert.equal(s3LoginRes.status, 401);
    const s3LoginJson = (await s3LoginRes.json()) as {error?: string; code?: string};
    assert.equal(s3LoginJson.error, 'Invalid credentials.');
    assert.equal(s3LoginJson.code, undefined);

    // Admin approves Student 1 & Student 2
    const approveS1 = await fetch(
      `${ctx.baseUrl}/api/admin/verifications/${s1UserId}/approve`,
      {method: 'PATCH', headers: {Authorization: `Bearer ${adminToken}`}}
    );
    assert.equal(approveS1.status, 200);
    const s1TempPass = extractTempPassword(ctx.sentEmails.at(-1)!.text);

    const approveS2 = await fetch(
      `${ctx.baseUrl}/api/admin/verifications/${s2UserId}/approve`,
      {method: 'PATCH', headers: {Authorization: `Bearer ${adminToken}`}}
    );
    assert.equal(approveS2.status, 200);
    const s2TempPass = extractTempPassword(ctx.sentEmails.at(-1)!.text);

    // Register 2 isolated test NGOs: NGO 1 (primary workflow) & NGO 2 (cross-ownership isolation test)
    const buildNgoFd = (name: string, regNo: string, email: string) => {
      const fd = new FormData();
      fd.append('organizationName', name);
      fd.append('registrationNumber', regNo);
      fd.append('organizationType', 'Section 8 Company');
      fd.append('city', 'Chennai');
      fd.append('state', 'Tamil Nadu');
      fd.append('incorporationDate', '2021-04-10');
      fd.append('address', '100 Test Street, Chennai');
      fd.append('contactPersonName', 'Coordinator Test');
      fd.append('contactPhone', '9876543211');
      fd.append('email', email);
      fd.append('missionStatement', 'E2E isolated NGO testing workflow.');
      fd.append('registrationDocType', 'registration_certificate');
      fd.append('identityDocType', 'masked_aadhaar');
      fd.append('identityConsent', 'true');
      fd.append('maskedAadhaarConfirmed', 'true');
      fd.append('maskedLast4', '8765');
      fd.append('registrationProof', createTestPdfBlob(), 'ngo_cert.pdf');
      fd.append('identityProof', createTestPdfBlob(), 'rep_masked_aadhaar.pdf');
      fd.append('signingAuthorityProof', createTestPdfBlob(), 'signing_authority.pdf');
      return fd;
    };

    const ngo1RegRes = await fetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFd('E2E Green Earth Trust', 'U85300TN2021NPL100001', 'e2e.ngo1@org.test'),
    });
    assert.equal(ngo1RegRes.status, 201);
    const ngo1Id = ((await ngo1RegRes.json()) as {application: {userId: string}}).application.userId;

    const ngo2RegRes = await fetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFd('E2E Other NGO', 'U85300TN2021NPL100002', 'e2e.ngo2@org.test'),
    });
    assert.equal(ngo2RegRes.status, 201);
    const ngo2Id = ((await ngo2RegRes.json()) as {application: {userId: string}}).application.userId;

    // Verify Section 8 NGO cannot be approved before verified official/manual check
    const premApprove = await fetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngo1Id}/approve`,
      {method: 'PATCH', headers: {Authorization: `Bearer ${adminToken}`}}
    );
    assert.equal(premApprove.status, 400);

    // Record manual verification with reference & supporting evidence for NGO 1 and NGO 2, then approve both
    for (const [id, cin] of [
      [ngo1Id, 'U85300TN2021NPL100001'],
      [ngo2Id, 'U85300TN2021NPL100002'],
    ]) {
      const logRes = await fetch(`${ctx.baseUrl}/api/admin/verifications/${id}/ngo-log`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          verificationSource: 'MCA',
          verificationResult: 'verified',
          referenceNumber: cin,
          adminRemarks: 'Verified Section 8 incorporation certificate in MCA V3.',
          supportingEvidence: `MCA master record ${cin} inspected.`,
        }),
      });
      assert.equal(logRes.status, 201);

      const appRes = await fetch(`${ctx.baseUrl}/api/admin/verifications/${id}/approve`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${adminToken}`},
      });
      assert.equal(appRes.status, 200);
    }
    const ngo1TempPass = extractTempPassword(ctx.sentEmails.at(-2)!.text);
    const ngo2TempPass = extractTempPassword(ctx.sentEmails.at(-1)!.text);

    // =========================================================================
    // 3. FIRST-LOGIN PASSWORD RESET & SESSION LIFECYCLE TESTS
    // =========================================================================
    const completeFirstLogin = async (email: string, tempPass: string, permPass: string) => {
      const tempLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({identifier: email, password: tempPass}),
      });
      assert.equal(tempLogin.status, 200);
      const tempJson = (await tempLogin.json()) as {
        mustChangePassword: boolean;
        token: string;
      };
      assert.equal(tempJson.mustChangePassword, true);

      // Replay of single-use temp password must fail
      const replayRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({identifier: email, password: tempPass}),
      });
      assert.equal(replayRes.status, 401);

      // Restricted password_change_only token blocked from regular API endpoints
      const restrictedAccess = await fetch(`${ctx.baseUrl}/api/events`, {
        headers: {Authorization: `Bearer ${tempJson.token}`},
      });
      assert.equal(restrictedAccess.status, 403);

      // Change password unlocks full session
      const changeRes = await fetch(`${ctx.baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tempJson.token}`,
        },
        body: JSON.stringify({newPassword: permPass}),
      });
      assert.equal(changeRes.status, 200);
      const changeJson = (await changeRes.json()) as {
        token: string;
        mustChangePassword: boolean;
      };
      assert.equal(changeJson.mustChangePassword, false);

      // Verify permanent password login works cleanly
      const permLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({identifier: email, password: permPass}),
      });
      assert.equal(permLogin.status, 200);
      return ((await permLogin.json()) as {token: string}).token;
    };

    const s1Token = await completeFirstLogin('e2e.priya@college.edu', s1TempPass, 'Student1Pass!26');
    const s2Token = await completeFirstLogin('e2e.arjun@college.edu', s2TempPass, 'Student2Pass!26');
    const ngo1Token = await completeFirstLogin('e2e.ngo1@org.test', ngo1TempPass, 'Ngo1Pass!2026');
    const ngo2Token = await completeFirstLogin('e2e.ngo2@org.test', ngo2TempPass, 'Ngo2Pass!2026');

    // Cross-role unauthorized access checks
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/admin/verifications`, {headers: {Authorization: `Bearer ${s1Token}`}})).status,
      403
    );
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/admin/verifications/${s1UserId}/documents/${docId}/preview`, {headers: {Authorization: `Bearer ${s1Token}`}})).status,
      403
    );
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/admin/mca-datasets/imports`, {headers: {Authorization: `Bearer ${ngo1Token}`}})).status,
      403
    );
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/ngo/events`, {headers: {Authorization: `Bearer ${s1Token}`}})).status,
      403
    );
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/student/profile`, {headers: {Authorization: `Bearer ${ngo1Token}`}})).status,
      403
    );

    // Logout & protected route verification (cookie clearing)
    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {method: 'POST'});
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('set-cookie') || '', /volunteerly_session=;/);
    const unauthMe = await fetch(`${ctx.baseUrl}/api/auth/me`);
    assert.equal(unauthMe.status, 401);

    // =========================================================================
    // 4. STUDENT PROFILE EDIT & /auth/me REFRESH CONSISTENCY
    // =========================================================================
    const patchS1 = await fetch(`${ctx.baseUrl}/api/student/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s1Token}`,
      },
      body: JSON.stringify({
        skills: ['First Aid', 'Coastal Survey', 'First Aid'],
        bio: 'Updated E2E student profile bio.',
      }),
    });
    assert.equal(patchS1.status, 200);

    const meS1 = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: {Authorization: `Bearer ${s1Token}`},
    });
    assert.equal(meS1.status, 200);
    const meS1Json = (await meS1.json()) as {
      profile: {skills: string[]; bio: string; documents: Array<{cloudinaryPublicId?: string}>};
    };
    assert.deepEqual(meS1Json.profile.skills, ['First Aid', 'Coastal Survey']);
    assert.equal(meS1Json.profile.bio, 'Updated E2E student profile bio.');
    assert.equal(meS1Json.profile.documents[0].cloudinaryPublicId, undefined);

    // =========================================================================
    // 5. COMPLETE NGO & STUDENT LIFECYCLE WORKFLOW
    // =========================================================================
    const now = Date.now();
    const createEventRes = await fetch(`${ctx.baseUrl}/api/ngo/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ngo1Token}`,
      },
      body: JSON.stringify({
        title: 'E2E Mangrove Restoration Camp',
        description: 'Planting saplings along coastal estuary.',
        category: 'Environment',
        location: 'Pulicat Lake, Chennai',
        isRemote: false,
        startDate: new Date(now + 24 * 3600 * 1000).toISOString(),
        endDate: new Date(now + 2 * 24 * 3600 * 1000).toISOString(),
        registrationDeadline: new Date(now + 12 * 3600 * 1000).toISOString(),
        maxVolunteers: 2,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 20,
        requiredSkills: ['Teamwork'],
        status: 'draft',
      }),
    });
    assert.equal(createEventRes.status, 201);
    const event1 = ((await createEventRes.json()) as {event: {_id: string; status: string}}).event;
    assert.equal(event1.status, 'draft');

    // Invalid direct draft -> completed transition blocked
    const invalidTrans = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event1._id}/complete`,
      {method: 'PATCH', headers: {Authorization: `Bearer ${ngo1Token}`}}
    );
    assert.equal(invalidTrans.status, 400);

    // Edit draft event & verify NGO 2 ownership isolation
    const otherNgoPatch = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event1._id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ngo2Token}`,
        },
        body: JSON.stringify({title: 'Hijacked'}),
      }
    );
    assert.equal(otherNgoPatch.status, 403);

    const editEv1 = await fetch(`${ctx.baseUrl}/api/ngo/events/${event1._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ngo1Token}`,
      },
      body: JSON.stringify({location: 'Ennore Creek, Chennai'}),
    });
    assert.equal(editEv1.status, 200);

    // Publish event
    const pubEv1 = await fetch(`${ctx.baseUrl}/api/ngo/events/${event1._id}/publish`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${ngo1Token}`},
    });
    assert.equal(pubEv1.status, 200);

    // Student discovers & inspects event detail
    const discoverRes = await fetch(
      `${ctx.baseUrl}/api/events?q=Mangrove&category=Environment&openOnly=true`,
      {headers: {Authorization: `Bearer ${s1Token}`}}
    );
    assert.equal(discoverRes.status, 200);
    const discoverJson = (await discoverRes.json()) as {events: Array<{_id: string; registeredCount: number}>};
    assert.equal(discoverJson.events.length, 1);

    const detailRes = await fetch(`${ctx.baseUrl}/api/events/${event1._id}`, {
      headers: {Authorization: `Bearer ${s1Token}`},
    });
    assert.equal(detailRes.status, 200);

    // Student 1 & Student 2 register -> stay 'pending', registeredCount stays 0
    const s1Join = await fetch(`${ctx.baseUrl}/api/events/${event1._id}/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}`},
      body: JSON.stringify({motivationNote: 'Passionate about coastal habitats.'}),
    });
    assert.equal(s1Join.status, 201);
    const s1RegId = ((await s1Join.json()) as {registration: {_id: string; status: string}}).registration._id;

    // Duplicate registration blocked with 409
    const dupJoin = await fetch(`${ctx.baseUrl}/api/events/${event1._id}/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}`},
      body: JSON.stringify({}),
    });
    assert.equal(dupJoin.status, 409);

    const s2Join = await fetch(`${ctx.baseUrl}/api/events/${event1._id}/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s2Token}`},
      body: JSON.stringify({motivationNote: 'Ready to help.'}),
    });
    assert.equal(s2Join.status, 201);
    const s2RegId = ((await s2Join.json()) as {registration: {_id: string}}).registration._id;

    // Pending registrations do not consume seats
    const detailAfterPending = await (
      await fetch(`${ctx.baseUrl}/api/events/${event1._id}`, {
        headers: {Authorization: `Bearer ${s1Token}`},
      })
    ).json() as {event: {registeredCount: number; spotsRemaining: number}};
    assert.equal(detailAfterPending.event.registeredCount, 0);
    assert.equal(detailAfterPending.event.spotsRemaining, 2);

    // Negative: Assigning task or marking attendance before approval fails (400)
    const unapprovedTaskRes = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event1._id}/tasks`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({assignedToStudentId: s1UserId, title: 'Premature task'}),
      }
    );
    assert.equal(unapprovedTaskRes.status, 400);

    const unapprovedAttRes = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event1._id}/attendance`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({studentUserId: s1UserId, status: 'present', hoursServed: 2}),
      }
    );
    assert.equal(unapprovedAttRes.status, 400);

    // NGO reviews applications: approves Student 1, rejects Student 2
    const appS1Reg = await fetch(
      `${ctx.baseUrl}/api/ngo/registrations/${s1RegId}/approve`,
      {method: 'PATCH', headers: {Authorization: `Bearer ${ngo1Token}`}}
    );
    assert.equal(appS1Reg.status, 200);

    const rejS2Reg = await fetch(
      `${ctx.baseUrl}/api/ngo/registrations/${s2RegId}/reject`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({rejectionReason: 'Team role already covered.'}),
      }
    );
    assert.equal(rejS2Reg.status, 200);

    // Student sees approved status
    const s1MyRegs = await (
      await fetch(`${ctx.baseUrl}/api/student/registrations?status=approved`, {
        headers: {Authorization: `Bearer ${s1Token}`},
      })
    ).json() as {registrations: Array<{_id: string; status: string}>};
    assert.equal(s1MyRegs.registrations.length, 1);
    assert.equal(s1MyRegs.registrations[0].status, 'approved');

    // NGO allocates task to approved volunteer, updates it, then Student 1 completes it
    const taskRes = await fetch(`${ctx.baseUrl}/api/ngo/events/${event1._id}/tasks`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
      body: JSON.stringify({
        assignedToStudentId: s1UserId,
        title: 'Plant 30 saplings',
        priority: 'high',
      }),
    });
    assert.equal(taskRes.status, 201);
    const taskId = ((await taskRes.json()) as {task: {_id: string}}).task._id;

    const ngoUpdateTaskRes = await fetch(`${ctx.baseUrl}/api/ngo/tasks/${taskId}`, {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
      body: JSON.stringify({priority: 'medium', status: 'in_progress'}),
    });
    assert.equal(ngoUpdateTaskRes.status, 200);

    const stuCompleteTask = await fetch(
      `${ctx.baseUrl}/api/student/tasks/${taskId}/status`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}`},
        body: JSON.stringify({
          status: 'completed',
          completionNote: 'Planted all 30 saplings and documented survival markers.',
        }),
      }
    );
    assert.equal(stuCompleteTask.status, 200);

    // NGO transitions event to ongoing -> marks attendance -> verifies attendance -> credits issued
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/ngo/events/${event1._id}/start`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ngo1Token}`},
      })).status,
      200
    );

    const markAttRes = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event1._id}/attendance`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({
          studentUserId: s1UserId,
          status: 'present',
          hoursServed: 5, // 5 * 5 = 25 -> capped at 20
          notes: 'Full field shift verified.',
        }),
      }
    );
    assert.equal(markAttRes.status, 200);
    const attId = ((await markAttRes.json()) as {attendance: {_id: string}}).attendance._id;

    // Marked-only attendance has NOT issued credits yet
    const s1CreditsBeforeVerify = await (
      await fetch(`${ctx.baseUrl}/api/student/credits`, {
        headers: {Authorization: `Bearer ${s1Token}`},
      })
    ).json() as {summary: {totalCredits: number}};
    assert.equal(s1CreditsBeforeVerify.summary.totalCredits, 0);

    const verifyAttRes = await fetch(
      `${ctx.baseUrl}/api/ngo/attendance/${attId}/verify`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({
          status: 'present',
          hoursServed: 5,
          verificationNotes: 'Site lead signed roster.',
        }),
      }
    );
    assert.equal(verifyAttRes.status, 200);
    const verifyJson = (await verifyAttRes.json()) as {
      creditOutcome: {issued: boolean; totalCredits: number};
    };
    assert.equal(verifyJson.creditOutcome.issued, true);
    assert.equal(verifyJson.creditOutcome.totalCredits, 20);

    // Duplicate credit issuance check (re-verifying same attendance is idempotent)
    const dupCreditRes = await fetch(
      `${ctx.baseUrl}/api/ngo/attendance/${attId}/verify`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({status: 'present', hoursServed: 5}),
      }
    );
    assert.equal(dupCreditRes.status, 200);
    const dupCreditJson = (await dupCreditRes.json()) as {
      creditOutcome: {issued: boolean; alreadyIssued: boolean; totalCredits: number};
    };
    assert.equal(dupCreditJson.creditOutcome.issued, false);
    assert.equal(dupCreditJson.creditOutcome.alreadyIssued, true);
    assert.equal(dupCreditJson.creditOutcome.totalCredits, 20);

    // Critical negative: Cancellation after attendance or credits have been issued is BLOCKED
    const stuCancelAfterAtt = await fetch(
      `${ctx.baseUrl}/api/student/registrations/${s1RegId}/cancel`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}`},
        body: JSON.stringify({cancellationReason: 'Trying late cancel'}),
      }
    );
    assert.equal(stuCancelAfterAtt.status, 400);

    const ngoCancelAfterAtt = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event1._id}/cancel`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({cancellationReason: 'Attempting cancel after attendance & credits'}),
      }
    );
    assert.equal(ngoCancelAfterAtt.status, 409);

    // Credit reversal & adjustment flow
    const revAttRes = await fetch(
      `${ctx.baseUrl}/api/ngo/attendance/${attId}/verify`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({
          status: 'absent',
          hoursServed: 0,
          reversalReason: 'Mis-recorded ID during initial sign-out.',
        }),
      }
    );
    assert.equal(revAttRes.status, 200);

    // Re-verify as present with 3 hours -> issues adjustment transaction (+15 credits)
    const reAwardRes = await fetch(
      `${ctx.baseUrl}/api/ngo/attendance/${attId}/verify`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({
          status: 'present',
          hoursServed: 3,
          verificationNotes: 'Confirmed 3 hours afternoon shift.',
        }),
      }
    );
    assert.equal(reAwardRes.status, 200);

    // Check student credit ledger, NGO credit summary, and StudentProfile.totalCredits reconciliation
    const s1CreditsFinal = await (
      await fetch(`${ctx.baseUrl}/api/student/credits`, {
        headers: {Authorization: `Bearer ${s1Token}`},
      })
    ).json() as {
      summary: {totalCredits: number; totalEarned: number; totalReversed: number; totalAdjustment: number};
      transactions: Array<{type: string; credits: number; reversedTransactionId?: string | null}>;
    };
    assert.equal(s1CreditsFinal.summary.totalCredits, 15);
    assert.equal(s1CreditsFinal.summary.totalEarned, 20);
    assert.equal(s1CreditsFinal.summary.totalReversed, 20);
    assert.equal(s1CreditsFinal.summary.totalAdjustment, 15);
    assert.equal(s1CreditsFinal.transactions.length, 3);
    const reversalRow = s1CreditsFinal.transactions.find((tx) => tx.type === 'reversal');
    assert.ok(reversalRow && reversalRow.reversedTransactionId);

    const s1ProfileFinal = ctx.store.studentProfiles.find(
      (p) => String(p.userId) === s1UserId
    )!;
    assert.equal(s1ProfileFinal.totalCredits, 15);

    const ngo1Credits = await (
      await fetch(`${ctx.baseUrl}/api/ngo/events/${event1._id}/credits`, {
        headers: {Authorization: `Bearer ${ngo1Token}`},
      })
    ).json() as {summary: {netCredits: number; totalIssued: number; totalReversed: number}};
    assert.equal(ngo1Credits.summary.netCredits, 15);

    // Complete event1 -> terminal status blocks reverse transition
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/ngo/events/${event1._id}/complete`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ngo1Token}`},
      })).status,
      200
    );
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/ngo/events/${event1._id}/start`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ngo1Token}`},
      })).status,
      400
    );

    // =========================================================================
    // 6. DEADLINE / FULL CAPACITY / CONCURRENT FINAL SEAT / CLEAN EVENT CANCEL
    // =========================================================================
    // Create a clean single-seat event & test concurrent approval race condition
    const evSeatRes = await fetch(`${ctx.baseUrl}/api/ngo/events`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
      body: JSON.stringify({
        title: 'E2E Single Seat Concurrent Test',
        description: 'Testing final seat concurrency.',
        category: 'Education',
        location: 'Remote',
        isRemote: true,
        startDate: new Date(now + 48 * 3600 * 1000).toISOString(),
        endDate: new Date(now + 52 * 3600 * 1000).toISOString(),
        registrationDeadline: new Date(now + 24 * 3600 * 1000).toISOString(),
        maxVolunteers: 1,
        creditAwardMode: 'per_event',
        creditsOffered: 10,
        maxCreditsPerEvent: 10,
        status: 'published',
      }),
    });
    assert.equal(evSeatRes.status, 201);
    const evSeatId = ((await evSeatRes.json()) as {event: {_id: string}}).event._id;

    const r1 = await (
      await fetch(`${ctx.baseUrl}/api/events/${evSeatId}/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}`},
        body: JSON.stringify({}),
      })
    ).json() as {registration: {_id: string}};
    const r2 = await (
      await fetch(`${ctx.baseUrl}/api/events/${evSeatId}/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s2Token}`},
        body: JSON.stringify({}),
      })
    ).json() as {registration: {_id: string}};

    const [c1, c2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/ngo/registrations/${r1.registration._id}/approve`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ngo1Token}`},
      }),
      fetch(`${ctx.baseUrl}/api/ngo/registrations/${r2.registration._id}/approve`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ngo1Token}`},
      }),
    ]);
    assert.deepEqual([c1.status, c2.status].sort(), [200, 409]);

    const seatEventDoc = ctx.store.events.find((e) => String(e._id) === evSeatId)!;
    assert.equal(seatEventDoc.registeredCount, 1);

    // Registration when event capacity is full fails (409)
    const fullCheckRes = await fetch(`${ctx.baseUrl}/api/events/${evSeatId}/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}`},
      body: JSON.stringify({}),
    });
    assert.equal(fullCheckRes.status, 409);

    // Registration after deadline fails (400)
    seatEventDoc.registrationDeadline = new Date(Date.now() - 60_000);
    seatEventDoc.registeredCount = 0; // force past capacity check to verify deadline check specifically
    const expiredRegRes = await fetch(`${ctx.baseUrl}/api/events/${evSeatId}/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${s2Token}`},
      body: JSON.stringify({}),
    });
    assert.equal(expiredRegRes.status, 400);

    // Clean cancellation (no attendance/credits) cascades & sends notifications
    const cleanCancelRes = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${evSeatId}/cancel`,
      {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${ngo1Token}`},
        body: JSON.stringify({cancellationReason: 'Facilitator unavailable this weekend.'}),
      }
    );
    assert.equal(cleanCancelRes.status, 200);

    // =========================================================================
    // 7. IMMUTABLE LEDGER & AUDIT LOG VERIFICATION
    // =========================================================================
    await assert.rejects(
      CreditTransaction.updateOne({}, {$set: {credits: 999}}),
      /immutable/i
    );
    await assert.rejects(CreditTransaction.deleteMany({}), /immutable/i);
    await assert.rejects(CreditTransaction.bulkWrite([]), /immutable/i);

    const auditRes = await fetch(`${ctx.baseUrl}/api/admin/audit-logs?limit=100`, {
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    assert.equal(auditRes.status, 200);
    const auditActions = new Set(
      ((await auditRes.json()) as {logs: Array<{action: string}>}).logs.map((l) => l.action)
    );
    for (const expectedAction of [
      'ADMIN_VIEWED_PRIVATE_DOCUMENT',
      'APPLICATION_APPROVED',
      'NGO_MANUAL_VERIFICATION_RECORDED',
      'EVENT_CREATED',
      'REGISTRATION_APPROVED',
      'ATTENDANCE_VERIFIED',
      'CREDITS_AWARDED',
      'CREDITS_REVERSED',
      'EVENT_CANCELLED',
    ]) {
      assert.ok(auditActions.has(expectedAction), `Missing audit log action: ${expectedAction}`);
    }

    // Confirm zero private secrets or hashes leaked in admin verification queue JSON
    const serializedQueue = JSON.stringify(stuQueue);
    assert.equal(serializedQueue.includes('passwordHash'), false);
    assert.equal(serializedQueue.includes('tempPasswordHash'), false);
    assert.equal(serializedQueue.includes('cloudinaryPublicId'), false);
  } finally {
    await ctx.cleanup();
  }
});
