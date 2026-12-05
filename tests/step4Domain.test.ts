import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {Notification} from '../backend/models/Notification.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {Task} from '../backend/models/Task.ts';
import {
  issueCreditsForVerifiedAttendance,
  reverseCreditsForAttendance,
} from '../backend/services/creditService.ts';
import {
  calculateVolunteerCredits,
  roundCredits,
} from '../backend/utils/creditCalculator.ts';
import {
  assertValidEventTransition,
  canTransitionEventStatus,
  validateEventCoreRules,
  validateEventTransition,
  validateRegistrationTransition,
} from '../backend/utils/eventLifecycle.ts';

interface MemDoc extends Record<string, unknown> {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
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

test('Event, Registration, Task, Attendance, and CreditTransaction schemas enforce Step 4 invariants and indexes', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const start = new Date('2026-12-10T09:00:00Z');
  const end = new Date('2026-12-10T15:00:00Z');
  const deadline = new Date('2026-12-09T23:59:00Z');

  const validEvent = new Event({
    ngoUserId: ngoId,
    title: 'Community Tree Plantation Drive',
    description: 'Planting native saplings across municipal green zones.',
    category: 'Environment',
    location: 'Vijayawada Central Park',
    startDate: start,
    endDate: end,
    registrationDeadline: deadline,
    maxVolunteers: 20,
    registeredCount: 5,
    creditAwardMode: 'per_hour',
    creditsOffered: 5,
    maxCreditsPerEvent: 30,
  });
  await validEvent.validate();

  const badDatesEvent = new Event({
    ngoUserId: ngoId,
    title: 'Invalid Date Event',
    description: 'End date is earlier than start date.',
    category: 'Education',
    location: 'Delhi',
    startDate: end,
    endDate: start,
    registrationDeadline: deadline,
    maxVolunteers: 10,
    creditAwardMode: 'per_event',
    creditsOffered: 10,
    maxCreditsPerEvent: 10,
  });
  await assert.rejects(badDatesEvent.validate(), /end date must be after/i);

  const overCapacityEvent = new Event({
    ngoUserId: ngoId,
    title: 'Over Capacity Event',
    description: 'Approved registeredCount exceeds maxVolunteers.',
    category: 'Health',
    location: 'Pune',
    startDate: start,
    endDate: end,
    registrationDeadline: deadline,
    maxVolunteers: 5,
    registeredCount: 6,
    creditAwardMode: 'per_event',
    creditsOffered: 10,
    maxCreditsPerEvent: 10,
  });
  await assert.rejects(overCapacityEvent.validate(), /cannot exceed maxVolunteers/i);

  const badCapEvent = new Event({
    ngoUserId: ngoId,
    title: 'Cap Too Low Event',
    description: 'maxCreditsPerEvent cannot be lower than creditsOffered.',
    category: 'Health',
    location: 'Pune',
    startDate: start,
    endDate: end,
    registrationDeadline: deadline,
    maxVolunteers: 10,
    creditAwardMode: 'per_event',
    creditsOffered: 15,
    maxCreditsPerEvent: 10,
  });
  await assert.rejects(badCapEvent.validate(), /cannot be less than creditsOffered/i);

  // Registration statuses
  for (const status of ['pending', 'approved', 'rejected', 'cancelled'] as const) {
    const reg = new Registration({
      eventId: validEvent._id,
      studentUserId: studentId,
      status,
    });
    await reg.validate();
  }
  const defaultReg = new Registration({
    eventId: validEvent._id,
    studentUserId: studentId,
  });
  assert.equal(defaultReg.status, 'pending');
  const legacyReg = new Registration({
    eventId: validEvent._id,
    studentUserId: studentId,
    status: 'registered',
  });
  await assert.rejects(legacyReg.validate());

  // Task completion auto-timestamp & title check
  const completedTask = new Task({
    eventId: validEvent._id,
    ngoUserId: ngoId,
    assignedToStudentId: studentId,
    title: 'Setup registration desk',
    status: 'completed',
  });
  await completedTask.validate();
  assert.ok(completedTask.completedAt instanceof Date);

  // Attendance verification fields & hours validation
  const verifiedAttendance = new Attendance({
    eventId: validEvent._id,
    studentUserId: studentId,
    markedByNgoId: ngoId,
    status: 'present',
    hoursServed: 4,
    verificationStatus: 'verified',
    verifiedByNgoId: ngoId,
  });
  await verifiedAttendance.validate();
  assert.ok(verifiedAttendance.verifiedAt instanceof Date);

  const zeroHourPresent = new Attendance({
    eventId: validEvent._id,
    studentUserId: studentId,
    markedByNgoId: ngoId,
    status: 'present',
    hoursServed: 0,
  });
  await assert.rejects(zeroHourPresent.validate(), /hoursServed greater than 0/i);

  const absentWithHours = new Attendance({
    eventId: validEvent._id,
    studentUserId: studentId,
    markedByNgoId: ngoId,
    status: 'absent',
    hoursServed: 2,
  });
  await assert.rejects(absentWithHours.validate(), /must be 0/i);

  // CreditTransaction validation, reversal linkage & immutability
  const earnedTx = new CreditTransaction({
    studentUserId: studentId,
    eventId: validEvent._id,
    attendanceId: verifiedAttendance._id,
    awardedByNgoId: ngoId,
    credits: 20,
    type: 'earned',
    ruleApplied: 'per_hour: min(4h * 5/hr=20, cap=30)',
    reason: 'Verified participation',
  });
  await earnedTx.validate();

  const missingReversalLink = new CreditTransaction({
    studentUserId: studentId,
    eventId: validEvent._id,
    attendanceId: verifiedAttendance._id,
    awardedByNgoId: ngoId,
    credits: -20,
    type: 'reversal',
    ruleApplied: 'reversal',
    reason: 'Corrected attendance',
  });
  await assert.rejects(
    missingReversalLink.validate(),
    /must reference the original transaction/i
  );

  const positiveReversal = new CreditTransaction({
    studentUserId: studentId,
    eventId: validEvent._id,
    attendanceId: verifiedAttendance._id,
    awardedByNgoId: ngoId,
    credits: 20,
    type: 'reversal',
    reversedTransactionId: earnedTx._id,
    ruleApplied: 'reversal',
    reason: 'Invalid sign',
  });
  await assert.rejects(positiveReversal.validate(), /negative credits/i);

  const validReversal = new CreditTransaction({
    studentUserId: studentId,
    eventId: validEvent._id,
    attendanceId: verifiedAttendance._id,
    awardedByNgoId: ngoId,
    credits: -20,
    type: 'reversal',
    reversedTransactionId: earnedTx._id,
    ruleApplied: `reversal_of_earned_tx:${String(earnedTx._id)}`,
    reason: 'Attendance status corrected to absent',
  });
  await validReversal.validate();

  // Immutability check on CreditTransaction updates, replacements, deletions, and bulkWrite
  for (const op of [
    CreditTransaction.updateOne({_id: earnedTx._id}, {$set: {credits: 999}}),
    CreditTransaction.updateMany({}, {$set: {credits: 999}}),
    CreditTransaction.findOneAndUpdate({_id: earnedTx._id}, {$set: {credits: 999}}),
    CreditTransaction.replaceOne({_id: earnedTx._id}, {credits: 999}),
    CreditTransaction.findOneAndReplace({_id: earnedTx._id}, {credits: 999}),
    CreditTransaction.deleteOne({_id: earnedTx._id}),
    earnedTx.deleteOne(),
    CreditTransaction.deleteMany({}),
    CreditTransaction.findOneAndDelete({_id: earnedTx._id}),
    CreditTransaction.bulkWrite([
      {updateOne: {filter: {_id: earnedTx._id}, update: {$set: {credits: 999}}}},
    ]),
  ]) {
    await assert.rejects(op, /immutable/i);
  }

  const creditIndexes = CreditTransaction.schema.indexes();
  assert.ok(
    creditIndexes.some(
      ([fields, opts]) =>
        fields.eventId === 1 &&
        fields.studentUserId === 1 &&
        fields.type === 1 &&
        opts.unique === true
    )
  );
  assert.ok(
    creditIndexes.some(
      ([fields, opts]) =>
        fields.reversedTransactionId === 1 && opts.unique === true
    )
  );
});

test('eventLifecycle enforces valid state transitions, cancellation reason, and registration transitions', () => {
  assert.equal(canTransitionEventStatus('draft', 'published'), true);
  assert.equal(canTransitionEventStatus('draft', 'cancelled'), true);
  assert.equal(canTransitionEventStatus('draft', 'completed'), false);
  assert.equal(canTransitionEventStatus('published', 'ongoing'), true);
  assert.equal(canTransitionEventStatus('published', 'completed'), true);
  assert.equal(canTransitionEventStatus('completed', 'cancelled'), false);
  assert.equal(canTransitionEventStatus('cancelled', 'published'), false);

  const cancelNoReason = validateEventTransition({
    currentStatus: 'published',
    nextStatus: 'cancelled',
    cancellationReason: '  ',
  });
  assert.equal(cancelNoReason.valid, false);

  assert.throws(() =>
    assertValidEventTransition({
      currentStatus: 'completed',
      nextStatus: 'published',
    })
  );

  const pastEndPublish = validateEventTransition({
    currentStatus: 'draft',
    nextStatus: 'published',
    startDate: new Date('2026-11-01T09:00:00Z'),
    endDate: new Date('2026-11-01T17:00:00Z'),
    now: new Date('2026-12-01T00:00:00Z'),
  });
  assert.equal(pastEndPublish.valid, false);

  const coreOk = validateEventCoreRules({
    startDate: new Date('2026-12-10T09:00:00Z'),
    endDate: new Date('2026-12-10T17:00:00Z'),
    registrationDeadline: new Date('2026-12-09T23:59:00Z'),
    maxVolunteers: 25,
    registeredCount: 10,
    creditAwardMode: 'per_hour',
    creditsOffered: 5,
    maxCreditsPerEvent: 40,
  });
  assert.equal(coreOk.valid, true);

  const regRejectNoReason = validateRegistrationTransition({
    currentStatus: 'pending',
    nextStatus: 'rejected',
    rejectionReason: '',
  });
  assert.equal(regRejectNoReason.valid, false);

  const regApproveOk = validateRegistrationTransition({
    currentStatus: 'pending',
    nextStatus: 'approved',
  });
  assert.equal(regApproveOk.valid, true);
});

test('creditCalculator handles per_event, per_hour, rounding, caps, and ineligible statuses cleanly', () => {
  assert.equal(roundCredits(1.005), 1.01);
  assert.equal(roundCredits(2.344), 2.34);

  const perEvent = calculateVolunteerCredits({
    creditAwardMode: 'per_event',
    creditsOffered: 25,
    maxCreditsPerEvent: 50,
    attendanceStatus: 'present',
    hoursServed: 4,
    verificationStatus: 'verified',
  });
  assert.equal(perEvent.eligible, true);
  assert.equal(perEvent.credits, 25);
  assert.equal(perEvent.capped, false);

  const perHourRounding = calculateVolunteerCredits({
    creditAwardMode: 'per_hour',
    creditsOffered: 2.5,
    maxCreditsPerEvent: 50,
    attendanceStatus: 'present',
    hoursServed: 1.25,
    verificationStatus: 'verified',
  });
  assert.equal(perHourRounding.eligible, true);
  assert.equal(perHourRounding.credits, 3.13);
  assert.equal(perHourRounding.capped, false);

  const perHourCapped = calculateVolunteerCredits({
    creditAwardMode: 'per_hour',
    creditsOffered: 10,
    maxCreditsPerEvent: 30,
    attendanceStatus: 'present',
    hoursServed: 6,
    verificationStatus: 'verified',
  });
  assert.equal(perHourCapped.eligible, true);
  assert.equal(perHourCapped.uncappedCredits, 60);
  assert.equal(perHourCapped.credits, 30);
  assert.equal(perHourCapped.capped, true);

  const unverified = calculateVolunteerCredits({
    creditAwardMode: 'per_event',
    creditsOffered: 20,
    maxCreditsPerEvent: 20,
    attendanceStatus: 'present',
    hoursServed: 3,
    verificationStatus: 'marked',
  });
  assert.equal(unverified.eligible, false);
  assert.equal(unverified.credits, 0);

  const absent = calculateVolunteerCredits({
    creditAwardMode: 'per_hour',
    creditsOffered: 10,
    maxCreditsPerEvent: 30,
    attendanceStatus: 'absent',
    hoursServed: 0,
    verificationStatus: 'verified',
  });
  assert.equal(absent.eligible, false);
  assert.equal(absent.credits, 0);
});

test('creditService issues idempotent earned credits, prevents duplicates, reconciles StudentProfile.totalCredits, and executes safe linked reversals', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const otherNgoId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const attendanceId = new mongoose.Types.ObjectId();
  const regId = new mongoose.Types.ObjectId();
  const profileId = new mongoose.Types.ObjectId();

  const store = {
    events: [
      {
        _id: eventId,
        ngoUserId: ngoId,
        title: 'Literacy Mentoring Camp',
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 20,
        status: 'completed',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as MemDoc,
    ],
    registrations: [
      {
        _id: regId,
        eventId,
        studentUserId: studentId,
        status: 'approved',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as MemDoc,
    ],
    attendances: [
      {
        _id: attendanceId,
        eventId,
        studentUserId: studentId,
        markedByNgoId: ngoId,
        status: 'present',
        hoursServed: 6, // 6 * 5 = 30 -> capped at 20
        verificationStatus: 'verified',
        verifiedByNgoId: ngoId,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as MemDoc,
    ],
    studentProfiles: [
      {
        _id: profileId,
        userId: studentId,
        fullName: 'Riya Sharma',
        totalCredits: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as MemDoc,
    ],
    creditTransactions: [] as MemDoc[],
    auditLogs: [] as MemDoc[],
    notifications: [] as MemDoc[],
  };

  let failProfileUpdateOnce = false;
  let forceDuplicateCreateOnce = false;

  const orig = {
    attFindById: Attendance.findById,
    eventFindById: Event.findById,
    regFindOne: Registration.findOne,
    profileFindOne: StudentProfile.findOne,
    profileFindOneAndUpdate: StudentProfile.findOneAndUpdate,
    txFind: CreditTransaction.find,
    txFindOne: CreditTransaction.findOne,
    txCreate: CreditTransaction.create,
    auditCreate: AuditLog.create,
    notifCreate: Notification.create,
    certFindOne: Certificate.findOne,
  };

  (Certificate as unknown as Record<string, unknown>).findOne = () => {
    const single = {
      session(_s: unknown) {
        return single;
      },
      lean() {
        return Promise.resolve(null);
      },
      then<TResult1 = null, TResult2 = never>(
        onfulfilled?: ((value: null) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
      ) {
        return Promise.resolve(null).then(onfulfilled, onrejected);
      },
    };
    return single;
  };

  (Attendance as unknown as Record<string, unknown>).findById = async (id: unknown) =>
    store.attendances.find((a) => String(a._id) === String(id)) || null;
  (Event as unknown as Record<string, unknown>).findById = async (id: unknown) =>
    store.events.find((e) => String(e._id) === String(id)) || null;
  (Registration as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.registrations.find((r) => matchesFilter(r, filter)) || null;
  (StudentProfile as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.studentProfiles.find((p) => matchesFilter(p, filter)) || null;
  (StudentProfile as unknown as Record<string, unknown>).findOneAndUpdate = async (
    filter: Record<string, unknown>,
    update: {$set?: Record<string, unknown>}
  ) => {
    if (failProfileUpdateOnce) {
      failProfileUpdateOnce = false;
      throw new Error('Simulated StudentProfile sync outage');
    }
    const profile = store.studentProfiles.find((p) => matchesFilter(p, filter));
    if (!profile) return null;
    if (update.$set) {
      Object.assign(profile, update.$set, {updatedAt: new Date()});
    }
    return profile;
  };
  (CreditTransaction as unknown as Record<string, unknown>).find = (
    filter: Record<string, unknown>
  ) => makeChain(store.creditTransactions.filter((t) => matchesFilter(t, filter)));
  (CreditTransaction as unknown as Record<string, unknown>).findOne = async (
    filter: Record<string, unknown>
  ) => store.creditTransactions.find((t) => matchesFilter(t, filter)) || null;
  (CreditTransaction as unknown as Record<string, unknown>).create = async (
    payloadOrArr: Record<string, unknown> | Array<Record<string, unknown>>
  ) => {
    const items = Array.isArray(payloadOrArr) ? payloadOrArr : [payloadOrArr];
    const created: MemDoc[] = [];
    for (const item of items) {
      if (forceDuplicateCreateOnce) {
        forceDuplicateCreateOnce = false;
        const dupErr = new Error('E11000 duplicate key error') as Error & {code: number};
        dupErr.code = 11000;
        throw dupErr;
      }
      if (
        item.type === 'earned' &&
        store.creditTransactions.some(
          (t) =>
            String(t.eventId) === String(item.eventId) &&
            String(t.studentUserId) === String(item.studentUserId) &&
            t.type === 'earned'
        )
      ) {
        const dupErr = new Error('E11000 duplicate earned credit') as Error & {code: number};
        dupErr.code = 11000;
        throw dupErr;
      }
      if (
        item.type === 'reversal' &&
        store.creditTransactions.some(
          (t) =>
            t.type === 'reversal' &&
            String(t.reversedTransactionId) === String(item.reversedTransactionId)
        )
      ) {
        const dupErr = new Error('E11000 duplicate reversal') as Error & {code: number};
        dupErr.code = 11000;
        throw dupErr;
      }
      const doc: MemDoc = {
        _id: new mongoose.Types.ObjectId(),
        ...item,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      store.creditTransactions.push(doc);
      created.push(doc);
    }
    return Array.isArray(payloadOrArr) ? created : created[0];
  };
  (AuditLog as unknown as Record<string, unknown>).create = async (
    payload: Record<string, unknown>
  ) => {
    const doc = {_id: new mongoose.Types.ObjectId(), ...payload, createdAt: new Date(), updatedAt: new Date()};
    store.auditLogs.push(doc);
    return doc;
  };
  (Notification as unknown as Record<string, unknown>).create = async (
    payload: Record<string, unknown>
  ) => {
    const doc = {_id: new mongoose.Types.ObjectId(), ...payload, createdAt: new Date(), updatedAt: new Date()};
    store.notifications.push(doc);
    return doc;
  };

  try {
    // 1. Cross-NGO denial
    await assert.rejects(
      issueCreditsForVerifiedAttendance({
        attendanceId,
        awardedByNgoId: otherNgoId,
      }),
      /Forbidden/i
    );

    // 2. Append-only compensating reversal if StudentProfile sync fails mid-flight (zero deletions)
    failProfileUpdateOnce = true;
    await assert.rejects(
      issueCreditsForVerifiedAttendance({
        attendanceId,
        awardedByNgoId: ngoId,
      }),
      /Simulated StudentProfile sync outage/
    );
    assert.equal(store.creditTransactions.length, 2);
    assert.equal(store.creditTransactions[0].type, 'earned');
    assert.equal(store.creditTransactions[0].credits, 20);
    assert.equal(store.creditTransactions[1].type, 'reversal');
    assert.equal(store.creditTransactions[1].credits, -20);
    assert.equal(
      String(store.creditTransactions[1].reversedTransactionId),
      String(store.creditTransactions[0]._id)
    );
    assert.equal(store.studentProfiles[0].totalCredits, 0);

    // 3. Retry after compensated failure issues a positive 'adjustment' & reconciles StudentProfile.totalCredits to 20
    const firstIssue = await issueCreditsForVerifiedAttendance({
      attendanceId,
      awardedByNgoId: ngoId,
    });
    assert.equal(firstIssue.issued, true);
    assert.equal(firstIssue.alreadyIssued, false);
    assert.equal(firstIssue.transaction?.type, 'adjustment');
    assert.equal(firstIssue.transaction?.credits, 20);
    assert.equal(firstIssue.totalCredits, 20);
    assert.equal(store.studentProfiles[0].totalCredits, 20);
    assert.equal(store.creditTransactions.length, 3);
    assert.equal(store.auditLogs[0].action, 'CREDITS_AWARDED');
    assert.equal(store.notifications[0].type, 'credit');

    // 4. Duplicate call is idempotent (no additional transaction, balance unchanged)
    const secondIssue = await issueCreditsForVerifiedAttendance({
      attendanceId,
      awardedByNgoId: ngoId,
    });
    assert.equal(secondIssue.issued, false);
    assert.equal(secondIssue.alreadyIssued, true);
    assert.equal(secondIssue.totalCredits, 20);
    assert.equal(store.creditTransactions.length, 3);

    // 5. Concurrent duplicate key E11000 path stays idempotent
    let hideOnce = true;
    (CreditTransaction as unknown as Record<string, unknown>).findOne = async (
      filter: Record<string, unknown>
    ) => {
      if (hideOnce && filter.type === 'earned') {
        hideOnce = false;
        return null;
      }
      return store.creditTransactions.find((t) => matchesFilter(t, filter)) || null;
    };
    forceDuplicateCreateOnce = true;
    const concurrentIssue = await issueCreditsForVerifiedAttendance({
      attendanceId,
      awardedByNgoId: ngoId,
    });
    (CreditTransaction as unknown as Record<string, unknown>).findOne = async (
      filter: Record<string, unknown>
    ) => store.creditTransactions.find((t) => matchesFilter(t, filter)) || null;
    assert.equal(concurrentIssue.issued, false);
    assert.equal(concurrentIssue.alreadyIssued, true);
    assert.equal(store.creditTransactions.length, 3);

    // 6. Safe reversal reverses the latest unreversed positive transaction and reconciles StudentProfile.totalCredits to 0
    const reversalRes = await reverseCreditsForAttendance({
      attendanceId,
      reversedByNgoId: ngoId,
      reason: 'Volunteer left early before verification audit.',
    });
    assert.equal(reversalRes.reversed, true);
    assert.equal(reversalRes.alreadyReversed, false);
    assert.equal(reversalRes.reversalTransaction?.credits, -20);
    assert.equal(
      String(reversalRes.reversalTransaction?.reversedTransactionId),
      String(firstIssue.transaction?._id)
    );
    assert.equal(reversalRes.totalCredits, 0);
    assert.equal(store.studentProfiles[0].totalCredits, 0);
    assert.equal(store.creditTransactions.length, 4);
    assert.equal(store.auditLogs[store.auditLogs.length - 1].action, 'CREDITS_REVERSED');

    // 7. Reversing a second time is idempotent
    const secondReversal = await reverseCreditsForAttendance({
      attendanceId,
      reversedByNgoId: ngoId,
      reason: 'Duplicate click guard',
    });
    assert.equal(secondReversal.reversed, false);
    assert.equal(secondReversal.alreadyReversed, true);
    assert.equal(store.creditTransactions.length, 4);
    assert.equal(store.studentProfiles[0].totalCredits, 0);
  } finally {
    (Attendance as unknown as Record<string, unknown>).findById = orig.attFindById;
    (Event as unknown as Record<string, unknown>).findById = orig.eventFindById;
    (Registration as unknown as Record<string, unknown>).findOne = orig.regFindOne;
    (StudentProfile as unknown as Record<string, unknown>).findOne = orig.profileFindOne;
    (StudentProfile as unknown as Record<string, unknown>).findOneAndUpdate =
      orig.profileFindOneAndUpdate;
    (CreditTransaction as unknown as Record<string, unknown>).find = orig.txFind;
    (CreditTransaction as unknown as Record<string, unknown>).findOne = orig.txFindOne;
    (CreditTransaction as unknown as Record<string, unknown>).create = orig.txCreate;
    (AuditLog as unknown as Record<string, unknown>).create = orig.auditCreate;
    (Notification as unknown as Record<string, unknown>).create = orig.notifCreate;
    (Certificate as unknown as Record<string, unknown>).findOne = orig.certFindOne;
  }
});
