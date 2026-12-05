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
import {createCertificateVerifyLimiter} from '../backend/middleware/rateLimit.ts';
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
import {createCertificateRouter} from '../backend/routes/certificateRoutes.ts';
import ngoRoutes from '../backend/routes/ngoRoutes.ts';
import studentRoutes from '../backend/routes/studentRoutes.ts';
import {CertificateVerificationView} from '../frontend/src/components/CertificateVerificationView.tsx';
import {NgoCertificateManagement} from '../frontend/src/components/NgoCertificateManagement.tsx';
import {StudentCertificatesSection} from '../frontend/src/components/StudentCertificatesSection.tsx';
import {
  bulkIssueNgoEventCertificatesApi,
  downloadNgoCertificatePdfApi,
  downloadStudentCertificatePdfApi,
  fetchNgoEventCertificateEligibilityApi,
  fetchNgoEventCertificatesApi,
  fetchNgoEventsApi,
  fetchStudentCertificatesApi,
  issueNgoCertificateApi,
  revokeNgoCertificateApi,
  verifyPublicCertificateApi,
  type CertificateDto,
  type PublicCertificateVerificationResponse,
} from '../frontend/src/services/api.ts';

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
      result = result.slice(count);
      return chain;
    },
    limit(count: number) {
      result = result.slice(0, count);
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

test('Frontend certificate API integration covers NGO management, Student My Certificates, PDF downloads, verification states, and auth/role errors', async (t) => {
  const ngo1Id = new mongoose.Types.ObjectId();
  const ngo2Id = new mongoose.Types.ObjectId();
  const student1Id = new mongoose.Types.ObjectId();
  const student2Id = new mongoose.Types.ObjectId();
  const student3Id = new mongoose.Types.ObjectId();
  const event1Id = new mongoose.Types.ObjectId();

  const users: MemDoc[] = [
    {
      _id: ngo1Id,
      email: 'coordinator@sahyog.org',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-NGO-2026-0101',
      createdAt: new Date(),
    },
    {
      _id: ngo2Id,
      email: 'other@relief.org',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-NGO-2026-0102',
      createdAt: new Date(),
    },
    {
      _id: student1Id,
      email: 'ananya.private@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-2026-0201',
      createdAt: new Date(),
    },
    {
      _id: student2Id,
      email: 'rohan.private@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-2026-0202',
      createdAt: new Date(),
    },
    {
      _id: student3Id,
      email: 'tara.private@college.edu',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      uniquePlatformId: 'VOL-STU-2026-0203',
      createdAt: new Date(),
    },
  ];

  const studentProfiles: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      userId: student1Id,
      fullName: 'Ananya Verma',
      phone: '+91-9000011111',
      studentRollNumber: 'ROLL-2026-101',
      totalCredits: 20,
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      userId: student2Id,
      fullName: 'Rohan Iyer',
      phone: '+91-9000022222',
      studentRollNumber: 'ROLL-2026-102',
      totalCredits: 15,
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      userId: student3Id,
      fullName: 'Tara Deshmukh',
      phone: '+91-9000033333',
      studentRollNumber: 'ROLL-2026-103',
      totalCredits: 0,
      createdAt: new Date(),
    },
  ];

  const ngoProfiles: MemDoc[] = [
    {
      _id: new mongoose.Types.ObjectId(),
      userId: ngo1Id,
      organizationName: 'Sahyog Civic Foundation',
      authorizedSignatoryName: 'Rohan Kulkarni',
      authorizedSignatoryDesignation: 'Program Director',
      certificateIssuanceAuthorized: true,
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      userId: ngo2Id,
      organizationName: 'Other Aid Collective',
      authorizedSignatoryName: 'Priya Menon',
      authorizedSignatoryDesignation: 'Secretary',
      certificateIssuanceAuthorized: true,
      createdAt: new Date(),
    },
  ];

  const events: MemDoc[] = [
    {
      _id: event1Id,
      ngoUserId: ngo1Id,
      title: 'Community Literacy & Book Drive',
      description: 'Sorting donated books and tutoring local students.',
      category: 'Education',
      location: 'Pune Civic Center',
      isRemote: false,
      startDate: new Date('2026-10-12T08:00:00.000Z'),
      endDate: new Date('2026-10-12T14:00:00.000Z'),
      registrationDeadline: new Date('2026-10-10T18:00:00.000Z'),
      maxVolunteers: 20,
      creditAwardMode: 'per_hour',
      creditsOffered: 5,
      maxCreditsPerEvent: 25,
      requiredSkills: ['Teaching'],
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
      registeredAt: new Date('2026-10-01T10:00:00.000Z'),
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student2Id,
      status: 'registered',
      registeredAt: new Date('2026-10-02T10:00:00.000Z'),
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student3Id,
      status: 'approved',
      registeredAt: new Date('2026-10-03T10:00:00.000Z'),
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
      hoursServed: 4,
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
      hoursServed: 3,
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
      hoursServed: 2,
      verificationStatus: 'marked', // Pending verification -> ineligible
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
      credits: 20,
      type: 'earned',
      createdAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      eventId: event1Id,
      studentUserId: student2Id,
      attendanceId: att2Id,
      awardedByNgoId: ngo1Id,
      credits: 15,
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
  env.jwtSecret = 'frontend_certificate_test_jwt_secret_123456';
  process.env.CERTIFICATE_SIGNING_SECRET =
    'frontend_certificate_test_hmac_secret_123456';

  t.mock.method(User, 'findById', (id: unknown) =>
    makeSingleChain(users.find((u) => String(u._id) === String(id)) || null)
  );
  t.mock.method(User, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(users.filter((u) => matchesFilter(u, filter)))
  );
  t.mock.method(Event, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(events.filter((e) => matchesFilter(e, filter)))
  );
  t.mock.method(Event, 'findById', (id: unknown) =>
    makeSingleChain(events.find((e) => String(e._id) === String(id)) || null)
  );
  t.mock.method(Event, 'countDocuments', async (filter: Record<string, unknown>) =>
    events.filter((e) => matchesFilter(e, filter)).length
  );
  t.mock.method(StudentProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(studentProfiles.find((p) => matchesFilter(p, filter)) || null)
  );
  t.mock.method(StudentProfile, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(studentProfiles.filter((p) => matchesFilter(p, filter)))
  );
  t.mock.method(NgoProfile, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(ngoProfiles.find((n) => matchesFilter(n, filter)) || null)
  );
  t.mock.method(Registration, 'findOne', (filter: Record<string, unknown>) =>
    makeSingleChain(registrations.find((r) => matchesFilter(r, filter)) || null)
  );
  t.mock.method(Registration, 'find', (filter: Record<string, unknown>) =>
    makeQueryChain(registrations.filter((r) => matchesFilter(r, filter)))
  );
  t.mock.method(
    Registration,
    'countDocuments',
    async (filter: Record<string, unknown>) =>
      registrations.filter((r) => matchesFilter(r, filter)).length
  );
  t.mock.method(Task, 'countDocuments', async () => 0);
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
      if (update?.$set) Object.assign(cert, update.$set);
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
  app.use(express.json({limit: '1mb'}));
  app.use(cookieParser());
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/certificates', createCertificateRouter(createCertificateVerifyLimiter()));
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

  const ngo1Token = signSessionToken({
    userId: String(ngo1Id),
    role: 'ngo',
    scope: 'full',
  });
  const ngo2Token = signSessionToken({
    userId: String(ngo2Id),
    role: 'ngo',
    scope: 'full',
  });
  const student1Token = signSessionToken({
    userId: String(student1Id),
    role: 'student',
    scope: 'full',
  });
  const student2Token = signSessionToken({
    userId: String(student2Id),
    role: 'student',
    scope: 'full',
  });

  try {
    // 1. NGO completed events listing
    const completedEventsRes = await fetchNgoEventsApi(ngo1Token, {
      status: 'completed',
    });
    assert.equal(completedEventsRes.events.length, 1);
    assert.equal(completedEventsRes.events[0]._id, String(event1Id));

    // 2. NGO eligibility preview without exposing PII
    const eligRes = await fetchNgoEventCertificateEligibilityApi(
      ngo1Token,
      String(event1Id)
    );
    assert.equal(eligRes.summary.eligibleCount, 2);
    assert.equal(eligRes.summary.ineligibleCount, 1);
    const eligSerialized = JSON.stringify(eligRes);
    assert.equal(eligSerialized.includes('ananya.private@college.edu'), false);
    assert.equal(eligSerialized.includes('+91-9000011111'), false);
    assert.equal(eligSerialized.includes('ROLL-2026-101'), false);

    // 3. NGO individual issuance & list check
    const singleIssue = await issueNgoCertificateApi(
      ngo1Token,
      String(event1Id),
      String(student1Id)
    );
    assert.equal(singleIssue.issued, true);
    assert.equal(singleIssue.certificate.status, 'issued');
    assert.match(singleIssue.certificate.certificateCode, /^VOL-CERT-\d{4}-\d{6}$/);

    // 4. NGO bulk issue remaining eligible volunteers
    const bulkRes = await bulkIssueNgoEventCertificatesApi(
      ngo1Token,
      String(event1Id)
    );
    assert.equal(bulkRes.summary.issuedCount, 1);
    assert.equal(bulkRes.summary.alreadyIssuedCount, 1);
    assert.equal(bulkRes.summary.ineligibleCount, 1);

    const listRes = await fetchNgoEventCertificatesApi(ngo1Token, String(event1Id));
    assert.equal(listRes.summary.total, 2);
    assert.equal(listRes.summary.issuedCount, 2);

    // 5. NGO PDF download returns valid PDF bytes & filename
    const ngoPdf = await downloadNgoCertificatePdfApi(
      ngo1Token,
      singleIssue.certificate._id,
      singleIssue.certificate.certificateCode
    );
    assert.match(ngoPdf.contentType, /application\/pdf/);
    assert.match(ngoPdf.filename, /\.pdf$/i);
    const ngoPdfPrefix = Buffer.from(await ngoPdf.blob.arrayBuffer())
      .subarray(0, 5)
      .toString('utf8');
    assert.equal(ngoPdfPrefix, '%PDF-');

    // 6. Student My Certificates listing & PDF download
    const stu1Certs = await fetchStudentCertificatesApi(student1Token);
    assert.equal(stu1Certs.total, 1);
    assert.equal(stu1Certs.certificates[0].certificateCode, singleIssue.certificate.certificateCode);

    const stuPdf = await downloadStudentCertificatePdfApi(
      student1Token,
      stu1Certs.certificates[0]._id,
      stu1Certs.certificates[0].certificateCode
    );
    assert.match(stuPdf.contentType, /application\/pdf/);
    const stuPdfPrefix = Buffer.from(await stuPdf.blob.arrayBuffer())
      .subarray(0, 5)
      .toString('utf8');
    assert.equal(stuPdfPrefix, '%PDF-');

    // 7. Public verification: valid & not_found
    const validVerify = await verifyPublicCertificateApi(
      singleIssue.certificate.certificateCode
    );
    assert.equal(validVerify.status, 'valid');
    assert.equal(validVerify.valid, true);
    assert.equal(validVerify.integrityVerified, true);
    assert.equal(validVerify.certificate?.studentName, 'Ananya Verma');

    const notFoundVerify = await verifyPublicCertificateApi(
      'VOL-CERT-2026-999999'
    );
    assert.equal(notFoundVerify.status, 'not_found');
    assert.equal(notFoundVerify.valid, false);
    assert.equal(notFoundVerify.certificate, null);

    // 8. NGO revocation requires mandatory reason & updates verification + disables PDF downloads
    await assert.rejects(
      revokeNgoCertificateApi(ngo1Token, singleIssue.certificate._id, 'bad'),
      /5 characters/i
    );

    const revokeRes = await revokeNgoCertificateApi(
      ngo1Token,
      singleIssue.certificate._id,
      'Attendance audit correction after event review.'
    );
    assert.equal(revokeRes.revoked, true);
    assert.equal(revokeRes.certificate.status, 'revoked');

    await assert.rejects(
      downloadNgoCertificatePdfApi(ngo1Token, singleIssue.certificate._id),
      (err: Error & {status?: number}) => {
        assert.equal(err.status, 409);
        assert.match(err.message, /revoked/i);
        return true;
      }
    );
    await assert.rejects(
      downloadStudentCertificatePdfApi(student1Token, singleIssue.certificate._id),
      (err: Error & {status?: number}) => {
        assert.equal(err.status, 409);
        assert.match(err.message, /revoked/i);
        return true;
      }
    );

    const revokedVerify = await verifyPublicCertificateApi(
      singleIssue.certificate.certificateCode
    );
    assert.equal(revokedVerify.status, 'revoked');
    assert.equal(revokedVerify.valid, false);
    assert.match(
      revokedVerify.certificate?.revocationReason || '',
      /Attendance audit correction/
    );

    // 9. Tampered certificate returns structured tampered status (422)
    const rohanCert = listRes.certificates.find(
      (c) => c.studentUserId === String(student2Id)
    );
    assert.ok(rohanCert);
    const storedRohanCert = certificates.find(
      (c) => String(c._id) === rohanCert._id
    );
    assert.ok(storedRohanCert);
    storedRohanCert.hoursServed = 99; // tamper without updating HMAC

    const tamperedVerify = await verifyPublicCertificateApi(rohanCert.certificateCode);
    assert.equal(tamperedVerify.status, 'tampered');
    assert.equal(tamperedVerify.valid, false);
    assert.equal(tamperedVerify.integrityVerified, false);
    assert.equal(tamperedVerify.certificate, null);

    // 10. Auth & Cross-role / Ownership checks return clean HTTP status errors
    await assert.rejects(
      fetchStudentCertificatesApi('invalid.jwt.token'),
      (err: Error & {status?: number}) => err.status === 401
    );
    await assert.rejects(
      fetchNgoEventCertificatesApi(student1Token, String(event1Id)),
      (err: Error & {status?: number}) => err.status === 403
    );
    await assert.rejects(
      fetchNgoEventCertificatesApi(ngo2Token, String(event1Id)),
      (err: Error & {status?: number}) => err.status === 403
    );
    await assert.rejects(
      downloadStudentCertificatePdfApi(student2Token, singleIssue.certificate._id),
      (err: Error & {status?: number}) => err.status === 403
    );
  } finally {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    env.jwtSecret = origJwt;
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    }
  }
});

test('CertificateVerificationView, StudentCertificatesSection, and NgoCertificateManagement render all states and safety contracts', () => {
  // 1. Public Verification states: valid, revoked, not_found, tampered
  const validResult: PublicCertificateVerificationResponse = {
    success: true,
    valid: true,
    status: 'valid',
    integrityVerified: true,
    message: 'Certificate is authentic and verified.',
    certificate: {
      certificateCode: 'VOL-CERT-2026-000001',
      status: 'issued',
      studentName: 'Ananya Verma',
      studentPlatformId: 'VOL-STU-2026-0201',
      ngoName: 'Sahyog Civic Foundation',
      ngoPlatformId: 'VOL-NGO-2026-0101',
      eventTitle: 'Community Literacy Drive',
      eventStartDate: '2026-10-12T08:00:00.000Z',
      eventEndDate: '2026-10-12T14:00:00.000Z',
      hoursServed: 4,
      creditsEarned: 20,
      issuedAt: '2026-10-15T10:00:00.000Z',
      revokedAt: null,
      revocationReason: '',
    },
  };

  const validHtml = renderToStaticMarkup(
    React.createElement(CertificateVerificationView, {
      initialCode: 'VOL-CERT-2026-000001',
      initialResult: validResult,
      onBack: () => {},
      backLabel: 'Back to Portal',
    })
  );
  assert.match(validHtml, /Verified Authentic Certificate/);
  assert.match(validHtml, /VOL-CERT-2026-000001/);
  assert.match(validHtml, /VOL-STU-2026-0201/);
  assert.match(validHtml, /Back to Portal/);

  const revokedResult: PublicCertificateVerificationResponse = {
    success: true,
    valid: false,
    status: 'revoked',
    integrityVerified: true,
    message: 'This certificate was revoked by the issuing organization.',
    certificate: {
      ...validResult.certificate!,
      status: 'revoked',
      revokedAt: '2026-10-20T09:00:00.000Z',
      revocationReason: 'Attendance audit mismatch',
    },
  };
  const revokedHtml = renderToStaticMarkup(
    React.createElement(CertificateVerificationView, {
      initialResult: revokedResult,
    })
  );
  assert.match(revokedHtml, /Certificate Revoked/);
  assert.match(revokedHtml, /Attendance audit mismatch/);

  const notFoundHtml = renderToStaticMarkup(
    React.createElement(CertificateVerificationView, {
      initialResult: {
        success: false,
        valid: false,
        status: 'not_found',
        integrityVerified: false,
        message: 'No certificate matches that code.',
        certificate: null,
      },
    })
  );
  assert.match(notFoundHtml, /Certificate Not Found/);

  const tamperedHtml = renderToStaticMarkup(
    React.createElement(CertificateVerificationView, {
      initialResult: {
        success: false,
        valid: false,
        status: 'tampered',
        integrityVerified: false,
        message: 'Certificate integrity verification failed.',
        certificate: null,
      },
    })
  );
  assert.match(tamperedHtml, /Integrity Verification Failed/);
  assert.equal(tamperedHtml.includes('Ananya Verma'), false);

  // 2. Student My Certificates section: issued + revoked disabled PDF + empty state
  const sampleCertificates: CertificateDto[] = [
    {
      id: 'cert1',
      _id: 'cert1',
      certificateCode: 'VOL-CERT-2026-000001',
      eventId: 'ev1',
      studentUserId: 'stu1',
      ngoUserId: 'ngo1',
      attendanceId: 'att1',
      registrationId: 'reg1',
      studentPlatformId: 'VOL-STU-2026-0201',
      ngoPlatformId: 'VOL-NGO-2026-0101',
      studentName: 'Ananya Verma',
      ngoName: 'Sahyog Civic Foundation',
      eventTitle: 'Community Literacy Drive',
      eventStartDate: '2026-10-12T08:00:00.000Z',
      eventEndDate: '2026-10-12T14:00:00.000Z',
      hoursServed: 4,
      creditsEarned: 20,
      issuedAt: '2026-10-15T10:00:00.000Z',
      status: 'issued',
      revokedAt: null,
      revocationReason: '',
    },
    {
      id: 'cert2',
      _id: 'cert2',
      certificateCode: 'VOL-CERT-2026-000002',
      eventId: 'ev2',
      studentUserId: 'stu1',
      ngoUserId: 'ngo1',
      attendanceId: 'att2',
      registrationId: 'reg2',
      studentPlatformId: 'VOL-STU-2026-0201',
      ngoPlatformId: 'VOL-NGO-2026-0101',
      studentName: 'Ananya Verma',
      ngoName: 'Sahyog Civic Foundation',
      eventTitle: 'Coastal Cleanup Initiative',
      eventStartDate: '2026-09-12T08:00:00.000Z',
      eventEndDate: '2026-09-12T14:00:00.000Z',
      hoursServed: 5,
      creditsEarned: 25,
      issuedAt: '2026-09-15T10:00:00.000Z',
      status: 'revoked',
      revokedAt: '2026-09-20T10:00:00.000Z',
      revocationReason: 'Duplicate attendance entry corrected',
    },
  ];

  const studentCertHtml = renderToStaticMarkup(
    React.createElement(StudentCertificatesSection, {
      token: 'tok',
      initialCertificates: sampleCertificates,
    })
  );
  assert.match(studentCertHtml, /My Certificates/);
  assert.match(studentCertHtml, /VOL-CERT-2026-000001/);
  assert.match(studentCertHtml, /Download PDF/);
  assert.match(studentCertHtml, /PDF Disabled \(Revoked\)/);
  assert.match(studentCertHtml, /Duplicate attendance entry corrected/);
  assert.match(studentCertHtml, /href="\/verify\/VOL-CERT-2026-000001"/);

  const studentEmptyHtml = renderToStaticMarkup(
    React.createElement(StudentCertificatesSection, {
      token: 'tok',
      initialCertificates: [],
    })
  );
  assert.match(studentEmptyHtml, /No certificates found/);

  // 3. NGO Certificate Management shell SSR safety
  const ngoMgmtHtml = renderToStaticMarkup(
    React.createElement(NgoCertificateManagement, {token: 'tok'})
  );
  assert.match(ngoMgmtHtml, /Certificate Management/);
  assert.match(ngoMgmtHtml, /Refresh Events/);
});
