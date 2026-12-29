import type {Request, Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Certificate} from '../models/Certificate.ts';
import {Event} from '../models/Event.ts';
import {EventFeedback, type FeedbackModerationStatus} from '../models/EventFeedback.ts';
import {EventQrSession, type QrSessionPurpose} from '../models/EventQrSession.ts';
import {ImpactReport, type ImpactVerificationStatus} from '../models/ImpactReport.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {QrCheckIn} from '../models/QrCheckIn.ts';
import {Registration, type RegistrationStatus} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {notifyImportantVolunteeringUpdate} from '../services/notificationService.ts';
import {
  buildAdminPlatformAnalytics,
  buildNgoAnalytics,
  buildStudentAnalytics,
} from '../services/analyticsService.ts';
import {syncStudentBadges} from '../services/badgeService.ts';
import {buildEventIcs, buildGoogleCalendarUrl} from '../services/calendarService.ts';
import {
  buildCsvDocument,
  buildStructuredPdfReport,
} from '../services/impactReportPdfService.ts';
import {
  confirmQrAttendanceRecord,
  generateEventQrSession,
  getAdminQrOversight,
  getNgoEventQrOverview,
  processStudentQrScan,
  revokeEventQrSession,
} from '../services/qrAttendanceService.ts';
import {formatLocalDateKey, isValidDateKey} from '../utils/eventDays.ts';
import {APPROVED_REGISTRATION_STATUSES} from '../utils/eventLifecycle.ts';
import {DEFAULT_EVENT_TIMEZONE, normalizeEventTimezone} from '../utils/recruitmentTimeline.ts';
import {optionalPlainString} from '../utils/sanitize.ts';
import {triggerPostAttendanceVerificationHook} from '../services/lifecycleEngineService.ts';

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

// ============================================================================
// STUDENT ANALYTICS, BADGES & PORTFOLIO
// ============================================================================

export async function getStudentAnalytics(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const analytics = await buildStudentAnalytics(user._id, {
    from: optionalPlainString(req.query.from) || undefined,
    to: optionalPlainString(req.query.to) || undefined,
    category: optionalPlainString(req.query.category) || undefined,
  });
  res.status(200).json({success: true, analytics});
}

export async function getStudentPortfolioSettings(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const [profile, badgeSync] = await Promise.all([
    StudentProfile.findOne({userId: user._id})
      .select(
        'fullName institution department yearOfStudy skills bio totalCredits portfolioPublic portfolioSlug portfolioHeadline portfolioShowSkills portfolioShowCertificates portfolioShowEvents portfolioShowBadges'
      )
      .lean(),
    syncStudentBadges(user._id),
  ]);

  if (!profile) {
    res.status(404).json({success: false, error: 'Student profile not found.'});
    return;
  }

  res.status(200).json({
    success: true,
    portfolio: {
      fullName: profile.fullName,
      institution: profile.institution,
      department: profile.department,
      yearOfStudy: profile.yearOfStudy,
      bio: profile.bio,
      skills: profile.skills || [],
      totalCredits: profile.totalCredits || 0,
      portfolioPublic: Boolean(profile.portfolioPublic),
      portfolioSlug: profile.portfolioSlug || '',
      portfolioHeadline: profile.portfolioHeadline || '',
      portfolioShowSkills: profile.portfolioShowSkills !== false,
      portfolioShowCertificates: profile.portfolioShowCertificates !== false,
      portfolioShowEvents: profile.portfolioShowEvents !== false,
      portfolioShowBadges: profile.portfolioShowBadges !== false,
      metrics: badgeSync.metrics,
      badges: badgeSync.awarded,
      badgeProgress: badgeSync.progress,
    },
  });
}

export async function updateStudentPortfolioSettings(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const profile = await StudentProfile.findOne({userId: user._id});
  if (!profile) {
    res.status(404).json({success: false, error: 'Student profile not found.'});
    return;
  }

  const wantsPublic =
    typeof req.body?.portfolioPublic === 'boolean'
      ? req.body.portfolioPublic
      : Boolean(profile.portfolioPublic);

  if (req.body?.portfolioSlug !== undefined) {
    const cleaned = normalizeSlug(optionalPlainString(req.body.portfolioSlug));
    if (cleaned) {
      if (cleaned.length < 3) {
        res.status(400).json({
          success: false,
          error:
            'Portfolio URL slug must be at least 3 characters (letters, numbers, hyphens).',
        });
        return;
      }
      const collision = await StudentProfile.findOne({
        portfolioSlug: cleaned,
        userId: {$ne: user._id},
      }).lean();
      if (collision) {
        res.status(409).json({
          success: false,
          error: 'That portfolio URL slug is already taken. Please choose another.',
        });
        return;
      }
      profile.portfolioSlug = cleaned;
    } else {
      profile.portfolioSlug = undefined;
    }
  }

  if (wantsPublic && !profile.portfolioSlug) {
    profile.portfolioSlug = `${normalizeSlug(profile.fullName).slice(0, 32) || 'volunteer'}-${String(user._id).slice(-6)}`;
  }

  profile.portfolioPublic = wantsPublic;
  if (req.body?.portfolioHeadline !== undefined) {
    profile.portfolioHeadline = optionalPlainString(req.body.portfolioHeadline).slice(0, 140);
  }
  if (typeof req.body?.portfolioShowSkills === 'boolean') {
    profile.portfolioShowSkills = req.body.portfolioShowSkills;
  }
  if (typeof req.body?.portfolioShowCertificates === 'boolean') {
    profile.portfolioShowCertificates = req.body.portfolioShowCertificates;
  }
  if (typeof req.body?.portfolioShowEvents === 'boolean') {
    profile.portfolioShowEvents = req.body.portfolioShowEvents;
  }
  if (typeof req.body?.portfolioShowBadges === 'boolean') {
    profile.portfolioShowBadges = req.body.portfolioShowBadges;
  }

  await profile.save();

  res.status(200).json({
    success: true,
    message: profile.portfolioPublic
      ? 'Portfolio settings saved. Your shareable portfolio is live.'
      : 'Portfolio settings saved. Your portfolio is set to private.',
    portfolio: {
      portfolioPublic: Boolean(profile.portfolioPublic),
      portfolioSlug: profile.portfolioSlug || '',
      portfolioHeadline: profile.portfolioHeadline || '',
      portfolioShowSkills: profile.portfolioShowSkills !== false,
      portfolioShowCertificates: profile.portfolioShowCertificates !== false,
      portfolioShowEvents: profile.portfolioShowEvents !== false,
      portfolioShowBadges: profile.portfolioShowBadges !== false,
    },
  });
}

export async function getPublicStudentPortfolio(
  req: Request,
  res: Response
): Promise<void> {
  const slug = normalizeSlug(String(req.params.slug || ''));
  if (!slug || slug.length < 3) {
    res.status(404).json({success: false, error: 'Portfolio not found.'});
    return;
  }

  const profile = await StudentProfile.findOne({
    portfolioSlug: slug,
    portfolioPublic: true,
  })
    .select(
      'userId fullName institution department yearOfStudy bio skills totalCredits portfolioHeadline portfolioShowSkills portfolioShowCertificates portfolioShowEvents portfolioShowBadges'
    )
    .lean();

  if (!profile) {
    res.status(404).json({
      success: false,
      error: 'Portfolio not found or set to private by the volunteer.',
    });
    return;
  }

  const [badgeSync, verifiedAttendances, certs] = await Promise.all([
    syncStudentBadges(profile.userId),
    profile.portfolioShowEvents !== false
      ? Attendance.find({
          studentUserId: profile.userId,
          status: 'present',
          verificationStatus: 'verified',
        })
          .select('eventId hoursServed verifiedAt')
          .sort({verifiedAt: -1})
          .limit(30)
          .lean()
      : [],
    profile.portfolioShowCertificates !== false
      ? Certificate.find({studentUserId: profile.userId, status: 'issued'})
          .select('certificateCode eventTitle ngoName issuedAt hoursServed')
          .sort({issuedAt: -1})
          .limit(30)
          .lean()
      : [],
  ]);

  const evIds = verifiedAttendances.map((a) => a.eventId);
  const events =
    evIds.length > 0
      ? await Event.find({_id: {$in: evIds}})
          .select('title category startDate location isRemote')
          .lean()
      : [];
  const evMap = new Map(events.map((e) => [String(e._id), e]));

  res.status(200).json({
    success: true,
    portfolio: {
      slug,
      fullName: profile.fullName,
      headline: profile.portfolioHeadline || '',
      institution: profile.institution,
      department: profile.department,
      yearOfStudy: profile.yearOfStudy,
      bio: profile.bio || '',
      metrics: badgeSync.metrics,
      skills: profile.portfolioShowSkills !== false ? profile.skills || [] : [],
      badges: profile.portfolioShowBadges !== false ? badgeSync.awarded : [],
      completedEvents:
        profile.portfolioShowEvents !== false
          ? verifiedAttendances.map((a) => {
              const ev = evMap.get(String(a.eventId));
              return {
                title: ev?.title || 'Volunteering Event',
                category: ev?.category || 'General',
                date: a.verifiedAt || ev?.startDate || null,
                hoursServed: a.hoursServed,
              };
            })
          : [],
      certificates:
        profile.portfolioShowCertificates !== false
          ? certs.map((c) => ({
              certificateCode: c.certificateCode,
              eventTitle: c.eventTitle,
              ngoName: c.ngoName,
              hoursServed: c.hoursServed,
              issuedAt: c.issuedAt,
            }))
          : [],
    },
  });
}

// ============================================================================
// QR ATTENDANCE
// ============================================================================

export async function createNgoQrSession(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const purposeRaw = optionalPlainString(req.body?.purpose);
  if (purposeRaw !== 'check_in' && purposeRaw !== 'check_out') {
    res.status(400).json({
      success: false,
      error: "purpose must be 'check_in' or 'check_out'.",
    });
    return;
  }
  const ttlMinutes = req.body?.ttlMinutes !== undefined ? Number(req.body.ttlMinutes) : 120;
  const reason = optionalPlainString(req.body?.reason);
  const result = await generateEventQrSession({
    eventId,
    ngoUserId: ngoUser._id,
    purpose: purposeRaw as QrSessionPurpose,
    ttlMinutes,
    reason,
  });
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      error: result.error,
      ...(result.errorCode ? {errorCode: result.errorCode} : {}),
    });
    return;
  }
  res.status(201).json({
    success: true,
    message: `Generated Day ${result.session.eventDayNumber} (${result.session.eventDayKey}) ${
      purposeRaw === 'check_in' ? 'check-in' : 'check-out'
    } QR code.`,
    session: result.session,
  });
}

export async function listNgoQrSessions(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const rawDayKey = typeof req.query.dayKey === 'string' ? req.query.dayKey.trim() : '';
  const dayKey = rawDayKey && isValidDateKey(rawDayKey) ? rawDayKey : undefined;

  const result = await getNgoEventQrOverview({
    eventId,
    ngoUserId: ngoUser._id,
    dayKey,
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }

  res.status(200).json({
    success: true,
    event: result.event,
    eligibility: result.eligibility,
    days: result.days,
    sessions: result.sessions,
    checkIns: result.checkIns,
  });
}

export async function revokeNgoQrSession(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {sessionId} = req.params;
  if (!mongoose.isValidObjectId(sessionId)) {
    res.status(400).json({success: false, error: 'Invalid session ID.'});
    return;
  }
  const reason = optionalPlainString(req.body?.reason);
  const result = await revokeEventQrSession({
    sessionId,
    ngoUserId: ngoUser._id,
    reason,
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }
  res.status(200).json({
    success: true,
    message: 'QR session revoked.',
    session: result.session,
  });
}

export async function confirmNgoQrCheckIn(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {qrCheckInId} = req.params;
  if (!mongoose.isValidObjectId(qrCheckInId)) {
    res.status(400).json({success: false, error: 'Invalid QR check-in ID.'});
    return;
  }
  const overrideHours =
    req.body?.hoursServed !== undefined && req.body?.hoursServed !== ''
      ? Number(req.body.hoursServed)
      : undefined;
  const result = await confirmQrAttendanceRecord({
    ngoUserId: ngoUser._id,
    qrCheckInId,
    overrideHours,
    notes: optionalPlainString(req.body?.notes),
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }
  await triggerPostAttendanceVerificationHook(result.attendance._id).catch(() => undefined);
  res.status(200).json({
    success: true,
    message: 'QR attendance verified and recorded.',
    record: {
      id: String(result.record._id),
      status: result.record.status,
      eventDayKey: result.record.eventDayKey || '',
      eventDayNumber: result.record.eventDayNumber || 1,
      calculatedHours: result.record.calculatedHours,
      totalEventHours: result.attendance.hoursServed,
      attendedDaysCount: result.attendance.attendedDaysCount || 1,
      attendanceId: String(result.attendance._id),
    },
  });
}

export async function scanStudentQrCode(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  // Only accept the signed QR token; never trust client-submitted eventId, studentId, date, or hours.
  const token = optionalPlainString(req.body?.token);
  if (!token) {
    res.status(400).json({success: false, error: 'QR attendance code is required.'});
    return;
  }
  const result = await processStudentQrScan({
    studentUserId: studentUser._id,
    token,
  });
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      error: result.error,
      ...(result.errorCode ? {errorCode: result.errorCode} : {}),
    });
    return;
  }
  res.status(200).json({
    success: true,
    action: result.action,
    message: result.message,
    record: result.record,
  });
}

export async function listStudentQrCheckIns(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const records = await QrCheckIn.find({studentUserId: studentUser._id})
    .sort({checkInAt: -1})
    .limit(100)
    .lean();
  const evIds = records.map((r) => r.eventId);
  const events =
    evIds.length > 0
      ? await Event.find({_id: {$in: evIds}})
          .select('title status eventTimezone')
          .lean()
      : [];
  const evMap = new Map(events.map((e) => [String(e._id), e]));
  res.status(200).json({
    success: true,
    checkIns: records.map((r) => {
      const ev = evMap.get(String(r.eventId));
      const tz = normalizeEventTimezone(ev?.eventTimezone || DEFAULT_EVENT_TIMEZONE);
      const dayKey =
        r.eventDayKey && isValidDateKey(r.eventDayKey)
          ? r.eventDayKey
          : formatLocalDateKey(new Date(r.checkInAt), tz);
      return {
        id: String(r._id),
        eventId: String(r.eventId),
        eventTitle: ev?.title || 'Event',
        eventDayKey: dayKey,
        eventDayNumber: r.eventDayNumber || 1,
        eventTimezone: tz,
        checkInAt: r.checkInAt,
        checkOutAt: r.checkOutAt || null,
        calculatedHours: r.calculatedHours,
        status: r.status,
      };
    }),
  });
}

export async function getAdminQrOversightController(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const rawEventId = typeof req.query.eventId === 'string' ? req.query.eventId.trim() : '';
  const rawDayKey = typeof req.query.dayKey === 'string' ? req.query.dayKey.trim() : '';
  const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;

  if (rawEventId && !mongoose.isValidObjectId(rawEventId)) {
    res.status(400).json({success: false, error: 'Invalid eventId filter.'});
    return;
  }
  if (rawDayKey && !isValidDateKey(rawDayKey)) {
    res.status(400).json({success: false, error: 'dayKey must use YYYY-MM-DD format.'});
    return;
  }

  const oversight = await getAdminQrOversight({
    eventId: rawEventId || undefined,
    dayKey: rawDayKey || undefined,
    limit,
  });

  res.status(200).json({
    success: true,
    ...oversight,
  });
}

// ============================================================================
// FEEDBACK & RATINGS
// ============================================================================

export async function submitStudentFeedback(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }

  const event = await Event.findById(eventId).lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (event.status !== 'completed') {
    res.status(400).json({
      success: false,
      error: 'Feedback can only be submitted after an event is completed.',
    });
    return;
  }

  const reg = await Registration.findOne({
    eventId: event._id,
    studentUserId: studentUser._id,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
  }).lean();
  if (!reg) {
    res.status(403).json({
      success: false,
      error: 'Only volunteers who participated in this event can submit feedback.',
    });
    return;
  }

  const existing = await EventFeedback.findOne({
    eventId: event._id,
    studentUserId: studentUser._id,
  }).lean();
  if (existing) {
    res.status(409).json({
      success: false,
      error: 'You have already submitted feedback for this event.',
    });
    return;
  }

  const parseRating = (val: unknown) => {
    const n = Number(val);
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  };
  const organizationRating = parseRating(req.body?.organizationRating);
  const managementRating = parseRating(req.body?.managementRating);
  const communicationRating = parseRating(req.body?.communicationRating);
  const safetyRating = parseRating(req.body?.safetyRating);

  if (
    !organizationRating ||
    !managementRating ||
    !communicationRating ||
    !safetyRating
  ) {
    res.status(400).json({
      success: false,
      error:
        'All four ratings (organization, management, communication, safety) must be integers from 1 to 5.',
    });
    return;
  }

  const overallRating =
    Math.round(
      ((organizationRating + managementRating + communicationRating + safetyRating) / 4) *
        10
    ) / 10;

  const created = await EventFeedback.create({
    eventId: event._id,
    ngoUserId: event.ngoUserId,
    studentUserId: studentUser._id,
    organizationRating,
    managementRating,
    communicationRating,
    safetyRating,
    overallRating,
    comment: optionalPlainString(req.body?.comment).slice(0, 1000),
    moderationStatus: 'published',
  });

  res.status(201).json({
    success: true,
    message: 'Thank you for sharing your event feedback.',
    feedback: {
      id: String(created._id),
      eventId: String(created.eventId),
      organizationRating: created.organizationRating,
      managementRating: created.managementRating,
      communicationRating: created.communicationRating,
      safetyRating: created.safetyRating,
      overallRating: created.overallRating,
      comment: created.comment,
      createdAt: created.createdAt,
    },
  });
}

export async function listStudentFeedback(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const items = await EventFeedback.find({studentUserId: studentUser._id})
    .sort({createdAt: -1})
    .lean();
  const evIds = items.map((i) => i.eventId);
  const events =
    evIds.length > 0
      ? await Event.find({_id: {$in: evIds}}).select('title category').lean()
      : [];
  const evMap = new Map(events.map((e) => [String(e._id), e]));

  res.status(200).json({
    success: true,
    feedback: items.map((f) => ({
      id: String(f._id),
      eventId: String(f.eventId),
      eventTitle: evMap.get(String(f.eventId))?.title || 'Event',
      organizationRating: f.organizationRating,
      managementRating: f.managementRating,
      communicationRating: f.communicationRating,
      safetyRating: f.safetyRating,
      overallRating: f.overallRating,
      comment: f.comment,
      moderationStatus: f.moderationStatus,
      createdAt: f.createdAt,
    })),
  });
}

export async function getNgoEventFeedback(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const event = await Event.findById(eventId).select('ngoUserId title').lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Access restricted to event owner.'});
    return;
  }

  const rows = await EventFeedback.find({
    eventId,
    moderationStatus: 'published',
  })
    .sort({createdAt: -1})
    .select(
      'organizationRating managementRating communicationRating safetyRating overallRating comment createdAt'
    )
    .lean();

  const count = rows.length;
  const avg = (fn: (r: (typeof rows)[number]) => number) =>
    count > 0 ? Math.round((rows.reduce((s, r) => s + fn(r), 0) / count) * 100) / 100 : 0;

  res.status(200).json({
    success: true,
    summary: {
      totalReviews: count,
      averageOverall: avg((r) => r.overallRating),
      averageOrganization: avg((r) => r.organizationRating),
      averageManagement: avg((r) => r.managementRating),
      averageCommunication: avg((r) => r.communicationRating),
      averageSafety: avg((r) => r.safetyRating),
    },
    comments: rows
      .filter((r) => Boolean(r.comment))
      .map((r) => ({
        id: String(r._id),
        overallRating: r.overallRating,
        comment: r.comment,
        submittedAt: r.createdAt,
      })),
  });
}

export async function listAdminFeedback(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const statusFilter = optionalPlainString(req.query.status);
  const validStatuses: FeedbackModerationStatus[] = [
    'pending_moderation',
    'published',
    'flagged',
    'hidden',
    'rejected',
  ];
  const filter: Record<string, unknown> = {};
  if (validStatuses.includes(statusFilter as FeedbackModerationStatus)) {
    filter.moderationStatus = statusFilter;
  }
  const [rows, allStatuses] = await Promise.all([
    EventFeedback.find(filter)
      .sort({createdAt: -1})
      .limit(100)
      .select(
        'eventId ngoUserId organizationRating managementRating communicationRating safetyRating overallRating comment moderationStatus moderationNote moderatedAt moderationHistory createdAt'
      )
      .lean(),
    EventFeedback.find({}).select('moderationStatus').lean().catch(() => []),
  ]);
  const counts = {
    all: 0,
    pending_moderation: 0,
    published: 0,
    flagged: 0,
    hidden: 0,
    rejected: 0,
  };
  for (const r of allStatuses) {
    counts.all += 1;
    if (r.moderationStatus in counts) {
      counts[r.moderationStatus as keyof typeof counts] += 1;
    }
  }
  const evIds = Array.from(new Set(rows.map((r) => String(r.eventId))));
  const ngoIds = Array.from(new Set(rows.map((r) => String(r.ngoUserId))));
  const [events, ngos, ngoUsers] = await Promise.all([
    evIds.length > 0
      ? Event.find({_id: {$in: evIds}}).select('title category').lean()
      : [],
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}}).select('userId organizationName').lean()
      : [],
    ngoIds.length > 0
      ? User.find({_id: {$in: ngoIds}}).select('uniquePlatformId').lean()
      : [],
  ]);
  const evMap = new Map(events.map((e) => [String(e._id), e]));
  const ngoMap = new Map(ngos.map((n) => [String(n.userId), n.organizationName]));
  const ngoPidMap = new Map(ngoUsers.map((u) => [String(u._id), u.uniquePlatformId || null]));

  res.status(200).json({
    success: true,
    counts,
    feedback: rows.map((r) => ({
      id: String(r._id),
      eventId: String(r.eventId),
      eventTitle: evMap.get(String(r.eventId))?.title || 'Event',
      ngoName: ngoMap.get(String(r.ngoUserId)) || 'NGO',
      ngoPlatformId: ngoPidMap.get(String(r.ngoUserId)) || null,
      organizationRating: r.organizationRating,
      managementRating: r.managementRating,
      communicationRating: r.communicationRating,
      safetyRating: r.safetyRating,
      overallRating: r.overallRating,
      comment: r.comment,
      moderationStatus: r.moderationStatus,
      moderationNote: r.moderationNote || '',
      moderatedAt: r.moderatedAt || null,
      moderationHistory: (r.moderationHistory || []).slice(-10).reverse(),
      createdAt: r.createdAt,
    })),
  });
}

export async function moderateAdminFeedback(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {feedbackId} = req.params;
  if (!mongoose.isValidObjectId(feedbackId)) {
    res.status(400).json({success: false, error: 'Invalid feedback ID.'});
    return;
  }
  const status = optionalPlainString(req.body?.moderationStatus) as FeedbackModerationStatus;
  const validStatuses: FeedbackModerationStatus[] = [
    'pending_moderation',
    'published',
    'flagged',
    'hidden',
    'rejected',
  ];
  if (!validStatuses.includes(status)) {
    res.status(400).json({
      success: false,
      error:
        "moderationStatus must be 'pending_moderation', 'published', 'flagged', 'hidden', or 'rejected'.",
    });
    return;
  }
  const note = optionalPlainString(req.body?.moderationNote).slice(0, 400);
  if (
    (status === 'hidden' || status === 'rejected' || status === 'flagged') &&
    note.length < 5
  ) {
    res.status(400).json({
      success: false,
      error:
        'Provide a clear moderation reason (at least 5 characters) when flagging, hiding, or rejecting feedback.',
    });
    return;
  }
  const doc = await EventFeedback.findById(feedbackId);
  if (!doc) {
    res.status(404).json({success: false, error: 'Feedback entry not found.'});
    return;
  }
  const previousStatus = doc.moderationStatus;
  if (previousStatus === status) {
    res.status(409).json({
      success: false,
      code: 'DUPLICATE_MODERATION_STATUS',
      error: `Feedback is already '${previousStatus}'.`,
    });
    return;
  }
  const now = new Date();
  doc.moderationStatus = status;
  doc.moderationNote = note;
  doc.moderatedByUserId = adminUser._id;
  doc.moderatedAt = now;
  doc.moderationHistory = [
    ...(doc.moderationHistory || []),
    {
      fromStatus: previousStatus,
      toStatus: status,
      note,
      actorUserId: adminUser._id,
      actorPlatformId: adminUser.uniquePlatformId || 'ADMIN',
      moderatedAt: now,
    },
  ].slice(-30);
  await doc.save();

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_FEEDBACK_MODERATED',
    targetUserId: doc.studentUserId,
    details: {
      feedbackId: String(doc._id),
      eventId: String(doc.eventId),
      previousStatus,
      status,
      note,
      actorPlatformId: adminUser.uniquePlatformId || null,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  await notifyImportantVolunteeringUpdate({
    recipientUserId: doc.studentUserId,
    type: 'feedback',
    title: `Feedback Moderation Update (${status.replace(/_/g, ' ')})`,
    message: `Your submitted event feedback status changed from '${previousStatus.replace(/_/g, ' ')}' to '${status.replace(/_/g, ' ')}'.${note ? ` Reason: ${note}` : ''}`,
    deepLink: `/dashboard?tab=feedback&feedbackId=${String(doc._id)}`,
    dedupeKey: `fb-mod:${String(doc._id)}:${status}:${now.getTime()}`,
    now,
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: `Feedback updated from '${previousStatus}' to '${status}'.`,
    feedback: {
      id: String(doc._id),
      moderationStatus: doc.moderationStatus,
      moderationNote: doc.moderationNote,
      moderatedAt: doc.moderatedAt,
      moderationHistory: doc.moderationHistory.slice(-10).reverse(),
    },
  });
}

// ============================================================================
// CALENDAR INTEGRATION
// ============================================================================

export async function getStudentEventCalendarLinks(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const reg = await Registration.findOne({
    eventId,
    studentUserId: studentUser._id,
    status: {
      $in: [...APPROVED_REGISTRATION_STATUSES, 'cancelled'] as unknown as RegistrationStatus[],
    },
  }).lean();
  if (!reg) {
    res.status(403).json({
      success: false,
      error:
        'Calendar exports are only available for your accepted or cancelled events.',
    });
    return;
  }
  const event = await Event.findById(eventId).lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  const ngo = await NgoProfile.findOne({userId: event.ngoUserId})
    .select('organizationName')
    .lean();

  const googleCalendarUrl = buildGoogleCalendarUrl({
    eventId: String(event._id),
    title: event.title,
    description: event.description || '',
    location: event.location || '',
    isRemote: Boolean(event.isRemote),
    startDate: event.startDate,
    endDate: event.endDate,
    status: event.status,
    organizerName: ngo?.organizationName,
    updatedAt: event.updatedAt,
  });

  res.status(200).json({
    success: true,
    status: event.status,
    googleCalendarUrl,
    icsPath: `/api/student/events/${encodeURIComponent(String(event._id))}/calendar.ics`,
  });
}

export async function downloadStudentEventIcs(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const reg = await Registration.findOne({
    eventId,
    studentUserId: studentUser._id,
    status: {
      $in: [...APPROVED_REGISTRATION_STATUSES, 'cancelled'] as unknown as RegistrationStatus[],
    },
  }).lean();
  if (!reg) {
    res.status(403).json({
      success: false,
      error:
        'Calendar downloads are only available for your accepted or cancelled events.',
    });
    return;
  }
  const event = await Event.findById(eventId).lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  const ngo = await NgoProfile.findOne({userId: event.ngoUserId})
    .select('organizationName')
    .lean();

  const ics = buildEventIcs({
    eventId: String(event._id),
    title: event.title,
    description: event.description || '',
    location: event.location || '',
    isRemote: Boolean(event.isRemote),
    startDate: event.startDate,
    endDate: event.endDate,
    status: event.status,
    organizerName: ngo?.organizationName,
    updatedAt: event.updatedAt,
  });

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${ics.filename}"`);
  res.status(200).send(ics.content);
}

// ============================================================================
// NGO ANALYTICS & SOCIAL IMPACT REPORTS
// ============================================================================

export async function getNgoAnalytics(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const analytics = await buildNgoAnalytics(ngoUser._id, {
    from: optionalPlainString(req.query.from) || undefined,
    to: optionalPlainString(req.query.to) || undefined,
    category: optionalPlainString(req.query.category) || undefined,
    eventId: optionalPlainString(req.query.eventId) || undefined,
    status: optionalPlainString(req.query.status) || undefined,
  });
  res.status(200).json({success: true, analytics});
}

export async function exportNgoAnalyticsReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const format = (optionalPlainString(req.query.format) || 'csv').toLowerCase();
  const scope = (optionalPlainString(req.query.scope) || 'event').toLowerCase();
  const [ngoProfile, analytics] = await Promise.all([
    NgoProfile.findOne({userId: ngoUser._id}).select('organizationName').lean(),
    buildNgoAnalytics(ngoUser._id, {
      from: optionalPlainString(req.query.from) || undefined,
      to: optionalPlainString(req.query.to) || undefined,
      category: optionalPlainString(req.query.category) || undefined,
      eventId: optionalPlainString(req.query.eventId) || undefined,
    }),
  ]);
  const orgName = ngoProfile?.organizationName || 'NGO Organization';

  if (format === 'pdf') {
    const pdfBytes = await buildStructuredPdfReport({
      title: `${orgName} — ${scope.toUpperCase()} Report`,
      subtitle: 'Volunteer Analytics, Attendance & Social Impact Summary',
      verificationLabel:
        analytics.impactSummary.verifiedReports > 0
          ? 'Includes Admin-Verified Hours & Impact'
          : 'Verified Attendance Hours; Impact Outcomes NGO-Reported',
      sections: [
        {
          heading: 'Recruitment & Attendance Summary',
          lines: [
            `Total Applications: ${analytics.applications.total} (Accepted: ${analytics.applications.accepted}, Pending: ${analytics.applications.pending}, Rejected: ${analytics.applications.rejected}, Withdrawn: ${analytics.applications.withdrawn})`,
            `Required Seats: ${analytics.recruitment.requiredVolunteers} | Recruited: ${analytics.recruitment.recruitedVolunteers} | Fill Rate: ${analytics.recruitment.fillRate}%`,
            `Attended: ${analytics.attendance.attended} | No-Shows: ${analytics.attendance.noShows} | Attendance Rate: ${analytics.attendance.attendancePercentage}%`,
            `Verified Volunteering Hours: ${analytics.attendance.verifiedHours} hrs`,
            `Returning Volunteers: ${analytics.recruitment.returningVolunteers} | First-Time Volunteers: ${analytics.recruitment.firstTimeVolunteers}`,
            `Average Feedback Rating: ${analytics.feedback.averageOverall} / 5 (${analytics.feedback.totalReviews} reviews)`,
          ],
        },
        {
          heading: 'Social Impact Overview (Reported vs Verified)',
          lines: [
            `Total Impact Reports Submitted: ${analytics.impactSummary.totalReports} (Admin Verified: ${analytics.impactSummary.verifiedReports})`,
            `Reported Beneficiaries Reached: ${analytics.impactSummary.reportedBeneficiaries}`,
            `Independently Verified Beneficiaries: ${analytics.impactSummary.verifiedBeneficiaries}`,
          ],
        },
        {
          heading:
            scope === 'monthly'
              ? 'Monthly Performance Trends'
              : scope === 'yearly'
                ? 'Yearly Performance Trends'
                : 'Event-Wise Breakdown',
          lines:
            scope === 'monthly'
              ? analytics.monthlyTrends.map(
                  (m) =>
                    `${m.month}: ${m.applications} apps, ${m.attended} attended, ${m.hours} verified hrs`
                )
              : scope === 'yearly'
                ? analytics.yearlyTrends.map(
                    (y) =>
                      `${y.year}: ${y.events} events, ${y.attended} attended, ${y.hours} verified hrs`
                  )
                : analytics.eventBreakdown.map(
                    (e) =>
                      `${e.title} [${e.category}, ${e.status}] - Apps: ${e.applications}, Accepted: ${e.accepted}/${e.requiredVolunteers}, Attended: ${e.attended}, Verified Hrs: ${e.verifiedHours}, Impact: ${e.impactStatus} (${e.beneficiariesReached} beneficiaries)`
                  ),
        },
      ],
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="volunteerly-ngo-${scope}-report.pdf"`
    );
    res.status(200).send(Buffer.from(pdfBytes));
    return;
  }

  let csv = '';
  if (scope === 'monthly') {
    csv = buildCsvDocument(
      ['Month', 'Applications', 'Verified Attended', 'Verified Hours'],
      analytics.monthlyTrends.map((m) => [m.month, m.applications, m.attended, m.hours])
    );
  } else if (scope === 'yearly') {
    csv = buildCsvDocument(
      ['Year', 'Events', 'Verified Attended', 'Verified Hours'],
      analytics.yearlyTrends.map((y) => [y.year, y.events, y.attended, y.hours])
    );
  } else {
    csv = buildCsvDocument(
      [
        'Event Title',
        'Category',
        'Status',
        'Required',
        'Applications',
        'Accepted',
        'Attended',
        'Verified Hours',
        'Avg Rating',
        'Impact Status',
        'Beneficiaries Reached',
      ],
      analytics.eventBreakdown.map((e) => [
        e.title,
        e.category,
        e.status,
        e.requiredVolunteers,
        e.applications,
        e.accepted,
        e.attended,
        e.verifiedHours,
        e.averageRating ?? '',
        e.impactStatus,
        e.beneficiariesReached,
      ])
    );
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="volunteerly-ngo-${scope}-report.csv"`
  );
  res.status(200).send(csv);
}

export async function upsertNgoImpactReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const event = await Event.findById(eventId).select('ngoUserId title').lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res
      .status(403)
      .json({success: false, error: 'You can only report impact for your own events.'});
    return;
  }

  const beneficiariesReached = Number(req.body?.beneficiariesReached ?? 0);
  if (
    !Number.isFinite(beneficiariesReached) ||
    beneficiariesReached < 0 ||
    beneficiariesReached > 10000000
  ) {
    res.status(400).json({
      success: false,
      error: 'beneficiariesReached must be a non-negative number.',
    });
    return;
  }
  const activitiesSummary = optionalPlainString(req.body?.activitiesSummary).slice(0, 2000);
  if (!activitiesSummary || activitiesSummary.length < 10) {
    res.status(400).json({
      success: false,
      error: 'activitiesSummary must be at least 10 characters.',
    });
    return;
  }

  const rawOutcomes = Array.isArray(req.body?.measurableOutcomes)
    ? req.body.measurableOutcomes.slice(0, 20)
    : [];
  const measurableOutcomes = rawOutcomes
    .map((item: unknown) => {
      const obj = (item || {}) as Record<string, unknown>;
      const metric = optionalPlainString(obj.metric).slice(0, 100);
      const value = optionalPlainString(obj.value).slice(0, 60);
      const unit = optionalPlainString(obj.unit).slice(0, 40);
      return metric && value ? {metric, value, unit} : null;
    })
    .filter(Boolean) as Array<{metric: string; value: string; unit: string}>;

  const rawUrls = Array.isArray(req.body?.evidenceUrls)
    ? req.body.evidenceUrls.slice(0, 10)
    : [];
  const evidenceUrls = rawUrls
    .map((u: unknown) => optionalPlainString(u))
    .filter((u: string) => u && isValidHttpUrl(u));

  const evidenceNotes = optionalPlainString(req.body?.evidenceNotes).slice(0, 1500);

  const existing = await ImpactReport.findOne({eventId: event._id});
  if (existing && existing.verificationStatus === 'verified') {
    res.status(409).json({
      success: false,
      code: 'REPORT_LOCKED_VERIFIED',
      error:
        'This impact report has already been independently verified by an administrator and cannot be overwritten.',
    });
    return;
  }

  let report;
  if (existing) {
    const prevVersion = Number(existing.version || 1);
    existing.revisionHistory = [
      ...(existing.revisionHistory || []),
      {
        version: prevVersion,
        beneficiariesReached: existing.beneficiariesReached,
        activitiesSummary: existing.activitiesSummary,
        measurableOutcomes: existing.measurableOutcomes || [],
        evidenceNotes: existing.evidenceNotes || '',
        evidenceUrls: existing.evidenceUrls || [],
        submittedAt: existing.updatedAt || new Date(),
      },
    ].slice(-20);
    existing.version = prevVersion + 1;
    existing.beneficiariesReached = Math.round(beneficiariesReached);
    existing.activitiesSummary = activitiesSummary;
    existing.measurableOutcomes = measurableOutcomes;
    existing.evidenceNotes = evidenceNotes;
    existing.evidenceUrls = evidenceUrls;
    existing.verificationStatus = 'reported';
    existing.verifiedByUserId = null;
    existing.verifiedAt = null;
    await existing.save();
    report = existing;
  } else {
    report = await ImpactReport.create({
      eventId: event._id,
      ngoUserId: ngoUser._id,
      beneficiariesReached: Math.round(beneficiariesReached),
      activitiesSummary,
      measurableOutcomes,
      evidenceNotes,
      evidenceUrls,
      verificationStatus: 'reported',
      verifiedByUserId: null,
      verifiedAt: null,
      version: 1,
      revisionHistory: [],
      reviewHistory: [],
    });
  }

  res.status(200).json({
    success: true,
    message:
      'Social impact report saved as Reported (pending independent admin verification).',
    report,
  });
}

export async function getNgoImpactReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const event = await Event.findById(eventId)
    .select('ngoUserId title category startDate')
    .lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Access restricted to event owner.'});
    return;
  }
  const [report, verifiedAttendance] = await Promise.all([
    ImpactReport.findOne({eventId}).lean(),
    Attendance.find({
      eventId,
      status: 'present',
      verificationStatus: 'verified',
    })
      .select('hoursServed')
      .lean(),
  ]);
  const verifiedHours =
    Math.round(
      verifiedAttendance.reduce((s, a) => s + Number(a.hoursServed || 0), 0) * 100
    ) / 100;

  res.status(200).json({
    success: true,
    report: report || null,
    verifiedParticipation: {
      verifiedVolunteers: verifiedAttendance.length,
      verifiedHours,
    },
  });
}

export async function downloadNgoImpactReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  const format = (optionalPlainString(req.query.format) || 'pdf').toLowerCase();
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const event = await Event.findById(eventId).lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Access restricted to event owner.'});
    return;
  }
  const [report, verifiedAttendance, ngoProfile] = await Promise.all([
    ImpactReport.findOne({eventId}).lean(),
    Attendance.find({eventId, status: 'present', verificationStatus: 'verified'})
      .select('hoursServed')
      .lean(),
    NgoProfile.findOne({userId: ngoUser._id}).select('organizationName').lean(),
  ]);
  const verifiedHours =
    Math.round(
      verifiedAttendance.reduce((s, a) => s + Number(a.hoursServed || 0), 0) * 100
    ) / 100;
  const statusLabel =
    report?.verificationStatus === 'verified'
      ? 'INDEPENDENTLY VERIFIED IMPACT'
      : report?.verificationStatus === 'rejected'
        ? 'IMPACT VERIFICATION REJECTED'
        : 'NGO-REPORTED IMPACT (PENDING VERIFICATION)';

  if (format === 'csv') {
    const csv = buildCsvDocument(
      ['Field', 'Value', 'Data Classification'],
      [
        ['Event', event.title, 'System Record'],
        ['Organizer', ngoProfile?.organizationName || 'NGO', 'System Record'],
        ['Category', event.category, 'System Record'],
        ['Verified Volunteers', verifiedAttendance.length, 'Verified'],
        ['Verified Hours', verifiedHours, 'Verified'],
        ['Impact Verification Status', report?.verificationStatus || 'none', 'System Record'],
        [
          'Beneficiaries Reached',
          report?.beneficiariesReached ?? 0,
          report?.verificationStatus === 'verified' ? 'Verified' : 'Reported',
        ],
        ['Activities Summary', report?.activitiesSummary || '', 'Reported'],
        ...(report?.measurableOutcomes || []).map((o) => [
          o.metric,
          `${o.value} ${o.unit}`.trim(),
          report?.verificationStatus === 'verified' ? 'Verified' : 'Reported',
        ]),
      ]
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="impact-report-${eventId}.csv"`
    );
    res.status(200).send(csv);
    return;
  }

  const pdfBytes = await buildStructuredPdfReport({
    title: event.title,
    subtitle: `Social Impact Report — ${ngoProfile?.organizationName || 'NGO'}`,
    verificationLabel: statusLabel,
    sections: [
      {
        heading: 'Verified Volunteering Participation',
        lines: [
          `Verified Volunteers Attended: ${verifiedAttendance.length}`,
          `Verified Volunteering Hours: ${verifiedHours} hrs`,
          `Category: ${event.category} | Location: ${event.isRemote ? 'Remote' : event.location}`,
        ],
      },
      {
        heading: `Activities & Outcomes (${report?.verificationStatus === 'verified' ? 'Verified' : 'Reported'})`,
        lines: report
          ? [
              `Beneficiaries Reached: ${report.beneficiariesReached}`,
              `Activities Summary: ${report.activitiesSummary}`,
              ...(report.measurableOutcomes || []).map((o) =>
                `Outcome: ${o.metric} — ${o.value} ${o.unit}`.trim()
              ),
              ...(report.evidenceNotes
                ? [`Supporting Evidence Notes: ${report.evidenceNotes}`]
                : []),
              ...(report.verificationNote
                ? [`Admin Verification Note: ${report.verificationNote}`]
                : []),
            ]
          : ['No NGO impact narrative has been submitted yet for this event.'],
      },
    ],
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="impact-report-${eventId}.pdf"`
  );
  res.status(200).send(Buffer.from(pdfBytes));
}

// ============================================================================
// ADMIN PLATFORM ANALYTICS & IMPACT VERIFICATION
// ============================================================================

export async function getAdminPlatformAnalytics(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const analytics = await buildAdminPlatformAnalytics({
    from: optionalPlainString(req.query.from) || undefined,
    to: optionalPlainString(req.query.to) || undefined,
    category: optionalPlainString(req.query.category) || undefined,
    status: optionalPlainString(req.query.status) || undefined,
    eventId: optionalPlainString(req.query.eventId) || undefined,
  });
  res.status(200).json({success: true, analytics});
}

export async function listAdminImpactReports(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const statusFilter = optionalPlainString(req.query.status).toLowerCase();
  const filter: Record<string, unknown> = {};
  if (
    statusFilter === 'reported' ||
    statusFilter === 'changes_requested' ||
    statusFilter === 'verified' ||
    statusFilter === 'rejected'
  ) {
    filter.verificationStatus = statusFilter;
  }
  const [reports, allStatusCounts] = await Promise.all([
    ImpactReport.find(filter).sort({updatedAt: -1}).limit(100).lean(),
    ImpactReport.find({}).select('verificationStatus').lean().catch(() => []),
  ]);
  const counts = {all: 0, reported: 0, changes_requested: 0, verified: 0, rejected: 0};
  for (const row of allStatusCounts) {
    counts.all += 1;
    if (row.verificationStatus === 'reported') counts.reported += 1;
    else if (row.verificationStatus === 'changes_requested') counts.changes_requested += 1;
    else if (row.verificationStatus === 'verified') counts.verified += 1;
    else if (row.verificationStatus === 'rejected') counts.rejected += 1;
  }
  const evIds = reports.map((r) => r.eventId);
  const ngoIds = reports.map((r) => r.ngoUserId);
  const [events, ngos, ngoUsers, attendances] = await Promise.all([
    evIds.length > 0
      ? Event.find({_id: {$in: evIds}}).select('title category status').lean()
      : [],
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}}).select('userId organizationName').lean()
      : [],
    ngoIds.length > 0
      ? User.find({_id: {$in: ngoIds}}).select('uniquePlatformId').lean()
      : [],
    evIds.length > 0
      ? Attendance.find({
          eventId: {$in: evIds},
          status: 'present',
          verificationStatus: 'verified',
        })
          .select('eventId hoursServed')
          .lean()
      : [],
  ]);
  const evMap = new Map(events.map((e) => [String(e._id), e]));
  const ngoMap = new Map(ngos.map((n) => [String(n.userId), n]));
  const ngoPidMap = new Map(ngoUsers.map((u) => [String(u._id), u.uniquePlatformId || null]));
  const hrsByEvent = new Map<string, number>();
  const volByEvent = new Map<string, number>();
  for (const a of attendances) {
    const k = String(a.eventId);
    hrsByEvent.set(
      k,
      Math.round(((hrsByEvent.get(k) || 0) + Number(a.hoursServed || 0)) * 100) / 100
    );
    volByEvent.set(k, (volByEvent.get(k) || 0) + 1);
  }

  res.status(200).json({
    success: true,
    counts,
    reports: reports.map((r) => ({
      id: String(r._id),
      eventId: String(r.eventId),
      eventTitle: evMap.get(String(r.eventId))?.title || 'Event',
      category: evMap.get(String(r.eventId))?.category || 'General',
      ngoName: ngoMap.get(String(r.ngoUserId))?.organizationName || 'NGO',
      ngoPlatformId: ngoPidMap.get(String(r.ngoUserId)) || null,
      beneficiariesReached: r.beneficiariesReached,
      activitiesSummary: r.activitiesSummary,
      measurableOutcomes: r.measurableOutcomes || [],
      evidenceNotes: r.evidenceNotes || '',
      evidenceUrls: r.evidenceUrls || [],
      verifiedVolunteers: volByEvent.get(String(r.eventId)) || 0,
      verifiedHours: hrsByEvent.get(String(r.eventId)) || 0,
      verificationStatus: r.verificationStatus,
      verificationNote: r.verificationNote || '',
      verifiedAt: r.verifiedAt || null,
      version: Number(r.version || 1),
      revisionHistory: (r.revisionHistory || []).slice(-10).reverse(),
      reviewHistory: (r.reviewHistory || []).slice(-10).reverse(),
      updatedAt: r.updatedAt,
    })),
  });
}

export async function verifyAdminImpactReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {reportId} = req.params;
  if (!mongoose.isValidObjectId(reportId)) {
    res.status(400).json({success: false, error: 'Invalid impact report ID.'});
    return;
  }
  const nextStatus = optionalPlainString(
    req.body?.verificationStatus
  ).toLowerCase() as ImpactVerificationStatus;
  if (
    nextStatus !== 'verified' &&
    nextStatus !== 'rejected' &&
    nextStatus !== 'changes_requested' &&
    nextStatus !== 'reported'
  ) {
    res.status(400).json({
      success: false,
      error:
        "verificationStatus must be 'verified', 'changes_requested', 'rejected', or 'reported' (to reopen).",
    });
    return;
  }
  const note = optionalPlainString(req.body?.verificationNote).slice(0, 500);
  const report = await ImpactReport.findById(reportId);
  if (!report) {
    res.status(404).json({success: false, error: 'Impact report not found.'});
    return;
  }

  const currentStatus = report.verificationStatus;
  if (currentStatus === nextStatus) {
    res.status(409).json({
      success: false,
      code: 'DUPLICATE_STATUS_TRANSITION',
      error: `Impact report is already '${currentStatus}'.`,
    });
    return;
  }

  const allowedTransitions: Record<ImpactVerificationStatus, ImpactVerificationStatus[]> = {
    reported: ['verified', 'changes_requested', 'rejected'],
    changes_requested: ['reported', 'verified', 'rejected'],
    verified: [],
    rejected: ['reported', 'changes_requested'],
  };
  if (!allowedTransitions[currentStatus]?.includes(nextStatus)) {
    res.status(409).json({
      success: false,
      code: 'INVALID_STATUS_TRANSITION',
      error:
        currentStatus === 'verified'
          ? 'This impact report has already been independently verified and cannot be contradicted or re-rejected.'
          : "A rejected impact report must first be reopened to 'reported' or 'changes_requested' before verification.",
    });
    return;
  }
  if ((nextStatus === 'rejected' || nextStatus === 'changes_requested') && note.length < 5) {
    res.status(400).json({
      success: false,
      error:
        'Provide a meaningful reason (at least 5 characters) when rejecting an impact report or requesting changes.',
    });
    return;
  }

  const now = new Date();
  report.verificationStatus = nextStatus;
  report.verificationNote = note;
  if (nextStatus === 'reported' || nextStatus === 'changes_requested') {
    report.verifiedByUserId = null;
    report.verifiedAt = null;
  } else {
    report.verifiedByUserId = adminUser._id;
    report.verifiedAt = now;
  }
  report.reviewHistory = [
    ...(report.reviewHistory || []),
    {
      fromStatus: currentStatus,
      toStatus: nextStatus,
      note,
      actorUserId: adminUser._id,
      actorPlatformId: adminUser.uniquePlatformId || 'ADMIN',
      reviewedAt: now,
    },
  ].slice(-30);
  await report.save();

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_IMPACT_REPORT_REVIEWED',
    targetUserId: report.ngoUserId,
    details: {
      reportId: String(report._id),
      eventId: String(report.eventId),
      previousStatus: currentStatus,
      status: nextStatus,
      note,
      actorPlatformId: adminUser.uniquePlatformId || null,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  const statusLabel =
    nextStatus === 'verified'
      ? 'Admin Verified'
      : nextStatus === 'changes_requested'
        ? 'Changes Requested'
        : nextStatus === 'rejected'
          ? 'Rejected'
          : 'Reopened for Review';
  await notifyImportantVolunteeringUpdate({
    recipientUserId: report.ngoUserId,
    type: 'impact_report',
    title: `Impact Report ${statusLabel}`,
    message: `Your social impact report was updated from '${currentStatus.replace(/_/g, ' ')}' to '${statusLabel}'.${note ? ` Reviewer note: ${note}` : ''}`,
    deepLink: `/dashboard?tab=analytics&eventId=${String(report.eventId)}&reportId=${String(report._id)}`,
    dedupeKey: `imp-rev:${String(report._id)}:${nextStatus}:${now.getTime()}`,
    now,
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message:
      nextStatus === 'reported'
        ? 'Impact report reopened for pending review.'
        : nextStatus === 'changes_requested'
          ? 'Impact report returned to NGO with requested changes.'
          : `Impact report marked as '${nextStatus}'.`,
    report: {
      id: String(report._id),
      verificationStatus: report.verificationStatus,
      verificationNote: report.verificationNote || '',
      verifiedAt: report.verifiedAt || null,
      version: Number(report.version || 1),
      reviewHistory: report.reviewHistory.slice(-10).reverse(),
    },
  });
}

export async function exportAdminPlatformImpactReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const format = (optionalPlainString(req.query.format) || 'pdf').toLowerCase();
  const analytics = await buildAdminPlatformAnalytics({
    from: optionalPlainString(req.query.from) || undefined,
    to: optionalPlainString(req.query.to) || undefined,
    category: optionalPlainString(req.query.category) || undefined,
    status: optionalPlainString(req.query.status) || undefined,
  });

  if (format === 'csv') {
    const csv = buildCsvDocument(
      ['Metric', 'Value', 'Classification'],
      [
        ['Total Students', analytics.users.totalStudents, 'Verified System Record'],
        ['Total NGOs', analytics.users.totalNgos, 'Verified System Record'],
        ['Approved NGOs', analytics.users.ngoApproved, 'Verified System Record'],
        ['Total Events', analytics.events.total, 'Verified System Record'],
        ['Applications Total', analytics.applications.total, 'Verified System Record'],
        ['Accepted Applications', analytics.applications.accepted, 'Verified System Record'],
        ['Verified Attendance Count', analytics.attendance.verifiedAttendance, 'Verified'],
        ['Verified Volunteer Hours', analytics.attendance.verifiedHours, 'Verified'],
        ['Issued Certificates', analytics.impact.issuedCertificates, 'Verified'],
        ['Net Volunteering Credits', analytics.impact.netCredits, 'Verified'],
        ['Reported Beneficiaries', analytics.impact.reportedBeneficiaries, 'NGO-Reported'],
        [
          'Verified Beneficiaries',
          analytics.impact.verifiedBeneficiaries,
          'Independently Verified',
        ],
      ]
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="volunteerly-platform-impact.csv"'
    );
    res.status(200).send(csv);
    return;
  }

  const pdfBytes = await buildStructuredPdfReport({
    title: 'VOLUNTEERLY Platform Social Impact Report',
    subtitle: 'Cross-Platform Volunteering, Attendance, Growth & Impact Summary',
    verificationLabel: 'Verified Attendance & Certificates Separated from NGO-Reported Claims',
    sections: [
      {
        heading: 'Platform Community & Events',
        lines: [
          `Total Users: ${analytics.users.totalUsers} (Students: ${analytics.users.totalStudents}, NGOs: ${analytics.users.totalNgos}, Active: ${analytics.users.activeUsers})`,
          `NGO Verification: ${analytics.users.ngoApproved} approved, ${analytics.users.ngoPending} pending, ${analytics.users.ngoRejected} rejected`,
          `Events Tracked: ${analytics.events.total}`,
          `Applications: ${analytics.applications.total} total (Accepted: ${analytics.applications.accepted}, Pending: ${analytics.applications.pending}, Rejected: ${analytics.applications.rejected}, Withdrawn: ${analytics.applications.withdrawn}, Waitlisted: ${analytics.applications.waitlisted})`,
        ],
      },
      {
        heading: 'Verified Participation & Recognition',
        lines: [
          `Verified Attendance: ${analytics.attendance.verifiedAttendance} | No-Shows: ${analytics.attendance.noShows} | Rate: ${analytics.attendance.attendancePercentage}%`,
          `Verified Volunteering Hours: ${analytics.attendance.verifiedHours} hrs`,
          `Issued Certificates: ${analytics.impact.issuedCertificates} | Net Credits Issued: ${analytics.impact.netCredits}`,
        ],
      },
      {
        heading: 'Social Impact (Reported vs Verified)',
        lines: [
          `NGO Impact Reports: ${analytics.impact.totalImpactReports} (Verified: ${analytics.impact.verifiedImpactReports}, Pending Review: ${analytics.impact.pendingImpactReports})`,
          `Reported Beneficiaries Reached: ${analytics.impact.reportedBeneficiaries}`,
          `Independently Verified Beneficiaries: ${analytics.impact.verifiedBeneficiaries}`,
        ],
      },
    ],
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="volunteerly-platform-impact.pdf"'
  );
  res.status(200).send(Buffer.from(pdfBytes));
}
