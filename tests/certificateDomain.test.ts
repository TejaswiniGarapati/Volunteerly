import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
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
import {
  checkCertificateEligibility,
  computeCertificateVerificationHash,
  generateNextCertificateCode,
  issueCertificate,
  revokeCertificate,
  verifyCertificateByCode,
  verifyCertificateHashIntegrity,
} from '../backend/services/certificateService.ts';

interface MemDoc extends Record<string, unknown> {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt?: Date;
}

function matchesFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown>
): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    return String(actual ?? '') === String(expected ?? '');
  });
}

function makeChain<T extends MemDoc>(rows: T[]) {
  const result = [...rows];
  const chain = {
    session(_s: unknown) {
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

interface MockStore {
  users: MemDoc[];
  studentProfiles: MemDoc[];
  ngoProfiles: MemDoc[];
  events: MemDoc[];
  registrations: MemDoc[];
  attendances: MemDoc[];
  creditTransactions: MemDoc[];
  counters: MemDoc[];
  certificates: MemDoc[];
  auditLogs: MemDoc[];
  notifications: MemDoc[];
}

function installCertificateStoreMocks(
  store: MockStore,
  options?: {onCertificateCreate?: () => Promise<void> | void}
): () => void {
  const orig = {
    eventFindById: Event.findById,
    regFindOne: Registration.findOne,
    attFindOne: Attendance.findOne,
    txFind: CreditTransaction.find,
    userFindById: User.findById,
    studentFindOne: StudentProfile.findOne,
    ngoFindOne: NgoProfile.findOne,
    counterFindOneAndUpdate: Counter.findOneAndUpdate,
    certFindOne: Certificate.findOne,
    certFindById: Certificate.findById,
    certCreate: Certificate.create,
    certFindOneAndUpdate: Certificate.findOneAndUpdate,
    auditCreate: AuditLog.create,
    notifCreate: Notification.create,
  };

  (Event as unknown as Record<string, unknown>).findById = async (id: unknown) =>
    store.events.find((e) => String(e._id) === String(id)) || null;

  (Registration as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.registrations.find((r) => matchesFilter(r, filter)) || null;

  (Attendance as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.attendances.find((a) => matchesFilter(a, filter)) || null;

  (CreditTransaction as unknown as Record<string, unknown>).find = (
    filter: Record<string, unknown>
  ) => makeChain(store.creditTransactions.filter((t) => matchesFilter(t, filter)));

  (User as unknown as Record<string, unknown>).findById = async (id: unknown) =>
    store.users.find((u) => String(u._id) === String(id)) || null;

  (StudentProfile as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.studentProfiles.find((s) => matchesFilter(s, filter)) || null;

  (NgoProfile as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.ngoProfiles.find((n) => matchesFilter(n, filter)) || null;

  (Counter as unknown as Record<string, unknown>).findOneAndUpdate = async (
    filter: {key: string},
    update: {$inc?: {seq?: number}}
  ) => {
    let counter = store.counters.find((c) => c.key === filter.key);
    if (!counter) {
      counter = {
        _id: new mongoose.Types.ObjectId(),
        key: filter.key,
        seq: 0,
        createdAt: new Date(),
      };
      store.counters.push(counter);
    }
    const inc = Number(update?.$inc?.seq || 0);
    counter.seq = Number(counter.seq || 0) + inc;
    return counter;
  };

  (Certificate as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.certificates.find((c) => matchesFilter(c, filter)) || null;

  (Certificate as unknown as Record<string, unknown>).findById = async (id: unknown) =>
    store.certificates.find((c) => String(c._id) === String(id)) || null;

  (Certificate as unknown as Record<string, unknown>).create = async (
    payloadOrArr: Record<string, unknown> | Array<Record<string, unknown>>
  ) => {
    if (options?.onCertificateCreate) {
      await options.onCertificateCreate();
    }
    const items = Array.isArray(payloadOrArr) ? payloadOrArr : [payloadOrArr];
    const created: MemDoc[] = [];

    for (const item of items) {
      if (
        store.certificates.some(
          (c) =>
            String(c.eventId) === String(item.eventId) &&
            String(c.studentUserId) === String(item.studentUserId)
        )
      ) {
        const dupErr = new Error(
          'E11000 duplicate key error collection: certificates index: eventId_1_studentUserId_1'
        ) as Error & {code: number};
        dupErr.code = 11000;
        throw dupErr;
      }
      if (
        store.certificates.some(
          (c) => String(c.certificateCode) === String(item.certificateCode)
        )
      ) {
        const dupErr = new Error(
          'E11000 duplicate key error collection: certificates index: certificateCode_1'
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
      store.certificates.push(doc);
      created.push(doc);
    }

    return Array.isArray(payloadOrArr) ? created : created[0];
  };

  (Certificate as unknown as Record<string, unknown>).findOneAndUpdate = async (
    filter: Record<string, unknown>,
    update: {$set?: Record<string, unknown>}
  ) => {
    const cert = store.certificates.find((c) => matchesFilter(c, filter));
    if (!cert) return null;
    if (update?.$set) {
      Object.assign(cert, update.$set);
    }
    return cert;
  };

  (AuditLog as unknown as Record<string, unknown>).create = async (
    payload: Record<string, unknown>
  ) => {
    const doc: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      ...payload,
      createdAt: new Date(),
    };
    store.auditLogs.push(doc);
    return doc;
  };

  (Notification as unknown as Record<string, unknown>).create = async (
    payload: Record<string, unknown>
  ) => {
    const doc: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      isRead: false,
      emailSent: false,
      ...payload,
      createdAt: new Date(),
    };
    store.notifications.push(doc);
    return doc;
  };

  return () => {
    (Event as unknown as Record<string, unknown>).findById = orig.eventFindById;
    (Registration as unknown as Record<string, unknown>).findOne = orig.regFindOne;
    (Attendance as unknown as Record<string, unknown>).findOne = orig.attFindOne;
    (CreditTransaction as unknown as Record<string, unknown>).find = orig.txFind;
    (User as unknown as Record<string, unknown>).findById = orig.userFindById;
    (StudentProfile as unknown as Record<string, unknown>).findOne = orig.studentFindOne;
    (NgoProfile as unknown as Record<string, unknown>).findOne = orig.ngoFindOne;
    (Counter as unknown as Record<string, unknown>).findOneAndUpdate =
      orig.counterFindOneAndUpdate;
    (Certificate as unknown as Record<string, unknown>).findOne = orig.certFindOne;
    (Certificate as unknown as Record<string, unknown>).findById = orig.certFindById;
    (Certificate as unknown as Record<string, unknown>).create = orig.certCreate;
    (Certificate as unknown as Record<string, unknown>).findOneAndUpdate =
      orig.certFindOneAndUpdate;
    (AuditLog as unknown as Record<string, unknown>).create = orig.auditCreate;
    (Notification as unknown as Record<string, unknown>).create = orig.notifCreate;
  };
}

function createBaselineStore(): {
  store: MockStore;
  ids: {
    ngoId: mongoose.Types.ObjectId;
    otherNgoId: mongoose.Types.ObjectId;
    adminId: mongoose.Types.ObjectId;
    studentId1: mongoose.Types.ObjectId;
    studentId2: mongoose.Types.ObjectId;
    eventId: mongoose.Types.ObjectId;
    regId1: mongoose.Types.ObjectId;
    regId2: mongoose.Types.ObjectId;
    attId1: mongoose.Types.ObjectId;
    attId2: mongoose.Types.ObjectId;
  };
} {
  const ngoId = new mongoose.Types.ObjectId();
  const otherNgoId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();
  const studentId1 = new mongoose.Types.ObjectId();
  const studentId2 = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const regId1 = new mongoose.Types.ObjectId();
  const regId2 = new mongoose.Types.ObjectId();
  const attId1 = new mongoose.Types.ObjectId();
  const attId2 = new mongoose.Types.ObjectId();

  const store: MockStore = {
    users: [
      {
        _id: ngoId,
        email: 'ngo@example.org',
        role: 'ngo',
        status: 'approved',
        uniquePlatformId: 'VOL-NGO-2026-0001',
        createdAt: new Date(),
      },
      {
        _id: otherNgoId,
        email: 'other-ngo@example.org',
        role: 'ngo',
        status: 'approved',
        uniquePlatformId: 'VOL-NGO-2026-0002',
        createdAt: new Date(),
      },
      {
        _id: adminId,
        email: 'admin@example.org',
        role: 'admin',
        status: 'approved',
        createdAt: new Date(),
      },
      {
        _id: studentId1,
        email: 'student1@example.edu',
        role: 'student',
        status: 'approved',
        uniquePlatformId: 'VOL-STU-2026-0011',
        createdAt: new Date(),
      },
      {
        _id: studentId2,
        email: 'student2@example.edu',
        role: 'student',
        status: 'approved',
        uniquePlatformId: 'VOL-STU-2026-0012',
        createdAt: new Date(),
      },
    ],
    studentProfiles: [
      {
        _id: new mongoose.Types.ObjectId(),
        userId: studentId1,
        fullName: 'Aarav Kulkarni',
        phone: '+91-9000000001',
        studentRollNumber: 'CS2401',
        totalCredits: 25,
        createdAt: new Date(),
      },
      {
        _id: new mongoose.Types.ObjectId(),
        userId: studentId2,
        fullName: 'Meera Nair',
        phone: '+91-9000000002',
        studentRollNumber: 'CS2402',
        totalCredits: 15,
        createdAt: new Date(),
      },
    ],
    ngoProfiles: [
      {
        _id: new mongoose.Types.ObjectId(),
        userId: ngoId,
        organizationName: 'Green Canopy Foundation',
        authorizedSignatoryName: 'Dr. Ananya Deshmukh',
        authorizedSignatoryDesignation: 'Managing Trustee',
        certificateIssuanceAuthorized: true,
        createdAt: new Date(),
      },
    ],
    events: [
      {
        _id: eventId,
        ngoUserId: ngoId,
        title: 'Urban Mangrove Restoration Drive',
        startDate: new Date('2026-11-10T07:00:00.000Z'),
        endDate: new Date('2026-11-10T13:00:00.000Z'),
        status: 'completed',
        createdAt: new Date(),
      },
    ],
    registrations: [
      {
        _id: regId1,
        eventId,
        studentUserId: studentId1,
        status: 'approved',
        createdAt: new Date(),
      },
      {
        _id: regId2,
        eventId,
        studentUserId: studentId2,
        status: 'registered', // Legacy approved registration status compatibility
        createdAt: new Date(),
      },
    ],
    attendances: [
      {
        _id: attId1,
        eventId,
        studentUserId: studentId1,
        markedByNgoId: ngoId,
        status: 'present',
        hoursServed: 5,
        verificationStatus: 'verified',
        verifiedByNgoId: ngoId,
        createdAt: new Date(),
      },
      {
        _id: attId2,
        eventId,
        studentUserId: studentId2,
        markedByNgoId: ngoId,
        status: 'present',
        hoursServed: 3.5,
        verificationStatus: 'verified',
        verifiedByNgoId: ngoId,
        createdAt: new Date(),
      },
    ],
    creditTransactions: [
      {
        _id: new mongoose.Types.ObjectId(),
        eventId,
        studentUserId: studentId1,
        attendanceId: attId1,
        awardedByNgoId: ngoId,
        credits: 25,
        type: 'earned',
        createdAt: new Date(),
      },
      {
        _id: new mongoose.Types.ObjectId(),
        eventId,
        studentUserId: studentId2,
        attendanceId: attId2,
        awardedByNgoId: ngoId,
        credits: 17.5,
        type: 'earned',
        createdAt: new Date(),
      },
    ],
    counters: [],
    certificates: [],
    auditLogs: [],
    notifications: [],
  };

  return {
    store,
    ids: {
      ngoId,
      otherNgoId,
      adminId,
      studentId1,
      studentId2,
      eventId,
      regId1,
      regId2,
      attId1,
      attId2,
    },
  };
}

test('Certificate model enforces required fields, indexes, revocation rules, and snapshot immutability', async () => {
  const eventId = new mongoose.Types.ObjectId();
  const studentUserId = new mongoose.Types.ObjectId();
  const ngoUserId = new mongoose.Types.ObjectId();
  const attendanceId = new mongoose.Types.ObjectId();
  const registrationId = new mongoose.Types.ObjectId();

  const validCert = new Certificate({
    certificateCode: 'VOL-CERT-2026-000001',
    eventId,
    studentUserId,
    ngoUserId,
    attendanceId,
    registrationId,
    studentPlatformId: 'VOL-STU-2026-0001',
    ngoPlatformId: 'VOL-NGO-2026-0001',
    studentName: 'Aarav Kulkarni',
    ngoName: 'Green Canopy Foundation',
    eventTitle: 'Urban Mangrove Restoration Drive',
    eventStartDate: new Date('2026-11-10T07:00:00.000Z'),
    eventEndDate: new Date('2026-11-10T13:00:00.000Z'),
    hoursServed: 5,
    creditsEarned: 25,
    issuedAt: new Date('2026-11-11T09:00:00.000Z'),
    verificationHash: 'a'.repeat(64),
    status: 'issued',
  });
  await validCert.validate();

  // Zero hoursServed / creditsEarned rejected
  const zeroHours = new Certificate({
    ...validCert.toObject(),
    _id: new mongoose.Types.ObjectId(),
    hoursServed: 0,
  });
  await assert.rejects(zeroHours.validate(), /hoursServed/i);

  const zeroCredits = new Certificate({
    ...validCert.toObject(),
    _id: new mongoose.Types.ObjectId(),
    creditsEarned: 0,
  });
  await assert.rejects(zeroCredits.validate(), /creditsEarned/i);

  // Missing attendanceId / registrationId / eventStartDate rejected
  const missingRefs = new Certificate({
    certificateCode: 'VOL-CERT-2026-000002',
    eventId,
    studentUserId,
    ngoUserId,
    studentName: 'Aarav Kulkarni',
    ngoName: 'Green Canopy Foundation',
    eventTitle: 'Urban Mangrove Restoration Drive',
    hoursServed: 4,
    creditsEarned: 20,
    verificationHash: 'b'.repeat(64),
  });
  await assert.rejects(missingRefs.validate());

  // Revoked certificate requires non-empty revocationReason
  const revokedWithoutReason = new Certificate({
    ...validCert.toObject(),
    _id: new mongoose.Types.ObjectId(),
    status: 'revoked',
    revocationReason: '   ',
  });
  await assert.rejects(revokedWithoutReason.validate(), /Revocation reason is required/i);

  const revokedWithReason = new Certificate({
    ...validCert.toObject(),
    _id: new mongoose.Types.ObjectId(),
    status: 'revoked',
    revocationReason: 'Attendance audit invalidation.',
  });
  await revokedWithReason.validate();
  assert.ok(revokedWithReason.revokedAt instanceof Date);

  // Persisted document snapshot immutability checks on save (hydrated like a DB-loaded doc)
  const persistedValid = Certificate.hydrate(validCert.toObject());
  persistedValid.hoursServed = 99;
  assert.equal(persistedValid.hoursServed, 5);
  persistedValid.markModified('hoursServed');
  await assert.rejects(persistedValid.save(), /immutable/i);

  const persistedRevoked = Certificate.hydrate(revokedWithReason.toObject());
  persistedRevoked.status = 'issued';
  await assert.rejects(
    persistedRevoked.save(),
    /Revoked certificates cannot transition back to issued/i
  );

  // Deletions, replacements, updateMany, bulkWrite, and non-revocation updates blocked
  for (const op of [
    Certificate.deleteOne({_id: validCert._id}),
    validCert.deleteOne(),
    Certificate.deleteMany({}),
    Certificate.findOneAndDelete({_id: validCert._id}),
    Certificate.replaceOne({_id: validCert._id}, {studentName: 'Tampered'}),
    Certificate.findOneAndReplace({_id: validCert._id}, {studentName: 'Tampered'}),
    Certificate.updateMany({}, {$set: {status: 'revoked', revocationReason: 'Bulk'}}),
    Certificate.bulkWrite([
      {updateOne: {filter: {_id: validCert._id}, update: {$set: {hoursServed: 99}}}},
    ]),
    Certificate.updateOne({_id: validCert._id}, {$set: {creditsEarned: 999}}),
    Certificate.findOneAndUpdate(
      {_id: validCert._id},
      {$set: {status: 'revoked', revocationReason: '   '}}
    ),
    Certificate.findOneAndUpdate(
      {_id: validCert._id},
      {$set: {status: 'revoked', revocationReason: 'Valid', studentName: 'Spoof'}}
    ),
  ]) {
    await assert.rejects(op);
  }

  // Verify schema indexes (unique eventId+studentUserId, unique certificateCode, verificationHash, status)
  const indexes = Certificate.schema.indexes();
  assert.ok(
    indexes.some(
      ([fields, opts]) =>
        fields.eventId === 1 &&
        fields.studentUserId === 1 &&
        opts.unique === true
    )
  );
  assert.ok(
    indexes.some(
      ([fields, opts]) =>
        fields.certificateCode === 1 && opts.unique === true
    )
  );
  assert.ok(indexes.some(([fields]) => fields.verificationHash === 1));
  assert.ok(indexes.some(([fields]) => fields.status === 1));
});

test('certificateService enforces eligibility criteria, sequential VOL-CERT-YYYY-NNNNNN codes, and server-authoritative snapshots', async () => {
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  process.env.CERTIFICATE_SIGNING_SECRET = 'unit-test-cert-signing-secret-123456';

  const {store, ids} = createBaselineStore();
  const restore = installCertificateStoreMocks(store);

  try {
    // 1. Eligible volunteer with approved registration issues certificate + AuditLog + Notification
    const res1 = await issueCertificate({
      eventId: ids.eventId,
      studentUserId: ids.studentId1,
      issuedByNgoId: ids.ngoId,
      ipAddress: '127.0.0.1',
      // Forged frontend fields intentionally injected at runtime must be ignored
      ...({
        studentName: 'Spoofed Name',
        hoursServed: 999,
        creditsEarned: 9999,
        certificateCode: 'VOL-CERT-1999-999999',
      } as Record<string, unknown>),
    });

    assert.equal(res1.issued, true);
    assert.equal(res1.alreadyIssued, false);
    assert.match(res1.certificate.certificateCode, /^VOL-CERT-\d{4}-000001$/);
    assert.equal(res1.certificate.studentName, 'Aarav Kulkarni');
    assert.equal(res1.certificate.studentPlatformId, 'VOL-STU-2026-0011');
    assert.equal(res1.certificate.ngoName, 'Green Canopy Foundation');
    assert.equal(res1.certificate.ngoPlatformId, 'VOL-NGO-2026-0001');
    assert.equal(String(res1.certificate.issuedByUserId), String(ids.ngoId));
    assert.equal(res1.certificate.signatoryName, 'Dr. Ananya Deshmukh');
    assert.equal(res1.certificate.signatoryDesignation, 'Managing Trustee');
    assert.equal(res1.certificate.hoursServed, 5);
    assert.equal(res1.certificate.creditsEarned, 25);
    assert.equal(res1.certificate.status, 'issued');
    assert.equal(res1.certificate.verificationHash.length, 64);
    assert.equal(verifyCertificateHashIntegrity(res1.certificate), true);

    assert.equal(store.auditLogs.length, 1);
    assert.equal(store.auditLogs[0].action, 'CERTIFICATE_ISSUED');
    assert.equal(store.notifications.length, 1);
    assert.equal(store.notifications[0].type, 'certificate');
    assert.equal(store.notifications[0].emailSent, false);

    // 2. Second eligible volunteer with legacy 'registered' status gets sequential code 000002
    const res2 = await issueCertificate({
      eventId: ids.eventId,
      studentUserId: ids.studentId2,
      issuedByNgoId: ids.ngoId,
    });
    assert.equal(res2.issued, true);
    assert.match(res2.certificate.certificateCode, /^VOL-CERT-\d{4}-000002$/);
    assert.equal(res2.certificate.hoursServed, 3.5);
    assert.equal(res2.certificate.creditsEarned, 17.5);
    assert.notEqual(res1.certificate.certificateCode, res2.certificate.certificateCode);

    // 3. Cross-NGO issuance attempt is rejected with 403
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: ids.studentId1,
        issuedByNgoId: ids.otherNgoId,
      }),
      /Forbidden/i
    );

    // 4. Ineligible event statuses rejected (draft, published, ongoing, cancelled)
    const student3 = new mongoose.Types.ObjectId();
    const reg3 = new mongoose.Types.ObjectId();
    const att3 = new mongoose.Types.ObjectId();
    store.users.push({
      _id: student3,
      email: 'student3@example.edu',
      role: 'student',
      status: 'approved',
      uniquePlatformId: 'VOL-STU-2026-0013',
      createdAt: new Date(),
    });
    store.studentProfiles.push({
      _id: new mongoose.Types.ObjectId(),
      userId: student3,
      fullName: 'Kiran Rao',
      totalCredits: 10,
      createdAt: new Date(),
    });
    store.registrations.push({
      _id: reg3,
      eventId: ids.eventId,
      studentUserId: student3,
      status: 'approved',
      createdAt: new Date(),
    });
    store.attendances.push({
      _id: att3,
      eventId: ids.eventId,
      studentUserId: student3,
      markedByNgoId: ids.ngoId,
      status: 'present',
      hoursServed: 2,
      verificationStatus: 'verified',
      createdAt: new Date(),
    });
    store.creditTransactions.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: ids.eventId,
      studentUserId: student3,
      attendanceId: att3,
      awardedByNgoId: ids.ngoId,
      credits: 10,
      type: 'earned',
      createdAt: new Date(),
    });

    for (const nonCompletedStatus of ['draft', 'published', 'ongoing', 'cancelled']) {
      store.events[0].status = nonCompletedStatus;
      await assert.rejects(
        issueCertificate({
          eventId: ids.eventId,
          studentUserId: student3,
          issuedByNgoId: ids.ngoId,
        }),
        /marked as 'completed'/i
      );
    }
    store.events[0].status = 'completed';

    // 5. Ineligible registration statuses rejected
    for (const badRegStatus of ['pending', 'rejected', 'cancelled']) {
      store.registrations[2].status = badRegStatus;
      await assert.rejects(
        issueCertificate({
          eventId: ids.eventId,
          studentUserId: student3,
          issuedByNgoId: ids.ngoId,
        }),
        /approved event registration/i
      );
    }
    store.registrations[2].status = 'approved';

    // 6. Ineligible attendance states rejected (marked unverified, absent, excused, zero hours)
    store.attendances[2].verificationStatus = 'marked';
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: student3,
        issuedByNgoId: ids.ngoId,
      }),
      /verified present attendance/i
    );
    store.attendances[2].verificationStatus = 'verified';

    store.attendances[2].status = 'absent';
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: student3,
        issuedByNgoId: ids.ngoId,
      }),
      /verified present attendance/i
    );
    store.attendances[2].status = 'present';

    store.attendances[2].hoursServed = 0;
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: student3,
        issuedByNgoId: ids.ngoId,
      }),
      /verified present attendance/i
    );
    store.attendances[2].hoursServed = 2;

    // 7. Reversed / zero net credits rejected
    const reversalTx = {
      _id: new mongoose.Types.ObjectId(),
      eventId: ids.eventId,
      studentUserId: student3,
      attendanceId: att3,
      awardedByNgoId: ids.ngoId,
      credits: -10,
      type: 'reversal',
      createdAt: new Date(),
    };
    store.creditTransactions.push(reversalTx);
    const reversedCheck = await checkCertificateEligibility({
      eventId: ids.eventId,
      studentUserId: student3,
      requestedByNgoId: ids.ngoId,
    });
    assert.equal(reversedCheck.eligible, false);
    assert.equal(reversedCheck.netCredits, 0);
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: student3,
        issuedByNgoId: ids.ngoId,
      }),
      /positive net active volunteer credits/i
    );

    // Restoring positive net credits via adjustment restores eligibility
    store.creditTransactions.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: ids.eventId,
      studentUserId: student3,
      attendanceId: att3,
      awardedByNgoId: ids.ngoId,
      credits: 12,
      type: 'adjustment',
      createdAt: new Date(),
    });
    // 8. Suspended NGO certificate issuance authorization and missing signatory are rejected
    store.ngoProfiles[0].certificateIssuanceAuthorized = false;
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: student3,
        issuedByNgoId: ids.ngoId,
      }),
      /suspended or disabled/i
    );
    store.ngoProfiles[0].certificateIssuanceAuthorized = true;

    const prevSigName = store.ngoProfiles[0].authorizedSignatoryName;
    store.ngoProfiles[0].authorizedSignatoryName = '   ';
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: student3,
        issuedByNgoId: ids.ngoId,
      }),
      /authorized signatory/i
    );
    store.ngoProfiles[0].authorizedSignatoryName = prevSigName;

    const res3 = await issueCertificate({
      eventId: ids.eventId,
      studentUserId: student3,
      issuedByNgoId: ids.ngoId,
    });
    assert.equal(res3.issued, true);
    assert.equal(res3.certificate.creditsEarned, 12);
    assert.match(res3.certificate.certificateCode, /^VOL-CERT-\d{4}-000003$/);
  } finally {
    restore();
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  }
});

test('certificateService prevents duplicate and concurrent issuance while preserving sequential counter uniqueness', async () => {
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  process.env.CERTIFICATE_SIGNING_SECRET = 'unit-test-cert-signing-secret-123456';

  const {store, ids} = createBaselineStore();
  let gateRelease!: () => void;
  let createCalls = 0;
  const gatePromise = new Promise<void>((resolve) => {
    gateRelease = resolve;
  });

  // Hold the first two concurrent create calls behind a barrier so both reach Certificate.create
  const restore = installCertificateStoreMocks(store, {
    onCertificateCreate: async () => {
      createCalls += 1;
      if (createCalls === 2) {
        gateRelease();
      }
      await gatePromise;
    },
  });

  try {
    // Concurrent issuance race for the same student & event
    const [concurrentA, concurrentB] = await Promise.all([
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: ids.studentId1,
        issuedByNgoId: ids.ngoId,
      }),
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: ids.studentId1,
        issuedByNgoId: ids.ngoId,
      }),
    ]);

    assert.equal(store.certificates.length, 1);
    assert.equal(
      [concurrentA.issued, concurrentB.issued].filter(Boolean).length,
      1
    );
    assert.equal(
      [concurrentA.alreadyIssued, concurrentB.alreadyIssued].filter(Boolean).length,
      1
    );
    assert.equal(
      concurrentA.certificate.certificateCode,
      concurrentB.certificate.certificateCode
    );
    assert.equal(store.auditLogs.length, 1);
    assert.equal(store.notifications.length, 1);

    // Repeat sequential issuance is idempotent without incrementing Counter
    const counterSeqBefore = Number(store.counters[0]?.seq || 0);
    const repeatCall = await issueCertificate({
      eventId: ids.eventId,
      studentUserId: ids.studentId1,
      issuedByNgoId: ids.ngoId,
    });
    assert.equal(repeatCall.issued, false);
    assert.equal(repeatCall.alreadyIssued, true);
    assert.equal(repeatCall.executionMode, 'idempotent_existing');
    assert.equal(Number(store.counters[0]?.seq || 0), counterSeqBefore);
    assert.equal(store.certificates.length, 1);

    // Direct sequential code generator increments cleanly
    const codeNext = await generateNextCertificateCode();
    assert.match(codeNext, /^VOL-CERT-\d{4}-000003$/);
  } finally {
    restore();
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  }
});

test('certificateService validates HMAC integrity, detects tampering, and enforces revocation and re-verification', async () => {
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  process.env.CERTIFICATE_SIGNING_SECRET = 'unit-test-cert-signing-secret-123456';

  const {store, ids} = createBaselineStore();
  const restore = installCertificateStoreMocks(store);

  try {
    const issued = await issueCertificate({
      eventId: ids.eventId,
      studentUserId: ids.studentId1,
      issuedByNgoId: ids.ngoId,
    });
    const code = issued.certificate.certificateCode;

    // 1. Public verification succeeds with normalized code and exposes no PII
    const validCheck = await verifyCertificateByCode(` ${code.toLowerCase()} `);
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.status, 'valid');
    assert.equal(validCheck.integrityVerified, true);
    assert.equal(validCheck.certificate?.certificateCode, code);
    assert.equal(validCheck.certificate?.studentName, 'Aarav Kulkarni');
    assert.equal(validCheck.certificate?.hoursServed, 5);
    assert.equal(validCheck.certificate?.creditsEarned, 25);
    assert.equal('email' in (validCheck.certificate || {}), false);
    assert.equal('phone' in (validCheck.certificate || {}), false);
    assert.equal('studentRollNumber' in (validCheck.certificate || {}), false);

    // 2. Non-existent certificate code returns not_found
    const missingCheck = await verifyCertificateByCode('VOL-CERT-2026-999999');
    assert.equal(missingCheck.valid, false);
    assert.equal(missingCheck.status, 'not_found');
    assert.equal(missingCheck.integrityVerified, false);
    assert.equal(missingCheck.certificate, null);

    // 3. Tampering with stored hoursServed / verificationHash is caught immediately
    const storedCert = store.certificates[0];
    const originalHours = storedCert.hoursServed;
    storedCert.hoursServed = 50;
    const tamperedHoursCheck = await verifyCertificateByCode(code);
    assert.equal(tamperedHoursCheck.valid, false);
    assert.equal(tamperedHoursCheck.status, 'tampered');
    assert.equal(tamperedHoursCheck.integrityVerified, false);
    assert.equal(tamperedHoursCheck.certificate, null);
    storedCert.hoursServed = originalHours;

    const originalHash = storedCert.verificationHash;
    storedCert.verificationHash = '0'.repeat(64);
    const tamperedHashCheck = await verifyCertificateByCode(code);
    assert.equal(tamperedHashCheck.valid, false);
    assert.equal(tamperedHashCheck.status, 'tampered');
    assert.equal(tamperedHashCheck.integrityVerified, false);
    storedCert.verificationHash = originalHash;

    // Tampering with signatory metadata is also caught by HMAC verification
    const originalSignatory = storedCert.signatoryName;
    storedCert.signatoryName = 'Forged Signatory';
    const tamperedSigCheck = await verifyCertificateByCode(code);
    assert.equal(tamperedSigCheck.valid, false);
    assert.equal(tamperedSigCheck.status, 'tampered');
    assert.equal(tamperedSigCheck.integrityVerified, false);
    storedCert.signatoryName = originalSignatory;

    // Confirm valid verification still works after restoring exact snapshot
    assert.equal((await verifyCertificateByCode(code)).valid, true);

    // 4. Unauthorized NGO revocation & short revocation reason rejected
    await assert.rejects(
      revokeCertificate({
        certificateId: issued.certificate._id,
        revokedByUserId: ids.otherNgoId,
        actorRole: 'ngo',
        reason: 'Attempting unauthorized revocation.',
      }),
      /Forbidden/i
    );
    await assert.rejects(
      revokeCertificate({
        certificateId: issued.certificate._id,
        revokedByUserId: ids.ngoId,
        actorRole: 'ngo',
        reason: 'bad',
      }),
      /at least 5 characters/i
    );

    // 5. Issuing NGO revokes certificate -> AuditLog + Notification + re-verification status='revoked'
    const revokeRes = await revokeCertificate({
      certificateId: issued.certificate._id,
      revokedByUserId: ids.ngoId,
      actorRole: 'ngo',
      reason: 'Attendance audit found misreported shift duration.',
      ipAddress: '127.0.0.1',
    });
    assert.equal(revokeRes.revoked, true);
    assert.equal(revokeRes.alreadyRevoked, false);
    assert.equal(revokeRes.certificate.status, 'revoked');
    assert.equal(
      revokeRes.certificate.revocationReason,
      'Attendance audit found misreported shift duration.'
    );
    assert.ok(revokeRes.certificate.revokedAt instanceof Date);

    assert.equal(store.auditLogs[store.auditLogs.length - 1].action, 'CERTIFICATE_REVOKED');
    assert.equal(store.notifications[store.notifications.length - 1].type, 'certificate');
    assert.equal(store.notifications[store.notifications.length - 1].emailSent, false);

    // 6. Repeat revocation is idempotent
    const secondRevoke = await revokeCertificate({
      certificateId: issued.certificate._id,
      revokedByUserId: ids.adminId,
      actorRole: 'admin',
      reason: 'Duplicate admin revocation check.',
    });
    assert.equal(secondRevoke.revoked, false);
    assert.equal(secondRevoke.alreadyRevoked, true);

    // 7. Revoked certificate cannot be re-issued
    await assert.rejects(
      issueCertificate({
        eventId: ids.eventId,
        studentUserId: ids.studentId1,
        issuedByNgoId: ids.ngoId,
      }),
      /has been revoked and cannot be re-issued/i
    );

    // 8. Re-verification reflects revocation while keeping HMAC integrity intact
    const revokedVerify = await verifyCertificateByCode(code);
    assert.equal(revokedVerify.valid, false);
    assert.equal(revokedVerify.status, 'revoked');
    assert.equal(revokedVerify.integrityVerified, true);
    assert.equal(revokedVerify.certificate?.status, 'revoked');
    assert.equal(
      revokedVerify.certificate?.revocationReason,
      'Attendance audit found misreported shift duration.'
    );

    // 9. Missing / weak signing secret fails safely with 503 rather than fallback secret
    process.env.CERTIFICATE_SIGNING_SECRET = 'short';
    assert.throws(
      () =>
        computeCertificateVerificationHash({
          certificateCode: code,
          eventId: ids.eventId,
          studentUserId: ids.studentId1,
          ngoUserId: ids.ngoId,
          attendanceId: ids.attId1,
          registrationId: ids.regId1,
          hoursServed: 5,
          creditsEarned: 25,
          issuedAt: new Date(),
        }),
      /at least 16 characters/i
    );

    if (!env.jwtSecret || env.jwtSecret.length < 16) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
      await assert.rejects(verifyCertificateByCode(code), /JWT_SECRET/i);
    }
  } finally {
    restore();
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  }
});
