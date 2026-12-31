import type {Response} from 'express';
import mongoose from 'mongoose';
import {env} from '../config/env.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {AutomationJobState} from '../models/AutomationJobState.ts';
import {CommunityProgramme} from '../models/CommunityProgramme.ts';
import {Event} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {NotificationLog} from '../models/NotificationLog.ts';
import {ProgrammeApplication} from '../models/ProgrammeApplication.ts';
import {ProgrammeQrCheckIn} from '../models/ProgrammeQr.ts';
import {ProgrammeSession} from '../models/ProgrammeSession.ts';
import {Registration} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {
  WEEKLY_DAY_ORDER,
  VOLUNTEER_FREQUENCIES,
  getProfileCompletionStatus,
  resolveEffectiveProgrammeSchedule,
} from '../utils/volunteerAvailability.ts';
import {resolveEffectiveApplicantCategory} from '../utils/applicantEligibility.ts';
import {
  GRADUATION_CLASSIFICATION_JOB_KEY,
  runDailyGraduationClassificationJob,
} from '../services/graduationClassificationService.ts';
import {notifyStudentsMatchingEventSector} from '../services/sectorNotificationService.ts';
import {
  EDUCATION_CLASSIFICATIONS,
  computeEducationClassification,
  formatGraduationLabel,
  getEducationClassificationDisplayLabel,
  validateGraduationInput,
  type EducationClassification,
} from '../utils/graduationClassification.ts';
import {optionalPlainString} from '../utils/sanitize.ts';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
import {
  VOLUNTEERING_SECTORS,
  formatEventSectorDisplay,
  validateEventSectorInput,
} from '../utils/volunteeringSectors.ts';

function parsePagination(query: Record<string, unknown>, defaultLimit = 20) {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? String(defaultLimit)), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 50) : defaultLimit;
  return {page, limit, skip: (page - 1) * limit};
}

/**
 * GET /api/admin/classifications
 * Lists student graduation classifications with counts, search (Platform ID/name/email),
 * classification & review filters, and change history. Never exposes private documents.
 */
export async function listAdminStudentClassifications(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const search = optionalPlainString(req.query.search).slice(0, 120);
  const classificationFilter = optionalPlainString(req.query.classification);
  const reviewFilter = optionalPlainString(req.query.reviewStatus);

  if (
    classificationFilter &&
    !(EDUCATION_CLASSIFICATIONS as readonly string[]).includes(classificationFilter)
  ) {
    res.status(400).json({
      success: false,
      error: `Invalid classification filter. Allowed: ${EDUCATION_CLASSIFICATIONS.join(', ')}.`,
    });
    return;
  }

  if (
    reviewFilter &&
    !['none', 'pending_review', 'approved', 'rejected'].includes(reviewFilter)
  ) {
    res.status(400).json({
      success: false,
      error: 'Invalid reviewStatus filter.',
    });
    return;
  }

  const now = new Date();
  const studentUsers = await User.find({role: 'student'})
    .select('_id email uniquePlatformId status')
    .lean();
  const userMap = new Map(studentUsers.map((u) => [String(u._id), u]));

  const profiles = await StudentProfile.find({
    userId: {$in: studentUsers.map((u) => u._id)},
  })
    .select(
      'userId fullName institution department yearOfStudy studentRollNumber graduationMonth graduationYear educationClassification classificationUpdatedAt graduationReviewStatus graduationChangeHistory updatedAt'
    )
    .sort({updatedAt: -1})
    .lean();

  const counts = {
    total: profiles.length,
    student: 0,
    graduate: 0,
    pending_graduation_info: 0,
    pendingReview: 0,
  };

  const searchLower = search.toLowerCase();
  const enriched = [];

  for (const profile of profiles) {
    const u = userMap.get(String(profile.userId));
    const computed: EducationClassification = computeEducationClassification(
      profile.graduationMonth ?? null,
      profile.graduationYear ?? null,
      now,
      env.platformTimezone
    );
    counts[computed] += 1;
    if (profile.graduationReviewStatus === 'pending_review') {
      counts.pendingReview += 1;
    }

    if (classificationFilter && computed !== classificationFilter) continue;
    if (
      reviewFilter &&
      (profile.graduationReviewStatus || 'none') !== reviewFilter
    ) {
      continue;
    }

    if (searchLower) {
      const hay = [
        u?.uniquePlatformId || '',
        u?.email || '',
        profile.fullName || '',
        profile.institution || '',
        profile.studentRollNumber || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }

    enriched.push({
      userId: String(profile.userId),
      uniquePlatformId: u?.uniquePlatformId || null,
      email: u?.email || '',
      accountStatus: u?.status || 'pending',
      fullName: profile.fullName,
      institution: profile.institution,
      department: profile.department,
      yearOfStudy: profile.yearOfStudy,
      graduationMonth: profile.graduationMonth ?? null,
      graduationYear: profile.graduationYear ?? null,
      graduationLabel: formatGraduationLabel(
        profile.graduationMonth,
        profile.graduationYear
      ),
      educationClassification: computed,
      educationClassificationLabel: getEducationClassificationDisplayLabel(computed),
      storedClassification: profile.educationClassification || 'pending_graduation_info',
      classificationUpdatedAt: profile.classificationUpdatedAt || null,
      graduationReviewStatus: profile.graduationReviewStatus || 'none',
      graduationChangeHistory: Array.isArray(profile.graduationChangeHistory)
        ? [...profile.graduationChangeHistory].slice(-5).reverse()
        : [],
    });
  }

  const jobState = await AutomationJobState.findOne({
    jobKey: GRADUATION_CLASSIFICATION_JOB_KEY,
  })
    .select('status lastRunAt nextRunAt lastDurationMs lastError lastSummary totalRuns')
    .lean();

  const total = enriched.length;
  const items = enriched.slice(skip, skip + limit);

  res.status(200).json({
    success: true,
    timezone: env.platformTimezone,
    counts,
    jobState: jobState || null,
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

/**
 * PATCH /api/admin/classifications/:userId/review
 * Admin review of a student's graduation details / post-verification change.
 */
export async function reviewAdminStudentClassification(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {userId} = req.params;

  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const decision = optionalPlainString(body.decision).toLowerCase();
  const note = optionalPlainString(body.note).slice(0, 400);

  if (decision !== 'approved' && decision !== 'rejected') {
    res.status(400).json({
      success: false,
      error: "decision must be 'approved' or 'rejected'.",
    });
    return;
  }

  const profile = await StudentProfile.findOne({userId});
  if (!profile) {
    res.status(404).json({success: false, error: 'Student profile not found.'});
    return;
  }

  const prevMonth = profile.graduationMonth ?? null;
  const prevYear = profile.graduationYear ?? null;
  const prevClassification: EducationClassification =
    (profile.educationClassification as EducationClassification) ||
    computeEducationClassification(prevMonth, prevYear, new Date(), env.platformTimezone);

  let nextMonth = prevMonth;
  let nextYear = prevYear;
  let source: 'admin_review' | 'admin_correction' = 'admin_review';

  if ('graduationMonth' in body || 'graduationYear' in body) {
    const check = validateGraduationInput(body.graduationMonth, body.graduationYear, {
      required: true,
    });
    if (!check.ok) {
      res.status(400).json({success: false, error: check.error});
      return;
    }
    nextMonth = check.graduationMonth;
    nextYear = check.graduationYear;
    source = 'admin_correction';
  }

  const now = new Date();
  const nextClassification = computeEducationClassification(
    nextMonth,
    nextYear,
    now,
    env.platformTimezone
  );

  profile.graduationMonth = nextMonth;
  profile.graduationYear = nextYear;
  profile.educationClassification = nextClassification;
  profile.classificationUpdatedAt = now;
  profile.graduationReviewStatus = decision;

  const history = Array.isArray(profile.graduationChangeHistory)
    ? [...profile.graduationChangeHistory]
    : [];
  history.push({
    previousMonth: prevMonth,
    previousYear: prevYear,
    newMonth: nextMonth,
    newYear: nextYear,
    previousClassification: prevClassification,
    newClassification: nextClassification,
    changedByUserId: adminUser._id,
    source,
    note: note || `Admin ${decision} graduation classification record.`,
    changedAt: now,
  });
  profile.graduationChangeHistory = history.slice(-30);
  await profile.save();

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_GRADUATION_CLASSIFICATION_REVIEWED',
    targetUserId: profile.userId,
    details: {
      decision,
      source,
      previousMonth: prevMonth,
      previousYear: prevYear,
      newMonth: nextMonth,
      newYear: nextYear,
      previousClassification: prevClassification,
      newClassification: nextClassification,
      note,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: `Graduation classification review marked as '${decision}'.`,
    profile: {
      userId: String(profile.userId),
      graduationMonth: profile.graduationMonth ?? null,
      graduationYear: profile.graduationYear ?? null,
      graduationLabel: formatGraduationLabel(profile.graduationMonth, profile.graduationYear),
      educationClassification: profile.educationClassification,
      educationClassificationLabel: getEducationClassificationDisplayLabel(
        profile.educationClassification as EducationClassification
      ),
      graduationReviewStatus: profile.graduationReviewStatus,
    },
  });
}

/**
 * POST /api/admin/classifications/run
 * Manual idempotent execution (or dryRun) of the daily graduation classification job.
 */
export async function triggerAdminGraduationClassificationJob(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const dryRun = Boolean(req.body?.dryRun);

  const result = await runDailyGraduationClassificationJob({
    triggerSource: 'admin_manual',
    actorUserId: String(adminUser._id),
    dryRun,
    force: !dryRun,
  });

  res.status(200).json({
    success: true,
    ...result,
  });
}

/**
 * PATCH /api/admin/events/:eventId/sector
 * Admin classification review / assignment for legacy events missing a sector.
 */
export async function updateAdminEventSector(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }

  const event = await Event.findById(eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }

  const check = validateEventSectorInput(
    req.body?.sector,
    req.body?.sectorOtherDescription,
    {required: true}
  );
  if (!check.ok) {
    res.status(400).json({success: false, code: 'INVALID_EVENT_SECTOR', error: check.error});
    return;
  }

  const note = optionalPlainString(req.body?.note).slice(0, 400);
  const dispatchNotifications = Boolean(req.body?.notifyMatchingStudents !== false);
  const prevSector = event.sector ?? null;
  const prevOther = event.sectorOtherDescription ?? null;
  const now = new Date();

  event.sector = check.sector;
  event.sectorOtherDescription = check.sectorOtherDescription;
  event.sectorClassificationStatus = 'classified';
  const history = Array.isArray(event.sectorChangeHistory)
    ? [...event.sectorChangeHistory]
    : [];
  history.push({
    previousSector: prevSector,
    previousOtherDescription: prevOther,
    newSector: check.sector,
    newOtherDescription: check.sectorOtherDescription,
    changedByUserId: adminUser._id,
    changedByRole: 'admin',
    note: note || 'Sector classified by admin review.',
    changedAt: now,
  });
  event.sectorChangeHistory = history.slice(-25);
  await event.save();

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_EVENT_SECTOR_CLASSIFIED',
    targetUserId: event.ngoUserId,
    details: {
      eventId: String(event._id),
      title: event.title,
      previousSector: prevSector,
      previousOtherDescription: prevOther,
      newSector: event.sector,
      newOtherDescription: event.sectorOtherDescription,
      note,
    },
    ipAddress: req.ip || '',
  });

  let dispatchResult = null;
  if (dispatchNotifications && event.status === 'published') {
    dispatchResult = await notifyStudentsMatchingEventSector(event, {
      now,
      reason: 'admin_classified',
      actorUserId: String(adminUser._id),
    }).catch(() => null);
  }

  res.status(200).json({
    success: true,
    message: `Event sector updated to ${formatEventSectorDisplay(event.sector, event.sectorOtherDescription)}.`,
    event: {
      _id: event._id,
      title: event.title,
      sector: event.sector,
      sectorOtherDescription: event.sectorOtherDescription,
      sectorDisplay: formatEventSectorDisplay(event.sector, event.sectorOtherDescription),
      sectorClassificationStatus: event.sectorClassificationStatus,
    },
    notificationDispatch: dispatchResult,
  });
}

/**
 * GET /api/admin/smart-recruitment/analytics
 * Aggregated Admin monitoring dashboard for:
 * - Student / Graduate / Pending counts & pending review queue
 * - Student volunteering interest distribution across all 11 sectors
 * - Event sector distribution & legacy events missing sector classification
 * - Registration-full & registration-closed events
 * - Notification delivery/failure metrics & interest-matching dispatch audit history
 * Zero sensitive documents exposed.
 */
export async function getAdminSmartRecruitmentAnalytics(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const search = optionalPlainString(req.query.search).slice(0, 120);
  const now = new Date();

  const [
    profiles,
    prefs,
    events,
    notifLogs,
    recentAuditLogs,
    jobState,
    programmes,
    registrations,
    progApps,
    attendanceRows,
    eduNotifications,
    programmeSessions,
    programmeCheckIns,
  ] = await Promise.all([
    StudentProfile.find({})
      .select('userId graduationMonth graduationYear educationClassification graduationReviewStatus')
      .lean(),
    StudentPreference.find({})
      .select('studentUserId interestedSectors sectorOtherDescription teachingPreferences weeklyAvailability')
      .lean(),
    Event.find({})
      .select(
        'ngoUserId title sector sectorOtherDescription sectorClassificationStatus applicantCategory applicantCategoryDefaulted eligibilityRejectionCount status recruitmentStatus maxVolunteers overflowBuffer registeredCount registrationDeadline extendedApplicationCloseAt applicationCloseAt startDate endDate createdAt'
      )
      .sort({createdAt: -1})
      .lean(),
    NotificationLog.aggregate([
      {$group: {_id: '$status', count: {$sum: 1}}},
    ]),
    AuditLog.find({
      action: {
        $in: [
          'STUDENT_GRADUATION_CLASSIFICATION_CHANGED',
          'ADMIN_GRADUATION_CLASSIFICATION_REVIEWED',
          'EVENT_SECTOR_UPDATED',
          'ADMIN_EVENT_SECTOR_CLASSIFIED',
          'EVENT_SECTOR_NOTIFICATIONS_DISPATCHED',
          'EVENT_APPLICANT_CATEGORY_UPDATED',
          'PROGRAMME_APPLICANT_CATEGORY_UPDATED',
          'EVENT_ELIGIBILITY_REJECTED',
          'PROGRAMME_ELIGIBILITY_REJECTED',
        ],
      },
    })
      .sort({createdAt: -1})
      .limit(50)
      .lean(),
    AutomationJobState.findOne({jobKey: GRADUATION_CLASSIFICATION_JOB_KEY})
      .select('status lastRunAt nextRunAt lastSummary lastError totalRuns')
      .lean(),
    Promise.resolve(
      CommunityProgramme.find({})
        .select('name sector applicantCategory applicantCategoryDefaulted eligibilityRejectionCount status totalVerifiedHours approvedVolunteerCount schedule commitmentPolicy requirements')
        .lean()
    ).catch(() => []),
    Promise.resolve(
      Registration.find({})
        .select('eventId studentUserId status')
        .lean()
    ).catch(() => []),
    Promise.resolve(
      ProgrammeApplication.find({})
        .select('programmeId studentUserId status totalVerifiedHours scheduleMatchStatus assignmentStatus assignedDays')
        .lean()
    ).catch(() => []),
    Promise.resolve(
      Attendance.find({status: {$in: ['present', 'verified']}} as Record<string, unknown>)
        .select('eventId studentUserId status')
        .lean()
    ).catch(() => []),
    Promise.resolve(
      Notification.find({'metadata.sector': 'Education'})
        .select('emailSent emailError metadata createdAt')
        .lean()
    ).catch(() => []),
    Promise.resolve(
      ProgrammeSession.find({})
        .select('status absences durationMinutes')
        .lean()
    ).catch(() => []),
    Promise.resolve(
      ProgrammeQrCheckIn.find({})
        .select('status calculatedHours')
        .lean()
    ).catch(() => []),
  ]);

  const ngoUserIds = [...new Set(events.map((e) => String(e.ngoUserId)))];
  const ngoProfiles =
    ngoUserIds.length > 0
      ? await NgoProfile.find({userId: {$in: ngoUserIds}})
          .select('userId organizationName')
          .lean()
      : [];
  const ngoNameMap = new Map(ngoProfiles.map((n) => [String(n.userId), n.organizationName]));

  const classifications = {
    totalStudents: profiles.length,
    student: 0,
    graduate: 0,
    pending_graduation_info: 0,
    pendingReview: 0,
  };
  const userClassificationMap = new Map<string, EducationClassification>();
  for (const p of profiles) {
    const computed = computeEducationClassification(
      p.graduationMonth ?? null,
      p.graduationYear ?? null,
      now,
      env.platformTimezone
    );
    classifications[computed] += 1;
    if (p.userId) {
      userClassificationMap.set(String(p.userId), computed);
    }
    if (p.graduationReviewStatus === 'pending_review') {
      classifications.pendingReview += 1;
    }
  }

  const interestCounts = new Map<string, number>(
    VOLUNTEERING_SECTORS.map((sector) => [sector, 0])
  );
  let studentsWithNoInterests = 0;
  let studentsWithInterests = 0;
  for (const pref of prefs) {
    const list = Array.isArray(pref.interestedSectors) ? pref.interestedSectors : [];
    if (list.length === 0) {
      studentsWithNoInterests += 1;
    } else {
      studentsWithInterests += 1;
      for (const s of list) {
        interestCounts.set(s, (interestCounts.get(s) || 0) + 1);
      }
    }
  }
  const trackedWithoutPref = Math.max(0, profiles.length - prefs.length);
  studentsWithNoInterests += trackedWithoutPref;

  const eventSectorCounts = new Map<string, number>(
    VOLUNTEERING_SECTORS.map((sector) => [sector, 0])
  );
  const missingSectorEvents = [];
  const fullEvents = [];
  const closedEvents = [];

  const searchRe = search ? new RegExp(escapeRegex(search), 'i') : null;

  for (const ev of events) {
    const ngoName = ngoNameMap.get(String(ev.ngoUserId)) || 'Unknown NGO';
    if (ev.sector) {
      eventSectorCounts.set(ev.sector, (eventSectorCounts.get(ev.sector) || 0) + 1);
    } else {
      if (!searchRe || searchRe.test(ev.title) || searchRe.test(ngoName)) {
        missingSectorEvents.push({
          eventId: String(ev._id),
          title: ev.title,
          ngoName,
          status: ev.status,
          startDate: ev.startDate,
          sectorClassificationStatus: ev.sectorClassificationStatus || 'requires_classification',
        });
      }
    }

    const effectiveClose = new Date(
      ev.extendedApplicationCloseAt || ev.applicationCloseAt || ev.registrationDeadline
    );
    const isFull =
      ev.status === 'published' && ev.registeredCount >= ev.maxVolunteers;
    const isClosed =
      ev.status === 'published' &&
      (ev.recruitmentStatus === 'closed' ||
        ev.recruitmentStatus === 'underflow' ||
        effectiveClose.getTime() < now.getTime());

    if (isFull && (!searchRe || searchRe.test(ev.title) || searchRe.test(ngoName))) {
      fullEvents.push({
        eventId: String(ev._id),
        title: ev.title,
        ngoName,
        sectorDisplay: formatEventSectorDisplay(ev.sector, ev.sectorOtherDescription),
        registeredCount: ev.registeredCount,
        maxVolunteers: ev.maxVolunteers,
        startDate: ev.startDate,
      });
    }
    if (isClosed && (!searchRe || searchRe.test(ev.title) || searchRe.test(ngoName))) {
      closedEvents.push({
        eventId: String(ev._id),
        title: ev.title,
        ngoName,
        sectorDisplay: formatEventSectorDisplay(ev.sector, ev.sectorOtherDescription),
        registeredCount: ev.registeredCount,
        maxVolunteers: ev.maxVolunteers,
        closedAt: effectiveClose,
        startDate: ev.startDate,
      });
    }
  }

  const notificationStats: Record<string, number> = {
    sent: 0,
    pending: 0,
    failed: 0,
    skipped_preference: 0,
    deferred_digest: 0,
    deferred_quiet_hours: 0,
    other: 0,
  };
  for (const row of notifLogs) {
    const key = String(row._id || 'other');
    if (key in notificationStats) {
      notificationStats[key] += Number(row.count || 0);
    } else {
      notificationStats.other += Number(row.count || 0);
    }
  }

  let totalSectorNotificationsSent = 0;
  let totalSectorMatched = 0;
  let totalSectorOptOuts = 0;
  let totalSectorDuplicatesSkipped = 0;
  for (const log of recentAuditLogs) {
    if (log.action === 'EVENT_SECTOR_NOTIFICATIONS_DISPATCHED') {
      const d = (log.details || {}) as Record<string, unknown>;
      totalSectorNotificationsSent += Number(d.notifiedCount || 0);
      totalSectorMatched += Number(d.matchedStudents || 0);
      totalSectorOptOuts += Number(d.skippedOptOutCount || 0);
      totalSectorDuplicatesSkipped += Number(d.skippedDuplicateCount || 0);
    }
  }

  // Real-DB aggregations for applicant categories & Education graduate engagement (zero fabricated data)
  const eventCategoryCounts = {
    students_only: 0,
    non_students_only: 0,
    both: 0,
    legacyDefaulted: 0,
  };
  let eventEligibilityRejections = 0;
  const educationEventIds = new Set<string>();
  for (const ev of events) {
    const resolved = resolveEffectiveApplicantCategory(ev);
    eventCategoryCounts[resolved.applicantCategory] += 1;
    if (resolved.isLegacyDefaulted) eventCategoryCounts.legacyDefaulted += 1;
    eventEligibilityRejections += Number(ev.eligibilityRejectionCount || 0);
    if (ev.sector === 'Education') educationEventIds.add(String(ev._id));
  }

  const programmeCategoryCounts = {
    students_only: 0,
    non_students_only: 0,
    both: 0,
    legacyDefaulted: 0,
  };
  let programmeEligibilityRejections = 0;
  let completedProgrammes = 0;
  let totalVerifiedProgrammeHours = 0;
  const educationProgrammeIds = new Set<string>();
  for (const prog of programmes) {
    const resolved = resolveEffectiveApplicantCategory(prog);
    programmeCategoryCounts[resolved.applicantCategory] += 1;
    if (resolved.isLegacyDefaulted) programmeCategoryCounts.legacyDefaulted += 1;
    programmeEligibilityRejections += Number(prog.eligibilityRejectionCount || 0);
    if (prog.status === 'completed') completedProgrammes += 1;
    totalVerifiedProgrammeHours += Number(prog.totalVerifiedHours || 0);
    if (prog.sector === 'Education') educationProgrammeIds.add(String(prog._id));
  }

  let educationInterestedStudents = 0;
  let educationInterestedGraduates = 0;
  let educationInterestedPending = 0;
  for (const pref of prefs) {
    const list = Array.isArray(pref.interestedSectors) ? pref.interestedSectors : [];
    if (!list.includes('Education')) continue;
    const cls = pref.studentUserId
      ? userClassificationMap.get(String(pref.studentUserId)) || 'pending_graduation_info'
      : 'pending_graduation_info';
    if (cls === 'student') educationInterestedStudents += 1;
    else if (cls === 'graduate') educationInterestedGraduates += 1;
    else educationInterestedPending += 1;
  }

  let studentEventApplications = 0;
  let graduateEventApplications = 0;
  let pendingClassEventApplications = 0;
  let educationStudentApplications = 0;
  let educationGraduateApplications = 0;
  for (const reg of registrations) {
    if (reg.status === 'cancelled') continue;
    const cls = userClassificationMap.get(String(reg.studentUserId)) || 'pending_graduation_info';
    if (cls === 'student') studentEventApplications += 1;
    else if (cls === 'graduate') graduateEventApplications += 1;
    else pendingClassEventApplications += 1;
    if (educationEventIds.has(String(reg.eventId))) {
      if (cls === 'student') educationStudentApplications += 1;
      else if (cls === 'graduate') educationGraduateApplications += 1;
    }
  }

  let studentProgrammeApplications = 0;
  let graduateProgrammeApplications = 0;
  for (const app of progApps) {
    if (app.status === 'withdrawn') continue;
    const cls = userClassificationMap.get(String(app.studentUserId)) || 'pending_graduation_info';
    if (cls === 'student') studentProgrammeApplications += 1;
    else if (cls === 'graduate') graduateProgrammeApplications += 1;
    if (educationProgrammeIds.has(String(app.programmeId))) {
      if (cls === 'student') educationStudentApplications += 1;
      else if (cls === 'graduate') educationGraduateApplications += 1;
    }
  }

  let attendedStudentCount = 0;
  let attendedGraduateCount = 0;
  for (const att of attendanceRows) {
    const cls = userClassificationMap.get(String(att.studentUserId)) || 'pending_graduation_info';
    if (cls === 'student') attendedStudentCount += 1;
    else if (cls === 'graduate') attendedGraduateCount += 1;
  }

  let educationNotificationsSent = 0;
  let educationNotificationsDelivered = 0;
  let educationNotificationsFailed = 0;
  let graduateEducationNotificationsSent = 0;
  for (const n of eduNotifications) {
    educationNotificationsSent += 1;
    if (n.emailSent) educationNotificationsDelivered += 1;
    else if (n.emailError) educationNotificationsFailed += 1;
    const meta = (n.metadata || {}) as Record<string, unknown>;
    if (meta.recipientClassification === 'graduate') {
      graduateEducationNotificationsSent += 1;
    }
  }

  // Compute real-DB profile completion gaps, availability distribution, and sector-by-classification breakdown
  const profileCompletionGaps = {
    incompleteSectors: 0,
    incompleteTeachingPreferences: 0,
    incompleteAvailability: 0,
    completeProfiles: 0,
    totalProfilesEvaluated: Math.max(profiles.length, prefs.length),
  };
  const availabilityByDay: Record<string, number> = Object.fromEntries(
    WEEKLY_DAY_ORDER.map((d) => [d, 0])
  );
  const availabilityByFrequency: Record<string, number> = Object.fromEntries(
    VOLUNTEER_FREQUENCIES.map((f) => [f, 0])
  );
  const sectorInterestsByClassification = {
    student: Object.fromEntries(VOLUNTEERING_SECTORS.map((s) => [s, 0])),
    graduate: Object.fromEntries(VOLUNTEERING_SECTORS.map((s) => [s, 0])),
  };
  let availabilityDeclaredCount = 0;

  for (const pref of prefs) {
    const pc = getProfileCompletionStatus(pref);
    if (pc.missingSectorSelection) profileCompletionGaps.incompleteSectors += 1;
    if (pc.missingTeachingPreferences) profileCompletionGaps.incompleteTeachingPreferences += 1;
    if (pc.missingAvailability) profileCompletionGaps.incompleteAvailability += 1;
    if (pc.isComplete) profileCompletionGaps.completeProfiles += 1;

    const cls = userClassificationMap.get(String(pref.studentUserId)) || 'pending_graduation_info';
    const sectors = Array.isArray(pref.interestedSectors) ? pref.interestedSectors : [];
    if (cls === 'student' || cls === 'graduate') {
      for (const s of sectors) {
        if (s in sectorInterestsByClassification[cls]) {
          sectorInterestsByClassification[cls][s] += 1;
        }
      }
    }

    const wa = pref.weeklyAvailability;
    if (wa?.configured && Array.isArray(wa.days) && wa.days.length > 0) {
      availabilityDeclaredCount += 1;
      for (const d of wa.days) {
        if (d.dayOfWeek in availabilityByDay) {
          availabilityByDay[d.dayOfWeek] += 1;
        }
      }
      if (wa.preferredFrequency && wa.preferredFrequency in availabilityByFrequency) {
        availabilityByFrequency[wa.preferredFrequency] += 1;
      }
    }
  }
  // Account for student profiles that don't have a StudentPreference record at all
  if (trackedWithoutPref > 0) {
    profileCompletionGaps.incompleteSectors += trackedWithoutPref;
    profileCompletionGaps.incompleteAvailability += trackedWithoutPref;
  }

  // NGO weekly schedule stats
  let customPerDaySchedules = 0;
  let uniformLegacySchedules = 0;
  let totalScheduledDaysAcrossProgrammes = 0;
  let mustAttendAllCount = 0;
  let allowDaySelectionCount = 0;
  let acceptFlexibleCount = 0;
  const programmeScheduleSummaries: Array<{
    programmeId: string;
    name: string;
    sector: string;
    daysPerWeek: number;
    status: string;
    mustAttendAllDays: boolean;
  }> = [];

  for (const p of programmes as any[]) {
    const resolved = resolveEffectiveProgrammeSchedule(p);
    if (resolved.isLegacySchedule) uniformLegacySchedules += 1;
    else customPerDaySchedules += 1;
    totalScheduledDaysAcrossProgrammes += resolved.weeklySchedule.length;
    if (resolved.commitmentPolicy.mustAttendAllDays) mustAttendAllCount += 1;
    if (resolved.commitmentPolicy.allowDaySelection) allowDaySelectionCount += 1;
    if (resolved.commitmentPolicy.acceptFlexibleVolunteers) acceptFlexibleCount += 1;
    if (!searchRe || searchRe.test(String(p.name || '')) || searchRe.test(String(p.sector || ''))) {
      programmeScheduleSummaries.push({
        programmeId: String(p._id),
        name: String(p.name || ''),
        sector: String(p.sector || ''),
        daysPerWeek: resolved.weeklySchedule.length,
        status: String(p.status || ''),
        mustAttendAllDays: resolved.commitmentPolicy.mustAttendAllDays,
      });
    }
  }

  // Programme match rates & assignment confirmation rates
  const programmeMatchRates = {
    full: 0,
    partial: 0,
    none: 0,
    availability_missing: 0,
    assignmentPendingConfirmation: 0,
    assignmentAccepted: 0,
    assignmentDeclined: 0,
  };
  for (const app of progApps as any[]) {
    if (app.status === 'withdrawn') continue;
    const ms = String(app.scheduleMatchStatus || 'availability_missing');
    if (ms === 'full') programmeMatchRates.full += 1;
    else if (ms === 'partial') programmeMatchRates.partial += 1;
    else if (ms === 'none') programmeMatchRates.none += 1;
    else if (ms === 'availability_missing') programmeMatchRates.availability_missing += 1;
    if (app.assignmentStatus === 'pending_confirmation') {
      programmeMatchRates.assignmentPendingConfirmation += 1;
    } else if (app.assignmentStatus === 'accepted') {
      programmeMatchRates.assignmentAccepted += 1;
    } else if (app.assignmentStatus === 'declined') {
      programmeMatchRates.assignmentDeclined += 1;
    }
  }

  // Programme session attendance & absence trends
  const programmeAttendanceTrends = {
    totalSessions: (programmeSessions as any[]).length,
    completedSessions: 0,
    cancelledSessions: 0,
    scheduledSessions: 0,
    totalAbsencesReported: 0,
    totalCheckIns: (programmeCheckIns as any[]).length,
    confirmedCheckIns: 0,
    verifiedHoursFromCheckIns: 0,
  };
  for (const s of programmeSessions as any[]) {
    if (s.status === 'completed') programmeAttendanceTrends.completedSessions += 1;
    else if (s.status === 'cancelled') programmeAttendanceTrends.cancelledSessions += 1;
    else programmeAttendanceTrends.scheduledSessions += 1;
    if (Array.isArray(s.absences)) {
      programmeAttendanceTrends.totalAbsencesReported += s.absences.length;
    }
  }
  for (const ci of programmeCheckIns as any[]) {
    if (ci.status === 'confirmed') {
      programmeAttendanceTrends.confirmedCheckIns += 1;
      programmeAttendanceTrends.verifiedHoursFromCheckIns += Number(ci.calculatedHours || 0);
    }
  }
  programmeAttendanceTrends.verifiedHoursFromCheckIns =
    Math.round(programmeAttendanceTrends.verifiedHoursFromCheckIns * 100) / 100;

  res.status(200).json({
    success: true,
    timezone: env.platformTimezone,
    classifications,
    schedulerJobState: jobState || null,
    interestDistribution: VOLUNTEERING_SECTORS.map((sector) => ({
      sector,
      count: interestCounts.get(sector) || 0,
    })),
    sectorInterestsByClassification,
    profileCompletionGaps,
    availabilityDistribution: {
      declaredCount: availabilityDeclaredCount,
      undeclaredCount: profileCompletionGaps.incompleteAvailability,
      byDay: WEEKLY_DAY_ORDER.map((day) => ({day, count: availabilityByDay[day] || 0})),
      byFrequency: VOLUNTEER_FREQUENCIES.map((frequency) => ({
        frequency,
        count: availabilityByFrequency[frequency] || 0,
      })),
    },
    ngoWeeklyScheduleStats: {
      totalProgrammes: programmes.length,
      customPerDaySchedules,
      uniformLegacySchedules,
      averageDaysPerWeek:
        programmes.length > 0
          ? Math.round((totalScheduledDaysAcrossProgrammes / programmes.length) * 10) / 10
          : 0,
      mustAttendAllCount,
      allowDaySelectionCount,
      acceptFlexibleCount,
      programmes: programmeScheduleSummaries.slice(0, 20),
    },
    programmeMatchRates,
    programmeAttendanceTrends,
    studentsWithInterests,
    studentsWithNoInterests,
    eventSectorDistribution: VOLUNTEERING_SECTORS.map((sector) => ({
      sector,
      count: eventSectorCounts.get(sector) || 0,
    })),
    missingSectorEventsCount: events.filter((e) => !e.sector).length,
    missingSectorEvents: missingSectorEvents.slice(0, 30),
    fullEventsCount: fullEvents.length,
    fullEvents: fullEvents.slice(0, 20),
    closedEventsCount: closedEvents.length,
    closedEvents: closedEvents.slice(0, 20),
    notificationStats,
    interestMatchingSummary: {
      totalMatched: totalSectorMatched,
      totalNotified: totalSectorNotificationsSent,
      totalSkippedOptOut: totalSectorOptOuts,
      totalSkippedDuplicate: totalSectorDuplicatesSkipped,
    },
    educationEngagement: {
      interestedStudents: educationInterestedStudents,
      interestedGraduates: educationInterestedGraduates,
      interestedPending: educationInterestedPending,
      notificationsSent: educationNotificationsSent,
      notificationsDelivered: educationNotificationsDelivered,
      notificationsFailed: educationNotificationsFailed,
      graduateNotificationsSent: graduateEducationNotificationsSent,
      educationStudentApplications,
      educationGraduateApplications,
      totalStudentApplications: studentEventApplications + studentProgrammeApplications,
      totalGraduateApplications: graduateEventApplications + graduateProgrammeApplications,
      totalPendingClassApplications: pendingClassEventApplications,
      attendedStudentCount,
      attendedGraduateCount,
      completedProgrammes,
      totalVerifiedProgrammeHours: Math.round(totalVerifiedProgrammeHours * 100) / 100,
    },
    applicantCategoryBreakdown: {
      events: eventCategoryCounts,
      programmes: programmeCategoryCounts,
    },
    eligibilityRejections: {
      events: eventEligibilityRejections,
      programmes: programmeEligibilityRejections,
      total: eventEligibilityRejections + programmeEligibilityRejections,
    },
    recentAuditHistory: recentAuditLogs.map((log) => ({
      _id: String(log._id),
      action: log.action,
      actorRole: log.actorRole,
      targetUserId: log.targetUserId ? String(log.targetUserId) : null,
      details: log.details,
      createdAt: log.createdAt,
    })),
  });
}
