import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {globalErrorHandler, notFoundApiHandler} from '../backend/middleware/errorHandler.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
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
    if (Array.isArray(actual)) {
      return actual.some((entry) => condition.test(String(entry)));
    }
    return condition.test(String(actual ?? ''));
  }

  if (
    condition &&
    typeof condition === 'object' &&
    !(condition instanceof Date) &&
    !(condition instanceof mongoose.Types.ObjectId)
  ) {
    const ops = condition as Record<string, unknown>;
    if ('$in' in ops) {
      const list = Array.isArray(ops.$in) ? ops.$in : [];
      if (Array.isArray(actual)) {
        return actual.some((item) => list.some((candidate) => compareScalar(item, candidate)));
      }
      return list.some((candidate) => compareScalar(actual, candidate));
    }
    if ('$gt' in ops || '$gte' in ops || '$lt' in ops || '$lte' in ops) {
      const actualVal =
        actual instanceof Date ? actual.getTime() : Number(actual);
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
      if (!clauses.some((clause) => matchesFilter(doc, clause))) return false;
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
      return Promise.resolve(result).then(onfulfilled, onrejected);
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
    lean() {
      return Promise.resolve(doc ? applySelect(doc, projection) : null);
    },
    then<TResult1 = T | null, TResult2 = never>(
      onfulfilled?: ((value: T | null) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(doc).then(onfulfilled, onrejected);
    },
  };
  return chain;
}

function applyUpdate(
  doc: MemDoc,
  update: Record<string, unknown>
): void {
  if (update.$set && typeof update.$set === 'object') {
    Object.assign(doc, update.$set);
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, delta] of Object.entries(update.$inc as Record<string, number>)) {
      doc[k] = Number(doc[k] ?? 0) + Number(delta);
    }
  }
  doc.updatedAt = new Date();
}

async function setupStep4ApiHarness(t: test.TestContext) {
  const users: MemDoc[] = [];
  const studentProfiles: MemDoc[] = [];
  const ngoProfiles: MemDoc[] = [];
  const events: MemDoc[] = [];
  const registrations: MemDoc[] = [];
  const tasks: MemDoc[] = [];
  const attendances: MemDoc[] = [];
  const creditTransactions: MemDoc[] = [];
  const auditLogs: MemDoc[] = [];
  const notifications: MemDoc[] = [];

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

  // Seed users: 2 students, 2 NGOs, 1 admin
  const student1Id = new mongoose.Types.ObjectId();
  const student2Id = new mongoose.Types.ObjectId();
  const ngo1Id = new mongoose.Types.ObjectId();
  const ngo2Id = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();

  users.push(
    attachMethods(users, {
      _id: student1Id,
      email: 'student1@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-0001',
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachMethods(users, {
      _id: student2Id,
      email: 'student2@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-0002',
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachMethods(users, {
      _id: ngo1Id,
      email: 'ngo1@seva.org',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-NGO-0001',
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachMethods(users, {
      _id: ngo2Id,
      email: 'ngo2@other.org',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-NGO-0002',
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachMethods(users, {
      _id: adminId,
      email: 'admin@volunteerly.test',
      role: 'admin',
      status: 'approved',
      mustChangePassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );

  studentProfiles.push(
    attachMethods(
      studentProfiles,
      {
        _id: new mongoose.Types.ObjectId(),
        userId: student1Id,
        fullName: 'Aarav Mehta',
        institution: 'National Institute of Technology',
        institutionNormalized: 'national institute of technology',
        studentRollNumber: 'NIT202401',
        rollNumberNormalized: 'nit202401',
        phone: '9876543210',
        department: 'Computer Science',
        yearOfStudy: '3rd Year',
        skills: ['Teaching', 'First Aid'],
        bio: 'Passionate about community STEM literacy.',
        totalCredits: 0,
        documents: [
          {
            docType: 'college_id_card',
            cloudinaryPublicId: 'volunteerly/private-docs/students/secret_id_1',
            resourceType: 'raw',
            format: 'pdf',
            bytes: 1024,
            accessMode: 'authenticated',
            originalName: 'id_card.pdf',
            mimeType: 'application/pdf',
            uploadedAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      StudentProfile
    ),
    attachMethods(
      studentProfiles,
      {
        _id: new mongoose.Types.ObjectId(),
        userId: student2Id,
        fullName: 'Meera Nair',
        institution: 'Delhi Technological University',
        institutionNormalized: 'delhi technological university',
        studentRollNumber: 'DTU202409',
        rollNumberNormalized: 'dtu202409',
        phone: '9876500002',
        department: 'Civil Engineering',
        yearOfStudy: '2nd Year',
        skills: ['Logistics'],
        bio: '',
        totalCredits: 0,
        documents: [
          {
            docType: 'college_id_card',
            cloudinaryPublicId: 'volunteerly/private-docs/students/secret_id_2',
            resourceType: 'raw',
            format: 'pdf',
            bytes: 1024,
            accessMode: 'authenticated',
            originalName: 'id_card_2.pdf',
            mimeType: 'application/pdf',
            uploadedAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      StudentProfile
    )
  );

  ngoProfiles.push(
    attachMethods(ngoProfiles, {
      _id: new mongoose.Types.ObjectId(),
      userId: ngo1Id,
      organizationName: 'Seva Community Trust',
      organizationType: 'Registered Trust',
      city: 'Bengaluru',
      state: 'Karnataka',
      website: 'https://seva.example.org',
      missionStatement: 'Education and community resilience.',
      documents: [
        {
          docType: 'trust_deed',
          cloudinaryPublicId: 'volunteerly/private-docs/ngos/secret_trust_deed',
          uploadedAt: new Date(),
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachMethods(ngoProfiles, {
      _id: new mongoose.Types.ObjectId(),
      userId: ngo2Id,
      organizationName: 'Other Relief Foundation',
      organizationType: 'Section 8 Company',
      city: 'Pune',
      state: 'Maharashtra',
      website: 'https://other.example.org',
      missionStatement: 'Disaster relief.',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );

  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  const origJwt = env.jwtSecret;
  env.jwtSecret = 'isolated_step4_api_test_jwt_secret_key';

  // Wire model mocks (in-memory only, zero live DB calls)
  t.mock.method(User, 'findById', (id: unknown) =>
    makeSingleChain(users.find((u) => String(u._id) === String(id)) || null)
  );
  t.mock.method(User, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(users.filter((u) => matchesFilter(u, filter)))
  );

  t.mock.method(StudentProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(studentProfiles.find((p) => matchesFilter(p, filter)) || null)
  );
  t.mock.method(StudentProfile, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(studentProfiles.filter((p) => matchesFilter(p, filter)))
  );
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

  t.mock.method(NgoProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(ngoProfiles.find((p) => matchesFilter(p, filter)) || null)
  );
  t.mock.method(NgoProfile, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(ngoProfiles.filter((p) => matchesFilter(p, filter)))
  );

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
      const dupErr = new Error('E11000 duplicate registration') as Error & {code: number};
      dupErr.code = 11000;
      throw dupErr;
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

  const app = express();
  app.use(express.json({limit: '1mb'}));
  app.use(cookieParser());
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

  const tokens = {
    student1: signSessionToken({userId: String(student1Id), role: 'student', scope: 'full'}),
    student2: signSessionToken({userId: String(student2Id), role: 'student', scope: 'full'}),
    ngo1: signSessionToken({userId: String(ngo1Id), role: 'ngo', scope: 'full'}),
    ngo2: signSessionToken({userId: String(ngo2Id), role: 'ngo', scope: 'full'}),
    admin: signSessionToken({userId: String(adminId), role: 'admin', scope: 'full'}),
  };

  const cleanup = async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    } else {
      delete (mongoose.connection as unknown as {readyState?: number}).readyState;
    }
    env.jwtSecret = origJwt;
  };

  return {
    baseUrl,
    tokens,
    ids: {student1Id, student2Id, ngo1Id, ngo2Id, adminId},
    store: {
      users,
      studentProfiles,
      ngoProfiles,
      events,
      registrations,
      tasks,
      attendances,
      creditTransactions,
      auditLogs,
      notifications,
    },
    attachMethods,
    cleanup,
  };
}

test('Student profile GET/PATCH enforces RBAC, protects immutable verified fields, and strips private documents', async (t) => {
  const ctx = await setupStep4ApiHarness(t);
  try {
    // 1. Unauthenticated & wrong-role access blocked
    const unauth = await fetch(`${ctx.baseUrl}/api/student/profile`);
    assert.equal(unauth.status, 401);

    const ngoForbidden = await fetch(`${ctx.baseUrl}/api/student/profile`, {
      headers: {Authorization: `Bearer ${ctx.tokens.ngo1}`},
    });
    assert.equal(ngoForbidden.status, 403);

    // 2. GET returns profile without cloudinaryPublicId
    const getRes = await fetch(`${ctx.baseUrl}/api/student/profile`, {
      headers: {Authorization: `Bearer ${ctx.tokens.student1}`},
    });
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as {
      profile: {
        fullName: string;
        documents: Array<Record<string, unknown>>;
      };
      stats: {totalCredits: number};
    };
    assert.equal(getJson.profile.fullName, 'Aarav Mehta');
    assert.equal(getJson.profile.documents[0].cloudinaryPublicId, undefined);
    assert.equal(getJson.stats.totalCredits, 0);

    // 3. Immutable verified fields cannot be tampered with
    for (const forbiddenPayload of [
      {fullName: 'Tampered Name'},
      {totalCredits: 999},
      {institution: 'Fake College'},
      {studentRollNumber: 'FAKE99'},
    ]) {
      const badPatch = await fetch(`${ctx.baseUrl}/api/student/profile`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.student1}`,
        },
        body: JSON.stringify(forbiddenPayload),
      });
      assert.equal(badPatch.status, 400);
    }

    // 4. Valid editable fields update cleanly & deduplicate skills
    const patchRes = await fetch(`${ctx.baseUrl}/api/student/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.student1}`,
      },
      body: JSON.stringify({
        phone: '9988776655',
        department: 'Data Science',
        yearOfStudy: '4th Year',
        skills: ['Teaching', 'teaching', 'Community Outreach'],
        bio: 'Updated volunteer bio.',
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = (await patchRes.json()) as {
      profile: {skills: string[]; department: string; documents: Array<Record<string, unknown>>};
    };
    assert.deepEqual(patchJson.profile.skills, ['Teaching', 'Community Outreach']);
    assert.equal(patchJson.profile.department, 'Data Science');
    assert.equal(patchJson.profile.documents[0].cloudinaryPublicId, undefined);
  } finally {
    await ctx.cleanup();
  }
});

test('NGO event lifecycle, search discovery, ownership isolation, cancellation cascade, and credit-rule lock work end-to-end', async (t) => {
  const ctx = await setupStep4ApiHarness(t);
  try {
    const start = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
    const end = new Date(Date.now() + 3 * 24 * 3600 * 1000 + 4 * 3600 * 1000).toISOString();
    const deadline = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString();

    // 1. Student cannot create NGO events
    const studentCreate = await fetch(`${ctx.baseUrl}/api/ngo/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.student1}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(studentCreate.status, 403);

    // 2. Create draft event -> hidden from student discovery
    const draftRes = await fetch(`${ctx.baseUrl}/api/ngo/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.ngo1}`,
      },
      body: JSON.stringify({
        title: 'Coastal Mangrove Restoration',
        description: 'Planting native mangroves along coastal wetlands.',
        category: 'Environment',
        location: 'Mangalore',
        isRemote: false,
        startDate: start,
        endDate: end,
        registrationDeadline: deadline,
        maxVolunteers: 15,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 20,
        requiredSkills: ['Plantation', 'First Aid'],
        status: 'draft',
      }),
    });
    assert.equal(draftRes.status, 201);
    const {event: draftEvent} = (await draftRes.json()) as {event: {_id: string; status: string}};
    assert.equal(draftEvent.status, 'draft');

    const hiddenDraftDetail = await fetch(
      `${ctx.baseUrl}/api/events/${draftEvent._id}`,
      {headers: {Authorization: `Bearer ${ctx.tokens.student1}`}}
    );
    assert.equal(hiddenDraftDetail.status, 404);

    // 3. Cross-NGO ownership denial
    const otherNgoPublish = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${draftEvent._id}/publish`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.tokens.ngo2}`},
      }
    );
    assert.equal(otherNgoPublish.status, 403);

    // 4. Publish event -> visible in authenticated search & filters (with limit capped <= 50 and no NGO private docs)
    const pubRes = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${draftEvent._id}/publish`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.tokens.ngo1}`},
      }
    );
    assert.equal(pubRes.status, 200);

    const searchRes = await fetch(
      `${ctx.baseUrl}/api/events?q=Mangrove&category=Environment&skill=First&isRemote=false&openOnly=true&limit=999`,
      {headers: {Authorization: `Bearer ${ctx.tokens.student1}`}}
    );
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as {
      events: Array<{_id: string; ngo: Record<string, unknown>}>;
      pagination: {limit: number; total: number};
    };
    assert.equal(searchJson.pagination.limit, 50);
    assert.equal(searchJson.events.length, 1);
    assert.equal(searchJson.events[0].ngo.documents, undefined);

    // 5. Student1 registers -> stays pending (registeredCount stays 0), then NGO cancels event -> cascades to registration & sends notification
    const regRes = await fetch(
      `${ctx.baseUrl}/api/events/${draftEvent._id}/register`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.student1}`,
        },
        body: JSON.stringify({motivationNote: 'Ready to help!'}),
      }
    );
    assert.equal(regRes.status, 201);
    assert.equal(ctx.store.events[0].registeredCount, 0);

    const cancelNoReason = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${draftEvent._id}/cancel`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({cancellationReason: ' '}),
      }
    );
    assert.equal(cancelNoReason.status, 400);

    const cancelOk = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${draftEvent._id}/cancel`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({cancellationReason: 'Cyclone warning issued locally.'}),
      }
    );
    assert.equal(cancelOk.status, 200);
    assert.equal(ctx.store.registrations[0].status, 'cancelled');
    assert.ok(
      ctx.store.notifications.some(
        (n) =>
          String(n.recipientUserId) === String(ctx.ids.student1Id) &&
          String(n.title).includes('Event Cancelled')
      )
    );
  } finally {
    await ctx.cleanup();
  }
});

test('Concurrent registration approvals enforce maxVolunteers atomically without overbooking, and legacy registered status remains compatible', async (t) => {
  const ctx = await setupStep4ApiHarness(t);
  try {
    const start = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString();
    const end = new Date(Date.now() + 2 * 24 * 3600 * 1000 + 3 * 3600 * 1000).toISOString();
    const deadline = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    const createRes = await fetch(`${ctx.baseUrl}/api/ngo/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.ngo1}`,
      },
      body: JSON.stringify({
        title: 'Single-Seat Clinic Support',
        description: 'Limited capacity emergency health desk.',
        category: 'Health',
        location: 'Bengaluru',
        startDate: start,
        endDate: end,
        registrationDeadline: deadline,
        maxVolunteers: 1,
        creditAwardMode: 'per_event',
        creditsOffered: 15,
        maxCreditsPerEvent: 15,
        status: 'published',
      }),
    });
    assert.equal(createRes.status, 201);
    const {event} = (await createRes.json()) as {event: {_id: string}};

    // Both student1 and student2 register -> both start pending
    const r1 = await fetch(`${ctx.baseUrl}/api/events/${event._id}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.student1}`,
      },
      body: JSON.stringify({motivationNote: 'First volunteer'}),
    });
    const r2 = await fetch(`${ctx.baseUrl}/api/events/${event._id}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.student2}`,
      },
      body: JSON.stringify({motivationNote: 'Second volunteer'}),
    });
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    const reg1 = ((await r1.json()) as {registration: {_id: string}}).registration;
    const reg2 = ((await r2.json()) as {registration: {_id: string}}).registration;

    // Concurrent NGO approval race for maxVolunteers: 1
    const [approveRes1, approveRes2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/ngo/registrations/${reg1._id}/approve`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.tokens.ngo1}`},
      }),
      fetch(`${ctx.baseUrl}/api/ngo/registrations/${reg2._id}/approve`, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.tokens.ngo1}`},
      }),
    ]);

    const statuses = [approveRes1.status, approveRes2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(ctx.store.events[0].registeredCount, 1);

    // Approved volunteer list omits private student documents; pending registration cannot receive tasks
    const regListRes = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event._id}/registrations`,
      {headers: {Authorization: `Bearer ${ctx.tokens.ngo1}`}}
    );
    assert.equal(regListRes.status, 200);
    const regListJson = (await regListRes.json()) as {
      registrations: Array<{
        _id: string;
        status: string;
        volunteer: Record<string, unknown>;
      }>;
    };
    const approvedEntry = regListJson.registrations.find((r) => r.status === 'approved');
    const pendingEntry = regListJson.registrations.find((r) => r.status === 'pending');
    assert.ok(approvedEntry);
    assert.ok(pendingEntry);
    assert.equal(approvedEntry.volunteer.documents, undefined);

    // Rejecting pending volunteer requires reason
    const rejectNoReason = await fetch(
      `${ctx.baseUrl}/api/ngo/registrations/${pendingEntry._id}/reject`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({rejectionReason: ''}),
      }
    );
    assert.equal(rejectNoReason.status, 400);

    const rejectOk = await fetch(
      `${ctx.baseUrl}/api/ngo/registrations/${pendingEntry._id}/reject`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({rejectionReason: 'Event capacity reached.'}),
      }
    );
    assert.equal(rejectOk.status, 200);

    // Legacy 'registered' status compatibility (read-only DB compatibility without modifying live records)
    const legacyEventId = new mongoose.Types.ObjectId();
    ctx.store.events.push(
      ctx.attachMethods(
        ctx.store.events,
        {
          _id: legacyEventId,
          ngoUserId: ctx.ids.ngo1Id,
          title: 'Legacy Roster Event',
          description: 'Compatibility test event.',
          category: 'Education',
          location: 'Chennai',
          isRemote: false,
          startDate: new Date(Date.now() + 2 * 24 * 3600 * 1000),
          endDate: new Date(Date.now() + 2 * 24 * 3600 * 1000 + 3600000),
          registrationDeadline: new Date(Date.now() + 24 * 3600 * 1000),
          maxVolunteers: 10,
          registeredCount: 1,
          creditAwardMode: 'per_event',
          creditsOffered: 10,
          maxCreditsPerEvent: 10,
          requiredSkills: [],
          status: 'published',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        Event
      )
    );
    const legacyRegId = new mongoose.Types.ObjectId();
    ctx.store.registrations.push(
      ctx.attachMethods(ctx.store.registrations, {
        _id: legacyRegId,
        eventId: legacyEventId,
        studentUserId: ctx.ids.student2Id,
        status: 'registered',
        motivationNote: 'Legacy record',
        registeredAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
    );

    // Legacy 'registered' registration appears normalized as 'approved' in student & NGO listings and can be cancelled (decrementing seat)
    const stu2Regs = await fetch(
      `${ctx.baseUrl}/api/student/registrations?status=approved`,
      {headers: {Authorization: `Bearer ${ctx.tokens.student2}`}}
    );
    assert.equal(stu2Regs.status, 200);
    const stu2RegsJson = (await stu2Regs.json()) as {
      registrations: Array<{_id: string; status: string; legacyStatus?: string}>;
    };
    const foundLegacy = stu2RegsJson.registrations.find(
      (r) => String(r._id) === String(legacyRegId)
    );
    assert.ok(foundLegacy);
    assert.equal(foundLegacy.status, 'approved');
    assert.equal(foundLegacy.legacyStatus, 'registered');

    const cancelLegacy = await fetch(
      `${ctx.baseUrl}/api/student/registrations/${legacyRegId}/cancel`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.student2}`,
        },
        body: JSON.stringify({cancellationReason: 'Schedule conflict'}),
      }
    );
    assert.equal(cancelLegacy.status, 200);
    assert.equal(
      ctx.store.events.find((e) => String(e._id) === String(legacyEventId))?.registeredCount,
      0
    );
  } finally {
    await ctx.cleanup();
  }
});

test('Task allocation, attendance verification, concurrent credit awards, and concurrent reversals maintain exact ledger and balance consistency', async (t) => {
  const ctx = await setupStep4ApiHarness(t);
  try {
    const start = new Date(Date.now() - 5 * 3600 * 1000).toISOString();
    const end = new Date(Date.now() + 5 * 3600 * 1000).toISOString();
    const deadline = new Date(Date.now() - 6 * 3600 * 1000).toISOString();

    // Seed published/ongoing event directly via NGO create + manual approved reg
    const evRes = await fetch(`${ctx.baseUrl}/api/ngo/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.ngo1}`,
      },
      body: JSON.stringify({
        title: 'Weekend Coding Bootcamp',
        description: 'Mentoring first-generation students in web literacy.',
        category: 'Education',
        location: 'Bengaluru',
        startDate: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        endDate: new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString(),
        registrationDeadline: new Date(Date.now() + 12 * 3600 * 1000).toISOString(),
        maxVolunteers: 10,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 20,
        status: 'published',
      }),
    });
    assert.equal(evRes.status, 201);
    const {event} = (await evRes.json()) as {event: {_id: string}};
    void start;
    void end;
    void deadline;

    // Student1 registers; student2 is NOT approved yet
    const reg1Res = await fetch(`${ctx.baseUrl}/api/events/${event._id}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.student1}`,
      },
      body: JSON.stringify({motivationNote: 'Happy to mentor'}),
    });
    assert.equal(reg1Res.status, 201);
    const {registration: reg1} = (await reg1Res.json()) as {registration: {_id: string}};

    // NGO approves student1
    const approve1 = await fetch(
      `${ctx.baseUrl}/api/ngo/registrations/${reg1._id}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.tokens.ngo1}`},
      }
    );
    assert.equal(approve1.status, 200);

    // 1. Task creation blocks unapproved student2 (400) & succeeds for approved student1 (201)
    const unapprovedTask = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event._id}/tasks`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({
          assignedToStudentId: String(ctx.ids.student2Id),
          title: 'Prep laptops',
        }),
      }
    );
    assert.equal(unapprovedTask.status, 400);

    const taskRes = await fetch(`${ctx.baseUrl}/api/ngo/events/${event._id}/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.ngo1}`,
      },
      body: JSON.stringify({
        assignedToStudentId: String(ctx.ids.student1Id),
        title: 'Lead HTML/CSS Workshop Desk',
        priority: 'high',
      }),
    });
    assert.equal(taskRes.status, 201);
    const {task} = (await taskRes.json()) as {task: {_id: string}};

    // Student2 cannot update student1's task (403); student1 completes it (200)
    const wrongStuTask = await fetch(
      `${ctx.baseUrl}/api/student/tasks/${task._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.student2}`,
        },
        body: JSON.stringify({status: 'completed'}),
      }
    );
    assert.equal(wrongStuTask.status, 403);

    const stuCompleteTask = await fetch(
      `${ctx.baseUrl}/api/student/tasks/${task._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.student1}`,
        },
        body: JSON.stringify({
          status: 'completed',
          completionNote: 'Finished setup and mentored 12 students.',
        }),
      }
    );
    assert.equal(stuCompleteTask.status, 200);

    // 2. Mark attendance does NOT award credits until verified
    const markRes = await fetch(
      `${ctx.baseUrl}/api/ngo/events/${event._id}/attendance`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({
          studentUserId: String(ctx.ids.student1Id),
          status: 'present',
          hoursServed: 6, // 6 * 5 = 30 -> capped at 20
          notes: 'Full day participation',
        }),
      }
    );
    assert.equal(markRes.status, 200);
    const {attendance} = (await markRes.json()) as {attendance: {_id: string}};
    assert.equal(ctx.store.creditTransactions.length, 0);
    assert.equal(ctx.store.studentProfiles[0].totalCredits, 0);

    // Student cannot cancel registration once marked present
    const cancelAfterPresent = await fetch(
      `${ctx.baseUrl}/api/student/registrations/${reg1._id}/cancel`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.student1}`,
        },
        body: JSON.stringify({cancellationReason: 'Too late'}),
      }
    );
    assert.equal(cancelAfterPresent.status, 400);

    // 3. Concurrent attendance verification & credit award race -> strictly 1 'earned' tx (+20)
    const [verify1, verify2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/ngo/attendance/${attendance._id}/verify`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({verificationNotes: 'Verified with check-in sheet.'}),
      }),
      fetch(`${ctx.baseUrl}/api/ngo/attendance/${attendance._id}/verify`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({verificationNotes: 'Duplicate double-click.'}),
      }),
    ]);
    assert.equal(verify1.status, 200);
    assert.equal(verify2.status, 200);
    assert.equal(ctx.store.creditTransactions.length, 1);
    assert.equal(ctx.store.creditTransactions[0].credits, 20);
    assert.equal(ctx.store.studentProfiles[0].totalCredits, 20);

    // 4. Credit rules on event are now locked against modification (409)
    const lockEditRes = await fetch(`${ctx.baseUrl}/api/ngo/events/${event._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.tokens.ngo1}`,
      },
      body: JSON.stringify({creditsOffered: 50}),
    });
    assert.equal(lockEditRes.status, 409);

    // 5. Reversing credited attendance to 'absent' requires reversalReason
    const missingReasonRev = await fetch(
      `${ctx.baseUrl}/api/ngo/attendance/${attendance._id}/verify`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({status: 'absent', hoursServed: 0}),
      }
    );
    assert.equal(missingReasonRev.status, 400);

    // 6. Concurrent reversals only create 1 reversal tx (-20) and reconcile balance to 0
    const [rev1, rev2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/ngo/attendance/${attendance._id}/verify`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({
          status: 'absent',
          hoursServed: 0,
          reversalReason: 'Audit confirmed volunteer could not attend.',
        }),
      }),
      fetch(`${ctx.baseUrl}/api/ngo/attendance/${attendance._id}/verify`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.tokens.ngo1}`,
        },
        body: JSON.stringify({
          status: 'absent',
          hoursServed: 0,
          reversalReason: 'Duplicate reversal click.',
        }),
      }),
    ]);
    assert.equal(rev1.status, 200);
    assert.equal(rev2.status, 200);
    assert.equal(ctx.store.creditTransactions.length, 2);
    assert.equal(ctx.store.creditTransactions[1].type, 'reversal');
    assert.equal(ctx.store.creditTransactions[1].credits, -20);
    assert.equal(ctx.store.studentProfiles[0].totalCredits, 0);

    // 7. Student credits & NGO event credits summary match exact immutable ledger
    const [stuCreditsRes, ngoCreditsRes, stuAttRes] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/student/credits`, {
        headers: {Authorization: `Bearer ${ctx.tokens.student1}`},
      }),
      fetch(`${ctx.baseUrl}/api/ngo/events/${event._id}/credits`, {
        headers: {Authorization: `Bearer ${ctx.tokens.ngo1}`},
      }),
      fetch(`${ctx.baseUrl}/api/student/attendance`, {
        headers: {Authorization: `Bearer ${ctx.tokens.student1}`},
      }),
    ]);
    assert.equal(stuCreditsRes.status, 200);
    assert.equal(ngoCreditsRes.status, 200);
    assert.equal(stuAttRes.status, 200);

    const stuCreditsJson = (await stuCreditsRes.json()) as {
      summary: {totalEarned: number; totalReversed: number; totalCredits: number};
      transactions: unknown[];
    };
    assert.equal(stuCreditsJson.summary.totalEarned, 20);
    assert.equal(stuCreditsJson.summary.totalReversed, 20);
    assert.equal(stuCreditsJson.summary.totalCredits, 0);
    assert.equal(stuCreditsJson.transactions.length, 2);

    const ngoCreditsJson = (await ngoCreditsRes.json()) as {
      summary: {totalIssued: number; totalReversed: number; netCredits: number};
    };
    assert.equal(ngoCreditsJson.summary.totalIssued, 20);
    assert.equal(ngoCreditsJson.summary.totalReversed, 20);
    assert.equal(ngoCreditsJson.summary.netCredits, 0);
  } finally {
    await ctx.cleanup();
  }
});
