import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {
  OutdoorSafetyDeclaration,
  type SafetyAdminReviewStatus,
} from '../models/OutdoorSafetyDeclaration.ts';
import {Registration, type RegistrationStatus} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {StudentSafetyAcknowledgement} from '../models/StudentSafetyAcknowledgement.ts';
import {
  ACTIVE_REGISTRATION_STATUSES,
  APPROVED_REGISTRATION_STATUSES,
} from '../utils/eventLifecycle.ts';
import {
  OFFLINE_APPLICATION_WINDOW_DAYS,
  OFFLINE_MIN_ADVANCE_DAYS,
  ONLINE_MIN_ADVANCE_DAYS,
  OUTDOOR_SAFETY_DISCLAIMER,
  OUTDOOR_SAFETY_POLICY_VERSION,
  calendarDaysBetween,
  computeApplicationWindow,
  deriveRecruitmentStatus,
} from '../utils/recruitmentTimeline.ts';
import {optionalPlainString} from '../utils/sanitize.ts';
import {estimateApproximateDistance} from '../services/locationService.ts';
import {
  notifyImportantVolunteeringUpdate,
  notifyOutdoorSafetyInstructions,
} from '../services/notificationService.ts';
import {
  applyTwoDayDeadlineExtension,
  evaluateAndRecordShortage,
  recordStudentSafetyAcknowledgement,
  scoreApplicantsForEvent,
} from '../services/recruitmentService.ts';

function isValidHttpUrl(val: string): boolean {
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// ============================================================================
// STUDENT: Event Recruitment Timeline, Distance & Safety Acknowledgement
// ============================================================================

export async function getStudentEventRecruitmentInfo(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }

  const [event, pref, reg, ack, decl] = await Promise.all([
    Event.findById(eventId).lean(),
    StudentPreference.findOne({studentUserId: studentUser._id})
      .select('homeCity homeArea homePincode maxTravelDistanceKm preferredLocations')
      .lean(),
    Registration.findOne({eventId, studentUserId: studentUser._id}).lean(),
    StudentSafetyAcknowledgement.findOne({eventId, studentUserId: studentUser._id}).lean(),
    OutdoorSafetyDeclaration.findOne({eventId})
      .select('policyVersion safetyInstructions acceptedAt adminReviewStatus')
      .lean(),
  ]);

  if (!event || event.status === 'draft') {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }

  const now = new Date();
  const computed = computeApplicationWindow(
    new Date(event.startDate),
    event.eventTimezone,
    event.publishedAt ? new Date(event.publishedAt) : now,
    {
      isRemote: Boolean(event.isRemote),
      registrationDeadline: event.registrationDeadline,
    }
  );
  const openAt = event.applicationOpenAt || event.publishedAt || computed.applicationOpenAt;
  const originalCloseAt =
    event.originalApplicationCloseAt ||
    event.applicationCloseAt ||
    event.registrationDeadline ||
    computed.originalApplicationCloseAt;
  const extendedCloseAt = event.extendedApplicationCloseAt || null;
  const closeAt = extendedCloseAt || event.applicationCloseAt || event.registrationDeadline;
  const windowDays = event.isRemote
    ? Math.max(
        0,
        calendarDaysBetween(new Date(openAt), new Date(originalCloseAt), event.eventTimezone)
      )
    : OFFLINE_APPLICATION_WINDOW_DAYS;

  const distance = estimateApproximateDistance({
    student: {
      city: pref?.homeCity,
      area: pref?.homeArea,
      pincode: pref?.homePincode,
      rawText: pref?.preferredLocations?.[0] || '',
    },
    event: {
      city: event.eventCity,
      area: event.eventArea,
      pincode: event.eventPincode,
      rawText: event.location,
    },
    isRemote: Boolean(event.isRemote),
    maxTravelDistanceKm: pref?.maxTravelDistanceKm ?? null,
  });

  res.status(200).json({
    success: true,
    recruitment: {
      eventId: String(event._id),
      isRemote: Boolean(event.isRemote),
      startDate: event.startDate,
      publishedAt: event.publishedAt || null,
      eventTimezone: event.eventTimezone || computed.eventTimezone,
      applicationScheduleMode: event.applicationScheduleMode || 'legacy',
      applicationOpenAt: openAt,
      originalApplicationCloseAt: originalCloseAt,
      extendedApplicationCloseAt: extendedCloseAt,
      applicationCloseAt: closeAt,
      windowDays,
      minAdvanceDays: event.isRemote ? ONLINE_MIN_ADVANCE_DAYS : OFFLINE_MIN_ADVANCE_DAYS,
      msUntilOpen: new Date(openAt).getTime() - now.getTime(),
      msUntilClose: new Date(closeAt).getTime() - now.getTime(),
      recruitmentStatus: deriveRecruitmentStatus({
        eventStatus: event.status,
        applicationScheduleMode: event.applicationScheduleMode,
        applicationOpenAt: openAt,
        applicationCloseAt: closeAt,
        extendedApplicationCloseAt: extendedCloseAt,
        registrationDeadline: closeAt,
        registeredCount: event.registeredCount,
        maxVolunteers: event.maxVolunteers,
        minVolunteers: event.minVolunteers,
        extensionCount: event.extensionCount || 0,
        now,
      }),
      minVolunteers: event.minVolunteers ?? null,
      maxVolunteers: event.maxVolunteers,
      registeredCount: event.registeredCount,
      extensionCount: event.extensionCount || 0,
      distance,
      isOutdoor: Boolean(event.isOutdoor),
      safetyInstructions:
        decl?.safetyInstructions || event.safetyInstructions || '',
      safetyPolicyVersion:
        decl?.policyVersion || OUTDOOR_SAFETY_POLICY_VERSION,
      safetyAcknowledged: Boolean(ack),
      safetyAcknowledgedAt: ack?.acknowledgedAt || null,
      myRegistration: reg
        ? {
            id: String(reg._id),
            status: reg.status,
            waitlistPosition: reg.waitlistPosition ?? null,
            rejectionReason: reg.rejectionReason || '',
          }
        : null,
    },
  });
}

export async function acknowledgeStudentEventSafety(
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
  if (!event || event.status === 'draft') {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }

  if (req.body?.accepted !== true) {
    res.status(400).json({
      success: false,
      error: 'You must explicitly confirm that you have read and understood the event safety instructions.',
    });
    return;
  }

  const ack = await recordStudentSafetyAcknowledgement({
    event,
    studentUserId: studentUser._id,
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: 'Event safety instructions acknowledged.',
    acknowledgement: {
      id: String(ack._id),
      eventId: String(ack.eventId),
      policyVersion: ack.policyVersion,
      acknowledgedAt: ack.acknowledgedAt,
    },
  });
}

// ============================================================================
// NGO: Overflow Selection Scoring, Underflow 2-Day Extension & Safety Agreement
// ============================================================================

export async function getNgoEventSelectionBoard(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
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
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Forbidden: you do not own this event.'});
    return;
  }

  // Score any pending/waitlisted applicants automatically on view if requested or unscored
  const refresh = String(req.query.refresh || '') === 'true';
  if (refresh) {
    await scoreApplicantsForEvent(event);
  }

  const regs = await Registration.find({
    eventId: event._id,
    status: {$in: [...ACTIVE_REGISTRATION_STATUSES, 'rejected'] as unknown as RegistrationStatus[]},
  })
    .sort({selectionScore: -1, registeredAt: 1})
    .lean();

  const studentIds = Array.from(new Set(regs.map((r) => String(r.studentUserId))));
  const [profiles, prefs, acks] =
    studentIds.length > 0
      ? await Promise.all([
          // Strictly exclude sensitive personal attributes (no email/phone/address/rollNumber exposed here)
          StudentProfile.find({userId: {$in: studentIds}})
            .select('userId fullName institution department yearOfStudy skills')
            .lean(),
          StudentPreference.find({studentUserId: {$in: studentIds}})
            .select('studentUserId maxTravelDistanceKm')
            .lean(),
          StudentSafetyAcknowledgement.find({
            eventId: event._id,
            studentUserId: {$in: studentIds},
          })
            .select('studentUserId acknowledgedAt')
            .lean(),
        ])
      : [[], [], []];

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const prefMap = new Map(prefs.map((p) => [String(p.studentUserId), p]));
  const ackMap = new Map(acks.map((a) => [String(a.studentUserId), a]));

  const shortage = await evaluateAndRecordShortage(event);
  const candidates = regs.map((r) => {
    const p = profileMap.get(String(r.studentUserId));
    const pr = prefMap.get(String(r.studentUserId));
    const ack = ackMap.get(String(r.studentUserId));
    return {
      registrationId: String(r._id),
      studentName: p?.fullName || 'Volunteer Applicant',
      institution: p?.institution || '',
      department: p?.department || '',
      yearOfStudy: p?.yearOfStudy || '',
      status: r.status,
      waitlistPosition: r.waitlistPosition ?? null,
      registeredAt: r.registeredAt,
      selectionScore: r.selectionScore ?? null,
      selectionBreakdown: r.selectionBreakdown || null,
      selectionReasons: r.selectionReasons || [],
      estimatedDistanceKm: r.estimatedDistanceKm ?? null,
      withinMaxTravelNote:
        r.estimatedDistanceKm !== null &&
        r.estimatedDistanceKm !== undefined &&
        pr?.maxTravelDistanceKm
          ? r.estimatedDistanceKm <= pr.maxTravelDistanceKm
          : null,
      safetyAcknowledged: Boolean(ack),
      rejectionReason: r.rejectionReason || '',
      decisionHistory: r.decisionHistory || [],
    };
  });

  res.status(200).json({
    success: true,
    event: {
      id: String(event._id),
      title: event.title,
      isRemote: Boolean(event.isRemote),
      publishedAt: event.publishedAt || null,
      eventTimezone: event.eventTimezone,
      applicationScheduleMode: event.applicationScheduleMode,
      applicationOpenAt: event.applicationOpenAt,
      originalApplicationCloseAt:
        event.originalApplicationCloseAt ||
        event.applicationCloseAt ||
        event.registrationDeadline,
      extendedApplicationCloseAt: event.extendedApplicationCloseAt || null,
      applicationCloseAt:
        event.extendedApplicationCloseAt ||
        event.applicationCloseAt ||
        event.registrationDeadline,
      registrationDeadline: event.registrationDeadline,
      startDate: event.startDate,
      minVolunteers: event.minVolunteers ?? null,
      maxVolunteers: event.maxVolunteers,
      registeredCount: event.registeredCount,
      recruitmentStatus: shortage.recruitmentStatus,
      isOverflow:
        regs.filter((r) => r.status === 'pending' || (APPROVED_REGISTRATION_STATUSES as readonly string[]).includes(String(r.status))).length >
        event.maxVolunteers,
      extensionCount: event.extensionCount || 0,
      adminApprovedExtensionAllowance: 0,
      minAdvanceDays: event.isRemote ? ONLINE_MIN_ADVANCE_DAYS : OFFLINE_MIN_ADVANCE_DAYS,
      windowDays: event.isRemote
        ? event.applicationOpenAt
          ? Math.max(
              0,
              calendarDaysBetween(
                new Date(event.applicationOpenAt),
                new Date(event.originalApplicationCloseAt || event.registrationDeadline),
                event.eventTimezone
              )
            )
          : 0
        : OFFLINE_APPLICATION_WINDOW_DAYS,
      requiresAdminException: false,
      adminExceptionStatus: event.adminExceptionStatus || 'none',
      isOutdoor: Boolean(event.isOutdoor),
      safetyDeclarationStatus: event.safetyDeclarationStatus || 'not_required',
    },
    shortage,
    weights: {
      skillsQualifications: 25,
      volunteeringExperience: 20,
      distance: 20,
      availability: 20,
      reliability: 15,
    },
    candidates,
  });
}

export async function scoreNgoEventCandidates(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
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
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Forbidden: you do not own this event.'});
    return;
  }
  const result = await scoreApplicantsForEvent(event);

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'SELECTION_SCORES_CALCULATED',
    targetUserId: ngoUser._id,
    details: {eventId: String(event._id), scoredCount: result.scoredCount},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: `Calculated explainable selection scores for ${result.scoredCount} candidate(s).`,
    scoredCount: result.scoredCount,
  });
}

export async function moveNgoRegistrationToWaitlist(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {registrationId} = req.params;
  if (!mongoose.isValidObjectId(registrationId)) {
    res.status(400).json({success: false, error: 'Invalid registration ID.'});
    return;
  }
  const reg = await Registration.findById(registrationId);
  if (!reg) {
    res.status(404).json({success: false, error: 'Registration not found.'});
    return;
  }
  const event = await Event.findById(reg.eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Associated event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Forbidden: you do not own this event.'});
    return;
  }
  if (reg.status !== 'pending') {
    res.status(400).json({
      success: false,
      error: `Only pending registrations can be placed on the waitlist (current: '${reg.status}').`,
    });
    return;
  }

  const reason =
    optionalPlainString(req.body?.reason).slice(0, 400) ||
    'Placed on waitlist pending capacity availability.';
  const highestWaitlisted = await Registration.findOne({
    eventId: event._id,
    status: 'waitlisted',
  })
    .sort({waitlistPosition: -1})
    .select('waitlistPosition')
    .lean();
  const nextPos = (highestWaitlisted?.waitlistPosition || 0) + 1;

  reg.status = 'waitlisted';
  reg.waitlistPosition = nextPos;
  reg.waitlistedAt = new Date();
  reg.reviewedByNgoId = ngoUser._id;
  reg.reviewedAt = new Date();
  const hist = Array.isArray(reg.decisionHistory) ? reg.decisionHistory : [];
  hist.push({
    decision: 'waitlisted',
    reason,
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    scoreAtDecision: reg.selectionScore ?? null,
    decidedAt: new Date(),
  });
  reg.decisionHistory = hist.slice(-25);
  await reg.save();

  await notifyImportantVolunteeringUpdate({
    recipientUserId: reg.studentUserId,
    event,
    type: 'waitlist',
    title: `Waitlisted: ${event.title}`,
    message: `Your application for '${event.title}' has been placed on the waitlist at position #${nextPos}. ${reason}`,
    deepLink: '/student',
    dedupeKey: `reg-waitlist:${event._id}:${reg.studentUserId}`,
  }).catch(() => undefined);

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'VOLUNTEER_WAITLISTED',
    targetUserId: reg.studentUserId,
    details: {eventId: String(event._id), registrationId: String(reg._id), waitlistPosition: nextPos, reason},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: `Applicant placed on waitlist at position #${nextPos}.`,
    registration: reg,
  });
}

export async function extendNgoEventTwoDays(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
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
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Forbidden: you do not own this event.'});
    return;
  }

  const result = await applyTwoDayDeadlineExtension({
    event,
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    reason: optionalPlainString(req.body?.reason).slice(0, 400),
    ipAddress: req.ip || '',
  });
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: 'code' in result ? result.code : undefined,
      error: result.error,
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: `Application deadline extended by 2 days. ${result.targetedInvitationsSent} targeted invitation(s) sent.`,
    previousDeadline: result.previousDeadline,
    newDeadline: result.newDeadline,
    targetedInvitationsSent: result.targetedInvitationsSent,
    shortage: result.shortage,
    event: result.event,
  });
}

export async function requestNgoAdminException(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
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
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Forbidden: you do not own this event.'});
    return;
  }
  res.status(403).json({
    success: false,
    code: 'MANDATORY_SCHEDULE_POLICY',
    error:
      'Mandatory event scheduling rules cannot be bypassed via exception requests. Offline events must be created and published at least 25 calendar days before the event date, and online events at least 10 calendar days before.',
  });
  return;
}

export async function getNgoOutdoorSafetyDeclaration(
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
    .select('ngoUserId title isOutdoor safetyDeclarationStatus safetyInstructions')
    .lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Forbidden: you do not own this event.'});
    return;
  }
  const declaration = await OutdoorSafetyDeclaration.findOne({eventId}).lean();
  const ackCount = await StudentSafetyAcknowledgement.countDocuments({eventId});

  res.status(200).json({
    success: true,
    policyVersion: OUTDOOR_SAFETY_POLICY_VERSION,
    disclaimerText: OUTDOOR_SAFETY_DISCLAIMER,
    isOutdoor: Boolean(event.isOutdoor),
    safetyDeclarationStatus: event.safetyDeclarationStatus || 'not_required',
    studentAcknowledgementsCount: ackCount,
    declaration,
  });
}

export async function submitNgoOutdoorSafetyDeclaration(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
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
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Forbidden: you do not own this event.'});
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const r = (body.declarationResponses || body) as Record<string, unknown>;

  const emergencyContactName = optionalPlainString(r.emergencyContactName).slice(0, 120);
  const emergencyContactPhone = optionalPlainString(r.emergencyContactPhone).slice(0, 30);
  const emergencyContactRole =
    optionalPlainString(r.emergencyContactRole).slice(0, 80) || 'Site Coordinator';
  const transportationProvided = Boolean(r.transportationProvided);
  const transportationSafety = Boolean(r.transportationSafety);
  const disclaimerAcknowledged = Boolean(body.disclaimerAcknowledged);

  const allChecks = {
    safeVenueAndPermissions: Boolean(r.safeVenueAndPermissions),
    riskAssessmentAndWeather: Boolean(r.riskAssessmentAndWeather),
    volunteerSupervision: Boolean(r.volunteerSupervision),
    firstAidAndEmergency: Boolean(r.firstAidAndEmergency),
    attendanceAndSafeDeparture: Boolean(r.attendanceAndSafeDeparture),
    incidentReportingAndEscalation: Boolean(r.incidentReportingAndEscalation),
    volunteerReleaseProcedures: Boolean(r.volunteerReleaseProcedures),
  };

  if (Object.values(allChecks).some((v) => !v)) {
    res.status(400).json({
      success: false,
      error: 'All mandatory outdoor safety responsibility checks must be confirmed.',
    });
    return;
  }
  if (!emergencyContactName || !emergencyContactPhone) {
    res.status(400).json({
      success: false,
      error: 'Emergency contact name and phone number are required.',
    });
    return;
  }
  if (transportationProvided && !transportationSafety) {
    res.status(400).json({
      success: false,
      error: 'Transportation safety must be confirmed when transportation is provided.',
    });
    return;
  }
  if (!disclaimerAcknowledged) {
    res.status(400).json({
      success: false,
      error: 'You must acknowledge the NGO Responsibility Agreement disclaimer.',
    });
    return;
  }

  const safetyInstructions = optionalPlainString(body.safetyInstructions).slice(0, 2500);
  const supportingDocumentUrls = (Array.isArray(body.supportingDocumentUrls)
    ? body.supportingDocumentUrls.slice(0, 10)
    : []
  )
    .map((u) => optionalPlainString(u))
    .filter((u) => u && isValidHttpUrl(u));

  const now = new Date();
  const responsesPayload = {
    ...allChecks,
    safeVenueNotes: optionalPlainString(r.safeVenueNotes).slice(0, 500),
    riskAssessmentNotes: optionalPlainString(r.riskAssessmentNotes).slice(0, 500),
    supervisionNotes: optionalPlainString(r.supervisionNotes).slice(0, 500),
    firstAidNotes: optionalPlainString(r.firstAidNotes).slice(0, 500),
    emergencyContactName,
    emergencyContactPhone,
    emergencyContactRole,
    transportationProvided,
    transportationSafety,
    transportationNotes: optionalPlainString(r.transportationNotes).slice(0, 500),
    departureNotes: optionalPlainString(r.departureNotes).slice(0, 500),
    incidentNotes: optionalPlainString(r.incidentNotes).slice(0, 500),
    releaseNotes: optionalPlainString(r.releaseNotes).slice(0, 500),
  };

  let declaration = await OutdoorSafetyDeclaration.findOne({eventId: event._id});
  const historyEntry = {
    policyVersion: OUTDOOR_SAFETY_POLICY_VERSION,
    representativeUserId: ngoUser._id,
    acceptedAt: now,
    summary: `Accepted by NGO representative (emergency contact: ${emergencyContactName}).`,
  };

  if (declaration) {
    declaration.representativeUserId = ngoUser._id;
    declaration.policyVersion = OUTDOOR_SAFETY_POLICY_VERSION;
    declaration.disclaimerText = OUTDOOR_SAFETY_DISCLAIMER;
    declaration.disclaimerAcknowledged = true;
    declaration.declarationResponses = responsesPayload;
    declaration.safetyInstructions = safetyInstructions;
    declaration.supportingDocumentUrls = supportingDocumentUrls;
    declaration.acceptedAt = now;
    declaration.adminReviewStatus = 'pending';
    declaration.adminReviewedByUserId = null;
    declaration.adminReviewedAt = null;
    declaration.history = [...(declaration.history || []), historyEntry].slice(-20);
    await declaration.save();
  } else {
    declaration = await OutdoorSafetyDeclaration.create({
      eventId: event._id,
      ngoUserId: ngoUser._id,
      representativeUserId: ngoUser._id,
      policyVersion: OUTDOOR_SAFETY_POLICY_VERSION,
      disclaimerText: OUTDOOR_SAFETY_DISCLAIMER,
      disclaimerAcknowledged: true,
      declarationResponses: responsesPayload,
      safetyInstructions,
      supportingDocumentUrls,
      acceptedAt: now,
      adminReviewStatus: 'pending',
      history: [historyEntry],
    });
  }

  event.isOutdoor = true;
  event.safetyDeclarationStatus = 'accepted';
  if (safetyInstructions) event.safetyInstructions = safetyInstructions;
  await event.save();

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'OUTDOOR_SAFETY_DECLARATION_ACCEPTED',
    targetUserId: ngoUser._id,
    details: {
      eventId: String(event._id),
      declarationId: String(declaration._id),
      policyVersion: declaration.policyVersion,
      emergencyContactName,
      transportationProvided,
      acceptedAt: now.toISOString(),
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  // Notify already-registered volunteers of updated safety instructions
  const activeRegs = await Registration.find({
    eventId: event._id,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES, 'pending'] as unknown as RegistrationStatus[]},
  })
    .select('studentUserId')
    .lean();
  for (const ar of activeRegs) {
    await notifyOutdoorSafetyInstructions({
      recipientUserId: ar.studentUserId,
      event,
      now,
    }).catch(() => undefined);
  }

  res.status(200).json({
    success: true,
    message: 'Outdoor-event safety responsibility agreement recorded.',
    declaration,
  });
}

// ============================================================================
// ADMIN: Deadline Monitoring, Exceptions, Extensions, Safety Review & Audit
// ============================================================================

export async function getAdminRecruitmentOversight(
  _req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const [recentEvents, priorityEvents, declarations, selectionAudits] = await Promise.all([
    Event.find({})
      .sort({startDate: 1})
      .limit(120)
      .lean(),
    Event.find({
      $or: [
        {adminExceptionStatus: 'pending'},
        {isRecruitingShortage: true},
        {recruitmentStatus: 'underflow'},
      ],
    })
      .sort({startDate: 1})
      .limit(100)
      .lean(),
    OutdoorSafetyDeclaration.find({})
      .sort({acceptedAt: -1})
      .limit(100)
      .lean(),
    AuditLog.find({
      action: {
        $in: [
          'REGISTRATION_APPROVED',
          'REGISTRATION_REJECTED',
          'VOLUNTEER_WAITLISTED',
          'SELECTION_SCORES_CALCULATED',
          'EVENT_TWO_DAY_EXTENSION_APPLIED',
          'ADMIN_EXCEPTION_DECIDED',
          'ADMIN_EXTRA_EXTENSION_AUTHORIZED',
          'OUTDOOR_SAFETY_DECLARATION_ACCEPTED',
          'OUTDOOR_SAFETY_REVIEWED',
        ],
      },
    })
      .sort({createdAt: -1})
      .limit(50)
      .lean(),
  ]);

  const evMap = new Map<string, (typeof recentEvents)[number]>();
  for (const e of [...priorityEvents, ...recentEvents]) {
    evMap.set(String(e._id), e);
  }
  const events = Array.from(evMap.values());

  const ngoIds = [
    ...new Set([
      ...events.map((e) => String(e.ngoUserId)),
      ...declarations.map((d) => String(d.ngoUserId)),
    ]),
  ];
  const ngos =
    ngoIds.length > 0
      ? await NgoProfile.find({userId: {$in: ngoIds}})
          .select('userId organizationName')
          .lean()
      : [];

  const ngoMap = new Map(ngos.map((n) => [String(n.userId), n.organizationName]));
  const now = new Date();

  const monitoredEvents = events.map((e) => ({
    id: String(e._id),
    title: e.title,
    ngoName: ngoMap.get(String(e.ngoUserId)) || 'NGO',
    status: e.status,
    isRemote: Boolean(e.isRemote),
    eventTimezone: e.eventTimezone || 'Asia/Kolkata',
    applicationScheduleMode: e.applicationScheduleMode || 'legacy',
    startDate: e.startDate,
    publishedAt: e.publishedAt || null,
    applicationOpenAt: e.applicationOpenAt,
    originalApplicationCloseAt:
      e.originalApplicationCloseAt || e.applicationCloseAt || e.registrationDeadline,
    extendedApplicationCloseAt: e.extendedApplicationCloseAt || null,
    applicationCloseAt:
      e.extendedApplicationCloseAt || e.applicationCloseAt || e.registrationDeadline,
    registrationDeadline: e.registrationDeadline,
    minVolunteers: e.minVolunteers ?? null,
    maxVolunteers: e.maxVolunteers,
    registeredCount: e.registeredCount,
    recruitmentStatus: deriveRecruitmentStatus({
      eventStatus: e.status,
      applicationScheduleMode: e.applicationScheduleMode,
      applicationOpenAt: e.applicationOpenAt,
      applicationCloseAt: e.applicationCloseAt,
      extendedApplicationCloseAt: e.extendedApplicationCloseAt,
      registrationDeadline: e.registrationDeadline,
      registeredCount: e.registeredCount,
      maxVolunteers: e.maxVolunteers,
      minVolunteers: e.minVolunteers,
      extensionCount: e.extensionCount || 0,
      now,
    }),
    requiresAdminException: Boolean(e.requiresAdminException),
    adminExceptionStatus: e.adminExceptionStatus || 'none',
    adminExceptionReason: e.adminExceptionReason || '',
    extensionCount: e.extensionCount || 0,
    adminApprovedExtensionAllowance: 0,
    isRecruitingShortage: Boolean(e.isRecruitingShortage),
    isOutdoor: Boolean(e.isOutdoor),
    safetyDeclarationStatus: e.safetyDeclarationStatus || 'not_required',
  }));

  res.status(200).json({
    success: true,
    oversight: {
      pendingExceptions: monitoredEvents.filter((e) => e.adminExceptionStatus === 'pending'),
      shortages: monitoredEvents.filter((e) => e.isRecruitingShortage || e.recruitmentStatus === 'underflow'),
      extendedEvents: monitoredEvents.filter((e) => e.extensionCount > 0),
      monitoredEvents,
      safetyDeclarations: declarations.map((d) => ({
        id: String(d._id),
        eventId: String(d.eventId),
        eventTitle: evMap.get(String(d.eventId))?.title || 'Event',
        ngoName: ngoMap.get(String(d.ngoUserId)) || 'NGO',
        policyVersion: d.policyVersion,
        acceptedAt: d.acceptedAt,
        adminReviewStatus: d.adminReviewStatus,
        adminReviewNote: d.adminReviewNote || '',
        emergencyContactName: d.declarationResponses?.emergencyContactName || '',
        emergencyContactPhone: d.declarationResponses?.emergencyContactPhone || '',
        transportationProvided: Boolean(d.declarationResponses?.transportationProvided),
        supportingDocumentUrls: d.supportingDocumentUrls || [],
      })),
      selectionAudits: selectionAudits.map((a) => ({
        id: String(a._id),
        action: a.action,
        actorRole: a.actorRole,
        details: a.details || {},
        createdAt: a.createdAt,
      })),
    },
  });
}

export async function decideAdminScheduleException(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const decision = optionalPlainString(req.body?.decision);
  if (decision !== 'approved' && decision !== 'rejected') {
    res.status(400).json({
      success: false,
      error: "decision must be 'approved' or 'rejected'.",
    });
    return;
  }
  const note = optionalPlainString(req.body?.note).slice(0, 500);
  const event = await Event.findById(eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (decision === 'approved') {
    res.status(403).json({
      success: false,
      code: 'MANDATORY_SCHEDULE_POLICY',
      error:
        'Mandatory event scheduling rules cannot be bypassed. Offline events require at least 25 calendar days notice and online events require at least 10 calendar days notice.',
    });
    return;
  }
  event.adminExceptionStatus = decision;
  event.adminExceptionDecisionNote = note;
  event.adminExceptionByUserId = adminUser._id;
  event.adminExceptionAt = new Date();
  await event.save();

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_EXCEPTION_DECIDED',
    targetUserId: event.ngoUserId,
    details: {eventId: String(event._id), decision, note},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  await notifyImportantVolunteeringUpdate({
    recipientUserId: event.ngoUserId,
    event,
    type: 'event_update',
    title: `Schedule Exception Rejected: ${event.title}`,
    message: `Your short-notice event scheduling exception for '${event.title}' was ${decision}.${note ? ` Note: ${note}` : ''}`,
    deepLink: `/ngo/events/${event._id}`,
    dedupeKey: `admin-exc:${event._id}:${decision}`,
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: `Event schedule exception ${decision}.`,
    event,
  });
}

export async function authorizeAdminExtraExtension(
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
  // Strict policy: extensions beyond the single 2-calendar-day allowance are not permitted.
  if ((event.extensionCount || 0) >= 1) {
    res.status(403).json({
      success: false,
      code: 'EXTENSION_LIMIT_REACHED',
      error:
        'The application deadline can only be extended once by 2 calendar days. Additional extensions are not permitted under the mandatory scheduling policy.',
    });
    return;
  }
  const applyNow = Boolean(req.body?.applyImmediately);
  let extensionResult = null;
  if (applyNow) {
    const ext = await applyTwoDayDeadlineExtension({
      event,
      actorUserId: adminUser._id,
      actorRole: 'admin',
      reason: optionalPlainString(req.body?.note).slice(0, 400) || 'Admin-applied 2-calendar-day extension',
      ipAddress: req.ip || '',
    });
    if (!ext.ok) {
      res.status(ext.status).json({success: false, error: ext.error});
      return;
    }
    extensionResult = ext;
  }

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_EXTRA_EXTENSION_AUTHORIZED',
    targetUserId: event.ngoUserId,
    details: {
      eventId: String(event._id),
      newAllowance: event.adminApprovedExtensionAllowance,
      appliedImmediately: applyNow,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: applyNow
      ? 'Additional 2-day extension authorized and applied.'
      : 'Additional 2-day extension authorized for this event.',
    adminApprovedExtensionAllowance: event.adminApprovedExtensionAllowance,
    extensionResult,
  });
}

export async function reviewAdminOutdoorSafetyDeclaration(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {declarationId} = req.params;
  if (!mongoose.isValidObjectId(declarationId)) {
    res.status(400).json({success: false, error: 'Invalid declaration ID.'});
    return;
  }
  const status = optionalPlainString(req.body?.status) as SafetyAdminReviewStatus;
  if (status !== 'approved' && status !== 'flagged') {
    res.status(400).json({
      success: false,
      error: "status must be 'approved' or 'flagged'.",
    });
    return;
  }
  const note = optionalPlainString(req.body?.note).slice(0, 600);
  const decl = await OutdoorSafetyDeclaration.findById(declarationId);
  if (!decl) {
    res.status(404).json({success: false, error: 'Safety declaration not found.'});
    return;
  }
  decl.adminReviewStatus = status;
  decl.adminReviewNote = note;
  decl.adminReviewedByUserId = adminUser._id;
  decl.adminReviewedAt = new Date();
  await decl.save();

  await Event.updateOne(
    {_id: decl.eventId},
    {$set: {safetyDeclarationStatus: status}}
  );

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'OUTDOOR_SAFETY_REVIEWED',
    targetUserId: decl.ngoUserId,
    details: {
      declarationId: String(decl._id),
      eventId: String(decl.eventId),
      status,
      note,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: `Outdoor safety declaration marked as '${status}'.`,
    declaration: decl,
  });
}
