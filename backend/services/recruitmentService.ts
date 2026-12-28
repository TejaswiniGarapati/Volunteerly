import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event, type IEvent} from '../models/Event.ts';
import {OutdoorSafetyDeclaration} from '../models/OutdoorSafetyDeclaration.ts';
import {
  Registration,
  type IRegistration,
  type ISelectionBreakdown,
  type RegistrationStatus,
} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {StudentSafetyAcknowledgement} from '../models/StudentSafetyAcknowledgement.ts';
import {
  deriveDayOfWeekUtc,
  deriveEventTimingSlot,
  type TimingSlot,
} from '../utils/engagementConstants.ts';
import {
  ACTIVE_REGISTRATION_STATUSES,
  APPROVED_REGISTRATION_STATUSES,
} from '../utils/eventLifecycle.ts';
import {
  OFFLINE_APPLICATION_WINDOW_DAYS,
  OFFLINE_EXTENSION_DAYS,
  OUTDOOR_SAFETY_POLICY_VERSION,
  addCalendarDaysInTimezone,
  deriveRecruitmentStatus,
  normalizeEventTimezone,
} from '../utils/recruitmentTimeline.ts';
import {generateInvitationsForEvent, recordEventUpdate} from './invitationService.ts';
import {
  distanceEstimateToRatio,
  estimateApproximateDistance,
  type DistanceEstimate,
} from './locationService.ts';
import {evaluateEventMatchForStudent} from './matchingService.ts';
import {
  notifyEventUpdate,
  notifyImportantVolunteeringUpdate,
} from './notificationService.ts';

function norm(val: unknown): string {
  return typeof val === 'string'
    ? val.trim().toLowerCase().replace(/\s+/g, ' ')
    : '';
}

function toSet(arr: unknown): Set<string> {
  if (!Array.isArray(arr)) return new Set();
  const s = new Set<string>();
  for (const x of arr) {
    const t = norm(x);
    if (t) s.add(t);
  }
  return s;
}

export interface SelectionScoreResult {
  eligibilityPassed: boolean;
  ineligibilityReasons: string[];
  totalScore: number;
  breakdown: ISelectionBreakdown;
  reasons: string[];
  distanceEstimate: DistanceEstimate;
}

/**
 * Explainable, non-discriminatory volunteer selection score (exact 25/20/20/20/15 weights).
 * Excludes all sensitive personal attributes. Never auto-rejects applicants solely by score.
 */
export async function computeApplicantSelectionScore(params: {
  event: IEvent;
  studentUserId: mongoose.Types.ObjectId | string;
  now?: Date;
}): Promise<SelectionScoreResult> {
  const {event, studentUserId, now = new Date()} = params;

  const [profile, pref, pastAttendances] = await Promise.all([
    StudentProfile.findOne({userId: studentUserId})
      .select('userId department yearOfStudy institution skills')
      .lean(),
    StudentPreference.findOne({studentUserId})
      .select(
        'skills qualifications preferredDays preferredTimings preferredLocations homeCity homeArea homePincode maxTravelDistanceKm'
      )
      .lean(),
    Attendance.find({studentUserId})
      .select('eventId status verificationStatus')
      .lean(),
  ]);

  const reasons: string[] = [];
  const distanceEstimate = estimateApproximateDistance({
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

  // 1. Mandatory eligibility checks FIRST (reusing matchingService rules)
  const syntheticProfile = profile || {
    department: '',
    yearOfStudy: '',
    institution: '',
    skills: [],
  };
  const eventPlain =
    typeof (event as unknown as {toObject?: () => Record<string, unknown>}).toObject === 'function'
      ? (event as unknown as {toObject: () => Record<string, unknown>}).toObject()
      : (event as unknown as Record<string, unknown>);
  const matchCheck = evaluateEventMatchForStudent({
    event: {
      ...eventPlain,
      registeredCount: 0,
      maxVolunteers: Math.max(1, event.maxVolunteers),
    } as IEvent,
    studentProfile: syntheticProfile,
    preference: pref
      ? {
          skills: pref.skills,
          qualifications: pref.qualifications,
          preferredDays: pref.preferredDays,
          preferredTimings: pref.preferredTimings,
          preferredLocations: pref.preferredLocations,
        }
      : null,
    existingRegistrationStatus: null,
    now: new Date(Math.min(now.getTime(), new Date(event.registrationDeadline).getTime() - 1000)),
  });

  if (!matchCheck.eligibilityPassed) {
    return {
      eligibilityPassed: false,
      ineligibilityReasons: matchCheck.ineligibilityReasons,
      totalScore: 0,
      breakdown: {
        skillsQualifications: 0,
        volunteeringExperience: 0,
        distance: 0,
        availability: 0,
        reliability: 0,
      },
      reasons: [`Did not meet mandatory eligibility: ${matchCheck.ineligibilityReasons.join(' ')}`],
      distanceEstimate,
    };
  }

  // 2. Relevant skills and qualifications (25%)
  const studentSkills = new Set<string>([
    ...toSet(profile?.skills),
    ...toSet(pref?.skills),
  ]);
  const studentQuals = toSet(pref?.qualifications);
  const reqSkills = (event.requiredSkills || []).filter((s) => norm(s).length > 0);
  const reqQuals = (event.requiredQualifications || []).filter((q) => norm(q).length > 0);

  let skillRatio = 0.7;
  if (reqSkills.length > 0 || reqQuals.length > 0) {
    const matchedSkills = reqSkills.filter((s) => studentSkills.has(norm(s)));
    const matchedQuals = reqQuals.filter(
      (q) => studentQuals.has(norm(q)) || studentSkills.has(norm(q))
    );
    skillRatio =
      (matchedSkills.length + matchedQuals.length) /
      (reqSkills.length + reqQuals.length);
    if (matchedSkills.length > 0 || matchedQuals.length > 0) {
      reasons.push(
        `Matched ${matchedSkills.length + matchedQuals.length}/${reqSkills.length + reqQuals.length} required skills/qualifications`
      );
    } else {
      reasons.push('No exact listed skill overlap (eligible to participate)');
    }
  } else {
    reasons.push('Open role — no specialized skills required');
  }
  const skillsQualifications = Math.round(25 * skillRatio * 100) / 100;

  // 3. Relevant volunteering experience (20%)
  const verifiedPresent = pastAttendances.filter(
    (a) => a.status === 'present' && a.verificationStatus === 'verified'
  );
  const pastEventIds = Array.from(new Set(verifiedPresent.map((a) => String(a.eventId))));
  let sameCategoryCount = 0;
  if (pastEventIds.length > 0) {
    const pastEvents = await Event.find({_id: {$in: pastEventIds}})
      .select('category')
      .lean();
    const targetCat = norm(event.category);
    sameCategoryCount = pastEvents.filter((e) => norm(e.category) === targetCat).length;
  }
  let expRatio = 0.35; // Fair newcomer baseline so first-time volunteers can still be chosen
  if (pastEventIds.length > 0) {
    const totalBonus = Math.min(0.6, pastEventIds.length * 0.15);
    const catBonus = Math.min(0.4, sameCategoryCount * 0.2);
    expRatio = Math.min(1, totalBonus + catBonus);
    reasons.push(
      sameCategoryCount > 0
        ? `${pastEventIds.length} verified event(s) (${sameCategoryCount} in ${event.category})`
        : `${pastEventIds.length} verified volunteering event(s) completed`
    );
  } else {
    reasons.push('New volunteer (baseline experience score applied)');
  }
  const volunteeringExperience = Math.round(20 * expRatio * 100) / 100;

  // 4. Distance from event (20%) — neutral when location missing
  const distRatio = distanceEstimateToRatio(distanceEstimate, pref?.maxTravelDistanceKm ?? null);
  const distance = Math.round(20 * distRatio * 100) / 100;
  reasons.push(distanceEstimate.proximityLabel);

  // 5. Availability (20%)
  const prefDays = toSet(pref?.preferredDays);
  const prefTimings = toSet(pref?.preferredTimings);
  const eventDay = deriveDayOfWeekUtc(new Date(event.startDate));
  const eventTiming: TimingSlot =
    event.timingSlot && event.timingSlot !== 'flexible'
      ? event.timingSlot
      : deriveEventTimingSlot(new Date(event.startDate));

  let availRatio = 0;
  if (prefDays.size === 0) {
    availRatio += 0.3; // neutral 60% of 0.5
  } else if (eventDay && prefDays.has(eventDay)) {
    availRatio += 0.5;
    reasons.push(`Available on ${eventDay}`);
  }
  if (prefTimings.size === 0) {
    availRatio += 0.3; // neutral 60% of 0.5
  } else if (prefTimings.has('flexible') || eventTiming === 'flexible' || prefTimings.has(eventTiming)) {
    availRatio += 0.5;
    reasons.push(`Preferred timing aligns (${eventTiming})`);
  }
  if (prefDays.size === 0 && prefTimings.size === 0) {
    reasons.push('Availability not specified (neutral baseline applied)');
  }
  const availability = Math.round(20 * availRatio * 100) / 100;

  // 6. Verified participation and reliability (15%)
  const verifiedTotal = pastAttendances.filter(
    (a) => a.verificationStatus === 'verified' && (a.status === 'present' || a.status === 'absent')
  );
  let relRatio = 0.65; // Fair neutral baseline for newcomers
  if (verifiedTotal.length > 0) {
    const presentCount = verifiedTotal.filter((a) => a.status === 'present').length;
    relRatio = presentCount / verifiedTotal.length;
    reasons.push(`Verified attendance reliability: ${Math.round(relRatio * 100)}% (${presentCount}/${verifiedTotal.length})`);
  } else {
    reasons.push('No prior verified attendance history (neutral reliability baseline)');
  }
  const reliability = Math.round(15 * relRatio * 100) / 100;

  const totalScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        (skillsQualifications + volunteeringExperience + distance + availability + reliability) * 10
      ) / 10
    )
  );

  return {
    eligibilityPassed: true,
    ineligibilityReasons: [],
    totalScore,
    breakdown: {
      skillsQualifications,
      volunteeringExperience,
      distance,
      availability,
      reliability,
    },
    reasons,
    distanceEstimate,
  };
}

export async function scoreApplicantsForEvent(event: IEvent) {
  const regs = await Registration.find({
    eventId: event._id,
    status: {$in: ['pending', 'waitlisted'] as unknown as RegistrationStatus[]},
  });
  const now = new Date();
  let scoredCount = 0;

  for (const reg of regs) {
    const result = await computeApplicantSelectionScore({
      event,
      studentUserId: reg.studentUserId,
      now,
    });
    reg.selectionScore = result.totalScore;
    reg.selectionBreakdown = result.breakdown;
    reg.selectionReasons = result.reasons.slice(0, 10);
    reg.estimatedDistanceKm = result.distanceEstimate.distanceKm;
    const history = Array.isArray(reg.decisionHistory) ? reg.decisionHistory : [];
    history.push({
      decision: 'scored',
      reason: `Calculated explainable selection score (${result.totalScore}/100).`,
      actorUserId: null,
      actorRole: 'system',
      scoreAtDecision: result.totalScore,
      decidedAt: now,
    });
    reg.decisionHistory = history.slice(-25);
    await reg.save();
    scoredCount += 1;
  }

  return {scoredCount};
}

export async function evaluateAndRecordShortage(event: IEvent, now: Date = new Date()) {
  const [approvedCount, pendingCount, waitlistedCount] = await Promise.all([
    Registration.countDocuments({
      eventId: event._id,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
    }),
    Registration.countDocuments({eventId: event._id, status: 'pending'}),
    Registration.countDocuments({eventId: event._id, status: 'waitlisted'}),
  ]);

  const minReq = typeof event.minVolunteers === 'number' && event.minVolunteers > 0
    ? event.minVolunteers
    : null;
  const eligibleCount = approvedCount + pendingCount;
  const hasShortage = minReq !== null && eligibleCount < minReq;
  const shortageCount = minReq !== null ? Math.max(0, minReq - eligibleCount) : 0;

  if (hasShortage) {
    const firstDetection = !event.shortageReportedAt;
    event.isRecruitingShortage = true;
    event.shortageReportedAt = event.shortageReportedAt || now;
    if (now.getTime() > new Date(event.registrationDeadline).getTime()) {
      event.recruitmentStatus = 'underflow';
    }
    await event.save();

    if (firstDetection) {
      await notifyImportantVolunteeringUpdate({
        recipientUserId: event.ngoUserId,
        event,
        type: 'shortage',
        title: `Volunteer Shortage Alert: ${event.title}`,
        message: `Your event has ${eligibleCount} eligible applicant(s), which is ${shortageCount} below the minimum requirement of ${minReq}. Consider a 2-day deadline extension and targeted invitations.`,
        deepLink: `/ngo/events/${event._id}`,
        dedupeKey: `shortage-alert:${event._id}:${event.extensionCount || 0}`,
        now,
      }).catch(() => undefined);
    }
  } else {
    if (event.isRecruitingShortage) {
      event.isRecruitingShortage = false;
      event.shortageResolvedAt = now;
      await event.save();
    }
  }

  return {
    eventId: String(event._id),
    minVolunteers: minReq,
    maxVolunteers: event.maxVolunteers,
    approvedCount,
    pendingCount,
    waitlistedCount,
    eligibleCount,
    hasShortage,
    shortageCount,
    extensionCount: event.extensionCount || 0,
    adminApprovedExtensionAllowance: 0,
    canSelfExtendTwoDays: (event.extensionCount || 0) < 1,
    recruitmentStatus: deriveRecruitmentStatus({
      eventStatus: event.status,
      applicationScheduleMode: event.applicationScheduleMode,
      applicationOpenAt: event.applicationOpenAt,
      applicationCloseAt: event.applicationCloseAt,
      extendedApplicationCloseAt: event.extendedApplicationCloseAt,
      registrationDeadline: event.registrationDeadline,
      registeredCount: approvedCount,
      maxVolunteers: event.maxVolunteers,
      minVolunteers: minReq,
      extensionCount: event.extensionCount || 0,
      now,
    }),
  };
}

export async function applyTwoDayDeadlineExtension(params: {
  event: IEvent;
  actorUserId: mongoose.Types.ObjectId;
  actorRole: 'ngo' | 'admin';
  reason?: string;
  ipAddress?: string;
  now?: Date;
}) {
  const {event, actorUserId, actorRole, reason = '', ipAddress = '', now = new Date()} = params;

  if (event.status === 'completed' || event.status === 'cancelled') {
    return {
      ok: false as const,
      status: 400,
      error: `Cannot extend deadline for an event in '${event.status}' status.`,
    };
  }

  const used = event.extensionCount || 0;
  // Strict policy: exactly ONE 2-calendar-day extension is permitted.
  if (used >= 1) {
    return {
      ok: false as const,
      status: 403,
      code: 'EXTENSION_LIMIT_REACHED',
      error:
        'The application deadline can only be extended once by 2 calendar days. No further extensions are permitted.',
    };
  }

  const eventTimezone = normalizeEventTimezone(event.eventTimezone);
  const currentClose = new Date(
    event.extendedApplicationCloseAt ||
      event.applicationCloseAt ||
      event.registrationDeadline
  );
  const baseDate = new Date(Math.max(currentClose.getTime(), now.getTime()));
  const candidateDeadline = addCalendarDaysInTimezone(
    baseDate,
    OFFLINE_EXTENSION_DAYS,
    eventTimezone
  );
  const eventStartMs = new Date(event.startDate).getTime();

  if (candidateDeadline.getTime() > eventStartMs) {
    return {
      ok: false as const,
      status: 400,
      code: 'BEYOND_EVENT_DATE',
      error:
        'Cannot extend the application deadline beyond the scheduled event start date.',
    };
  }

  const previousDeadline = new Date(currentClose);
  if (!event.originalApplicationCloseAt) {
    event.originalApplicationCloseAt = new Date(
      event.applicationCloseAt || event.registrationDeadline
    );
  }
  event.extendedApplicationCloseAt = candidateDeadline;
  event.registrationDeadline = candidateDeadline;
  event.applicationCloseAt = candidateDeadline;
  event.extensionCount = used + 1;
  event.lastExtendedAt = now;
  event.recruitmentStatus = 'extended';
  await event.validate();
  await event.save();

  const inviteRes = await generateInvitationsForEvent({
    event,
    source: 'shortage_followup',
    limit: 25,
    now,
  }).catch(() => ({invitedCount: 0, skippedDuplicateCount: 0, round: 1, invitations: []}));

  const affectedCount = await Registration.countDocuments({
    eventId: event._id,
    status: {$in: [...ACTIVE_REGISTRATION_STATUSES] as unknown as string[]},
  } as Record<string, unknown>);

  await recordEventUpdate({
    eventId: event._id,
    ngoUserId: event.ngoUserId,
    changeType: 'deadline_extended',
    summary: `Application deadline extended by 2 days to ${candidateDeadline.toUTCString()}. ${reason ? `Reason: ${reason}` : ''}`.trim(),
    previousValues: {registrationDeadline: previousDeadline.toISOString()},
    newValues: {registrationDeadline: candidateDeadline.toISOString()},
    affectedCount,
  }).catch(() => undefined);

  await notifyEventUpdate({
    event,
    changeType: 'deadline_extended',
    summary: `Applications for '${event.title}' have been extended by 2 days until ${candidateDeadline.toUTCString()}.`,
    previousValues: {registrationDeadline: previousDeadline.toISOString()},
    newValues: {registrationDeadline: candidateDeadline.toISOString()},
    now,
  }).catch(() => undefined);

  await AuditLog.create({
    actorUserId,
    actorRole,
    action: 'EVENT_TWO_DAY_EXTENSION_APPLIED',
    targetUserId: event.ngoUserId,
    details: {
      eventId: String(event._id),
      extensionNumber: event.extensionCount,
      previousDeadline: previousDeadline.toISOString(),
      newDeadline: candidateDeadline.toISOString(),
      targetedInvitationsSent: inviteRes.invitedCount,
      reason,
    },
    ipAddress,
  }).catch(() => undefined);

  const shortage = await evaluateAndRecordShortage(event, now);

  return {
    ok: true as const,
    event,
    previousDeadline,
    newDeadline: candidateDeadline,
    targetedInvitationsSent: inviteRes.invitedCount,
    shortage,
  };
}

export async function isOutdoorSafetyReadyForPublish(event: IEvent): Promise<{
  ready: boolean;
  error?: string;
  declarationId?: string;
}> {
  if (!event.isOutdoor) return {ready: true};

  const decl = await OutdoorSafetyDeclaration.findOne({eventId: event._id}).lean();
  if (!decl) {
    return {
      ready: false,
      error:
        'Outdoor events require a completed and accepted NGO Outdoor-Event Responsibility Agreement before publishing.',
    };
  }
  const r = decl.declarationResponses;
  const requiredChecks =
    decl.disclaimerAcknowledged &&
    r.safeVenueAndPermissions &&
    r.riskAssessmentAndWeather &&
    r.volunteerSupervision &&
    r.firstAidAndEmergency &&
    Boolean(r.emergencyContactName?.trim()) &&
    Boolean(r.emergencyContactPhone?.trim()) &&
    r.attendanceAndSafeDeparture &&
    r.incidentReportingAndEscalation &&
    r.volunteerReleaseProcedures &&
    (!r.transportationProvided || r.transportationSafety);

  if (!requiredChecks) {
    return {
      ready: false,
      error:
        'All mandatory outdoor safety declaration checks and emergency contacts must be completed before publishing.',
    };
  }
  if (decl.adminReviewStatus === 'flagged') {
    return {
      ready: false,
      error:
        'This outdoor safety declaration was flagged by an administrator and must be updated before publishing.',
    };
  }
  return {ready: true, declarationId: String(decl._id)};
}

export function hashSafetyInstructions(text: string): string {
  return crypto.createHash('sha256').update(String(text || '').trim()).digest('hex');
}

export async function recordStudentSafetyAcknowledgement(params: {
  event: IEvent;
  studentUserId: mongoose.Types.ObjectId;
  ipAddress?: string;
}) {
  const decl = await OutdoorSafetyDeclaration.findOne({eventId: params.event._id}).lean();
  const instructions = (decl?.safetyInstructions || params.event.safetyInstructions || '').trim();
  const instructionsHash = hashSafetyInstructions(instructions || params.event.title);

  const ack = await StudentSafetyAcknowledgement.findOneAndUpdate(
    {eventId: params.event._id, studentUserId: params.studentUserId},
    {
      $setOnInsert: {
        eventId: params.event._id,
        studentUserId: params.studentUserId,
        declarationId: decl?._id || null,
        policyVersion: decl?.policyVersion || OUTDOOR_SAFETY_POLICY_VERSION,
        instructionsHash,
        acknowledgedAt: new Date(),
        ipAddress: params.ipAddress || '',
      },
    },
    {upsert: true, new: true}
  );

  await AuditLog.create({
    actorUserId: params.studentUserId,
    actorRole: 'student',
    action: 'STUDENT_SAFETY_ACKNOWLEDGED',
    targetUserId: params.event.ngoUserId,
    details: {
      eventId: String(params.event._id),
      policyVersion: ack.policyVersion,
      instructionsHash,
    },
    ipAddress: params.ipAddress || '',
  }).catch(() => undefined);

  return ack;
}

/**
 * Periodic automation sweep invoked by the background worker:
 * - transitions events between scheduled -> open -> closed/underflow/overflow
 * - notifies NGO of newly detected shortages after deadline
 * - sends deduplicated application-open / application-closed notifications
 */
export async function runRecruitmentAutomationSweep(now: Date = new Date()) {
  const publishedEvents = await Event.find({
    status: 'published',
    $or: [
      {recruitmentStatus: {$in: ['scheduled', 'open', 'extended', 'underflow']}},
      {recruitmentStatus: {$exists: false}},
    ],
  })
    .sort({applicationCloseAt: 1, registrationDeadline: 1})
    .limit(100);

  let opened = 0;
  let closed = 0;
  let shortagesFlagged = 0;

  for (const ev of publishedEvents) {
    const derived = deriveRecruitmentStatus({
      eventStatus: ev.status,
      applicationScheduleMode: ev.applicationScheduleMode,
      applicationOpenAt: ev.applicationOpenAt,
      applicationCloseAt: ev.applicationCloseAt,
      extendedApplicationCloseAt: ev.extendedApplicationCloseAt,
      registrationDeadline: ev.registrationDeadline,
      registeredCount: ev.registeredCount,
      maxVolunteers: ev.maxVolunteers,
      minVolunteers: ev.minVolunteers,
      extensionCount: ev.extensionCount || 0,
      now,
    });

    const prev = ev.recruitmentStatus;
    if (prev !== derived) {
      ev.recruitmentStatus = derived;
      await ev.save();

      if (derived === 'open' && prev === 'scheduled') {
        opened += 1;
        await notifyImportantVolunteeringUpdate({
          recipientUserId: ev.ngoUserId,
          event: ev,
          type: 'event_update',
          title: `Applications Opened: ${ev.title}`,
          message: ev.isRemote
            ? `Applications for your online event '${ev.title}' are now open.`
            : `The ${OFFLINE_APPLICATION_WINDOW_DAYS}-day application window for '${ev.title}' is now open.`,
          deepLink: `/ngo/events/${ev._id}`,
          dedupeKey: `app-open:${ev._id}`,
          now,
        }).catch(() => undefined);
      }

      if (derived === 'closed' || derived === 'underflow') {
        closed += 1;
        await AuditLog.create({
          actorUserId: null,
          actorRole: 'system',
          action: 'APPLICATIONS_CLOSED_AUTO',
          targetUserId: ev.ngoUserId,
          details: {
            eventId: String(ev._id),
            recruitmentStatus: derived,
            registeredCount: ev.registeredCount,
          },
          ipAddress: '',
        }).catch(() => undefined);

        await notifyImportantVolunteeringUpdate({
          recipientUserId: ev.ngoUserId,
          event: ev,
          type: 'event_update',
          title: `Applications Closed: ${ev.title}`,
          message: `Applications for '${ev.title}' closed automatically at the deadline.`,
          deepLink: `/ngo/events/${ev._id}`,
          dedupeKey: `app-close:${ev._id}:${ev.extensionCount || 0}`,
          now,
        }).catch(() => undefined);

        if (derived === 'underflow') {
          shortagesFlagged += 1;
          await evaluateAndRecordShortage(ev, now).catch(() => undefined);
        }
      }
    }
  }

  return {opened, closed, shortagesFlagged};
}
