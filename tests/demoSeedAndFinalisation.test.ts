import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {McaDatasetImport} from '../backend/models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../backend/models/McaDatasetRecord.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import {VerificationLog} from '../backend/models/VerificationLog.ts';
import {
  parseDatabaseNameFromMongoUri,
  validateDemoEnvConfig,
} from '../backend/scripts/demoSafety.ts';
import {runDemoReset} from '../backend/scripts/resetDemo.ts';
import {DEMO_EVENT_CATEGORIES, runDemoSeed} from '../backend/scripts/seedDemo.ts';
import {verifyCertificateHashIntegrity} from '../backend/services/certificateService.ts';
import {roundCredits} from '../backend/utils/creditCalculator.ts';

function matchesSimpleFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown> = {}
): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(expected)) {
      const ok = expected.some((clause) =>
        matchesSimpleFilter(doc, clause as Record<string, unknown>)
      );
      if (!ok) return false;
      continue;
    }

    const actual = key.includes('.')
      ? key
          .split('.')
          .reduce<unknown>(
            (acc, part) =>
              acc && typeof acc === 'object'
                ? (acc as Record<string, unknown>)[part]
                : undefined,
            doc
          )
      : doc[key];

    if (expected instanceof RegExp) {
      if (!expected.test(String(actual ?? ''))) return false;
    } else if (expected && typeof expected === 'object' && '$in' in expected) {
      const vals = ((expected as {$in: unknown[]}).$in || []).map((v) => String(v));
      if (!vals.includes(String(actual ?? ''))) return false;
    } else {
      if (String(actual ?? '') !== String(expected ?? '')) return false;
    }
  }
  return true;
}

function makeQueryChain<T extends Record<string, unknown>>(rows: T[]) {
  const result = [...rows];
  const chain = {
    select() {
      return chain;
    },
    lean() {
      return Promise.resolve(result.map((r) => ({...r})));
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

function makeFindOneChain<T extends Record<string, unknown>>(row: T | null) {
  const chain = {
    select() {
      return chain;
    },
    lean() {
      return Promise.resolve(row ? {...row} : null);
    },
    then<TResult1 = T | null, TResult2 = never>(
      onfulfilled?: ((value: T | null) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(row).then(onfulfilled, onrejected);
    },
  };
  return chain;
}

test('demoSafety rejects production, missing opt-in, non-_demo databases, and same URI as MONGODB_URI', () => {
  assert.equal(
    parseDatabaseNameFromMongoUri('mongodb+srv://user:pass@cluster0.mongodb.net/volunteerly_demo?retryWrites=true'),
    'volunteerly_demo'
  );
  assert.equal(
    parseDatabaseNameFromMongoUri('mongodb://localhost:27017/app_demo'),
    'app_demo'
  );
  assert.equal(
    parseDatabaseNameFromMongoUri('mongodb://localhost:27017/'),
    null
  );
  assert.equal(
    parseDatabaseNameFromMongoUri('mongodb+srv://user:p/ass@cluster0.mongodb.net/volunteerly_demo?retryWrites=true'),
    'volunteerly_demo'
  );

  // 1. Production blocked
  assert.throws(
    () =>
      validateDemoEnvConfig({
        NODE_ENV: 'production',
        ALLOW_DEMO_SEED: 'true',
        DEMO_MONGODB_URI: 'mongodb+srv://x:y@cluster.mongodb.net/volunteerly_demo',
      }),
    /NODE_ENV=production/
  );

  // 2. ALLOW_DEMO_SEED !== 'true' blocked
  assert.throws(
    () =>
      validateDemoEnvConfig({
        NODE_ENV: 'development',
        ALLOW_DEMO_SEED: 'false',
        DEMO_MONGODB_URI: 'mongodb+srv://x:y@cluster.mongodb.net/volunteerly_demo',
      }),
    /ALLOW_DEMO_SEED/
  );

  // 3. Database name not ending in _demo blocked
  assert.throws(
    () =>
      validateDemoEnvConfig({
        NODE_ENV: 'development',
        ALLOW_DEMO_SEED: 'true',
        DEMO_MONGODB_URI: 'mongodb+srv://x:y@cluster.mongodb.net/volunteerly',
      }),
    /must end with "_demo"/
  );

  // 4. Matching MONGODB_URI blocked
  assert.throws(
    () =>
      validateDemoEnvConfig({
        NODE_ENV: 'development',
        ALLOW_DEMO_SEED: 'true',
        MONGODB_URI: 'mongodb+srv://x:y@cluster.mongodb.net/volunteerly_demo',
        DEMO_MONGODB_URI: 'mongodb+srv://x:y@cluster.mongodb.net/volunteerly_demo',
      }),
    /must not match MONGODB_URI/
  );

  // Valid config passes
  const valid = validateDemoEnvConfig({
    NODE_ENV: 'development',
    ALLOW_DEMO_SEED: 'true',
    MONGODB_URI: 'mongodb+srv://x:y@cluster.mongodb.net/volunteerly',
    DEMO_MONGODB_URI: 'mongodb+srv://x:y@cluster.mongodb.net/volunteerly_demo?retryWrites=true',
  });
  assert.equal(valid.databaseName, 'volunteerly_demo');
});

test('runDemoSeed & runDemoReset refuse execution before touching DB when safety checks fail', async () => {
  await assert.rejects(
    () =>
      runDemoSeed({
        skipConnect: true,
        envSource: {
          NODE_ENV: 'production',
          ALLOW_DEMO_SEED: 'true',
          DEMO_MONGODB_URI: 'mongodb://localhost:27017/volunteerly_demo',
        },
      }),
    /NODE_ENV=production/
  );

  await assert.rejects(
    () =>
      runDemoReset({
        skipConnect: true,
        envSource: {
          NODE_ENV: 'development',
          ALLOW_DEMO_SEED: 'false',
          DEMO_MONGODB_URI: 'mongodb://localhost:27017/volunteerly_demo',
        },
      }),
    /ALLOW_DEMO_SEED/
  );
});

test('runDemoSeed covers 15 categories, bcrypt passwords, verified/unverified hours, valid HMAC certs, and selective runDemoReset preserves non-demo data', async () => {
  const prevJwt = env.jwtSecret;
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  env.jwtSecret = 'demo-test-jwt-secret-1234567890';
  process.env.CERTIFICATE_SIGNING_SECRET = 'demo-test-hmac-secret-1234567890';

  type StoreMap = Record<string, Array<Record<string, unknown>>>;
  const nonDemoUserId = new mongoose.Types.ObjectId();
  const nonDemoEventId = new mongoose.Types.ObjectId();

  const collections: StoreMap = {
    users: [
      {
        _id: nonDemoUserId,
        email: 'real.student@university.edu',
        role: 'student',
        status: 'approved',
      },
    ],
    studentprofiles: [],
    ngoprofiles: [],
    mcadatasetimports: [],
    mcadatasetrecords: [],
    verificationlogs: [],
    events: [
      {
        _id: nonDemoEventId,
        ngoUserId: new mongoose.Types.ObjectId(),
        title: 'Production Real Event',
        category: 'Education & Literacy',
        status: 'published',
      },
    ],
    registrations: [],
    tasks: [],
    attendances: [],
    credittransactions: [
      {
        _id: new mongoose.Types.ObjectId(),
        studentUserId: nonDemoUserId,
        eventId: nonDemoEventId,
        credits: 20,
        type: 'earned',
      },
    ],
    certificates: [
      {
        _id: new mongoose.Types.ObjectId(),
        certificateCode: 'VOL-CERT-2026-000001',
        studentUserId: nonDemoUserId,
        eventId: nonDemoEventId,
        ngoUserId: new mongoose.Types.ObjectId(),
      },
    ],
    notifications: [],
    auditlogs: [
      {
        _id: new mongoose.Types.ObjectId(),
        actorUserId: nonDemoUserId,
        actorRole: 'student',
        action: 'REAL_USER_ACTION',
        details: {},
      },
    ],
  };

  function wireModelMock(
    Model: {
      find: unknown;
      findOne: unknown;
      create: unknown;
      deleteMany: unknown;
      insertMany?: unknown;
      countDocuments?: unknown;
      collection: {name: string};
    },
    storeKey: string
  ) {
    const orig = {
      find: Model.find,
      findOne: Model.findOne,
      create: Model.create,
      deleteMany: Model.deleteMany,
      insertMany: Model.insertMany,
      countDocuments: Model.countDocuments,
    };
    const arr = collections[storeKey];

    Model.find = (filter: Record<string, unknown> = {}) =>
      makeQueryChain(arr.filter((d) => matchesSimpleFilter(d, filter)));

    Model.findOne = (filter: Record<string, unknown> = {}) =>
      makeFindOneChain(arr.find((d) => matchesSimpleFilter(d, filter)) || null);

    Model.create = async (input: unknown) => {
      const insertOne = (doc: Record<string, unknown>) => {
        const record: Record<string, unknown> = {
          ...doc,
          _id: doc._id || new mongoose.Types.ObjectId(),
          createdAt: doc.createdAt || new Date(),
          save: async () => record,
        };
        arr.push(record);
        return record;
      };
      if (Array.isArray(input)) {
        return input.map((item) => insertOne(item as Record<string, unknown>));
      }
      return insertOne(input as Record<string, unknown>);
    };

    if (Model.insertMany) {
      Model.insertMany = async (docs: Array<Record<string, unknown>>) => {
        const created = docs.map((d) => {
          const rec = {
            ...d,
            _id: d._id || new mongoose.Types.ObjectId(),
            createdAt: d.createdAt || new Date(),
          };
          arr.push(rec);
          return rec;
        });
        return created;
      };
    }

    if (Model.countDocuments) {
      Model.countDocuments = async (filter: Record<string, unknown> = {}) =>
        arr.filter((d) => matchesSimpleFilter(d, filter)).length;
    }

    Model.deleteMany = async (filter: Record<string, unknown> = {}) => {
      const before = arr.length;
      collections[storeKey] = arr.filter((d) => !matchesSimpleFilter(d, filter));
      arr.splice(0, arr.length, ...collections[storeKey]);
      return {deletedCount: before - collections[storeKey].length};
    };

    return () => {
      Model.find = orig.find;
      Model.findOne = orig.findOne;
      Model.create = orig.create;
      Model.deleteMany = orig.deleteMany;
      if (Model.insertMany) Model.insertMany = orig.insertMany;
      if (Model.countDocuments) Model.countDocuments = orig.countDocuments;
    };
  }

  const restores = [
    wireModelMock(User as never, 'users'),
    wireModelMock(StudentProfile as never, 'studentprofiles'),
    wireModelMock(NgoProfile as never, 'ngoprofiles'),
    wireModelMock(McaDatasetImport as never, 'mcadatasetimports'),
    wireModelMock(McaDatasetRecord as never, 'mcadatasetrecords'),
    wireModelMock(VerificationLog as never, 'verificationlogs'),
    wireModelMock(Event as never, 'events'),
    wireModelMock(Registration as never, 'registrations'),
    wireModelMock(Task as never, 'tasks'),
    wireModelMock(Attendance as never, 'attendances'),
    wireModelMock(CreditTransaction as never, 'credittransactions'),
    wireModelMock(Certificate as never, 'certificates'),
    wireModelMock(Notification as never, 'notifications'),
    wireModelMock(AuditLog as never, 'auditlogs'),
  ];

  const origDbDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
  Object.defineProperty(mongoose.connection, 'db', {
    configurable: true,
    get: () => ({
      collection: (name: string) => ({
        deleteMany: async (filter: Record<string, unknown>) => {
          const storeKey = name.toLowerCase();
          const arr = collections[storeKey] || [];
          const kept = arr.filter((d) => !matchesSimpleFilter(d, filter));
          const deletedCount = arr.length - kept.length;
          collections[storeKey] = kept;
          return {deletedCount};
        },
      }),
    }),
  });

  try {
    assert.equal(DEMO_EVENT_CATEGORIES.length, 15);

    const demoEnv = {
      NODE_ENV: 'development',
      ALLOW_DEMO_SEED: 'true',
      MONGODB_URI: 'mongodb://localhost:27017/volunteerly',
      DEMO_MONGODB_URI: 'mongodb://localhost:27017/volunteerly_demo',
      CERTIFICATE_SIGNING_SECRET: 'demo-test-hmac-secret-1234567890',
    };

    const seedRes = await runDemoSeed({
      envSource: demoEnv,
      skipConnect: true,
      demoPassword: 'SynthDemo#Password2026!',
      logger: () => undefined,
    });

    assert.equal(seedRes.alreadySeeded, false);
    assert.equal(seedRes.categoriesCovered, 15);
    assert.equal(seedRes.counts.events, 15);
    assert.ok(seedRes.counts.certificates >= 6);

    // Check all 15 categories exist on demo events
    const demoEvents = collections.events.filter((e) => e._id !== nonDemoEventId);
    const categories = new Set(demoEvents.map((e) => String(e.category)));
    assert.equal(categories.size, 15);
    for (const cat of DEMO_EVENT_CATEGORIES) {
      assert.ok(categories.has(cat), `Missing category ${cat}`);
    }

    // Verify password hashes are bcrypt hashes, never plaintext
    const demoUsers = collections.users.filter((u) => u._id !== nonDemoUserId);
    for (const u of demoUsers) {
      assert.ok(String(u.email).endsWith('@demo.volunteerly.local'));
      if (u.passwordHash) {
        assert.notEqual(u.passwordHash, 'SynthDemo#Password2026!');
        assert.equal(
          await bcrypt.compare('SynthDemo#Password2026!', String(u.passwordHash)),
          true
        );
      }
    }

    // Verify both marked (unverified) and verified attendance exist, and StudentProfile.totalCredits reconciles
    const markedAttendance = collections.attendances.filter(
      (a) => a.verificationStatus === 'marked'
    );
    const verifiedAttendance = collections.attendances.filter(
      (a) => a.verificationStatus === 'verified'
    );
    assert.ok(markedAttendance.length >= 2);
    assert.ok(verifiedAttendance.length >= 5);

    for (const sp of collections.studentprofiles) {
      const txs = collections.credittransactions.filter(
        (tx) => String(tx.studentUserId) === String(sp.userId)
      );
      const ledgerSum = roundCredits(
        Math.max(
          0,
          txs.reduce((sum, tx) => sum + Number(tx.credits || 0), 0)
        )
      );
      assert.equal(sp.totalCredits, ledgerSum);
    }

    // Verify seeded certificates have valid HMAC verificationHash and include both issued and revoked
    const demoCerts = collections.certificates.filter(
      (c) => String(c.studentUserId) !== String(nonDemoUserId)
    );
    assert.ok(demoCerts.some((c) => c.status === 'issued'));
    assert.ok(demoCerts.some((c) => c.status === 'revoked'));
    for (const cert of demoCerts) {
      assert.equal(verifyCertificateHashIntegrity(cert as never), true);
    }

    // Verify idempotency: second seed call detects existing admin and makes no duplicates
    const secondRes = await runDemoSeed({
      envSource: demoEnv,
      skipConnect: true,
      demoPassword: 'SynthDemo#Password2026!',
      logger: () => undefined,
    });
    assert.equal(secondRes.alreadySeeded, true);

    // Run selective reset and ensure non-demo data stays intact while demo data is cleanly removed
    const resetRes = await runDemoReset({
      envSource: demoEnv,
      skipConnect: true,
      logger: () => undefined,
    });
    assert.equal(resetRes.databaseName, 'volunteerly_demo');
    assert.equal(collections.users.length, 1);
    assert.equal(String(collections.users[0]._id), String(nonDemoUserId));
    assert.equal(collections.events.length, 1);
    assert.equal(String(collections.events[0]._id), String(nonDemoEventId));
    assert.equal(collections.certificates.length, 1);
    assert.equal(collections.credittransactions.length, 1);
    assert.equal(collections.auditlogs.length, 1);
    assert.equal(collections.studentprofiles.length, 0);
    assert.equal(collections.ngoprofiles.length, 0);
  } finally {
    if (origDbDescriptor) {
      Object.defineProperty(mongoose.connection, 'db', origDbDescriptor);
    }
    for (const restore of restores) restore();
    env.jwtSecret = prevJwt;
    if (prevCertSecret === undefined) delete process.env.CERTIFICATE_SIGNING_SECRET;
    else process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
  }
});
