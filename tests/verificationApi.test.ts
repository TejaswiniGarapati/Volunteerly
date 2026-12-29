import assert from 'node:assert/strict';
import http from 'node:http';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {v2 as cloudinary} from 'cloudinary';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {globalErrorHandler} from '../backend/middleware/errorHandler.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Counter} from '../backend/models/Counter.ts';
import {McaDatasetImport} from '../backend/models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../backend/models/McaDatasetRecord.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {VerificationLog} from '../backend/models/VerificationLog.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import authRoutes from '../backend/routes/authRoutes.ts';
import {evaluateNgoApprovalPolicy} from '../backend/utils/verificationPolicy.ts';

interface MockDoc extends Record<string, unknown> {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  save?: () => Promise<MockDoc>;
}

function makeQueryChain<T extends MockDoc>(rows: T[]) {
  let result = [...rows];
  const chain = {
    select(_proj: string) {
      return chain;
    },
    sort(spec: Record<string, 1 | -1>) {
      const [field, dir] = Object.entries(spec)[0] || ['createdAt', -1];
      result = [...result].sort((a, b) => {
        const av = a[field] instanceof Date ? (a[field] as Date).getTime() : String(a[field] ?? '');
        const bv = b[field] instanceof Date ? (b[field] as Date).getTime() : String(b[field] ?? '');
        if (av === bv) return 0;
        return dir === -1 ? (av < bv ? 1 : -1) : av > bv ? 1 : -1;
      });
      return chain;
    },
    skip(n: number) {
      result = result.slice(Math.max(0, n));
      return chain;
    },
    limit(n: number) {
      if (n > 0) result = result.slice(0, n);
      return chain;
    },
    lean() {
      return Promise.resolve(result);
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

function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    if (
      expected &&
      typeof expected === 'object' &&
      '$in' in (expected as Record<string, unknown>)
    ) {
      const list = ((expected as {$in: unknown[]}).$in || []).map((v) => String(v));
      return list.includes(String(actual));
    }
    return String(actual) === String(expected);
  });
}

function createFakePdfBlob(): Blob {
  // Valid PDF magic bytes %PDF-1.4 so Multer + file verification accept it cleanly
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  return new Blob([pdfBytes], {type: 'application/pdf'});
}

function buildNgoFormData(overrides: Record<string, string> = {}): FormData {
  const fd = new FormData();
  const base: Record<string, string> = {
    organizationName: 'Seva Bharati Foundation',
    registrationNumber: 'U85300DL2021NPL381234',
    organizationType: 'Section 8 Company',
    city: 'New Delhi',
    state: 'Delhi',
    incorporationDate: '2021-05-14',
    address: '12 Connaught Place, New Delhi',
    website: 'https://sevabharati.example.org',
    contactPersonName: 'Ananya Sharma',
    contactPhone: '9876543210',
    email: `ngo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.org`,
    missionStatement:
      'Delivering community literacy, youth volunteering, and public health outreach across underserved districts.',
    docType: 'registration_certificate',
    identityDocType: 'masked_aadhaar',
    identityConsent: 'true',
    maskedAadhaarConfirmed: 'true',
    maskedLast4: '5678',
    ...overrides,
  };
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && v !== '') {
      fd.append(k, v);
    }
  }
  fd.append('registrationProof', createFakePdfBlob(), 'registration_certificate.pdf');
  fd.append('identityProof', createFakePdfBlob(), 'rep_masked_aadhaar.pdf');
  fd.append('signingAuthorityProof', createFakePdfBlob(), 'signing_authority.pdf');
  return fd;
}

async function setupIsolatedHarness(t: test.TestContext) {
  const users: MockDoc[] = [];
  const ngoProfiles: MockDoc[] = [];
  const studentProfiles: MockDoc[] = [];
  const verificationLogs: MockDoc[] = [];
  const auditLogs: MockDoc[] = [];
  const notifications: MockDoc[] = [];
  const counters = new Map<string, number>();

  const adminId = new mongoose.Types.ObjectId();
  const studentActorId = new mongoose.Types.ObjectId();
  const ngoActorId = new mongoose.Types.ObjectId();

  const attachSave = (collection: MockDoc[], doc: MockDoc): MockDoc => {
    doc.save = async () => {
      doc.updatedAt = new Date();
      const idx = collection.findIndex((d) => String(d._id) === String(doc._id));
      if (idx >= 0) collection[idx] = doc;
      return doc;
    };
    return doc;
  };

  users.push(
    attachSave(users, {
      _id: adminId,
      email: 'admin@volunteerly.test',
      role: 'admin',
      status: 'approved',
      mustChangePassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachSave(users, {
      _id: studentActorId,
      email: 'student.actor@volunteerly.test',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachSave(users, {
      _id: ngoActorId,
      email: 'ngo.actor@volunteerly.test',
      role: 'ngo',
      status: 'approved',
      mustChangePassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );

  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  const origEnvSnapshot = {
    jwtSecret: env.jwtSecret,
    cloudinary: {...env.cloudinary},
    dataGovIn: {...env.dataGovIn},
    resend: {...env.resend},
  };

  env.jwtSecret = 'isolated_test_jwt_secret_key_for_verification_suite';
  env.cloudinary.cloudName = 'test-cloud';
  env.cloudinary.apiKey = 'test-key';
  env.cloudinary.apiSecret = 'test-secret';
  env.resend.apiKey = ''; // Keep transactional mailer non-networked during isolated API tests
  env.resend.fromEmail = '';

  // Mock Mongoose static operations in memory (zero calls to live MongoDB Atlas)
  t.mock.method(User, 'exists', async (filter: Record<string, unknown>) => {
    const found = users.find((u) => matchesFilter(u, filter));
    return found ? {_id: found._id} : null;
  });
  t.mock.method(User, 'findById', async (id: unknown) => {
    return users.find((u) => String(u._id) === String(id)) || null;
  });
  t.mock.method(User, 'find', (filter: Record<string, unknown>) => {
    return makeQueryChain(users.filter((u) => matchesFilter(u, filter)));
  });
  t.mock.method(User, 'countDocuments', async (filter: Record<string, unknown> = {}) => {
    return users.filter((u) => matchesFilter(u, filter)).length;
  });
  t.mock.method(User, 'create', async (payload: Record<string, unknown>) => {
    const now = new Date();
    const doc = attachSave(users, {
      _id: new mongoose.Types.ObjectId(),
      createdAt: now,
      updatedAt: now,
      ...payload,
    });
    users.push(doc);
    return doc;
  });
  t.mock.method(User, 'deleteOne', async (filter: Record<string, unknown>) => {
    const idx = users.findIndex((u) => matchesFilter(u, filter));
    if (idx >= 0) users.splice(idx, 1);
    return {deletedCount: idx >= 0 ? 1 : 0};
  });

  t.mock.method(StudentProfile, 'find', (filter: Record<string, unknown>) => {
    return makeQueryChain(studentProfiles.filter((p) => matchesFilter(p, filter)));
  });
  t.mock.method(StudentProfile, 'findOne', async (filter: Record<string, unknown>) => {
    return studentProfiles.find((p) => matchesFilter(p, filter)) || null;
  });

  t.mock.method(NgoProfile, 'exists', async (filter: Record<string, unknown>) => {
    const found = ngoProfiles.find((p) => matchesFilter(p, filter));
    return found ? {_id: found._id} : null;
  });
  t.mock.method(NgoProfile, 'findOne', async (filter: Record<string, unknown>) => {
    return ngoProfiles.find((p) => matchesFilter(p, filter)) || null;
  });
  t.mock.method(NgoProfile, 'find', (filter: Record<string, unknown>) => {
    return makeQueryChain(ngoProfiles.filter((p) => matchesFilter(p, filter)));
  });
  t.mock.method(NgoProfile, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new NgoProfile(payload);
    await modelDoc.validate();
    const obj = modelDoc.toObject() as unknown as MockDoc;
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    ngoProfiles.push(obj);
    return obj;
  });

  t.mock.method(VerificationLog, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new VerificationLog(payload);
    await modelDoc.validate();
    const obj = modelDoc.toObject() as unknown as MockDoc;
    obj.createdAt = new Date(Date.now() + verificationLogs.length);
    obj.updatedAt = obj.createdAt;
    verificationLogs.push(obj);
    return obj;
  });
  t.mock.method(VerificationLog, 'find', (filter: Record<string, unknown>) => {
    return makeQueryChain(verificationLogs.filter((l) => matchesFilter(l, filter)));
  });

  t.mock.method(AuditLog, 'create', async (payload: Record<string, unknown>) => {
    const now = new Date(Date.now() + auditLogs.length);
    const obj: MockDoc = {
      _id: new mongoose.Types.ObjectId(),
      createdAt: now,
      updatedAt: now,
      ...payload,
    };
    auditLogs.push(obj);
    return obj;
  });
  t.mock.method(AuditLog, 'find', (filter: Record<string, unknown>) => {
    return makeQueryChain(auditLogs.filter((a) => matchesFilter(a, filter)));
  });
  t.mock.method(AuditLog, 'countDocuments', async (filter: Record<string, unknown> = {}) => {
    return auditLogs.filter((a) => matchesFilter(a, filter)).length;
  });

  t.mock.method(Notification, 'create', async (payload: Record<string, unknown>) => {
    const now = new Date();
    const obj: MockDoc = {
      _id: new mongoose.Types.ObjectId(),
      createdAt: now,
      updatedAt: now,
      ...payload,
    };
    notifications.push(obj);
    return obj;
  });

  t.mock.method(
    Counter,
    'findOneAndUpdate',
    async (filter: {key: string}) => {
      const next = (counters.get(filter.key) || 0) + 1;
      counters.set(filter.key, next);
      return {key: filter.key, seq: next};
    }
  );

  t.mock.method(McaDatasetRecord, 'findOne', () => ({
    sort: () => ({
      lean: async () => null,
    }),
    lean: async () => null,
  }));
  t.mock.method(McaDatasetRecord, 'countDocuments', async () => 0);
  t.mock.method(McaDatasetImport, 'findOne', () => ({
    lean: async () => null,
  }));
  t.mock.method(McaDatasetImport, 'find', () => makeQueryChain([]));

  // Mock Cloudinary private upload stream in memory
  t.mock.method(cloudinary, 'config', () => ({}));
  t.mock.method(
    cloudinary.uploader,
    'upload_stream',
    (
      _opts: Record<string, unknown>,
      cb: (err: Error | null, res?: Record<string, unknown>) => void
    ) => {
      const stream = new PassThrough();
      stream.on('finish', () => {
        cb(null, {
          public_id: `volunteerly/private-docs/ngos/mock_${Date.now()}`,
          resource_type: 'raw',
          format: 'pdf',
          bytes: 128,
        });
      });
      return stream;
    }
  );
  t.mock.method(cloudinary.uploader, 'destroy', async () => ({result: 'ok'}));

  const app = express();
  app.use(express.json({limit: '1mb'}));
  app.use(express.urlencoded({extended: true, limit: '1mb'}));
  app.use(cookieParser());
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const adminToken = signSessionToken({
    userId: String(adminId),
    role: 'admin',
    scope: 'full',
  });
  const studentToken = signSessionToken({
    userId: String(studentActorId),
    role: 'student',
    scope: 'full',
  });
  const ngoToken = signSessionToken({
    userId: String(ngoActorId),
    role: 'ngo',
    scope: 'full',
  });

  const cleanup = async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    } else {
      delete (mongoose.connection as unknown as {readyState?: number}).readyState;
    }
    env.jwtSecret = origEnvSnapshot.jwtSecret;
    env.cloudinary.cloudName = origEnvSnapshot.cloudinary.cloudName;
    env.cloudinary.apiKey = origEnvSnapshot.cloudinary.apiKey;
    env.cloudinary.apiSecret = origEnvSnapshot.cloudinary.apiSecret;
    env.dataGovIn.apiKey = origEnvSnapshot.dataGovIn.apiKey;
    env.dataGovIn.mcaResourceId = origEnvSnapshot.dataGovIn.mcaResourceId;
    env.resend = origEnvSnapshot.resend;
  };

  return {
    baseUrl,
    adminToken,
    studentToken,
    ngoToken,
    store: {users, ngoProfiles, verificationLogs, auditLogs},
    cleanup,
  };
}

test('NGO registration supports all 5 primary legal types, conditional field validation, optional secondary registrations, and non-mandatory FCRA', async (t) => {
  const ctx = await setupIsolatedHarness(t);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(ctx.baseUrl)) return originalFetch(url, init);
    throw new Error('connect EHOSTUNREACH 164.100.61.198:443');
  };
  env.dataGovIn.apiKey = 'TEST_KEY';
  env.dataGovIn.mcaResourceId = 'res-mca';

  try {
    // 1. Validation rejections for missing/invalid conditional fields
    const badSection8 = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Section 8 Company',
        registrationNumber: 'INVALID_CIN',
      }),
    });
    assert.equal(badSection8.status, 400);

    const badSociety = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Registered Society',
        registrationNumber: 'SOC/AP/2021/4421',
        state: 'Andhra Pradesh',
        district: '',
        registrationYear: '2021',
      }),
    });
    assert.equal(badSociety.status, 400);

    const badTrust = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Registered Trust',
        registrationNumber: 'E-14521/Pune',
        registeringAuthority: '',
        state: 'Maharashtra',
        incorporationDate: '2019-03-20',
      }),
    });
    assert.equal(badTrust.status, 400);

    const badDarpan = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'NGO with NGO Darpan ID',
        registrationNumber: 'BAD-DARPAN',
        docType: 'darpan_certificate',
      }),
    });
    assert.equal(badDarpan.status, 400);

    const badFcra = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'FCRA Registered Association',
        registrationNumber: '12',
        docType: 'fcra_certificate',
      }),
    });
    assert.equal(badFcra.status, 400);

    // 2. Valid Section 8 Company (WITHOUT FCRA — proves FCRA is not required) + optional Darpan secondary
    const s8Res = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Section 8 Company',
        registrationNumber: 'U85300DL2021NPL381234',
        state: 'Delhi',
        incorporationDate: '2021-05-14',
        darpanId: 'DL/2022/0310011',
      }),
    });
    assert.equal(s8Res.status, 201);
    const s8Json = (await s8Res.json()) as {
      application: {
        userId: string;
        officialVerification: {standardStatus: string};
        secondaryVerifications: Array<{adapterKey: string; standardStatus: string}>;
      };
    };
    assert.equal(
      s8Json.application.officialVerification.standardStatus,
      'MANUAL_VERIFICATION_REQUIRED'
    );
    assert.equal(s8Json.application.secondaryVerifications.length, 1);
    assert.equal(s8Json.application.secondaryVerifications[0].adapterKey, 'ngoDarpanService');
    assert.equal(
      s8Json.application.secondaryVerifications[0].standardStatus,
      'MANUAL_VERIFICATION_REQUIRED'
    );

    // 3. Valid Registered Society with optional Darpan + FCRA
    const socRes = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Registered Society',
        registrationNumber: 'SOC/AP/2021/4421',
        state: 'Andhra Pradesh',
        district: 'Guntur',
        registrationYear: '2021',
        darpanId: 'AP/2021/0299111',
        fcraRegistrationNumber: '010180222',
        fcraValidUntil: '2028-12-31',
        fcraCategory: 'Social',
      }),
    });
    assert.equal(socRes.status, 201);

    // 4. Valid Registered Trust (no FCRA, no Darpan)
    const trustRes = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Registered Trust',
        registrationNumber: 'E-14521/Pune',
        registeringAuthority: 'Charity Commissioner Maharashtra',
        state: 'Maharashtra',
        incorporationDate: '2019-03-20',
        docType: 'trust_deed',
      }),
    });
    assert.equal(trustRes.status, 201);

    // 5. Valid NGO with NGO Darpan ID
    const darpanRes = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'NGO with NGO Darpan ID',
        registrationNumber: 'AP/2020/0251111',
        state: 'Andhra Pradesh',
        docType: 'darpan_certificate',
      }),
    });
    assert.equal(darpanRes.status, 201);

    // 6. Valid FCRA Registered Association
    const fcraRes = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'FCRA Registered Association',
        registrationNumber: '231661489',
        state: 'Delhi',
        docType: 'fcra_certificate',
      }),
    });
    assert.equal(fcraRes.status, 201);
    assert.equal(ctx.store.ngoProfiles.length, 5);
  } finally {
    globalThis.fetch = originalFetch;
    await ctx.cleanup();
  }
});

test('Admin verification endpoints enforce RBAC, record standardized statuses & mandatory manual review evidence, and block conflicting/unverified approvals', async (t) => {
  const ctx = await setupIsolatedHarness(t);
  const originalFetch = globalThis.fetch;

  let mcaMode: 'match' | 'mismatch' | 'unavailable' = 'unavailable';

  env.dataGovIn.apiKey = 'TEST_DATA_GOV_KEY';
  env.dataGovIn.mcaResourceId = 'res-mca-001';

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(ctx.baseUrl)) return originalFetch(url, init);
    if (u.includes('api.data.gov.in')) {
      if (mcaMode === 'unavailable') {
        throw new Error('connect EHOSTUNREACH 164.100.61.198:443');
      }
      if (!u.includes('filters%5B')) {
        return new Response(
          JSON.stringify({
            title: 'MCA Company Master Data',
            updated_date: '2026-10-01',
            field: [{id: 'CIN', name: 'CIN'}],
            records: [{CIN: 'U85300DL2021NPL381234'}],
          }),
          {status: 200}
        );
      }
      return new Response(
        JSON.stringify({
          title: 'MCA Company Master Data',
          updated_date: '2026-10-01',
          records: [
            {
              CIN: 'U85300DL2021NPL381234',
              CompanyName:
                mcaMode === 'match'
                  ? 'SEVA BHARATI FOUNDATION'
                  : 'TOTALLY DIFFERENT COMPANY LTD',
              CompanyStatus: 'Active',
              CompanyCategory: 'Company limited by Guarantee',
              CompanySubCategory: 'Non-govt company',
              CompanyClass: 'Private',
              CompanyRegistrationdate_date: '2021-05-14',
              CompanyROCcode: 'RoC-Delhi',
              CompanyStateCode: 'DL',
              Registered_Office_Address: '12 Connaught Place, New Delhi',
            },
          ],
        }),
        {status: 200}
      );
    }
    throw new Error(`Unexpected external fetch in test: ${u}`);
  };

  try {
    const regRes = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Section 8 Company',
        registrationNumber: 'U85300DL2021NPL381234',
        organizationName: 'Seva Bharati Foundation',
        state: 'Delhi',
        incorporationDate: '2021-05-14',
        darpanId: 'DL/2022/0310011',
      }),
    });
    assert.equal(regRes.status, 201);
    const {
      application: {userId: ngoUserId},
    } = (await regRes.json()) as {application: {userId: string}};

    // 1. Authorization enforcement: unauthenticated 401 & non-admin 403
    const unauthQueue = await originalFetch(`${ctx.baseUrl}/api/admin/verifications`);
    assert.equal(unauthQueue.status, 401);

    const studentVerifyAttempt = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/verify-official`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.studentToken}`,
        },
        body: JSON.stringify({source: 'all'}),
      }
    );
    assert.equal(studentVerifyAttempt.status, 403);

    const ngoApproveAttempt = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.ngoToken}`},
      }
    );
    assert.equal(ngoApproveAttempt.status, 403);

    // 2. SOURCE_UNAVAILABLE + MANUAL_VERIFICATION_REQUIRED never allow approval
    const blockedApprove1 = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    assert.equal(blockedApprove1.status, 400);
    const blockedJson1 = (await blockedApprove1.json()) as {
      approvalEligibility: {eligible: boolean; primaryStatus: string; hasConflict: boolean};
    };
    assert.equal(blockedJson1.approvalEligibility.eligible, false);
    assert.equal(
      blockedJson1.approvalEligibility.primaryStatus,
      'MANUAL_VERIFICATION_REQUIRED'
    );
    assert.equal(blockedJson1.approvalEligibility.hasConflict, false);

    // 3. Conflicting primary VERIFIED_MATCH + manual secondary MISMATCH (discrepancy_found) -> blocked with hasConflict: true
    mcaMode = 'match';

    const multiRunRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/verify-official`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.adminToken}`,
        },
        body: JSON.stringify({source: 'all'}),
      }
    );
    assert.equal(multiRunRes.status, 200);
    const multiRunJson = (await multiRunRes.json()) as {
      verificationLogs: Array<{standardStatus: string}>;
      approvalEligibility: {
        eligible: boolean;
        hasConflict: boolean;
        primaryStatus: string;
        secondaryStatuses: Array<{status: string}>;
      };
    };
    assert.equal(multiRunJson.verificationLogs.length, 2);
    assert.equal(multiRunJson.approvalEligibility.primaryStatus, 'VERIFIED_MATCH');
    assert.equal(
      multiRunJson.approvalEligibility.secondaryStatuses[0].status,
      'MANUAL_VERIFICATION_REQUIRED'
    );
    assert.equal(multiRunJson.approvalEligibility.eligible, false);

    // Record manual Darpan discrepancy -> produces VERIFIED_MATCH vs MISMATCH conflict
    const darpanDiscrepancyRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/ngo-log`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.adminToken}`,
        },
        body: JSON.stringify({
          verificationSource: 'NGO Darpan',
          referenceDetails: 'DL/2022/0310011 mismatch on Darpan portal',
          supportingEvidence: 'Darpan portal screenshot showing different entity name',
          dateChecked: '2026-12-02',
          verificationResult: 'discrepancy_found',
          adminRemarks: 'Name mismatch observed manually on official NGO Darpan portal.',
        }),
      }
    );
    assert.equal(darpanDiscrepancyRes.status, 201);

    const conflictQueueRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications?role=ngo&status=pending`,
      {
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    const conflictQueueJson = (await conflictQueueRes.json()) as {
      items: Array<{
        user: {id: string};
        approvalEligibility: {eligible: boolean; hasConflict: boolean; secondaryStatuses: Array<{status: string}>};
      }>;
    };
    const conflictItem = conflictQueueJson.items.find((i) => i.user.id === ngoUserId);
    assert.ok(conflictItem);
    assert.equal(conflictItem.approvalEligibility.secondaryStatuses[0].status, 'MISMATCH');
    assert.equal(conflictItem.approvalEligibility.hasConflict, true);
    assert.equal(conflictItem.approvalEligibility.eligible, false);

    const blockedConflictApprove = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    assert.equal(blockedConflictApprove.status, 400);

    // 4. Manual verification requires BOTH adminRemarks AND supportingEvidence
    const missingEvidenceRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/ngo-log`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.adminToken}`,
        },
        body: JSON.stringify({
          verificationSource: 'NGO Darpan',
          referenceDetails: 'DL/2022/0310011',
          supportingEvidence: '   ',
          dateChecked: '2026-12-02',
          verificationResult: 'verified',
          adminRemarks: 'Verified Darpan certificate uploaded by applicant.',
        }),
      }
    );
    assert.equal(missingEvidenceRes.status, 400);

    const missingRemarksRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/ngo-log`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.adminToken}`,
        },
        body: JSON.stringify({
          verificationSource: 'NGO Darpan',
          referenceDetails: 'DL/2022/0310011',
          supportingEvidence: 'Darpan PDF Certificate #DL-2022-0310011',
          dateChecked: '2026-12-02',
          verificationResult: 'verified',
          adminRemarks: '',
        }),
      }
    );
    assert.equal(missingRemarksRes.status, 400);

    // 5. Valid manual review resolves secondary conflict -> creates BOTH VerificationLog and AuditLog
    const auditBeforeManual = ctx.store.auditLogs.length;
    const validManualRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/ngo-log`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.adminToken}`,
        },
        body: JSON.stringify({
          verificationSource: 'NGO Darpan',
          referenceDetails: 'DL/2022/0310011 verified via certificate',
          supportingEvidence: 'Uploaded Darpan Certificate PDF & name amendment order',
          dateChecked: '2026-12-02',
          verificationResult: 'verified',
          adminRemarks: 'Confirmed legal name matches amendment gazette uploaded by NGO.',
        }),
      }
    );
    assert.equal(validManualRes.status, 201);
    assert.equal(ctx.store.auditLogs.length, auditBeforeManual + 1);
    assert.equal(
      ctx.store.auditLogs[ctx.store.auditLogs.length - 1].action,
      'NGO_MANUAL_VERIFICATION_RECORDED'
    );

    // 6. Admin verification queue shows complete history and eligible status; approval now succeeds
    const queueRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications?role=ngo&status=pending`,
      {
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    assert.equal(queueRes.status, 200);
    const queueJson = (await queueRes.json()) as {
      items: Array<{
        user: {id: string};
        verificationLogs: unknown[];
        approvalEligibility: {eligible: boolean; hasConflict: boolean};
      }>;
    };
    const item = queueJson.items.find((i) => i.user.id === ngoUserId);
    assert.ok(item);
    assert.equal(item.approvalEligibility.eligible, true);
    assert.equal(item.approvalEligibility.hasConflict, false);
    assert.ok(item.verificationLogs.length >= 5);

    const approveOk = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    assert.equal(approveOk.status, 200);
    const approveJson = (await approveOk.json()) as {uniquePlatformId: string};
    assert.match(approveJson.uniquePlatformId, /^VOL-NGO-/);
  } finally {
    globalThis.fetch = originalFetch;
    await ctx.cleanup();
  }
});

test('Legacy NGO applications and verification logs remain backward-compatible with approval policy', () => {
  const legacyPendingPolicy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Trust',
      additionalRegistrations: undefined,
    },
    logsNewestFirst: [
      {
        verificationSource: 'Charity Commissioner',
        verificationResult: 'additional_docs_requested',
      },
    ],
  });
  assert.equal(legacyPendingPolicy.eligible, false);
  assert.equal(legacyPendingPolicy.primaryStatus, 'MANUAL_VERIFICATION_REQUIRED');
  assert.equal(legacyPendingPolicy.secondaryStatuses.length, 0);

  const legacyVerifiedPolicy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Society',
      additionalRegistrations: undefined,
    },
    logsNewestFirst: [
      {
        verificationSource: 'State Registrar of Societies',
        verificationResult: 'verified',
        verificationMode: 'manual_fallback',
      },
    ],
  });
  assert.equal(legacyVerifiedPolicy.eligible, true);
  assert.equal(legacyVerifiedPolicy.primaryStatus, 'VERIFIED_MATCH');
});

test('Section 8 NGO stays pending when MCA source is unavailable, cannot be auto-approved from documents alone, and approves after audited manual verification with reference number', async (t) => {
  const ctx = await setupIsolatedHarness(t);
  const originalFetch = globalThis.fetch;

  env.dataGovIn.apiKey = 'TEST_DATA_GOV_KEY';
  env.dataGovIn.mcaResourceId = 'res-mca-001';

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(ctx.baseUrl)) return originalFetch(url, init);
    if (u.includes('api.data.gov.in')) {
      throw new Error('connect EHOSTUNREACH 164.100.61.198:443');
    }
    throw new Error(`Unexpected external fetch in test: ${u}`);
  };

  try {
    const regRes = await originalFetch(`${ctx.baseUrl}/api/auth/register/ngo`, {
      method: 'POST',
      body: buildNgoFormData({
        organizationType: 'Section 8 Company',
        registrationNumber: 'U85300DL2021NPL381234',
        organizationName: 'Asha Section Eight Foundation',
        state: 'Delhi',
        incorporationDate: '2021-05-14',
        docType: 'registration_certificate',
      }),
    });
    assert.equal(regRes.status, 201);
    const {
      application: {userId: ngoUserId, status: initialStatus},
    } = (await regRes.json()) as {application: {userId: string; status: string}};
    assert.equal(initialStatus, 'pending');

    // Uploaded document + unavailable MCA cannot auto-approve or bypass manual review
    const blockedApprove = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    assert.equal(blockedApprove.status, 400);
    const blockedBody = (await blockedApprove.json()) as {
      approvalEligibility: {eligible: boolean; primaryStatus: string};
    };
    assert.equal(blockedBody.approvalEligibility.eligible, false);
    assert.equal(
      blockedBody.approvalEligibility.primaryStatus,
      'MANUAL_VERIFICATION_REQUIRED'
    );

    // Record audited manual verification with source, referenceNumber, dateChecked, result, remarks, supportingEvidence
    const auditBefore = ctx.store.auditLogs.length;
    const manualRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/ngo-log`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.adminToken}`,
        },
        body: JSON.stringify({
          verificationSource: 'MCA',
          referenceNumber: 'U85300DL2021NPL381234',
          dateChecked: '2026-12-02',
          verificationResult: 'verified',
          adminRemarks:
            'Inspected Certificate of Incorporation uploaded by NGO and verified CIN/name manually.',
          supportingEvidence:
            'Private Cloudinary PDF incorporation_cert.pdf + MCA CIN receipt #SRN-44102',
        }),
      }
    );
    assert.equal(manualRes.status, 201);
    const manualJson = (await manualRes.json()) as {
      verificationLog: {
        searchedIdentifier: string;
        standardStatus: string;
        verificationSource: string;
      };
    };
    assert.equal(manualJson.verificationLog.searchedIdentifier, 'U85300DL2021NPL381234');
    assert.equal(manualJson.verificationLog.standardStatus, 'VERIFIED_MATCH');
    assert.equal(manualJson.verificationLog.verificationSource, 'MCA');

    assert.equal(ctx.store.auditLogs.length, auditBefore + 1);
    const latestAudit = ctx.store.auditLogs[ctx.store.auditLogs.length - 1];
    assert.equal(latestAudit.action, 'NGO_MANUAL_VERIFICATION_RECORDED');
    assert.equal(
      (latestAudit.details as Record<string, unknown>).referenceNumber,
      'U85300DL2021NPL381234'
    );

    // Now admin approval succeeds
    const approveOk = await originalFetch(
      `${ctx.baseUrl}/api/admin/verifications/${ngoUserId}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    assert.equal(approveOk.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
    await ctx.cleanup();
  }
});
