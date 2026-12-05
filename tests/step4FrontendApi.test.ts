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
import {
  approveNgoRegistrationApi,
  cancelStudentRegistrationApi,
  createNgoEventApi,
  createNgoEventTaskApi,
  deleteNgoTaskApi,
  fetchEventDetailApi,
  fetchEventsApi,
  fetchNgoEventAttendanceApi,
  fetchNgoEventCreditsApi,
  fetchNgoEventDetailApi,
  fetchNgoEventRegistrationsApi,
  fetchNgoEventsApi,
  fetchNgoEventTasksApi,
  fetchStudentAttendanceApi,
  fetchStudentCreditsApi,
  fetchStudentProfileApi,
  fetchStudentRegistrationsApi,
  fetchStudentTasksApi,
  markNgoEventAttendanceApi,
  registerForEventApi,
  rejectNgoRegistrationApi,
  transitionNgoEventApi,
  updateNgoEventApi,
  updateNgoTaskApi,
  updateStudentProfileApi,
  updateStudentTaskStatusApi,
  verifyNgoAttendanceApi,
} from '../frontend/src/services/api.ts';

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

function applyUpdate(doc: MemDoc, update: Record<string, unknown>): void {
  if (update.$set && typeof update.$set === 'object') Object.assign(doc, update.$set);
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, delta] of Object.entries(update.$inc as Record<string, number>)) {
      doc[k] = Number(doc[k] ?? 0) + Number(delta);
    }
  }
  doc.updatedAt = new Date();
}

test('Frontend api.ts Step 4 client integrates end-to-end with Student, Discovery, and NGO backend endpoints and enforces role boundaries', async (t) => {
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

  const studentId = new mongoose.Types.ObjectId();
  const student2Id = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();

  users.push(
    attachMethods(users, {
      _id: studentId,
      email: 'stu1@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-1001',
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachMethods(users, {
      _id: student2Id,
      email: 'stu2@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-1002',
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachMethods(users, {
      _id: ngoId,
      email: 'ngo@seva.org',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-NGO-1001',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );

  studentProfiles.push(
    attachMethods(
      studentProfiles,
      {
        _id: new mongoose.Types.ObjectId(),
        userId: studentId,
        fullName: 'Ananya Verma',
        institution: 'NIT Trichy',
        institutionNormalized: 'nit trichy',
        studentRollNumber: 'NITT101',
        rollNumberNormalized: 'NITT101',
        phone: '9876543210',
        department: 'Mechanical Engineering',
        yearOfStudy: '3rd Year',
        skills: ['First Aid'],
        bio: 'Initial volunteer bio',
        totalCredits: 0,
        documents: [
          {
            docType: 'college_id_card',
            cloudinaryPublicId: 'volunteerly/private-docs/students/secret_doc',
            resourceType: 'raw',
            format: 'pdf',
            bytes: 1024,
            accessMode: 'authenticated',
            originalName: 'id.pdf',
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
        fullName: 'Kabir Rao',
        institution: 'NIT Trichy',
        institutionNormalized: 'nit trichy',
        studentRollNumber: 'NITT102',
        rollNumberNormalized: 'NITT102',
        phone: '9876543211',
        department: 'CSE',
        yearOfStudy: '2nd Year',
        skills: ['Logistics'],
        bio: '',
        totalCredits: 0,
        documents: [
          {
            docType: 'college_id_card',
            cloudinaryPublicId: 'volunteerly/private-docs/students/secret_doc2',
            resourceType: 'raw',
            format: 'pdf',
            bytes: 1024,
            accessMode: 'authenticated',
            originalName: 'id2.pdf',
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
      userId: ngoId,
      organizationName: 'Haritha Relief Trust',
      organizationType: 'Registered Trust',
      city: 'Chennai',
      state: 'Tamil Nadu',
      missionStatement: 'Coastal conservation and community education.',
      documents: [
        {
          docType: 'trust_deed',
          cloudinaryPublicId: 'volunteerly/private-docs/ngos/secret_trust',
          uploadedAt: new Date(),
        },
      ],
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
  env.jwtSecret = 'isolated_frontend_api_test_secret_key';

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
      createdAt: new Date(),
      updatedAt: new Date(),
      ...payload,
    };
    auditLogs.push(obj);
    return obj;
  });
  t.mock.method(Notification, 'create', async (payload: Record<string, unknown>) => {
    const obj: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date(),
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

  const origFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const target =
      typeof input === 'string' && input.startsWith('/')
        ? `${baseUrl}${input}`
        : input;
    return origFetch(target, init);
  }) as typeof fetch;

  const studentToken = signSessionToken({
    userId: String(studentId),
    role: 'student',
    scope: 'full',
  });
  const student2Token = signSessionToken({
    userId: String(student2Id),
    role: 'student',
    scope: 'full',
  });
  const ngoToken = signSessionToken({
    userId: String(ngoId),
    role: 'ngo',
    scope: 'full',
  });

  try {
    // 1. Role boundaries via frontend API helpers
    await assert.rejects(fetchNgoEventsApi(studentToken), /Forbidden/i);
    await assert.rejects(fetchStudentProfileApi(ngoToken), /Forbidden/i);

    // 2. Student Profile GET & PATCH
    const profileRes = await fetchStudentProfileApi(studentToken);
    assert.equal(profileRes.profile.fullName, 'Ananya Verma');
    assert.equal(
      (profileRes.profile.documents[0] as unknown as Record<string, unknown>)
        .cloudinaryPublicId,
      undefined
    );
    const updatedProfileRes = await updateStudentProfileApi(studentToken, {
      skills: ['First Aid', 'Teaching'],
      bio: 'Updated bio from StudentPortal client',
    });
    assert.deepEqual(updatedProfileRes.profile.skills, ['First Aid', 'Teaching']);

    // 3. NGO Create draft -> Edit -> Publish
    const start = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const end = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString();
    const deadline = new Date(Date.now() + 12 * 3600 * 1000).toISOString();

    const created = await createNgoEventApi(ngoToken, {
      title: 'Beach Cleanup Drive',
      description: 'Sorting coastal plastics with local volunteers.',
      category: 'Environment',
      location: 'Marina Beach, Chennai',
      isRemote: false,
      startDate: start,
      endDate: end,
      registrationDeadline: deadline,
      maxVolunteers: 20,
      creditAwardMode: 'per_hour',
      creditsOffered: 5,
      maxCreditsPerEvent: 20,
      requiredSkills: ['Teamwork'],
      status: 'draft',
    });
    assert.equal(created.event.status, 'draft');

    await updateNgoEventApi(ngoToken, created.event._id, {
      location: 'Besant Nagar Beach, Chennai',
    });
    await transitionNgoEventApi(ngoToken, created.event._id, 'publish');

    const ngoEventsRes = await fetchNgoEventsApi(ngoToken, {status: 'published'});
    assert.equal(ngoEventsRes.events.length, 1);
    const ngoDetail = await fetchNgoEventDetailApi(ngoToken, created.event._id);
    assert.equal(ngoDetail.event.location, 'Besant Nagar Beach, Chennai');

    // 4. Student Discovery & Detail & Registration (both student1 and student2)
    const discovered = await fetchEventsApi(studentToken, {
      q: 'Cleanup',
      category: 'Environment',
      isRemote: 'false',
      openOnly: true,
    });
    assert.equal(discovered.events.length, 1);
    const detail = await fetchEventDetailApi(studentToken, created.event._id);
    assert.equal(detail.event.ngo?.organizationName, 'Haritha Relief Trust');

    await registerForEventApi(studentToken, created.event._id, 'Excited to volunteer');
    await registerForEventApi(student2Token, created.event._id, 'Can assist logistics');

    // 5. NGO Applicant Review: Approve student1, Reject student2
    const applicants = await fetchNgoEventRegistrationsApi(ngoToken, created.event._id);
    assert.equal(applicants.registrations.length, 2);
    const regStu1 = applicants.registrations.find(
      (r) => r.studentUserId === String(studentId)
    )!;
    const regStu2 = applicants.registrations.find(
      (r) => r.studentUserId === String(student2Id)
    )!;

    await approveNgoRegistrationApi(ngoToken, regStu1._id);
    await rejectNgoRegistrationApi(ngoToken, regStu2._id, 'Role filled.');

    const stu1Regs = await fetchStudentRegistrationsApi(studentToken, {status: 'approved'});
    assert.equal(stu1Regs.registrations.length, 1);

    // 6. NGO Task Allocation, Edit, Student Completion, Delete
    const t1 = await createNgoEventTaskApi(ngoToken, created.event._id, {
      assignedToStudentId: String(studentId),
      title: 'Distribute gloves and bags',
      priority: 'high',
    });
    const t2 = await createNgoEventTaskApi(ngoToken, created.event._id, {
      assignedToStudentId: String(studentId),
      title: 'Extra backup task',
      priority: 'low',
    });
    await updateNgoTaskApi(ngoToken, t1.task._id, {priority: 'medium'});
    await deleteNgoTaskApi(ngoToken, t2.task._id);
    const ngoTasks = await fetchNgoEventTasksApi(ngoToken, created.event._id);
    assert.equal(ngoTasks.tasks.length, 1);

    const stuTasks = await fetchStudentTasksApi(studentToken);
    assert.equal(stuTasks.tasks.length, 1);
    await updateStudentTaskStatusApi(studentToken, t1.task._id, {
      status: 'completed',
      completionNote: 'Completed before noon.',
    });

    // 7. Attendance Roster, Marking, Verification -> Credits -> Reversal -> Student Ledger
    const rosterBefore = await fetchNgoEventAttendanceApi(ngoToken, created.event._id);
    assert.equal(rosterBefore.roster.length, 1);
    await markNgoEventAttendanceApi(ngoToken, created.event._id, {
      studentUserId: String(studentId),
      status: 'present',
      hoursServed: 5, // 5 * 5 = 25 -> capped at 20
      notes: 'Worked full shift',
    });
    const rosterMarked = await fetchNgoEventAttendanceApi(ngoToken, created.event._id);
    const attId = rosterMarked.roster[0].attendance!._id;

    const verifyRes = await verifyNgoAttendanceApi(ngoToken, attId, {
      status: 'present',
      hoursServed: 5,
      verificationNotes: 'Verified by site lead',
    });
    assert.equal(verifyRes.creditOutcome?.issued, true);
    assert.equal(verifyRes.creditOutcome?.totalCredits, 20);

    const stuAtt = await fetchStudentAttendanceApi(studentToken);
    assert.equal(stuAtt.attendance[0].netCreditsEarned, 20);

    const stuCredits = await fetchStudentCreditsApi(studentToken);
    assert.equal(stuCredits.summary.totalCredits, 20);

    const ngoCredits = await fetchNgoEventCreditsApi(ngoToken, created.event._id);
    assert.equal(ngoCredits.summary.netCredits, 20);

    // Reverse via attendance audit correction & verify Student cancellation workflow on a second event
    await verifyNgoAttendanceApi(ngoToken, attId, {
      status: 'absent',
      hoursServed: 0,
      reversalReason: 'Mis-recorded check-in ID.',
    });
    const stuCreditsAfterRev = await fetchStudentCreditsApi(studentToken);
    assert.equal(stuCreditsAfterRev.summary.totalCredits, 0);

    await transitionNgoEventApi(ngoToken, created.event._id, 'start');
    await transitionNgoEventApi(ngoToken, created.event._id, 'complete');

    // Second event tests student registration cancel & NGO event cancel workflow
    const ev2 = await createNgoEventApi(ngoToken, {
      title: 'Park Tree Audit',
      description: 'Tagging urban trees.',
      category: 'Environment',
      location: 'Chennai',
      isRemote: false,
      startDate: start,
      endDate: end,
      registrationDeadline: deadline,
      maxVolunteers: 10,
      creditAwardMode: 'per_event',
      creditsOffered: 10,
      maxCreditsPerEvent: 10,
      requiredSkills: [],
      status: 'published',
    });
    await registerForEventApi(studentToken, ev2.event._id, 'Count me in');
    const pendingRegs = await fetchStudentRegistrationsApi(studentToken, {
      status: 'pending',
    });
    await cancelStudentRegistrationApi(
      studentToken,
      pendingRegs.registrations[0]._id,
      'Class exam overlap'
    );
    await transitionNgoEventApi(
      ngoToken,
      ev2.event._id,
      'cancel',
      'Rainstorm rescheduling'
    );
  } finally {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    } else {
      delete (mongoose.connection as unknown as {readyState?: number}).readyState;
    }
    env.jwtSecret = origJwt;
  }
});
