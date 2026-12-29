import assert from 'node:assert/strict';
import http from 'node:http';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import {v2 as cloudinary} from 'cloudinary';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {resendTransport} from '../backend/config/mailer.ts';
import {resetHealthCacheForTests} from '../backend/controllers/healthController.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {
  globalErrorHandler,
  notFoundApiHandler,
} from '../backend/middleware/errorHandler.ts';
import {
  createCertificateVerifyLimiter,
  createHealthCheckLimiter,
} from '../backend/middleware/rateLimit.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {Counter} from '../backend/models/Counter.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import {VerificationLog} from '../backend/models/VerificationLog.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import authRoutes from '../backend/routes/authRoutes.ts';
import {createCertificateRouter} from '../backend/routes/certificateRoutes.ts';
import healthRoutes from '../backend/routes/healthRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import notificationRoutes from '../backend/routes/notificationRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';
import {reverseCreditsForAttendance} from '../backend/services/creditService.ts';
import {hashOpaqueToken} from '../backend/utils/credentials.ts';
import {
  detectVerificationDocumentSignature,
  validateVerificationDocumentFiles,
} from '../backend/utils/fileSignatures.ts';

interface MemDoc extends Record<string, unknown> {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt?: Date;
  save?: () => Promise<MemDoc>;
  validate?: () => Promise<void>;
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

function compareScalar(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Date) {
    return new Date(String(actual)).getTime() === expected.getTime();
  }
  return String(actual ?? '') === String(expected ?? '');
}

function matchesFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown> = {}
): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !(expected instanceof mongoose.Types.ObjectId)
    ) {
      const ops = expected as Record<string, unknown>;
      if ('$in' in ops && Array.isArray(ops.$in)) {
        if (!ops.$in.some((item) => compareScalar(actual, item))) return false;
      }
      if ('$gte' in ops) {
        const av =
          actual instanceof Date
            ? actual.getTime()
            : new Date(String(actual)).getTime();
        const ev =
          ops.$gte instanceof Date
            ? ops.$gte.getTime()
            : new Date(String(ops.$gte)).getTime();
        if (!(av >= ev)) return false;
      }
      if ('$lte' in ops) {
        const av =
          actual instanceof Date
            ? actual.getTime()
            : new Date(String(actual)).getTime();
        const ev =
          ops.$lte instanceof Date
            ? ops.$lte.getTime()
            : new Date(String(ops.$lte)).getTime();
        if (!(av <= ev)) return false;
      }
      return true;
    }
    return compareScalar(actual, expected);
  });
}

function makeQueryChain<T extends MemDoc>(rows: T[]) {
  let result = [...rows];
  const chain = {
    session(_s: unknown) {
      return chain;
    },
    select(_spec: unknown) {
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
    skip(count: number) {
      result = result.slice(Math.max(0, count));
      return chain;
    },
    limit(count: number) {
      if (count > 0) result = result.slice(0, count);
      return chain;
    },
    lean() {
      return Promise.resolve(result.map((r) => deepClone(r)));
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
  const chain = {
    session(_s: unknown) {
      return chain;
    },
    select(_spec: unknown) {
      return chain;
    },
    lean() {
      return Promise.resolve(doc ? deepClone(doc) : null);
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

async function startServer(app: express.Express) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to start test HTTP server');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

function setupPhase6Harness(t: test.TestContext) {
  const adminId = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();
  const student1Id = new mongoose.Types.ObjectId();
  const student2Id = new mongoose.Types.ObjectId();
  const student3Id = new mongoose.Types.ObjectId();
  const resubmitStudentId = new mongoose.Types.ObjectId();
  const event1Id = new mongoose.Types.ObjectId();

  const attachSave = (collection: MemDoc[], doc: MemDoc): MemDoc => {
    doc.validate = async () => undefined;
    doc.save = async () => {
      doc.updatedAt = new Date();
      const idx = collection.findIndex((item) => String(item._id) === String(doc._id));
      if (idx >= 0) collection[idx] = doc;
      else collection.push(doc);
      return doc;
    };
    return doc;
  };

  const passwordHash = bcrypt.hashSync('StrongPass#2026', 6);
  const validResubmitToken = 'phase6-resubmit-token-987654';

  const users: MemDoc[] = [
    attachSave([], {
      _id: adminId,
      email: 'admin@volunteerly.test',
      role: 'admin',
      status: 'approved',
      passwordHash,
      mustChangePassword: false,
      tokenVersion: 0,
      createdAt: new Date(Date.now() - 60_000),
    }),
    attachSave([], {
      _id: ngoId,
      email: 'ngo@canopy.org',
      role: 'ngo',
      status: 'approved',
      passwordHash,
      mustChangePassword: false,
      tokenVersion: 0,
      uniquePlatformId: 'VOL-NGO-2026-0100',
      createdAt: new Date(Date.now() - 50_000),
    }),
    attachSave([], {
      _id: student1Id,
      email: 'student1@college.edu',
      role: 'student',
      status: 'approved',
      passwordHash,
      mustChangePassword: false,
      tokenVersion: 0,
      uniquePlatformId: 'VOL-STU-2026-0101',
      createdAt: new Date(Date.now() - 40_000),
    }),
    attachSave([], {
      _id: student2Id,
      email: 'student2@college.edu',
      role: 'student',
      status: 'approved',
      passwordHash,
      mustChangePassword: false,
      tokenVersion: 0,
      uniquePlatformId: 'VOL-STU-2026-0102',
      createdAt: new Date(Date.now() - 30_000),
    }),
    attachSave([], {
      _id: student3Id,
      email: 'student3@college.edu',
      role: 'student',
      status: 'approved',
      passwordHash,
      mustChangePassword: false,
      tokenVersion: 0,
      uniquePlatformId: 'VOL-STU-2026-0103',
      createdAt: new Date(Date.now() - 20_000),
    }),
    attachSave([], {
      _id: resubmitStudentId,
      email: 'resubmit.phase6@college.edu',
      role: 'student',
      status: 'more_docs_needed',
      mustChangePassword: false,
      tokenVersion: 0,
      resubmitTokenHash: hashOpaqueToken(validResubmitToken),
      resubmitTokenExpiresAt: new Date(Date.now() + 300_000),
      createdAt: new Date(Date.now() - 10_000),
    }),
  ];
  for (const u of users) {
    u.save = async () => {
      u.updatedAt = new Date();
      return u;
    };
  }

  const studentProfiles: MemDoc[] = [
    attachSave([], {
      _id: new mongoose.Types.ObjectId(),
      userId: student1Id,
      fullName: 'Aarav Kulkarni',
      institution: 'NIT',
      studentRollNumber: 'CS101',
      totalCredits: 25,
      documents: [],
      createdAt: new Date(),
    }),
    attachSave([], {
      _id: new mongoose.Types.ObjectId(),
      userId: student2Id,
      fullName: 'Meera Nair',
      institution: 'NIT',
      studentRollNumber: 'CS102',
      totalCredits: 20,
      documents: [],
      createdAt: new Date(),
    }),
    attachSave([], {
      _id: new mongoose.Types.ObjectId(),
      userId: student3Id,
      fullName: 'Kabir Verma',
      institution: 'NIT',
      studentRollNumber: 'CS103',
      totalCredits: 15,
      documents: [],
      createdAt: new Date(),
    }),
    attachSave([], {
      _id: new mongoose.Types.ObjectId(),
      userId: resubmitStudentId,
      fullName: 'Riya Patel',
      institution: 'NIT',
      studentRollNumber: 'CS104',
      totalCredits: 0,
      documents: [],
      createdAt: new Date(),
    }),
  ];
  for (const p of studentProfiles) {
    p.save = async () => p;
  }

  const ngoProfiles: MemDoc[] = [
    attachSave([], {
      _id: new mongoose.Types.ObjectId(),
      userId: ngoId,
      organizationName: 'Green Canopy Foundation',
      organizationType: 'Registered Trust',
      registrationNumber: 'TRUST-2021-8899',
      city: 'Pune',
      state: 'Maharashtra',
      authorizedSignatoryName: 'Dr. Ananya Deshmukh',
      authorizedSignatoryDesignation: 'Managing Trustee',
      certificateIssuanceAuthorized: true,
      documents: [],
      createdAt: new Date(),
    }),
  ];

  const events: MemDoc[] = [
    attachSave([], {
      _id: event1Id,
      ngoUserId: ngoId,
      title: 'Coastal Mangrove Restoration',
      status: 'completed',
      startDate: new Date('2026-11-10T07:00:00.000Z'),
      endDate: new Date('2026-11-10T13:00:00.000Z'),
      creditAwardMode: 'per_hour',
      creditsOffered: 5,
      maxCreditsPerEvent: 30,
      createdAt: new Date(),
    }),
  ];

  const registrations: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student1Id,
      status: 'approved',
      registeredAt: new Date('2026-11-01T09:00:00Z'),
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student2Id,
      status: 'approved',
      registeredAt: new Date('2026-11-02T09:00:00Z'),
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student3Id,
      status: 'approved',
      registeredAt: new Date('2026-11-03T09:00:00Z'),
      createdAt: new Date(),
    },
  ];

  const att1Id = new mongoose.Types.ObjectId();
  const att2Id = new mongoose.Types.ObjectId();
  const att3Id = new mongoose.Types.ObjectId();

  const attendances: MemDoc[] = [
    attachSave([], {
      _id: att1Id,
      eventId: event1Id,
      studentUserId: student1Id,
      markedByNgoId: ngoId,
      status: 'present',
      hoursServed: 5,
      verificationStatus: 'verified',
      verifiedByNgoId: ngoId,
      verifiedAt: new Date(),
      verificationNotes: 'Completed morning shift',
      createdAt: new Date(),
    }),
    attachSave([], {
      _id: att2Id,
      eventId: event1Id,
      studentUserId: student2Id,
      markedByNgoId: ngoId,
      status: 'present',
      hoursServed: 4,
      verificationStatus: 'verified',
      verifiedByNgoId: ngoId,
      verifiedAt: new Date(),
      verificationNotes: 'Completed field audit',
      createdAt: new Date(),
    }),
    attachSave([], {
      _id: att3Id,
      eventId: event1Id,
      studentUserId: student3Id,
      markedByNgoId: ngoId,
      status: 'present',
      hoursServed: 3,
      verificationStatus: 'verified',
      verifiedByNgoId: ngoId,
      verifiedAt: new Date(),
      verificationNotes: 'Completed nursery prep',
      createdAt: new Date(),
    }),
  ];
  for (const a of attendances) {
    a.save = async () => {
      a.updatedAt = new Date();
      return a;
    };
  }

  const creditTransactions: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student1Id,
      attendanceId: att1Id,
      awardedByNgoId: ngoId,
      credits: 25,
      type: 'earned',
      reversedTransactionId: null,
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student2Id,
      attendanceId: att2Id,
      awardedByNgoId: ngoId,
      credits: 20,
      type: 'earned',
      reversedTransactionId: null,
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student3Id,
      attendanceId: att3Id,
      awardedByNgoId: ngoId,
      credits: 15,
      type: 'earned',
      reversedTransactionId: null,
      createdAt: new Date(),
    },
  ];

  const counters: MemDoc[] = [];
  const certificates: MemDoc[] = [];
  const auditLogs: MemDoc[] = [];
  const notifications: MemDoc[] = [];
  const verificationLogs: MemDoc[] = [];

  const queryCounts = {
    attendanceFind: 0,
    attendanceFindOne: 0,
    userFind: 0,
    userFindById: 0,
    studentProfileFind: 0,
    studentProfileFindOne: 0,
    creditTxFind: 0,
    certificateFind: 0,
    cloudinaryUploadCalls: 0,
  };

  let failCertUpdateOnce = false;

  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  const origJwt = env.jwtSecret;
  const origCloud = {...env.cloudinary};
  const origResend = {...env.resend};
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;

  env.jwtSecret = 'phase6_isolated_test_jwt_secret_key_123456';
  env.cloudinary.cloudName = 'test-cloud';
  env.cloudinary.apiKey = 'test-key';
  env.cloudinary.apiSecret = 'test-secret';
  env.resend.apiKey = '';
  env.resend.fromEmail = '';
  process.env.CERTIFICATE_SIGNING_SECRET = 'phase6_cert_hmac_secret_123456';

  t.mock.method(User, 'exists', async (filter: Record<string, unknown>) => {
    const found = users.find((u) => matchesFilter(u, filter));
    return found ? {_id: found._id} : null;
  });
  t.mock.method(User, 'findById', (id: unknown) => {
    queryCounts.userFindById += 1;
    return makeSingleChain(users.find((u) => String(u._id) === String(id)) || null);
  });
  t.mock.method(User, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(users.find((u) => matchesFilter(u, filter)) || null)
  );
  t.mock.method(User, 'find', (filter: Record<string, unknown> = {}) => {
    queryCounts.userFind += 1;
    return makeQueryChain(users.filter((u) => matchesFilter(u, filter)));
  });
  t.mock.method(User, 'countDocuments', async (filter: Record<string, unknown> = {}) =>
    users.filter((u) => matchesFilter(u, filter)).length
  );
  t.mock.method(
    User,
    'findByIdAndUpdate',
    async (id: unknown, update: {$inc?: Record<string, number>}) => {
      const target = users.find((u) => String(u._id) === String(id)) || null;
      if (target && update.$inc) {
        for (const [k, delta] of Object.entries(update.$inc)) {
          target[k] = Number(target[k] ?? 0) + Number(delta);
        }
      }
      return target;
    }
  );
  t.mock.method(StudentProfile, 'exists', async () => null);
  t.mock.method(StudentProfile, 'findOne', (filter: Record<string, unknown>) => {
    queryCounts.studentProfileFindOne += 1;
    return makeSingleChain(
      studentProfiles.find((p) => matchesFilter(p, filter)) || null
    );
  });
  t.mock.method(StudentProfile, 'find', (filter: Record<string, unknown> = {}) => {
    queryCounts.studentProfileFind += 1;
    return makeQueryChain(studentProfiles.filter((p) => matchesFilter(p, filter)));
  });
  t.mock.method(
    StudentProfile,
    'findOneAndUpdate',
    async (filter: Record<string, unknown>, update: {$set?: Record<string, unknown>}) => {
      const target = studentProfiles.find((p) => matchesFilter(p, filter)) || null;
      if (!target) return null;
      if (update.$set) Object.assign(target, update.$set);
      return target;
    }
  );
  t.mock.method(NgoProfile, 'exists', async () => null);
  t.mock.method(NgoProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(ngoProfiles.find((n) => matchesFilter(n, filter)) || null)
  );
  t.mock.method(NgoProfile, 'find', (filter: Record<string, unknown> = {}) =>
    makeQueryChain(ngoProfiles.filter((n) => matchesFilter(n, filter)))
  );
  t.mock.method(VerificationLog, 'find', (filter: Record<string, unknown> = {}) =>
    makeQueryChain(verificationLogs.filter((v) => matchesFilter(v, filter)))
  );
  t.mock.method(Event, 'findById', (id: unknown) =>
    makeSingleChain(events.find((e) => String(e._id) === String(id)) || null)
  );
  t.mock.method(Registration, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(registrations.find((r) => matchesFilter(r, filter)) || null)
  );
  t.mock.method(Registration, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(registrations.filter((r) => matchesFilter(r, filter)))
  );
  t.mock.method(Task, 'countDocuments', async () => 0);
  t.mock.method(Attendance, 'findById', (id: unknown) =>
    makeSingleChain(attendances.find((a) => String(a._id) === String(id)) || null)
  );
  t.mock.method(Attendance, 'findOne', (filter: Record<string, unknown>) => {
    queryCounts.attendanceFindOne += 1;
    return makeSingleChain(attendances.find((a) => matchesFilter(a, filter)) || null);
  });
  t.mock.method(Attendance, 'find', (filter: Record<string, unknown>) => {
    queryCounts.attendanceFind += 1;
    return makeQueryChain(attendances.filter((a) => matchesFilter(a, filter)));
  });
  t.mock.method(CreditTransaction, 'find', (filter: Record<string, unknown>) => {
    queryCounts.creditTxFind += 1;
    return makeQueryChain(creditTransactions.filter((tx) => matchesFilter(tx, filter)));
  });
  t.mock.method(CreditTransaction, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(creditTransactions.find((tx) => matchesFilter(tx, filter)) || null)
  );
  t.mock.method(
    CreditTransaction,
    'create',
    async (
      payloadOrArr: Record<string, unknown> | Array<Record<string, unknown>>
    ) => {
      const items = Array.isArray(payloadOrArr) ? payloadOrArr : [payloadOrArr];
      const created: MemDoc[] = [];
      for (const item of items) {
        const doc: MemDoc = {
          _id: new mongoose.Types.ObjectId(),
          ...item,
          createdAt: new Date(Date.now() + creditTransactions.length),
        };
        creditTransactions.push(doc);
        created.push(doc);
      }
      return Array.isArray(payloadOrArr) ? created : created[0];
    }
  );
  t.mock.method(
    Counter,
    'findOneAndUpdate',
    async (filter: {key: string}, update: {$inc?: {seq?: number}}) => {
      let counter = counters.find((c) => c.key === filter.key);
      if (!counter) {
        counter = {
          _id: new mongoose.Types.ObjectId(),
          key: filter.key,
          seq: 0,
          createdAt: new Date(),
        };
        counters.push(counter);
      }
      counter.seq = Number(counter.seq || 0) + Number(update?.$inc?.seq || 0);
      return counter;
    }
  );
  t.mock.method(Certificate, 'find', (filter: Record<string, unknown>) => {
    queryCounts.certificateFind += 1;
    return makeQueryChain(certificates.filter((c) => matchesFilter(c, filter)));
  });
  t.mock.method(Certificate, 'countDocuments', async (filter: Record<string, unknown> = {}) =>
    certificates.filter((c) => matchesFilter(c, filter)).length
  );
  t.mock.method(Certificate, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(certificates.find((c) => matchesFilter(c, filter)) || null)
  );
  t.mock.method(Certificate, 'findById', (id: unknown) =>
    makeSingleChain(certificates.find((c) => String(c._id) === String(id)) || null)
  );
  t.mock.method(
    Certificate,
    'create',
    async (
      payloadOrArr: Record<string, unknown> | Array<Record<string, unknown>>
    ) => {
      const items = Array.isArray(payloadOrArr) ? payloadOrArr : [payloadOrArr];
      const created: MemDoc[] = [];
      for (const item of items) {
        const doc: MemDoc = {
          _id: new mongoose.Types.ObjectId(),
          status: 'issued',
          revokedAt: null,
          revokedByUserId: null,
          revocationReason: '',
          ...item,
          createdAt: new Date(Date.now() + certificates.length),
        };
        certificates.push(doc);
        created.push(doc);
      }
      return Array.isArray(payloadOrArr) ? created : created[0];
    }
  );
  t.mock.method(
    Certificate,
    'findOneAndUpdate',
    async (
      filter: Record<string, unknown>,
      update: {$set?: Record<string, unknown>}
    ) => {
      if (failCertUpdateOnce) {
        failCertUpdateOnce = false;
        throw new Error('Simulated certificate revocation outage');
      }
      const cert = certificates.find((c) => matchesFilter(c, filter));
      if (!cert) return null;
      if (update?.$set) Object.assign(cert, update.$set);
      return cert;
    }
  );
  t.mock.method(AuditLog, 'create', async (payload: Record<string, unknown>) => {
    const doc: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      ...payload,
      createdAt: new Date(Date.now() + auditLogs.length),
    };
    auditLogs.push(doc);
    return doc;
  });
  t.mock.method(AuditLog, 'find', (filter: Record<string, unknown> = {}) =>
    makeQueryChain(auditLogs.filter((a) => matchesFilter(a, filter)))
  );
  t.mock.method(AuditLog, 'countDocuments', async (filter: Record<string, unknown> = {}) =>
    auditLogs.filter((a) => matchesFilter(a, filter)).length
  );
  t.mock.method(Notification, 'create', async (payload: Record<string, unknown>) => {
    const doc: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      isRead: false,
      emailSent: false,
      ...payload,
      createdAt: new Date(Date.now() + notifications.length),
    };
    doc.save = async () => {
      doc.updatedAt = new Date();
      return doc;
    };
    notifications.push(doc);
    return doc;
  });
  t.mock.method(Notification, 'find', (filter: Record<string, unknown> = {}) =>
    makeQueryChain(notifications.filter((n) => matchesFilter(n, filter)))
  );
  t.mock.method(Notification, 'findById', (id: unknown) =>
    makeSingleChain(notifications.find((n) => String(n._id) === String(id)) || null)
  );
  t.mock.method(Notification, 'countDocuments', async (filter: Record<string, unknown> = {}) =>
    notifications.filter((n) => matchesFilter(n, filter)).length
  );
  t.mock.method(
    Notification,
    'updateMany',
    async (filter: Record<string, unknown>, update: {$set?: Record<string, unknown>}) => {
      let modifiedCount = 0;
      for (const n of notifications) {
        if (matchesFilter(n, filter)) {
          if (update.$set) Object.assign(n, update.$set);
          modifiedCount += 1;
        }
      }
      return {modifiedCount};
    }
  );

  t.mock.method(cloudinary, 'config', () => ({}));
  t.mock.method(
    cloudinary.uploader,
    'upload_stream',
    (
      _opts: Record<string, unknown>,
      cb: (err: Error | null, res?: Record<string, unknown>) => void
    ) => {
      queryCounts.cloudinaryUploadCalls += 1;
      const stream = new PassThrough();
      stream.on('finish', () => {
        cb(null, {
          public_id: `volunteerly/private-docs/mock_${Date.now()}`,
          resource_type: 'raw',
          format: 'pdf',
          bytes: 128,
        });
      });
      return stream;
    }
  );

  const app = express();
  app.use(express.json({limit: '1mb'}));
  app.use(cookieParser());
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use(
    '/api/certificates',
    createCertificateRouter({
      verifyLimiter: createCertificateVerifyLimiter({windowMs: 60_000, limit: 100}),
    })
  );
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  t.after(() => {
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    }
    env.jwtSecret = origJwt;
    env.cloudinary = origCloud;
    env.resend = origResend;
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  });

  return {
    app,
    ids: {adminId, ngoId, student1Id, student2Id, student3Id, resubmitStudentId, event1Id, att1Id, att2Id, att3Id},
    stores: {users, attendances, certificates, creditTransactions, auditLogs, notifications},
    queryCounts,
    validResubmitToken,
    setFailCertUpdateOnce: () => {
      failCertUpdateOnce = true;
    },
    tokens: {
      admin: signSessionToken({userId: String(adminId), role: 'admin', scope: 'full', tokenVersion: 0}),
      ngo: signSessionToken({userId: String(ngoId), role: 'ngo', scope: 'full', tokenVersion: 0}),
      student1: signSessionToken({userId: String(student1Id), role: 'student', scope: 'full', tokenVersion: 0}),
      student2: signSessionToken({userId: String(student2Id), role: 'student', scope: 'full', tokenVersion: 0}),
      student3: signSessionToken({userId: String(student3Id), role: 'student', scope: 'full', tokenVersion: 0}),
      student1PasswordOnly: signSessionToken({
        userId: String(student1Id),
        role: 'student',
        scope: 'password_change_only',
        tokenVersion: 0,
      }),
    },
  };
}

test('Phase 6 (A3): AuditLog schema enforces strict append-only immutability on updates, replacements, deletes, and bulkWrite', async () => {
  const existing = new AuditLog({
    actorRole: 'admin',
    action: 'TEST_AUDIT_EVENT',
    details: {ok: true},
    ipAddress: '127.0.0.1',
  });
  (existing as unknown as {isNew: boolean}).isNew = false;

  await assert.rejects(() => existing.save(), /strictly append-only and immutable/);
  await assert.rejects(() => existing.deleteOne(), /strictly append-only and immutable/);
  await assert.rejects(
    () => AuditLog.updateOne({}, {$set: {action: 'TAMPERED'}}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.updateMany({}, {$set: {action: 'TAMPERED'}}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.findOneAndUpdate({}, {$set: {action: 'TAMPERED'}}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.deleteOne({}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.deleteMany({}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.findOneAndDelete({}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.replaceOne({}, {actorRole: 'admin', action: 'TAMPERED'}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.findOneAndReplace({}, {actorRole: 'admin', action: 'TAMPERED'}),
    /strictly append-only and immutable/
  );
  await assert.rejects(
    () => AuditLog.bulkWrite([{deleteMany: {filter: {}}}]),
    /strictly append-only and immutable/
  );
});

test('Phase 6 (B6 unit): detectVerificationDocumentSignature and validateVerificationDocumentFiles reject spoofed documents', () => {
  const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const htmlSpoofBuf = Buffer.from('<!doctype html><script>alert(1)</script>');

  assert.equal(detectVerificationDocumentSignature(pdfBuf), 'pdf');
  assert.equal(detectVerificationDocumentSignature(pngBuf), 'png');
  assert.equal(detectVerificationDocumentSignature(jpgBuf), 'jpeg');
  assert.equal(detectVerificationDocumentSignature(htmlSpoofBuf), null);
  assert.equal(detectVerificationDocumentSignature(Buffer.alloc(0)), null);

  const validOut = validateVerificationDocumentFiles([
    {buffer: pdfBuf, originalname: 'id.pdf', mimetype: 'application/pdf'},
    {buffer: pngBuf, originalname: 'scan.png', mimetype: 'image/png'},
    {buffer: jpgBuf, originalname: 'photo.jpg', mimetype: 'image/jpeg'},
  ]);
  assert.equal(validOut.length, 3);

  assert.throws(
    () =>
      validateVerificationDocumentFiles([
        {buffer: htmlSpoofBuf, originalname: 'fake.pdf', mimetype: 'application/pdf'},
      ]),
    /failed file signature verification/i
  );

  assert.throws(
    () =>
      validateVerificationDocumentFiles([
        {buffer: pdfBuf, originalname: 'disguised.png', mimetype: 'image/png'},
      ]),
    /does not match its file extension/i
  );

  assert.throws(
    () =>
      validateVerificationDocumentFiles([
        {buffer: Buffer.alloc(0), originalname: 'empty.pdf', mimetype: 'application/pdf'},
      ]),
    /is empty/i
  );
});

test('Phase 6 (A1, A2, A3, B4, B5, B6, B8): Certificate reversal consistency, Notifications API, Pagination, Batch optimization, Magic-byte rejections, and JWT tokenVersion invalidation', async (t) => {
  const h = setupPhase6Harness(t);
  const srv = await startServer(h.app);

  try {
    // --- B5: Batch eligibility and bulk issuance avoid per-volunteer N+1 queries ---
    h.queryCounts.attendanceFind = 0;
    h.queryCounts.attendanceFindOne = 0;
    h.queryCounts.userFind = 0;
    h.queryCounts.userFindById = 0;
    h.queryCounts.studentProfileFind = 0;
    h.queryCounts.studentProfileFindOne = 0;

    const eligRes = await fetch(
      `${srv.baseUrl}/api/ngo/events/${h.ids.event1Id}/certificates/eligibility`,
      {headers: {Authorization: `Bearer ${h.tokens.ngo}`}}
    );
    assert.equal(eligRes.status, 200);
    const eligBody = (await eligRes.json()) as {
      summary: {eligibleCount: number};
      participants: Array<{eligible: boolean}>;
    };
    assert.equal(eligBody.summary.eligibleCount, 3);
    assert.equal(eligBody.participants.length, 3);
    assert.equal(h.queryCounts.attendanceFindOne, 0);
    assert.equal(h.queryCounts.studentProfileFindOne, 0);
    assert.equal(h.queryCounts.attendanceFind, 1);
    assert.equal(h.queryCounts.studentProfileFind, 1);

    // Bulk issue all 3 certificates using precomputed batch eligibility
    h.queryCounts.attendanceFind = 0;
    h.queryCounts.attendanceFindOne = 0;
    h.queryCounts.studentProfileFind = 0;
    h.queryCounts.studentProfileFindOne = 0;

    const bulkRes = await fetch(
      `${srv.baseUrl}/api/ngo/events/${h.ids.event1Id}/certificates/bulk-issue`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${h.tokens.ngo}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }
    );
    assert.equal(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as {
      summary: {issuedCount: number};
      results: Array<{certificate: {id: string; certificateCode: string} | null}>;
    };
    assert.equal(bulkBody.summary.issuedCount, 3);
    assert.equal(h.queryCounts.attendanceFindOne, 0);
    assert.equal(h.queryCounts.studentProfileFindOne, 0);
    assert.equal(h.queryCounts.attendanceFind, 1);
    assert.equal(h.queryCounts.studentProfileFind, 1);

    const cert1 = h.stores.certificates[0];
    const cert2 = h.stores.certificates[1];
    assert.ok(cert1 && cert2);

    // --- B4: Pagination on NGO certificates, Student certificates, Admin verifications ---
    const ngoPagedRes = await fetch(
      `${srv.baseUrl}/api/ngo/events/${h.ids.event1Id}/certificates?page=1&limit=2`,
      {headers: {Authorization: `Bearer ${h.tokens.ngo}`}}
    );
    assert.equal(ngoPagedRes.status, 200);
    const ngoPagedBody = (await ngoPagedRes.json()) as {
      certificates: unknown[];
      summary: {total: number; issuedCount: number};
      pagination: {page: number; limit: number; total: number; totalPages: number};
    };
    assert.equal(ngoPagedBody.certificates.length, 2);
    assert.equal(ngoPagedBody.summary.total, 3);
    assert.equal(ngoPagedBody.pagination.total, 3);
    assert.equal(ngoPagedBody.pagination.totalPages, 2);

    const studentPagedRes = await fetch(
      `${srv.baseUrl}/api/student/certificates?page=1&limit=1`,
      {headers: {Authorization: `Bearer ${h.tokens.student1}`}}
    );
    assert.equal(studentPagedRes.status, 200);
    const studentPagedBody = (await studentPagedRes.json()) as {
      certificates: unknown[];
      pagination: {page: number; limit: number; total: number; totalPages: number};
    };
    assert.equal(studentPagedBody.certificates.length, 1);
    assert.equal(studentPagedBody.pagination.total, 1);

    const adminVerifPage2 = await fetch(
      `${srv.baseUrl}/api/admin/verifications?page=2&limit=2`,
      {headers: {Authorization: `Bearer ${h.tokens.admin}`}}
    );
    assert.equal(adminVerifPage2.status, 200);
    const adminVerifBody = (await adminVerifPage2.json()) as {
      items: unknown[];
      pagination: {page: number; limit: number; total: number; totalPages: number};
    };
    assert.equal(adminVerifBody.pagination.page, 2);
    assert.equal(adminVerifBody.pagination.limit, 2);
    assert.equal(adminVerifBody.pagination.total, 5); // 1 ngo + 4 students
    assert.equal(adminVerifBody.items.length, 2);

    // --- A1: Certificate consistency on verified attendance reversal & direct credit reversal ---
    const verifyBefore = await fetch(
      `${srv.baseUrl}/api/certificates/verify/${cert1.certificateCode}`
    );
    assert.equal(verifyBefore.status, 200);
    const verifyBeforeBody = (await verifyBefore.json()) as {
      valid: boolean;
      status: string;
    };
    assert.equal(verifyBeforeBody.valid, true);
    assert.equal(verifyBeforeBody.status, 'valid');

    // Compensating rollback check: if revocation fails mid-flight, attendance stays 'present'/'verified'
    h.setFailCertUpdateOnce();
    const failedRevRes = await fetch(
      `${srv.baseUrl}/api/ngo/attendance/${h.ids.att1Id}/verify`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${h.tokens.ngo}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'absent',
          reversalReason: 'Triggered simulated failure',
        }),
      }
    );
    assert.equal(failedRevRes.status, 500);
    assert.equal(h.stores.attendances[0].status, 'present');
    assert.equal(h.stores.attendances[0].hoursServed, 5);
    assert.equal(h.stores.attendances[0].verificationStatus, 'verified');

    // Missing reversalReason must be rejected with 400
    const missingReasonRes = await fetch(
      `${srv.baseUrl}/api/ngo/attendance/${h.ids.att1Id}/verify`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${h.tokens.ngo}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({status: 'absent'}),
      }
    );
    assert.equal(missingReasonRes.status, 400);

    // Valid attendance reversal -> reverses credits + auto-revokes cert1 + logs audit + notifies student
    const reverseAttRes = await fetch(
      `${srv.baseUrl}/api/ngo/attendance/${h.ids.att1Id}/verify`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${h.tokens.ngo}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'absent',
          reversalReason: 'Volunteer did not check in at venue desk.',
        }),
      }
    );
    assert.equal(reverseAttRes.status, 200);
    assert.equal(cert1.status, 'revoked');
    assert.ok(
      String(cert1.revocationReason).includes('Automatic revocation due to attendance')
    );
    assert.ok(
      h.stores.auditLogs.some(
        (l) =>
          l.action === 'CERTIFICATE_REVOKED' &&
          (l.details as Record<string, unknown>)?.automatic === true &&
          (l.details as Record<string, unknown>)?.certificateCode ===
            cert1.certificateCode
      )
    );

    // Public verification must immediately return revoked (never valid)
    const verifyAfter = await fetch(
      `${srv.baseUrl}/api/certificates/verify/${cert1.certificateCode}`
    );
    assert.equal(verifyAfter.status, 200);
    const verifyAfterBody = (await verifyAfter.json()) as {
      valid: boolean;
      status: string;
      integrityVerified: boolean;
    };
    assert.equal(verifyAfterBody.valid, false);
    assert.equal(verifyAfterBody.status, 'revoked');
    assert.equal(verifyAfterBody.integrityVerified, true);

    // Student PDF download of revoked certificate is blocked (409)
    const revokedPdfRes = await fetch(
      `${srv.baseUrl}/api/student/certificates/${cert1._id}/pdf`,
      {headers: {Authorization: `Bearer ${h.tokens.student1}`}}
    );
    assert.equal(revokedPdfRes.status, 409);

    // Direct credit reversal service also revokes cert2 automatically
    const directCreditReversal = await reverseCreditsForAttendance({
      attendanceId: h.ids.att2Id,
      reversedByNgoId: h.ids.ngoId,
      reason: 'Post-event audit credit correction',
    });
    assert.equal(directCreditReversal.reversed, true);
    assert.equal(cert2.status, 'revoked');
    const verifyCert2 = await fetch(
      `${srv.baseUrl}/api/certificates/verify/${cert2.certificateCode}`
    );
    const verifyCert2Body = (await verifyCert2.json()) as {
      valid: boolean;
      status: string;
    };
    assert.equal(verifyCert2Body.valid, false);
    assert.equal(verifyCert2Body.status, 'revoked');

    // --- A3: Admin Audit Log filtering & pagination ---
    const auditFilterRes = await fetch(
      `${srv.baseUrl}/api/admin/audit-logs?action=CERTIFICATE_REVOKED&actorRole=ngo&page=1&limit=1`,
      {headers: {Authorization: `Bearer ${h.tokens.admin}`}}
    );
    assert.equal(auditFilterRes.status, 200);
    const auditFilterBody = (await auditFilterRes.json()) as {
      logs: Array<{action: string}>;
      pagination: {total: number; totalPages: number};
    };
    assert.equal(auditFilterBody.logs.length, 1);
    assert.equal(auditFilterBody.logs[0].action, 'CERTIFICATE_REVOKED');
    assert.equal(auditFilterBody.pagination.total, 2);
    assert.equal(auditFilterBody.pagination.totalPages, 2);

    const invalidAuditFilterRes = await fetch(
      `${srv.baseUrl}/api/admin/audit-logs?actorRole=invalidrole`,
      {headers: {Authorization: `Bearer ${h.tokens.admin}`}}
    );
    assert.equal(invalidAuditFilterRes.status, 400);

    const nonAdminAuditRes = await fetch(`${srv.baseUrl}/api/admin/audit-logs`, {
      headers: {Authorization: `Bearer ${h.tokens.student1}`},
    });
    assert.equal(nonAdminAuditRes.status, 403);

    // --- A2: Notifications API & Recipient Ownership ---
    const unauthNotif = await fetch(`${srv.baseUrl}/api/notifications`);
    assert.equal(unauthNotif.status, 401);

    const scopedNotif = await fetch(`${srv.baseUrl}/api/notifications`, {
      headers: {Authorization: `Bearer ${h.tokens.student1PasswordOnly}`},
    });
    assert.equal(scopedNotif.status, 403);

    const stu1NotifsRes = await fetch(
      `${srv.baseUrl}/api/notifications?page=1&limit=2&unreadOnly=true`,
      {headers: {Authorization: `Bearer ${h.tokens.student1}`}}
    );
    assert.equal(stu1NotifsRes.status, 200);
    const stu1NotifsBody = (await stu1NotifsRes.json()) as {
      notifications: Array<{_id: string; isRead: boolean}>;
      unreadCount: number;
      pagination: {total: number};
    };
    assert.ok(stu1NotifsBody.unreadCount >= 2);
    assert.equal(stu1NotifsBody.notifications.length, 2);

    const stu2Notif = h.stores.notifications.find(
      (n) => String(n.recipientUserId) === String(h.ids.student2Id)
    );
    assert.ok(stu2Notif);

    // Cross-user mark-read must return 403
    const crossReadRes = await fetch(
      `${srv.baseUrl}/api/notifications/${stu2Notif._id}/read`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${h.tokens.student1}`},
      }
    );
    assert.equal(crossReadRes.status, 403);

    // Own mark-read succeeds and decrements unreadCount
    const ownNotifId = stu1NotifsBody.notifications[0]._id;
    const ownReadRes = await fetch(
      `${srv.baseUrl}/api/notifications/${ownNotifId}/read`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${h.tokens.student1}`},
      }
    );
    assert.equal(ownReadRes.status, 200);
    const ownReadBody = (await ownReadRes.json()) as {unreadCount: number};
    assert.equal(ownReadBody.unreadCount, stu1NotifsBody.unreadCount - 1);

    // Read-all clears student1 unread notifications while keeping student2 unread
    const readAllRes = await fetch(`${srv.baseUrl}/api/notifications/read-all`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${h.tokens.student1}`},
    });
    assert.equal(readAllRes.status, 200);
    const readAllBody = (await readAllRes.json()) as {unreadCount: number};
    assert.equal(readAllBody.unreadCount, 0);
    assert.equal(stu2Notif.isRead, false);

    // --- B6: Magic-byte upload validation rejects spoofed files before Cloudinary ---
    h.queryCounts.cloudinaryUploadCalls = 0;
    const spoofedBlob = new Blob(['<html><body>malicious</body></html>'], {
      type: 'application/pdf',
    });

    const studentSpoofFd = new FormData();
    studentSpoofFd.append('fullName', 'Spoof Tester');
    studentSpoofFd.append('institution', 'NIT');
    studentSpoofFd.append('studentRollNumber', 'SP100');
    studentSpoofFd.append('phone', '9876543210');
    studentSpoofFd.append('email', 'spoof.student@college.edu');
    studentSpoofFd.append('department', 'CSE');
    studentSpoofFd.append('yearOfStudy', '2nd Year');
    studentSpoofFd.append('academicDocType', 'college_id_card');
    studentSpoofFd.append('identityDocType', 'masked_aadhaar');
    studentSpoofFd.append('identityConsent', 'true');
    studentSpoofFd.append('maskedAadhaarConfirmed', 'true');
    studentSpoofFd.append('academicProof', spoofedBlob, 'fake_id.pdf');
    studentSpoofFd.append('identityProof', spoofedBlob, 'fake_masked.pdf');

    const stuSpoofRes = await fetch(`${srv.baseUrl}/api/auth/register/student`, {
      method: 'POST',
      body: studentSpoofFd,
    });
    assert.equal(stuSpoofRes.status, 400);
    assert.equal(h.queryCounts.cloudinaryUploadCalls, 0);

    const ngoSpoofFd = new FormData();
    ngoSpoofFd.append('organizationName', 'Spoof Trust');
    ngoSpoofFd.append('registrationNumber', 'U85100DL2020NPL123456');
    ngoSpoofFd.append('organizationType', 'Section 8 Company');
    ngoSpoofFd.append('city', 'Delhi');
    ngoSpoofFd.append('state', 'Delhi');
    ngoSpoofFd.append('incorporationDate', '2020-05-01');
    ngoSpoofFd.append('address', '10 Main Road');
    ngoSpoofFd.append('contactPersonName', 'Test Person');
    ngoSpoofFd.append('contactPhone', '9876543210');
    ngoSpoofFd.append('email', 'spoof.ngo@org.in');
    ngoSpoofFd.append('missionStatement', 'Community literacy and health work.');
    ngoSpoofFd.append('registrationDocType', 'registration_certificate');
    ngoSpoofFd.append('identityDocType', 'masked_aadhaar');
    ngoSpoofFd.append('identityConsent', 'true');
    ngoSpoofFd.append('maskedAadhaarConfirmed', 'true');
    ngoSpoofFd.append('registrationProof', spoofedBlob, 'fake_reg.pdf');
    ngoSpoofFd.append('identityProof', spoofedBlob, 'fake_rep_masked.pdf');
    ngoSpoofFd.append('signingAuthorityProof', spoofedBlob, 'fake_signing.pdf');

    const ngoSpoofRes = await fetch(`${srv.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: ngoSpoofFd,
    });
    assert.equal(ngoSpoofRes.status, 400);
    assert.equal(h.queryCounts.cloudinaryUploadCalls, 0);

    const resubmitSpoofFd = new FormData();
    resubmitSpoofFd.append('email', 'resubmit.phase6@college.edu');
    resubmitSpoofFd.append('token', h.validResubmitToken);
    resubmitSpoofFd.append('documents', spoofedBlob, 'fake_resubmit.pdf');

    const resubmitSpoofRes = await fetch(`${srv.baseUrl}/api/auth/resubmit-documents`, {
      method: 'POST',
      body: resubmitSpoofFd,
    });
    assert.equal(resubmitSpoofRes.status, 400);
    assert.equal(h.queryCounts.cloudinaryUploadCalls, 0);

    // --- B8: JWT tokenVersion session invalidation on logout and change-password ---
    const meBeforeLogout = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: {Authorization: `Bearer ${h.tokens.student3}`},
    });
    assert.equal(meBeforeLogout.status, 200);

    const student3OldToken = signSessionToken({
      userId: String(h.ids.student3Id),
      role: 'student',
      scope: 'full',
      tokenVersion: 0,
    });

    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${student3OldToken}`},
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(h.stores.users.find((u) => String(u._id) === String(h.ids.student3Id))?.tokenVersion, 1);

    // Old token must be rejected with 401 after logout
    const replayAfterLogout = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: {Authorization: `Bearer ${student3OldToken}`},
    });
    assert.equal(replayAfterLogout.status, 401);

    // Re-login gets tokenVersion: 1; then changePassword increments to 2 and invalidates version 1
    const stu3TokenV1 = signSessionToken({
      userId: String(h.ids.student3Id),
      role: 'student',
      scope: 'full',
      tokenVersion: 1,
    });
    const changePassRes = await fetch(`${srv.baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stu3TokenV1}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        currentPassword: 'StrongPass#2026',
        newPassword: 'EvenStrongerPass#2027',
      }),
    });
    assert.equal(changePassRes.status, 200);
    const changePassBody = (await changePassRes.json()) as {token: string};

    const replayV1 = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: {Authorization: `Bearer ${stu3TokenV1}`},
    });
    assert.equal(replayV1.status, 401);

    const freshTokenWorks = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: {Authorization: `Bearer ${changePassBody.token}`},
    });
    assert.equal(freshTokenWorks.status, 200);
  } finally {
    await srv.close();
  }
});

test('Phase 6 (B7): Public /api/health caches dependency probes and healthCheckLimiter enforces rate limits', async (t) => {
  resetHealthCacheForTests();
  const prevCloud = {...env.cloudinary};
  const prevResend = {...env.resend};
  const prevJwt = env.jwtSecret;
  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  env.jwtSecret = 'phase6_health_test_secret_123456';
  env.cloudinary.cloudName = 'test-cloud';
  env.cloudinary.apiKey = 'test-key';
  env.cloudinary.apiSecret = 'test-secret';
  env.resend.apiKey = 're_phase6_health_key_123456';
  env.resend.fromEmail = 'onboarding@resend.dev';
  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  let cloudPingCalls = 0;
  let resendVerifyCalls = 0;

  t.mock.method(cloudinary, 'config', () => ({}));
  t.mock.method(cloudinary.api, 'ping', async () => {
    cloudPingCalls += 1;
    return {status: 'ok'};
  });
  t.mock.method(resendTransport, 'createClient', () => ({
    domains: {
      list: async () => {
        resendVerifyCalls += 1;
        return {data: [], error: null};
      },
    },
    emails: {
      send: async () => ({data: {id: 'health-unused'}, error: null}),
    },
  }));

  const app = express();
  app.use('/api/health', healthRoutes);
  app.use(
    '/api/limited-health',
    createHealthCheckLimiter({windowMs: 60_000, limit: 2}),
    (_req, res) => {
      res.status(200).json({ok: true});
    }
  );

  const srv = await startServer(app);
  try {
    // Concurrent burst on cold cache shares single in-flight probe
    const [r1, r2, r3] = await Promise.all([
      fetch(`${srv.baseUrl}/api/health`),
      fetch(`${srv.baseUrl}/api/health`),
      fetch(`${srv.baseUrl}/api/health`),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    assert.equal(cloudPingCalls, 1);
    assert.equal(resendVerifyCalls, 1);

    // Subsequent call within TTL serves from cache (X-Health-Cache: HIT)
    const cachedRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(cachedRes.status, 200);
    assert.equal(cachedRes.headers.get('x-health-cache'), 'HIT');
    assert.equal(cloudPingCalls, 1);
    assert.equal(resendVerifyCalls, 1);

    // Dedicated health rate limiter enforces 429 RATE_LIMIT_EXCEEDED
    const l1 = await fetch(`${srv.baseUrl}/api/limited-health`);
    const l2 = await fetch(`${srv.baseUrl}/api/limited-health`);
    const l3 = await fetch(`${srv.baseUrl}/api/limited-health`);
    assert.equal(l1.status, 200);
    assert.equal(l2.status, 200);
    assert.equal(l3.status, 429);
    const l3Json = (await l3.json()) as {code?: string};
    assert.equal(l3Json.code, 'RATE_LIMIT_EXCEEDED');
  } finally {
    resetHealthCacheForTests();
    await srv.close();
    env.cloudinary = prevCloud;
    env.resend = prevResend;
    env.jwtSecret = prevJwt;
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    }
  }
});
