import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {
  GMAIL_SEND_SCOPE,
  gmailTransport,
  resendTransport,
} from '../backend/config/mailer.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {
  globalErrorHandler,
  notFoundApiHandler,
} from '../backend/middleware/errorHandler.ts';
import {createAdminTestEmailLimiter} from '../backend/middleware/rateLimit.ts';
import {
  createSecurityHeadersMiddleware,
  csrfOriginGuard,
} from '../backend/middleware/security.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {VerificationLog} from '../backend/models/VerificationLog.ts';
import {createAdminRouter} from '../backend/routes/adminRoutes.ts';

async function startServer(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

test('POST /api/admin/mailer/test: enforces admin RBAC, strict single-recipient validation, Gmail-only dispatch, secret redaction, rate limit, and zero DB mutations', async (t) => {
  const prevJwt = env.jwtSecret;
  const prevGmail = {...env.gmail};
  const prevResend = {...env.resend};
  const origReadyDesc = Object.getOwnPropertyDescriptor(
    mongoose.connection,
    'readyState'
  );

  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  env.jwtSecret = 'admin_test_email_jwt_secret_123456';
  env.gmail = {
    clientId: 'client-id-admin-test',
    clientSecret: 'GOCSPX-admin-test-secret-999999',
    redirectUri: 'https://volunteerly-backend.onrender.com/api/auth/google/callback',
    senderEmail: 'companycareprovider@gmail.com',
    refreshToken: '1//0gAdminTestRefreshToken999999',
  };
  env.resend = {
    apiKey: 're_admin_test_fallback_key_999',
    fromEmail: 'onboarding@resend.dev',
  };

  const adminId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();

  const dbAuthReads: string[] = [];
  let unexpectedDbOps = 0;

  t.mock.method(User, 'findById', async (id: unknown) => {
    const idStr = String(id);
    dbAuthReads.push(idStr);
    if (idStr === String(adminId)) {
      return {
        _id: adminId,
        email: 'admin@volunteerly.test',
        role: 'admin',
        status: 'approved',
        mustChangePassword: false,
        tokenVersion: 0,
      };
    }
    if (idStr === String(studentId)) {
      return {
        _id: studentId,
        email: 'tejaswinigopalgarapati@gmail.com',
        role: 'student',
        status: 'approved',
        mustChangePassword: false,
        tokenVersion: 0,
      };
    }
    return null;
  });

  for (const [model, method] of [
    [User, 'findOne'],
    [User, 'find'],
    [User, 'findOneAndUpdate'],
    [User, 'updateOne'],
    [User, 'create'],
    [StudentProfile, 'findOne'],
    [StudentProfile, 'updateOne'],
    [StudentProfile, 'create'],
    [NgoProfile, 'findOne'],
    [NgoProfile, 'updateOne'],
    [Notification, 'create'],
    [AuditLog, 'create'],
    [VerificationLog, 'create'],
  ] as const) {
    t.mock.method(model, method, async () => {
      unexpectedDbOps += 1;
      throw new Error(`Unexpected DB operation: ${method}`);
    });
  }

  let gmailSendCalls = 0;
  let resendCalls = 0;
  let mockAccessToken: string | null = 'ya29.adminTestAccessToken999';
  let mockAccessTokenError: Error | null = null;
  let mockSendError: Error | null = null;
  const capturedSentMimes: string[] = [];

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
        return {data: {id: 're_forbidden_fallback'}, error: null};
      },
    },
  }));

  t.mock.method(gmailTransport, 'createOAuthClient', () => ({
    setCredentials() {},
    async getAccessToken() {
      if (mockAccessTokenError) {
        throw mockAccessTokenError;
      }
      return {token: mockAccessToken};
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
          if (mockSendError) {
            throw mockSendError;
          }
          assert.equal(req.userId, 'me');
          gmailSendCalls += 1;
          capturedSentMimes.push(
            Buffer.from(req.requestBody.raw, 'base64url').toString('utf8')
          );
          return {data: {id: `gmail_test_${gmailSendCalls}`}};
        },
      },
    },
  }));

  const app = express();
  app.set('trust proxy', 1);
  app.use(createSecurityHeadersMiddleware());
  app.use(cookieParser());
  app.use('/api', csrfOriginGuard);
  app.use(express.json({limit: '1mb'}));
  app.use(
    '/api/admin',
    createAdminRouter({
      testEmailLimiter: createAdminTestEmailLimiter({windowMs: 60_000, limit: 50}),
    })
  );
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  const srv = await startServer(app);
  const adminToken = signSessionToken({
    userId: String(adminId),
    role: 'admin',
    scope: 'full',
    tokenVersion: 0,
  });
  const studentToken = signSessionToken({
    userId: String(studentId),
    role: 'student',
    scope: 'full',
    tokenVersion: 0,
  });

  try {
    // 1. Successful Gmail API test email (also checks default subject/text)
    const okRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: 'tejaswinigopalgarapati@gmail.com',
        subject: 'VOLUNTEERLY Gmail API Test',
        text: 'Hello <Admin> & Team!',
      }),
    });
    assert.equal(okRes.status, 200);
    const okText = await okRes.text();
    const okJson = JSON.parse(okText) as {
      success: boolean;
      sent: boolean;
      provider: string;
      messageId: string;
    };
    assert.deepEqual(okJson, {
      success: true,
      sent: true,
      provider: 'gmail_api',
      messageId: 'gmail_test_1',
    });
    assert.equal(gmailSendCalls, 1);
    assert.equal(resendCalls, 0);
    assert.match(
      capturedSentMimes[0],
      /^From: VOLUNTEERLY <companycareprovider@gmail\.com>/m
    );
    assert.match(
      capturedSentMimes[0],
      /^To: tejaswinigopalgarapati@gmail\.com/m
    );
    assert.equal(okText.includes(env.gmail.refreshToken), false);
    assert.equal(okText.includes(env.gmail.clientSecret), false);
    assert.equal(okText.includes('ya29.'), false);

    // 2. Missing authentication -> 401
    const unauthRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(unauthRes.status, 401);

    // 3. Invalid authentication -> 401
    const badAuthRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer invalid.jwt.token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(badAuthRes.status, 401);

    // 4. Non-admin user rejection -> 403
    const studentRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(studentRes.status, 403);

    // 5. Invalid recipient -> 400
    for (const badTo of [
      'not-an-email',
      'user@localhost',
      'bad\r\nBcc:evil@test.com',
      'x'.repeat(250) + '@example.com',
    ]) {
      const invalidToRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({to: badTo}),
      });
      assert.equal(invalidToRes.status, 400);
    }

    // 6. Missing recipient -> 400
    const missingToRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({subject: 'Test'}),
    });
    assert.equal(missingToRes.status, 400);

    // 7. Multiple recipients rejected -> 400
    for (const multiTo of [
      ['a@example.com', 'b@example.com'],
      'a@example.com, b@example.com',
      'a@example.com;b@example.com',
      'a@example.com b@example.com',
    ]) {
      const multiRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({to: multiTo}),
      });
      assert.equal(multiRes.status, 400);
    }

    // 8. Unexpected request fields rejected (cc, bcc, attachments, html, arbitrary) -> 400
    for (const badPayload of [
      {to: 'a@example.com', cc: 'b@example.com'},
      {to: 'a@example.com', bcc: 'b@example.com'},
      {to: 'a@example.com', attachments: []},
      {to: 'a@example.com', html: '<script>alert(1)</script>'},
      {to: 'a@example.com', extraField: 'nope'},
      {to: 'a@example.com', subject: 'Bad\r\nX-Inject: 1'},
    ]) {
      const extraRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(badPayload),
      });
      assert.equal(extraRes.status, 400);
    }

    // 9. Gmail provider unavailable (none configured) -> 503, does not send
    const savedGmail = {...env.gmail};
    const savedResend = {...env.resend};
    env.gmail.refreshToken = '';
    env.resend.apiKey = '';
    env.resend.fromEmail = '';

    const unavailableRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(unavailableRes.status, 503);
    assert.equal(gmailSendCalls, 1);
    assert.equal(resendCalls, 0);

    // 12. Resend provider active (without Gmail) -> refuses with 503, NEVER falls back to Resend
    env.resend = {...savedResend};
    const resendActiveRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(resendActiveRes.status, 503);
    const resendActiveJson = (await resendActiveRes.json()) as {
      provider: string;
      sent: boolean;
    };
    assert.equal(resendActiveJson.provider, 'resend');
    assert.equal(resendActiveJson.sent, false);
    assert.equal(resendCalls, 0);
    assert.equal(gmailSendCalls, 1);

    // Restore Gmail configuration
    env.gmail = {...savedGmail};

    // 10. Gmail authentication failure -> 502 with redacted error
    mockAccessTokenError = new Error(
      `invalid_grant client_secret=${env.gmail.clientSecret} refresh_token=${env.gmail.refreshToken}`
    );
    const authFailRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(authFailRes.status, 502);
    const authFailText = await authFailRes.text();
    assert.equal(authFailText.includes(env.gmail.clientSecret), false);
    assert.equal(authFailText.includes(env.gmail.refreshToken), false);
    assert.equal(gmailSendCalls, 1);
    assert.equal(resendCalls, 0);
    mockAccessTokenError = null;

    // 11. Gmail sending failure -> 502 with redacted error, no fallback
    mockSendError = new Error(
      `Gmail API backend error ya29.secretAccessToken999 secret=${env.gmail.clientSecret}`
    );
    const sendFailRes = await fetch(`${srv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(sendFailRes.status, 502);
    const sendFailText = await sendFailRes.text();
    assert.equal(sendFailText.includes('ya29.secretAccessToken999'), false);
    assert.equal(sendFailText.includes(env.gmail.clientSecret), false);
    assert.equal(resendCalls, 0);
    mockSendError = null;

    // 14. Confirm NO database reads or writes happened in the test-email controller
    // (Only requireAuth reads User.findById for the caller; never any student read or DB mutation)
    assert.equal(unexpectedDbOps, 0);
    assert.equal(
      dbAuthReads.filter((id) => id !== String(adminId) && id !== String(studentId))
        .length,
      0
    );
  } finally {
    await srv.close();
  }

  // 13. Rate-limit enforcement on default createAdminRouter() (strict 5 requests / 15 min)
  const limitedApp = express();
  limitedApp.use(express.json());
  limitedApp.use('/api/admin', createAdminRouter());
  limitedApp.use(globalErrorHandler);
  const limitedSrv = await startServer(limitedApp);
  try {
    for (let i = 0; i < 5; i += 1) {
      const r = await fetch(`${limitedSrv.baseUrl}/api/admin/mailer/test`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
      });
      assert.equal(r.status, 200);
    }
    const blocked = await fetch(`${limitedSrv.baseUrl}/api/admin/mailer/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'tejaswinigopalgarapati@gmail.com'}),
    });
    assert.equal(blocked.status, 429);
    const blockedJson = (await blocked.json()) as {code?: string};
    assert.equal(blockedJson.code, 'RATE_LIMIT_EXCEEDED');
  } finally {
    await limitedSrv.close();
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
