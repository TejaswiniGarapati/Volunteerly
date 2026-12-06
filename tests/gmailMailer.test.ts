import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import mongoose from 'mongoose';
import {env, getEnvDiagnostics} from '../backend/config/env.ts';
import {
  GMAIL_SEND_SCOPE,
  buildGmailRawMessage,
  checkMailerHealth,
  getActiveMailerProvider,
  gmailTransport,
  isGmailConfigured,
  isMailerConfigured,
  resendTransport,
  sendTransactionalEmail,
} from '../backend/config/mailer.ts';
import {resetHealthCacheForTests} from '../backend/controllers/healthController.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {
  globalErrorHandler,
  notFoundApiHandler,
  sanitizeLogText,
  sanitizeStartupError,
} from '../backend/middleware/errorHandler.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Notification} from '../backend/models/Notification.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import authRoutes from '../backend/routes/authRoutes.ts';
import healthRoutes from '../backend/routes/healthRoutes.ts';
import {
  buildGmailAuthorizationUrl,
  exchangeAndVerifyGmailOAuthCode,
  validateLocalRedirectUri,
  verifyOAuthState,
  type LocalOAuthClientLike,
} from '../backend/scripts/authorizeGmailOAuth.ts';

function attachSave<T extends Record<string, unknown>>(
  collection: T[],
  doc: T
): T & {save: () => Promise<T>} {
  const target = doc as T & {save: () => Promise<T>};
  target.save = async () => {
    const idx = collection.findIndex((item) => String(item._id) === String(target._id));
    if (idx === -1) {
      collection.push(target);
    } else {
      collection[idx] = target;
    }
    return target;
  };
  return target;
}

test('Gmail API mailer: sendTransactionalEmail refreshes OAuth token, builds valid MIME message, and sanitizes failures', async (t) => {
  const prevGmail = {...env.gmail};
  const prevResend = {...env.resend};

  try {
    env.resend.apiKey = '';
    env.resend.fromEmail = '';
    env.gmail = {
      clientId: '123456-test.apps.googleusercontent.com',
      clientSecret: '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9',
      redirectUri: 'http://localhost:3000/oauth2callback',
      senderEmail: 'companycareprovider@gmail.com',
      refreshToken: '1//0gTestRefreshTokenValue999999999',
    };

    assert.equal(isGmailConfigured(), true);
    assert.equal(isMailerConfigured(), true);
    const diag = getEnvDiagnostics();
    assert.equal(diag.gmailConfigured, true);
    assert.equal(diag.mailerConfigured, true);

    let capturedRefreshToken: string | null | undefined = null;
    const sentRawMessages: string[] = [];

    t.mock.method(gmailTransport, 'createOAuthClient', () => ({
      setCredentials(creds: {refresh_token?: string | null}) {
        capturedRefreshToken = creds.refresh_token;
      },
      async getAccessToken() {
        return {token: 'ya29.a0MockAccessTokenValue123456'};
      },
      async getTokenInfo() {
        return {
          email: 'companycareprovider@gmail.com',
          scopes: [GMAIL_SEND_SCOPE],
        };
      },
    }));

    t.mock.method(gmailTransport, 'createGmailClient', () => ({
      users: {
        messages: {
          async send(req: {userId: string; requestBody: {raw: string}}) {
            assert.equal(req.userId, 'me');
            sentRawMessages.push(req.requestBody.raw);
            return {data: {id: 'gmail_msg_101', threadId: 'thread_101'}};
          },
        },
      },
    }));

    const okResult = await sendTransactionalEmail({
      to: 'tejaswinigopalgarapati@gmail.com',
      subject: 'VOLUNTEERLY Account Approved — VOL-STU-2026-0002',
      html: '<p>Hello Volunteer</p>',
      text: 'Hello Volunteer',
    });

    assert.equal(okResult.sent, true);
    assert.equal(okResult.messageId, 'gmail_msg_101');
    assert.equal(capturedRefreshToken, '1//0gTestRefreshTokenValue999999999');
    assert.equal(sentRawMessages.length, 1);

    const decodedMime = Buffer.from(sentRawMessages[0], 'base64url').toString('utf8');
    assert.match(decodedMime, /^From: VOLUNTEERLY <companycareprovider@gmail\.com>/m);
    assert.match(decodedMime, /^To: tejaswinigopalgarapati@gmail\.com/m);
    assert.match(decodedMime, /MIME-Version: 1\.0/);
    assert.ok(
      decodedMime.includes(Buffer.from('Hello Volunteer', 'utf8').toString('base64'))
    );

    // Header injection safeguard
    const rawInjected = buildGmailRawMessage({
      from: 'companycareprovider@gmail.com\r\nBcc: evil@attacker.test',
      to: 'student@college.edu\r\nCc: evil@attacker.test',
      subject: 'Test\r\nX-Injected: bad',
      text: 'Body',
      html: '<p>Body</p>',
    });
    const decodedInjected = Buffer.from(rawInjected, 'base64url').toString('utf8');
    assert.equal(decodedInjected.includes('\r\nBcc:'), false);
    assert.equal(decodedInjected.includes('\r\nCc:'), false);
    assert.equal(decodedInjected.includes('\r\nX-Injected:'), false);

    // Failure case 1: empty refreshed access token
    t.mock.restoreAll();
    t.mock.method(gmailTransport, 'createOAuthClient', () => ({
      setCredentials() {},
      async getAccessToken() {
        return {token: null};
      },
      async getTokenInfo() {
        return {};
      },
    }));

    const emptyTokenRes = await sendTransactionalEmail({
      to: 'tejaswinigopalgarapati@gmail.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
    });
    assert.equal(emptyTokenRes.sent, false);
    assert.match(emptyTokenRes.error || '', /access token/i);

    // Failure case 2: Gmail API error with embedded secret/tokens is redacted
    t.mock.restoreAll();
    t.mock.method(gmailTransport, 'createOAuthClient', () => ({
      setCredentials() {},
      async getAccessToken() {
        return {token: 'ya29.a0SecretAccessToken123456'};
      },
      async getTokenInfo() {
        return {};
      },
    }));
    t.mock.method(gmailTransport, 'createGmailClient', () => ({
      users: {
        messages: {
          async send() {
            throw new Error(
              `invalid_grant client_secret=${env.gmail.clientSecret} refresh_token=${env.gmail.refreshToken} ya29.a0SecretAccessToken123456`
            );
          },
        },
      },
    }));

    const errRes = await sendTransactionalEmail({
      to: 'tejaswinigopalgarapati@gmail.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
    });
    assert.equal(errRes.sent, false);
    assert.ok(errRes.error);
    assert.equal(errRes.error.includes(env.gmail.clientSecret), false);
    assert.equal(errRes.error.includes(env.gmail.refreshToken), false);
    assert.equal(errRes.error.includes('ya29.a0SecretAccessToken123456'), false);
  } finally {
    env.gmail = prevGmail;
    env.resend = prevResend;
  }
});

test('Gmail API mailer: checkMailerHealth verifies refresh token, scope, and sender email', async (t) => {
  const prevGmail = {...env.gmail};
  const prevResend = {...env.resend};

  try {
    env.resend.apiKey = '';
    env.resend.fromEmail = '';
    env.gmail = {
      clientId: 'client-id',
      clientSecret: 'GOCSPX-secret-value-health-123',
      redirectUri: 'http://localhost:3000/oauth2callback',
      senderEmail: 'companycareprovider@gmail.com',
      refreshToken: '1//0gHealthRefreshToken123456',
    };

    // 1. Healthy Gmail OAuth config
    t.mock.method(gmailTransport, 'createOAuthClient', () => ({
      setCredentials() {},
      async getAccessToken() {
        return {token: 'ya29.healthyToken12345'};
      },
      async getTokenInfo() {
        return {
          email: 'companycareprovider@gmail.com',
          scopes: [GMAIL_SEND_SCOPE],
        };
      },
    }));

    const healthy = await checkMailerHealth();
    assert.equal(healthy.status, 'verified');
    assert.equal(healthy.provider, 'gmail_api');
    assert.equal(healthy.configured, true);
    assert.equal(healthy.gmailConfigured, true);
    assert.equal(healthy.accessTokenObtained, true);
    assert.match(healthy.message, /Gmail API OAuth 2\.0/);

    // 2. Missing gmail.send scope (access token WAS obtained, scope failed)
    t.mock.restoreAll();
    t.mock.method(gmailTransport, 'createOAuthClient', () => ({
      setCredentials() {},
      async getAccessToken() {
        return {token: 'ya29.wrongScopeToken12345'};
      },
      async getTokenInfo() {
        return {
          email: 'companycareprovider@gmail.com',
          scopes: ['https://www.googleapis.com/auth/userinfo.email'],
        };
      },
    }));

    const wrongScope = await checkMailerHealth();
    assert.equal(wrongScope.status, 'error');
    assert.equal(wrongScope.provider, 'gmail_api');
    assert.equal(wrongScope.accessTokenObtained, true);
    assert.match(wrongScope.message, /gmail\.send/);

    // 3. Mismatched sender account
    t.mock.restoreAll();
    t.mock.method(gmailTransport, 'createOAuthClient', () => ({
      setCredentials() {},
      async getAccessToken() {
        return {token: 'ya29.wrongAccountToken12345'};
      },
      async getTokenInfo() {
        return {
          email: 'otheraccount@gmail.com',
          scopes: [GMAIL_SEND_SCOPE],
        };
      },
    }));

    const wrongAccount = await checkMailerHealth();
    assert.equal(wrongAccount.status, 'error');
    assert.equal(wrongAccount.provider, 'gmail_api');
    assert.equal(wrongAccount.accessTokenObtained, true);
    assert.match(wrongAccount.message, /GMAIL_SENDER_EMAIL/);

    // 4. Refresh token error sanitizes secrets and reports accessTokenObtained=false
    t.mock.restoreAll();
    t.mock.method(gmailTransport, 'createOAuthClient', () => ({
      setCredentials() {},
      async getAccessToken() {
        throw new Error(
          `Token revoked for secret=${env.gmail.clientSecret} token=${env.gmail.refreshToken}`
        );
      },
      async getTokenInfo() {
        return {};
      },
    }));

    const revoked = await checkMailerHealth();
    assert.equal(revoked.status, 'error');
    assert.equal(revoked.provider, 'gmail_api');
    assert.equal(revoked.accessTokenObtained, false);
    assert.equal(revoked.message.includes(env.gmail.clientSecret), false);
    assert.equal(revoked.message.includes(env.gmail.refreshToken), false);
  } finally {
    env.gmail = prevGmail;
    env.resend = prevResend;
  }
});

test('Gmail API precedence & health diagnostics: gmail_api overrides Resend, verifies access token, and never leaks secrets', async (t) => {
  resetHealthCacheForTests();
  const prevJwt = env.jwtSecret;
  const prevGmail = {...env.gmail};
  const prevResend = {...env.resend};
  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  env.jwtSecret = 'gmail_health_precedence_secret_123456';
  env.gmail = {
    clientId: 'client-id-precedence',
    clientSecret: 'GOCSPX-precedence-secret-999',
    redirectUri: 'https://volunteerly-backend.onrender.com/api/auth/google/callback',
    senderEmail: 'companycareprovider@gmail.com',
    refreshToken: '1//0gPrecedenceRefreshToken999',
  };
  env.resend = {
    apiKey: 're_precedence_fallback_key_999',
    fromEmail: 'onboarding@resend.dev',
  };

  assert.equal(getActiveMailerProvider(), 'gmail_api');

  let resendCalls = 0;
  let gmailSendCalls = 0;
  let gmailRefreshCalls = 0;

  t.mock.method(resendTransport, 'createClient', () => ({
    domains: {
      list: async () => {
        resendCalls += 1;
        return {data: [], error: null};
      },
    },
    emails: {
      send: async () => {
        resendCalls += 1;
        return {data: {id: 're_should_not_send'}, error: null};
      },
    },
  }));

  t.mock.method(gmailTransport, 'createOAuthClient', () => ({
    setCredentials(creds: {refresh_token?: string | null}) {
      assert.equal(creds.refresh_token, '1//0gPrecedenceRefreshToken999');
    },
    async getAccessToken() {
      gmailRefreshCalls += 1;
      return {token: 'ya29.precedenceAccessToken999'};
    },
    async getTokenInfo() {
      return {
        email: 'companycareprovider@gmail.com',
        scopes: [GMAIL_SEND_SCOPE],
      };
    },
  }));

  t.mock.method(gmailTransport, 'createGmailClient', () => ({
    users: {
      messages: {
        async send() {
          gmailSendCalls += 1;
          return {data: {id: 'gmail_precedence_1'}};
        },
      },
    },
  }));

  const adminId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', async (id: unknown) => {
    if (String(id) === String(adminId)) {
      return {
        _id: adminId,
        role: 'admin',
        status: 'approved',
        mustChangePassword: false,
        tokenVersion: 0,
      };
    }
    return null;
  });

  const app = express();
  app.use('/api/health', healthRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const adminToken = signSessionToken({
    userId: String(adminId),
    role: 'admin',
    scope: 'full',
    tokenVersion: 0,
  });

  try {
    // 1. Public /api/health reports provider='gmail_api' and accessTokenVerified=true safely
    const pubRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(pubRes.status, 200);
    const pubText = await pubRes.text();
    const pubJson = JSON.parse(pubText) as {
      services: {
        mailer: {
          status: string;
          provider: string;
          configured: boolean;
          gmailConfigured: boolean;
          resendConfigured: boolean;
          accessTokenVerified?: boolean;
        };
      };
    };
    assert.equal(pubJson.services.mailer.status, 'ready');
    assert.equal(pubJson.services.mailer.provider, 'gmail_api');
    assert.equal(pubJson.services.mailer.configured, true);
    assert.equal(pubJson.services.mailer.gmailConfigured, true);
    assert.equal(pubJson.services.mailer.resendConfigured, true);
    assert.equal(pubJson.services.mailer.accessTokenVerified, true);
    assert.equal(resendCalls, 0);
    assert.equal(gmailRefreshCalls, 1);

    // Ensure no credentials, tokens, emails, or env var names leak into /api/health
    for (const sensitive of [
      env.gmail.clientSecret,
      env.gmail.refreshToken,
      env.gmail.senderEmail,
      env.resend.apiKey,
      env.resend.fromEmail,
      'ya29.precedenceAccessToken999',
      'GMAIL_REFRESH_TOKEN',
      'RESEND_API_KEY',
    ]) {
      assert.equal(pubText.includes(sensitive), false);
    }

    // 2. Admin /api/admin/health also reports gmail_api + accessTokenVerified=true
    const adminRes = await fetch(`${baseUrl}/api/admin/health`, {
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    assert.equal(adminRes.status, 200);
    const adminText = await adminRes.text();
    const adminJson = JSON.parse(adminText) as {
      services: {
        mailer: {
          status: string;
          provider: string;
          configured: boolean;
          gmailConfigured: boolean;
          resendConfigured: boolean;
          accessTokenVerified?: boolean;
          detail: string;
        };
      };
    };
    assert.equal(adminJson.services.mailer.status, 'ready');
    assert.equal(adminJson.services.mailer.provider, 'gmail_api');
    assert.equal(adminJson.services.mailer.configured, true);
    assert.equal(adminJson.services.mailer.accessTokenVerified, true);
    assert.match(adminJson.services.mailer.detail, /Gmail API OAuth 2\.0/);
    assert.equal(adminText.includes(env.gmail.refreshToken), false);
    assert.equal(adminText.includes(env.gmail.clientSecret), false);
    assert.equal(adminText.includes('ya29.precedenceAccessToken999'), false);

    // 3. Mock transactional send uses Gmail API, never Resend
    const sendRes = await sendTransactionalEmail({
      to: 'tejaswinigopalgarapati@gmail.com',
      subject: 'Precedence Test',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
    assert.equal(sendRes.sent, true);
    assert.equal(sendRes.messageId, 'gmail_precedence_1');
    assert.equal(gmailSendCalls, 1);
    assert.equal(resendCalls, 0);
  } finally {
    resetHealthCacheForTests();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    } else {
      delete (mongoose.connection as unknown as {readyState?: number}).readyState;
    }
    env.jwtSecret = prevJwt;
    env.gmail = prevGmail;
    env.resend = prevResend;
  }
});

test('Secret redaction: sanitizeLogText and sanitizeStartupError redact Gmail OAuth secrets and tokens', () => {
  const prevGmail = {...env.gmail};
  env.gmail.clientSecret = 'GOCSPX-my-real-client-secret-777';
  env.gmail.refreshToken = '1//0gMyRealRefreshTokenValue777';

  try {
    const raw = new Error(
      `OAuth fail client_secret=${env.gmail.clientSecret} refresh_token=${env.gmail.refreshToken} ya29.a0AbCdEfGhIjKlMnOpQrStUvWxYz 1//04StandaloneRefreshToken98765`
    );
    const cleaned = sanitizeLogText(raw.message);
    const cleanedStartup = sanitizeStartupError(raw);

    for (const secret of [
      env.gmail.clientSecret,
      env.gmail.refreshToken,
      'ya29.a0AbCdEfGhIjKlMnOpQrStUvWxYz',
      '1//04StandaloneRefreshToken98765',
    ]) {
      assert.equal(cleaned.includes(secret), false);
      assert.equal(cleanedStartup.includes(secret), false);
    }
  } finally {
    env.gmail = prevGmail;
  }
});

test('Student approval & temp password reissue via Gmail API preserves VOL-STU-2026-0002 and protects credentials on failure', async (t) => {
  const prevJwt = env.jwtSecret;
  const prevGmail = {...env.gmail};
  const prevResend = {...env.resend};
  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  env.jwtSecret = 'gmail_controller_test_jwt_secret_123456';
  env.resend.apiKey = '';
  env.resend.fromEmail = '';
  env.gmail = {
    clientId: 'client-id-ctrl',
    clientSecret: 'GOCSPX-client-secret-ctrl-123',
    redirectUri: 'http://localhost:3000/oauth2callback',
    senderEmail: 'companycareprovider@gmail.com',
    refreshToken: '1//0gRefreshTokenCtrl123456',
  };

  const adminId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const existingPermHash = await bcrypt.hash('ExistingStrong!2026', 10);

  const users: Array<Record<string, unknown>> = [
    attachSave([], {
      _id: adminId,
      email: 'admin@volunteerly.test',
      role: 'admin',
      status: 'approved',
      mustChangePassword: false,
      tokenVersion: 0,
    }),
  ];
  const studentDoc = attachSave(users, {
    _id: studentId,
    email: 'tejaswinigopalgarapati@gmail.com',
    role: 'student',
    status: 'pending',
    uniquePlatformId: 'VOL-STU-2026-0002',
    passwordHash: existingPermHash,
    tempPasswordHash: null,
    tempPasswordExpiresAt: null,
    tempPasswordUsed: false,
    mustChangePassword: true,
    tokenVersion: 1,
  });
  users.push(studentDoc);

  const profiles: Array<Record<string, unknown>> = [
    {
      _id: new mongoose.Types.ObjectId(),
      userId: studentId,
      fullName: 'Tejaswini Student',
      totalCredits: 0,
    },
  ];
  const notifications: Array<Record<string, unknown>> = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const sentMimes: string[] = [];
  let shouldFailGmail = false;

  t.mock.method(User, 'findById', async (id: unknown) => {
    return users.find((u) => String(u._id) === String(id)) || null;
  });
  const matchesUserFilter = (
    u: Record<string, unknown>,
    filter: Record<string, unknown>
  ): boolean => {
    if (Array.isArray(filter.$or)) {
      return filter.$or.some((sub) =>
        matchesUserFilter(u, sub as Record<string, unknown>)
      );
    }
    return Object.entries(filter).every(([k, v]) => {
      if (v && typeof v === 'object' && '$ne' in (v as Record<string, unknown>)) {
        return u[k] !== (v as {$ne: unknown}).$ne;
      }
      return u[k] === v;
    });
  };
  t.mock.method(User, 'findOne', (filter: Record<string, unknown>) => ({
    select: () => ({
      lean: async () => users.find((u) => matchesUserFilter(u, filter)) || null,
    }),
    then: (resolve: (v: unknown) => void) =>
      resolve(users.find((u) => matchesUserFilter(u, filter)) || null),
  }));
  t.mock.method(
    User,
    'findOneAndUpdate',
    async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const target = users.find((u) => matchesUserFilter(u, filter));
      if (!target) return null;
      const setObj = (update.$set || update) as Record<string, unknown>;
      Object.assign(target, setObj);
      return target;
    }
  );
  t.mock.method(StudentProfile, 'findOne', async (filter: Record<string, unknown>) => {
    return profiles.find((p) => String(p.userId) === String(filter.userId)) || null;
  });
  t.mock.method(Notification, 'create', async (payload: Record<string, unknown>) => {
    const doc = {_id: new mongoose.Types.ObjectId(), ...payload};
    notifications.push(doc);
    return doc;
  });
  t.mock.method(AuditLog, 'create', async (payload: Record<string, unknown>) => {
    const doc = {_id: new mongoose.Types.ObjectId(), ...payload};
    auditLogs.push(doc);
    return doc;
  });

  t.mock.method(gmailTransport, 'createOAuthClient', () => ({
    setCredentials() {},
    async getAccessToken() {
      return {token: 'ya29.ctrlAccessToken123'};
    },
    async getTokenInfo() {
      return {
        email: 'companycareprovider@gmail.com',
        scopes: [GMAIL_SEND_SCOPE],
      };
    },
  }));
  t.mock.method(gmailTransport, 'createGmailClient', () => ({
    users: {
      messages: {
        async send(req: {userId: string; requestBody: {raw: string}}) {
          if (shouldFailGmail) {
            throw new Error('Gmail API quota exceeded');
          }
          const mime = Buffer.from(req.requestBody.raw, 'base64url').toString('utf8');
          sentMimes.push(mime);
          return {data: {id: `gmail_ctrl_${sentMimes.length}`}};
        },
      },
    },
  }));

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const adminToken = signSessionToken({
    userId: String(adminId),
    role: 'admin',
    scope: 'full',
    tokenVersion: 0,
  });

  try {
    // 1. Approve student via Gmail API
    const approveRes = await fetch(
      `${baseUrl}/api/admin/verifications/${studentId}/approve`,
      {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${adminToken}`},
      }
    );
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as {
      uniquePlatformId: string;
      emailDelivery: {sent: boolean; messageId?: string};
    };
    assert.equal(approveJson.uniquePlatformId, 'VOL-STU-2026-0002');
    assert.equal(approveJson.emailDelivery.sent, true);
    assert.equal(approveJson.emailDelivery.messageId, 'gmail_ctrl_1');
    assert.match(sentMimes[0], /From: VOLUNTEERLY <companycareprovider@gmail\.com>/);

    // Simulate permanent password set
    studentDoc.passwordHash = existingPermHash;
    studentDoc.tempPasswordHash = null;
    studentDoc.mustChangePassword = false;
    const savedTokenVersion = Number(studentDoc.tokenVersion);

    // 2. Failed Gmail delivery preserves existing credentials and sessions
    shouldFailGmail = true;
    const failedReissue = await fetch(
      `${baseUrl}/api/admin/verifications/${studentId}/reissue-temp-password`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${adminToken}`},
      }
    );
    assert.equal(failedReissue.status, 502);
    const failedJson = (await failedReissue.json()) as {
      credentialsPreserved?: boolean;
      error: string;
    };
    assert.equal(failedJson.credentialsPreserved, true);
    assert.equal(studentDoc.passwordHash, existingPermHash);
    assert.equal(studentDoc.tokenVersion, savedTokenVersion);

    // 3. Successful Gmail reissue rotates credentials and invalidates prior sessions
    shouldFailGmail = false;
    const okReissue = await fetch(
      `${baseUrl}/api/admin/verifications/${studentId}/reissue-temp-password`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${adminToken}`},
      }
    );
    assert.equal(okReissue.status, 200);
    const okJson = (await okReissue.json()) as {
      emailDelivery: {sent: boolean; messageId?: string};
    };
    assert.equal(okJson.emailDelivery.sent, true);
    assert.equal(okJson.emailDelivery.messageId, 'gmail_ctrl_2');
    assert.equal(studentDoc.passwordHash, null);
    assert.equal(studentDoc.mustChangePassword, true);
    assert.equal(studentDoc.tokenVersion, savedTokenVersion + 1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    } else {
      delete (mongoose.connection as unknown as {readyState?: number}).readyState;
    }
    env.jwtSecret = prevJwt;
    env.gmail = prevGmail;
    env.resend = prevResend;
  }
});

test('Local Gmail OAuth script helpers enforce localhost callback, offline consent, state CSRF, and exact sender account verification', async () => {
  assert.equal(
    validateLocalRedirectUri('http://localhost:3000/oauth2callback').toString(),
    'http://localhost:3000/oauth2callback'
  );
  assert.throws(
    () => validateLocalRedirectUri('https://volunteerly-backend.onrender.com/oauth2callback'),
    /localhost/i
  );
  assert.throws(
    () => validateLocalRedirectUri('http://localhost:3000'),
    /callback path/i
  );

  assert.equal(verifyOAuthState('state_abc_123', 'state_abc_123'), true);
  assert.equal(verifyOAuthState('state_abc_123', 'state_xyz_999'), false);
  assert.equal(verifyOAuthState('state_abc_123', null), false);

  let capturedAuthUrlOpts: Record<string, unknown> | null = null;
  const mockClient: LocalOAuthClientLike = {
    generateAuthUrl(opts) {
      capturedAuthUrlOpts = opts as unknown as Record<string, unknown>;
      return 'https://accounts.google.com/o/oauth2/v2/auth?mock=1';
    },
    async getToken() {
      return {
        tokens: {
          access_token: 'ya29.mockAccess',
          refresh_token: '1//0gMockRefreshToken',
          id_token: 'mock-id-token',
          scope: `${GMAIL_SEND_SCOPE} openid email`,
        },
      };
    },
    async verifyIdToken() {
      return {
        getPayload: () => ({
          email: 'companycareprovider@gmail.com',
          email_verified: true,
        }),
      };
    },
    async getTokenInfo() {
      return {
        email: 'companycareprovider@gmail.com',
        scopes: [GMAIL_SEND_SCOPE, 'openid', 'email'],
      };
    },
  };

  buildGmailAuthorizationUrl(mockClient, {
    expectedEmail: 'companycareprovider@gmail.com',
    state: 'csrf_state_123',
  });
  assert.ok(capturedAuthUrlOpts);
  assert.equal(capturedAuthUrlOpts.access_type, 'offline');
  assert.equal(capturedAuthUrlOpts.prompt, 'consent');
  assert.equal(capturedAuthUrlOpts.login_hint, 'companycareprovider@gmail.com');
  assert.equal(capturedAuthUrlOpts.state, 'csrf_state_123');
  assert.ok(
    Array.isArray(capturedAuthUrlOpts.scope) &&
      capturedAuthUrlOpts.scope.includes(GMAIL_SEND_SCOPE)
  );

  const verified = await exchangeAndVerifyGmailOAuthCode({
    oauth2Client: mockClient,
    clientId: 'client-id',
    code: 'auth-code-123',
    expectedEmail: 'companycareprovider@gmail.com',
  });
  assert.equal(verified.verifiedEmail, 'companycareprovider@gmail.com');
  assert.equal(verified.refreshToken, '1//0gMockRefreshToken');

  // Wrong Google account must be rejected without returning refresh token
  await assert.rejects(
    exchangeAndVerifyGmailOAuthCode({
      oauth2Client: {
        ...mockClient,
        async verifyIdToken() {
          return {
            getPayload: () => ({
              email: 'someoneelse@gmail.com',
              email_verified: true,
            }),
          };
        },
      },
      clientId: 'client-id',
      code: 'auth-code-123',
      expectedEmail: 'companycareprovider@gmail.com',
    }),
    /does not match required sender/i
  );

  // Missing refresh_token must be rejected
  await assert.rejects(
    exchangeAndVerifyGmailOAuthCode({
      oauth2Client: {
        ...mockClient,
        async getToken() {
          return {tokens: {access_token: 'ya29.noRefresh'}};
        },
      },
      clientId: 'client-id',
      code: 'auth-code-123',
      expectedEmail: 'companycareprovider@gmail.com',
    }),
    /refresh_token/i
  );
});
