import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {login, resubmitDocuments} from '../backend/controllers/authController.ts';
import {getStudentProfile} from '../backend/controllers/studentController.ts';
import {SESSION_COOKIE_NAME, type AuthenticatedRequest} from '../backend/middleware/auth.ts';
import {
  createGlobalErrorHandler,
  sanitizeLogText,
  sanitizeStartupError,
} from '../backend/middleware/errorHandler.ts';
import {createAuthRateLimiters} from '../backend/middleware/rateLimit.ts';
import {
  createSecurityHeadersMiddleware,
  csrfOriginGuard,
  isAllowedOrigin,
} from '../backend/middleware/security.ts';
import {uploadVerificationDocs} from '../backend/middleware/upload.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import healthRoutes from '../backend/routes/healthRoutes.ts';
import {hashOpaqueToken} from '../backend/utils/credentials.ts';

async function startTestApp(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test('Task 2: Auth rate limiters enforce 429 JSON responses and respect trust proxy', async () => {
  const limiters = createAuthRateLimiters({
    windowMs: 60_000,
    adminBootstrapMax: 2,
    loginMax: 3,
    registrationMax: 2,
    resubmitMax: 2,
  });

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  app.post('/api/auth/admin-bootstrap', limiters.adminBootstrapLimiter, (_req, res) => {
    res.status(403).json({success: false, error: 'Invalid key'});
  });
  app.post('/api/auth/login', limiters.loginLimiter, (req, res) => {
    if (req.body?.ok) {
      res.status(200).json({success: true});
      return;
    }
    res.status(401).json({success: false, error: 'Invalid credentials.'});
  });
  app.post('/api/auth/register/student', limiters.registerStudentLimiter, (_req, res) => {
    res.status(201).json({success: true});
  });
  app.post('/api/auth/register/ngo', limiters.registerNgoLimiter, (_req, res) => {
    res.status(201).json({success: true});
  });
  app.post('/api/auth/resubmit-documents', limiters.resubmitDocsLimiter, (_req, res) => {
    res.status(200).json({success: true});
  });

  const srv = await startTestApp(app);
  try {
    // 1. adminBootstrapLimiter: max 2 per IP
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${srv.baseUrl}/api/auth/admin-bootstrap`, {
        method: 'POST',
        headers: {'X-Forwarded-For': '203.0.113.10'},
      });
      assert.equal(res.status, 403);
    }
    const bootBlocked = await fetch(`${srv.baseUrl}/api/auth/admin-bootstrap`, {
      method: 'POST',
      headers: {'X-Forwarded-For': '203.0.113.10'},
    });
    assert.equal(bootBlocked.status, 429);
    const bootJson = (await bootBlocked.json()) as {code: string};
    assert.equal(bootJson.code, 'RATE_LIMIT_EXCEEDED');

    // 2. loginLimiter: successful logins skipped; 3 failed logins trigger 429 on 4th
    for (let i = 0; i < 5; i++) {
      const okRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20'},
        body: JSON.stringify({ok: true}),
      });
      assert.equal(okRes.status, 200);
    }
    for (let i = 0; i < 3; i++) {
      const failRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20'},
        body: JSON.stringify({ok: false}),
      });
      assert.equal(failRes.status, 401);
    }
    const loginBlocked = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20'},
      body: JSON.stringify({ok: false}),
    });
    assert.equal(loginBlocked.status, 429);

    // Separate client IP behind proxy is unaffected
    const otherIpLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.21'},
      body: JSON.stringify({ok: true}),
    });
    assert.equal(otherIpLogin.status, 200);

    // 3. Registration & resubmission limiters
    for (const path of [
      '/api/auth/register/student',
      '/api/auth/register/ngo',
      '/api/auth/resubmit-documents',
    ]) {
      for (let i = 0; i < 2; i++) {
        const res = await fetch(`${srv.baseUrl}${path}`, {
          method: 'POST',
          headers: {'X-Forwarded-For': '203.0.113.30'},
        });
        assert.ok(res.status < 400);
      }
      const blocked = await fetch(`${srv.baseUrl}${path}`, {
        method: 'POST',
        headers: {'X-Forwarded-For': '203.0.113.30'},
      });
      assert.equal(blocked.status, 429);
    }
  } finally {
    await srv.close();
  }
});

test('Task 3: login() prevents account/status enumeration while preserving valid flows', async () => {
  const prevJwt = env.jwtSecret;
  env.jwtSecret = 'test-jwt-secret-key-at-least-32-chars-long';

  const permHash = await bcrypt.hash('ValidPass#123', 10);
  const tempHash = await bcrypt.hash('TempPass#123', 10);

  const users = new Map<string, Record<string, unknown>>([
    [
      'pending@test.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'pending@test.edu',
        role: 'student',
        status: 'pending',
        mustChangePassword: true,
        tempPasswordUsed: false,
        tempPasswordHash: null,
        passwordHash: null,
      },
    ],
    [
      'moredocs@test.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'moredocs@test.edu',
        role: 'student',
        status: 'more_docs_needed',
        additionalDocsRequestedNote: 'SECRET_NOTE_CLEAR_ID',
        mustChangePassword: true,
        tempPasswordUsed: false,
        tempPasswordHash: null,
        passwordHash: null,
      },
    ],
    [
      'rejected@test.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'rejected@test.edu',
        role: 'ngo',
        status: 'rejected',
        rejectionReason: 'SECRET_FORGED_DOC',
        mustChangePassword: true,
        tempPasswordUsed: false,
        tempPasswordHash: null,
        passwordHash: null,
      },
    ],
    [
      'suspended@test.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'suspended@test.edu',
        role: 'student',
        status: 'suspended',
        mustChangePassword: false,
        passwordHash: permHash,
      },
    ],
    [
      'usedtemp@test.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'usedtemp@test.edu',
        role: 'student',
        status: 'approved',
        mustChangePassword: true,
        tempPasswordUsed: true,
        tempPasswordHash: null,
        passwordHash: null,
      },
    ],
    [
      'expiredtemp@test.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'expiredtemp@test.edu',
        role: 'student',
        status: 'approved',
        mustChangePassword: true,
        tempPasswordUsed: false,
        tempPasswordHash: tempHash,
        tempPasswordExpiresAt: new Date(Date.now() - 60_000),
      },
    ],
    [
      'approved@test.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'approved@test.edu',
        role: 'student',
        uniquePlatformId: 'VOL-STU-0001',
        status: 'approved',
        mustChangePassword: false,
        passwordHash: permHash,
        createdAt: new Date(),
        save: async () => undefined,
      },
    ],
  ]);

  const origFindOne = User.findOne;
  const origAuditCreate = AuditLog.create;

  (User as unknown as {findOne: unknown}).findOne = async (query: {$or?: Array<{email?: string; uniquePlatformId?: string}>}) => {
    const emailClause = query.$or?.find((c) => 'email' in c)?.email;
    return (emailClause ? users.get(emailClause) : null) || null;
  };
  (AuditLog as unknown as {create: unknown}).create = async () => ({});

  const app = express();
  app.use(express.json());
  app.post('/api/auth/login', (req, res, next) => {
    login(req, res).catch(next);
  });

  const srv = await startTestApp(app);
  try {
    const enumerationCases = [
      {identifier: 'unknown@test.edu', password: 'WrongPassword1!'},
      {identifier: 'pending@test.edu', password: 'WrongPassword1!'},
      {identifier: 'moredocs@test.edu', password: 'WrongPassword1!'},
      {identifier: 'rejected@test.edu', password: 'WrongPassword1!'},
      {identifier: 'suspended@test.edu', password: 'WrongPassword1!'},
      {identifier: 'usedtemp@test.edu', password: 'WrongPassword1!'},
      {identifier: 'expiredtemp@test.edu', password: 'WrongPassword1!'},
      {identifier: 'approved@test.edu', password: 'WrongPassword1!'},
    ];

    for (const c of enumerationCases) {
      const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(c),
      });
      assert.equal(res.status, 401, `Expected 401 for ${c.identifier}`);
      const bodyText = await res.text();
      const parsed = JSON.parse(bodyText) as {success: boolean; error: string; code?: string};
      assert.equal(parsed.success, false);
      assert.equal(parsed.error, 'Invalid credentials.');
      assert.equal(parsed.code, undefined);
      assert.ok(!bodyText.includes('SECRET_'));
      assert.ok(!bodyText.includes('pending'));
      assert.ok(!bodyText.includes('rejected'));
      assert.ok(!bodyText.includes('suspended'));
      assert.ok(!bodyText.includes('TEMP_PASSWORD'));
    }

    // Valid password for suspended user still returns 403 ACCOUNT_SUSPENDED
    const suspendedValid = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({identifier: 'suspended@test.edu', password: 'ValidPass#123'}),
    });
    assert.equal(suspendedValid.status, 403);
    const susJson = (await suspendedValid.json()) as {code?: string};
    assert.equal(susJson.code, 'ACCOUNT_SUSPENDED');

    // Valid temp password that is expired still reports TEMP_PASSWORD_EXPIRED after credential proof
    const expiredValid = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({identifier: 'expiredtemp@test.edu', password: 'TempPass#123'}),
    });
    assert.equal(expiredValid.status, 401);
    const expJson = (await expiredValid.json()) as {code?: string};
    assert.equal(expJson.code, 'TEMP_PASSWORD_EXPIRED');

    // Approved user with valid permanent password succeeds
    const okLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({identifier: 'approved@test.edu', password: 'ValidPass#123'}),
    });
    assert.equal(okLogin.status, 200);
    const okJson = (await okLogin.json()) as {success: boolean; token?: string};
    assert.equal(okJson.success, true);
    assert.ok(okJson.token);
  } finally {
    await srv.close();
    env.jwtSecret = prevJwt;
    (User as unknown as {findOne: unknown}).findOne = origFindOne;
    (AuditLog as unknown as {create: unknown}).create = origAuditCreate;
  }
});

test('Task 5: Production error handler returns generic 500s and sanitizes secrets in logs', async () => {
  const prevSecret = env.jwtSecret;
  env.jwtSecret = 'super-secret-jwt-value-987654';

  const logged: string[] = [];
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map((a) => String(a)).join(' '));
  };

  const sanitized = sanitizeLogText(
    `Failed connecting to mongodb+srv://dbuser:dbpass@cluster0.mongodb.net/volunteerly with jwt=${env.jwtSecret} Bearer eyJhbGciOiJIUzI1NiJ9.payload123.sig123`
  );
  assert.ok(!sanitized.includes('dbpass'));
  assert.ok(!sanitized.includes(env.jwtSecret));
  assert.ok(!sanitized.includes('payload123'));

  const app = express();
  app.get('/api/boom', () => {
    throw new Error(
      `Mongo failure mongodb+srv://dbuser:MySecret99@cluster.mongodb.net/db jwt=${env.jwtSecret}`
    );
  });
  app.get('/api/config-err', () => {
    const err = new Error('JWT_SECRET missing.') as Error & {statusCode?: number};
    err.statusCode = 503;
    throw err;
  });
  app.get('/api/bad-input', () => {
    const err = new Error('Title is required.') as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  });
  app.use(createGlobalErrorHandler({isProduction: () => true}));

  const srv = await startTestApp(app);
  try {
    const boomRes = await fetch(`${srv.baseUrl}/api/boom`);
    assert.equal(boomRes.status, 500);
    const boomJson = (await boomRes.json()) as {success: boolean; error: string};
    assert.equal(boomJson.success, false);
    assert.equal(boomJson.error, 'Internal server error. Please try again later.');
    assert.ok(logged.some((line) => line.includes('mongodb+srv://[REDACTED]')));
    assert.ok(!logged.some((line) => line.includes('MySecret99')));
    assert.ok(!logged.some((line) => line.includes(env.jwtSecret)));

    const configRes = await fetch(`${srv.baseUrl}/api/config-err`);
    assert.equal(configRes.status, 503);
    assert.equal(((await configRes.json()) as {error: string}).error, 'JWT_SECRET missing.');

    const badRes = await fetch(`${srv.baseUrl}/api/bad-input`);
    assert.equal(badRes.status, 400);
    assert.equal(((await badRes.json()) as {error: string}).error, 'Title is required.');
  } finally {
    await srv.close();
    console.error = origConsoleError;
    env.jwtSecret = prevSecret;
  }
});

test('Task 6: Security headers and Origin/Referer CSRF protection', async () => {
  const app = express();
  app.use(createSecurityHeadersMiddleware());
  app.use(cookieParser());
  app.use('/api', csrfOriginGuard);
  app.use(express.json());

  app.get('/api/ping', (_req, res) => res.status(200).json({success: true}));
  app.post('/api/protected', (_req, res) => res.status(200).json({success: true}));
  app.patch('/api/protected', (_req, res) => res.status(200).json({success: true}));

  const srv = await startTestApp(app);
  try {
    // 1. Helmet headers & CSP compatible with fonts + blob previews + AI Studio frameAncestors
    const pingRes = await fetch(`${srv.baseUrl}/api/ping`);
    assert.equal(pingRes.status, 200);
    assert.equal(pingRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(pingRes.headers.get('x-frame-options'), null);
    const csp = pingRes.headers.get('content-security-policy') || '';
    assert.match(csp, /fonts\.googleapis\.com/);
    assert.match(csp, /fonts\.gstatic\.com/);
    assert.match(csp, /frame-src 'self' blob:/);
    assert.match(csp, /frame-ancestors 'self' https:\/\/aistudio\.google\.com/);

    // 2. Cross-origin POST & PATCH rejected
    for (const method of ['POST', 'PATCH']) {
      const evilOrigin = await fetch(`${srv.baseUrl}/api/protected`, {
        method,
        headers: {Origin: 'https://attacker.example.com'},
      });
      assert.equal(evilOrigin.status, 403);
      assert.equal(((await evilOrigin.json()) as {code: string}).code, 'CSRF_ORIGIN_DENIED');
    }

    // 3. Cross-origin Referer rejected when Origin is omitted
    const evilReferer = await fetch(`${srv.baseUrl}/api/protected`, {
      method: 'POST',
      headers: {Referer: 'https://attacker.example.com/csrf.html'},
    });
    assert.equal(evilReferer.status, 403);

    // 4. Cookie-authenticated state-changing request without Origin/Referer rejected
    const cookieNoOrigin = await fetch(`${srv.baseUrl}/api/protected`, {
      method: 'POST',
      headers: {Cookie: `${SESSION_COOKIE_NAME}=fake.jwt.token`},
    });
    assert.equal(cookieNoOrigin.status, 403);
    assert.equal(((await cookieNoOrigin.json()) as {code: string}).code, 'CSRF_ORIGIN_REQUIRED');

    // 5. Same-origin cookie POST allowed
    const cookieSameOrigin = await fetch(`${srv.baseUrl}/api/protected`, {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=fake.jwt.token`,
        Origin: srv.baseUrl,
      },
    });
    assert.equal(cookieSameOrigin.status, 200);

    // 6. Bearer API client without Origin/Referer allowed
    const bearerRes = await fetch(`${srv.baseUrl}/api/protected`, {
      method: 'POST',
      headers: {Authorization: 'Bearer test-api-token'},
    });
    assert.equal(bearerRes.status, 200);
  } finally {
    await srv.close();
  }
});

test('Task 7: getStudentProfile counts only verified present attendance hours', async () => {
  const studentId = new mongoose.Types.ObjectId();

  const attendanceDocs = [
    {studentUserId: studentId, status: 'present', verificationStatus: 'marked', hoursServed: 5},
    {studentUserId: studentId, status: 'absent', verificationStatus: 'verified', hoursServed: 3},
    {studentUserId: studentId, status: 'present', verificationStatus: 'verified', hoursServed: 4},
  ];

  const origProfileFindOne = StudentProfile.findOne;
  const origRegCount = Registration.countDocuments;
  const origTaskCount = Task.countDocuments;
  const origAttendanceFind = Attendance.find;
  const origCreditFind = CreditTransaction.find;

  (StudentProfile as unknown as {findOne: unknown}).findOne = () => ({
    select: () => ({
      lean: async () => ({
        _id: new mongoose.Types.ObjectId(),
        userId: studentId,
        fullName: 'Hours Test Student',
        totalCredits: 0,
      }),
    }),
  });
  (Registration as unknown as {countDocuments: unknown}).countDocuments = async () => 1;
  (Task as unknown as {countDocuments: unknown}).countDocuments = async () => 0;
  (Attendance as unknown as {find: unknown}).find = (filter: Record<string, unknown>) => ({
    lean: async () =>
      attendanceDocs.filter((doc) =>
        Object.entries(filter).every(([k, v]) => String((doc as Record<string, unknown>)[k]) === String(v))
      ),
  });
  (CreditTransaction as unknown as {find: unknown}).find = () => ({
    lean: async () => [{credits: 4}],
  });

  try {
    let payload: Record<string, unknown> | null = null;
    const req = {
      authUser: {
        _id: studentId,
        email: 'hours@test.edu',
        role: 'student',
        uniquePlatformId: 'VOL-STU-9001',
        status: 'approved',
      },
    } as unknown as AuthenticatedRequest;
    const res = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: Record<string, unknown>) {
        payload = body;
        return this;
      },
    } as unknown as express.Response;

    await getStudentProfile(req, res);
    assert.ok(payload);
    const stats = (payload as {stats: {totalHoursServed: number}}).stats;
    assert.equal(stats.totalHoursServed, 4);

    // If only 'marked' rows exist, verified hours must be 0
    attendanceDocs.pop();
    await getStudentProfile(req, res);
    const statsAfter = (payload as {stats: {totalHoursServed: number}}).stats;
    assert.equal(statsAfter.totalHoursServed, 0);
  } finally {
    (StudentProfile as unknown as {findOne: unknown}).findOne = origProfileFindOne;
    (Registration as unknown as {countDocuments: unknown}).countDocuments = origRegCount;
    (Task as unknown as {countDocuments: unknown}).countDocuments = origTaskCount;
    (Attendance as unknown as {find: unknown}).find = origAttendanceFind;
    (CreditTransaction as unknown as {find: unknown}).find = origCreditFind;
  }
});

test('Phase 3 (Sections 1 & 3): Startup errors and all configured secrets including SMTP username and certificate signing secret are redacted', () => {
  const prev = {
    mongoUri: env.mongoUri,
    jwtSecret: env.jwtSecret,
    adminBootstrapKey: env.adminBootstrapKey,
    cloudKey: env.cloudinary.apiKey,
    cloudSecret: env.cloudinary.apiSecret,
    smtpUser: env.smtp.user,
    smtpPass: env.smtp.pass,
    dataGovKey: env.dataGovIn.apiKey,
    certSecret: process.env.CERTIFICATE_SIGNING_SECRET,
  };

  env.mongoUri = 'mongodb+srv://atlasAdmin:AtlasPass99@prod.cluster.mongodb.net/volunteerly';
  env.jwtSecret = 'jwt-super-secret-value-123456';
  env.adminBootstrapKey = 'bootstrap-key-secret-value';
  env.cloudinary.apiKey = 'cloud-key-secret-value';
  env.cloudinary.apiSecret = 'cloud-api-secret-value';
  env.smtp.user = 'smtp-mailer-account@volunteerly.org';
  env.smtp.pass = 'smtp-pass-secret-value';
  env.dataGovIn.apiKey = 'datagov-secret-value';
  process.env.CERTIFICATE_SIGNING_SECRET = 'cert-signing-secret-value';

  try {
    const rawStartup = new Error(
      `Startup failed with uri=${env.mongoUri} smtp=${env.smtp.user}:${env.smtp.pass} ` +
        `jwt=${env.jwtSecret} boot=${env.adminBootstrapKey} ckey=${env.cloudinary.apiKey} ` +
        `csec=${env.cloudinary.apiSecret} dg=${env.dataGovIn.apiKey} ` +
        `csig=${process.env.CERTIFICATE_SIGNING_SECRET} url=smtps://user9:pass9@smtp.mail.test`
    );
    rawStartup.stack = 'Error: secret\n    at secretStackFrame (/srv/app/server.ts:1:1)';

    const cleanedLog = sanitizeLogText(rawStartup.message);
    const cleanedStartup = sanitizeStartupError(rawStartup);

    for (const secret of [
      'AtlasPass99',
      env.mongoUri,
      env.jwtSecret,
      env.adminBootstrapKey,
      env.cloudinary.apiKey,
      env.cloudinary.apiSecret,
      env.smtp.user,
      env.smtp.pass,
      env.dataGovIn.apiKey,
      process.env.CERTIFICATE_SIGNING_SECRET,
      'pass9',
    ]) {
      assert.ok(!cleanedLog.includes(secret), `Secret leaked in sanitizeLogText: ${secret}`);
      assert.ok(!cleanedStartup.includes(secret), `Secret leaked in sanitizeStartupError: ${secret}`);
    }
    assert.ok(!cleanedStartup.includes('secretStackFrame'));
  } finally {
    env.mongoUri = prev.mongoUri;
    env.jwtSecret = prev.jwtSecret;
    env.adminBootstrapKey = prev.adminBootstrapKey;
    env.cloudinary.apiKey = prev.cloudKey;
    env.cloudinary.apiSecret = prev.cloudSecret;
    env.smtp.user = prev.smtpUser;
    env.smtp.pass = prev.smtpPass;
    env.dataGovIn.apiKey = prev.dataGovKey;
    if (prev.certSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prev.certSecret;
    }
  }
});

test('Phase 3 (Section 2): Public /api/health hides internal diagnostics while /api/admin/health restricts sanitized diagnostics to admins', async () => {
  const prev = {
    mongoUri: env.mongoUri,
    jwtSecret: env.jwtSecret,
    smtpUser: env.smtp.user,
    smtpPass: env.smtp.pass,
    smtpHost: env.smtp.host,
    readyStateDesc: Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState'),
    nameDesc: Object.getOwnPropertyDescriptor(mongoose.connection, 'name'),
  };

  env.mongoUri = '';
  env.jwtSecret = 'admin-health-test-jwt-secret-123456';
  env.smtp.host = '';
  env.smtp.user = 'secret-smtp-user@example.org';
  env.smtp.pass = 'secret-smtp-pass-999';

  const adminId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const origFindById = User.findById;

  Object.defineProperty(mongoose.connection, 'readyState', {value: 1, configurable: true});
  Object.defineProperty(mongoose.connection, 'name', {
    value: 'internal_secret_db_name',
    configurable: true,
  });

  (User as unknown as {findById: unknown}).findById = async (id: string) => {
    if (String(id) === String(adminId)) {
      return {_id: adminId, role: 'admin', status: 'approved', mustChangePassword: false};
    }
    if (String(id) === String(studentId)) {
      return {_id: studentId, role: 'student', status: 'approved', mustChangePassword: false};
    }
    return null;
  };

  const app = express();
  app.use('/api/health', healthRoutes);
  app.use('/api/admin', adminRoutes);

  const srv = await startTestApp(app);
  try {
    // 1. Public health check
    const pubRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(pubRes.status, 200);
    const pubText = await pubRes.text();
    const pubJson = JSON.parse(pubText) as Record<string, unknown>;
    assert.ok(['ready', 'degraded', 'unavailable'].includes(String(pubJson.overallStatus)));
    assert.ok(!('missingVariables' in pubJson));
    assert.ok(!('server' in pubJson));
    assert.ok(!('security' in pubJson));
    assert.ok(!pubText.includes('internal_secret_db_name'));
    assert.ok(!pubText.includes('MONGODB_URI'));
    assert.ok(!pubText.includes('SMTP_PASS'));
    assert.ok(!pubText.includes('secret-smtp-user'));
    assert.ok(!pubText.includes('readyState'));

    // 2. Admin health requires admin authentication
    const unauthAdmin = await fetch(`${srv.baseUrl}/api/admin/health`);
    assert.equal(unauthAdmin.status, 401);

    const studentToken = jwt.sign(
      {userId: String(studentId), role: 'student', scope: 'full'},
      env.jwtSecret
    );
    const studentAdmin = await fetch(`${srv.baseUrl}/api/admin/health`, {
      headers: {Authorization: `Bearer ${studentToken}`},
    });
    assert.equal(studentAdmin.status, 403);

    const adminToken = jwt.sign(
      {userId: String(adminId), role: 'admin', scope: 'full'},
      env.jwtSecret
    );
    const adminRes = await fetch(`${srv.baseUrl}/api/admin/health`, {
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    assert.equal(adminRes.status, 200);
    const adminText = await adminRes.text();
    const adminJson = JSON.parse(adminText) as {configuration?: Record<string, boolean>};
    assert.equal(adminJson.configuration?.jwtSecretConfigured, true);
    assert.ok(!adminText.includes('secret-smtp-user'));
    assert.ok(!adminText.includes('secret-smtp-pass'));
    assert.ok(!adminText.includes('internal_secret_db_name'));
  } finally {
    await srv.close();
    env.mongoUri = prev.mongoUri;
    env.jwtSecret = prev.jwtSecret;
    env.smtp.user = prev.smtpUser;
    env.smtp.pass = prev.smtpPass;
    env.smtp.host = prev.smtpHost;
    if (prev.readyStateDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', prev.readyStateDesc);
    }
    if (prev.nameDesc) {
      Object.defineProperty(mongoose.connection, 'name', prev.nameDesc);
    }
    (User as unknown as {findById: unknown}).findById = origFindById;
  }
});

test('Phase 3 (Section 4): resubmitDocuments returns uniform 401 across non-existent, wrong status, bad token, and expired token', async () => {
  const prevCloud = {...env.cloudinary};
  env.cloudinary.cloudName = 'test-cloud';
  env.cloudinary.apiKey = 'test-key';
  env.cloudinary.apiSecret = 'test-secret';

  const validToken = 'valid-resubmit-token-123456';
  const validHash = hashOpaqueToken(validToken);

  const users = new Map<string, Record<string, unknown>>([
    [
      'pending@resubmit.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'pending@resubmit.edu',
        status: 'pending',
        resubmitTokenHash: null,
        resubmitTokenExpiresAt: null,
      },
    ],
    [
      'approved@resubmit.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'approved@resubmit.edu',
        status: 'approved',
        resubmitTokenHash: null,
        resubmitTokenExpiresAt: null,
      },
    ],
    [
      'moredocs@resubmit.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'moredocs@resubmit.edu',
        status: 'more_docs_needed',
        resubmitTokenHash: validHash,
        resubmitTokenExpiresAt: new Date(Date.now() + 60_000),
      },
    ],
    [
      'expired@resubmit.edu',
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'expired@resubmit.edu',
        status: 'more_docs_needed',
        resubmitTokenHash: validHash,
        resubmitTokenExpiresAt: new Date(Date.now() - 60_000),
      },
    ],
  ]);

  const origFindOne = User.findOne;
  (User as unknown as {findOne: unknown}).findOne = async (query: {email?: string}) => {
    return (query.email ? users.get(query.email) : null) || null;
  };

  const app = express();
  app.post(
    '/api/auth/resubmit-documents',
    uploadVerificationDocs.array('documents', 5),
    (req, res, next) => {
      resubmitDocuments(req, res).catch(next);
    }
  );

  const srv = await startTestApp(app);
  try {
    const cases = [
      {email: 'nonexistent@resubmit.edu', token: 'any-token'},
      {email: 'pending@resubmit.edu', token: 'any-token'},
      {email: 'approved@resubmit.edu', token: 'any-token'},
      {email: 'moredocs@resubmit.edu', token: 'wrong-token'},
      {email: 'expired@resubmit.edu', token: validToken},
    ];

    for (const c of cases) {
      const fd = new FormData();
      fd.append('email', c.email);
      fd.append('token', c.token);
      fd.append(
        'documents',
        new Blob([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF')], {
          type: 'application/pdf',
        }),
        'doc.pdf'
      );

      const res = await fetch(`${srv.baseUrl}/api/auth/resubmit-documents`, {
        method: 'POST',
        body: fd,
      });
      assert.equal(res.status, 401, `Expected 401 for ${c.email}`);
      const json = (await res.json()) as {success: boolean; error: string};
      assert.equal(json.success, false);
      assert.equal(json.error, 'Invalid or expired document resubmission request.');
    }
  } finally {
    await srv.close();
    env.cloudinary.cloudName = prevCloud.cloudName;
    env.cloudinary.apiKey = prevCloud.apiKey;
    env.cloudinary.apiSecret = prevCloud.apiSecret;
    (User as unknown as {findOne: unknown}).findOne = origFindOne;
  }
});

test('Phase 3 (Section 5): isAllowedOrigin rejects spoofed X-Forwarded-Host and malformed origins while allowing legitimate origins', async () => {
  const prevAppUrl = env.appUrl;
  env.appUrl = 'https://portal.volunteerly.org/app';

  try {
    const spoofedReq = {
      protocol: 'https',
      get: (name: string) => {
        const lower = name.toLowerCase();
        if (lower === 'x-forwarded-host') return 'attacker.example.com';
        if (lower === 'host') return 'portal.volunteerly.org';
        return undefined;
      },
    } as unknown as express.Request;

    assert.equal(isAllowedOrigin('https://attacker.example.com', spoofedReq), false);
    assert.equal(isAllowedOrigin('https://portal.volunteerly.org', spoofedReq), true);
    assert.equal(isAllowedOrigin('https://ais-dev-abc123.asia-northeast1.run.app'), true);
    assert.equal(isAllowedOrigin('http://localhost:3000'), true);
    assert.equal(isAllowedOrigin('https://user:pass@localhost:3000'), false);
    assert.equal(isAllowedOrigin('javascript:alert(1)'), false);

    // End-to-end CSRF middleware test with spoofed X-Forwarded-Host
    const app = express();
    app.set('trust proxy', 1);
    app.use('/api', csrfOriginGuard);
    app.post('/api/protected', (_req, res) => res.status(200).json({success: true}));

    const srv = await startTestApp(app);
    try {
      const blocked = await fetch(`${srv.baseUrl}/api/protected`, {
        method: 'POST',
        headers: {
          Origin: 'https://attacker.example.com',
          'X-Forwarded-Host': 'attacker.example.com',
        },
      });
      assert.equal(blocked.status, 403);
      assert.equal(((await blocked.json()) as {code: string}).code, 'CSRF_ORIGIN_DENIED');
    } finally {
      await srv.close();
    }
  } finally {
    env.appUrl = prevAppUrl;
  }
});

