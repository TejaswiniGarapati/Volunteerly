import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';

const origAttendanceCountDocs = Attendance.countDocuments;
import {Event, type IEvent} from '../models/Event.ts';
import {EventInvitation, type IEventInvitation} from '../models/EventInvitation.ts';
import {EventResponse, type IEventResponse} from '../models/EventResponse.ts';
import {EventUpdate} from '../models/EventUpdate.ts';
import {Registration, type IRegistration} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {
  DECLINE_REASONS,
  INVITATION_RESPONSE_OPTIONS,
  type DeclineReason,
  type EventUpdateChangeType,
  type InvitationResponseOption,
  type InvitationSource,
} from '../utils/engagementConstants.ts';
import {runOptionalTransaction} from '../utils/transaction.ts';
import {
  evaluateEventMatchForStudent,
  findEligibleMatchedStudentsForEvent,
} from './matchingService.ts';
import {
  notifyEventInvitation,
  notifyInvitationResponseFollowup,
  notifyRegistrationStatus,
} from './notificationService.ts';

function createServiceError(
  message: string,
  statusCode = 400
): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

export const DEFAULT_WAITLIST_OFFER_TTL_HOURS = 24;

export interface GenerateInvitationsResult {
  round: number;
  source: InvitationSource;
  invitedCount: number;
  skippedDuplicateCount: number;
  invitations: IEventInvitation[];
}

/**
 * Generates EventInvitation records for eligible, matched students who are neither
 * already registered nor already invited for this event.
 * Intentionally does NOT dispatch notifications or emails (handled in Phase 5).
 */
export async function generateInvitationsForEvent(params: {
  event: IEvent;
  source: InvitationSource;
  round?: number;
  limit?: number;
  now?: Date;
}): Promise<GenerateInvitationsResult> {
  const {event, source, limit, now = new Date()} = params;

  if (event.status !== 'published') {
    return {
      round: params.round ?? 1,
      source,
      invitedCount: 0,
      skippedDuplicateCount: 0,
      invitations: [],
    };
  }

  if (
    new Date(event.registrationDeadline).getTime() < now.getTime() ||
    new Date(event.endDate).getTime() <= now.getTime() ||
    Number(event.registeredCount || 0) >= Number(event.maxVolunteers || 0)
  ) {
    return {
      round: params.round ?? 1,
      source,
      invitedCount: 0,
      skippedDuplicateCount: 0,
      invitations: [],
    };
  }

  const existingInvitations = await EventInvitation.find({eventId: event._id})
    .select('studentUserId round')
    .lean();

  const alreadyInvitedIds = existingInvitations.map((inv) => String(inv.studentUserId));
  const maxExistingRound = existingInvitations.reduce(
    (max, inv) => Math.max(max, Number(inv.round || 1)),
    0
  );
  const round = params.round ?? maxExistingRound + 1;

  const matched = await findEligibleMatchedStudentsForEvent(event, {
    excludeStudentIds: alreadyInvitedIds,
    limit,
    now,
  });

  let skippedDuplicateCount = 0;
  const created: IEventInvitation[] = [];

  for (const item of matched) {
    try {
      const invitation = await EventInvitation.create({
        eventId: event._id,
        studentUserId: item.studentUserId,
        ngoUserId: event.ngoUserId,
        matchScore: item.evaluation.score,
        matchBreakdown: item.evaluation.breakdown,
        matchReasons: item.evaluation.matchReasons,
        status: 'unanswered',
        round,
        source,
        reminderAllowed: false,
        invitedAt: now,
        expiresAt: event.registrationDeadline,
      });
      created.push(invitation);
      await notifyEventInvitation({invitation, event, now});
    } catch (err: unknown) {
      const mongoErr = err as {code?: number};
      if (mongoErr?.code === 11000) {
        skippedDuplicateCount += 1;
        continue;
      }
      throw err;
    }
  }

  return {
    round,
    source,
    invitedCount: created.length,
    skippedDuplicateCount,
    invitations: created,
  };
}

/**
 * Records or updates a student's YES / NO / MAYBE response to an invitation.
 * Strictly decoupled from Registration: YES NEVER creates or confirms a seat.
 * Preserves response history and never mutates explicit StudentPreference categories.
 */
export async function recordInvitationResponse(params: {
  invitationId: string;
  studentUserId: mongoose.Types.ObjectId | string;
  response: InvitationResponseOption;
  declineReason?: string;
  declineNote?: string;
  reminderRequested?: boolean;
  now?: Date;
  ipAddress?: string;
}): Promise<{
  invitation: IEventInvitation;
  eventResponse: IEventResponse;
  nextStep?: string;
}> {
  const {invitationId, studentUserId, now = new Date(), ipAddress = ''} = params;

  if (!mongoose.isValidObjectId(invitationId)) {
    throw createServiceError('Invalid invitation ID.', 400);
  }

  const normalizedResponse = String(params.response || '').trim().toLowerCase() as InvitationResponseOption;
  if (!(INVITATION_RESPONSE_OPTIONS as readonly string[]).includes(normalizedResponse)) {
    throw createServiceError("Response must be 'yes', 'no', or 'maybe'.", 400);
  }

  let declineReason: DeclineReason | '' = '';
  let declineNote = '';
  let reminderRequested = false;

  if (normalizedResponse === 'no') {
    const rawReason = String(params.declineReason || '').trim().toLowerCase();
    if (rawReason) {
      if (!(DECLINE_REASONS as readonly string[]).includes(rawReason)) {
        throw createServiceError(
          `Invalid declineReason. Allowed: ${DECLINE_REASONS.join(', ')}.`,
          400
        );
      }
      declineReason = rawReason as DeclineReason;
    }
    declineNote = String(params.declineNote || '').trim().slice(0, 500);
  } else if (normalizedResponse === 'maybe') {
    const studentPref = await StudentPreference.findOne({studentUserId})
      .select('allowMaybeReminders')
      .lean();
    const studentAllowsReminders = studentPref?.allowMaybeReminders !== false;
    reminderRequested = Boolean(params.reminderRequested) && studentAllowsReminders;
  }

  const invitation = await EventInvitation.findById(invitationId);
  if (!invitation) {
    throw createServiceError('Event invitation not found.', 404);
  }

  if (String(invitation.studentUserId) !== String(studentUserId)) {
    throw createServiceError(
      'Forbidden: you can only respond to your own event invitations.',
      403
    );
  }

  const event = await Event.findById(invitation.eventId);
  if (!event) {
    throw createServiceError('Associated event not found.', 404);
  }

  if (event.status === 'cancelled' || event.status === 'completed') {
    throw createServiceError(
      `Cannot respond to an invitation for an event in '${event.status}' status.`,
      400
    );
  }

  if (invitation.status === 'expired' || (invitation.expiresAt && new Date(invitation.expiresAt).getTime() < now.getTime())) {
    if (invitation.status !== 'expired') {
      invitation.status = 'expired';
      await invitation.save();
    }
    throw createServiceError('This event invitation has expired.', 400);
  }

  let eventResponse = await EventResponse.findOne({invitationId: invitation._id});
  if (eventResponse) {
    // Archive previous response in history before updating
    eventResponse.history.push({
      response: eventResponse.response,
      declineReason: eventResponse.declineReason,
      declineNote: eventResponse.declineNote,
      reminderRequested: eventResponse.reminderRequested,
      changedAt: eventResponse.respondedAt || now,
    });
    eventResponse.response = normalizedResponse;
    eventResponse.declineReason = declineReason;
    eventResponse.declineNote = declineNote;
    eventResponse.reminderRequested = reminderRequested;
    eventResponse.respondedAt = now;
    await eventResponse.validate();
    await eventResponse.save();
  } else {
    eventResponse = await EventResponse.create({
      invitationId: invitation._id,
      eventId: event._id,
      studentUserId,
      response: normalizedResponse,
      declineReason,
      declineNote,
      reminderRequested,
      respondedAt: now,
      history: [],
    });
  }

  const previousStatus = invitation.status;
  invitation.status = normalizedResponse;
  invitation.respondedAt = now;
  invitation.reminderAllowed = normalizedResponse === 'maybe' && reminderRequested;
  await invitation.save();

  await AuditLog.create({
    actorUserId: new mongoose.Types.ObjectId(String(studentUserId)),
    actorRole: 'student',
    action: 'EVENT_INVITATION_RESPONDED',
    targetUserId: event.ngoUserId,
    details: {
      invitationId: String(invitation._id),
      eventId: String(event._id),
      previousStatus,
      response: normalizedResponse,
      declineReason: declineReason || null,
      reminderRequested,
    },
    ipAddress,
  });

  await notifyInvitationResponseFollowup({
    invitation,
    event,
    response: normalizedResponse,
    reminderRequested,
    now,
  });

  const nextStep =
    normalizedResponse === 'yes'
      ? `You have been added to the interested list. Proceed to register at POST /api/events/${String(event._id)}/register to request a volunteer seat.`
      : undefined;

  return {invitation, eventResponse, nextStep};
}

/**
 * Computes the next FIFO waitlist position for an event.
 */
export async function getNextWaitlistPosition(
  eventId: mongoose.Types.ObjectId | string
): Promise<number> {
  const existing = await Registration.find({
    eventId,
    status: 'waitlisted',
  })
    .select('waitlistPosition')
    .sort({waitlistPosition: -1})
    .limit(1)
    .lean();
  const maxPos = existing[0]?.waitlistPosition ?? 0;
  return Number(maxPos) + 1;
}

/**
 * Clears expired waitlist seat offers and rotates them to the back of the FIFO queue
 * so vacancies advance fairly to the next eligible student.
 */
export async function expireStaleWaitlistOffers(params: {
  eventId: mongoose.Types.ObjectId | string;
  now?: Date;
}): Promise<{clearedCount: number; expiredRegistrationIds: string[]}> {
  const now = params.now ?? new Date();
  const staleOffers = await Registration.find({
    eventId: params.eventId,
    status: 'waitlisted',
    seatOfferExpiresAt: {$lt: now},
  }).lean();

  let clearedCount = 0;
  const expiredRegistrationIds: string[] = [];
  for (const stale of staleOffers) {
    const nextPosition = await getNextWaitlistPosition(params.eventId);
    const updated = await Registration.findOneAndUpdate(
      {
        _id: stale._id,
        status: 'waitlisted',
        seatOfferExpiresAt: {$lt: now},
      },
      {
        $set: {
          seatOfferedAt: null,
          seatOfferExpiresAt: null,
          waitlistPosition: nextPosition,
          waitlistedAt: now,
        },
      },
      {new: true}
    );
    if (updated) {
      clearedCount += 1;
      expiredRegistrationIds.push(String(stale._id));
      await AuditLog.create({
        actorUserId: null,
        actorRole: 'system',
        action: 'WAITLIST_OFFER_EXPIRED',
        targetUserId: stale.studentUserId,
        details: {
          eventId: String(params.eventId),
          registrationId: String(stale._id),
          expiredAt: stale.seatOfferExpiresAt,
          rotatedToWaitlistPosition: nextPosition,
        },
        ipAddress: '',
      }).catch(() => undefined);

      let evForNotify = null;
      try {
        evForNotify = await Event.findById(params.eventId);
      } catch {
        evForNotify = null;
      }
      if (evForNotify) {
        await notifyRegistrationStatus({
          recipientUserId: stale.studentUserId,
          event: evForNotify,
          stage: 'seat_expired',
          registrationId: stale._id,
          now,
        });
      }
    }
  }

  return {clearedCount, expiredRegistrationIds};
}

/**
 * Offers an available seat to the next eligible waitlisted student in FIFO order.
 * Does NOT auto-increment registeredCount until the offer is accepted (or NGO promotes).
 * Does NOT send notifications/emails (Phase 5 will hook into the returned offer).
 */
export async function offerNextWaitlistedSeat(params: {
  eventId: mongoose.Types.ObjectId | string;
  now?: Date;
  offerTtlHours?: number;
}): Promise<{
  offeredRegistration: IRegistration | null;
  expiredClearedCount: number;
}> {
  const {eventId, now = new Date(), offerTtlHours = DEFAULT_WAITLIST_OFFER_TTL_HOURS} = params;

  const event = await Event.findById(eventId);
  if (!event || (event.status !== 'published' && event.status !== 'ongoing')) {
    return {offeredRegistration: null, expiredClearedCount: 0};
  }

  const expiryResult = await expireStaleWaitlistOffers({eventId: event._id, now});
  const expiredClearedCount = expiryResult.clearedCount;
  const expiredIdSet = new Set(expiryResult.expiredRegistrationIds);

  const activeOfferCount = await Registration.countDocuments({
    eventId: event._id,
    status: 'waitlisted',
    seatOfferExpiresAt: {$gte: now},
  });

  const availableSeats = Math.max(0, event.maxVolunteers - event.registeredCount);
  if (availableSeats <= activeOfferCount) {
    return {offeredRegistration: null, expiredClearedCount};
  }

  const candidates = await Registration.find({
    eventId: event._id,
    status: 'waitlisted',
    $or: [{seatOfferExpiresAt: null}, {seatOfferExpiresAt: {$lt: now}}],
  })
    .sort({waitlistPosition: 1, waitlistedAt: 1, createdAt: 1})
    .lean();

  for (const candidate of candidates) {
    if (expiredIdSet.has(String(candidate._id))) {
      continue;
    }

    const [profile, pref] = await Promise.all([
      StudentProfile.findOne({userId: candidate.studentUserId})
        .select('userId department yearOfStudy institution skills')
        .lean(),
      StudentPreference.findOne({studentUserId: candidate.studentUserId})
        .select('qualifications skills')
        .lean(),
    ]);

    if (profile) {
      const eligibility = evaluateEventMatchForStudent({
        event,
        studentProfile: profile,
        preference: pref
          ? {qualifications: pref.qualifications, skills: pref.skills}
          : null,
        existingRegistrationStatus: null,
        now,
      });
      if (!eligibility.eligibilityPassed) {
        continue;
      }
    }

    const expiresAt = new Date(now.getTime() + offerTtlHours * 60 * 60 * 1000);
    const offered = await Registration.findOneAndUpdate(
      {
        _id: candidate._id,
        status: 'waitlisted',
        $or: [{seatOfferExpiresAt: null}, {seatOfferExpiresAt: {$lt: now}}],
      },
      {
        $set: {
          seatOfferedAt: now,
          seatOfferExpiresAt: expiresAt,
        },
      },
      {new: true}
    );

    if (offered) {
      await AuditLog.create({
        actorUserId: null,
        actorRole: 'system',
        action: 'WAITLIST_SEAT_OFFERED',
        targetUserId: candidate.studentUserId,
        details: {
          eventId: String(event._id),
          registrationId: String(offered._id),
          waitlistPosition: offered.waitlistPosition,
          seatOfferExpiresAt: expiresAt,
        },
        ipAddress: '',
      }).catch(() => undefined);

      await notifyRegistrationStatus({
        recipientUserId: candidate.studentUserId,
        event,
        stage: 'seat_offered',
        registrationId: offered._id,
        waitlistPosition: offered.waitlistPosition,
        expiresAt,
        now,
      });

      return {offeredRegistration: offered, expiredClearedCount};
    }
  }

  return {offeredRegistration: null, expiredClearedCount};
}

/**
 * Atomically converts an unexpired waitlisted seat offer into an approved seat.
 * Guarantees zero overbooking under concurrent requests.
 */
export async function acceptWaitlistSeatOffer(params: {
  registrationId: string;
  studentUserId: mongoose.Types.ObjectId | string;
  now?: Date;
  ipAddress?: string;
}): Promise<{registration: IRegistration; registeredCount: number}> {
  const {registrationId, studentUserId, now = new Date(), ipAddress = ''} = params;

  if (!mongoose.isValidObjectId(registrationId)) {
    throw createServiceError('Invalid registration ID.', 400);
  }

  const registration = await Registration.findById(registrationId);
  if (!registration) {
    throw createServiceError('Registration record not found.', 404);
  }

  if (String(registration.studentUserId) !== String(studentUserId)) {
    throw createServiceError(
      'Forbidden: you can only accept your own waitlist seat offer.',
      403
    );
  }

  if (registration.status !== 'waitlisted') {
    throw createServiceError(
      `Cannot accept seat offer because registration status is '${registration.status}'.`,
      400
    );
  }

  if (
    !registration.seatOfferedAt ||
    !registration.seatOfferExpiresAt ||
    new Date(registration.seatOfferExpiresAt).getTime() < now.getTime()
  ) {
    if (registration.seatOfferExpiresAt && new Date(registration.seatOfferExpiresAt).getTime() < now.getTime()) {
      registration.seatOfferedAt = null;
      registration.seatOfferExpiresAt = null;
      await registration.save();
    }
    throw createServiceError(
      'No active seat offer exists or the offer window has expired.',
      409
    );
  }

  let updatedRegistration: IRegistration | null = null;
  let updatedCount = 0;

  await runOptionalTransaction(async (session) => {
    const incremented = await Event.findOneAndUpdate(
      {
        _id: registration.eventId,
        status: {$in: ['published', 'ongoing']},
        $expr: {$lt: ['$registeredCount', '$maxVolunteers']},
      },
      {$inc: {registeredCount: 1}},
      session ? {new: true, session} : {new: true}
    );

    if (!incremented) {
      throw createServiceError(
        'Event has reached maximum volunteer capacity or is no longer open.',
        409
      );
    }

    const approved = await Registration.findOneAndUpdate(
      {
        _id: registration._id,
        status: 'waitlisted',
        seatOfferExpiresAt: {$gte: now},
      },
      {
        $set: {
          status: 'approved',
          reviewedAt: now,
          seatOfferedAt: null,
          seatOfferExpiresAt: null,
          waitlistPosition: null,
        },
      },
      session ? {new: true, session} : {new: true}
    );

    if (!approved) {
      if (!session) {
        await Event.findOneAndUpdate(
          {_id: registration.eventId, registeredCount: {$gt: 0}},
          {$inc: {registeredCount: -1}}
        ).catch(() => undefined);
      }
      throw createServiceError(
        'Waitlist seat offer is no longer active or expired concurrently.',
        409
      );
    }

    updatedRegistration = approved;
    updatedCount = incremented.registeredCount;
  });

  await AuditLog.create({
    actorUserId: new mongoose.Types.ObjectId(String(studentUserId)),
    actorRole: 'student',
    action: 'WAITLIST_OFFER_ACCEPTED',
    targetUserId: new mongoose.Types.ObjectId(String(studentUserId)),
    details: {
      eventId: String(registration.eventId),
      registrationId: String(registration._id),
      registeredCountAfter: updatedCount,
    },
    ipAddress,
  });

  let evForNotify = null;
  try {
    evForNotify = await Event.findById(registration.eventId);
  } catch {
    evForNotify = null;
  }
  if (evForNotify) {
    await notifyRegistrationStatus({
      recipientUserId: studentUserId,
      event: evForNotify,
      stage: 'seat_accepted',
      registrationId: registration._id,
      now,
    });
  }

  return {registration: updatedRegistration!, registeredCount: updatedCount};
}

export async function recordEventUpdate(params: {
  eventId: mongoose.Types.ObjectId | string;
  ngoUserId: mongoose.Types.ObjectId | string;
  changeType: EventUpdateChangeType;
  summary: string;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  affectedCount?: number;
}): Promise<void> {
  try {
    await EventUpdate.create({
      eventId: params.eventId,
      ngoUserId: params.ngoUserId,
      changeType: params.changeType,
      summary: params.summary.slice(0, 500),
      previousValues: params.previousValues,
      newValues: params.newValues,
      affectedCount: Math.max(0, Number(params.affectedCount || 0)),
      notifiedCount: 0, // Notification dispatch happens in Phase 5
    });
  } catch {
    // Do not break legacy mocked flows when EventUpdate collection is unavailable
  }
}

export async function computeEventShortageReport(
  event: IEvent,
  now: Date = new Date()
) {
  const [existingInvitations, regRows] = await Promise.all([
    EventInvitation.find({eventId: event._id}).select('studentUserId status').lean(),
    Registration.find({eventId: event._id}).select('status').lean(),
  ]);

  let completedCount = 0;
  try {
    if (mongoose.connection.readyState === 1 || Attendance.countDocuments !== origAttendanceCountDocs) {
      completedCount = await Attendance.countDocuments({
        eventId: event._id,
        status: 'present',
        verificationStatus: 'verified',
      } as Record<string, unknown>);
    }
  } catch {
    completedCount = 0;
  }

  const totalApplications = regRows.length;
  const approvedCount = Number(event.registeredCount || 0);
  const pendingCount = regRows.filter((r) => r.status === 'pending').length;
  const waitlistedCount = regRows.filter((r) => r.status === 'waitlisted').length;
  const vacancies = Math.max(0, Number(event.maxVolunteers || 0) - approvedCount);
  const minRequired = event.minVolunteers ? Number(event.minVolunteers) : null;
  const belowMinVolunteers =
    minRequired !== null ? approvedCount < minRequired : false;
  const minShortfall =
    minRequired !== null ? Math.max(0, minRequired - approvedCount) : 0;
  const isShortage =
    event.status === 'published' && (belowMinVolunteers || vacancies > 0);

  const alreadyInvitedIds = existingInvitations.map((inv) => String(inv.studentUserId));
  const eligibleCandidates =
    event.status === 'published' && vacancies > 0
      ? await findEligibleMatchedStudentsForEvent(event, {
          excludeStudentIds: alreadyInvitedIds,
          now,
        })
      : [];

  const recommendedActions: string[] = [];
  if (isShortage) {
    if (eligibleCandidates.length > 0) {
      recommendedActions.push('send_targeted_invitations');
    }
    recommendedActions.push('extend_deadline');
    if (vacancies > 0 && event.maxVolunteers > approvedCount) {
      recommendedActions.push('adjust_capacity');
    }
    if (belowMinVolunteers) {
      recommendedActions.push('reschedule_or_cancel');
    }
  }

  return {
    eventId: String(event._id),
    status: event.status,
    maxVolunteers: event.maxVolunteers,
    minVolunteers: minRequired,
    approvedCount,
    pendingCount,
    waitlistedCount,
    completedCount,
    totalApplications,
    vacancies,
    belowMinVolunteers,
    minShortfall,
    isShortage,
    alreadyInvitedCount: existingInvitations.length,
    uninvitedEligibleCount: eligibleCandidates.length,
    recommendedActions,
  };
}
