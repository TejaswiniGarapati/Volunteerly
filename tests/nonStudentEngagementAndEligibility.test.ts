import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {AutomationJobState} from '../backend/models/AutomationJobState.ts';
import {CommunityProgramme} from '../backend/models/CommunityProgramme.ts';
import {Event} from '../backend/models/Event.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {ProgrammeApplication} from '../backend/models/ProgrammeApplication.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {
  createNgoEvent,
  listNgoEventRegistrations,
  publishNgoEvent,
  registerForEvent,
} from '../backend/controllers/eventController.ts';
import {
  applyToProgramme,
  createNgoProgramme,
  listStudentProgrammes,
} from '../backend/controllers/programmeController.ts';
import {getAdminSmartRecruitmentAnalytics} from '../backend/controllers/smartRecruitmentAdminController.ts';
import {
  PROMOTIONAL_NOTIFICATIONS_MAX_PER_24H,
  buildOpportunityMatchHighlights,
  notifyStudentsMatchingEventSector,
} from '../backend/services/sectorNotificationService.ts';
import {notifyStudentsMatchingProgramme} from '../backend/services/programmeService.ts';
import {
  evaluateApplicantEligibility,
  normalizeClassificationFilter,
  resolveEffectiveApplicantCategory,
  validateApplicantCategoryInput,
} from '../backend/utils/applicantEligibility.ts';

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
    for (const r of restores.reverse()) r();
  };
}

test('applicantEligibility helper validates, resolves legacy default, and evaluates server classifications', () => {
  assert.equal(validateApplicantCategoryInput('', {required: true}).ok, false);
  assert.equal(validateApplicantCategoryInput('invalid_value', {required: true}).ok, false);

  const okDraft = validateApplicantCategoryInput(undefined, {required: false});
  assert.equal(okDraft.ok, true);
  if (okDraft.ok) assert.equal(okDraft.category, null);

  const legacy = resolveEffectiveApplicantCategory({});
  assert.equal(legacy.applicantCategory, 'both');
  assert.equal(legacy.isLegacyDefaulted, true);

  assert.equal(evaluateApplicantEligibility('students_only', 'student').eligible, true);
  assert.equal(evaluateApplicantEligibility('students_only', 'graduate').eligible, false);
  assert.equal(evaluateApplicantEligibility('students_only', 'graduate').code, 'STUDENTS_ONLY');

  assert.equal(evaluateApplicantEligibility('non_students_only', 'graduate').eligible, true);
  assert.equal(evaluateApplicantEligibility('non_students_only', 'student').eligible, false);
  assert.equal(
    evaluateApplicantEligibility('non_students_only', 'student').code,
    'NON_STUDENTS_ONLY'
  );

  assert.equal(
    evaluateApplicantEligibility('non_students_only', 'pending_graduation_info').code,
    'GRADUATION_INFO_REQUIRED'
  );
  assert.equal(evaluateApplicantEligibility('both', 'pending_graduation_info').eligible, true);

  assert.equal(normalizeClassificationFilter('non_students'), 'graduate');
  assert.equal(normalizeClassificationFilter('students'), 'student');
  assert.equal(normalizeClassificationFilter('all'), null);
  assert.equal(normalizeClassificationFilter('bogus'), 'invalid');
});

test('Education-sector notification targets opted-in eligible graduates, skips non-Education/opt-outs/duplicates/frequency-cap/expired events', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const gradEduId = new mongoose.Types.ObjectId();
  const gradOptOutId = new mongoose.Types.ObjectId();
  const gradCappedId = new mongoose.Types.ObjectId();
  const stuEduId = new mongoose.Types.ObjectId();
  const gradOtherSectorId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const now = new Date('2026-10-15T10:00:00.000Z');

  const createdNotifications: Array<Record<string, unknown>> = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const dedupeSeen = new Set<string>();

  const restore = stubModels([
    [
      StudentPreference as unknown as Record<string, unknown>,
      'find',
      (filter: {interestedSectors?: string}) => {
        assert.equal(filter.interestedSectors, 'Education');
        // Notice gradOtherSectorId is NOT returned because they did not select Education
        return makeQuery([
          {
            studentUserId: gradEduId,
            interestedSectors: ['Education'],
            homeCity: 'Hyderabad',
            preferredDays: ['saturday'],
            skills: ['Mentoring'],
            teachingPreferences: {subjects: ['English', 'Mathematics']},
            notificationPreferences: {
              opportunityNotificationsEnabled: true,
              pausePromotional: false,
            },
          },
          {
            studentUserId: gradOptOutId,
            interestedSectors: ['Education'],
            notificationPreferences: {
              opportunityNotificationsEnabled: false,
              pausePromotional: false,
            },
          },
          {
            studentUserId: gradCappedId,
            interestedSectors: ['Education'],
            notificationPreferences: {
              opportunityNotificationsEnabled: true,
              pausePromotional: false,
            },
          },
          {
            studentUserId: stuEduId,
            interestedSectors: ['Education'],
            notificationPreferences: {
              opportunityNotificationsEnabled: true,
              pausePromotional: false,
            },
          },
        ]);
      },
    ],
    [
      User as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {_id: gradEduId, email: 'grad@example.com'},
          {_id: gradOptOutId, email: 'optout@example.com'},
          {_id: gradCappedId, email: 'capped@example.com'},
          {_id: stuEduId, email: 'stu@example.com'},
          {_id: gradOtherSectorId, email: 'other@example.com'},
        ]),
    ],
    [
      StudentProfile as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {userId: gradEduId, graduationMonth: 5, graduationYear: 2024, skills: ['Mentoring']},
          {userId: gradOptOutId, graduationMonth: 5, graduationYear: 2024, skills: []},
          {userId: gradCappedId, graduationMonth: 5, graduationYear: 2024, skills: []},
          {userId: stuEduId, graduationMonth: 5, graduationYear: 2028, skills: []},
        ]),
    ],
    [
      NgoProfile as unknown as Record<string, unknown>,
      'findOne',
      () => makeQuery({organizationName: 'LearnBright Foundation'}),
    ],
    [
      Notification as unknown as Record<string, unknown>,
      'countDocuments',
      async (query: {recipientUserId?: unknown; category?: string}) => {
        assert.equal(query.category, 'promotional');
        return String(query.recipientUserId) === String(gradCappedId)
          ? PROMOTIONAL_NOTIFICATIONS_MAX_PER_24H
          : 0;
      },
    ],
    [
      Notification as unknown as Record<string, unknown>,
      'findOne',
      (query: {recipientUserId?: unknown; dedupeKey?: string}) => {
        const k = `${String(query.recipientUserId)}|${String(query.dedupeKey)}`;
        return makeQuery(dedupeSeen.has(k) ? {_id: new mongoose.Types.ObjectId()} : null);
      },
    ],
    [
      Notification as unknown as Record<string, unknown>,
      'create',
      async (doc: Record<string, unknown>) => {
        const k = `${String(doc.recipientUserId)}|${String(doc.dedupeKey)}`;
        if (dedupeSeen.has(k)) {
          const dupErr = new Error('E11000 duplicate key error') as Error & {code?: number};
          dupErr.code = 11000;
          throw dupErr;
        }
        dedupeSeen.add(k);
        const row = {...doc, _id: new mongoose.Types.ObjectId()};
        createdNotifications.push(row);
        return row;
      },
    ],
    [
      NotificationLog as unknown as Record<string, unknown>,
      'findOne',
      () => makeQuery(null),
    ],
    [
      NotificationLog as unknown as Record<string, unknown>,
      'create',
      async (doc: Record<string, unknown>) => ({...doc, _id: new mongoose.Types.ObjectId()}),
    ],
    [
      AuditLog as unknown as Record<string, unknown>,
      'create',
      async (doc: Record<string, unknown>) => {
        auditLogs.push(doc);
        return doc;
      },
    ],
  ]);

  try {
    // 1. Expired event sends zero notifications
    const expiredRes = await notifyStudentsMatchingEventSector(
      {
        _id: eventId,
        ngoUserId: ngoId,
        title: 'Expired Teaching Drive',
        sector: 'Education',
        applicantCategory: 'both',
        status: 'published',
        recruitmentStatus: 'open',
        location: 'Hyderabad',
        isRemote: false,
        startDate: new Date('2026-09-01T09:00:00Z'),
        endDate: new Date('2026-09-02T17:00:00Z'),
        registrationDeadline: new Date('2026-08-25T00:00:00Z'),
        save: async () => undefined,
      } as never,
      {now}
    );
    assert.equal(expiredRes.notifiedCount, 0);
    assert.equal(expiredRes.skippedReason, 'event_expired_or_closed');

    // 2. Non-students-only Education event notifies ONLY eligible uncapped graduate
    const liveEvent = {
      _id: eventId,
      ngoUserId: ngoId,
      title: 'Weekend Graduate Mentorship Camp',
      sector: 'Education',
      applicantCategory: 'non_students_only',
      status: 'published',
      recruitmentStatus: 'open',
      location: 'Hyderabad Community Center',
      eventCity: 'Hyderabad',
      isRemote: false,
      requiredSkills: ['Mentoring'],
      startDate: new Date('2026-11-14T09:00:00Z'), // Saturday
      endDate: new Date('2026-11-14T15:00:00Z'),
      registrationDeadline: new Date('2026-11-05T00:00:00Z'),
      interestNotificationsSentAt: null,
      save: async () => undefined,
    };
    const first = await notifyStudentsMatchingEventSector(liveEvent as never, {now});
    assert.equal(first.notifiedCount, 1);
    assert.equal(first.graduateNotifiedCount, 1);
    assert.equal(first.studentNotifiedCount, 0);
    assert.equal(first.skippedOptOutCount, 1);
    assert.equal(first.skippedIneligibleCount, 1); // stuEduId excluded from non_students_only
    assert.equal(first.skippedFrequencyCapCount, 1); // gradCappedId hit 24h promo cap

    assert.equal(createdNotifications.length, 1);
    assert.equal(String(createdNotifications[0].recipientUserId), String(gradEduId));
    assert.match(String(createdNotifications[0].title), /Graduates/i);
    assert.match(String(createdNotifications[0].message), /mentoring/i);
    assert.equal(
      (createdNotifications[0].metadata as Record<string, unknown>).kind,
      'graduate_education_campaign'
    );

    // 3. Re-running prevents duplicate notification
    const second = await notifyStudentsMatchingEventSector(liveEvent as never, {now});
    assert.equal(second.notifiedCount, 0);
    assert.equal(second.skippedDuplicateCount, 1);

    // 4. Match highlights helper checks location, skills, teaching subjects, and availability
    const hl = buildOpportunityMatchHighlights({
      sector: 'Education',
      locationText: 'Hyderabad',
      requiredSkills: ['Mentoring'],
      eventStartDate: new Date('2026-11-14T09:00:00Z'),
      pref: {
        homeCity: 'Hyderabad',
        preferredDays: ['saturday'],
        skills: ['Mentoring'],
        teachingPreferences: {subjects: ['English']},
      },
    });
    assert.ok(hl.length >= 3);
    assert.ok(auditLogs.some((l) => l.action === 'EVENT_SECTOR_NOTIFICATIONS_DISPATCHED'));
  } finally {
    restore();
  }
});

test('createNgoEvent and publishNgoEvent require explicit applicantCategory', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const draftId = new mongoose.Types.ObjectId();
  const start = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.now() + 41 * 24 * 60 * 60 * 1000).toISOString();
  const deadline = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const restore = stubModels([
    [
      Event as unknown as Record<string, unknown>,
      'findById',
      async () => ({
        _id: draftId,
        ngoUserId: ngoId,
        title: 'Legacy Draft Event',
        status: 'draft',
        sector: 'Education',
        sectorOtherDescription: null,
        applicantCategory: 'both',
        applicantCategoryDefaulted: true,
        isRemote: false,
        startDate: new Date(start),
        endDate: new Date(end),
        registrationDeadline: new Date(deadline),
        eventTimezone: 'Asia/Kolkata',
        maxVolunteers: 20,
        registeredCount: 0,
      }),
    ],
  ]);

  try {
    const resCreate = createMockRes();
    await createNgoEvent(
      {
        authUser: {_id: ngoId, role: 'ngo', status: 'approved'},
        body: {
          title: 'Community Literacy Drive',
          description: 'Teaching basic reading and writing skills.',
          category: 'Education',
          sector: 'Education',
          location: 'Hyderabad',
          isRemote: false,
          startDate: start,
          endDate: end,
          registrationDeadline: deadline,
          maxVolunteers: 20,
          creditAwardMode: 'per_event',
          creditsOffered: 10,
          maxCreditsPerEvent: 10,
          status: 'published',
          // applicantCategory intentionally omitted
        },
        ip: '127.0.0.1',
      } as never,
      resCreate as never
    );
    assert.equal(resCreate.getStatus(), 400);
    assert.equal(resCreate.getBody().code, 'APPLICANT_CATEGORY_REQUIRED');

    const resPublish = createMockRes();
    await publishNgoEvent(
      {
        authUser: {_id: ngoId, role: 'ngo', status: 'approved'},
        params: {eventId: String(draftId)},
        body: {},
        ip: '127.0.0.1',
      } as never,
      resPublish as never
    );
    assert.equal(resPublish.getStatus(), 400);
    assert.equal(resPublish.getBody().code, 'APPLICANT_CATEGORY_REQUIRED');
  } finally {
    restore();
  }
});

test('registerForEvent blocks ineligible graduate on students_only even if client spoofs educationClassification', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const gradId = new mongoose.Types.ObjectId();
  const stuId = new mongoose.Types.ObjectId();
  const pendingId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();

  let rejectedInc = 0;
  const auditActions: string[] = [];

  const restore = stubModels([
    [
      Event as unknown as Record<string, unknown>,
      'findById',
      async () => ({
        _id: eventId,
        ngoUserId: ngoId,
        title: 'Campus Only Drive',
        status: 'published',
        applicantCategory: 'students_only',
        applicantCategoryDefaulted: false,
        applicationScheduleMode: 'legacy',
        registrationDeadline: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        endDate: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
        maxVolunteers: 20,
        registeredCount: 0,
        eligibilityCriteria: {departments: [], yearsOfStudy: [], institutions: []},
        requiredSkills: [],
        requiredQualifications: [],
      }),
    ],
    [
      Event as unknown as Record<string, unknown>,
      'updateOne',
      async (_filter: unknown, update: {$inc?: {eligibilityRejectionCount?: number}}) => {
        rejectedInc += update.$inc?.eligibilityRejectionCount || 0;
        return {modifiedCount: 1};
      },
    ],
    [NgoProfile as unknown as Record<string, unknown>, 'findOne', () => makeQuery({organizationName: 'Campus NGO'})],
    [
      StudentProfile as unknown as Record<string, unknown>,
      'findOne',
      (q: {userId?: unknown}) => {
        if (String(q.userId) === String(gradId)) {
          return makeQuery({graduationMonth: 5, graduationYear: 2023});
        }
        if (String(q.userId) === String(pendingId)) {
          return makeQuery({graduationMonth: null, graduationYear: null});
        }
        return makeQuery({graduationMonth: 5, graduationYear: 2028});
      },
    ],
    [
      AuditLog as unknown as Record<string, unknown>,
      'create',
      async (doc: {action: string}) => {
        auditActions.push(doc.action);
        return doc;
      },
    ],
    [Registration as unknown as Record<string, unknown>, 'countDocuments', async () => 0],
    [Registration as unknown as Record<string, unknown>, 'findOne', () => makeQuery(null)],
  ]);

  try {
    // Graduate attempting bypass by spoofing educationClassification: 'student' in body
    const resGrad = createMockRes();
    await registerForEvent(
      {
        authUser: {_id: gradId, role: 'student', status: 'approved'},
        params: {eventId: String(eventId)},
        body: {educationClassification: 'student', motivationNote: 'Trying to apply'},
        ip: '127.0.0.1',
      } as never,
      resGrad as never
    );
    assert.equal(resGrad.getStatus(), 403);
    assert.equal(resGrad.getBody().code, 'APPLICANT_CATEGORY_INELIGIBLE');
    assert.equal(resGrad.getBody().eligibilityCode, 'STUDENTS_ONLY');
    assert.equal(resGrad.getBody().educationClassification, 'graduate');

    // Pending graduation info user blocked on restricted event
    const resPending = createMockRes();
    await registerForEvent(
      {
        authUser: {_id: pendingId, role: 'student', status: 'approved'},
        params: {eventId: String(eventId)},
        body: {},
        ip: '127.0.0.1',
      } as never,
      resPending as never
    );
    assert.equal(resPending.getStatus(), 403);
    assert.equal(resPending.getBody().eligibilityCode, 'GRADUATION_INFO_REQUIRED');
    assert.equal(rejectedInc, 2);
    assert.deepEqual(auditActions, ['EVENT_ELIGIBILITY_REJECTED', 'EVENT_ELIGIBILITY_REJECTED']);
  } finally {
    restore();
  }
});

test('NGO event registrations filter supports non_students alias and includes self-declared teaching prefs without private docs', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const stuId = new mongoose.Types.ObjectId();
  const gradId = new mongoose.Types.ObjectId();

  const restore = stubModels([
    [Event as unknown as Record<string, unknown>, 'findById', () => makeQuery({_id: eventId, ngoUserId: ngoId})],
    [
      Registration as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: stuId, status: 'pending', registeredAt: new Date()},
          {_id: new mongoose.Types.ObjectId(), eventId, studentUserId: gradId, status: 'pending', registeredAt: new Date()},
        ]),
    ],
    [
      StudentProfile as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {userId: stuId, fullName: 'Asha Student', institution: 'ABC', department: 'CSE', yearOfStudy: '3rd', skills: ['Teaching'], bio: '', totalCredits: 5, graduationMonth: 5, graduationYear: 2028},
          {userId: gradId, fullName: 'Ravi Graduate', institution: 'ABC', department: 'ECE', yearOfStudy: 'Alumni', skills: ['English'], bio: '', totalCredits: 20, graduationMonth: 5, graduationYear: 2023},
        ]),
    ],
    [
      User as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {_id: stuId, uniquePlatformId: 'VOL-STU-2026-0001'},
          {_id: gradId, uniquePlatformId: 'VOL-STU-2026-0002'},
        ]),
    ],
    [
      StudentPreference as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {
            studentUserId: gradId,
            interestedSectors: ['Education'],
            teachingPreferences: {
              subjects: ['English', 'Computer literacy'],
              classGroups: ['Secondary classes (6–10)'],
              experienceLevel: 'experienced',
              preferredLanguages: ['English'],
            },
          },
        ]),
    ],
  ]);

  try {
    const res = createMockRes();
    await listNgoEventRegistrations(
      {
        authUser: {_id: ngoId, role: 'ngo', status: 'approved'},
        params: {eventId: String(eventId)},
        query: {classification: 'non_students'},
      } as never,
      res as never
    );
    assert.equal(res.getStatus(), 200);
    const body = res.getBody() as {
      registrations: Array<{volunteer: {fullName: string; educationClassification: string; teachingPreferences?: {subjects: string[]; selfDeclared: boolean}; aadhaarNumber?: unknown}}>;
      classificationCounts: {student: number; graduate: number};
    };
    assert.equal(body.classificationCounts.student, 1);
    assert.equal(body.classificationCounts.graduate, 1);
    assert.equal(body.registrations.length, 1);
    assert.equal(body.registrations[0].volunteer.fullName, 'Ravi Graduate');
    assert.equal(body.registrations[0].volunteer.educationClassification, 'graduate');
    assert.equal(body.registrations[0].volunteer.teachingPreferences?.selfDeclared, true);
    assert.equal(body.registrations[0].volunteer.aadhaarNumber, undefined);
  } finally {
    restore();
  }
});

test('CommunityProgramme enforces applicantCategory on submit, listing, apply, and graduate notifications', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const progId = new mongoose.Types.ObjectId();
  const gradId = new mongoose.Types.ObjectId();
  const stuId = new mongoose.Types.ObjectId();
  const now = new Date('2026-10-15T10:00:00.000Z');
  let progRejected = 0;

  const sampleProg = {
    _id: progId,
    programmeCode: 'VOL-PRG-2026-ABC123',
    ngoUserId: ngoId,
    name: 'Weekend English Coaching',
    description: 'Ongoing coaching programme for graduates.',
    sector: 'Education',
    applicantCategory: 'non_students_only',
    applicantCategoryDefaulted: false,
    location: {district: 'Hyderabad', state: 'Telangana'},
    schedule: {
      startDate: new Date('2026-10-01'),
      endDate: new Date('2027-02-01'),
      recurringDays: ['saturday'],
      startTime: '09:30',
      endTime: '11:30',
      sessionDurationMinutes: 120,
      timezone: 'Asia/Kolkata',
    },
    requirements: {volunteersRequired: 5, skillsRequired: ['English']},
    status: 'active',
  };

  const restore = stubModels([
    [CommunityProgramme as unknown as Record<string, unknown>, 'findById', () => makeQuery(sampleProg)],
    [CommunityProgramme as unknown as Record<string, unknown>, 'find', () => makeQuery([sampleProg])],
    [
      CommunityProgramme as unknown as Record<string, unknown>,
      'updateOne',
      async (_f: unknown, u: {$inc?: {eligibilityRejectionCount?: number}}) => {
        progRejected += u.$inc?.eligibilityRejectionCount || 0;
        return {modifiedCount: 1};
      },
    ],
    [NgoProfile as unknown as Record<string, unknown>, 'find', () => makeQuery([{userId: ngoId, organizationName: 'EduAid'}])],
    [StudentPreference as unknown as Record<string, unknown>, 'findOne', () => makeQuery({interestedSectors: ['Education']})],
    [
      StudentPreference as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {studentUserId: gradId, interestedSectors: ['Education'], notificationPreferences: {opportunityNotificationsEnabled: true}},
          {studentUserId: stuId, interestedSectors: ['Education'], notificationPreferences: {opportunityNotificationsEnabled: true}},
        ]),
    ],
    [
      StudentProfile as unknown as Record<string, unknown>,
      'findOne',
      (q: {userId?: unknown}) =>
        makeQuery(
          String(q.userId) === String(stuId)
            ? {graduationMonth: 5, graduationYear: 2028, skills: ['English']}
            : {graduationMonth: 5, graduationYear: 2024, skills: ['English']}
        ),
    ],
    [
      StudentProfile as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {userId: gradId, graduationMonth: 5, graduationYear: 2024, skills: ['English']},
          {userId: stuId, graduationMonth: 5, graduationYear: 2028, skills: ['English']},
        ]),
    ],
    [User as unknown as Record<string, unknown>, 'find', () => makeQuery([{_id: gradId, email: 'g@x.com'}, {_id: stuId, email: 's@x.com'}])],
    [ProgrammeApplication as unknown as Record<string, unknown>, 'find', () => makeQuery([])],
    [ProgrammeApplication as unknown as Record<string, unknown>, 'findOne', () => makeQuery(null)],
    [Notification as unknown as Record<string, unknown>, 'countDocuments', async () => 0],
    [Notification as unknown as Record<string, unknown>, 'findOne', () => makeQuery(null)],
    [Notification as unknown as Record<string, unknown>, 'create', async (doc: Record<string, unknown>) => ({...doc, _id: new mongoose.Types.ObjectId()})],
    [NotificationLog as unknown as Record<string, unknown>, 'findOne', () => makeQuery(null)],
    [NotificationLog as unknown as Record<string, unknown>, 'create', async (doc: Record<string, unknown>) => ({...doc, _id: new mongoose.Types.ObjectId()})],
    [AuditLog as unknown as Record<string, unknown>, 'create', async (doc: unknown) => doc],
  ]);

  try {
    // 1. Submitting programme without applicantCategory returns 400
    const resCreate = createMockRes();
    await createNgoProgramme(
      {
        authUser: {_id: ngoId, role: 'ngo', status: 'approved'},
        body: {
          name: 'Test Prog',
          description: 'Description long enough for validation.',
          sector: 'Environment',
          district: 'Pune',
          state: 'Maharashtra',
          coordinatorName: 'Meera',
          startDate: '2026-11-01',
          endDate: '2026-12-30',
          recurringDays: ['sunday'],
          startTime: '09:00',
          endTime: '11:00',
          status: 'pending_review',
        },
      } as never,
      resCreate as never
    );
    assert.equal(resCreate.getStatus(), 400);
    assert.equal(resCreate.getBody().code, 'APPLICANT_CATEGORY_REQUIRED');

    // 2. listStudentProgrammes exposes myEligibility cleanly
    const resList = createMockRes();
    await listStudentProgrammes({authUser: {_id: stuId, role: 'student', status: 'approved'}} as never, resList as never);
    assert.equal(resList.getStatus(), 200);
    const listBody = resList.getBody() as {programmes: Array<{myEligibility: {eligible: boolean; code: string}}>};
    assert.equal(listBody.programmes[0].myEligibility.eligible, false);
    assert.equal(listBody.programmes[0].myEligibility.code, 'NON_STUDENTS_ONLY');

    // 3. applyToProgramme rejects student with 403
    const resApply = createMockRes();
    await applyToProgramme(
      {
        authUser: {_id: stuId, role: 'student', status: 'approved'},
        params: {programmeId: String(progId)},
        body: {educationClassification: 'graduate'}, // spoofed
        ip: '127.0.0.1',
      } as never,
      resApply as never
    );
    assert.equal(resApply.getStatus(), 403);
    assert.equal(resApply.getBody().code, 'APPLICANT_CATEGORY_INELIGIBLE');
    assert.equal(progRejected, 1);

    // 4. notifyStudentsMatchingProgramme only notifies eligible graduate
    const notifRes = await notifyStudentsMatchingProgramme(sampleProg as never, 'EduAid', now);
    assert.equal(notifRes.notifiedCount, 1);
    assert.equal(notifRes.graduateNotifiedCount, 1);
    assert.equal(notifRes.skippedIneligible, 1);
  } finally {
    restore();
  }
});

test('Admin analytics aggregates real Education graduate engagement, applicant categories, and eligibility rejections', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const stuId = new mongoose.Types.ObjectId();
  const gradId = new mongoose.Types.ObjectId();
  const evEduId = new mongoose.Types.ObjectId();
  const evLegacyId = new mongoose.Types.ObjectId();
  const progId = new mongoose.Types.ObjectId();

  const restore = stubModels([
    [
      StudentProfile as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {userId: stuId, graduationMonth: 5, graduationYear: 2028, graduationReviewStatus: 'none'},
          {userId: gradId, graduationMonth: 5, graduationYear: 2023, graduationReviewStatus: 'none'},
        ]),
    ],
    [
      StudentPreference as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {studentUserId: stuId, interestedSectors: ['Education']},
          {studentUserId: gradId, interestedSectors: ['Education', 'Environment']},
        ]),
    ],
    [
      Event as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {
            _id: evEduId,
            ngoUserId: ngoId,
            title: 'Edu Grad Drive',
            sector: 'Education',
            applicantCategory: 'non_students_only',
            applicantCategoryDefaulted: false,
            eligibilityRejectionCount: 3,
            status: 'published',
            registeredCount: 2,
            maxVolunteers: 10,
            registrationDeadline: new Date(Date.now() + 86400000),
            startDate: new Date(Date.now() + 86400000 * 5),
            endDate: new Date(Date.now() + 86400000 * 6),
          },
          {
            _id: evLegacyId,
            ngoUserId: ngoId,
            title: 'Legacy Event',
            sector: 'Environment',
            applicantCategory: undefined,
            applicantCategoryDefaulted: undefined,
            eligibilityRejectionCount: 0,
            status: 'published',
            registeredCount: 1,
            maxVolunteers: 10,
            registrationDeadline: new Date(Date.now() + 86400000),
            startDate: new Date(Date.now() + 86400000 * 5),
            endDate: new Date(Date.now() + 86400000 * 6),
          },
        ]),
    ],
    [
      CommunityProgramme as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {
            _id: progId,
            sector: 'Education',
            applicantCategory: 'both',
            applicantCategoryDefaulted: false,
            eligibilityRejectionCount: 1,
            status: 'completed',
            totalVerifiedHours: 14.5,
            approvedVolunteerCount: 2,
          },
        ]),
    ],
    [
      Registration as unknown as Record<string, unknown>,
      'find',
      () => makeQuery([{eventId: evEduId, studentUserId: gradId, status: 'approved'}]),
    ],
    [
      ProgrammeApplication as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {programmeId: progId, studentUserId: stuId, status: 'approved', totalVerifiedHours: 6},
          {programmeId: progId, studentUserId: gradId, status: 'approved', totalVerifiedHours: 8.5},
        ]),
    ],
    [
      Attendance as unknown as Record<string, unknown>,
      'find',
      () => makeQuery([{eventId: evEduId, studentUserId: gradId, status: 'verified'}]),
    ],
    [
      Notification as unknown as Record<string, unknown>,
      'find',
      () =>
        makeQuery([
          {emailSent: true, emailError: null, metadata: {sector: 'Education', recipientClassification: 'graduate'}},
          {emailSent: false, emailError: 'SMTP down', metadata: {sector: 'Education', recipientClassification: 'student'}},
        ]),
    ],
    [NgoProfile as unknown as Record<string, unknown>, 'find', () => makeQuery([{userId: ngoId, organizationName: 'EduAid'}])],
    [NotificationLog as unknown as Record<string, unknown>, 'aggregate', async () => [{_id: 'sent', count: 1}]],
    [AuditLog as unknown as Record<string, unknown>, 'find', () => makeQuery([])],
    [AutomationJobState as unknown as Record<string, unknown>, 'findOne', () => makeQuery(null)],
  ]);

  try {
    const res = createMockRes();
    await getAdminSmartRecruitmentAnalytics({query: {}} as never, res as never);
    assert.equal(res.getStatus(), 200);
    const body = res.getBody() as {
      educationEngagement: Record<string, number>;
      applicantCategoryBreakdown: {
        events: Record<string, number>;
        programmes: Record<string, number>;
      };
      eligibilityRejections: Record<string, number>;
    };
    assert.equal(body.educationEngagement.interestedStudents, 1);
    assert.equal(body.educationEngagement.interestedGraduates, 1);
    assert.equal(body.educationEngagement.notificationsSent, 2);
    assert.equal(body.educationEngagement.notificationsDelivered, 1);
    assert.equal(body.educationEngagement.notificationsFailed, 1);
    assert.equal(body.educationEngagement.graduateNotificationsSent, 1);
    assert.equal(body.educationEngagement.educationGraduateApplications, 2);
    assert.equal(body.educationEngagement.educationStudentApplications, 1);
    assert.equal(body.educationEngagement.attendedGraduateCount, 1);
    assert.equal(body.educationEngagement.completedProgrammes, 1);
    assert.equal(body.educationEngagement.totalVerifiedProgrammeHours, 14.5);

    assert.equal(body.applicantCategoryBreakdown.events.non_students_only, 1);
    assert.equal(body.applicantCategoryBreakdown.events.both, 1);
    assert.equal(body.applicantCategoryBreakdown.events.legacyDefaulted, 1);
    assert.equal(body.applicantCategoryBreakdown.programmes.both, 1);

    assert.equal(body.eligibilityRejections.events, 3);
    assert.equal(body.eligibilityRejections.programmes, 1);
    assert.equal(body.eligibilityRejections.total, 4);
  } finally {
    restore();
  }
});
