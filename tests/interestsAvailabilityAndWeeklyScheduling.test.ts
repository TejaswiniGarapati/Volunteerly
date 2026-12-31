import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AutomationJobState} from '../backend/models/AutomationJobState.ts';
import {CommunityProgramme} from '../backend/models/CommunityProgramme.ts';
import {Event} from '../backend/models/Event.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {ProgrammeApplication} from '../backend/models/ProgrammeApplication.ts';
import {
  ProgrammeQrCheckIn,
  ProgrammeQrSession,
} from '../backend/models/ProgrammeQr.ts';
import {ProgrammeSession} from '../backend/models/ProgrammeSession.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {registerForEvent} from '../backend/controllers/eventController.ts';
import {
  applyToProgramme,
  decideProgrammeApplication,
  respondToProgrammeAssignment,
  updateNgoProgrammeSession,
} from '../backend/controllers/programmeController.ts';
import {getAdminSmartRecruitmentAnalytics} from '../backend/controllers/smartRecruitmentAdminController.ts';
import {
  generateProgrammeSessionQr,
  scanProgrammeSessionQr,
} from '../backend/services/programmeQrService.ts';
import {computeProgrammeMatchScore} from '../backend/services/programmeService.ts';
import {generateRecurringSessionSlots} from '../backend/utils/programmeRecurrence.ts';
import {
  evaluateScheduleCompatibility,
  getProfileCompletionStatus,
  isWeeklyAvailabilityComplete,
  resolveEffectiveProgrammeSchedule,
  validateCommitmentPolicyInput,
  validateProgrammeWeeklyScheduleInput,
  validateWeeklyAvailabilityInput,
} from '../backend/utils/volunteerAvailability.ts';

function makeQuery<T>(value: T) {
  const p = Promise.resolve(value) as Promise<T> & {
    select: () => typeof p;
    sort: () => typeof p;
    skip: () => typeof p;
    limit: () => typeof p;
    lean: () => Promise<T>;
  };
  p.select = () => p;
  p.sort = () => p;
  p.skip = () => p;
  p.limit = () => p;
  p.lean = () => Promise.resolve(value);
  return p;
}

function createMockRes() {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  return {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return this;
    },
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

function stubModels(overrides: Array<[Record<string, unknown>, string, unknown]>) {
  const restores: Array<() => void> = [];
  for (const [obj, key, impl] of overrides) {
    const orig = obj[key];
    obj[key] = impl;
    restores.push(() => {
      obj[key] = orig;
    });
  }
  return () => {
    for (let i = restores.length - 1; i >= 0; i--) {
      restores[i]();
    }
  };
}

function buildValidAvailability(days: Array<{dayOfWeek: string; morning?: boolean; afternoon?: boolean; evening?: boolean; customStartTime?: string; customEndTime?: string}>, overrides: Record<string, unknown> = {}) {
  return {
    configured: true,
    days: days.map((d) => ({
      dayOfWeek: d.dayOfWeek,
      morning: Boolean(d.morning),
      afternoon: Boolean(d.afternoon),
      evening: Boolean(d.evening),
      customStartTime: d.customStartTime ?? null,
      customEndTime: d.customEndTime ?? null,
    })),
    preferredFrequency: 'twice_a_week',
    preferredCommitment: 'ongoing_weekly',
    validityType: 'current',
    availableUntilDate: null,
    routineNote: 'Free after classes',
    ...overrides,
  };
}

// =========================================================================
// 1. Weekly Availability Validation & Profile Completion Rules
// =========================================================================

test('validateWeeklyAvailabilityInput accepts valid multi-day and custom HH:MM windows in Mon-Sun order', () => {
  const res = validateWeeklyAvailabilityInput({
    days: [
      {dayOfWeek: 'friday', evening: true},
      {dayOfWeek: 'monday', morning: true, customStartTime: '09:00', customEndTime: '11:30'},
    ],
    preferredFrequency: 'twice_a_week',
    preferredCommitment: 'ongoing_weekly',
    validityType: 'current',
  }, {required: true});

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.configured, true);
    assert.deepEqual(res.value.days.map((d) => d.dayOfWeek), ['monday', 'friday']);
    assert.equal(res.value.days[0].customStartTime, '09:00');
  }
});

test('validateWeeklyAvailabilityInput rejects invalid custom time ranges and missing until_date', () => {
  const badRange = validateWeeklyAvailabilityInput({
    days: [{dayOfWeek: 'monday', customStartTime: '15:00', customEndTime: '14:00'}],
    preferredFrequency: 'once_a_week',
    preferredCommitment: 'long_term',
  }, {required: true});
  assert.equal(badRange.ok, false);

  const missingUntil = validateWeeklyAvailabilityInput({
    days: [{dayOfWeek: 'monday', morning: true}],
    preferredFrequency: 'once_a_week',
    preferredCommitment: 'long_term',
    validityType: 'until_date',
  }, {required: true});
  assert.equal(missingUntil.ok, false);

  const missingFreq = validateWeeklyAvailabilityInput({
    days: [{dayOfWeek: 'saturday', afternoon: true}],
    preferredCommitment: 'ongoing_weekly',
  }, {required: true});
  assert.equal(missingFreq.ok, false);
});

test('isWeeklyAvailabilityComplete never treats empty or expired availability as complete', () => {
  assert.equal(isWeeklyAvailabilityComplete(null).complete, false);
  assert.equal(isWeeklyAvailabilityComplete({weeklyAvailability: {configured: false, days: []}}).complete, false);

  const pastDate = new Date(Date.now() - 5 * 86_400_000).toISOString();
  const expired = isWeeklyAvailabilityComplete({
    weeklyAvailability: buildValidAvailability([{dayOfWeek: 'monday', morning: true}], {
      validityType: 'until_date',
      availableUntilDate: pastDate,
    }) as never,
  });
  assert.equal(expired.complete, false);
  assert.match(expired.missingReason || '', /passed|update/i);

  const ok = isWeeklyAvailabilityComplete({
    weeklyAvailability: buildValidAvailability([{dayOfWeek: 'monday', morning: true}]) as never,
  });
  assert.equal(ok.complete, true);
});

test('getProfileCompletionStatus distinguishes event vs recurring programme gating accurately', () => {
  const empty = getProfileCompletionStatus(null);
  assert.equal(empty.missingSectorSelection, true);
  assert.equal(empty.missingAvailability, true);
  assert.equal(empty.canApplyToEvents, false);
  assert.equal(empty.canApplyToRecurringProgrammes, false);

  const otherMissingDesc = getProfileCompletionStatus({
    interestedSectors: ['Other'],
    sectorOtherDescription: 'x',
  });
  assert.equal(otherMissingDesc.missingSectorSelection, true);

  const eduMissingPrefs = getProfileCompletionStatus({
    interestedSectors: ['Education'],
    weeklyAvailability: buildValidAvailability([{dayOfWeek: 'saturday', morning: true}]) as never,
  });
  assert.equal(eduMissingPrefs.missingSectorSelection, false);
  assert.equal(eduMissingPrefs.missingTeachingPreferences, true);
  assert.equal(eduMissingPrefs.canApplyToEvents, false);

  const sectorOkNoAvail = getProfileCompletionStatus({
    interestedSectors: ['Environment'],
    weeklyAvailability: null,
  });
  assert.equal(sectorOkNoAvail.missingSectorSelection, false);
  assert.equal(sectorOkNoAvail.missingAvailability, true);
  assert.equal(sectorOkNoAvail.canApplyToEvents, true);
  assert.equal(sectorOkNoAvail.canApplyToRecurringProgrammes, false);

  const fullyComplete = getProfileCompletionStatus({
    interestedSectors: ['Education'],
    teachingPreferences: {
      subjects: ['English'],
      classGroups: ['Primary classes (1–5)'],
      experienceLevel: 'beginner',
      preferredLanguages: ['English'],
    },
    weeklyAvailability: buildValidAvailability([{dayOfWeek: 'monday', morning: true}]) as never,
  });
  assert.equal(fullyComplete.isComplete, true);
  assert.equal(fullyComplete.canApplyToEvents, true);
  assert.equal(fullyComplete.canApplyToRecurringProgrammes, true);
});

// =========================================================================
// 2. NGO Weekly Programme Schedule Validation & Legacy Fallback
// =========================================================================

test('validateProgrammeWeeklyScheduleInput accepts distinct per-day hours and volunteer counts', () => {
  const res = validateProgrammeWeeklyScheduleInput([
    {dayOfWeek: 'friday', startTime: '17:00', endTime: '19:00', volunteersRequired: 4},
    {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', volunteersRequired: 2},
    {dayOfWeek: 'wednesday', startTime: '14:00', endTime: '16:30', volunteersRequired: 3},
  ]);

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.deepEqual(res.value.map((s) => s.dayOfWeek), ['monday', 'wednesday', 'friday']);
    assert.deepEqual(res.value.map((s) => s.volunteersRequired), [2, 3, 4]);
    assert.deepEqual(res.value.map((s) => s.sessionDurationMinutes), [120, 150, 120]);
  }
});

test('validateProgrammeWeeklyScheduleInput rejects duplicates and invalid times', () => {
  const dup = validateProgrammeWeeklyScheduleInput([
    {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', volunteersRequired: 2},
    {dayOfWeek: 'monday', startTime: '14:00', endTime: '16:00', volunteersRequired: 2},
  ]);
  assert.equal(dup.ok, false);

  const badTime = validateProgrammeWeeklyScheduleInput([
    {dayOfWeek: 'tuesday', startTime: '12:00', endTime: '11:00', volunteersRequired: 2},
  ]);
  assert.equal(badTime.ok, false);
});

test('resolveEffectiveProgrammeSchedule preserves custom slots and safely synthesizes legacy uniform schedule', () => {
  const legacy = resolveEffectiveProgrammeSchedule({
    schedule: {
      recurringDays: ['saturday', 'sunday'],
      startTime: '09:30',
      endTime: '12:00',
    },
    requirements: {volunteersRequired: 6},
  });
  assert.equal(legacy.isLegacySchedule, true);
  assert.equal(legacy.weeklySchedule.length, 2);
  assert.equal(legacy.weeklySchedule[0].volunteersRequired, 6);
  assert.equal(legacy.weeklySchedule[0].startTime, '09:30');

  const custom = resolveEffectiveProgrammeSchedule({
    schedule: {
      weeklySchedule: [
        {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', volunteersRequired: 2},
        {dayOfWeek: 'friday', startTime: '17:00', endTime: '19:00', volunteersRequired: 5},
      ],
    },
    commitmentPolicy: {mustAttendAllDays: true},
  });
  assert.equal(custom.isLegacySchedule, false);
  assert.equal(custom.commitmentPolicy.mustAttendAllDays, true);
  assert.equal(custom.commitmentPolicy.minWeeklyDays, 2);
  assert.equal(custom.commitmentPolicy.allowDaySelection, false);
});

// =========================================================================
// 3. Schedule Compatibility & Recurrence Slot Generation
// =========================================================================

test('evaluateScheduleCompatibility handles full, partial, time mismatch, and missing availability', () => {
  const schedule = [
    {dayOfWeek: 'monday' as const, startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
    {dayOfWeek: 'wednesday' as const, startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
    {dayOfWeek: 'friday' as const, startTime: '17:00', endTime: '19:00', sessionDurationMinutes: 120, volunteersRequired: 3},
  ];
  const flexPolicy = validateCommitmentPolicyInput({minWeeklyDays: 1, acceptFlexibleVolunteers: true}, 3);
  assert.equal(flexPolicy.ok, true);
  if (!flexPolicy.ok) return;

  // Missing availability must NEVER be treated as available every day
  const missing = evaluateScheduleCompatibility(null, schedule, flexPolicy.value);
  assert.equal(missing.status, 'availability_missing');
  assert.equal(missing.matchingDays.length, 0);
  assert.equal(missing.meetsCommitment, false);

  // Full match
  const full = evaluateScheduleCompatibility(
    buildValidAvailability([
      {dayOfWeek: 'monday', morning: true},
      {dayOfWeek: 'wednesday', morning: true},
      {dayOfWeek: 'friday', evening: true},
    ]) as never,
    schedule,
    flexPolicy.value
  );
  assert.equal(full.status, 'full');
  assert.deepEqual(full.matchingDays, ['monday', 'wednesday', 'friday']);
  assert.equal(full.meetsCommitment, true);

  // Partial match (Volunteer A on Mon/Wed)
  const partial = evaluateScheduleCompatibility(
    buildValidAvailability([
      {dayOfWeek: 'monday', morning: true},
      {dayOfWeek: 'wednesday', morning: true},
    ]) as never,
    schedule,
    flexPolicy.value
  );
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.matchingDays, ['monday', 'wednesday']);
  assert.deepEqual(partial.missingDays, ['friday']);
  assert.equal(partial.meetsCommitment, true);

  // Day matches but time window mismatches -> none
  const mismatch = evaluateScheduleCompatibility(
    buildValidAvailability([{dayOfWeek: 'monday', evening: true}]) as never,
    schedule,
    flexPolicy.value
  );
  assert.equal(mismatch.status, 'none');
  assert.deepEqual(mismatch.dayMatchesTimeMismatch, ['monday']);
});

test('generateRecurringSessionSlots emits distinct per-day times and volunteersRequired', () => {
  const slots = generateRecurringSessionSlots({
    startDate: '2027-01-04', // Monday
    endDate: '2027-01-10',   // Sunday
    weeklySchedule: [
      {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', volunteersRequired: 2},
      {dayOfWeek: 'wednesday', startTime: '14:00', endTime: '16:00', volunteersRequired: 3},
      {dayOfWeek: 'friday', startTime: '17:00', endTime: '19:00', volunteersRequired: 5},
    ],
    timezone: 'Asia/Kolkata',
  });

  assert.equal(slots.length, 3);
  assert.deepEqual(slots.map((s) => s.dayOfWeek), ['monday', 'wednesday', 'friday']);
  assert.deepEqual(slots.map((s) => s.startTime), ['09:00', '14:00', '17:00']);
  assert.deepEqual(slots.map((s) => s.volunteersRequired), [2, 3, 5]);
});

test('computeProgrammeMatchScore returns advisory 11-factor score including scheduleMatchStatus', () => {
  const match = computeProgrammeMatchScore(
    {
      sector: 'Education',
      location: {district: 'Hyderabad', state: 'Telangana'},
      requirements: {skillsRequired: ['Teaching'], volunteersRequired: 3},
      educationDetails: {
        subjects: ['English'],
        classGroups: ['Primary classes (1–5)'],
        languagesRequired: ['English'],
        preferredExperienceLevel: 'beginner',
      },
      schedule: {
        weeklySchedule: [
          {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
          {dayOfWeek: 'friday', startTime: '17:00', endTime: '19:00', sessionDurationMinutes: 120, volunteersRequired: 3},
        ],
      },
      commitmentPolicy: {minWeeklyDays: 1, acceptFlexibleVolunteers: true},
    } as never,
    {
      interestedSectors: ['Education'],
      weeklyAvailability: buildValidAvailability([
        {dayOfWeek: 'monday', morning: true},
      ]) as never,
      teachingPreferences: {
        subjects: ['English'],
        classGroups: ['Primary classes (1–5)'],
        preferredLanguages: ['English'],
        experienceLevel: 'beginner',
      },
    } as never,
    ['Teaching']
  );

  assert.equal(match.scheduleMatchStatus, 'partial');
  assert.deepEqual(match.breakdown.matchingDays, ['monday']);
  assert.deepEqual(match.breakdown.missingDays, ['friday']);
  assert.ok(match.score > 0 && match.score <= 100);
});

// =========================================================================
// 4. Event & Programme Application Gating
// =========================================================================

test('registerForEvent blocks incomplete sectors and incomplete Education teaching preferences', async () => {
  const studentId = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const openEvent = {
    _id: eventId,
    ngoUserId: ngoId,
    title: 'Open Drive',
    status: 'published',
    applicantCategory: 'both',
    maxVolunteers: 20,
    registeredCount: 0,
    registrationOpen: true,
    startDate: new Date(Date.now() + 7 * 86_400_000),
    endDate: new Date(Date.now() + 7 * 86_400_000 + 7_200_000),
    registrationDeadline: new Date(Date.now() + 5 * 86_400_000),
    startTime: '09:00',
    endTime: '11:00',
    timezone: 'Asia/Kolkata',
  };

  // Case A: Missing sectors
  let restore = stubModels([
    [Event as never, 'findOne', () => makeQuery(openEvent)],
    [Event as never, 'findById', () => makeQuery(openEvent)],
    [NgoProfile as never, 'findOne', () => makeQuery({organizationName: 'Care NGO'})],
    [Registration as never, 'findOne', () => makeQuery(null)],
    [Registration as never, 'countDocuments', () => Promise.resolve(0)],
    [StudentPreference as never, 'findOne', () => makeQuery(null)],
    [StudentProfile as never, 'findOne', () => makeQuery({userId: studentId, educationClassification: 'student'})],
  ]);
  try {
    const res = createMockRes();
    await registerForEvent(
      {
        authUser: {_id: studentId, role: 'student', status: 'active', isApproved: true},
        params: {eventId: String(eventId)},
        body: {},
      } as never,
      res as never
    );
    assert.equal(res.getStatus(), 403);
    assert.equal(res.getBody().code, 'SECTOR_COMPLETION_REQUIRED');
  } finally {
    restore();
  }

  // Case B: Education selected but teaching prefs incomplete
  restore = stubModels([
    [Event as never, 'findOne', () => makeQuery(openEvent)],
    [Event as never, 'findById', () => makeQuery(openEvent)],
    [NgoProfile as never, 'findOne', () => makeQuery({organizationName: 'Care NGO'})],
    [Registration as never, 'findOne', () => makeQuery(null)],
    [Registration as never, 'countDocuments', () => Promise.resolve(0)],
    [
      StudentPreference as never,
      'findOne',
      () => makeQuery({interestedSectors: ['Education'], teachingPreferences: {subjects: []}}),
    ],
    [StudentProfile as never, 'findOne', () => makeQuery({userId: studentId, educationClassification: 'student'})],
  ]);
  try {
    const res = createMockRes();
    await registerForEvent(
      {
        authUser: {_id: studentId, role: 'student', status: 'active', isApproved: true},
        params: {eventId: String(eventId)},
        body: {},
      } as never,
      res as never
    );
    assert.equal(res.getStatus(), 403);
    assert.equal(res.getBody().code, 'TEACHING_PREFERENCES_REQUIRED');
  } finally {
    restore();
  }
});

test('applyToProgramme blocks missing availability and enforces commitmentPolicy requestedDays', async () => {
  const studentId = new mongoose.Types.ObjectId();
  const progId = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();

  const progDoc = {
    _id: progId,
    ngoUserId: ngoId,
    name: 'Literacy Hub',
    sector: 'Education',
    applicantCategory: 'both',
    status: 'active',
    location: {district: 'Pune', state: 'MH'},
    requirements: {volunteersRequired: 4},
    schedule: {
      weeklySchedule: [
        {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
        {dayOfWeek: 'wednesday', startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
        {dayOfWeek: 'friday', startTime: '17:00', endTime: '19:00', sessionDurationMinutes: 120, volunteersRequired: 2},
      ],
    },
    commitmentPolicy: {mustAttendAllDays: false, allowDaySelection: true, minWeeklyDays: 2, requiredDaysPerWeek: 2, acceptFlexibleVolunteers: true},
  };

  // Missing availability
  let restore = stubModels([
    [CommunityProgramme as never, 'findById', () => makeQuery(progDoc)],
    [ProgrammeApplication as never, 'findOne', () => makeQuery(null)],
    [StudentProfile as never, 'findOne', () => makeQuery({userId: studentId, educationClassification: 'student', skills: []})],
    [
      StudentPreference as never,
      'findOne',
      () =>
        makeQuery({
          interestedSectors: ['Education'],
          teachingPreferences: {
            subjects: ['English'],
            classGroups: ['Primary classes (1–5)'],
            experienceLevel: 'beginner',
            preferredLanguages: ['English'],
          },
          weeklyAvailability: {configured: false, days: []},
        }),
    ],
  ]);
  try {
    const res = createMockRes();
    await applyToProgramme(
      {
        authUser: {_id: studentId, role: 'student', status: 'approved', isApproved: true},
        params: {programmeId: String(progId)},
        body: {requestedDays: ['monday', 'wednesday']},
      } as never,
      res as never
    );
    assert.equal(res.getStatus(), 403);
    assert.equal(res.getBody().code, 'AVAILABILITY_REQUIRED');
  } finally {
    restore();
  }

  // Fewer requestedDays than minWeeklyDays
  restore = stubModels([
    [CommunityProgramme as never, 'findById', () => makeQuery(progDoc)],
    [ProgrammeApplication as never, 'findOne', () => makeQuery(null)],
    [StudentProfile as never, 'findOne', () => makeQuery({userId: studentId, educationClassification: 'student', skills: []})],
    [
      StudentPreference as never,
      'findOne',
      () =>
        makeQuery({
          interestedSectors: ['Education'],
          teachingPreferences: {
            subjects: ['English'],
            classGroups: ['Primary classes (1–5)'],
            experienceLevel: 'beginner',
            preferredLanguages: ['English'],
          },
          weeklyAvailability: buildValidAvailability([
            {dayOfWeek: 'monday', morning: true},
            {dayOfWeek: 'wednesday', morning: true},
          ]),
        }),
    ],
  ]);
  try {
    const res = createMockRes();
    await applyToProgramme(
      {
        authUser: {_id: studentId, role: 'student', status: 'approved', isApproved: true},
        params: {programmeId: String(progId)},
        body: {requestedDays: ['monday']},
      } as never,
      res as never
    );
    assert.equal(res.getStatus(), 400);
    assert.equal(res.getBody().code, 'COMMITMENT_POLICY_MIN_DAYS_REQUIRED');
  } finally {
    restore();
  }
});

// =========================================================================
// 5. Assignment Confirmation Lifecycle (Volunteer A Mon/Wed, B Fri)
// =========================================================================

test('decideProgrammeApplication sets pending_confirmation without pre-attaching sessions; respondToProgrammeAssignment activates only assignedDays on accept', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const progId = new mongoose.Types.ObjectId();
  const volAId = new mongoose.Types.ObjectId();
  const appAId = new mongoose.Types.ObjectId();
  const volBId = new mongoose.Types.ObjectId();
  const appBId = new mongoose.Types.ObjectId();

  const progDoc = {
    _id: progId,
    ngoUserId: ngoId,
    name: 'Neighborhood Teaching',
    status: 'active',
    approvedVolunteerCount: 0,
    coordinatorName: 'Meera',
    requirements: {volunteersRequired: 3, responsibilities: 'Teach literacy'},
    schedule: {
      timezone: 'Asia/Kolkata',
      weeklySchedule: [
        {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
        {dayOfWeek: 'wednesday', startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
        {dayOfWeek: 'friday', startTime: '17:00', endTime: '19:00', sessionDurationMinutes: 120, volunteersRequired: 2},
      ],
    },
    save: async () => undefined,
  };

  const appA = {
    _id: appAId,
    programmeId: progId,
    studentUserId: volAId,
    status: 'pending',
    requestedDays: ['monday', 'wednesday'],
    assignedDays: [] as string[],
    assignmentStatus: 'none',
    assignmentHistory: [] as unknown[],
    save: async () => undefined,
  };

  const appB = {
    _id: appBId,
    programmeId: progId,
    studentUserId: volBId,
    status: 'approved',
    requestedDays: ['friday'],
    assignedDays: ['friday'],
    assignmentStatus: 'pending_confirmation',
    assignmentHistory: [] as unknown[],
    save: async () => undefined,
  };

  const sessionUpdates: Array<{filter: Record<string, unknown>; update: Record<string, unknown>}> = [];
  const notificationsCreated: Array<Record<string, unknown>> = [];

  const restore = stubModels([
    [CommunityProgramme as never, 'findById', () => makeQuery(progDoc)],
    [
      ProgrammeApplication as never,
      'findOne',
      (q: Record<string, unknown>) =>
        makeQuery(String(q._id) === String(appAId) ? appA : appB),
    ],
    [ProgrammeApplication as never, 'countDocuments', () => Promise.resolve(1)],
    [
      ProgrammeSession as never,
      'updateMany',
      (filter: Record<string, unknown>, update: Record<string, unknown>) => {
        sessionUpdates.push({filter, update});
        return Promise.resolve({modifiedCount: 1});
      },
    ],
    [
      Notification as never,
      'findOneAndUpdate',
      (_f: unknown, doc: Record<string, unknown>) => {
        notificationsCreated.push(doc);
        return Promise.resolve(doc);
      },
    ],
    [Notification as never, 'create', (doc: Record<string, unknown>) => {
      notificationsCreated.push(doc);
      return Promise.resolve(doc);
    }],
    [AuditLog as never, 'create', () => Promise.resolve({})],
  ]);

  try {
    // 1. NGO assigns Volunteer A to Mon/Wed -> pending_confirmation, NO session update yet
    const decideRes = createMockRes();
    await decideProgrammeApplication(
      {
        authUser: {_id: ngoId, role: 'ngo', status: 'active', isApproved: true},
        params: {programmeId: String(progId), applicationId: String(appAId)},
        body: {decision: 'approved', assignedDays: ['monday', 'wednesday'], assignmentNote: 'Report at Gate 1'},
      } as never,
      decideRes as never
    );
    assert.equal(decideRes.getStatus(), 200);
    assert.equal(appA.status, 'approved');
    assert.equal(appA.assignmentStatus, 'pending_confirmation');
    assert.deepEqual(appA.assignedDays, ['monday', 'wednesday']);
    assert.equal(sessionUpdates.length, 0, 'Must NOT attach sessions before volunteer confirms');

    // 2. Volunteer A accepts -> attaches ONLY to monday & wednesday future sessions
    const acceptRes = createMockRes();
    await respondToProgrammeAssignment(
      {
        authUser: {_id: volAId, role: 'student', status: 'active', isApproved: true},
        params: {applicationId: String(appAId)},
        body: {decision: 'accept'},
      } as never,
      acceptRes as never
    );
    assert.equal(acceptRes.getStatus(), 200);
    assert.equal(appA.assignmentStatus, 'accepted');
    const addUpdate = sessionUpdates.find((u) => Boolean(u.update.$addToSet));
    assert.ok(addUpdate, 'Expected $addToSet on future matching-day sessions after acceptance');
    assert.deepEqual(
      (addUpdate!.filter.dayOfWeek as {$in: string[]}).$in,
      ['monday', 'wednesday']
    );

    // 3. Volunteer B declines Friday -> sets declined and does NOT add to sessions
    const beforeDeclineAdds = sessionUpdates.filter((u) => Boolean(u.update.$addToSet)).length;
    const declineRes = createMockRes();
    await respondToProgrammeAssignment(
      {
        authUser: {_id: volBId, role: 'student', status: 'active', isApproved: true},
        params: {applicationId: String(appBId)},
        body: {decision: 'decline', reason: 'Friday evening exam lab'},
      } as never,
      declineRes as never
    );
    assert.equal(declineRes.getStatus(), 200);
    assert.equal(appB.assignmentStatus, 'declined');
    assert.equal(appB.assignmentDeclineReason, 'Friday evening exam lab');
    const afterDeclineAdds = sessionUpdates.filter((u) => Boolean(u.update.$addToSet)).length;
    assert.equal(afterDeclineAdds, beforeDeclineAdds);
    assert.ok(notificationsCreated.length >= 2);
  } finally {
    restore();
  }
});

// =========================================================================
// 6. Session QR Check-In Authorization & Reschedule History
// =========================================================================

test('scanProgrammeSessionQr blocks pending_confirmation, declined, and wrong-day volunteers', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const progId = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  const volId = new mongoose.Types.ObjectId();
  const now = new Date('2027-01-04T09:15:00.000Z');
  const sessionStart = new Date('2027-01-04T09:00:00.000Z');
  const sessionEnd = new Date('2027-01-04T11:00:00.000Z');

  let storedQr: Record<string, unknown> | null = null;
  const sessionDoc = {
    _id: sessionId,
    programmeId: progId,
    ngoUserId: ngoId,
    sessionNumber: 1,
    sessionDateKey: '2027-01-04',
    dayOfWeek: 'monday',
    startTime: '09:00',
    endTime: '11:00',
    startAt: sessionStart,
    endAt: sessionEnd,
    timezone: 'Asia/Kolkata',
    status: 'scheduled',
    assignedVolunteerIds: [volId],
    save: async () => undefined,
  };

  let appDoc: Record<string, unknown> = {
    _id: new mongoose.Types.ObjectId(),
    programmeId: progId,
    studentUserId: volId,
    status: 'approved',
    assignmentStatus: 'pending_confirmation',
    assignedDays: ['monday'],
  };

  const restore = stubModels([
    [CommunityProgramme as never, 'findById', () => makeQuery({_id: progId, ngoUserId: ngoId, status: 'active', name: 'Test Prog'})],
    [ProgrammeSession as never, 'findById', () => makeQuery(sessionDoc)],
    [ProgrammeSession as never, 'findOne', () => makeQuery(sessionDoc)],
    [ProgrammeQrSession as never, 'updateMany', () => Promise.resolve({})],
    [
      ProgrammeQrSession as never,
      'create',
      (doc: Record<string, unknown>) => {
        storedQr = {_id: new mongoose.Types.ObjectId(), ...doc};
        return Promise.resolve(storedQr);
      },
    ],
    [ProgrammeQrSession as never, 'findOne', () => makeQuery(storedQr)],
    [ProgrammeApplication as never, 'findOne', () => makeQuery(appDoc)],
    [AuditLog as never, 'create', () => Promise.resolve({})],
  ]);

  try {
    const issued = await generateProgrammeSessionQr({
      programmeId: progId,
      sessionId,
      ngoUserId: ngoId,
      purpose: 'check_in',
      now,
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;
    const qrToken = issued.qrSession.token;

    // 1. pending_confirmation -> 403
    const pendingScan = await scanProgrammeSessionQr({token: qrToken, studentUserId: volId, now});
    assert.equal(pendingScan.ok, false);
    if (!pendingScan.ok) assert.equal(pendingScan.errorCode, 'ASSIGNMENT_CONFIRMATION_REQUIRED');

    // 2. declined -> 403
    appDoc = {...appDoc, assignmentStatus: 'declined'};
    const declinedScan = await scanProgrammeSessionQr({token: qrToken, studentUserId: volId, now});
    assert.equal(declinedScan.ok, false);
    if (!declinedScan.ok) assert.equal(declinedScan.errorCode, 'ASSIGNMENT_DECLINED');

    // 3. accepted, but assigned only to friday (not monday) -> 403
    appDoc = {...appDoc, assignmentStatus: 'accepted', assignedDays: ['friday']};
    const wrongDayScan = await scanProgrammeSessionQr({token: qrToken, studentUserId: volId, now});
    assert.equal(wrongDayScan.ok, false);
    if (!wrongDayScan.ok) assert.equal(wrongDayScan.errorCode, 'NOT_ASSIGNED_TO_SESSION_DAY');
  } finally {
    restore();
  }
});

test('updateNgoProgrammeSession records scheduleChangeHistory when rescheduling', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const progId = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  const sessionDoc = {
    _id: sessionId,
    programmeId: progId,
    ngoUserId: ngoId,
    sessionNumber: 2,
    sessionDateKey: '2027-01-06',
    dayOfWeek: 'wednesday',
    startTime: '09:00',
    endTime: '11:00',
    startAt: new Date('2027-01-06T03:30:00.000Z'),
    endAt: new Date('2027-01-06T05:30:00.000Z'),
    timezone: 'Asia/Kolkata',
    status: 'scheduled',
    assignedVolunteerIds: [],
    scheduleChangeHistory: [] as Array<Record<string, unknown>>,
    save: async () => undefined,
  };

  const restore = stubModels([
    [ProgrammeSession as never, 'findOne', () => makeQuery(sessionDoc)],
    [CommunityProgramme as never, 'findById', () => makeQuery({_id: progId, ngoUserId: ngoId, name: 'Test Prog'})],
    [AuditLog as never, 'create', () => Promise.resolve({})],
  ]);

  try {
    const res = createMockRes();
    await updateNgoProgrammeSession(
      {
        authUser: {_id: ngoId, role: 'ngo', status: 'active', isApproved: true},
        params: {programmeId: String(progId), sessionId: String(sessionId)},
        body: {
          action: 'reschedule',
          newDateKey: '2027-01-07',
          newStartTime: '10:00',
          newEndTime: '12:00',
          reason: 'School assembly moved',
        },
      } as never,
      res as never
    );
    assert.equal(res.getStatus(), 200);
    assert.equal(sessionDoc.sessionDateKey, '2027-01-07');
    assert.equal(sessionDoc.scheduleChangeHistory.length, 1);
    assert.equal(sessionDoc.scheduleChangeHistory[0].previousDateKey, '2027-01-06');
    assert.equal(sessionDoc.scheduleChangeHistory[0].reason, 'School assembly moved');
  } finally {
    restore();
  }
});

// =========================================================================
// 7. Admin Monitoring Analytics (Real-DB, Zero PII Leakage)
// =========================================================================

test('getAdminSmartRecruitmentAnalytics aggregates completion gaps, availability, weekly schedules, match rates, and attendance trends', async () => {
  const s1 = new mongoose.Types.ObjectId();
  const s2 = new mongoose.Types.ObjectId();
  const p1 = new mongoose.Types.ObjectId();
  const p2 = new mongoose.Types.ObjectId();

  const restore = stubModels([
    [User as never, 'find', () => makeQuery([{_id: s1}, {_id: s2}])],
    [
      StudentProfile as never,
      'find',
      () =>
        makeQuery([
          {userId: s1, graduationMonth: 5, graduationYear: 2029, educationClassification: 'student', graduationReviewStatus: 'none'},
          {userId: s2, graduationMonth: 5, graduationYear: 2022, educationClassification: 'graduate', graduationReviewStatus: 'none'},
        ]),
    ],
    [
      StudentPreference as never,
      'find',
      () =>
        makeQuery([
          {
            studentUserId: s1,
            interestedSectors: ['Education'],
            teachingPreferences: {
              subjects: ['English'],
              classGroups: ['Primary classes (1–5)'],
              experienceLevel: 'beginner',
              preferredLanguages: ['English'],
            },
            weeklyAvailability: buildValidAvailability([
              {dayOfWeek: 'monday', morning: true},
              {dayOfWeek: 'wednesday', morning: true},
            ]),
          },
          {
            studentUserId: s2,
            interestedSectors: ['Environment'],
            weeklyAvailability: {configured: false, days: []},
          },
        ]),
    ],
    [Event as never, 'find', () => makeQuery([])],
    [NgoProfile as never, 'find', () => makeQuery([])],
    [Notification as never, 'find', () => makeQuery([])],
    [NotificationLog as never, 'aggregate', () => Promise.resolve([])],
    [AuditLog as never, 'find', () => makeQuery([])],
    [AutomationJobState as never, 'findOne', () => makeQuery(null)],
    [Registration as never, 'find', () => makeQuery([])],
    [Attendance as never, 'find', () => makeQuery([])],
    [
      CommunityProgramme as never,
      'find',
      () =>
        makeQuery([
          {
            _id: p1,
            name: 'School Literacy',
            sector: 'Education',
            status: 'active',
            applicantCategory: 'both',
            schedule: {
              weeklySchedule: [
                {dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', sessionDurationMinutes: 120, volunteersRequired: 2},
                {dayOfWeek: 'friday', startTime: '17:00', endTime: '19:00', sessionDurationMinutes: 120, volunteersRequired: 3},
              ],
            },
            commitmentPolicy: {mustAttendAllDays: false, allowDaySelection: true, minWeeklyDays: 1, acceptFlexibleVolunteers: true},
          },
          {
            _id: p2,
            name: 'Park Cleanup',
            sector: 'Environment',
            status: 'active',
            applicantCategory: 'both',
            schedule: {recurringDays: ['saturday'], startTime: '08:00', endTime: '10:00'},
          },
        ]),
    ],
    [
      ProgrammeApplication as never,
      'find',
      () =>
        makeQuery([
          {
            programmeId: p1,
            studentUserId: s1,
            status: 'approved',
            scheduleMatchStatus: 'partial',
            assignmentStatus: 'pending_confirmation',
            totalVerifiedHours: 4,
          },
          {
            programmeId: p2,
            studentUserId: s2,
            status: 'approved',
            scheduleMatchStatus: 'availability_missing',
            assignmentStatus: 'accepted',
            totalVerifiedHours: 2,
          },
        ]),
    ],
    [
      ProgrammeSession as never,
      'find',
      () =>
        makeQuery([
          {status: 'completed', absences: []},
          {status: 'scheduled', absences: [{studentUserId: s1, reason: 'Exam'}]},
          {status: 'cancelled', absences: []},
        ]),
    ],
    [
      ProgrammeQrCheckIn as never,
      'find',
      () =>
        makeQuery([
          {status: 'confirmed', calculatedHours: 2.5},
          {status: 'checked_in', calculatedHours: 1},
        ]),
    ],
  ]);

  try {
    const res = createMockRes();
    await getAdminSmartRecruitmentAnalytics(
      {query: {}, authUser: {_id: new mongoose.Types.ObjectId(), role: 'admin'}} as never,
      res as never
    );
    assert.equal(res.getStatus(), 200);
    const body = res.getBody() as Record<string, Record<string, unknown>>;

    const gaps = body.profileCompletionGaps as Record<string, number>;
    assert.equal(gaps.completeProfiles, 1);
    assert.equal(gaps.incompleteAvailability, 1);

    const avail = body.availabilityDistribution as {declaredCount: number; undeclaredCount: number; byDay: Array<{day: string; count: number}>};
    assert.equal(avail.declaredCount, 1);
    assert.equal(avail.undeclaredCount, 1);
    assert.equal(avail.byDay.find((d) => d.day === 'monday')?.count, 1);

    const sched = body.ngoWeeklyScheduleStats as Record<string, unknown>;
    assert.equal(sched.customPerDaySchedules, 1);
    assert.equal(sched.uniformLegacySchedules, 1);

    const rates = body.programmeMatchRates as Record<string, number>;
    assert.equal(rates.partial, 1);
    assert.equal(rates.availability_missing, 1);
    assert.equal(rates.assignmentPendingConfirmation, 1);
    assert.equal(rates.assignmentAccepted, 1);

    const trends = body.programmeAttendanceTrends as Record<string, number>;
    assert.equal(trends.totalSessions, 3);
    assert.equal(trends.completedSessions, 1);
    assert.equal(trends.cancelledSessions, 1);
    assert.equal(trends.totalAbsencesReported, 1);
    assert.equal(trends.confirmedCheckIns, 1);
    assert.equal(trends.verifiedHoursFromCheckIns, 2.5);

    const secByClass = body.sectorInterestsByClassification as {student: Record<string, number>; graduate: Record<string, number>};
    assert.equal(secByClass.student.Education, 1);
    assert.equal(secByClass.graduate.Environment, 1);
  } finally {
    restore();
  }
});
