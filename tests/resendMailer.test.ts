import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {
  checkMailerHealth,
  isResendConfigured,
  resendTransport,
  sendTransactionalEmail,
} from '../backend/config/mailer.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {globalErrorHandler, notFoundApiHandler} from '../backend/middleware/errorHandler.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Notification} from '../backend/models/Notification.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import authRoutes from '../backend/routes/authRoutes.ts';

function attachSave<T extends Record<string, unknown>>(collection: T[], doc: T): T & {save: () => Promise<T>} {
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

test('Resend mailer: sendTransactionalEmail handles missing config, SDK success, API error, and thrown errors', async (t) => {
  const prevResend = {...env.resend};

  try {
    // 1. Missing config
    env.resend.apiKey = '';
    env.resend.fromEmail = '';
    assert.equal(isResendConfigured(), false);
    const unconfiguredRes = await sendTransactionalEmail({
      to: 'tejaswinigopalgarapati@gmail.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
    });
    assert.equal(unconfiguredRes.sent, false);
    assert.match(unconfiguredRes.error || '', /RESEND_API_KEY/);

    // 2. Successful Resend delivery using onboarding@resend.dev
    env.resend.apiKey = 're_test_mock_key_12345';
    env.resend.fromEmail = 'onboarding@resend.dev';
    assert.equal(isResendConfigured(), true);

    const capturedPayloads: Array<Record<string, unknown>> = [];
    t.mock.method(resendTransport, 'createClient', () => ({
      domains: {list: async () => ({data: [], error: null})},
      emails: {
        send: async (payload: Record<string, unknown>) => {
          capturedPayloads.push(payload);
          return {data: {id: 're_msg_001'}, error: null};
        },
      },
    }));

    const okRes = await sendTransactionalEmail({
      to: 'tejaswinigopalgarapati@gmail.com',
      subject: 'VOLUNTEERLY Account Approved',
      html: '<p>Approved</p>',
      text: 'Approved',
    });
    assert.equal(okRes.sent, true);
    assert.equal(okRes.messageId, 're_msg_001');
    assert.equal(capturedPayloads.length, 1);
    assert.equal(capturedPayloads[0].from, 'onboarding@resend.dev');
    assert.equal(capturedPayloads[0].to, 'tejaswinigopalgarapati@gmail.com');

    // 3. Resend API error response (e.g. testing sender restriction or validation error)
    t.mock.restoreAll();
    t.mock.method(resendTransport, 'createClient', () => ({
      domains: {list: async () => ({data: [], error: null})},
      emails: {
        send: async () => ({
          data: null,
          error: {
            message: 'You can only send testing emails to your own email address.',
            statusCode: 403,
            name: 'validation_error',
          },
        }),
      },
    }));

    const errRes = await sendTransactionalEmail({
      to: 'other@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
    });
    assert.equal(errRes.sent, false);
    assert.match(errRes.error || '', /testing emails/);

    // 4. Thrown network exception
    t.mock.restoreAll();
    t.mock.method(resendTransport, 'createClient', () => ({
      domains: {list: async () => ({data: [], error: null})},
      emails: {
        send: async () => {
          throw new Error('Resend network timeout');
        },
      },
    }));

    const throwRes = await sendTransactionalEmail({
      to: 'tejaswinigopalgarapati@gmail.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
    });
    assert.equal(throwRes.sent, false);
    assert.match(throwRes.error || '', /Resend network timeout/);
  } finally {
    env.resend = prevResend;
  }
});

test('Resend mailer: checkMailerHealth distinguishes missing config, full-access, sending-only restricted key, and invalid key', async (t) => {
  const prevResend = {...env.resend};

  try {
    env.resend.apiKey = '';
    env.resend.fromEmail = '';
    const missing = await checkMailerHealth();
    assert.equal(missing.status, 'not_configured');

    env.resend.apiKey = 're_test_health_key';
    env.resend.fromEmail = 'onboarding@resend.dev';

    t.mock.method(resendTransport, 'createClient', () => ({
      domains: {list: async () => ({data: [], error: null})},
      emails: {send: async () => ({data: {id: 'unused'}, error: null})},
    }));
    const fullAccess = await checkMailerHealth();
    assert.equal(fullAccess.status, 'verified');

    t.mock.restoreAll();
    t.mock.method(resendTransport, 'createClient', () => ({
      domains: {
        list: async () => ({
          data: null,
          error: {
            message: 'This API key is restricted to only send emails',
            statusCode: 401,
            name: 'restricted_api_key',
          },
        }),
      },
      emails: {send: async () => ({data: {id: 'unused'}, error: null})},
    }));
    const sendingOnly = await checkMailerHealth();
    assert.equal(sendingOnly.status, 'verified');

    t.mock.restoreAll();
    t.mock.method(resendTransport, 'createClient', () => ({
      domains: {
        list: async () => ({
          data: null,
          error: {
            message: 'API key is invalid',
            statusCode: 401,
            name: 'invalid_api_key',
          },
        }),
      },
      emails: {send: async () => ({data: {id: 'unused'}, error: null})},
    }));
    const invalidKey = await checkMailerHealth();
    assert.equal(invalidKey.status, 'error');
    assert.match(invalidKey.message, /API key is invalid/);
  } finally {
    env.resend = prevResend;
  }
});

test('Student approval & temp password reissue: Resend delivery preserves VOL-STU-2026-0002 and protects existing credentials on failure', async (t) => {
  const prevJwt = env.jwtSecret;
  const prevResend = {...env.resend};
  const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });
  env.jwtSecret = 'resend_controller_test_jwt_secret_123456';
  env.resend.apiKey = 're_test_controller_key_123456';
  env.resend.fromEmail = 'onboarding@resend.dev';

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
  const sentEmails: Array<{from: string; to: string; subject: string; text: string}> = [];
  let shouldFailEmail = false;

  t.mock.method(User, 'findById', async (id: unknown) => {
    return users.find((u) => String(u._id) === String(id)) || null;
  });
  const matchesUserFilter = (u: Record<string, unknown>, filter: Record<string, unknown>): boolean => {
    if (Array.isArray(filter.$or)) {
      return filter.$or.some((sub) => matchesUserFilter(u, sub as Record<string, unknown>));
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
  t.mock.method(resendTransport, 'createClient', () => ({
    domains: {list: async () => ({data: [], error: null})},
    emails: {
      send: async (mail: {from: string; to: string | string[]; subject: string; text: string}) => {
        if (shouldFailEmail) {
          return {
            data: null,
            error: {
              message: 'Simulated Resend rate limit',
              statusCode: 429,
              name: 'rate_limit_exceeded',
            },
          };
        }
        sentEmails.push({
          from: mail.from,
          to: Array.isArray(mail.to) ? mail.to.join(',') : mail.to,
          subject: mail.subject,
          text: mail.text,
        });
        return {data: {id: `re_msg_${sentEmails.length}`}, error: null};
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
    // 1. Approve student -> preserves VOL-STU-2026-0002, zero duplicates, emails via Resend
    const approveRes = await fetch(`${baseUrl}/api/admin/verifications/${studentId}/approve`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as {
      uniquePlatformId: string;
      emailDelivery: {sent: boolean; messageId?: string};
    };
    assert.equal(approveJson.uniquePlatformId, 'VOL-STU-2026-0002');
    assert.equal(approveJson.emailDelivery.sent, true);
    assert.equal(users.filter((u) => u.role === 'student').length, 1);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].from, 'onboarding@resend.dev');
    assert.equal(sentEmails[0].to, 'tejaswinigopalgarapati@gmail.com');

    // Simulate student setting permanent password after first login
    studentDoc.passwordHash = existingPermHash;
    studentDoc.tempPasswordHash = null;
    studentDoc.mustChangePassword = false;
    const savedTokenVersion = Number(studentDoc.tokenVersion);

    // 2. Failed Resend delivery on reissue -> does NOT invalidate existing password or sessions
    shouldFailEmail = true;
    const failedReissueRes = await fetch(
      `${baseUrl}/api/admin/verifications/${studentId}/reissue-temp-password`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${adminToken}`},
      }
    );
    assert.equal(failedReissueRes.status, 502);
    const failedReissueJson = (await failedReissueRes.json()) as {
      success: boolean;
      error: string;
      credentialsPreserved?: boolean;
    };
    assert.equal(failedReissueJson.success, false);
    assert.equal(failedReissueJson.credentialsPreserved, true);
    assert.match(failedReissueJson.error, /Existing credentials remain active/);
    assert.equal(studentDoc.passwordHash, existingPermHash);
    assert.equal(studentDoc.tempPasswordHash, null);
    assert.equal(studentDoc.mustChangePassword, false);
    assert.equal(studentDoc.tokenVersion, savedTokenVersion);

    // Student can still log in with existing credentials after failed reissue
    const loginStillWorksRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        identifier: 'VOL-STU-2026-0002',
        password: 'ExistingStrong!2026',
      }),
    });
    assert.equal(loginStillWorksRes.status, 200);

    // Repeated failure also keeps credentials intact and emits no bogus reissue notification
    const notificationCountBefore = notifications.length;
    const failedReissueRes2 = await fetch(
      `${baseUrl}/api/admin/verifications/${studentId}/reissue-temp-password`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${adminToken}`},
      }
    );
    assert.equal(failedReissueRes2.status, 502);
    assert.equal(studentDoc.passwordHash, existingPermHash);
    assert.equal(notifications.length, notificationCountBefore);
    assert.equal(
      auditLogs.filter((l) => l.action === 'TEMP_PASSWORD_REISSUE_FAILED').length,
      2
    );

    // Unconfigured Resend returns 503 without generating or invalidating credentials
    env.resend.apiKey = '';
    const unconfReissue = await fetch(
      `${baseUrl}/api/admin/verifications/${studentId}/reissue-temp-password`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${adminToken}`},
      }
    );
    assert.equal(unconfReissue.status, 503);
    assert.equal(studentDoc.passwordHash, existingPermHash);
    assert.equal(studentDoc.tokenVersion, savedTokenVersion);

    // 3. Successful Resend reissue -> rotates credentials, invalidates prior sessions, notifies student
    env.resend.apiKey = 're_test_controller_key_123456';
    shouldFailEmail = false;
    const okReissueRes = await fetch(
      `${baseUrl}/api/admin/verifications/${studentId}/reissue-temp-password`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${adminToken}`},
      }
    );
    assert.equal(okReissueRes.status, 200);
    const okReissueJson = (await okReissueRes.json()) as {
      success: boolean;
      emailDelivery: {sent: boolean; messageId?: string};
    };
    assert.equal(okReissueJson.success, true);
    assert.equal(okReissueJson.emailDelivery.sent, true);
    assert.equal(studentDoc.passwordHash, null);
    assert.ok(studentDoc.tempPasswordHash);
    assert.equal(studentDoc.mustChangePassword, true);
    assert.equal(studentDoc.tokenVersion, savedTokenVersion + 1);
    assert.equal(sentEmails.length, 2);
    assert.equal(sentEmails[1].to, 'tejaswinigopalgarapati@gmail.com');
    assert.equal(notifications.length, notificationCountBefore + 1);
    assert.equal(
      auditLogs.filter((l) => l.action === 'TEMP_PASSWORD_REISSUED').length,
      1
    );

    const tempMatch = sentEmails[1].text.match(/Temporary Password:\s*([^\s]+)/);
    assert.ok(tempMatch?.[1]);
    const newTempLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        identifier: 'VOL-STU-2026-0002',
        password: tempMatch[1],
      }),
    });
    assert.equal(newTempLoginRes.status, 200);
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
    env.resend = prevResend;
  }
});
