import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import mongoose from 'mongoose';
import type {Response} from 'express';

import {
  createNgoEvent,
  listNgoEventRegistrations,
  publishNgoEvent,
  registerForEvent,
  updateNgoEvent,
} from '../backend/controllers/eventController.ts';
import {updateStudentProfile} from '../backend/controllers/studentController.ts';
import {updateStudentPreferences} from '../backend/controllers/engagementController.ts';
import {
  getAdminSmartRecruitmentAnalytics,
  listAdminStudentClassifications,
  reviewAdminStudentClassification,
  updateAdminEventSector,
} from '../backend/controllers/smartRecruitmentAdminController.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {AutomationJobState} from '../backend/models/AutomationJobState.ts';
import {Event} from '../backend/models/Event.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {runDailyGraduationClassificationJob} from '../backend/services/graduationClassificationService.ts';
import {notifyStudentsMatchingEventSector} from '../backend/services/sectorNotificationService.ts';
import {
  computeEducationClassification,
  formatGraduationLabel,
  getGraduationTransitionDateLabel,
  validateGraduationInput,
} from '../backend/utils/graduationClassification.ts';
import {buildRegistrationNotice} from '../backend/utils/registrationMessages.ts';
import {
  VOLUNTEERING_SECTORS,
  validateEventSectorInput,
  validateStudentInterestsInput,
} from '../backend/utils/volunteeringSectors.ts';

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return {
    res,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
  };
}

function chain<T>(value: T) {
  const q: any = {
    select: () => q,
    sort: () => q,
    limit: () => q,
    skip: () => q,
    lean: async () => value,
    then: (resolve: any, reject: any) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

const origPatchers: Array<() => void> = [];
function stub(obj: any, key: string, impl: any) {
  const prev = obj[key];
  obj[key] = impl;
  origPatchers.push(() => {
    obj[key] = prev;
  });
}

afterEach(() => {
  while (origPatchers.length > 0) {
    origPatchers.pop()?.();
  }
});

describe('1. Graduation Month/Year & Timezone Classification Rules', () => {
  it('validates month (1-12), 4-digit year, paired inputs, and allows past years', () => {
    assert.equal(validateGraduationInput(0, 2028).ok, false);
    assert.equal(validateGraduationInput(13, 2028).ok, false);
    assert.equal(validateGraduationInput(5, 1800).ok, false);
    assert.equal(validateGraduationInput(5, '28').ok, false);
    assert.equal(validateGraduationInput(5, null).ok, false);
    assert.equal(validateGraduationInput(null, 2028).ok, false);
    assert.equal(validateGraduationInput(null, null, {required: true}).ok, false);
    assert.equal(validateGraduationInput(null, null, {required: false}).ok, true);

    const past = validateGraduationInput(6, 2020);
    assert.equal(past.ok, true);
    assert.equal(past.graduationMonth, 6);
    assert.equal(past.graduationYear, 2020);
    assert.equal(formatGraduationLabel(5, 2028), 'May 2028');
    assert.equal(getGraduationTransitionDateLabel(5, 2028), 'June 1, 2028');
    assert.equal(getGraduationTransitionDateLabel(12, 2027), 'January 1, 2028');
  });

  it('keeps student status through entire graduation month and flips on 1st of next month in platform timezone', () => {
    // May 2028 graduation in Asia/Kolkata (UTC+5:30):
    // 2028-05-31T18:29:59Z === 2028-05-31 23:59:59 IST -> student
    assert.equal(
      computeEducationClassification(5, 2028, new Date('2028-05-31T18:29:59Z'), 'Asia/Kolkata'),
      'student'
    );
    // 2028-05-31T18:30:00Z === 2028-06-01 00:00:00 IST -> graduate
    assert.equal(
      computeEducationClassification(5, 2028, new Date('2028-05-31T18:30:00Z'), 'Asia/Kolkata'),
      'graduate'
    );

    // Jan 2027 graduation in Asia/Kolkata
    assert.equal(
      computeEducationClassification(1, 2027, new Date('2027-01-31T18:29:59Z'), 'Asia/Kolkata'),
      'student'
    );
    assert.equal(
      computeEducationClassification(1, 2027, new Date('2027-01-31T18:30:00Z'), 'Asia/Kolkata'),
      'graduate'
    );

    // Dec 2027 graduation -> Jan 1, 2028 IST
    assert.equal(
      computeEducationClassification(12, 2027, new Date('2027-12-31T18:29:59Z'), 'Asia/Kolkata'),
      'student'
    );
    assert.equal(
      computeEducationClassification(12, 2027, new Date('2027-12-31T18:30:00Z'), 'Asia/Kolkata'),
      'graduate'
    );

    // Missing graduation info -> pending_graduation_info
    assert.equal(computeEducationClassification(null, 2028), 'pending_graduation_info');
    assert.equal(computeEducationClassification(5, null), 'pending_graduation_info');
  });

  it('runs daily graduation scheduler idempotently and handles missing info without deleting records', async () => {
    const gradId = new mongoose.Types.ObjectId();
    const stuId = new mongoose.Types.ObjectId();
    const missingId = new mongoose.Types.ObjectId();
    const rows = [
      {
        _id: new mongoose.Types.ObjectId(),
        userId: gradId,
        graduationMonth: 1,
        graduationYear: 2025,
        educationClassification: 'student',
      },
      {
        _id: new mongoose.Types.ObjectId(),
        userId: stuId,
        graduationMonth: 5,
        graduationYear: 2028,
        educationClassification: 'student',
      },
      {
        _id: new mongoose.Types.ObjectId(),
        userId: missingId,
        graduationMonth: null,
        graduationYear: null,
        educationClassification: 'pending_graduation_info',
      },
    ];
    const updates: any[] = [];
    const audits: any[] = [];

    stub(AutomationJobState, 'findOne', async () => ({
      jobKey: 'graduation_classification_daily',
      lockedBy: null,
      consecutiveFailures: 0,
      history: [],
      save: async function () {
        return this;
      },
    }));
    stub(AutomationJobState, 'updateOne', async () => ({acknowledged: true}));
    stub(AutomationJobState, 'findOneAndUpdate', async () => ({jobKey: 'graduation_classification_daily'}));
    stub(StudentProfile, 'find', () => ({
      select: () => ({
        lean: () => ({
          cursor: async function* () {
            for (const r of rows) yield r;
          },
        }),
      }),
    }));
    stub(StudentProfile, 'updateOne', async (filter: any, update: any) => {
      updates.push({filter, update});
      const target = rows.find((r) => String(r._id) === String(filter._id));
      if (target) target.educationClassification = update.$set.educationClassification;
      return {modifiedCount: 1};
    });
    stub(AuditLog, 'create', async (doc: any) => {
      audits.push(doc);
      return doc;
    });

    const first = await runDailyGraduationClassificationJob({
      now: new Date('2026-12-30T00:00:00Z'),
      timezone: 'Asia/Kolkata',
      triggerSource: 'admin_manual',
      force: true,
    });
    assert.equal(first.acquired, true);
    assert.equal(first.summary.scannedCount, 3);
    assert.equal(first.summary.updatedCount, 1);
    assert.equal(first.summary.transitionedToGraduateCount, 1);
    assert.equal(first.summary.pendingInfoCount, 1);
    assert.equal(updates.length, 1);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'STUDENT_GRADUATION_CLASSIFICATION_CHANGED');

    // Second run is 100% idempotent -> 0 updates
    const second = await runDailyGraduationClassificationJob({
      now: new Date('2026-12-30T01:00:00Z'),
      timezone: 'Asia/Kolkata',
      triggerSource: 'admin_manual',
      force: true,
    });
    assert.equal(second.summary.updatedCount, 0);
    assert.equal(updates.length, 1);
  });
});

describe('2. Shared 11-Sector Classification & Interest Validation', () => {
  it('enforces exact 11 predefined sectors, rejects free text, and requires Other description', () => {
    assert.deepEqual([...VOLUNTEERING_SECTORS], [
      'Healthcare',
      'Education',
      'Environment',
      'Animal Welfare',
      'Women Empowerment',
      'Community Development',
      'Disaster Relief',
      'Technology',
      'Sports',
      'Arts and Culture',
      'Other',
    ]);

    assert.equal(validateEventSectorInput('', '', {required: true}).ok, false);
    assert.equal(validateEventSectorInput('RandomSector', '', {required: true}).ok, false);
    assert.equal(validateEventSectorInput('Other', '', {required: true}).ok, false);
    assert.equal(validateEventSectorInput('Other', 'ab', {required: true}).ok, false);

    const other = validateEventSectorInput('Other', 'Traffic Safety Awareness', {
      required: true,
    });
    assert.equal(other.ok, true);
    assert.equal(other.sector, 'Other');
    assert.equal(other.sectorOtherDescription, 'Traffic Safety Awareness');

    // Student interests reject arbitrary strings and deduplicate valid selections
    assert.equal(validateStudentInterestsInput(['Healthcare', 'Unknown']).ok, false);
    const dedup = validateStudentInterestsInput(['Environment', 'Healthcare', 'Environment']);
    assert.equal(dedup.ok, true);
    assert.deepEqual(dedup.interests, ['Healthcare', 'Environment']);
    assert.deepEqual(validateStudentInterestsInput([]).interests, []);
  });
});

describe('3. Friendly Registration Notices (Capacity Full, Closed, Waitlist)', () => {
  it('produces exact required title and copy for capacity full and deadline closed', () => {
    const full = buildRegistrationNotice({
      code: 'EVENT_FULL',
      eventTitle: 'River Cleanup Drive',
      ngoName: 'Green Hope Foundation',
    });
    assert.equal(full.title, 'Thank You for Your Interest!');
    assert.match(full.message, /River Cleanup Drive/);
    assert.match(full.message, /Green Hope Foundation/);
    assert.match(full.message, /all available volunteer slots have now been filled/i);

    const closed = buildRegistrationNotice({
      code: 'APPLICATIONS_CLOSED',
      eventTitle: 'Blood Donation Camp',
      ngoName: 'Green Hope Foundation',
    });
    assert.equal(closed.title, 'Registration Closed');
    assert.match(closed.message, /Blood Donation Camp/);
    assert.match(closed.message, /registration deadline for this event has now passed/i);
  });

  it('returns friendly notices from registerForEvent for full, waitlist-open, and closed events', async () => {
    const ngoId = new mongoose.Types.ObjectId();
    const studentId = new mongoose.Types.ObjectId();
    const evId = new mongoose.Types.ObjectId();

    stub(NgoProfile, 'findOne', () => chain({organizationName: 'Green Hope Foundation'}));
    stub(Registration, 'countDocuments', async () => 1);
    stub(Registration, 'findOne', async () => null);
    stub(AuditLog, 'create', async () => ({}));
    stub(Notification, 'create', async (doc: any) => ({_id: new mongoose.Types.ObjectId(), ...doc}));

    const baseEvent = {
      _id: evId,
      ngoUserId: ngoId,
      title: 'Food Relief Drive',
      status: 'published',
      applicationScheduleMode: 'enforced',
      applicationOpenAt: new Date(Date.now() - 86400000),
      applicationCloseAt: new Date(Date.now() + 10 * 86400000),
      registrationDeadline: new Date(Date.now() + 10 * 86400000),
      startDate: new Date(Date.now() + 20 * 86400000),
      endDate: new Date(Date.now() + 21 * 86400000),
      maxVolunteers: 1,
      overflowBuffer: 0,
      registeredCount: 1,
      waitlistEnabled: false,
      eligibilityCriteria: {departments: [], yearsOfStudy: [], institutions: []},
      requiredQualifications: [],
      save: async () => undefined,
    };

    // Full without waitlist
    stub(Event, 'findById', async () => ({...baseEvent}));
    const fullMock = createMockRes();
    await registerForEvent(
      {params: {eventId: String(evId)}, body: {}, authUser: {_id: studentId, role: 'student'}} as any,
      fullMock.res
    );
    assert.equal(fullMock.statusCode, 409);
    assert.equal(fullMock.body.registrationNotice.title, 'Thank You for Your Interest!');
    assert.match(fullMock.body.registrationNotice.message, /Food Relief Drive/);
    assert.match(fullMock.body.registrationNotice.message, /Green Hope Foundation/);

    // Full WITH waitlist -> offers Join Waitlist
    stub(Event, 'findById', async () => ({...baseEvent, waitlistEnabled: true}));
    const wlMock = createMockRes();
    await registerForEvent(
      {params: {eventId: String(evId)}, body: {}, authUser: {_id: studentId, role: 'student'}} as any,
      wlMock.res
    );
    assert.equal(wlMock.statusCode, 409);
    assert.equal(wlMock.body.registrationNotice.code, 'WAITLIST_AVAILABLE');
    assert.equal(wlMock.body.waitlistAvailable, true);

    // Closed deadline
    stub(Event, 'findById', async () => ({
      ...baseEvent,
      registeredCount: 0,
      applicationCloseAt: new Date(Date.now() - 86400000),
      registrationDeadline: new Date(Date.now() - 86400000),
    }));
    const closedMock = createMockRes();
    await registerForEvent(
      {params: {eventId: String(evId)}, body: {}, authUser: {_id: studentId, role: 'student'}} as any,
      closedMock.res
    );
    assert.equal(closedMock.statusCode, 400);
    assert.equal(closedMock.body.registrationNotice.title, 'Registration Closed');
    assert.match(closedMock.body.registrationNotice.message, /Green Hope Foundation/);
  });
});

describe('4. Sector Notifications, Deduplication & Opt-Out Enforcement', () => {
  it('notifies only matching opted-in approved students, skips opt-outs, and deduplicates across retries/edits', async () => {
    const ngoId = new mongoose.Types.ObjectId();
    const healthStu = new mongoose.Types.ObjectId();
    const optOutStu = new mongoose.Types.ObjectId();
    const envStu = new mongoose.Types.ObjectId();
    const evId = new mongoose.Types.ObjectId();

    const seenDedupeKeys = new Set<string>();
    const createdNotifs: Array<{recipient: string; dedupeKey: string}> = [];

    stub(NgoProfile, 'findOne', () => chain({organizationName: 'Care India Trust'}));
    stub(AuditLog, 'create', async () => ({}));
    stub(NotificationLog, 'create', async (doc: any) => doc);
    stub(Notification, 'create', async (doc: any) => {
      if (doc.dedupeKey && seenDedupeKeys.has(doc.dedupeKey)) {
        const err: any = new Error('Duplicate key');
        err.code = 11000;
        throw err;
      }
      if (doc.dedupeKey) seenDedupeKeys.add(doc.dedupeKey);
      createdNotifs.push({
        recipient: String(doc.recipientUserId),
        dedupeKey: doc.dedupeKey,
      });
      return {_id: new mongoose.Types.ObjectId(), ...doc};
    });

    const allPrefs = [
      {
        studentUserId: healthStu,
        interestedSectors: ['Healthcare'],
        notificationPreferences: {opportunityNotificationsEnabled: true, pausePromotional: false},
      },
      {
        studentUserId: optOutStu,
        interestedSectors: ['Healthcare'],
        notificationPreferences: {opportunityNotificationsEnabled: false, pausePromotional: false},
      },
      {
        studentUserId: envStu,
        interestedSectors: ['Environment'],
        notificationPreferences: {opportunityNotificationsEnabled: true, pausePromotional: false},
      },
    ];

    stub(StudentPreference, 'find', (filter: any) => {
      const target = filter.interestedSectors;
      return chain(allPrefs.filter((p) => p.interestedSectors.includes(target)));
    });
    stub(StudentPreference, 'findOne', () => chain(null));
    stub(User, 'find', () =>
      chain([
        {_id: healthStu, email: 'h@test.com'},
        {_id: optOutStu, email: 'o@test.com'},
        {_id: envStu, email: 'e@test.com'},
      ])
    );
    stub(StudentProfile, 'find', () =>
      chain([
        {userId: healthStu, graduationMonth: 5, graduationYear: 2028, skills: []},
        {userId: optOutStu, graduationMonth: 5, graduationYear: 2028, skills: []},
        {userId: envStu, graduationMonth: 5, graduationYear: 2028, skills: []},
      ])
    );
    stub(Notification, 'countDocuments', async () => 0);

    const eventObj: any = {
      _id: evId,
      ngoUserId: ngoId,
      title: 'Rural Health Screening',
      sector: 'Healthcare',
      sectorOtherDescription: null,
      status: 'published',
      isRemote: false,
      location: 'Hyderabad',
      startDate: new Date(Date.now() + 30 * 86400000),
      interestNotificationsSentAt: null,
      save: async () => undefined,
    };

    const run1 = await notifyStudentsMatchingEventSector(eventObj, {reason: 'event_published'});
    assert.equal(run1.matchedStudents, 2);
    assert.equal(run1.notifiedCount, 1);
    assert.equal(run1.skippedOptOutCount, 1);
    assert.equal(createdNotifs.length, 1);
    assert.equal(createdNotifs[0].recipient, String(healthStu));

    // Retry -> 0 new notifications (deduped)
    const run2 = await notifyStudentsMatchingEventSector(eventObj, {reason: 'event_published'});
    assert.equal(run2.notifiedCount, 0);
    assert.equal(run2.skippedDuplicateCount, 1);

    // Sector changed to Environment -> notifies ONLY Environment student
    eventObj.sector = 'Environment';
    const run3 = await notifyStudentsMatchingEventSector(eventObj, {reason: 'sector_updated'});
    assert.equal(run3.notifiedCount, 1);
    assert.equal(createdNotifs.length, 2);
    assert.equal(createdNotifs[1].recipient, String(envStu));
  });

  it('rejects NGO publishing without a sector or with arbitrary free text', async () => {
    const ngoId = new mongoose.Types.ObjectId();
    const start = new Date(Date.now() + 35 * 86400000).toISOString();
    const end = new Date(Date.now() + 36 * 86400000).toISOString();
    const deadline = new Date(Date.now() + 20 * 86400000).toISOString();

    const missingRes = createMockRes();
    await createNgoEvent(
      {
        authUser: {_id: ngoId, role: 'ngo'},
        body: {
          title: 'Missing Sector Test',
          description: 'Event description with enough length for validation.',
          category: 'Education',
          location: 'Pune',
          isRemote: false,
          startDate: start,
          endDate: end,
          registrationDeadline: deadline,
          maxVolunteers: 10,
          creditAwardMode: 'per_event',
          creditsOffered: 5,
          maxCreditsPerEvent: 5,
          status: 'published',
        },
      } as any,
      missingRes.res
    );
    assert.equal(missingRes.statusCode, 400);
    assert.equal(missingRes.body.code, 'INVALID_EVENT_SECTOR');

    // Existing draft missing sector cannot be published
    const draftId = new mongoose.Types.ObjectId();
    stub(Event, 'findById', async () => ({
      _id: draftId,
      ngoUserId: ngoId,
      title: 'Draft Without Sector',
      status: 'draft',
      sector: null,
      sectorOtherDescription: null,
      startDate: new Date(start),
      endDate: new Date(end),
      registrationDeadline: new Date(deadline),
    }));
    const pubRes = createMockRes();
    await publishNgoEvent(
      {authUser: {_id: ngoId, role: 'ngo'}, params: {eventId: String(draftId)}, body: {}} as any,
      pubRes.res
    );
    assert.equal(pubRes.statusCode, 400);
    assert.equal(pubRes.body.code, 'EVENT_SECTOR_REQUIRED');
  });
});

describe('5. Self-Service Security, NGO Applicant Filtering & Admin Monitoring', () => {
  it('blocks student from forging educationClassification and flags post-verification changes for admin review', async () => {
    const stuId = new mongoose.Types.ObjectId();
    const forgeRes = createMockRes();
    await updateStudentProfile(
      {
        authUser: {_id: stuId, role: 'student', status: 'approved'},
        body: {educationClassification: 'graduate'},
      } as any,
      forgeRes.res
    );
    assert.equal(forgeRes.statusCode, 400);

    const profileDoc: any = {
      userId: stuId,
      phone: '9999999999',
      department: 'CS',
      yearOfStudy: '3rd Year',
      skills: [],
      bio: '',
      collegeVerificationStatus: 'verified',
      graduationMonth: 5,
      graduationYear: 2028,
      educationClassification: 'student',
      graduationReviewStatus: 'none',
      graduationChangeHistory: [],
      validate: async () => undefined,
      save: async () => undefined,
    };
    stub(StudentProfile, 'findOne', () => ({
      select: () => ({lean: async () => profileDoc}),
      then: (resolve: any, reject: any) => Promise.resolve(profileDoc).then(resolve, reject),
    }));
    stub(AuditLog, 'create', async () => ({}));

    const updRes = createMockRes();
    await updateStudentProfile(
      {
        authUser: {_id: stuId, role: 'student', status: 'approved'},
        body: {graduationMonth: 7, graduationYear: 2028},
        ip: '127.0.0.1',
      } as any,
      updRes.res
    );
    assert.equal(updRes.statusCode, 200);
    assert.equal(profileDoc.graduationMonth, 7);
    assert.equal(profileDoc.graduationReviewStatus, 'pending_review');
    assert.equal(profileDoc.graduationChangeHistory.length, 1);

    // Preferences rejects invalid sector
    stub(StudentPreference, 'findOne', async () => new StudentPreference({studentUserId: stuId}));
    const badPref = createMockRes();
    await updateStudentPreferences(
      {authUser: {_id: stuId, role: 'student'}, body: {interestedSectors: ['FakeSector']}} as any,
      badPref.res
    );
    assert.equal(badPref.statusCode, 400);
    assert.equal(badPref.body.code, 'INVALID_INTERESTED_SECTORS');
  });

  it('filters NGO event applicants by education classification without exposing private documents', async () => {
    const ngoId = new mongoose.Types.ObjectId();
    const evId = new mongoose.Types.ObjectId();
    const s1 = new mongoose.Types.ObjectId();
    const s2 = new mongoose.Types.ObjectId();

    stub(Event, 'findById', async () => ({_id: evId, ngoUserId: ngoId, title: 'Drive'}));
    stub(Registration, 'find', () =>
      chain([
        {_id: new mongoose.Types.ObjectId(), eventId: evId, studentUserId: s1, status: 'approved'},
        {_id: new mongoose.Types.ObjectId(), eventId: evId, studentUserId: s2, status: 'pending'},
      ])
    );
    stub(StudentProfile, 'find', () =>
      chain([
        {
          userId: s1,
          fullName: 'Grad One',
          institution: 'College A',
          department: 'IT',
          yearOfStudy: '4th Year',
          skills: [],
          bio: '',
          totalCredits: 10,
          graduationMonth: 1,
          graduationYear: 2024,
        },
        {
          userId: s2,
          fullName: 'Student Two',
          institution: 'College B',
          department: 'CS',
          yearOfStudy: '2nd Year',
          skills: [],
          bio: '',
          totalCredits: 5,
          graduationMonth: 5,
          graduationYear: 2029,
        },
      ])
    );
    stub(User, 'find', () =>
      chain([
        {_id: s1, uniquePlatformId: 'VOL-STU-2024-0001'},
        {_id: s2, uniquePlatformId: 'VOL-STU-2026-0002'},
      ])
    );

    const m = createMockRes();
    await listNgoEventRegistrations(
      {
        authUser: {_id: ngoId, role: 'ngo'},
        params: {eventId: String(evId)},
        query: {classification: 'graduate'},
      } as any,
      m.res
    );
    assert.equal(m.statusCode, 200);
    assert.equal(m.body.registrations.length, 1);
    assert.equal(m.body.registrations[0].volunteer.fullName, 'Grad One');
    assert.equal(m.body.registrations[0].volunteer.educationClassification, 'graduate');
    assert.equal(m.body.registrations[0].volunteer.documents, undefined);
    assert.deepEqual(m.body.classificationCounts, {
      student: 1,
      graduate: 1,
      pending_graduation_info: 0,
    });
  });

  it('supports Admin classifications search, review, event sector assignment, and analytics without sensitive docs', async () => {
    const adminId = new mongoose.Types.ObjectId();
    const stuId = new mongoose.Types.ObjectId();
    const evId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();

    stub(User, 'find', () =>
      chain([
        {
          _id: stuId,
          email: 'asha@test.com',
          uniquePlatformId: 'VOL-STU-2026-0099',
          status: 'approved',
        },
      ])
    );
    const profRow: any = {
      userId: stuId,
      fullName: 'Asha Reddy',
      institution: 'OU',
      department: 'CSE',
      yearOfStudy: '3rd Year',
      studentRollNumber: 'R99',
      graduationMonth: 5,
      graduationYear: 2028,
      educationClassification: 'student',
      graduationReviewStatus: 'pending_review',
      graduationChangeHistory: [],
      save: async () => undefined,
    };
    stub(StudentProfile, 'find', () => chain([profRow]));
    stub(StudentProfile, 'findOne', async () => profRow);
    stub(AutomationJobState, 'findOne', () => chain(null));
    stub(AuditLog, 'create', async () => ({}));
    stub(AuditLog, 'find', () => chain([]));
    stub(StudentPreference, 'find', () => chain([{interestedSectors: ['Healthcare']}]));
    stub(NgoProfile, 'find', () => chain([{userId: ngoId, organizationName: 'Hope Trust'}]));
    stub(NotificationLog, 'aggregate', async () => [{_id: 'sent', count: 5}]);

    const evRow: any = {
      _id: evId,
      ngoUserId: ngoId,
      title: 'Legacy Unclassified Event',
      sector: null,
      sectorOtherDescription: null,
      sectorClassificationStatus: 'requires_classification',
      status: 'published',
      recruitmentStatus: 'open',
      maxVolunteers: 10,
      registeredCount: 10,
      registrationDeadline: new Date(Date.now() + 86400000),
      startDate: new Date(Date.now() + 10 * 86400000),
      save: async () => undefined,
    };
    stub(Event, 'find', () => chain([evRow]));
    stub(Event, 'findById', async () => evRow);

    const listRes = createMockRes();
    await listAdminStudentClassifications(
      {authUser: {_id: adminId, role: 'admin'}, query: {search: 'VOL-STU-2026-0099'}} as any,
      listRes.res
    );
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.items.length, 1);
    assert.equal(listRes.body.counts.pendingReview, 1);

    const revRes = createMockRes();
    await reviewAdminStudentClassification(
      {
        authUser: {_id: adminId, role: 'admin'},
        params: {userId: String(stuId)},
        body: {decision: 'approved', note: 'Verified.'},
        ip: '127.0.0.1',
      } as any,
      revRes.res
    );
    assert.equal(revRes.statusCode, 200);
    assert.equal(revRes.body.profile.graduationReviewStatus, 'approved');

    const analyticsRes = createMockRes();
    await getAdminSmartRecruitmentAnalytics(
      {authUser: {_id: adminId, role: 'admin'}, query: {}} as any,
      analyticsRes.res
    );
    assert.equal(analyticsRes.statusCode, 200);
    assert.equal(analyticsRes.body.missingSectorEventsCount, 1);
    assert.equal(analyticsRes.body.fullEventsCount, 1);
    assert.equal(analyticsRes.body.interestDistribution.length, 11);
    assert.equal(analyticsRes.body.eventSectorDistribution.length, 11);

    const secRes = createMockRes();
    await updateAdminEventSector(
      {
        authUser: {_id: adminId, role: 'admin'},
        params: {eventId: String(evId)},
        body: {sector: 'Education', notifyMatchingStudents: false},
        ip: '127.0.0.1',
      } as any,
      secRes.res
    );
    assert.equal(secRes.statusCode, 200);
    assert.equal(secRes.body.event.sector, 'Education');
    assert.equal(secRes.body.event.sectorClassificationStatus, 'classified');
  });
});

// Keep unused imports referenced for TS strict check
void updateNgoEvent;
