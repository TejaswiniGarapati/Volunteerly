import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {Attendance, type AttendanceStatus} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Certificate} from '../models/Certificate.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {Event, type CreditAwardMode, type EventStatus, type IEvent} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {
  Registration,
  type IRegistration,
  type RegistrationStatus,
} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {Task, type TaskPriority, type TaskStatus} from '../models/Task.ts';
import {User} from '../models/User.ts';
import {revokeCertificate} from '../services/certificateService.ts';
import {
  issueCreditsForVerifiedAttendance,
  reverseCreditsForAttendance,
} from '../services/creditService.ts';
import {
  generateInvitationsForEvent,
  getNextWaitlistPosition,
  recordEventUpdate,
} from '../services/invitationService.ts';
import {notifyNearbyEligibleStudentsForEvent} from '../services/locationNotificationService.ts';
import {evaluateEventMatchForStudent} from '../services/matchingService.ts';
import {
  enqueueEmailForExistingNotification,
  notifyEventUpdate,
  notifyImportantVolunteeringUpdate,
  notifyOutdoorSafetyInstructions,
  notifyRegistrationStatus,
} from '../services/notificationService.ts';
import {
  computeApplicantSelectionScore,
  isOutdoorSafetyReadyForPublish,
} from '../services/recruitmentService.ts';
import {notifyStudentsMatchingEventSector} from '../services/sectorNotificationService.ts';
import {env} from '../config/env.ts';
import {
  computeEducationClassification,
  formatGraduationLabel,
  getEducationClassificationDisplayLabel,
  type EducationClassification,
} from '../utils/graduationClassification.ts';
import {buildRegistrationNotice} from '../utils/registrationMessages.ts';
import {
  formatEventSectorDisplay,
  validateEventSectorInput,
} from '../utils/volunteeringSectors.ts';
import {getProfileCompletionStatus} from '../utils/volunteerAvailability.ts';
import {
  evaluateApplicantEligibility,
  isValidApplicantCategory,
  normalizeClassificationFilter,
  resolveEffectiveApplicantCategory,
  validateApplicantCategoryInput,
  type ApplicantCategory,
} from '../utils/applicantEligibility.ts';
import {
  OFFLINE_APPLICATION_WINDOW_DAYS,
  OFFLINE_MIN_ADVANCE_DAYS,
  ONLINE_MIN_ADVANCE_DAYS,
  addCalendarDaysInTimezone,
  calendarDaysBetween,
  deriveRecruitmentStatus,
  isValidIanaTimezone,
  normalizeEventTimezone,
  validateEventSchedulePolicy,
} from '../utils/recruitmentTimeline.ts';
import {roundCredits} from '../utils/creditCalculator.ts';
import {
  parseAndValidateTaskProofConfig,
  serializeTaskForClient,
} from '../utils/taskProofSerializer.ts';
import {
  TIMING_SLOTS,
  deriveEventTimingSlot,
  normalizeStringList,
  validateMatchingConfig,
  type EventUpdateChangeType,
  type MatchingConfig,
  type TimingSlot,
} from '../utils/engagementConstants.ts';
import {
  ACTIVE_REGISTRATION_STATUSES,
  APPROVED_REGISTRATION_STATUSES,
  assertValidEventTransition,
  isApprovedRegistrationStatus,
  normalizeRegistrationStatus,
  validateEventCoreRules,
  validateRegistrationTransition,
} from '../utils/eventLifecycle.ts';
import {assertPlainString, optionalPlainString} from '../utils/sanitize.ts';
import {runOptionalTransaction} from '../utils/transaction.ts';
import {
  triggerPostAttendanceVerificationHook,
  triggerPostEventCompletionHook,
} from '../services/lifecycleEngineService.ts';

function parsePagination(query: Record<string, unknown>): {
  page: number;
  limit: number;
  skip: number;
} {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '20'), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 50) : 20;
  return {page, limit, skip: (page - 1) * limit};
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSkillsInput(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  const items = Array.isArray(raw)
    ? raw.map((item) => {
        if (typeof item !== 'string') {
          const err = new Error('Each required skill must be a string.') as Error & {
            statusCode?: number;
          };
          err.statusCode = 400;
          throw err;
        }
        return item.trim();
      })
    : typeof raw === 'string'
      ? raw.split(',').map((s) => s.trim())
      : (() => {
          const err = new Error(
            'requiredSkills must be a string array or comma-separated text.'
          ) as Error & {statusCode?: number};
          err.statusCode = 400;
          throw err;
        })();

  const seen = new Set<string>();
  const clean: string[] = [];
  for (const s of items) {
    if (!s) continue;
    if (s.length > 50) {
      const err = new Error('Skill name cannot exceed 50 characters.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
    const lower = s.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      clean.push(s);
    }
    if (clean.length >= 20) break;
  }
  return clean;
}

function parseDateInput(value: unknown, fieldName: string): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  const str = assertPlainString(value, fieldName);
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) {
    const err = new Error(`${fieldName} must be a valid ISO date.`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  return parsed;
}

function parseEligibilityCriteriaInput(raw: unknown): {
  departments: string[];
  yearsOfStudy: string[];
  institutions: string[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    const err = new Error(
      'eligibilityCriteria must be an object with departments, yearsOfStudy, or institutions arrays.'
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }
  const obj = raw as Record<string, unknown>;
  return {
    departments:
      'departments' in obj
        ? normalizeStringList(obj.departments, {maxItems: 20, maxLength: 80})
        : [],
    yearsOfStudy:
      'yearsOfStudy' in obj
        ? normalizeStringList(obj.yearsOfStudy, {maxItems: 10, maxLength: 40})
        : [],
    institutions:
      'institutions' in obj
        ? normalizeStringList(obj.institutions, {maxItems: 20, maxLength: 120})
        : [],
  };
}

function parseOptionalTimingSlot(raw: unknown, startDate: Date): TimingSlot {
  if (raw === undefined || raw === null || raw === '') {
    return deriveEventTimingSlot(startDate);
  }
  const slot = optionalPlainString(raw).toLowerCase() as TimingSlot;
  if (!(TIMING_SLOTS as readonly string[]).includes(slot)) {
    const err = new Error(
      `timingSlot must be one of: ${TIMING_SLOTS.join(', ')}.`
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }
  return slot;
}

function parseOptionalMatchingConfig(raw: unknown): Partial<MatchingConfig> | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    const err = new Error('matchingConfig must be an object.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  const check = validateMatchingConfig(raw as Partial<MatchingConfig>);
  if (!check.valid) {
    const err = new Error(check.error || 'Invalid matchingConfig.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  return raw as Partial<MatchingConfig>;
}

function hasMandatoryEligibilityRules(event: IEvent): boolean {
  const quals = Array.isArray(event.requiredQualifications)
    ? event.requiredQualifications
    : [];
  const depts = Array.isArray(event.eligibilityCriteria?.departments)
    ? event.eligibilityCriteria.departments
    : [];
  const years = Array.isArray(event.eligibilityCriteria?.yearsOfStudy)
    ? event.eligibilityCriteria.yearsOfStudy
    : [];
  const insts = Array.isArray(event.eligibilityCriteria?.institutions)
    ? event.eligibilityCriteria.institutions
    : [];
  return quals.length > 0 || depts.length > 0 || years.length > 0 || insts.length > 0;
}

const ALLOWED_TASK_PRIORITIES = new Set<TaskPriority>(['low', 'medium', 'high']);
const ALLOWED_TASK_STATUSES = new Set<TaskStatus>([
  'assigned',
  'in_progress',
  'completed',
]);
const ALLOWED_ATTENDANCE_STATUSES = new Set<AttendanceStatus>([
  'present',
  'absent',
  'excused',
]);

async function loadOwnedEvent(
  eventId: string,
  ngoUserId: mongoose.Types.ObjectId
) {
  if (!mongoose.isValidObjectId(eventId)) {
    const err = new Error('Invalid event ID.') as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }
  const event = await Event.findById(eventId);
  if (!event) {
    const err = new Error('Event not found.') as Error & {statusCode?: number};
    err.statusCode = 404;
    throw err;
  }
  if (String(event.ngoUserId) !== String(ngoUserId)) {
    const err = new Error(
      'Forbidden: you do not own this event.'
    ) as Error & {statusCode?: number};
    err.statusCode = 403;
    throw err;
  }
  return event;
}

// ============================================================================
// Authenticated Event Discovery & Student Registration (/api/events)
// ============================================================================

export async function discoverEvents(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const q = optionalPlainString(req.query.q);
  const category = optionalPlainString(req.query.category);
  const location = optionalPlainString(req.query.location);
  const isRemoteRaw = optionalPlainString(req.query.isRemote);
  const skill = optionalPlainString(req.query.skill);
  const creditAwardMode = optionalPlainString(req.query.creditAwardMode);
  const dateFrom = optionalPlainString(req.query.dateFrom);
  const dateTo = optionalPlainString(req.query.dateTo);
  const openOnly = optionalPlainString(req.query.openOnly) === 'true';
  const statusParam = optionalPlainString(req.query.status);
  const applicantCategoryParam = optionalPlainString(req.query.applicantCategory);
  const sortParam = optionalPlainString(req.query.sort) || 'startDate';

  const filter: Record<string, unknown> = {};
  if (applicantCategoryParam && applicantCategoryParam !== 'all') {
    if (!isValidApplicantCategory(applicantCategoryParam)) {
      res.status(400).json({
        success: false,
        error: 'Invalid applicantCategory filter. Use students_only, non_students_only, or both.',
      });
      return;
    }
    if (applicantCategoryParam === 'both') {
      filter.$and = [
        ...(Array.isArray(filter.$and) ? filter.$and : []),
        {$or: [{applicantCategory: 'both'}, {applicantCategory: {$exists: false}}, {applicantCategory: null}]},
      ];
    } else {
      filter.applicantCategory = applicantCategoryParam;
    }
  }

  if (statusParam) {
    if (!['published', 'ongoing', 'completed'].includes(statusParam)) {
      res.status(400).json({
        success: false,
        error: 'Discovery status filter must be published, ongoing, or completed.',
      });
      return;
    }
    filter.status = statusParam;
  } else {
    filter.status = {$in: ['published', 'ongoing']};
  }

  if (q) {
    const regex = new RegExp(escapeRegex(q), 'i');
    filter.$or = [
      {title: regex},
      {description: regex},
      {category: regex},
      {location: regex},
    ];
  }
  if (category) {
    filter.category = new RegExp(`^${escapeRegex(category)}$`, 'i');
  }
  if (location) {
    filter.location = new RegExp(escapeRegex(location), 'i');
  }
  if (isRemoteRaw === 'true' || isRemoteRaw === 'false') {
    filter.isRemote = isRemoteRaw === 'true';
  }
  if (skill) {
    filter.requiredSkills = new RegExp(escapeRegex(skill), 'i');
  }
  if (creditAwardMode) {
    if (creditAwardMode !== 'per_event' && creditAwardMode !== 'per_hour') {
      res.status(400).json({
        success: false,
        error: 'creditAwardMode must be per_event or per_hour.',
      });
      return;
    }
    filter.creditAwardMode = creditAwardMode;
  }

  const startDateRange: Record<string, Date> = {};
  if (dateFrom) {
    const d = new Date(dateFrom);
    if (Number.isNaN(d.getTime())) {
      res.status(400).json({success: false, error: 'Invalid dateFrom parameter.'});
      return;
    }
    startDateRange.$gte = d;
  }
  if (dateTo) {
    const d = new Date(dateTo);
    if (Number.isNaN(d.getTime())) {
      res.status(400).json({success: false, error: 'Invalid dateTo parameter.'});
      return;
    }
    startDateRange.$lte = d;
  }
  if (Object.keys(startDateRange).length > 0) {
    filter.startDate = startDateRange;
  }

  if (openOnly) {
    filter.registrationDeadline = {$gte: new Date()};
    filter.$expr = {$lt: ['$registeredCount', '$maxVolunteers']};
  }

  const sortSpec: Record<string, 1 | -1> =
    sortParam === 'credits'
      ? {creditsOffered: -1, startDate: 1}
      : sortParam === 'newest'
        ? {createdAt: -1}
        : {startDate: 1};

  const [total, events] = await Promise.all([
    Event.countDocuments(filter),
    Event.find(filter).sort(sortSpec).skip(skip).limit(limit).lean(),
  ]);

  const ngoIds = [...new Set(events.map((e) => String(e.ngoUserId)))];
  const eventIds = events.map((e) => e._id);

  const [ngoProfiles, myRegistrations, viewerStudentProfile] = await Promise.all([
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}})
          .select('userId organizationName organizationType city state website')
          .lean()
      : [],
    req.authUser?.role === 'student' && eventIds.length > 0
      ? Registration.find({
          studentUserId: req.authUser._id,
          eventId: {$in: eventIds},
        }).lean()
      : [],
    req.authUser?.role === 'student'
      ? StudentProfile.findOne({userId: req.authUser._id})
          .select('graduationMonth graduationYear')
          .lean()
          .catch(() => null)
      : null,
  ]);

  const evalNow = new Date();
  const viewerClassification: EducationClassification | null =
    req.authUser?.role === 'student'
      ? computeEducationClassification(
          viewerStudentProfile?.graduationMonth ?? null,
          viewerStudentProfile?.graduationYear ?? null,
          evalNow,
          env.platformTimezone
        )
      : null;

  const ngoMap = new Map(ngoProfiles.map((n) => [String(n.userId), n]));
  const regMap = new Map(myRegistrations.map((r) => [String(r.eventId), r]));

  const items = events.map((ev) => {
    const ngo = ngoMap.get(String(ev.ngoUserId)) || null;
    const myReg = regMap.get(String(ev._id)) || null;
    const resolvedCat = resolveEffectiveApplicantCategory(ev);
    const myEligibility = viewerClassification
      ? evaluateApplicantEligibility(resolvedCat.applicantCategory, viewerClassification)
      : null;
    return {
      ...ev,
      sectorDisplay: formatEventSectorDisplay(ev.sector, ev.sectorOtherDescription),
      applicantCategory: resolvedCat.applicantCategory,
      applicantCategoryLabel: resolvedCat.applicantCategoryLabel,
      isLegacyApplicantCategory: resolvedCat.isLegacyDefaulted,
      myEligibility,
      spotsRemaining: Math.max(0, ev.maxVolunteers - ev.registeredCount),
      ngo: ngo
        ? {
            organizationName: ngo.organizationName,
            organizationType: ngo.organizationType,
            city: ngo.city,
            state: ngo.state,
            website: ngo.website,
          }
        : null,
      myRegistration: myReg
        ? {
            _id: myReg._id,
            status: normalizeRegistrationStatus(String(myReg.status)),
            registeredAt: myReg.registeredAt,
          }
        : null,
    };
  });

  res.status(200).json({
    success: true,
    events: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function getPublishedEventDetail(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }

  const event = await Event.findById(eventId).lean();
  if (!event || event.status === 'draft') {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }

  const [ngo, myReg, viewerStudentProfile] = await Promise.all([
    NgoProfile.findOne({userId: event.ngoUserId})
      .select('userId organizationName organizationType city state website missionStatement')
      .lean(),
    req.authUser?.role === 'student'
      ? Registration.findOne({
          eventId: event._id,
          studentUserId: req.authUser._id,
        }).lean()
      : null,
    req.authUser?.role === 'student'
      ? StudentProfile.findOne({userId: req.authUser._id})
          .select('graduationMonth graduationYear')
          .lean()
          .catch(() => null)
      : null,
  ]);

  const ngoName = ngo?.organizationName || 'the organizing NGO';
  const now = new Date();
  const effectiveCloseDate = new Date(
    event.extendedApplicationCloseAt ||
      event.applicationCloseAt ||
      event.registrationDeadline
  );
  const overflowBuffer = Math.max(0, Number(event.overflowBuffer || 0));
  const waitlistEnabled = event.waitlistEnabled !== false;
  const activeApps = await Registration.countDocuments({
    eventId: event._id,
    status: {$in: ['pending', 'approved', 'waitlisted'] as unknown as RegistrationStatus[]},
  });
  const hardCap = event.maxVolunteers + overflowBuffer;
  const isCapacityFull = event.registeredCount >= event.maxVolunteers;
  const isHardCapReached =
    overflowBuffer > 0 ? activeApps >= hardCap : isCapacityFull;

  let registrationNotice = null;
  if (myReg && (ACTIVE_REGISTRATION_STATUSES as readonly string[]).includes(String(myReg.status))) {
    registrationNotice = buildRegistrationNotice({
      code:
        String(myReg.status) === 'waitlisted'
          ? 'WAITLISTED'
          : String(myReg.status) === 'approved' || String(myReg.status) === 'registered'
            ? 'ALREADY_CONFIRMED'
            : 'DUPLICATE',
      eventTitle: event.title,
      ngoName,
      waitlistAvailable: waitlistEnabled,
    });
  } else if (event.status === 'cancelled') {
    registrationNotice = buildRegistrationNotice({
      code: 'EVENT_CANCELLED',
      eventTitle: event.title,
      ngoName,
    });
  } else if (
    event.status === 'published' &&
    event.applicationScheduleMode === 'enforced' &&
    event.applicationOpenAt &&
    now.getTime() < new Date(event.applicationOpenAt).getTime()
  ) {
    registrationNotice = buildRegistrationNotice({
      code: 'APPLICATIONS_NOT_OPEN',
      eventTitle: event.title,
      ngoName,
    });
  } else if (
    event.status === 'completed' ||
    now.getTime() > effectiveCloseDate.getTime() ||
    now.getTime() >= new Date(event.endDate).getTime()
  ) {
    registrationNotice = buildRegistrationNotice({
      code: 'APPLICATIONS_CLOSED',
      eventTitle: event.title,
      ngoName,
      deadlineDisplay: effectiveCloseDate.toISOString(),
    });
  } else if (isHardCapReached && overflowBuffer > 0) {
    registrationNotice = buildRegistrationNotice({
      code: 'WAITLIST_FULL',
      eventTitle: event.title,
      ngoName,
    });
  } else if (isCapacityFull && waitlistEnabled) {
    registrationNotice = buildRegistrationNotice({
      code: 'WAITLIST_AVAILABLE',
      eventTitle: event.title,
      ngoName,
      waitlistAvailable: true,
    });
  } else if (isCapacityFull) {
    registrationNotice = buildRegistrationNotice({
      code: 'EVENT_FULL',
      eventTitle: event.title,
      ngoName,
    });
  }

  const resolvedCat = resolveEffectiveApplicantCategory(event);
  const viewerClassification: EducationClassification | null =
    req.authUser?.role === 'student'
      ? computeEducationClassification(
          viewerStudentProfile?.graduationMonth ?? null,
          viewerStudentProfile?.graduationYear ?? null,
          now,
          env.platformTimezone
        )
      : null;
  const myEligibility = viewerClassification
    ? evaluateApplicantEligibility(resolvedCat.applicantCategory, viewerClassification)
    : null;

  if (!registrationNotice && myEligibility && !myEligibility.eligible) {
    registrationNotice = buildRegistrationNotice({
      code: 'NOT_ELIGIBLE',
      eventTitle: event.title,
      ngoName,
      customMessage: myEligibility.reason,
    });
  }

  res.status(200).json({
    success: true,
    event: {
      ...event,
      sectorDisplay: formatEventSectorDisplay(event.sector, event.sectorOtherDescription),
      applicantCategory: resolvedCat.applicantCategory,
      applicantCategoryLabel: resolvedCat.applicantCategoryLabel,
      isLegacyApplicantCategory: resolvedCat.isLegacyDefaulted,
      myEligibility,
      spotsRemaining: Math.max(0, event.maxVolunteers - event.registeredCount),
      waitlistAvailable: waitlistEnabled && !isHardCapReached,
      registrationNotice,
      ngo: ngo
        ? {
            organizationName: ngo.organizationName,
            organizationType: ngo.organizationType,
            city: ngo.city,
            state: ngo.state,
            website: ngo.website,
            missionStatement: ngo.missionStatement,
          }
        : null,
      myRegistration: myReg
        ? {
            _id: myReg._id,
            status: normalizeRegistrationStatus(String(myReg.status)),
            motivationNote: myReg.motivationNote,
            registeredAt: myReg.registeredAt,
            rejectionReason: myReg.rejectionReason || '',
          }
        : null,
    },
  });
}

export async function registerForEvent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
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

  const ngoProfile = await NgoProfile.findOne({userId: event.ngoUserId})
    .select('organizationName')
    .lean()
    .catch(() => null);
  const ngoName = ngoProfile?.organizationName || 'the organizing NGO';

  if (event.status !== 'published') {
    const noticeCode =
      event.status === 'cancelled'
        ? 'EVENT_CANCELLED'
        : event.status === 'completed'
          ? 'APPLICATIONS_CLOSED'
          : 'APPLICATIONS_NOT_OPEN';
    const registrationNotice = buildRegistrationNotice({
      code: noticeCode,
      eventTitle: event.title,
      ngoName,
    });
    res.status(400).json({
      success: false,
      code: noticeCode,
      registrationNotice,
      error: `Registrations are only accepted for published events (current status: '${event.status}').`,
    });
    return;
  }

  const now = new Date();
  if (
    event.applicationScheduleMode === 'enforced' &&
    event.applicationOpenAt &&
    now.getTime() < new Date(event.applicationOpenAt).getTime()
  ) {
    const registrationNotice = buildRegistrationNotice({
      code: 'APPLICATIONS_NOT_OPEN',
      eventTitle: event.title,
      ngoName,
    });
    res.status(400).json({
      success: false,
      code: 'APPLICATIONS_NOT_OPEN',
      applicationOpenAt: event.applicationOpenAt,
      registrationNotice,
      error: `Applications for this event open on ${new Date(event.applicationOpenAt).toUTCString()}.`,
    });
    return;
  }

  const effectiveCloseDate = new Date(
    event.extendedApplicationCloseAt ||
      event.applicationCloseAt ||
      event.registrationDeadline
  );
  if (now.getTime() > effectiveCloseDate.getTime()) {
    if (event.recruitmentStatus !== 'closed' && event.recruitmentStatus !== 'underflow') {
      event.recruitmentStatus =
        typeof event.minVolunteers === 'number' &&
        event.minVolunteers > 0 &&
        event.registeredCount < event.minVolunteers
          ? 'underflow'
          : 'closed';
      await event.save().catch(() => undefined);
      await notifyImportantVolunteeringUpdate({
        recipientUserId: event.ngoUserId,
        event,
        type: 'event_update',
        title: `Applications Closed: ${event.title}`,
        message: `Applications for '${event.title}' closed automatically at the deadline.`,
        deepLink: `/ngo/events/${event._id}`,
        dedupeKey: `app-close:${event._id}:${event.extensionCount || 0}`,
        now,
      }).catch(() => undefined);
    }
    const registrationNotice = buildRegistrationNotice({
      code: 'APPLICATIONS_CLOSED',
      eventTitle: event.title,
      ngoName,
      deadlineDisplay: effectiveCloseDate.toISOString(),
    });
    res.status(400).json({
      success: false,
      code: 'APPLICATIONS_CLOSED',
      applicationCloseAt: effectiveCloseDate,
      registrationNotice,
      error: 'The application deadline for this event has passed.',
    });
    return;
  }

  if (now.getTime() >= new Date(event.endDate).getTime()) {
    const registrationNotice = buildRegistrationNotice({
      code: 'APPLICATIONS_CLOSED',
      eventTitle: event.title,
      ngoName,
      deadlineDisplay: effectiveCloseDate.toISOString(),
    });
    res.status(400).json({
      success: false,
      code: 'APPLICATIONS_CLOSED',
      registrationNotice,
      error: 'Cannot register for an event that has already ended.',
    });
    return;
  }

  const motivationNote = optionalPlainString(req.body?.motivationNote);
  if (motivationNote.length > 500) {
    res.status(400).json({
      success: false,
      error: 'Motivation note cannot exceed 500 characters.',
    });
    return;
  }

  // Strictly enforce event applicantCategory server-side using StudentProfile graduation data.
  // NEVER trust any client-submitted educationClassification in req.body.
  const resolvedCat = resolveEffectiveApplicantCategory(event);
  if (resolvedCat.applicantCategory !== 'both') {
    const classProfile = await StudentProfile.findOne({userId: studentUser._id})
      .select('graduationMonth graduationYear')
      .lean()
      .catch(() => null);
    const serverClassification = computeEducationClassification(
      classProfile?.graduationMonth ?? null,
      classProfile?.graduationYear ?? null,
      now,
      env.platformTimezone
    );
    const catCheck = evaluateApplicantEligibility(
      resolvedCat.applicantCategory,
      serverClassification
    );
    if (!catCheck.eligible) {
      await Event.updateOne(
        {_id: event._id},
        {$inc: {eligibilityRejectionCount: 1}}
      ).catch(() => undefined);
      await AuditLog.create({
        actorUserId: studentUser._id,
        actorRole: 'student',
        action: 'EVENT_ELIGIBILITY_REJECTED',
        targetUserId: studentUser._id,
        details: {
          eventId: String(event._id),
          eventTitle: event.title,
          applicantCategory: resolvedCat.applicantCategory,
          serverClassification,
          reasonCode: catCheck.code,
        },
        ipAddress: req.ip || '',
      }).catch(() => undefined);

      const registrationNotice = buildRegistrationNotice({
        code: 'NOT_ELIGIBLE',
        eventTitle: event.title,
        ngoName,
        customMessage: catCheck.reason,
      });
      res.status(403).json({
        success: false,
        code: 'APPLICANT_CATEGORY_INELIGIBLE',
        eligibilityCode: catCheck.code,
        applicantCategory: resolvedCat.applicantCategory,
        applicantCategoryLabel: resolvedCat.applicantCategoryLabel,
        educationClassification: serverClassification,
        educationClassificationLabel: catCheck.classificationLabel,
        registrationNotice,
        error: catCheck.reason,
      });
      return;
    }
  }

  // Enforce mandatory eligibility criteria when configured on the event
  if (hasMandatoryEligibilityRules(event)) {
    const [studentProfile, studentPref] = await Promise.all([
      StudentProfile.findOne({userId: studentUser._id})
        .select('userId department yearOfStudy institution skills')
        .lean(),
      StudentPreference.findOne({studentUserId: studentUser._id})
        .select('qualifications skills')
        .lean(),
    ]);
    if (studentProfile) {
      const eligibility = evaluateEventMatchForStudent({
        event,
        studentProfile,
        preference: studentPref
          ? {qualifications: studentPref.qualifications, skills: studentPref.skills}
          : null,
        existingRegistrationStatus: null,
        now,
      });
      if (!eligibility.eligibilityPassed) {
        const registrationNotice = buildRegistrationNotice({
          code: 'NOT_ELIGIBLE',
          eventTitle: event.title,
          ngoName,
          customMessage:
            eligibility.ineligibilityReasons[0] ||
            'You do not meet the mandatory eligibility requirements for this event.',
        });
        res.status(403).json({
          success: false,
          code: 'NOT_ELIGIBLE',
          registrationNotice,
          error:
            eligibility.ineligibilityReasons[0] ||
            'You do not meet the mandatory eligibility requirements for this event.',
          reasons: eligibility.ineligibilityReasons,
        });
        return;
      }
    }
  }

  const overflowBuffer = Math.max(0, Number(event.overflowBuffer || 0));
  const hardApplicationCap = event.maxVolunteers + overflowBuffer;
  const activeApplicationsCount = await Registration.countDocuments({
    eventId: event._id,
    status: {$in: ['pending', 'approved', 'waitlisted'] as unknown as RegistrationStatus[]},
  });
  const isCapacityFull = event.registeredCount >= event.maxVolunteers;
  const isHardCapReached = overflowBuffer > 0
    ? activeApplicationsCount >= hardApplicationCap
    : isCapacityFull;
  const joinWaitlist = req.body?.joinWaitlist === true;
  const waitlistAvailable = event.waitlistEnabled !== false;

  if (overflowBuffer > 0 && activeApplicationsCount >= hardApplicationCap) {
    const registrationNotice = buildRegistrationNotice({
      code: 'WAITLIST_FULL',
      eventTitle: event.title,
      ngoName,
    });
    res.status(409).json({
      success: false,
      code: 'OVERFLOW_BUFFER_FULL',
      maxVolunteers: event.maxVolunteers,
      overflowBuffer,
      hardApplicationCap,
      waitlistAvailable: false,
      registrationNotice,
      error: `This event has reached its total application limit (${event.maxVolunteers} seats + ${overflowBuffer} overflow buffer = ${hardApplicationCap}).`,
    });
    return;
  }

  if (isCapacityFull && overflowBuffer === 0 && !(joinWaitlist && waitlistAvailable)) {
    const registrationNotice = buildRegistrationNotice({
      code: waitlistAvailable ? 'WAITLIST_AVAILABLE' : 'EVENT_FULL',
      eventTitle: event.title,
      ngoName,
      waitlistAvailable,
    });
    res.status(409).json({
      success: false,
      code: 'EVENT_FULL',
      waitlistAvailable,
      registrationNotice,
      error: waitlistAvailable
        ? 'All primary volunteer slots are filled. You may join the waitlist instead.'
        : 'This event has reached maximum approved volunteer capacity.',
    });
    return;
  }

  const autoWaitlistFromOverflow =
    (isCapacityFull || activeApplicationsCount >= event.maxVolunteers) &&
    overflowBuffer > 0 &&
    !isHardCapReached &&
    waitlistAvailable;

  const shouldWaitlist =
    (isCapacityFull && joinWaitlist && waitlistAvailable) ||
    autoWaitlistFromOverflow;

  // Require completed volunteering sector selection (+ teaching prefs if Education) before applying.
  // Users retain full account/profile access and are never locked out.
  const completionPref = await StudentPreference.findOne({studentUserId: studentUser._id})
    .select('interestedSectors sectorOtherDescription teachingPreferences weeklyAvailability')
    .lean()
    .catch(() => null);
  const completion = getProfileCompletionStatus(completionPref);
  if (completion.missingSectorSelection) {
    res.status(403).json({
      success: false,
      code: 'SECTOR_COMPLETION_REQUIRED',
      profileCompletion: completion,
      error:
        'Please complete your volunteering interest sectors (select 1 to 4 sectors) in your profile before applying to events.',
    });
    return;
  }
  if (completion.missingTeachingPreferences) {
    res.status(403).json({
      success: false,
      code: 'TEACHING_PREFERENCES_REQUIRED',
      profileCompletion: completion,
      error:
        'Please complete your Education teaching preferences (subjects, class groups, experience level, and languages) before applying.',
    });
    return;
  }

  const existing = await Registration.findOne({
    eventId: event._id,
    studentUserId: studentUser._id,
  });

  let registration;

  let waitlistPosition: number | null = null;
  if (shouldWaitlist) {
    waitlistPosition = await getNextWaitlistPosition(event._id);
  }

  if (existing) {
    const existingStatus = String(existing.status);
    if ((ACTIVE_REGISTRATION_STATUSES as readonly string[]).includes(existingStatus)) {
      const registrationNotice = buildRegistrationNotice({
        code: 'DUPLICATE',
        eventTitle: event.title,
        ngoName,
      });
      res.status(409).json({
        success: false,
        code: 'DUPLICATE_REGISTRATION',
        registrationNotice,
        error: `You already have an active registration (status: '${normalizeRegistrationStatus(
          existingStatus
        )}') for this event.`,
      });
      return;
    }

    if (existingStatus === 'rejected') {
      res.status(403).json({
        success: false,
        error: 'Your registration for this event was rejected by the organizing NGO.',
      });
      return;
    }

    // Re-applying after previous cancellation
    existing.status = shouldWaitlist ? 'waitlisted' : 'pending';
    existing.motivationNote = motivationNote;
    existing.registeredAt = now;
    existing.cancelledAt = null;
    existing.cancellationReason = '';
    existing.waitlistPosition = shouldWaitlist ? waitlistPosition : null;
    existing.waitlistedAt = shouldWaitlist ? now : null;
    existing.seatOfferedAt = null;
    existing.seatOfferExpiresAt = null;
    await existing.validate();
    await existing.save();
    registration = existing;
  } else {
    try {
      registration = await Registration.create({
        eventId: event._id,
        studentUserId: studentUser._id,
        status: shouldWaitlist ? 'waitlisted' : 'pending',
        motivationNote,
        registeredAt: now,
        waitlistPosition: shouldWaitlist ? waitlistPosition : null,
        waitlistedAt: shouldWaitlist ? now : null,
      });
    } catch (err: unknown) {
      const mongoErr = err as {code?: number};
      if (mongoErr?.code === 11000) {
        res.status(409).json({
          success: false,
          error: 'Duplicate event registration detected.',
        });
        return;
      }
      throw err;
    }
  }

  // Pending & waitlisted registrations intentionally do NOT increment Event.registeredCount.
  await AuditLog.create({
    actorUserId: studentUser._id,
    actorRole: 'student',
    action: shouldWaitlist ? 'EVENT_WAITLIST_JOINED' : 'EVENT_REGISTRATION_SUBMITTED',
    targetUserId: event.ngoUserId,
    details: {
      registrationId: String(registration._id),
      eventId: String(event._id),
      status: shouldWaitlist ? 'waitlisted' : 'pending',
      waitlistPosition: shouldWaitlist ? waitlistPosition : null,
    },
    ipAddress: req.ip || '',
  });

  await Notification.create({
    recipientUserId: event.ngoUserId,
    title: shouldWaitlist
      ? `New Waitlisted Volunteer (${event.title})`
      : `New Volunteer Application (${event.title})`,
    message: shouldWaitlist
      ? `A student joined the waitlist (position #${waitlistPosition}) for '${event.title}'.`
      : `A student volunteer applied to join '${event.title}'. Review and approve or reject in your event roster.`,
    type: shouldWaitlist ? 'waitlist' : 'event',
    relatedEntityId: String(registration._id),
  });

  await notifyRegistrationStatus({
    recipientUserId: studentUser._id,
    event,
    stage: shouldWaitlist ? 'waitlisted' : 'submitted',
    registrationId: registration._id,
    waitlistPosition,
    now,
  });

  const registrationNotice = buildRegistrationNotice({
    code: shouldWaitlist ? 'WAITLISTED' : 'SUBMITTED',
    eventTitle: event.title,
    ngoName,
    customMessage: shouldWaitlist
      ? `All primary slots for ${event.title}, organized by ${ngoName}, are currently filled. You have been added to the waitlist at position #${waitlistPosition}. We will notify you immediately if a spot opens up.`
      : undefined,
  });

  res.status(201).json({
    success: true,
    waitlisted: shouldWaitlist,
    waitlistPosition: shouldWaitlist ? waitlistPosition : null,
    registrationNotice,
    message: shouldWaitlist
      ? `Event is currently full. You have been added to the waitlist at position #${waitlistPosition}.`
      : 'Registration submitted and pending NGO approval.',
    registration,
  });
}

// ============================================================================
// NGO Event Management (/api/ngo/events)
// ============================================================================

export async function createNgoEvent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const body = (req.body || {}) as Record<string, unknown>;

  const title = assertPlainString(body.title, 'Event title');
  const description = assertPlainString(body.description, 'Event description');
  const category = assertPlainString(body.category, 'Event category');
  const location = assertPlainString(body.location, 'Event location');
  const isRemote = Boolean(body.isRemote === true || body.isRemote === 'true');

  const startDate = parseDateInput(body.startDate, 'Start date');
  const endDate = parseDateInput(body.endDate, 'End date');
  const registrationDeadline = parseDateInput(
    body.registrationDeadline,
    'Registration deadline'
  );

  const maxVolunteers = Number(body.maxVolunteers);
  const creditAwardMode = (optionalPlainString(body.creditAwardMode) ||
    'per_event') as CreditAwardMode;
  if (creditAwardMode !== 'per_event' && creditAwardMode !== 'per_hour') {
    res.status(400).json({
      success: false,
      error: 'creditAwardMode must be per_event or per_hour.',
    });
    return;
  }

  const creditsOffered = Number(body.creditsOffered);
  const maxCreditsPerEvent =
    body.maxCreditsPerEvent !== undefined
      ? Number(body.maxCreditsPerEvent)
      : creditsOffered;

  const requestedStatus = (optionalPlainString(body.status) || 'published') as EventStatus;
  if (requestedStatus !== 'draft' && requestedStatus !== 'published') {
    res.status(400).json({
      success: false,
      error: "Initial event status must be 'draft' or 'published'.",
    });
    return;
  }

  const sectorCheck = validateEventSectorInput(
    body.sector,
    body.sectorOtherDescription,
    {required: requestedStatus === 'published'}
  );
  if (!sectorCheck.ok) {
    res.status(400).json({
      success: false,
      code: 'INVALID_EVENT_SECTOR',
      error: sectorCheck.error,
    });
    return;
  }

  const applicantCategoryCheck = validateApplicantCategoryInput(body.applicantCategory, {
    required: requestedStatus === 'published',
  });
  if (!applicantCategoryCheck.ok) {
    res.status(400).json({
      success: false,
      code: 'APPLICANT_CATEGORY_REQUIRED',
      error: applicantCategoryCheck.error,
    });
    return;
  }
  const initialApplicantCategory: ApplicantCategory =
    applicantCategoryCheck.category ?? 'both';
  const applicantCategoryDefaulted = applicantCategoryCheck.category === null;

  const ruleCheck = validateEventCoreRules({
    startDate,
    endDate,
    registrationDeadline,
    maxVolunteers,
    registeredCount: 0,
    creditAwardMode,
    creditsOffered,
    maxCreditsPerEvent,
  });
  if (!ruleCheck.valid) {
    res.status(400).json({success: false, error: ruleCheck.error});
    return;
  }

  const requiredSkills = normalizeSkillsInput(body.requiredSkills);
  const requiredQualifications =
    body.requiredQualifications !== undefined
      ? normalizeStringList(body.requiredQualifications, {maxItems: 20, maxLength: 80})
      : [];
  const timingSlot = parseOptionalTimingSlot(body.timingSlot, startDate);
  const eligibilityCriteria =
    body.eligibilityCriteria !== undefined
      ? parseEligibilityCriteriaInput(body.eligibilityCriteria)
      : {departments: [], yearsOfStudy: [], institutions: []};
  const waitlistEnabled =
    body.waitlistEnabled !== undefined ? Boolean(body.waitlistEnabled) : true;
  const matchingConfig = parseOptionalMatchingConfig(body.matchingConfig);

  let minVolunteers: number | null = null;
  if (body.minVolunteers !== undefined && body.minVolunteers !== null && body.minVolunteers !== '') {
    const parsedMin = Number(body.minVolunteers);
    if (!Number.isInteger(parsedMin) || parsedMin < 1 || parsedMin > maxVolunteers) {
      res.status(400).json({
        success: false,
        error: 'minVolunteers must be an integer between 1 and maxVolunteers.',
      });
      return;
    }
    minVolunteers = parsedMin;
  }

  let overflowBuffer = 0;
  if (body.overflowBuffer !== undefined && body.overflowBuffer !== null && body.overflowBuffer !== '') {
    const parsedBuffer = Number(body.overflowBuffer);
    if (!Number.isInteger(parsedBuffer) || parsedBuffer < 0 || parsedBuffer > 2000) {
      res.status(400).json({
        success: false,
        error: 'overflowBuffer must be an integer between 0 and 2000.',
      });
      return;
    }
    overflowBuffer = parsedBuffer;
  }

  const eventTimezone =
    body.eventTimezone !== undefined && body.eventTimezone !== ''
      ? (() => {
          const tz = optionalPlainString(body.eventTimezone);
          if (!isValidIanaTimezone(tz)) {
            const err = new Error(`Invalid IANA eventTimezone '${tz}'.`) as Error & {statusCode?: number};
            err.statusCode = 400;
            throw err;
          }
          return tz;
        })()
      : normalizeEventTimezone(undefined);

  // Strict policy: all newly created events are always 'enforced' (no legacy bypass).
  const scheduleMode: 'enforced' = 'enforced';
  const now = new Date();

  const isOutdoor = Boolean(body.isOutdoor === true || body.isOutdoor === 'true');
  const safetyInstructions = optionalPlainString(body.safetyInstructions).slice(0, 2500);
  const eventCity = optionalPlainString(body.eventCity).slice(0, 80);
  const eventArea = optionalPlainString(body.eventArea).slice(0, 120);
  const eventPincode = optionalPlainString(body.eventPincode).replace(/\D/g, '').slice(0, 6);

  // Offline events must ALWAYS be created and published >= 25 calendar days before startDate.
  // Online events must be published >= 10 calendar days before startDate.
  const shouldEnforceLeadTime = !isRemote || requestedStatus === 'published';
  const policy = validateEventSchedulePolicy({
    isRemote,
    startDate,
    endDate,
    registrationDeadline,
    eventTimezone,
    now,
    enforceLeadTime: shouldEnforceLeadTime,
    enforceDeadlineRange: isRemote && requestedStatus === 'published',
  });
  if (!policy.valid) {
    res.status(400).json({
      success: false,
      code: policy.code,
      minAdvanceDays: policy.minAdvanceDays,
      daysBeforeStart: policy.daysBeforeStart,
      eventTimezone: policy.eventTimezone,
      applicationOpenAt: policy.applicationOpenAt,
      originalApplicationCloseAt: policy.originalApplicationCloseAt,
      error: policy.error,
    });
    return;
  }

  if (isOutdoor && requestedStatus === 'published') {
    res.status(400).json({
      success: false,
      code: 'OUTDOOR_SAFETY_REQUIRED',
      error:
        'Outdoor events must be saved as Draft first. Complete and accept the Outdoor-Event Responsibility Agreement before publishing.',
    });
    return;
  }

  const isPublishedNow = requestedStatus === 'published';
  const applicationOpenAt = isPublishedNow ? now : null;
  const originalApplicationCloseAt = isPublishedNow
    ? policy.originalApplicationCloseAt
    : null;
  const effectiveDeadline = isPublishedNow
    ? policy.originalApplicationCloseAt
    : isRemote
      ? registrationDeadline
      : addCalendarDaysInTimezone(now, OFFLINE_APPLICATION_WINDOW_DAYS, eventTimezone);

  const event = await Event.create({
    ngoUserId: ngoUser._id,
    title,
    description,
    category,
    sector: sectorCheck.sector,
    sectorOtherDescription: sectorCheck.sectorOtherDescription,
    sectorClassificationStatus: sectorCheck.sector ? 'classified' : 'requires_classification',
    sectorChangeHistory: sectorCheck.sector
      ? [
          {
            previousSector: null,
            previousOtherDescription: null,
            newSector: sectorCheck.sector,
            newOtherDescription: sectorCheck.sectorOtherDescription,
            changedByUserId: ngoUser._id,
            changedByRole: 'ngo',
            note: 'Initial sector selected during event creation.',
            changedAt: now,
          },
        ]
      : [],
    applicantCategory: initialApplicantCategory,
    applicantCategoryDefaulted,
    applicantCategoryChangeHistory: applicantCategoryCheck.category
      ? [
          {
            previousCategory: null,
            newCategory: applicantCategoryCheck.category,
            changedByUserId: ngoUser._id,
            changedByRole: 'ngo',
            note: 'Initial applicant category selected during event creation.',
            changedAt: now,
          },
        ]
      : [],
    eligibilityRejectionCount: 0,
    location,
    isRemote,
    startDate,
    endDate,
    registrationDeadline: effectiveDeadline,
    maxVolunteers,
    overflowBuffer,
    minVolunteers,
    registeredCount: 0,
    creditAwardMode,
    creditsOffered,
    maxCreditsPerEvent,
    requiredSkills,
    requiredQualifications,
    timingSlot,
    eligibilityCriteria,
    waitlistEnabled,
    matchingConfig,
    status: requestedStatus,
    publishedAt: isPublishedNow ? now : null,
    eventTimezone,
    applicationOpenAt,
    originalApplicationCloseAt,
    extendedApplicationCloseAt: null,
    applicationCloseAt: effectiveDeadline,
    applicationScheduleMode: scheduleMode,
    recruitmentStatus: deriveRecruitmentStatus({
      eventStatus: requestedStatus,
      applicationScheduleMode: scheduleMode,
      applicationOpenAt,
      applicationCloseAt: effectiveDeadline,
      extendedApplicationCloseAt: null,
      registrationDeadline: effectiveDeadline,
      registeredCount: 0,
      maxVolunteers,
      minVolunteers,
      extensionCount: 0,
      now,
    }),
    requiresAdminException: false,
    adminExceptionStatus: 'none',
    isOutdoor,
    safetyDeclarationStatus: isOutdoor ? 'pending' : 'not_required',
    safetyInstructions,
    eventCity,
    eventArea,
    eventPincode,
  });

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'EVENT_CREATED',
    targetUserId: ngoUser._id,
    details: {
      eventId: String(event._id),
      title: event.title,
      status: event.status,
      isRemote: event.isRemote,
      eventTimezone: event.eventTimezone,
      applicationScheduleMode: event.applicationScheduleMode,
      applicationOpenAt: event.applicationOpenAt,
      originalApplicationCloseAt: event.originalApplicationCloseAt,
      creditAwardMode: event.creditAwardMode,
      creditsOffered: event.creditsOffered,
      maxCreditsPerEvent: event.maxCreditsPerEvent,
    },
    ipAddress: req.ip || '',
  });

  let autoInvitedCount = 0;
  if (event.status === 'published') {
    await notifyImportantVolunteeringUpdate({
      recipientUserId: event.ngoUserId,
      event,
      type: 'event_update',
      title: `Applications Opened: ${event.title}`,
      message: event.isRemote
        ? `Applications for your online event '${event.title}' are now open until ${new Date(effectiveDeadline).toUTCString()}.`
        : `The ${OFFLINE_APPLICATION_WINDOW_DAYS}-day application window for '${event.title}' is now open until ${new Date(effectiveDeadline).toUTCString()}.`,
      deepLink: `/ngo/events/${event._id}`,
      dedupeKey: `app-open:${event._id}`,
      now,
    }).catch(() => undefined);

    try {
      const inviteRes = await generateInvitationsForEvent({
        event,
        source: 'auto_publish',
        round: 1,
      });
      autoInvitedCount = inviteRes.invitedCount;
    } catch {
      // Do not break event creation in legacy mocked test environments
    }

    await notifyStudentsMatchingEventSector(event, {
      now,
      reason: 'event_published',
    }).catch(() => undefined);
  }

  res.status(201).json({
    success: true,
    message: `Event '${event.title}' created (${event.status}).`,
    event,
    autoInvitedCount,
  });
}

export async function listNgoEvents(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const statusParam = optionalPlainString(req.query.status);

  const filter: Record<string, unknown> = {ngoUserId: ngoUser._id};
  if (statusParam) {
    if (
      !['draft', 'published', 'ongoing', 'completed', 'cancelled'].includes(statusParam)
    ) {
      res.status(400).json({success: false, error: 'Invalid event status filter.'});
      return;
    }
    filter.status = statusParam;
  }

  const [total, events] = await Promise.all([
    Event.countDocuments(filter),
    Event.find(filter)
      .sort({startDate: -1, createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const eventIds = events.map((e) => e._id);
  const registrations =
    eventIds.length > 0
      ? await Registration.find({eventId: {$in: eventIds}})
          .select('eventId status')
          .lean()
      : [];

  const countsByEvent = new Map<string, {pending: number; approved: number}>();
  for (const r of registrations) {
    const key = String(r.eventId);
    const current = countsByEvent.get(key) || {pending: 0, approved: 0};
    if (r.status === 'pending') current.pending++;
    else if (isApprovedRegistrationStatus(String(r.status))) current.approved++;
    countsByEvent.set(key, current);
  }

  const items = events.map((ev) => {
    const counts = countsByEvent.get(String(ev._id)) || {pending: 0, approved: 0};
    return {
      ...ev,
      pendingCount: counts.pending,
      approvedCount: ev.registeredCount,
    };
  });

  res.status(200).json({
    success: true,
    events: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function getNgoEventDetail(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEvent(req.params.eventId, req.authUser!._id);

  const [pendingCount, approvedCount, taskCount, attendanceCount] = await Promise.all([
    Registration.countDocuments({eventId: event._id, status: 'pending'}),
    Registration.countDocuments({
      eventId: event._id,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
    }),
    Task.countDocuments({eventId: event._id}),
    Attendance.countDocuments({eventId: event._id}),
  ]);

  res.status(200).json({
    success: true,
    event,
    stats: {
      pendingCount,
      approvedCount,
      taskCount,
      attendanceCount,
    },
  });
}

export async function updateNgoEvent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);

  if (event.status === 'completed' || event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: `Cannot edit an event in '${event.status}' status.`,
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const creditRuleFieldTouched =
    'creditAwardMode' in body ||
    'creditsOffered' in body ||
    'maxCreditsPerEvent' in body;

  if (creditRuleFieldTouched) {
    const hasIssuedCredits = await CreditTransaction.exists({eventId: event._id});
    if (hasIssuedCredits) {
      res.status(409).json({
        success: false,
        error:
          'Cannot modify credit award mode or credit caps after credits have been issued for this event.',
      });
      return;
    }
  }

  const prevSnapshot = {
    startDate: new Date(event.startDate).toISOString(),
    endDate: new Date(event.endDate).toISOString(),
    timingSlot: event.timingSlot || 'flexible',
    location: event.location,
    isRemote: Boolean(event.isRemote),
    registrationDeadline: new Date(event.registrationDeadline).toISOString(),
    maxVolunteers: event.maxVolunteers,
    minVolunteers: event.minVolunteers ?? null,
  };

  // Never allow downgrading from enforced to legacy via update
  if (
    'applicationScheduleMode' in body &&
    body.applicationScheduleMode === 'legacy' &&
    event.applicationScheduleMode !== 'legacy'
  ) {
    res.status(400).json({
      success: false,
      code: 'SCHEDULE_MODE_LOCKED',
      error: 'Events cannot switch to legacy scheduling mode to bypass scheduling rules.',
    });
    return;
  }

  const now = new Date();
  const isLegacyPublished =
    event.applicationScheduleMode === 'legacy' &&
    (event.status === 'published' || event.status === 'ongoing');

  const prevIsRemote = Boolean(event.isRemote);
  const prevStartDate = new Date(event.startDate);
  const prevEndDate = new Date(event.endDate);
  const prevDeadline = new Date(event.registrationDeadline);
  const prevTimezone = normalizeEventTimezone(event.eventTimezone);

  if ('title' in body) event.title = assertPlainString(body.title, 'Event title');
  if ('description' in body) {
    event.description = assertPlainString(body.description, 'Event description');
  }
  if ('category' in body) {
    event.category = assertPlainString(body.category, 'Event category');
  }
  const prevSector = event.sector ?? null;
  const prevSectorOther = event.sectorOtherDescription ?? null;
  let sectorChanged = false;
  if ('sector' in body || 'sectorOtherDescription' in body) {
    const nextSectorRaw = 'sector' in body ? body.sector : event.sector;
    const nextOtherRaw =
      'sectorOtherDescription' in body
        ? body.sectorOtherDescription
        : event.sectorOtherDescription;
    const sectorCheck = validateEventSectorInput(nextSectorRaw, nextOtherRaw, {
      required: event.status === 'published' || event.status === 'ongoing',
    });
    if (!sectorCheck.ok) {
      res.status(400).json({
        success: false,
        code: 'INVALID_EVENT_SECTOR',
        error: sectorCheck.error,
      });
      return;
    }
    if (
      sectorCheck.sector !== prevSector ||
      (sectorCheck.sectorOtherDescription ?? null) !== prevSectorOther
    ) {
      event.sector = sectorCheck.sector;
      event.sectorOtherDescription = sectorCheck.sectorOtherDescription;
      event.sectorClassificationStatus = sectorCheck.sector
        ? 'classified'
        : 'requires_classification';
      const history = Array.isArray(event.sectorChangeHistory)
        ? [...event.sectorChangeHistory]
        : [];
      history.push({
        previousSector: prevSector,
        previousOtherDescription: prevSectorOther,
        newSector: sectorCheck.sector,
        newOtherDescription: sectorCheck.sectorOtherDescription,
        changedByUserId: ngoUser._id,
        changedByRole: 'ngo',
        note: 'Sector updated by organizing NGO.',
        changedAt: now,
      });
      event.sectorChangeHistory = history.slice(-25);
      sectorChanged = true;
    }
  }
  const prevApplicantCategory = event.applicantCategory ?? null;
  const prevApplicantCategoryDefaulted = Boolean(event.applicantCategoryDefaulted);
  let applicantCategoryChanged = false;
  if ('applicantCategory' in body) {
    const catCheck = validateApplicantCategoryInput(body.applicantCategory, {
      required: event.status === 'published' || event.status === 'ongoing',
    });
    if (!catCheck.ok) {
      res.status(400).json({
        success: false,
        code: 'INVALID_APPLICANT_CATEGORY',
        error: catCheck.error,
      });
      return;
    }
    if (catCheck.category) {
      if (catCheck.category !== prevApplicantCategory || prevApplicantCategoryDefaulted) {
        event.applicantCategory = catCheck.category;
        event.applicantCategoryDefaulted = false;
        const catHistory = Array.isArray(event.applicantCategoryChangeHistory)
          ? [...event.applicantCategoryChangeHistory]
          : [];
        catHistory.push({
          previousCategory: prevApplicantCategoryDefaulted ? null : prevApplicantCategory,
          newCategory: catCheck.category,
          changedByUserId: ngoUser._id,
          changedByRole: 'ngo',
          note: 'Applicant category updated by organizing NGO. Existing applications preserved.',
          changedAt: now,
        });
        event.applicantCategoryChangeHistory = catHistory.slice(-25);
        applicantCategoryChanged = true;
      }
    }
  }
  if ('location' in body) {
    event.location = assertPlainString(body.location, 'Event location');
  }
  if ('isRemote' in body) {
    const nextIsRemote = Boolean(body.isRemote === true || body.isRemote === 'true');
    if (nextIsRemote !== prevIsRemote && event.status !== 'draft') {
      res.status(400).json({
        success: false,
        code: 'EVENT_TYPE_CHANGE_NOT_ALLOWED_AFTER_PUBLISH',
        error:
          'Cannot switch an event between online and offline after publication. Create a new event instead so scheduling rules are preserved.',
      });
      return;
    }
    event.isRemote = nextIsRemote;
  }
  if ('eventTimezone' in body && body.eventTimezone !== undefined && body.eventTimezone !== '') {
    const tz = optionalPlainString(body.eventTimezone);
    if (!isValidIanaTimezone(tz)) {
      res.status(400).json({
        success: false,
        error: `Invalid IANA eventTimezone '${tz}'.`,
      });
      return;
    }
    event.eventTimezone = tz;
  }
  if ('startDate' in body) {
    event.startDate = parseDateInput(body.startDate, 'Start date');
  }
  if ('endDate' in body) {
    event.endDate = parseDateInput(body.endDate, 'End date');
  }
  const deadlineFieldTouched = 'registrationDeadline' in body;
  if (deadlineFieldTouched) {
    event.registrationDeadline = parseDateInput(
      body.registrationDeadline,
      'Registration deadline'
    );
  }
  if ('maxVolunteers' in body) {
    event.maxVolunteers = Number(body.maxVolunteers);
  }
  if ('overflowBuffer' in body) {
    const parsedBuffer = Number(body.overflowBuffer ?? 0);
    if (!Number.isInteger(parsedBuffer) || parsedBuffer < 0 || parsedBuffer > 2000) {
      res.status(400).json({
        success: false,
        error: 'overflowBuffer must be an integer between 0 and 2000.',
      });
      return;
    }
    event.overflowBuffer = parsedBuffer;
  }

  const scheduleFieldsTouched =
    Boolean(event.isRemote) !== prevIsRemote ||
    new Date(event.startDate).getTime() !== prevStartDate.getTime() ||
    new Date(event.endDate).getTime() !== prevEndDate.getTime() ||
    new Date(event.registrationDeadline).getTime() !== prevDeadline.getTime() ||
    normalizeEventTimezone(event.eventTimezone) !== prevTimezone;

  if (scheduleFieldsTouched && !isLegacyPublished) {
    const nextTz = normalizeEventTimezone(event.eventTimezone);
    const isDraft = event.status === 'draft';
    const refDate = isDraft
      ? now
      : event.publishedAt
        ? new Date(event.publishedAt)
        : event.applicationOpenAt
          ? new Date(event.applicationOpenAt)
          : now;
    const minReq = event.isRemote ? ONLINE_MIN_ADVANCE_DAYS : OFFLINE_MIN_ADVANCE_DAYS;
    const mustCheckLead = !event.isRemote || !isDraft;

    if (mustCheckLead) {
      const daysFromRef = calendarDaysBetween(refDate, event.startDate, nextTz);
      if (daysFromRef < minReq) {
        const typeLabel = event.isRemote ? 'Online' : 'Offline';
        res.status(400).json({
          success: false,
          code: event.isRemote
            ? 'ONLINE_MIN_ADVANCE_REQUIRED'
            : 'OFFLINE_MIN_ADVANCE_REQUIRED',
          minAdvanceDays: minReq,
          daysBeforeStart: daysFromRef,
          error: `${typeLabel} events must be scheduled at least ${minReq} calendar days before the event date (${nextTz}). Only ${daysFromRef} calendar day(s) remain from ${isDraft ? 'today' : 'publication'}.`,
        });
        return;
      }
    }

    if (!isDraft && !event.isRemote) {
      const currentEffectiveClose = new Date(
        event.extendedApplicationCloseAt || event.applicationCloseAt || prevDeadline
      );
      if (
        deadlineFieldTouched &&
        new Date(event.registrationDeadline).getTime() !== currentEffectiveClose.getTime()
      ) {
        res.status(400).json({
          success: false,
          code: 'DEADLINE_LOCKED_BY_POLICY',
          error:
            'Offline event deadlines are locked to the 20-calendar-day application window. Use the one-time 2-calendar-day extension if applications are insufficient.',
        });
        return;
      }
      if (currentEffectiveClose.getTime() > new Date(event.startDate).getTime()) {
        res.status(400).json({
          success: false,
          code: 'OFFLINE_MIN_ADVANCE_REQUIRED',
          error:
            'Cannot move the event start date earlier than the active application closing deadline.',
        });
        return;
      }
    }

    if (!isDraft && event.isRemote) {
      const openAt = event.applicationOpenAt ? new Date(event.applicationOpenAt) : refDate;
      if (new Date(event.registrationDeadline).getTime() <= openAt.getTime()) {
        res.status(400).json({
          success: false,
          code: 'INVALID_REGISTRATION_DEADLINE',
          error:
            'Online event registration deadline must be later than the application opening time.',
        });
        return;
      }
      if (new Date(event.registrationDeadline).getTime() > new Date(event.startDate).getTime()) {
        res.status(400).json({
          success: false,
          code: 'INVALID_REGISTRATION_DEADLINE',
          error:
            'Online event registration deadline cannot be after the scheduled event start date.',
        });
        return;
      }
      event.applicationCloseAt = event.registrationDeadline;
      if ((event.extensionCount || 0) === 0) {
        event.originalApplicationCloseAt = event.registrationDeadline;
      }
    }
  }
  if ('minVolunteers' in body) {
    if (body.minVolunteers === null || body.minVolunteers === '') {
      event.minVolunteers = null;
    } else {
      const parsedMin = Number(body.minVolunteers);
      if (!Number.isInteger(parsedMin) || parsedMin < 1 || parsedMin > 5000) {
        res.status(400).json({
          success: false,
          error: 'minVolunteers must be an integer between 1 and 5000, or null.',
        });
        return;
      }
      event.minVolunteers = parsedMin;
    }
  }
  if ('creditAwardMode' in body) {
    const mode = assertPlainString(body.creditAwardMode, 'creditAwardMode');
    if (mode !== 'per_event' && mode !== 'per_hour') {
      res.status(400).json({
        success: false,
        error: 'creditAwardMode must be per_event or per_hour.',
      });
      return;
    }
    event.creditAwardMode = mode;
  }
  if ('creditsOffered' in body) {
    event.creditsOffered = Number(body.creditsOffered);
  }
  if ('maxCreditsPerEvent' in body) {
    event.maxCreditsPerEvent = Number(body.maxCreditsPerEvent);
  }
  if ('requiredSkills' in body) {
    event.requiredSkills = normalizeSkillsInput(body.requiredSkills);
  }
  if ('requiredQualifications' in body) {
    event.requiredQualifications = normalizeStringList(body.requiredQualifications, {
      maxItems: 20,
      maxLength: 80,
    });
  }
  if ('timingSlot' in body) {
    event.timingSlot = parseOptionalTimingSlot(body.timingSlot, event.startDate);
  }
  if ('eligibilityCriteria' in body) {
    event.eligibilityCriteria = parseEligibilityCriteriaInput(body.eligibilityCriteria);
  }
  if ('waitlistEnabled' in body) {
    event.waitlistEnabled = Boolean(body.waitlistEnabled);
  }
  if ('matchingConfig' in body) {
    event.matchingConfig = parseOptionalMatchingConfig(body.matchingConfig);
  }

  if (
    typeof event.minVolunteers === 'number' &&
    event.minVolunteers > event.maxVolunteers
  ) {
    res.status(400).json({
      success: false,
      error: 'minVolunteers cannot exceed maxVolunteers.',
    });
    return;
  }

  const ruleCheck = validateEventCoreRules({
    startDate: event.startDate,
    endDate: event.endDate,
    registrationDeadline: event.registrationDeadline,
    maxVolunteers: event.maxVolunteers,
    registeredCount: event.registeredCount,
    creditAwardMode: event.creditAwardMode,
    creditsOffered: event.creditsOffered,
    maxCreditsPerEvent: event.maxCreditsPerEvent,
  });
  if (!ruleCheck.valid) {
    res.status(400).json({success: false, error: ruleCheck.error});
    return;
  }

  await event.validate();
  await event.save();

  const nextSnapshot = {
    startDate: new Date(event.startDate).toISOString(),
    endDate: new Date(event.endDate).toISOString(),
    timingSlot: event.timingSlot || 'flexible',
    location: event.location,
    isRemote: Boolean(event.isRemote),
    registrationDeadline: new Date(event.registrationDeadline).toISOString(),
    maxVolunteers: event.maxVolunteers,
    minVolunteers: event.minVolunteers ?? null,
  };

  const previousValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  const changedKeys: string[] = [];
  for (const key of Object.keys(prevSnapshot) as Array<keyof typeof prevSnapshot>) {
    if (prevSnapshot[key] !== nextSnapshot[key]) {
      previousValues[key] = prevSnapshot[key];
      newValues[key] = nextSnapshot[key];
      changedKeys.push(key);
    }
  }

  if (changedKeys.length > 0) {
    const dateChanged = changedKeys.includes('startDate') || changedKeys.includes('endDate');
    const timingChanged = changedKeys.includes('timingSlot');
    const locationChanged =
      changedKeys.includes('location') || changedKeys.includes('isRemote');
    const deadlineChanged = changedKeys.includes('registrationDeadline');
    const capacityChanged =
      changedKeys.includes('maxVolunteers') || changedKeys.includes('minVolunteers');

    let changeType: EventUpdateChangeType = 'general';
    if (dateChanged && (locationChanged || timingChanged)) {
      changeType = 'rescheduled';
    } else if (dateChanged) {
      changeType = 'date_change';
    } else if (timingChanged) {
      changeType = 'timing_change';
    } else if (locationChanged) {
      changeType = 'location_change';
    } else if (deadlineChanged && !capacityChanged) {
      changeType = 'deadline_extended';
    } else if (capacityChanged && !deadlineChanged) {
      changeType = 'capacity_adjusted';
    }

    let affectedCount = 0;
    try {
      affectedCount = await Registration.countDocuments({
        eventId: event._id,
        status: {$in: [...ACTIVE_REGISTRATION_STATUSES] as unknown as string[]},
      } as Record<string, unknown>);
    } catch {
      affectedCount = 0;
    }

    await recordEventUpdate({
      eventId: event._id,
      ngoUserId: ngoUser._id,
      changeType,
      summary: `Event updated: ${changedKeys.join(', ')}.`,
      previousValues,
      newValues,
      affectedCount,
    });

    await notifyEventUpdate({
      event,
      changeType,
      summary: `Event '${event.title}' updated: ${changedKeys.join(', ')}.`,
      previousValues,
      newValues,
    }).catch(() => undefined);
  }

  if (sectorChanged) {
    await AuditLog.create({
      actorUserId: ngoUser._id,
      actorRole: 'ngo',
      action: 'EVENT_SECTOR_UPDATED',
      targetUserId: ngoUser._id,
      details: {
        eventId: String(event._id),
        title: event.title,
        previousSector: prevSector,
        previousOtherDescription: prevSectorOther,
        newSector: event.sector ?? null,
        newOtherDescription: event.sectorOtherDescription ?? null,
      },
      ipAddress: req.ip || '',
    }).catch(() => undefined);

    if (event.status === 'published' && event.sector) {
      await notifyStudentsMatchingEventSector(event, {
        now,
        reason: 'sector_updated',
      }).catch(() => undefined);
    }
  }

  if (applicantCategoryChanged) {
    await AuditLog.create({
      actorUserId: ngoUser._id,
      actorRole: 'ngo',
      action: 'EVENT_APPLICANT_CATEGORY_UPDATED',
      targetUserId: ngoUser._id,
      details: {
        eventId: String(event._id),
        title: event.title,
        previousCategory: prevApplicantCategoryDefaulted ? null : prevApplicantCategory,
        newCategory: event.applicantCategory ?? 'both',
        existingApplicationsPreserved: true,
      },
      ipAddress: req.ip || '',
    }).catch(() => undefined);
  }

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'EVENT_UPDATED',
    targetUserId: ngoUser._id,
    details: {eventId: String(event._id), title: event.title, changedKeys},
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: 'Event updated successfully.',
    event,
  });
}

async function transitionOwnedEvent(
  req: AuthenticatedRequest,
  res: Response,
  nextStatus: EventStatus
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);
  const cancellationReason = optionalPlainString(req.body?.cancellationReason);

  assertValidEventTransition({
    currentStatus: event.status,
    nextStatus,
    cancellationReason,
    startDate: event.startDate,
    endDate: event.endDate,
    now: nextStatus === 'published' ? new Date() : undefined,
  });

  let affectedStudentIds: mongoose.Types.ObjectId[] = [];

  if (nextStatus === 'cancelled') {
    const [existingAttendance, existingCredits] = await Promise.all([
      Attendance.findOne({eventId: event._id}).select('_id').lean(),
      CreditTransaction.exists({eventId: event._id}),
    ]);

    if (existingAttendance || existingCredits) {
      res.status(409).json({
        success: false,
        error:
          'Cannot cancel this event after volunteer attendance has been recorded or credits have been issued.',
      });
      return;
    }

    const activeRegs = await Registration.find({
      eventId: event._id,
      status: {$in: [...ACTIVE_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
    })
      .select('studentUserId')
      .lean();
    affectedStudentIds = activeRegs.map((r) => r.studentUserId);

    await runOptionalTransaction(async (session) => {
      event.status = 'cancelled';
      event.cancelledAt = new Date();
      event.cancellationReason = cancellationReason;
      event.registeredCount = 0;
      await event.save(session ? {session} : undefined);

      await Registration.updateMany(
        {
          eventId: event._id,
          status: {$in: [...ACTIVE_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
        },
        {
          $set: {
            status: 'cancelled',
            cancelledAt: new Date(),
            cancellationReason: `Event cancelled by NGO: ${cancellationReason}`,
          },
        },
        session ? {session} : undefined
      );
    });

    for (const studentUserId of affectedStudentIds) {
      await Notification.create({
        recipientUserId: studentUserId,
        title: `Event Cancelled: ${event.title}`,
        message: `'${event.title}' was cancelled by the organizing NGO. Reason: ${cancellationReason}`,
        type: 'event',
        relatedEntityId: String(event._id),
      });
    }

    await recordEventUpdate({
      eventId: event._id,
      ngoUserId: ngoUser._id,
      changeType: 'cancelled',
      summary: `Event cancelled. Reason: ${cancellationReason}`,
      previousValues: {status: 'published'},
      newValues: {status: 'cancelled', cancellationReason},
      affectedCount: affectedStudentIds.length,
    });

    await notifyEventUpdate({
      event,
      changeType: 'cancelled',
      summary: `'${event.title}' was cancelled by the organizing NGO. Reason: ${cancellationReason}`,
      previousValues: {status: 'published'},
      newValues: {status: 'cancelled', cancellationReason},
      extraRecipientIds: affectedStudentIds,
      skipInAppForIds: affectedStudentIds,
    }).catch(() => undefined);
  } else {
    const now = new Date();
    if (nextStatus === 'published') {
      // Mandatory Volunteering Sector selection before publishing
      const publishSectorCheck = validateEventSectorInput(
        event.sector,
        event.sectorOtherDescription,
        {required: true}
      );
      if (!publishSectorCheck.ok) {
        res.status(400).json({
          success: false,
          code: 'EVENT_SECTOR_REQUIRED',
          error: publishSectorCheck.error,
        });
        return;
      }

      // Mandatory applicant category selection before publishing
      if (event.applicantCategoryDefaulted === true || !isValidApplicantCategory(event.applicantCategory)) {
        res.status(400).json({
          success: false,
          code: 'APPLICANT_CATEGORY_REQUIRED',
          error:
            'Please select "Who can apply for this event?" (Students only, Non-students / Graduates only, or Both students and non-students) before publishing.',
        });
        return;
      }

      // Strictly enforce scheduling rules for ALL newly published events (no legacy or exception bypass).
      const policy = validateEventSchedulePolicy({
        isRemote: Boolean(event.isRemote),
        startDate: new Date(event.startDate),
        endDate: new Date(event.endDate),
        registrationDeadline: new Date(event.registrationDeadline),
        eventTimezone: event.eventTimezone,
        now,
        enforceLeadTime: true,
        enforceDeadlineRange: Boolean(event.isRemote),
      });
      if (!policy.valid) {
        res.status(400).json({
          success: false,
          code: policy.code,
          minAdvanceDays: policy.minAdvanceDays,
          daysBeforeStart: policy.daysBeforeStart,
          eventTimezone: policy.eventTimezone,
          error: policy.error,
        });
        return;
      }

      const safetyCheck = await isOutdoorSafetyReadyForPublish(event);
      if (!safetyCheck.ready) {
        res.status(400).json({
          success: false,
          code: 'OUTDOOR_SAFETY_REQUIRED',
          error: safetyCheck.error,
        });
        return;
      }

      event.applicationScheduleMode = 'enforced';
      event.requiresAdminException = false;
      event.adminExceptionStatus = 'none';
      event.publishedAt = now;
      event.applicationOpenAt = now;
      event.originalApplicationCloseAt = policy.originalApplicationCloseAt;
      event.extendedApplicationCloseAt = null;
      event.applicationCloseAt = policy.originalApplicationCloseAt;
      event.registrationDeadline = policy.originalApplicationCloseAt;
    }
    event.status = nextStatus;
    if (nextStatus === 'published') {
      event.recruitmentStatus = deriveRecruitmentStatus({
        eventStatus: 'published',
        applicationScheduleMode: 'enforced',
        applicationOpenAt: event.applicationOpenAt,
        applicationCloseAt: event.applicationCloseAt,
        extendedApplicationCloseAt: event.extendedApplicationCloseAt,
        registrationDeadline: event.registrationDeadline,
        registeredCount: event.registeredCount,
        maxVolunteers: event.maxVolunteers,
        minVolunteers: event.minVolunteers,
        extensionCount: event.extensionCount || 0,
        now,
      });
      event.lifecycleStage =
        event.recruitmentStatus === 'open' ? 'applications_open' : 'published';
    }
    if (nextStatus === 'ongoing') {
      event.lifecycleStage = 'ongoing';
    }
    if (nextStatus === 'completed') {
      event.completedAt = new Date();
      event.recruitmentStatus = 'completed';
      event.lifecycleStage = 'completed';
    }
    await event.save();
  }

  let autoInvitedCount = 0;
  if (nextStatus === 'published') {
    await notifyImportantVolunteeringUpdate({
      recipientUserId: event.ngoUserId,
      event,
      type: 'event_update',
      title: `Applications Opened: ${event.title}`,
      message: event.isRemote
        ? `Applications for your online event '${event.title}' are now open until ${new Date(event.registrationDeadline).toUTCString()}.`
        : `The ${OFFLINE_APPLICATION_WINDOW_DAYS}-day application window for '${event.title}' is now open until ${new Date(event.registrationDeadline).toUTCString()}.`,
      deepLink: `/ngo/events/${event._id}`,
      dedupeKey: `app-open:${event._id}`,
      now: event.publishedAt || new Date(),
    }).catch(() => undefined);

    try {
      const inviteRes = await generateInvitationsForEvent({
        event,
        source: 'auto_publish',
        round: 1,
      });
      autoInvitedCount = inviteRes.invitedCount;
    } catch {
      // Do not break event publishing in legacy mocked test environments
    }

    await notifyNearbyEligibleStudentsForEvent(event, event.publishedAt || new Date()).catch(
      () => undefined
    );
    await notifyStudentsMatchingEventSector(event, {
      now: event.publishedAt || new Date(),
      reason: 'event_published',
    }).catch(() => undefined);
  } else if (nextStatus === 'completed') {
    await triggerPostEventCompletionHook(event._id).catch(() => undefined);
  }

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: `EVENT_${nextStatus.toUpperCase()}`,
    targetUserId: ngoUser._id,
    details: {
      eventId: String(event._id),
      status: event.status,
      cancellationReason: nextStatus === 'cancelled' ? cancellationReason : undefined,
      notifiedVolunteers: affectedStudentIds.length,
      autoInvitedCount: nextStatus === 'published' ? autoInvitedCount : undefined,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: `Event transitioned to '${event.status}'.`,
    event,
    ...(nextStatus === 'published' ? {autoInvitedCount} : {}),
  });
}

export async function publishNgoEvent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  await transitionOwnedEvent(req, res, 'published');
}

export async function startNgoEvent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  await transitionOwnedEvent(req, res, 'ongoing');
}

export async function completeNgoEvent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  await transitionOwnedEvent(req, res, 'completed');
}

export async function cancelNgoEvent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  await transitionOwnedEvent(req, res, 'cancelled');
}

// ============================================================================
// NGO Registration Approval & Rejection
// ============================================================================

export async function listNgoEventRegistrations(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEvent(req.params.eventId, req.authUser!._id);
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const statusParam = optionalPlainString(req.query.status);

  const filter: Record<string, unknown> = {eventId: event._id};
  if (statusParam) {
    if (statusParam === 'approved') {
      filter.status = {$in: [...APPROVED_REGISTRATION_STATUSES]};
    } else if (['pending', 'waitlisted', 'rejected', 'cancelled'].includes(statusParam)) {
      filter.status = statusParam;
    } else {
      res.status(400).json({success: false, error: 'Invalid registration status filter.'});
      return;
    }
  }

  const rawClassParam = req.query.classification;
  const normalizedClassFilter = normalizeClassificationFilter(rawClassParam);
  if (normalizedClassFilter === 'invalid') {
    res.status(400).json({
      success: false,
      error: 'Invalid classification filter. Use all, student, graduate, or pending_graduation_info.',
    });
    return;
  }
  const classificationParam = normalizedClassFilter;

  const allRegs = await Registration.find(filter)
    .sort({registeredAt: -1, createdAt: -1})
    .lean();

  const studentIds = allRegs.map((r) => r.studentUserId);
  const [profiles, users, preferences] = await Promise.all([
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select(
            'userId fullName institution department yearOfStudy skills bio totalCredits graduationMonth graduationYear educationClassification'
          )
          .lean()
      : [],
    studentIds.length > 0
      ? User.find({_id: {$in: studentIds}})
          .select('uniquePlatformId')
          .lean()
      : [],
    studentIds.length > 0
      ? StudentPreference.find({studentUserId: {$in: studentIds}})
          .select('studentUserId interestedSectors teachingPreferences')
          .lean()
          .catch(() => [])
      : [],
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const prefMap = new Map(preferences.map((p) => [String(p.studentUserId), p]));
  const evalNow = new Date();

  const enrichedAll = allRegs.map((reg) => {
    const profile = profileMap.get(String(reg.studentUserId)) || null;
    const u = userMap.get(String(reg.studentUserId)) || null;
    const pref = prefMap.get(String(reg.studentUserId)) || null;
    const rawStatus = String(reg.status);
    const computedClassification: EducationClassification = profile
      ? computeEducationClassification(
          profile.graduationMonth ?? null,
          profile.graduationYear ?? null,
          evalNow,
          env.platformTimezone
        )
      : 'pending_graduation_info';

    return {
      ...reg,
      status: normalizeRegistrationStatus(rawStatus),
      legacyStatus: rawStatus === 'registered' ? 'registered' : undefined,
      volunteer: profile
        ? {
            studentUserId: reg.studentUserId,
            uniquePlatformId: u?.uniquePlatformId || null,
            fullName: profile.fullName,
            institution: profile.institution,
            department: profile.department,
            yearOfStudy: profile.yearOfStudy,
            skills: profile.skills,
            bio: profile.bio,
            totalCredits: profile.totalCredits,
            graduationMonth: profile.graduationMonth ?? null,
            graduationYear: profile.graduationYear ?? null,
            graduationLabel: formatGraduationLabel(
              profile.graduationMonth,
              profile.graduationYear
            ),
            educationClassification: computedClassification,
            educationClassificationLabel:
              getEducationClassificationDisplayLabel(computedClassification),
            interestedSectors: pref?.interestedSectors || [],
            teachingPreferences: pref?.teachingPreferences
              ? {
                  subjects: pref.teachingPreferences.subjects || [],
                  otherSubjectDescription: pref.teachingPreferences.otherSubjectDescription || '',
                  classGroups: pref.teachingPreferences.classGroups || [],
                  experienceLevel: pref.teachingPreferences.experienceLevel || null,
                  preferredLanguages: pref.teachingPreferences.preferredLanguages || [],
                  selfDeclared: true,
                }
              : null,
          }
        : null,
    };
  });

  const classificationCounts = {
    student: 0,
    graduate: 0,
    pending_graduation_info: 0,
  };
  for (const row of enrichedAll) {
    const key = row.volunteer?.educationClassification || 'pending_graduation_info';
    classificationCounts[key] += 1;
  }

  const filtered = classificationParam
    ? enrichedAll.filter(
        (row) =>
          (row.volunteer?.educationClassification || 'pending_graduation_info') ===
          classificationParam
      )
    : enrichedAll;

  const total = filtered.length;
  const pagedItems = filtered.slice(skip, skip + limit);

  res.status(200).json({
    success: true,
    registrations: pagedItems,
    classificationCounts,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function approveNgoRegistration(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {registrationId} = req.params;
  if (!mongoose.isValidObjectId(registrationId)) {
    res.status(400).json({success: false, error: 'Invalid registration ID.'});
    return;
  }

  const registration = await Registration.findById(registrationId);
  if (!registration) {
    res.status(404).json({success: false, error: 'Registration not found.'});
    return;
  }

  const event = await Event.findById(registration.eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Associated event not found.'});
    return;
  }

  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you do not own this event.',
    });
    return;
  }

  if (event.status !== 'published' && event.status !== 'ongoing') {
    res.status(400).json({
      success: false,
      error: `Cannot approve registrations while event status is '${event.status}'.`,
    });
    return;
  }

  const transitionCheck = validateRegistrationTransition({
    currentStatus: normalizeRegistrationStatus(String(registration.status)),
    nextStatus: 'approved',
  });
  if (!transitionCheck.valid) {
    res.status(400).json({success: false, error: transitionCheck.error});
    return;
  }

  let updatedRegistration: IRegistration | null = null;
  let updatedEvent: IEvent | null = null;

  await runOptionalTransaction(async (session) => {
    const incremented = await Event.findOneAndUpdate(
      {
        _id: event._id,
        status: {$in: ['published', 'ongoing']},
        $expr: {$lt: ['$registeredCount', '$maxVolunteers']},
      },
      {$inc: {registeredCount: 1}},
      session ? {new: true, session} : {new: true}
    );

    if (!incremented) {
      const err = new Error(
        'Event has reached maximum volunteer capacity or is no longer open for approvals.'
      ) as Error & {statusCode?: number};
      err.statusCode = 409;
      throw err;
    }

    const approvedReg = await Registration.findOneAndUpdate(
      {_id: registration._id, status: 'pending'},
      {
        $set: {
          status: 'approved',
          reviewedByNgoId: ngoUser._id,
          reviewedAt: new Date(),
          rejectionReason: '',
        },
      },
      session ? {new: true, session} : {new: true}
    );

    if (!approvedReg) {
      // Compensate seat increment if running without multi-document MongoDB transaction
      if (!session) {
        await Event.findOneAndUpdate(
          {_id: event._id, registeredCount: {$gt: 0}},
          {$inc: {registeredCount: -1}}
        ).catch(() => undefined);
      }
      const err = new Error(
        'Registration is no longer pending (modified concurrently).'
      ) as Error & {statusCode?: number};
      err.statusCode = 409;
      throw err;
    }

    updatedEvent = incremented;
    updatedRegistration = approvedReg;
  });

  const finalEvent = updatedEvent as IEvent | null;

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'REGISTRATION_APPROVED',
    targetUserId: registration.studentUserId,
    details: {
      registrationId: String(registration._id),
      eventId: String(event._id),
      registeredCountAfter: finalEvent?.registeredCount ?? event.registeredCount + 1,
    },
    ipAddress: req.ip || '',
  });

  await Notification.create({
    recipientUserId: registration.studentUserId,
    title: `Registration Approved: ${event.title}`,
    message: `Your registration for '${event.title}' has been approved by the organizing NGO.`,
    type: 'event',
    relatedEntityId: String(event._id),
  });

  await notifyRegistrationStatus({
    recipientUserId: registration.studentUserId,
    event,
    stage: 'approved',
    registrationId: registration._id,
    skipInApp: true,
  });

  if (finalEvent?.isOutdoor) {
    await notifyOutdoorSafetyInstructions({
      recipientUserId: registration.studentUserId,
      event: finalEvent,
    }).catch(() => undefined);
  }

  if (finalEvent && finalEvent.registeredCount >= finalEvent.maxVolunteers) {
    finalEvent.recruitmentStatus = 'overflow';
    await finalEvent.save().catch(() => undefined);
    await notifyImportantVolunteeringUpdate({
      recipientUserId: finalEvent.ngoUserId,
      event: finalEvent,
      type: 'event_update',
      title: `Capacity Reached: ${finalEvent.title}`,
      message: `Approved volunteers reached maximum capacity (${finalEvent.maxVolunteers}). New applicants will be blocked or waitlisted.`,
      deepLink: `/ngo/events/${finalEvent._id}`,
      dedupeKey: `cap-reached:${finalEvent._id}`,
    }).catch(() => undefined);
  }

  // Record explainable selection score snapshot in decisionHistory asynchronously-safe
  try {
    const scoreRes = await computeApplicantSelectionScore({
      event: finalEvent || event,
      studentUserId: registration.studentUserId,
    });
    await Registration.updateOne(
      {_id: registration._id},
      {
        $set: {
          selectionScore: scoreRes.totalScore,
          selectionBreakdown: scoreRes.breakdown,
          selectionReasons: scoreRes.reasons.slice(0, 10),
          estimatedDistanceKm: scoreRes.distanceEstimate.distanceKm,
        },
        $push: {
          decisionHistory: {
            decision: 'approved',
            reason: 'Approved by organizing NGO representative.',
            actorUserId: ngoUser._id,
            actorRole: 'ngo',
            scoreAtDecision: scoreRes.totalScore,
            decidedAt: new Date(),
          },
        },
      }
    );
  } catch {
    // Do not break legacy mocked environments
  }

  res.status(200).json({
    success: true,
    message: 'Volunteer registration approved.',
    registration: updatedRegistration,
    registeredCount: finalEvent?.registeredCount,
  });
}

export async function rejectNgoRegistration(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {registrationId} = req.params;
  if (!mongoose.isValidObjectId(registrationId)) {
    res.status(400).json({success: false, error: 'Invalid registration ID.'});
    return;
  }

  const rejectionReason = assertPlainString(
    req.body?.rejectionReason ?? req.body?.reason,
    'Rejection reason'
  );

  const registration = await Registration.findById(registrationId);
  if (!registration) {
    res.status(404).json({success: false, error: 'Registration not found.'});
    return;
  }

  const event = await Event.findById(registration.eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Associated event not found.'});
    return;
  }

  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you do not own this event.',
    });
    return;
  }

  const transitionCheck = validateRegistrationTransition({
    currentStatus: normalizeRegistrationStatus(String(registration.status)),
    nextStatus: 'rejected',
    rejectionReason,
  });
  if (!transitionCheck.valid) {
    res.status(400).json({success: false, error: transitionCheck.error});
    return;
  }

  const rejectedReg = await Registration.findOneAndUpdate(
    {_id: registration._id, status: 'pending'},
    {
      $set: {
        status: 'rejected',
        reviewedByNgoId: ngoUser._id,
        reviewedAt: new Date(),
        rejectionReason,
      },
      $push: {
        decisionHistory: {
          decision: 'rejected',
          reason: rejectionReason,
          actorUserId: ngoUser._id,
          actorRole: 'ngo',
          scoreAtDecision: registration.selectionScore ?? null,
          decidedAt: new Date(),
        },
      },
    },
    {new: true}
  );

  if (!rejectedReg) {
    res.status(409).json({
      success: false,
      error: 'Registration is no longer pending.',
    });
    return;
  }

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'REGISTRATION_REJECTED',
    targetUserId: registration.studentUserId,
    details: {
      registrationId: String(registration._id),
      eventId: String(event._id),
      rejectionReason,
    },
    ipAddress: req.ip || '',
  });

  await Notification.create({
    recipientUserId: registration.studentUserId,
    title: `Registration Update: ${event.title}`,
    message: `Your registration for '${event.title}' was not approved. Reason: ${rejectionReason}`,
    type: 'event',
    relatedEntityId: String(event._id),
  });

  await notifyRegistrationStatus({
    recipientUserId: registration.studentUserId,
    event,
    stage: 'rejected',
    registrationId: registration._id,
    reason: rejectionReason,
    skipInApp: true,
  });

  res.status(200).json({
    success: true,
    message: 'Volunteer registration rejected.',
    registration: rejectedReg,
  });
}

// ============================================================================
// NGO Task Creation & Allocation (/api/ngo)
// ============================================================================

export async function createNgoEventTask(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);

  if (event.status === 'completed' || event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: `Cannot create tasks for an event in '${event.status}' status.`,
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const assignedToStudentId = assertPlainString(
    body.assignedToStudentId,
    'Assigned volunteer studentUserId'
  );
  if (!mongoose.isValidObjectId(assignedToStudentId)) {
    res.status(400).json({success: false, error: 'Invalid assignedToStudentId.'});
    return;
  }

  const title = assertPlainString(body.title, 'Task title');
  const description = optionalPlainString(body.description);
  const priority = (optionalPlainString(body.priority) || 'medium') as TaskPriority;
  if (!ALLOWED_TASK_PRIORITIES.has(priority)) {
    res.status(400).json({
      success: false,
      error: 'Task priority must be low, medium, or high.',
    });
    return;
  }

  let dueDate: Date | null = null;
  if (body.dueDate !== undefined && body.dueDate !== null && body.dueDate !== '') {
    dueDate = parseDateInput(body.dueDate, 'Due date');
  }

  const approvedReg = await Registration.findOne({
    eventId: event._id,
    studentUserId: assignedToStudentId,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
  }).lean();

  if (!approvedReg) {
    res.status(400).json({
      success: false,
      error:
        'Tasks can only be allocated to volunteers with an approved registration for this event.',
    });
    return;
  }

  let proofConfig;
  try {
    proofConfig = parseAndValidateTaskProofConfig(body.proofConfig);
  } catch (err) {
    const e = err as Error & {statusCode?: number};
    res.status(e.statusCode || 400).json({success: false, error: e.message});
    return;
  }

  const task = await Task.create({
    eventId: event._id,
    ngoUserId: ngoUser._id,
    assignedToStudentId,
    title,
    description,
    priority,
    status: 'assigned',
    dueDate,
    proofConfig,
    proofStatus: proofConfig.required ? 'awaiting_submission' : 'not_required',
  });

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'TASK_CREATED',
    targetUserId: assignedToStudentId as unknown as mongoose.Types.ObjectId,
    details: {
      taskId: String(task._id),
      eventId: String(event._id),
      title: task.title,
      priority: task.priority,
      proofRequired: proofConfig.required,
      minProofImages: proofConfig.required ? proofConfig.minImages : 0,
      maxProofImages: proofConfig.required ? proofConfig.maxImages : 0,
    },
    ipAddress: req.ip || '',
  });

  const taskDeepLink = `/dashboard?tab=tasks&eventId=${encodeURIComponent(String(event._id))}&taskId=${encodeURIComponent(String(task._id))}`;
  const proofHint = proofConfig.required
    ? ` Image proof required (${proofConfig.minImages}-${proofConfig.maxImages} image${proofConfig.maxImages === 1 ? '' : 's'}).`
    : '';

  const taskNotif = await Notification.create({
    recipientUserId: assignedToStudentId,
    title: `New Task Assigned (${event.title})`,
    message: `You were assigned '${task.title}' (${task.priority} priority) for '${event.title}'.${proofHint}`,
    type: 'task',
    relatedEntityId: String(task._id),
    eventId: event._id,
    deepLink: taskDeepLink,
  });

  await enqueueEmailForExistingNotification({
    recipientUserId: assignedToStudentId,
    notificationId: taskNotif?._id || null,
    type: 'task',
    category: 'transactional',
    priority: 'normal',
    eventId: event._id,
    title: `New Task Assigned (${event.title})`,
    message: `You were assigned '${task.title}' (${task.priority} priority) for '${event.title}'.${proofHint}`,
    dedupeKey: `task:assigned:${String(task._id)}`,
    deepLink: taskDeepLink,
    badgeText: 'Task Allocation',
  });

  res.status(201).json({
    success: true,
    message: 'Task created and assigned to approved volunteer.',
    task: serializeTaskForClient(task, 'ngo'),
  });
}

export async function listNgoEventTasks(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEvent(req.params.eventId, req.authUser!._id);
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const statusParam = optionalPlainString(req.query.status);
  const studentFilter = optionalPlainString(req.query.assignedToStudentId);

  const filter: Record<string, unknown> = {eventId: event._id};
  if (statusParam) {
    if (!ALLOWED_TASK_STATUSES.has(statusParam as TaskStatus)) {
      res.status(400).json({success: false, error: 'Invalid task status filter.'});
      return;
    }
    filter.status = statusParam;
  }
  if (studentFilter) {
    if (!mongoose.isValidObjectId(studentFilter)) {
      res.status(400).json({success: false, error: 'Invalid assignedToStudentId filter.'});
      return;
    }
    filter.assignedToStudentId = studentFilter;
  }

  const [total, tasks] = await Promise.all([
    Task.countDocuments(filter),
    Task.find(filter)
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const studentIds = [...new Set(tasks.map((t) => String(t.assignedToStudentId)))];
  const [profiles, users] =
    studentIds.length > 0
      ? await Promise.all([
          StudentProfile.find({userId: {$in: studentIds}})
            .select('userId fullName institution department')
            .lean(),
          User.find({_id: {$in: studentIds}})
            .select('_id uniquePlatformId')
            .lean(),
        ])
      : [[], []];
  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const platformIdMap = new Map(
    users.map((u) => [String(u._id), u.uniquePlatformId || null])
  );

  const items = tasks.map((task) => {
    const profile = profileMap.get(String(task.assignedToStudentId));
    return {
      ...serializeTaskForClient(
        task as unknown as Record<string, unknown> & {_id: unknown},
        'ngo'
      ),
      assignee: profile
        ? {
            ...profile,
            uniquePlatformId:
              platformIdMap.get(String(task.assignedToStudentId)) || null,
          }
        : null,
    };
  });

  res.status(200).json({
    success: true,
    tasks: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function updateNgoTask(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {taskId} = req.params;
  if (!mongoose.isValidObjectId(taskId)) {
    res.status(400).json({success: false, error: 'Invalid task ID.'});
    return;
  }

  const task = await Task.findById(taskId);
  if (!task) {
    res.status(404).json({success: false, error: 'Task not found.'});
    return;
  }

  if (String(task.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you do not own this task.',
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  let reassigned = false;

  if ('assignedToStudentId' in body) {
    const newStudentId = assertPlainString(
      body.assignedToStudentId,
      'assignedToStudentId'
    );
    if (!mongoose.isValidObjectId(newStudentId)) {
      res.status(400).json({success: false, error: 'Invalid assignedToStudentId.'});
      return;
    }
    const approvedReg = await Registration.findOne({
      eventId: task.eventId,
      studentUserId: newStudentId,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
    }).lean();
    if (!approvedReg) {
      res.status(400).json({
        success: false,
        error: 'Tasks can only be assigned to approved volunteers for this event.',
      });
      return;
    }
    reassigned = String(task.assignedToStudentId) !== newStudentId;
    task.assignedToStudentId = newStudentId as unknown as mongoose.Types.ObjectId;
    if (reassigned) {
      task.manualOverride = true;
    }
  }

  if ('title' in body) task.title = assertPlainString(body.title, 'Task title');
  if ('description' in body) {
    task.description = optionalPlainString(body.description);
  }
  if ('priority' in body) {
    const priority = assertPlainString(body.priority, 'Priority') as TaskPriority;
    if (!ALLOWED_TASK_PRIORITIES.has(priority)) {
      res.status(400).json({
        success: false,
        error: 'Priority must be low, medium, or high.',
      });
      return;
    }
    task.priority = priority;
  }
  if ('proofConfig' in body) {
    let nextProofConfig;
    try {
      nextProofConfig = parseAndValidateTaskProofConfig(body.proofConfig);
    } catch (err) {
      const e = err as Error & {statusCode?: number};
      res.status(e.statusCode || 400).json({success: false, error: e.message});
      return;
    }
    const hasSubmissions =
      Array.isArray(task.proofSubmissions) && task.proofSubmissions.length > 0;
    if (hasSubmissions && !nextProofConfig.required) {
      res.status(400).json({
        success: false,
        error:
          'Cannot disable image proof requirement after proof submissions have already been recorded.',
      });
      return;
    }
    if (task.proofStatus === 'approved' && nextProofConfig.required) {
      res.status(400).json({
        success: false,
        error: 'Cannot modify image proof rules after task completion is already approved.',
      });
      return;
    }
    task.proofConfig = nextProofConfig;
    if (!hasSubmissions) {
      task.proofStatus = nextProofConfig.required
        ? 'awaiting_submission'
        : 'not_required';
    }
  }
  if ('status' in body) {
    const status = assertPlainString(body.status, 'Task status') as TaskStatus;
    if (!ALLOWED_TASK_STATUSES.has(status)) {
      res.status(400).json({
        success: false,
        error: 'Task status must be assigned, in_progress, or completed.',
      });
      return;
    }
    if (
      task.proofConfig?.required &&
      status === 'completed' &&
      task.proofStatus !== 'approved'
    ) {
      res.status(400).json({
        success: false,
        code: 'PROOF_APPROVAL_REQUIRED',
        error:
          'This task requires image proof. Review and approve a submitted proof entry before marking it completed.',
      });
      return;
    }
    task.status = status;
    task.completedAt = status === 'completed' ? task.completedAt || new Date() : null;
  }
  if ('dueDate' in body) {
    task.dueDate =
      body.dueDate === null || body.dueDate === ''
        ? null
        : parseDateInput(body.dueDate, 'Due date');
  }

  await task.validate();
  await task.save();

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'TASK_UPDATED',
    targetUserId: task.assignedToStudentId,
    details: {
      taskId: String(task._id),
      eventId: String(task.eventId),
      status: task.status,
      reassigned,
    },
    ipAddress: req.ip || '',
  });

  if (reassigned) {
    const reassignDeepLink = `/dashboard?tab=tasks&eventId=${encodeURIComponent(String(task.eventId))}&taskId=${encodeURIComponent(String(task._id))}`;
    const reassignNotif = await Notification.create({
      recipientUserId: task.assignedToStudentId,
      title: 'Task Assigned to You',
      message: `You were assigned task '${task.title}'.`,
      type: 'task',
      relatedEntityId: String(task._id),
      eventId: task.eventId,
      deepLink: reassignDeepLink,
    });

    await enqueueEmailForExistingNotification({
      recipientUserId: task.assignedToStudentId,
      notificationId: reassignNotif?._id || null,
      type: 'task',
      category: 'transactional',
      priority: 'normal',
      eventId: task.eventId,
      title: 'Task Assigned to You',
      message: `You were assigned task '${task.title}'.`,
      dedupeKey: `task:reassigned:${String(task._id)}:${String(task.assignedToStudentId)}`,
      deepLink: reassignDeepLink,
      badgeText: 'Task Allocation',
    });
  }

  res.status(200).json({
    success: true,
    message: 'Task updated successfully.',
    task: serializeTaskForClient(task, 'ngo'),
  });
}

export async function deleteNgoTask(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {taskId} = req.params;
  if (!mongoose.isValidObjectId(taskId)) {
    res.status(400).json({success: false, error: 'Invalid task ID.'});
    return;
  }

  const task = await Task.findById(taskId);
  if (!task) {
    res.status(404).json({success: false, error: 'Task not found.'});
    return;
  }
  if (String(task.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you do not own this task.',
    });
    return;
  }

  await Task.deleteOne({_id: task._id});

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'TASK_DELETED',
    targetUserId: task.assignedToStudentId,
    details: {
      taskId: String(task._id),
      eventId: String(task.eventId),
      title: task.title,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: 'Task deleted.',
  });
}

// ============================================================================
// NGO Attendance Marking, Verification & Event Credits (/api/ngo)
// ============================================================================

export async function listNgoEventAttendance(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEvent(req.params.eventId, req.authUser!._id);
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);

  const regFilter = {
    eventId: event._id,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
  };

  const [total, approvedRegs] = await Promise.all([
    Registration.countDocuments(regFilter),
    Registration.find(regFilter)
      .sort({registeredAt: 1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const studentIds = approvedRegs.map((r) => r.studentUserId);
  const [profiles, users, attendances, credits] = await Promise.all([
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select('userId fullName institution department totalCredits')
          .lean()
      : [],
    studentIds.length > 0
      ? User.find({_id: {$in: studentIds}})
          .select('uniquePlatformId')
          .lean()
      : [],
    studentIds.length > 0
      ? Attendance.find({eventId: event._id, studentUserId: {$in: studentIds}}).lean()
      : [],
    studentIds.length > 0
      ? CreditTransaction.find({
          eventId: event._id,
          studentUserId: {$in: studentIds},
        }).lean()
      : [],
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const attMap = new Map(attendances.map((a) => [String(a.studentUserId), a]));

  const netCreditsByStudent = new Map<string, number>();
  for (const tx of credits) {
    const key = String(tx.studentUserId);
    netCreditsByStudent.set(
      key,
      roundCredits((netCreditsByStudent.get(key) || 0) + Number(tx.credits || 0))
    );
  }

  const roster = approvedRegs.map((reg) => {
    const sid = String(reg.studentUserId);
    const profile = profileMap.get(sid) || null;
    const u = userMap.get(sid) || null;
    const att = attMap.get(sid) || null;
    return {
      studentUserId: reg.studentUserId,
      uniquePlatformId: u?.uniquePlatformId || null,
      fullName: profile?.fullName || 'Student Volunteer',
      institution: profile?.institution || '',
      department: profile?.department || '',
      attendance: att
        ? {
            ...att,
            verificationStatus: att.verificationStatus || 'marked',
          }
        : null,
      netCreditsIssued: netCreditsByStudent.get(sid) || 0,
    };
  });

  res.status(200).json({
    success: true,
    roster,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function markNgoEventAttendance(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);

  if (event.status === 'draft' || event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: `Cannot mark attendance for an event in '${event.status}' status.`,
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const studentUserId = assertPlainString(body.studentUserId, 'studentUserId');
  if (!mongoose.isValidObjectId(studentUserId)) {
    res.status(400).json({success: false, error: 'Invalid studentUserId.'});
    return;
  }

  const status = assertPlainString(body.status, 'Attendance status') as AttendanceStatus;
  if (!ALLOWED_ATTENDANCE_STATUSES.has(status)) {
    res.status(400).json({
      success: false,
      error: 'Attendance status must be present, absent, or excused.',
    });
    return;
  }

  const hoursServed =
    status === 'present'
      ? Number(body.hoursServed)
      : body.hoursServed !== undefined
        ? Number(body.hoursServed)
        : 0;
  const notes = optionalPlainString(body.notes);

  const approvedReg = await Registration.findOne({
    eventId: event._id,
    studentUserId,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
  }).lean();
  if (!approvedReg) {
    res.status(400).json({
      success: false,
      error: 'Attendance can only be marked for volunteers with an approved registration.',
    });
    return;
  }

  let attendance = await Attendance.findOne({
    eventId: event._id,
    studentUserId,
  });

  if (attendance) {
    if (attendance.verificationStatus === 'verified') {
      res.status(409).json({
        success: false,
        error:
          'This attendance record is already verified. Use the attendance verification endpoint to audit or reverse credits.',
      });
      return;
    }
    attendance.status = status;
    attendance.hoursServed = hoursServed;
    attendance.notes = notes;
    attendance.markedByNgoId = ngoUser._id;
    attendance.markedAt = new Date();
  } else {
    attendance = new Attendance({
      eventId: event._id,
      studentUserId,
      markedByNgoId: ngoUser._id,
      status,
      hoursServed,
      notes,
      markedAt: new Date(),
      verificationStatus: 'marked',
    });
  }

  await attendance.validate();
  await attendance.save();

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'ATTENDANCE_MARKED',
    targetUserId: attendance.studentUserId,
    details: {
      attendanceId: String(attendance._id),
      eventId: String(event._id),
      status: attendance.status,
      hoursServed: attendance.hoursServed,
    },
    ipAddress: req.ip || '',
  });

  const attNotif = await Notification.create({
    recipientUserId: attendance.studentUserId,
    title: `Attendance Marked (${event.title})`,
    message: `Your attendance for '${event.title}' was marked as '${attendance.status}' (${attendance.hoursServed} hrs). Credits are issued once verified.`,
    type: 'attendance',
    relatedEntityId: String(attendance._id),
  });

  await enqueueEmailForExistingNotification({
    recipientUserId: attendance.studentUserId,
    notificationId: attNotif?._id || null,
    type: 'attendance',
    category: 'transactional',
    priority: 'normal',
    eventId: event._id,
    title: `Attendance Marked (${event.title})`,
    message: `Your attendance for '${event.title}' was marked as '${attendance.status}' (${attendance.hoursServed} hrs). Credits are issued once verified.`,
    dedupeKey: `att:marked:${String(attendance._id)}:${attendance.status}:${attendance.hoursServed}`,
    deepLink: '/dashboard?tab=attendance',
    badgeText: 'Attendance Update',
  });

  res.status(200).json({
    success: true,
    message: 'Attendance marked (awaiting verification for credit calculation).',
    attendance,
  });
}

export async function verifyNgoAttendance(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {attendanceId} = req.params;
  if (!mongoose.isValidObjectId(attendanceId)) {
    res.status(400).json({success: false, error: 'Invalid attendance ID.'});
    return;
  }

  const attendance = await Attendance.findById(attendanceId);
  if (!attendance) {
    res.status(404).json({success: false, error: 'Attendance record not found.'});
    return;
  }

  const event = await loadOwnedEvent(String(attendance.eventId), ngoUser._id);
  if (event.status === 'draft' || event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: `Cannot verify attendance for an event in '${event.status}' status.`,
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const prevStatus = attendance.status;
  const prevHours = attendance.hoursServed;
  const prevAttendanceState = {
    status: attendance.status,
    hoursServed: attendance.hoursServed,
    verificationStatus: attendance.verificationStatus,
    verifiedByNgoId: attendance.verifiedByNgoId,
    verifiedAt: attendance.verifiedAt,
    verificationNotes: attendance.verificationNotes,
  };

  if ('status' in body) {
    const nextStatus = assertPlainString(body.status, 'Attendance status') as AttendanceStatus;
    if (!ALLOWED_ATTENDANCE_STATUSES.has(nextStatus)) {
      res.status(400).json({
        success: false,
        error: 'Attendance status must be present, absent, or excused.',
      });
      return;
    }
    attendance.status = nextStatus;
    if (nextStatus !== 'present' && !('hoursServed' in body)) {
      attendance.hoursServed = 0;
    }
  }
  if ('hoursServed' in body) {
    attendance.hoursServed = Number(body.hoursServed);
  }
  if ('verificationNotes' in body) {
    attendance.verificationNotes = optionalPlainString(body.verificationNotes);
  }

  // Protect against silently altering hoursServed after unreversed positive credits exist
  const existingCredits = await CreditTransaction.find({
    eventId: event._id,
    studentUserId: attendance.studentUserId,
  }).lean();
  const netCreditsBefore = roundCredits(
    existingCredits.reduce((sum, tx) => sum + Number(tx.credits || 0), 0)
  );

  if (
    netCreditsBefore > 0 &&
    attendance.status === 'present' &&
    prevStatus === 'present' &&
    attendance.hoursServed !== prevHours
  ) {
    res.status(409).json({
      success: false,
      error:
        'Earned credits have already been issued for this attendance record. Reverse credits by verifying status as absent/excused with a reversalReason before adjusting hours.',
    });
    return;
  }

  const issuedCertBefore = await Certificate.findOne({
    eventId: event._id,
    studentUserId: attendance.studentUserId,
    status: 'issued',
  });

  const reversalReason = optionalPlainString(body.reversalReason);
  if (
    (netCreditsBefore > 0 || Boolean(issuedCertBefore)) &&
    attendance.status !== 'present' &&
    !reversalReason
  ) {
    res.status(400).json({
      success: false,
      error:
        'A reversalReason is required when correcting credited or certified attendance to absent or excused.',
    });
    return;
  }

  attendance.verificationStatus = 'verified';
  attendance.verifiedByNgoId = ngoUser._id;
  attendance.verifiedAt = new Date();
  await attendance.validate();
  await attendance.save();

  let creditOutcome: unknown = null;
  let revokedCertificate: unknown = null;

  try {
    if (attendance.status === 'present') {
      creditOutcome = await issueCreditsForVerifiedAttendance({
        attendanceId: attendance._id,
        awardedByNgoId: ngoUser._id,
        ipAddress: req.ip || '',
      });
    } else if (netCreditsBefore > 0) {
      const reversalRes = await reverseCreditsForAttendance({
        attendanceId: attendance._id,
        reversedByNgoId: ngoUser._id,
        reason: reversalReason,
        ipAddress: req.ip || '',
      });
      creditOutcome = reversalRes;
      revokedCertificate = reversalRes.revokedCertificate || null;
    } else if (issuedCertBefore) {
      const combinedReason = `Automatic revocation due to attendance reversal (${attendance.status}): ${reversalReason}`.slice(
        0,
        500
      );
      const revRes = await revokeCertificate({
        certificateId: issuedCertBefore._id,
        revokedByUserId: ngoUser._id,
        actorRole: 'ngo',
        reason: combinedReason,
        trigger: 'attendance_or_credit_reversal',
        ipAddress: req.ip || '',
      });
      revokedCertificate = revRes.certificate;
    }
  } catch (outcomeErr) {
    // Compensating restore of attendance if credit reversal or certificate revocation fails
    attendance.status = prevAttendanceState.status;
    attendance.hoursServed = prevAttendanceState.hoursServed;
    attendance.verificationStatus = prevAttendanceState.verificationStatus;
    attendance.verifiedByNgoId = prevAttendanceState.verifiedByNgoId;
    attendance.verifiedAt = prevAttendanceState.verifiedAt;
    attendance.verificationNotes = prevAttendanceState.verificationNotes;
    await attendance.save().catch(() => undefined);
    throw outcomeErr;
  }

  if (attendance.status === 'present') {
    await triggerPostAttendanceVerificationHook(attendance._id).catch(() => undefined);
  }

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'ATTENDANCE_VERIFIED',
    targetUserId: attendance.studentUserId,
    details: {
      attendanceId: String(attendance._id),
      eventId: String(event._id),
      status: attendance.status,
      hoursServed: attendance.hoursServed,
      verificationNotes: attendance.verificationNotes || '',
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: revokedCertificate
      ? 'Attendance verified, credits adjusted, and issued certificate automatically revoked.'
      : 'Attendance verified.',
    attendance,
    creditOutcome,
    revokedCertificate,
  });
}

export async function listNgoEventCredits(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEvent(req.params.eventId, req.authUser!._id);
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);

  const [allTxs, pagedTxs, totalCount] = await Promise.all([
    CreditTransaction.find({eventId: event._id}).lean(),
    CreditTransaction.find({eventId: event._id})
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
    CreditTransaction.countDocuments({eventId: event._id}),
  ]);

  let totalIssued = 0;
  let totalReversed = 0;
  for (const tx of allTxs) {
    const val = Number(tx.credits || 0);
    if (val > 0) totalIssued += val;
    else totalReversed += Math.abs(val);
  }

  const studentIds = [...new Set(pagedTxs.map((t) => String(t.studentUserId)))];
  const [profiles, users] = await Promise.all([
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select('userId fullName institution totalCredits')
          .lean()
      : [],
    studentIds.length > 0
      ? User.find({_id: {$in: studentIds}})
          .select('uniquePlatformId')
          .lean()
      : [],
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const transactions = pagedTxs.map((tx) => {
    const sid = String(tx.studentUserId);
    const p = profileMap.get(sid) || null;
    const u = userMap.get(sid) || null;
    return {
      ...tx,
      student: p
        ? {
            studentUserId: tx.studentUserId,
            uniquePlatformId: u?.uniquePlatformId || null,
            fullName: p.fullName,
            institution: p.institution,
            totalCredits: p.totalCredits,
          }
        : null,
    };
  });

  res.status(200).json({
    success: true,
    summary: {
      eventId: String(event._id),
      creditAwardMode: event.creditAwardMode,
      creditsOffered: event.creditsOffered,
      maxCreditsPerEvent: event.maxCreditsPerEvent,
      totalIssued: roundCredits(totalIssued),
      totalReversed: roundCredits(totalReversed),
      netCredits: roundCredits(Math.max(0, totalIssued - totalReversed)),
      transactionCount: totalCount,
    },
    transactions,
    pagination: {
      page,
      limit,
      total: totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
    },
  });
}
