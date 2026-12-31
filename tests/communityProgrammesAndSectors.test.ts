import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import {
  STUDENT_SECTOR_MAX,
  STUDENT_SECTOR_MIN,
  validateMandatoryStudentSectorsInput,
  validateTeachingPreferencesInput,
} from '../backend/utils/volunteeringSectors.ts';
import {
  areAllSafeguardingDeclarationsAccepted,
  requiresChildSafeguardingDeclaration,
} from '../backend/utils/programmeConstants.ts';
import {generateRecurringSessionSlots} from '../backend/utils/programmeRecurrence.ts';
import {
  computeProgrammeMatchScore,
  serializeProgrammeForClient,
  notifyStudentsMatchingProgramme,
} from '../backend/services/programmeService.ts';
import {
  confirmProgrammeQrCheckIn,
  generateProgrammeSessionQr,
  scanProgrammeSessionQr,
} from '../backend/services/programmeQrService.ts';
import {CommunityProgramme} from '../backend/models/CommunityProgramme.ts';
import {ProgrammeSession} from '../backend/models/ProgrammeSession.ts';
import {ProgrammeApplication} from '../backend/models/ProgrammeApplication.ts';
import {ProgrammeQrCheckIn, ProgrammeQrSession} from '../backend/models/ProgrammeQr.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {User} from '../backend/models/User.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';

function oid() {
  return new mongoose.Types.ObjectId();
}

function makeQuery<T>(value: T) {
  return {
    lean: async () => value,
    select: function () {
      return this;
    },
    sort: function () {
      return this;
    },
    limit: function () {
      return this;
    },
  };
}

// ============================================================================
// PART A — MANDATORY STUDENT SECTOR SELECTION & TEACHING PREFERENCES
// ============================================================================

test('Mandatory student sectors enforce 1–4 canonical selections and reject invalid/empty/over-max', () => {
  assert.equal(STUDENT_SECTOR_MIN, 1);
  assert.equal(STUDENT_SECTOR_MAX, 4);

  const empty = validateMandatoryStudentSectorsInput([], null);
  assert.equal(empty.ok, false);

  const invalid = validateMandatoryStudentSectorsInput(['Crypto Charity'], null);
  assert.equal(invalid.ok, false);

  const tooMany = validateMandatoryStudentSectorsInput(
    ['Healthcare', 'Education', 'Environment', 'Animal Welfare', 'Technology'],
    null
  );
  assert.equal(tooMany.ok, false);

  const otherMissingDesc = validateMandatoryStudentSectorsInput(['Other'], '');
  assert.equal(otherMissingDesc.ok, false);

  const validOther = validateMandatoryStudentSectorsInput(
    ['Education', 'Other'],
    'Elder literacy drives'
  );
  assert.equal(validOther.ok, true);
  assert.deepEqual(validOther.interests, ['Education', 'Other']);
  assert.equal(validOther.sectorOtherDescription, 'Elder literacy drives');
});

test('Education teaching preferences are mandatory when Education selected and welcome beginners', () => {
  const missing = validateTeachingPreferencesInput(null, {required: true});
  assert.equal(missing.ok, false);

  const incomplete = validateTeachingPreferencesInput(
    {
      subjects: ['English'],
      classGroups: [],
      experienceLevel: 'beginner',
      preferredLanguages: ['English'],
    },
    {required: true}
  );
  assert.equal(incomplete.ok, false);

  const otherSubjNoDesc = validateTeachingPreferencesInput(
    {
      subjects: ['Other'],
      classGroups: ['Primary classes (1–5)'],
      experienceLevel: 'beginner',
      preferredLanguages: ['Telugu'],
    },
    {required: true}
  );
  assert.equal(otherSubjNoDesc.ok, false);

  const validBeginner = validateTeachingPreferencesInput(
    {
      subjects: ['English', 'Mathematics'],
      classGroups: ['Primary classes (1–5)'],
      experienceLevel: 'beginner',
      preferredLanguages: ['English', 'Telugu'],
      additionalDetails: 'Happy to assist with weekend reading clubs',
    },
    {required: true}
  );
  assert.equal(validBeginner.ok, true);
  if (validBeginner.ok) {
    assert.equal(validBeginner.value.experienceLevel, 'beginner');
    assert.equal(validBeginner.value.selfDeclared, true);
  }

  // When Education is NOT selected, teaching preferences are optional
  const optional = validateTeachingPreferencesInput(undefined, {required: false});
  assert.equal(optional.ok, true);
});

// ============================================================================
// PART B — SAFEGUARDING DECLARATION & PRIVATE DOCUMENT STRIPPING
// ============================================================================

test('Child safeguarding 6-point declaration gate blocks incomplete declarations and strips private publicId', () => {
  assert.equal(
    requiresChildSafeguardingDeclaration({
      sector: 'Education',
      institutionType: 'government_school',
      involvesChildren: false,
    }),
    true
  );

  assert.equal(
    areAllSafeguardingDeclarationsAccepted({
      permissionObtained: true,
      supervisionArranged: true,
      childProtectionFollowed: true,
      noUnauthorisedContact: true,
      noUnnecessaryChildData: true,
      mediaConsentFollowed: false,
    }),
    false
  );

  assert.equal(
    areAllSafeguardingDeclarationsAccepted({
      permissionObtained: true,
      supervisionArranged: true,
      childProtectionFollowed: true,
      noUnauthorisedContact: true,
      noUnnecessaryChildData: true,
      mediaConsentFollowed: true,
    }),
    true
  );

  const serialized = serializeProgrammeForClient(
    {
      _id: oid(),
      programmeCode: 'VOL-PRG-2026-0001',
      ngoUserId: oid(),
      name: 'ZPHS Literacy Support',
      description: 'Ongoing reading club',
      sector: 'Education',
      institutionType: 'government_school',
      location: {district: 'Hyderabad', state: 'Telangana'},
      coordinatorName: 'Ananya',
      involvesChildren: true,
      requirements: {volunteersRequired: 5, skillsRequired: ['Teaching']},
      safeguarding: {
        declarationAccepted: true,
        permissionDocuments: [
          {
            _id: oid(),
            originalName: 'principal-permission.pdf',
            mimeType: 'application/pdf',
            bytes: 12000,
            publicId: 'volunteerly/private/secret-public-id-123',
            verificationStatus: 'pending',
            uploadedAt: new Date(),
          },
        ],
      },
      status: 'pending_admin_review',
    } as any,
    {includePrivateDocMeta: true}
  );

  assert.equal(serialized.safeguarding.permissionDocuments.length, 1);
  assert.equal('publicId' in (serialized.safeguarding.permissionDocuments[0] as any), false);
});

// ============================================================================
// PART C — ADVISORY MATCHING & OPT-OUT RESPECT
// ============================================================================

test('Advisory programme matching scores Education beginners positively and never auto-rejects', () => {
  const programme = {
    sector: 'Education',
    location: {district: 'Hyderabad', state: 'Telangana', village: 'Gachibowli'},
    educationDetails: {
      subjects: ['English', 'Mathematics'],
      classGroups: ['Primary classes (1–5)'],
      languagesRequired: ['English', 'Telugu'],
      preferredExperienceLevel: 'beginner',
    },
    requirements: {
      volunteersRequired: 6,
      skillsRequired: ['Communication', 'Teaching'],
      preferredVolunteerSectors: ['Education'],
    },
    schedule: {
      startDate: new Date('2027-01-01'),
      endDate: new Date('2027-06-30'),
      recurringDays: ['saturday', 'sunday'],
      startTime: '09:30',
      endTime: '12:30',
      sessionDurationMinutes: 180,
      timezone: 'Asia/Kolkata',
    },
  } as any;

  const pref = {
    interestedSectors: ['Education'],
    homeCity: 'Hyderabad',
    preferredLocations: ['Gachibowli'],
    preferredDays: ['Saturday'],
    weeklyAvailability: {
      configured: true,
      days: [
        {dayOfWeek: 'saturday', morning: true, afternoon: true, evening: false},
        {dayOfWeek: 'sunday', morning: true, afternoon: true, evening: false},
      ],
      preferredFrequency: 'twice_a_week',
      preferredCommitment: 'ongoing_weekly',
      validityType: 'current',
    },
    teachingPreferences: {
      subjects: ['English'],
      classGroups: ['Primary classes (1–5)'],
      experienceLevel: 'beginner',
      preferredLanguages: ['English', 'Telugu'],
      selfDeclared: true,
    },
  } as any;

  const result = computeProgrammeMatchScore(programme, pref, ['Communication']);
  assert.ok(result.score >= 70, `Expected high advisory match score, got ${result.score}`);
  assert.ok(result.breakdown.reasons.length >= 2);
});

test('Programme opportunity notifications respect promotional opt-out preferences', async () => {
  const optedOutUserId = oid();
  const optedInUserId = oid();
  const progId = oid();

  const origPrefFind = StudentPreference.find;
  const origUserFind = User.find;
  const origUserFindById = User.findById;
  const origProgUpdateOne = CommunityProgramme.updateOne;
  const origNotifFindOne = Notification.findOne;
  const origNotifCreate = Notification.create;
  const origLogCreate = NotificationLog.create;

  const createdNotifications: any[] = [];
  try {
    (StudentPreference as any).find = () =>
      makeQuery([
        {
          studentUserId: optedOutUserId,
          interestedSectors: ['Education'],
          notificationPreferences: {pausePromotional: true, opportunityNotificationsEnabled: false},
        },
        {
          studentUserId: optedInUserId,
          interestedSectors: ['Education'],
          notificationPreferences: {pausePromotional: false, opportunityNotificationsEnabled: true},
        },
      ]);
    (User as any).find = () =>
      makeQuery([
        {_id: optedInUserId, email: 'student@example.com', role: 'student', status: 'approved'},
        {_id: optedOutUserId, email: 'optout@example.com', role: 'student', status: 'approved'},
      ]);
    (User as any).findById = (id: any) =>
      makeQuery({
        _id: id,
        email: String(id) === String(optedInUserId) ? 'student@example.com' : 'optout@example.com',
        role: 'student',
        status: 'approved',
      });
    (CommunityProgramme as any).updateOne = async () => ({modifiedCount: 1});
    (Notification as any).findOne = () => makeQuery(null);
    (Notification as any).create = async (doc: any) => {
      createdNotifications.push(doc);
      return {...doc, _id: oid(), save: async function () { return this; }};
    };
    (NotificationLog as any).create = async (doc: any) => ({...doc, _id: oid()});

    const summary = await notifyStudentsMatchingProgramme(
      {
        _id: progId,
        programmeCode: 'VOL-PRG-2027-0010',
        name: 'Weekend Science Club',
        status: 'active',
        sector: 'Education',
        location: {district: 'Hyderabad', state: 'Telangana'},
        requirements: {volunteersRequired: 4, skillsRequired: ['Teaching']},
        schedule: {
          startDate: new Date('2027-01-01'),
          endDate: new Date('2027-03-31'),
          recurringDays: ['saturday'],
          startTime: '09:00',
          endTime: '11:00',
          sessionDurationMinutes: 120,
          timezone: 'Asia/Kolkata',
        },
      } as any,
      'Helping Hands NGO'
    );

    assert.equal(summary.skippedOptOut, 1);
    assert.equal(createdNotifications.length, 1);
    assert.equal(String(createdNotifications[0]?.recipientUserId), String(optedInUserId));
  } finally {
    (StudentPreference as any).find = origPrefFind;
    (User as any).find = origUserFind;
    (User as any).findById = origUserFindById;
    (CommunityProgramme as any).updateOne = origProgUpdateOne;
    (Notification as any).findOne = origNotifFindOne;
    (Notification as any).create = origNotifCreate;
    (NotificationLog as any).create = origLogCreate;
  }
});

// ============================================================================
// PART D — RECURRING SESSION GENERATION (BOUNDED WINDOW, TIMEZONE & DUPLICATES)
// ============================================================================

test('Recurring session generation produces timezone-accurate unique slots within bounded window', () => {
  const slots = generateRecurringSessionSlots({
    startDate: new Date('2027-01-01T00:00:00.000Z'),
    endDate: new Date('2027-01-31T23:59:59.000Z'),
    recurringDays: ['saturday', 'sunday'],
    startTime: '09:30',
    endTime: '12:30',
    timezone: 'Asia/Kolkata',
    windowStart: new Date('2027-01-01T00:00:00.000Z'),
    windowDays: 31,
  });

  // January 2027 has 5 Saturdays (2,9,16,23,30) and 5 Sundays (3,10,17,24,31)
  assert.equal(slots.length, 10);
  const dateKeys = new Set(slots.map((s) => s.sessionDateKey));
  assert.equal(dateKeys.size, 10, 'Duplicate session dates must never be generated');
  assert.equal(slots[0].sessionDateKey, '2027-01-02');
  assert.equal(slots[0].dayOfWeek, 'saturday');
  assert.equal(slots[0].durationMinutes, 180);
  // 09:30 IST = 04:00 UTC
  assert.equal(slots[0].startAt.toISOString(), '2027-01-02T04:00:00.000Z');
  assert.equal(slots[0].endAt.toISOString(), '2027-01-02T07:00:00.000Z');
});

// ============================================================================
// PART E — SESSION-SPECIFIC QR ATTENDANCE, RBAC & DOUBLE-COUNT GUARD
// ============================================================================

test('Session QR enforces owner RBAC, assignment check, duplicate protection, and atomic hours guard', async () => {
  const ngoId = oid();
  const otherNgoId = oid();
  const progId = oid();
  const sessionId = oid();
  const assignedStudentId = oid();
  const unassignedStudentId = oid();

  const now = new Date('2027-01-02T04:15:00.000Z'); // 09:45 IST inside 09:30–12:30 session
  const sessionDoc: any = {
    _id: sessionId,
    programmeId: progId,
    sessionNumber: 1,
    sessionDateKey: '2027-01-02',
    startTime: '09:30',
    endTime: '12:30',
    durationMinutes: 180,
    startAt: new Date('2027-01-02T04:00:00.000Z'),
    endAt: new Date('2027-01-02T07:00:00.000Z'),
    timezone: 'Asia/Kolkata',
    status: 'scheduled',
    assignedVolunteerIds: [assignedStudentId],
    save: async function () {
      return this;
    },
  };
  const progDoc: any = {
    _id: progId,
    ngoUserId: ngoId,
    status: 'active',
    name: 'Test Programme',
    totalVerifiedHours: 0,
    totalCompletedSessions: 0,
  };

  let storedQrSession: any = null;
  let storedCheckIn: any = null;
  let programmeHoursIncrementCalls = 0;

  const origProgFindById = CommunityProgramme.findById;
  const origProgUpdateOne = CommunityProgramme.updateOne;
  const origSessionFindById = ProgrammeSession.findById;
  const origAppFindOne = ProgrammeApplication.findOne;
  const origAppUpdateOne = ProgrammeApplication.updateOne;
  const origQrCreate = ProgrammeQrSession.create;
  const origQrFindOne = ProgrammeQrSession.findOne;
  const origQrUpdateMany = ProgrammeQrSession.updateMany;
  const origCheckInFindOne = ProgrammeQrCheckIn.findOne;
  const origCheckInFindById = ProgrammeQrCheckIn.findById;
  const origCheckInCreate = ProgrammeQrCheckIn.create;
  const origCheckInFindOneAndUpdate = ProgrammeQrCheckIn.findOneAndUpdate;
  const origAuditCreate = AuditLog.create;

  try {
    (AuditLog as any).create = async () => ({_id: oid()});
    (CommunityProgramme as any).findById = () => makeQuery(progDoc);
    (CommunityProgramme as any).updateOne = async (_f: any, update: any) => {
      programmeHoursIncrementCalls += 1;
      progDoc.totalVerifiedHours += update.$inc?.totalVerifiedHours || 0;
      return {modifiedCount: 1};
    };
    (ProgrammeSession as any).findById = (id: any) => {
      const p = Promise.resolve(String(id) === String(sessionId) ? sessionDoc : null) as any;
      p.lean = async () => (String(id) === String(sessionId) ? sessionDoc : null);
      return p;
    };
    (ProgrammeApplication as any).findOne = (filter: any) =>
      makeQuery(
        String(filter.studentUserId) === String(assignedStudentId)
          ? {_id: oid(), programmeId: progId, studentUserId: assignedStudentId, status: 'approved'}
          : null
      );
    (ProgrammeApplication as any).updateOne = async () => ({modifiedCount: 1});
    (ProgrammeQrSession as any).updateMany = async () => ({modifiedCount: 0});
    (ProgrammeQrSession as any).create = async (doc: any) => {
      storedQrSession = {...doc, _id: oid(), revokedAt: null};
      return storedQrSession;
    };
    (ProgrammeQrSession as any).findOne = (filter: any) =>
      makeQuery(
        storedQrSession && storedQrSession.tokenHash === filter.tokenHash
          ? storedQrSession
          : null
      );
    (ProgrammeQrSession as any).updateOne = async () => ({modifiedCount: 1});
    (ProgrammeQrCheckIn as any).findOne = () => {
      const p = Promise.resolve(storedCheckIn) as any;
      p.lean = async () => storedCheckIn;
      return p;
    };
    (ProgrammeQrCheckIn as any).findById = () => {
      const p = Promise.resolve(storedCheckIn) as any;
      p.lean = async () => storedCheckIn;
      return p;
    };
    (ProgrammeQrCheckIn as any).create = async (doc: any) => {
      if (storedCheckIn) {
        const dupErr = new Error('E11000 duplicate key error') as Error & {code?: number};
        dupErr.code = 11000;
        throw dupErr;
      }
      storedCheckIn = {
        ...doc,
        _id: oid(),
        hoursAppliedToTotals: false,
        save: async function () {
          return this;
        },
      };
      return storedCheckIn;
    };
    (ProgrammeQrCheckIn as any).findOneAndUpdate = async (filter: any, update: any) => {
      if (!storedCheckIn || storedCheckIn.hoursAppliedToTotals !== filter.hoursAppliedToTotals) {
        return null;
      }
      Object.assign(storedCheckIn, update.$set);
      return storedCheckIn;
    };

    // 1. Unauthorized NGO blocked
    const unauth = await generateProgrammeSessionQr({
      programmeId: String(progId),
      sessionId: String(sessionId),
      ngoUserId: otherNgoId,
      purpose: 'check_in',
      now,
    });
    assert.equal(unauth.ok, false);
    assert.equal(unauth.status, 403);

    // 2. Owner NGO issues valid VPQ1 token
    const issued = await generateProgrammeSessionQr({
      programmeId: String(progId),
      sessionId: String(sessionId),
      ngoUserId: ngoId,
      purpose: 'check_in',
      now,
    });
    assert.equal(issued.ok, true);
    assert.ok(issued.qrSession.token.startsWith('VPQ1.'));

    // 3. Unassigned volunteer blocked
    const denied = await scanProgrammeSessionQr({
      token: issued.qrSession.token,
      studentUserId: unassignedStudentId,
      now,
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.status, 403);

    // 4. Tampered token rejected
    const tampered = await scanProgrammeSessionQr({
      token: `${issued.qrSession.token}x`,
      studentUserId: assignedStudentId,
      now,
    });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.errorCode, 'QR_TAMPERED');

    // 5. Valid assigned volunteer check-in succeeds
    const checkedIn = await scanProgrammeSessionQr({
      token: issued.qrSession.token,
      studentUserId: assignedStudentId,
      now,
    });
    assert.equal(checkedIn.ok, true);
    assert.equal(storedCheckIn.status, 'checked_in');

    // 6. Duplicate check-in rejected
    const dup = await scanProgrammeSessionQr({
      token: issued.qrSession.token,
      studentUserId: assignedStudentId,
      now,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.status, 409);

    // 7. Check-out calculates hours server-side & atomic confirmation increments EXACTLY ONCE
    storedCheckIn.status = 'checked_out';
    storedCheckIn.checkOutAt = new Date('2027-01-02T06:45:00.000Z');
    storedCheckIn.calculatedHours = 2.5;

    const confirm1 = await confirmProgrammeQrCheckIn({
      checkInId: String(storedCheckIn._id),
      ngoUserId: ngoId,
      now,
    });
    assert.equal(confirm1.ok, true);
    assert.equal(programmeHoursIncrementCalls, 1);
    assert.equal(progDoc.totalVerifiedHours, 2.5);

    // Second confirmation must NOT double-count hours
    const confirm2 = await confirmProgrammeQrCheckIn({
      checkInId: String(storedCheckIn._id),
      ngoUserId: ngoId,
      now,
    });
    assert.equal(confirm2.ok, false);
    assert.equal(confirm2.status, 409);
    assert.equal(programmeHoursIncrementCalls, 1);
    assert.equal(progDoc.totalVerifiedHours, 2.5);
  } finally {
    (CommunityProgramme as any).findById = origProgFindById;
    (CommunityProgramme as any).updateOne = origProgUpdateOne;
    (ProgrammeSession as any).findById = origSessionFindById;
    (ProgrammeApplication as any).findOne = origAppFindOne;
    (ProgrammeApplication as any).updateOne = origAppUpdateOne;
    (ProgrammeQrSession as any).create = origQrCreate;
    (ProgrammeQrSession as any).findOne = origQrFindOne;
    (ProgrammeQrSession as any).updateMany = origQrUpdateMany;
    (ProgrammeQrCheckIn as any).findOne = origCheckInFindOne;
    (ProgrammeQrCheckIn as any).findById = origCheckInFindById;
    (ProgrammeQrCheckIn as any).create = origCheckInCreate;
    (ProgrammeQrCheckIn as any).findOneAndUpdate = origCheckInFindOneAndUpdate;
    (AuditLog as any).create = origAuditCreate;
  }
});
