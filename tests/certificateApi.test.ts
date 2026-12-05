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
import {createCertificateVerifyLimiter} from '../backend/middleware/rateLimit.ts';
import {
  createSecurityHeadersMiddleware,
  csrfOriginGuard,
} from '../backend/middleware/security.ts';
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
import {User} from '../backend/models/User.ts';
import {createCertificateRouter} from '../backend/routes/certificateRoutes.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';

interface MemDoc extends Record<string, unknown> {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt?: Date;
}

function deepClone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (value instanceof mongoose.Types.ObjectId) return value;
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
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
        return ops.$in.some((item) => compareScalar(actual, item));
      }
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

async function startTestServer(app: express.Express) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

function setupCertificateApiHarness(
  t: test.TestContext,
  options?: {verifyLimit?: number}
) {
  const ngo1Id = new mongoose.Types.ObjectId();
  const ngo2Id = new mongoose.Types.ObjectId();
  const student1Id = new mongoose.Types.ObjectId();
  const student2Id = new mongoose.Types.ObjectId();
  const student3Id = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();
  const event1Id = new mongoose.Types.ObjectId();

  const users: MemDoc[] = [
    {
      _id: ngo1Id,
      email: 'ngo1@canopy.org',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-NGO-2026-0001',
      createdAt: new Date(),
    },
    {
      _id: ngo2Id,
      email: 'ngo2@other.org',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-NGO-2026-0002',
      createdAt: new Date(),
    },
    {
      _id: student1Id,
      email: 'aarav@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-2026-0011',
      createdAt: new Date(),
    },
    {
      _id: student2Id,
      email: 'meera@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-2026-0012',
      createdAt: new Date(),
    },
    {
      _id: student3Id,
      email: 'kabir@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-2026-0013',
      createdAt: new Date(),
    },
    {
      _id: adminId,
      email: 'admin@volunteerly.org',
      role: 'admin',
      status: 'approved',
      mustChangePassword: false,
      createdAt: new Date(),
    },
  ];

  const studentProfiles: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      userId: student1Id,
      fullName: 'Aarav Kulkarni',
      phone: '+91-9876543210',
      studentRollNumber: 'CS2401',
      totalCredits: 25,
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      userId: student2Id,
      fullName: 'Meera Nair',
      phone: '+91-9876543211',
      studentRollNumber: 'CS2402',
      totalCredits: 17.5,
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      userId: student3Id,
      fullName: 'Kabir Verma',
      phone: '+91-9876543212',
      studentRollNumber: 'CS2403',
      totalCredits: 0,
      createdAt: new Date(),
    },
  ];

  const ngoProfiles: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      userId: ngo1Id,
      organizationName: 'Green Canopy Foundation',
      contactPersonName: 'Dr. Ananya Deshmukh',
      contactPhone: '+91-9811112222',
      website: 'https://greencanopy.org',
      address: '12 Eco Park Road, Pune',
      missionStatement: 'Restoring urban biodiversity through student volunteering.',
      authorizedSignatoryName: 'Dr. Ananya Deshmukh',
      authorizedSignatoryDesignation: 'Managing Trustee',
      certificateIssuanceAuthorized: true,
      documents: [],
      createdAt: new Date(),
      async save() {
        return this;
      },
    },
    {
      _id: new mongoose.Types.ObjectId(),
      userId: ngo2Id,
      organizationName: 'Harbor Aid Trust',
      contactPersonName: 'Vikram Sethi',
      contactPhone: '+91-9822223333',
      website: '',
      address: '45 Marine Drive, Kochi',
      missionStatement: 'Supporting coastal community resilience.',
      authorizedSignatoryName: 'Vikram Sethi',
      authorizedSignatoryDesignation: 'Executive Director',
      certificateIssuanceAuthorized: true,
      documents: [],
      createdAt: new Date(),
      async save() {
        return this;
      },
    },
  ];

  const events: MemDoc[] = [
    {
      _id: event1Id,
      ngoUserId: ngo1Id,
      title: 'Urban Mangrove Restoration Drive',
      startDate: new Date('2026-11-10T07:00:00.000Z'),
      endDate: new Date('2026-11-10T13:00:00.000Z'),
      status: 'completed',
      createdAt: new Date(),
    },
  ];

  const registrations: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student1Id,
      status: 'approved',
      registeredAt: new Date('2026-11-01T10:00:00.000Z'),
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student2Id,
      status: 'registered', // Legacy approved registration compatibility
      registeredAt: new Date('2026-11-02T10:00:00.000Z'),
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student3Id,
      status: 'approved',
      registeredAt: new Date('2026-11-03T10:00:00.000Z'),
      createdAt: new Date(),
    },
  ];

  const att1Id = new mongoose.Types.ObjectId();
  const att2Id = new mongoose.Types.ObjectId();
  const att3Id = new mongoose.Types.ObjectId();

  const attendances: MemDoc[] = [
    {
      _id: att1Id,
      eventId: event1Id,
      studentUserId: student1Id,
      markedByNgoId: ngo1Id,
      status: 'present',
      hoursServed: 5,
      verificationStatus: 'verified',
      verifiedByNgoId: ngo1Id,
      createdAt: new Date(),
    },
    {
      _id: att2Id,
      eventId: event1Id,
      studentUserId: student2Id,
      markedByNgoId: ngo1Id,
      status: 'present',
      hoursServed: 3.5,
      verificationStatus: 'verified',
      verifiedByNgoId: ngo1Id,
      createdAt: new Date(),
    },
    {
      _id: att3Id,
      eventId: event1Id,
      studentUserId: student3Id,
      markedByNgoId: ngo1Id,
      status: 'present',
      hoursServed: 4,
      verificationStatus: 'marked', // Ineligible until verified
      createdAt: new Date(),
    },
  ];

  const creditTransactions: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student1Id,
      attendanceId: att1Id,
      awardedByNgoId: ngo1Id,
      credits: 25,
      type: 'earned',
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student2Id,
      attendanceId: att2Id,
      awardedByNgoId: ngo1Id,
      credits: 17.5,
      type: 'earned',
      createdAt: new Date(),
    },
  ];

  const counters: MemDoc[] = [];
  const certificates: MemDoc[] = [];
  const auditLogs: MemDoc[] = [];
  const notifications: MemDoc[] = [];

  const origReadyDesc = Object.getOwnPropertyDescriptor(
    mongoose.connection,
    'readyState'
  );
  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  const origJwt = env.jwtSecret;
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  env.jwtSecret = 'isolated_certificate_api_test_jwt_secret_123456';
  process.env.CERTIFICATE_SIGNING_SECRET =
    'isolated_certificate_api_hmac_secret_123456';

  t.mock.method(User, 'findById', (id: unknown) =>
    makeSingleChain(users.find((u) => String(u._id) === String(id)) || null)
  );
  t.mock.method(User, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(users.filter((u) => matchesFilter(u, filter)))
  );
  t.mock.method(Event, 'findById', (id: unknown) =>
    makeSingleChain(events.find((e) => String(e._id) === String(id)) || null)
  );
  t.mock.method(StudentProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(
      studentProfiles.find((p) => matchesFilter(p, filter)) || null
    )
  );
  t.mock.method(StudentProfile, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(studentProfiles.filter((p) => matchesFilter(p, filter)))
  );
  t.mock.method(NgoProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(ngoProfiles.find((n) => matchesFilter(n, filter)) || null)
  );
  t.mock.method(NgoProfile, 'findById', (id: unknown) =>
    makeSingleChain(ngoProfiles.find((n) => String(n._id) === String(id)) || null)
  );
  t.mock.method(Registration, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(registrations.find((r) => matchesFilter(r, filter)) || null)
  );
  t.mock.method(Registration, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(registrations.filter((r) => matchesFilter(r, filter)))
  );
  t.mock.method(Attendance, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(attendances.find((a) => matchesFilter(a, filter)) || null)
  );
  t.mock.method(Attendance, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(attendances.filter((a) => matchesFilter(a, filter)))
  );
  t.mock.method(CreditTransaction, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(creditTransactions.filter((tx) => matchesFilter(tx, filter)))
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
  t.mock.method(Certificate, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(certificates.filter((c) => matchesFilter(c, filter)))
  );
  t.mock.method(
    Certificate,
    'countDocuments',
    async (filter: Record<string, unknown> = {}) =>
      certificates.filter((c) => matchesFilter(c, filter)).length
  );
  t.mock.method(Certificate, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(certificates.find((c) => matchesFilter(c, filter)) || null)
  );
  t.mock.method(Certificate, 'findById', (id: unknown) =>
    makeSingleChain(
      certificates.find((c) => String(c._id) === String(id)) || null
    )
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
        if (
          certificates.some(
            (c) =>
              String(c.eventId) === String(item.eventId) &&
              String(c.studentUserId) === String(item.studentUserId)
          )
        ) {
          const dupErr = new Error(
            'E11000 duplicate key error'
          ) as Error & {code: number};
          dupErr.code = 11000;
          throw dupErr;
        }
        const doc: MemDoc = {
          _id: new mongoose.Types.ObjectId(),
          status: 'issued',
          revokedAt: null,
          revokedByUserId: null,
          revocationReason: '',
          ...item,
          createdAt: new Date(),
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
      const cert = certificates.find((c) => matchesFilter(c, filter));
      if (!cert) return null;
      if (update?.$set) {
        Object.assign(cert, update.$set);
      }
      return cert;
    }
  );
  t.mock.method(AuditLog, 'create', async (payload: Record<string, unknown>) => {
    const doc: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      ...payload,
      createdAt: new Date(),
    };
    auditLogs.push(doc);
    return doc;
  });
  t.mock.method(
    Notification,
    'create',
    async (payload: Record<string, unknown>) => {
      const doc: MemDoc = {
        _id: new mongoose.Types.ObjectId(),
        isRead: false,
        emailSent: false,
        ...payload,
        createdAt: new Date(),
      };
      notifications.push(doc);
      return doc;
    }
  );

  const app = express();
  app.set('trust proxy', 1);
  app.use(createSecurityHeadersMiddleware());
  app.use(cookieParser());
  app.use(csrfOriginGuard);
  app.use(express.json({limit: '1mb'}));
  app.use('/api/admin', adminRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use(
    '/api/certificates',
    createCertificateRouter({
      verifyLimiter: createCertificateVerifyLimiter({
        windowMs: 60_000,
        limit: options?.verifyLimit ?? 30,
      }),
    })
  );
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  t.after(() => {
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    }
    env.jwtSecret = origJwt;
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  });

  const tokens = {
    ngo1: signSessionToken({
      userId: String(ngo1Id),
      role: 'ngo',
      scope: 'full',
    }),
    ngo2: signSessionToken({
      userId: String(ngo2Id),
      role: 'ngo',
      scope: 'full',
    }),
    student1: signSessionToken({
      userId: String(student1Id),
      role: 'student',
      scope: 'full',
    }),
    student2: signSessionToken({
      userId: String(student2Id),
      role: 'student',
      scope: 'full',
    }),
    admin: signSessionToken({
      userId: String(adminId),
      role: 'admin',
      scope: 'full',
    }),
  };

  return {
    app,
    tokens,
    ids: {ngo1Id, ngo2Id, student1Id, student2Id, student3Id, adminId, event1Id},
    stores: {certificates, auditLogs, notifications, events, ngoProfiles},
  };
}

test('Certificate APIs enforce RBAC, event ownership, individual & bulk issuance, duplicate guards, revocation, and PDF download security', async (t) => {
  const {app, tokens, ids, stores} = setupCertificateApiHarness(t);
  const srv = await startTestServer(app);
  t.after(() => srv.close());

  const jsonFetch = async (
    path: string,
    init: RequestInit = {},
    token?: string
  ) => {
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string>),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (init.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${srv.baseUrl}${path}`, {
      ...init,
      headers,
    });
    const data = await res.json();
    return {status: res.status, headers: res.headers, data};
  };

  // 1. Unauthenticated & cross-role authorization guards
  const unauthStudent = await jsonFetch('/api/student/certificates');
  assert.equal(unauthStudent.status, 401);

  const unauthNgo = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates`
  );
  assert.equal(unauthNgo.status, 401);

  const studentCallingNgo = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates`,
    {},
    tokens.student1
  );
  assert.equal(studentCallingNgo.status, 403);

  const ngoCallingStudent = await jsonFetch(
    '/api/student/certificates',
    {},
    tokens.ngo1
  );
  assert.equal(ngoCallingStudent.status, 403);

  const adminCallingNgo = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates`,
    {},
    tokens.admin
  );
  assert.equal(adminCallingNgo.status, 403);

  // 2. Cross-NGO event ownership isolation
  const ngo2List = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates`,
    {},
    tokens.ngo2
  );
  assert.equal(ngo2List.status, 403);

  const ngo2Eligibility = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/eligibility`,
    {},
    tokens.ngo2
  );
  assert.equal(ngo2Eligibility.status, 403);

  const ngo2Issue = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/issue`,
    {
      method: 'POST',
      body: JSON.stringify({studentUserId: String(ids.student1Id)}),
    },
    tokens.ngo2
  );
  assert.equal(ngo2Issue.status, 403);

  const ngo2Bulk = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/bulk-issue`,
    {method: 'POST'},
    tokens.ngo2
  );
  assert.equal(ngo2Bulk.status, 403);

  // 3. Eligibility preview accurately identifies eligible & ineligible participants without PII
  const preview = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/eligibility`,
    {},
    tokens.ngo1
  );
  assert.equal(preview.status, 200);
  assert.equal(preview.data.summary.totalApprovedVolunteers, 3);
  assert.equal(preview.data.summary.eligibleCount, 2);
  assert.equal(preview.data.summary.ineligibleCount, 1);
  for (const participant of preview.data.participants) {
    assert.equal('email' in participant, false);
    assert.equal('phone' in participant, false);
    assert.equal('studentRollNumber' in participant, false);
  }

  // 4. Individual issuance ignores forged client values, writes AuditLog + Notification
  const issue1 = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/issue`,
    {
      method: 'POST',
      body: JSON.stringify({
        studentUserId: String(ids.student1Id),
        studentName: 'Forged Name',
        hoursServed: 999,
        creditsEarned: 9999,
        certificateCode: 'VOL-CERT-1999-999999',
      }),
    },
    tokens.ngo1
  );
  assert.equal(issue1.status, 201);
  assert.equal(issue1.data.issued, true);
  assert.equal(issue1.data.alreadyIssued, false);
  assert.equal(issue1.data.certificate.studentName, 'Aarav Kulkarni');
  assert.equal(issue1.data.certificate.hoursServed, 5);
  assert.equal(issue1.data.certificate.creditsEarned, 25);
  assert.match(
    issue1.data.certificate.certificateCode,
    /^VOL-CERT-\d{4}-000001$/
  );
  assert.equal('verificationHash' in issue1.data.certificate, false);

  const cert1Id = issue1.data.certificate.id as string;
  const cert1Code = issue1.data.certificate.certificateCode as string;

  assert.ok(
    stores.auditLogs.some(
      (log) =>
        log.action === 'CERTIFICATE_ISSUED' &&
        log.actorRole === 'ngo' &&
        String(log.actorUserId) === String(ids.ngo1Id) &&
        String(log.targetUserId) === String(ids.student1Id) &&
        typeof log.ipAddress === 'string'
    )
  );
  assert.equal(stores.notifications.length, 1);

  // 5. Duplicate individual issuance returns 200 idempotently
  const dupIssue1 = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/issue`,
    {
      method: 'POST',
      body: JSON.stringify({studentUserId: String(ids.student1Id)}),
    },
    tokens.ngo1
  );
  assert.equal(dupIssue1.status, 200);
  assert.equal(dupIssue1.data.issued, false);
  assert.equal(dupIssue1.data.alreadyIssued, true);
  assert.equal(dupIssue1.data.certificate.certificateCode, cert1Code);
  assert.equal(stores.certificates.length, 1);

  // 6. Bulk issuance issues to remaining eligible volunteer (student2) & skips already_issued + ineligible
  const bulkRes = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/bulk-issue`,
    {method: 'POST'},
    tokens.ngo1
  );
  assert.equal(bulkRes.status, 200);
  assert.equal(bulkRes.data.summary.totalEvaluated, 3);
  assert.equal(bulkRes.data.summary.issuedCount, 1);
  assert.equal(bulkRes.data.summary.alreadyIssuedCount, 1);
  assert.equal(bulkRes.data.summary.ineligibleCount, 1);
  assert.equal(bulkRes.data.summary.skippedCount, 0);
  assert.equal(stores.certificates.length, 2);

  const cert2Res = bulkRes.data.results.find(
    (r: {studentUserId: string}) => r.studentUserId === String(ids.student2Id)
  );
  assert.equal(cert2Res.outcome, 'issued');
  assert.match(cert2Res.certificate.certificateCode, /^VOL-CERT-\d{4}-000002$/);
  const cert2Id = cert2Res.certificate.id as string;
  const cert2Code = cert2Res.certificate.certificateCode as string;

  assert.ok(
    stores.auditLogs.some((log) => log.action === 'CERTIFICATES_BULK_ISSUED')
  );

  // 7. NGO event certificate listing shows both certificates
  const ngoList = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates`,
    {},
    tokens.ngo1
  );
  assert.equal(ngoList.status, 200);
  assert.equal(ngoList.data.summary.total, 2);
  assert.equal(ngoList.data.summary.issuedCount, 2);
  assert.equal(ngoList.data.summary.revokedCount, 0);

  // 8. Student lists only personal certificates
  const student1List = await jsonFetch(
    '/api/student/certificates',
    {},
    tokens.student1
  );
  assert.equal(student1List.status, 200);
  assert.equal(student1List.data.total, 1);
  assert.equal(student1List.data.certificates[0].certificateCode, cert1Code);

  // 9. Student PDF download & cross-student protection
  const student1PdfRes = await fetch(
    `${srv.baseUrl}/api/student/certificates/${cert1Id}/pdf`,
    {headers: {Authorization: `Bearer ${tokens.student1}`}}
  );
  assert.equal(student1PdfRes.status, 200);
  assert.equal(
    student1PdfRes.headers.get('content-type'),
    'application/pdf'
  );
  assert.equal(
    student1PdfRes.headers.get('x-content-type-options'),
    'nosniff'
  );
  assert.equal(
    student1PdfRes.headers.get('cache-control'),
    'private, no-store'
  );
  assert.equal(
    student1PdfRes.headers.get('content-disposition'),
    `attachment; filename="volunteerly-certificate-${cert1Code}.pdf"`
  );
  const student1PdfBytes = new Uint8Array(await student1PdfRes.arrayBuffer());
  assert.equal(
    Buffer.from(student1PdfBytes.slice(0, 5)).toString('ascii'),
    '%PDF-'
  );

  const student2StealingPdf = await jsonFetch(
    `/api/student/certificates/${cert1Id}/pdf`,
    {},
    tokens.student2
  );
  assert.equal(student2StealingPdf.status, 403);

  // 10. NGO PDF download & cross-NGO protection
  const ngo1PdfRes = await fetch(
    `${srv.baseUrl}/api/ngo/certificates/${cert1Id}/pdf`,
    {headers: {Authorization: `Bearer ${tokens.ngo1}`}}
  );
  assert.equal(ngo1PdfRes.status, 200);
  assert.equal(ngo1PdfRes.headers.get('content-type'), 'application/pdf');
  const ngo1PdfBytes = new Uint8Array(await ngo1PdfRes.arrayBuffer());
  assert.equal(
    Buffer.from(ngo1PdfBytes.slice(0, 5)).toString('ascii'),
    '%PDF-'
  );

  const ngo2StealingPdf = await jsonFetch(
    `/api/ngo/certificates/${cert1Id}/pdf`,
    {},
    tokens.ngo2
  );
  assert.equal(ngo2StealingPdf.status, 403);

  // 11. Revocation checks: short reason rejected, cross-NGO rejected, valid NGO revocation succeeds & blocks PDFs
  const shortReason = await jsonFetch(
    `/api/ngo/certificates/${cert1Id}/revoke`,
    {method: 'PATCH', body: JSON.stringify({reason: 'bad'})},
    tokens.ngo1
  );
  assert.equal(shortReason.status, 400);

  const crossNgoRevoke = await jsonFetch(
    `/api/ngo/certificates/${cert1Id}/revoke`,
    {
      method: 'PATCH',
      body: JSON.stringify({reason: 'Unauthorized NGO attempt.'}),
    },
    tokens.ngo2
  );
  assert.equal(crossNgoRevoke.status, 403);

  const validRevoke = await jsonFetch(
    `/api/ngo/certificates/${cert1Id}/revoke`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        reason: 'Volunteer attendance record invalidated during post-event audit.',
      }),
    },
    tokens.ngo1
  );
  assert.equal(validRevoke.status, 200);
  assert.equal(validRevoke.data.revoked, true);
  assert.equal(validRevoke.data.certificate.status, 'revoked');

  assert.ok(
    stores.auditLogs.some(
      (log) =>
        log.action === 'CERTIFICATE_REVOKED' &&
        log.actorRole === 'ngo' &&
        String(log.actorUserId) === String(ids.ngo1Id) &&
        String(log.targetUserId) === String(ids.student1Id) &&
        (log.details as Record<string, unknown>)?.reason ===
          'Volunteer attendance record invalidated during post-event audit.'
    )
  );

  // Revoked PDFs are blocked for both student and NGO (409 Conflict)
  const studentRevokedPdf = await jsonFetch(
    `/api/student/certificates/${cert1Id}/pdf`,
    {},
    tokens.student1
  );
  assert.equal(studentRevokedPdf.status, 409);

  const ngoRevokedPdf = await jsonFetch(
    `/api/ngo/certificates/${cert1Id}/pdf`,
    {},
    tokens.ngo1
  );
  assert.equal(ngoRevokedPdf.status, 409);

  // Bulk issue after revocation skips revoked certificate cleanly
  const bulkAfterRevoke = await jsonFetch(
    `/api/ngo/events/${ids.event1Id}/certificates/bulk-issue`,
    {method: 'POST'},
    tokens.ngo1
  );
  assert.equal(bulkAfterRevoke.status, 200);
  assert.equal(bulkAfterRevoke.data.summary.skippedCount, 1);

  // 12. Public verification checks: valid, revoked, not_found, tampered HMAC, zero PII
  const verifyValid = await jsonFetch(`/api/certificates/verify/${cert2Code}`);
  assert.equal(verifyValid.status, 200);
  assert.equal(verifyValid.data.valid, true);
  assert.equal(verifyValid.data.status, 'valid');
  assert.equal(verifyValid.data.integrityVerified, true);
  assert.equal(verifyValid.headers.get('cache-control'), 'no-store');
  assert.equal(verifyValid.data.certificate.studentName, 'Meera Nair');

  const verifySummary = verifyValid.data.certificate as Record<string, unknown>;
  for (const forbiddenField of [
    'id',
    '_id',
    'eventId',
    'studentUserId',
    'ngoUserId',
    'attendanceId',
    'registrationId',
    'email',
    'phone',
    'studentRollNumber',
    'verificationHash',
  ]) {
    assert.equal(
      forbiddenField in verifySummary,
      false,
      `Public verification must never expose '${forbiddenField}'`
    );
  }

  const verifyRevoked = await jsonFetch(
    `/api/certificates/verify/${cert1Code}`
  );
  assert.equal(verifyRevoked.status, 200);
  assert.equal(verifyRevoked.data.valid, false);
  assert.equal(verifyRevoked.data.status, 'revoked');
  assert.equal(verifyRevoked.data.integrityVerified, true);
  assert.equal(
    verifyRevoked.data.certificate.revocationReason,
    'Volunteer attendance record invalidated during post-event audit.'
  );

  const verifyNotFound = await jsonFetch(
    '/api/certificates/verify/VOL-CERT-2026-999999'
  );
  assert.equal(verifyNotFound.status, 404);
  assert.equal(verifyNotFound.data.valid, false);
  assert.equal(verifyNotFound.data.status, 'not_found');
  assert.equal(verifyNotFound.data.integrityVerified, false);
  assert.equal(verifyNotFound.data.certificate, null);

  // Tamper stored certificate snapshot (invalid HMAC) -> 422 tampered & no snapshot leaked
  const storedCert2 = stores.certificates.find(
    (c) => String(c._id) === cert2Id
  )!;
  storedCert2.creditsEarned = 999;
  const verifyTampered = await jsonFetch(
    `/api/certificates/verify/${cert2Code}`
  );
  assert.equal(verifyTampered.status, 422);
  assert.equal(verifyTampered.data.valid, false);
  assert.equal(verifyTampered.data.status, 'tampered');
  assert.equal(verifyTampered.data.integrityVerified, false);
  assert.equal(verifyTampered.data.certificate, null);
});

test('Public certificate verification endpoint enforces dedicated rate limiting with 429 JSON response', async (t) => {
  const {app} = setupCertificateApiHarness(t, {verifyLimit: 3});
  const srv = await startTestServer(app);
  t.after(() => srv.close());

  for (let i = 1; i <= 3; i += 1) {
    const res = await fetch(
      `${srv.baseUrl}/api/certificates/verify/VOL-CERT-2026-000001`
    );
    assert.equal(res.status, 404);
  }

  const limitedRes = await fetch(
    `${srv.baseUrl}/api/certificates/verify/VOL-CERT-2026-000001`
  );
  assert.equal(limitedRes.status, 429);
  const limitedJson = await limitedRes.json();
  assert.equal(limitedJson.success, false);
  assert.equal(limitedJson.code, 'RATE_LIMIT_EXCEEDED');
});

test('NGO profile signatory updates and admin signatory suspension governance enforce certificate issuance controls', async (t) => {
  const {app, tokens, ids, stores} = setupCertificateApiHarness(t);
  const srv = await startTestServer(app);
  t.after(() => srv.close());

  async function apiReq(
    path: string,
    options: RequestInit = {},
    bearerToken?: string
  ) {
    const res = await fetch(`${srv.baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(bearerToken ? {Authorization: `Bearer ${bearerToken}`} : {}),
        ...(options.headers as Record<string, string> | undefined),
      },
    });
    const data = await res.json().catch(() => ({}));
    return {status: res.status, data};
  }

  // 1. NGO fetches and updates authorized signatory via self-service profile API
  const getProfileRes = await apiReq('/api/ngo/profile', {}, tokens.ngo1);
  assert.equal(getProfileRes.status, 200);
  assert.equal(
    getProfileRes.data.profile.authorizedSignatoryName,
    'Dr. Ananya Deshmukh'
  );

  const patchProfileRes = await apiReq(
    '/api/ngo/profile',
    {
      method: 'PATCH',
      body: JSON.stringify({
        authorizedSignatoryName: 'Raghavendra Iyer',
        authorizedSignatoryDesignation: 'Director of Operations',
      }),
    },
    tokens.ngo1
  );
  assert.equal(patchProfileRes.status, 200);
  assert.equal(
    patchProfileRes.data.profile.authorizedSignatoryName,
    'Raghavendra Iyer'
  );
  assert.ok(
    stores.auditLogs.some((l) => l.action === 'NGO_PROFILE_UPDATED')
  );

  // 2. Admin suspending certificate issuance authorization requires mandatory reason
  const missingReasonRes = await apiReq(
    `/api/admin/verifications/${ids.ngo1Id}/signatory`,
    {
      method: 'PATCH',
      body: JSON.stringify({certificateIssuanceAuthorized: false, reason: 'no'}),
    },
    tokens.admin
  );
  assert.equal(missingReasonRes.status, 400);

  // 3. Admin suspends NGO certificate issuance authorization -> 403 on issue/bulk-issue
  const suspendRes = await apiReq(
    `/api/admin/verifications/${ids.ngo1Id}/signatory`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        certificateIssuanceAuthorized: false,
        reason: 'Pending annual compliance review of signatory appointment.',
      }),
    },
    tokens.admin
  );
  assert.equal(suspendRes.status, 200);
  assert.equal(suspendRes.data.profile.certificateIssuanceAuthorized, false);
  assert.ok(
    stores.auditLogs.some((l) => l.action === 'NGO_SIGNATORY_UPDATED')
  );

  const blockedIssue = await apiReq(
    `/api/ngo/events/${ids.event1Id}/certificates/issue`,
    {
      method: 'POST',
      body: JSON.stringify({studentUserId: String(ids.student1Id)}),
    },
    tokens.ngo1
  );
  assert.equal(blockedIssue.status, 403);
  assert.match(String(blockedIssue.data.error || ''), /suspended or disabled/i);

  const blockedBulk = await apiReq(
    `/api/ngo/events/${ids.event1Id}/certificates/bulk-issue`,
    {method: 'POST'},
    tokens.ngo1
  );
  assert.equal(blockedBulk.status, 403);

  // 4. Admin restores issuance authorization -> certificate captures updated signatory snapshot
  const restoreRes = await apiReq(
    `/api/admin/verifications/${ids.ngo1Id}/signatory`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        certificateIssuanceAuthorized: true,
        authorizedSignatoryName: 'Raghavendra Iyer',
        authorizedSignatoryDesignation: 'Director of Operations',
      }),
    },
    tokens.admin
  );
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.data.profile.certificateIssuanceAuthorized, true);

  const issuedRes = await apiReq(
    `/api/ngo/events/${ids.event1Id}/certificates/issue`,
    {
      method: 'POST',
      body: JSON.stringify({studentUserId: String(ids.student1Id)}),
    },
    tokens.ngo1
  );
  assert.equal(issuedRes.status, 201);
  assert.equal(issuedRes.data.certificate.signatoryName, 'Raghavendra Iyer');
  assert.equal(
    issuedRes.data.certificate.signatoryDesignation,
    'Director of Operations'
  );
  assert.equal(
    String(issuedRes.data.certificate.issuedByUserId),
    String(ids.ngo1Id)
  );

  const verifyRes = await apiReq(
    `/api/certificates/verify/${issuedRes.data.certificate.certificateCode}`
  );
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.data.valid, true);
  assert.equal(verifyRes.data.certificate.signatoryName, 'Raghavendra Iyer');
  assert.equal(
    verifyRes.data.certificate.signatoryDesignation,
    'Director of Operations'
  );
});
