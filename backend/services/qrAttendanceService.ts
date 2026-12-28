import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {env} from '../config/env.ts';
import {Attendance, type IAttendanceDailyRecord} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event, type IEvent} from '../models/Event.ts';
import {EventQrSession, type QrSessionPurpose} from '../models/EventQrSession.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {QrCheckIn} from '../models/QrCheckIn.ts';
import {Registration, type RegistrationStatus} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {StudentSafetyAcknowledgement} from '../models/StudentSafetyAcknowledgement.ts';
import {User} from '../models/User.ts';
import {
  clampSessionExpiryToEventDay,
  formatLocalDateKey,
  isValidDateKey,
  resolveCurrentEventDay,
} from '../utils/eventDays.ts';
import {APPROVED_REGISTRATION_STATUSES} from '../utils/eventLifecycle.ts';
import {DEFAULT_EVENT_TIMEZONE, normalizeEventTimezone} from '../utils/recruitmentTimeline.ts';
import {isOutdoorSafetyReadyForPublish} from './recruitmentService.ts';

const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

const QR_AUDIT_ACTIONS = [
  'NGO_QR_SESSION_ISSUED',
  'NGO_QR_SESSION_REVOKED',
  'STUDENT_QR_CHECK_IN',
  'STUDENT_QR_CHECK_OUT',
  'NGO_QR_ATTENDANCE_CONFIRMED',
] as const;

export type QrSessionVisualStatus = 'active' | 'expired' | 'revoked';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function signQrPayload(payload: string): string {
  const secret = env.jwtSecret || EPHEMERAL_DEV_SECRET;
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function computeSessionStatus(
  session: {revokedAt?: Date | string | null; expiresAt: Date | string},
  nowMs: number
): QrSessionVisualStatus {
  if (session.revokedAt) return 'revoked';
  if (new Date(session.expiresAt).getTime() < nowMs) return 'expired';
  return 'active';
}

function normalizeRevocationReason(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {code?: number; cause?: {code?: number}};
  return e.code === 11000 || e.cause?.code === 11000;
}

interface ParsedQrToken {
  version: 'VQ2' | 'VQ1';
  eventId: string;
  eventDayKey: string | null;
  eventDayNumber: number | null;
  purpose: QrSessionPurpose;
  nonce: string;
  expiresMs: number;
  payload: string;
  sig: string;
}

function parseQrToken(rawToken: string): {ok: true; parsed: ParsedQrToken} | {ok: false; error: string} {
  const trimmed = rawToken.trim();
  const parts = trimmed.split('.');

  if (parts[0] === 'VQ2') {
    if (parts.length !== 8) {
      return {ok: false, error: 'Invalid QR attendance code format.'};
    }
    const [, eventId, dayKey, dayNumStr, purpose, nonce, expiresMsStr, sig] = parts;
    const dayNumber = Number(dayNumStr);
    const expiresMs = Number(expiresMsStr);
    if (
      !mongoose.isValidObjectId(eventId) ||
      !isValidDateKey(dayKey) ||
      !Number.isInteger(dayNumber) ||
      dayNumber < 1 ||
      (purpose !== 'check_in' && purpose !== 'check_out') ||
      !nonce ||
      !sig ||
      !Number.isFinite(expiresMs)
    ) {
      return {ok: false, error: 'Malformed QR attendance code.'};
    }
    return {
      ok: true,
      parsed: {
        version: 'VQ2',
        eventId,
        eventDayKey: dayKey,
        eventDayNumber: dayNumber,
        purpose,
        nonce,
        expiresMs,
        payload: `VQ2.${eventId}.${dayKey}.${dayNumber}.${purpose}.${nonce}.${expiresMsStr}`,
        sig,
      },
    };
  }

  if (parts[0] === 'VQ1') {
    if (parts.length !== 6) {
      return {ok: false, error: 'Invalid QR attendance code format.'};
    }
    const [, eventId, purpose, nonce, expiresMsStr, sig] = parts;
    const expiresMs = Number(expiresMsStr);
    if (
      !mongoose.isValidObjectId(eventId) ||
      (purpose !== 'check_in' && purpose !== 'check_out') ||
      !nonce ||
      !sig ||
      !Number.isFinite(expiresMs)
    ) {
      return {ok: false, error: 'Malformed QR attendance code.'};
    }
    return {
      ok: true,
      parsed: {
        version: 'VQ1',
        eventId,
        eventDayKey: null,
        eventDayNumber: null,
        purpose,
        nonce,
        expiresMs,
        payload: `VQ1.${eventId}.${purpose}.${nonce}.${expiresMsStr}`,
        sig,
      },
    };
  }

  return {ok: false, error: 'Invalid QR attendance code format.'};
}

export async function generateEventQrSession(params: {
  eventId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  purpose: QrSessionPurpose;
  ttlMinutes?: number;
  reason?: string;
  now?: Date;
}) {
  const event = await Event.findById(params.eventId).lean();
  if (!event) {
    return {ok: false as const, status: 404, error: 'Event not found.'};
  }
  if (String(event.ngoUserId) !== String(params.ngoUserId)) {
    return {
      ok: false as const,
      status: 403,
      error: 'Access restricted to event owner.',
    };
  }
  if (event.status === 'cancelled') {
    return {
      ok: false as const,
      status: 400,
      error: 'Cannot generate QR codes for cancelled events.',
      errorCode: 'EVENT_CANCELLED',
    };
  }
  if (event.status === 'draft') {
    return {
      ok: false as const,
      status: 400,
      error: 'Publish this event before issuing attendance QR codes.',
      errorCode: 'EVENT_NOT_PUBLISHED',
    };
  }
  if (event.status === 'completed') {
    return {
      ok: false as const,
      status: 400,
      error: 'Cannot generate new QR codes for completed events.',
      errorCode: 'EVENT_COMPLETED',
    };
  }

  if (event.isOutdoor) {
    const safety = await isOutdoorSafetyReadyForPublish(event as unknown as IEvent);
    if (!safety.ready) {
      return {
        ok: false as const,
        status: 403,
        error:
          safety.error ||
          'Complete the mandatory NGO Outdoor-Event Responsibility Agreement before issuing attendance QR codes.',
        errorCode: 'OUTDOOR_SAFETY_INCOMPLETE',
      };
    }
  }

  const now = params.now ? new Date(params.now.getTime()) : new Date();
  const schedule = resolveCurrentEventDay(event, now);

  if (schedule.state === 'before_event') {
    return {
      ok: false as const,
      status: 400,
      error: `Attendance QR can only be generated on an event day. This event begins on ${schedule.days[0].dateKey} (${schedule.eventTimezone}). Today is ${schedule.todayKey}.`,
      errorCode: 'QR_BEFORE_EVENT_DAY',
    };
  }
  if (schedule.state === 'after_event' || !schedule.currentDay) {
    return {
      ok: false as const,
      status: 400,
      error: `This event ended on ${schedule.days[schedule.days.length - 1].dateKey} (${schedule.eventTimezone}). Attendance QR codes can no longer be generated.`,
      errorCode: 'QR_AFTER_EVENT_DAY',
    };
  }

  const currentDay = schedule.currentDay;
  const expiresAt = clampSessionExpiryToEventDay({
    now,
    requestedTtlMinutes: params.ttlMinutes,
    dayEnd: currentDay.dayEnd,
  });

  if (expiresAt.getTime() <= now.getTime()) {
    return {
      ok: false as const,
      status: 400,
      error: `Event day ${currentDay.dateKey} has already ended in ${schedule.eventTimezone}.`,
      errorCode: 'QR_AFTER_EVENT_DAY',
    };
  }

  const nonce = crypto.randomBytes(16).toString('base64url');
  const payload = `VQ2.${event._id}.${currentDay.dateKey}.${currentDay.dayNumber}.${params.purpose}.${nonce}.${expiresAt.getTime()}`;
  const sig = signQrPayload(payload);
  const token = `${payload}.${sig}`;
  const tokenHash = sha256Hex(token);

  const priorActiveFilter = {
    eventId: event._id,
    purpose: params.purpose,
    revokedAt: null,
    $or: [
      {eventDayKey: currentDay.dateKey},
      {eventDayKey: ''},
      {eventDayKey: {$exists: false}},
    ],
  };
  const priorActive = await EventQrSession.find(priorActiveFilter)
    .select('_id eventDayKey')
    .sort({createdAt: -1})
    .lean();

  const replacedSessionId = priorActive.length > 0 ? priorActive[0]._id : null;
  const revokeReason =
    normalizeRevocationReason(params.reason) || 'Replaced by newly issued QR code.';

  if (priorActive.length > 0) {
    await EventQrSession.updateMany(
      {_id: {$in: priorActive.map((s) => s._id)}, revokedAt: null},
      {
        $set: {
          revokedAt: now,
          revokedByUserId: params.ngoUserId,
          revocationReason: revokeReason,
        },
      }
    );
  }

  const session = await EventQrSession.create({
    eventId: event._id,
    ngoUserId: params.ngoUserId,
    issuedByUserId: params.ngoUserId,
    purpose: params.purpose,
    eventDayKey: currentDay.dateKey,
    eventDayNumber: currentDay.dayNumber,
    eventTimezone: schedule.eventTimezone,
    tokenHash,
    nonce,
    validFrom: now,
    expiresAt,
    replacedSessionId,
    usedCount: 0,
  });

  if (priorActive.length > 0) {
    await AuditLog.create({
      actorUserId: params.ngoUserId,
      actorRole: 'ngo',
      action: 'NGO_QR_SESSION_REVOKED',
      details: {
        eventId: String(event._id),
        eventDayKey: currentDay.dateKey,
        eventDayNumber: currentDay.dayNumber,
        purpose: params.purpose,
        revokedSessionIds: priorActive.map((s) => String(s._id)),
        replacedBySessionId: String(session._id),
        reason: revokeReason,
      },
    }).catch(() => undefined);
  }

  await AuditLog.create({
    actorUserId: params.ngoUserId,
    actorRole: 'ngo',
    action: 'NGO_QR_SESSION_ISSUED',
    details: {
      eventId: String(event._id),
      sessionId: String(session._id),
      eventDayKey: currentDay.dateKey,
      eventDayNumber: currentDay.dayNumber,
      totalDays: schedule.totalDays,
      eventTimezone: schedule.eventTimezone,
      purpose: params.purpose,
      validFrom: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      replacedSessionId: replacedSessionId ? String(replacedSessionId) : null,
    },
  }).catch(() => undefined);

  return {
    ok: true as const,
    session: {
      id: String(session._id),
      eventId: String(event._id),
      purpose: session.purpose,
      token,
      eventDayKey: currentDay.dateKey,
      eventDayNumber: currentDay.dayNumber,
      totalDays: schedule.totalDays,
      eventTimezone: schedule.eventTimezone,
      validFrom: session.validFrom,
      expiresAt: session.expiresAt,
      issuedByUserId: String(params.ngoUserId),
      replacedSessionId: replacedSessionId ? String(replacedSessionId) : null,
    },
  };
}

export async function revokeEventQrSession(params: {
  sessionId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  reason?: string;
  now?: Date;
}) {
  const session = await EventQrSession.findById(params.sessionId);
  if (!session) {
    return {ok: false as const, status: 404, error: 'QR session not found.'};
  }
  if (String(session.ngoUserId) !== String(params.ngoUserId)) {
    const event = await Event.findById(session.eventId).select('ngoUserId').lean();
    if (!event || String(event.ngoUserId) !== String(params.ngoUserId)) {
      return {
        ok: false as const,
        status: 403,
        error: 'Not authorized to revoke this QR session.',
      };
    }
  }
  if (session.revokedAt) {
    return {
      ok: false as const,
      status: 400,
      error: 'This QR session has already been revoked.',
    };
  }

  const now = params.now ? new Date(params.now.getTime()) : new Date();
  const revocationReason =
    normalizeRevocationReason(params.reason) || 'Manually revoked by organizer.';

  session.revokedAt = now;
  session.revokedByUserId = new mongoose.Types.ObjectId(String(params.ngoUserId));
  session.revocationReason = revocationReason;
  await session.save();

  await AuditLog.create({
    actorUserId: params.ngoUserId,
    actorRole: 'ngo',
    action: 'NGO_QR_SESSION_REVOKED',
    details: {
      eventId: String(session.eventId),
      sessionId: String(session._id),
      eventDayKey: session.eventDayKey || '',
      eventDayNumber: session.eventDayNumber || 1,
      purpose: session.purpose,
      reason: revocationReason,
      revokedAt: now.toISOString(),
    },
  }).catch(() => undefined);

  return {
    ok: true as const,
    session: {
      id: String(session._id),
      eventId: String(session.eventId),
      purpose: session.purpose,
      eventDayKey: session.eventDayKey || '',
      eventDayNumber: session.eventDayNumber || 1,
      revokedAt: session.revokedAt,
      revocationReason: session.revocationReason || '',
    },
  };
}

export async function processStudentQrScan(params: {
  studentUserId: mongoose.Types.ObjectId | string;
  token: string;
  now?: Date;
}) {
  const trimmedToken = params.token.trim();
  const parseRes = parseQrToken(trimmedToken);
  if (!parseRes.ok) {
    return {ok: false as const, status: 400, error: parseRes.error};
  }
  const {parsed} = parseRes;
  const expectedSig = signQrPayload(parsed.payload);
  if (!safeEqual(parsed.sig, expectedSig)) {
    return {ok: false as const, status: 401, error: 'QR signature verification failed.'};
  }

  const nowDate = params.now ? new Date(params.now.getTime()) : new Date();
  const nowMs = nowDate.getTime();
  if (parsed.expiresMs < nowMs) {
    return {
      ok: false as const,
      status: 400,
      error: 'This QR code has expired.',
      errorCode: 'QR_EXPIRED',
    };
  }

  const session = await EventQrSession.findOne({tokenHash: sha256Hex(trimmedToken)});
  if (!session) {
    return {ok: false as const, status: 404, error: 'QR attendance session not found.'};
  }
  if (
    String(session.eventId) !== String(parsed.eventId) ||
    session.purpose !== parsed.purpose
  ) {
    return {
      ok: false as const,
      status: 401,
      error: 'QR token does not match the recorded attendance session.',
    };
  }
  if (session.revokedAt) {
    return {
      ok: false as const,
      status: 400,
      error: 'This QR code has been revoked by the organizer.',
      errorCode: 'QR_REVOKED',
    };
  }
  const eventDoc = await Event.findById(parsed.eventId)
    .select('title status startDate endDate eventTimezone isOutdoor ngoUserId')
    .lean();
  if (!eventDoc) {
    return {ok: false as const, status: 404, error: 'Event not found.'};
  }
  if (eventDoc.status === 'cancelled') {
    return {
      ok: false as const,
      status: 400,
      error: 'This event has been cancelled. Attendance cannot be recorded.',
      errorCode: 'EVENT_CANCELLED',
    };
  }

  const schedule = resolveCurrentEventDay(eventDoc, nowDate);
  const eventTimezone = schedule.eventTimezone;

  // Determine the exact calendar day this session belongs to (including legacy VQ1 rows)
  const sessionDayKey =
    parsed.eventDayKey ||
    (session.eventDayKey && isValidDateKey(session.eventDayKey)
      ? session.eventDayKey
      : formatLocalDateKey(new Date(session.validFrom), eventTimezone));

  if (
    parsed.eventDayKey &&
    session.eventDayKey &&
    parsed.eventDayKey !== session.eventDayKey
  ) {
    return {
      ok: false as const,
      status: 401,
      error: 'QR event day does not match the recorded session.',
    };
  }

  if (schedule.todayKey < sessionDayKey) {
    return {
      ok: false as const,
      status: 400,
      error: `This QR code is for a future event day (${sessionDayKey}, ${eventTimezone}). Today is ${schedule.todayKey}.`,
      errorCode: 'QR_WRONG_DAY_FUTURE',
    };
  }
  if (schedule.todayKey > sessionDayKey) {
    return {
      ok: false as const,
      status: 400,
      error: `This QR code is from a previous event day (${sessionDayKey}, ${eventTimezone}) and cannot be used today (${schedule.todayKey}).`,
      errorCode: 'QR_WRONG_DAY_PAST',
    };
  }
  if (!schedule.currentDay || schedule.currentDay.dateKey !== sessionDayKey) {
    return {
      ok: false as const,
      status: 400,
      error: `This QR code is not valid for an active day of this event (${schedule.todayKey}, ${eventTimezone}).`,
      errorCode: 'QR_WRONG_DAY',
    };
  }

  if (
    new Date(session.expiresAt).getTime() < nowMs ||
    new Date(session.validFrom).getTime() > nowMs
  ) {
    return {
      ok: false as const,
      status: 400,
      error: 'QR code is outside its valid time window.',
      errorCode: 'QR_OUTSIDE_WINDOW',
    };
  }

  const dayNumber = schedule.currentDay.dayNumber;

  const reg = await Registration.findOne({
    eventId: parsed.eventId,
    studentUserId: params.studentUserId,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
  }).lean();
  if (!reg) {
    return {
      ok: false as const,
      status: 403,
      error: 'Only approved registered volunteers for this event can check in or out.',
      errorCode: 'NOT_APPROVED_VOLUNTEER',
    };
  }

  if (parsed.purpose === 'check_in') {
    if (eventDoc.isOutdoor) {
      const safety = await isOutdoorSafetyReadyForPublish(eventDoc as unknown as IEvent);
      if (!safety.ready) {
        return {
          ok: false as const,
          status: 403,
          error:
            safety.error ||
            'The organizer has not completed the mandatory outdoor safety declaration for this event.',
          errorCode: 'OUTDOOR_SAFETY_INCOMPLETE',
        };
      }
      const ack = await StudentSafetyAcknowledgement.findOne({
        eventId: parsed.eventId,
        studentUserId: params.studentUserId,
      }).lean();
      if (!ack) {
        return {
          ok: false as const,
          status: 403,
          error:
            'Please acknowledge the outdoor event safety instructions in your Student Portal before checking in.',
          errorCode: 'SAFETY_ACK_REQUIRED',
        };
      }
    }

    const existingSameDay = await QrCheckIn.findOne({
      eventId: parsed.eventId,
      studentUserId: params.studentUserId,
      eventDayKey: sessionDayKey,
    }).lean();
    if (existingSameDay) {
      return {
        ok: false as const,
        status: 409,
        error: `You have already checked in for Day ${dayNumber} (${sessionDayKey}).`,
        errorCode: 'DUPLICATE_CHECK_IN',
      };
    }

    // Legacy compatibility: prevent duplicate if a pre-update record without eventDayKey falls on the same local day
    const legacyRecord = await QrCheckIn.findOne({
      eventId: parsed.eventId,
      studentUserId: params.studentUserId,
      $or: [{eventDayKey: ''}, {eventDayKey: {$exists: false}}],
    }).lean();
    if (
      legacyRecord &&
      formatLocalDateKey(new Date(legacyRecord.checkInAt), eventTimezone) === sessionDayKey
    ) {
      return {
        ok: false as const,
        status: 409,
        error: `You have already checked in for Day ${dayNumber} (${sessionDayKey}).`,
        errorCode: 'DUPLICATE_CHECK_IN',
      };
    }

    let created;
    try {
      created = await QrCheckIn.create({
        eventId: parsed.eventId,
        studentUserId: params.studentUserId,
        eventDayKey: sessionDayKey,
        eventDayNumber: dayNumber,
        checkInSessionId: session._id,
        checkInAt: nowDate,
        status: 'checked_in',
        calculatedHours: 0,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return {
          ok: false as const,
          status: 409,
          error: `You have already checked in for Day ${dayNumber} (${sessionDayKey}).`,
          errorCode: 'DUPLICATE_CHECK_IN',
        };
      }
      throw err;
    }

    await EventQrSession.updateOne({_id: session._id}, {$inc: {usedCount: 1}});

    await AuditLog.create({
      actorUserId: params.studentUserId,
      actorRole: 'student',
      action: 'STUDENT_QR_CHECK_IN',
      targetUserId: params.studentUserId,
      details: {
        eventId: String(parsed.eventId),
        qrCheckInId: String(created._id),
        sessionId: String(session._id),
        eventDayKey: sessionDayKey,
        eventDayNumber: dayNumber,
        totalDays: schedule.totalDays,
        eventTimezone,
        tokenVersion: parsed.version,
        checkInAt: nowDate.toISOString(),
      },
    }).catch(() => undefined);

    return {
      ok: true as const,
      action: 'checked_in' as const,
      message: `Check-in recorded for Day ${dayNumber} of ${schedule.totalDays} (${sessionDayKey}). Please scan today's check-out QR when leaving.`,
      record: {
        id: String(created._id),
        eventId: String(created.eventId),
        eventTitle: eventDoc.title,
        eventDayKey: sessionDayKey,
        eventDayNumber: dayNumber,
        totalDays: schedule.totalDays,
        eventTimezone,
        checkInAt: created.checkInAt,
        status: created.status,
      },
    };
  }

  // Check-out path: match exact eventDayKey (or legacy row without eventDayKey from same local day)
  let record = await QrCheckIn.findOne({
    eventId: parsed.eventId,
    studentUserId: params.studentUserId,
    eventDayKey: sessionDayKey,
  }).lean();

  if (!record) {
    const legacyRecord = await QrCheckIn.findOne({
      eventId: parsed.eventId,
      studentUserId: params.studentUserId,
      $or: [{eventDayKey: ''}, {eventDayKey: {$exists: false}}],
    }).lean();
    if (
      legacyRecord &&
      formatLocalDateKey(new Date(legacyRecord.checkInAt), eventTimezone) === sessionDayKey
    ) {
      record = legacyRecord;
    }
  }

  if (!record) {
    return {
      ok: false as const,
      status: 400,
      error: `Please check in for Day ${dayNumber} (${sessionDayKey}) before scanning the check-out QR code.`,
    };
  }
  if (record.checkOutAt) {
    return {
      ok: false as const,
      status: 409,
      error: `You have already checked out for Day ${dayNumber} (${sessionDayKey}).`,
      errorCode: 'DUPLICATE_CHECK_OUT',
    };
  }

  const elapsedHours =
    (nowDate.getTime() - new Date(record.checkInAt).getTime()) / (1000 * 3600);
  const clampedHours = Math.round(Math.max(0.25, Math.min(24, elapsedHours)) * 100) / 100;

  const updated = await QrCheckIn.findOneAndUpdate(
    {_id: record._id, checkOutAt: null},
    {
      $set: {
        checkOutSessionId: session._id as mongoose.Types.ObjectId,
        checkOutAt: nowDate,
        calculatedHours: clampedHours,
        status: 'checked_out',
        eventDayKey: sessionDayKey,
        eventDayNumber: dayNumber,
      },
    },
    {new: true}
  );

  if (!updated) {
    return {
      ok: false as const,
      status: 409,
      error: `You have already checked out for Day ${dayNumber} (${sessionDayKey}).`,
      errorCode: 'DUPLICATE_CHECK_OUT',
    };
  }

  await EventQrSession.updateOne({_id: session._id}, {$inc: {usedCount: 1}});

  await AuditLog.create({
    actorUserId: params.studentUserId,
    actorRole: 'student',
    action: 'STUDENT_QR_CHECK_OUT',
    targetUserId: params.studentUserId,
    details: {
      eventId: String(parsed.eventId),
      qrCheckInId: String(updated._id),
      sessionId: String(session._id),
      eventDayKey: sessionDayKey,
      eventDayNumber: dayNumber,
      totalDays: schedule.totalDays,
      eventTimezone,
      calculatedHours: clampedHours,
      checkOutAt: nowDate.toISOString(),
    },
  }).catch(() => undefined);

  return {
    ok: true as const,
    action: 'checked_out' as const,
    message: `Check-out recorded for Day ${dayNumber} of ${schedule.totalDays} (${clampedHours} hrs calculated). Pending organizer confirmation.`,
    record: {
      id: String(updated._id),
      eventId: String(updated.eventId),
      eventTitle: eventDoc.title,
      eventDayKey: sessionDayKey,
      eventDayNumber: dayNumber,
      totalDays: schedule.totalDays,
      eventTimezone,
      checkInAt: updated.checkInAt,
      checkOutAt: updated.checkOutAt,
      calculatedHours: updated.calculatedHours,
      status: updated.status,
    },
  };
}

export async function confirmQrAttendanceRecord(params: {
  ngoUserId: mongoose.Types.ObjectId | string;
  qrCheckInId: string;
  overrideHours?: number;
  notes?: string;
  now?: Date;
}) {
  const record = await QrCheckIn.findById(params.qrCheckInId);
  if (!record) {
    return {ok: false as const, status: 404, error: 'QR check-in record not found.'};
  }
  const event = await Event.findById(record.eventId).lean();
  if (!event) {
    return {ok: false as const, status: 404, error: 'Event not found.'};
  }
  if (String(event.ngoUserId) !== String(params.ngoUserId)) {
    return {
      ok: false as const,
      status: 403,
      error: 'Access restricted to event owner.',
    };
  }

  const now = params.now ? new Date(params.now.getTime()) : new Date();
  let finalHours = record.calculatedHours > 0 ? record.calculatedHours : 0;
  if (typeof params.overrideHours === 'number' && Number.isFinite(params.overrideHours)) {
    if (params.overrideHours <= 0 || params.overrideHours > 24) {
      return {
        ok: false as const,
        status: 400,
        error: 'Hours must be between 0.25 and 24.',
      };
    }
    finalHours = Math.round(params.overrideHours * 100) / 100;
  }
  if (finalHours <= 0) {
    const endRef = record.checkOutAt ? new Date(record.checkOutAt).getTime() : now.getTime();
    const elapsed = (endRef - new Date(record.checkInAt).getTime()) / (1000 * 3600);
    finalHours = Math.round(Math.max(0.25, Math.min(24, elapsed)) * 100) / 100;
  }

  const eventTimezone = normalizeEventTimezone(event.eventTimezone || DEFAULT_EVENT_TIMEZONE);
  const dayKey =
    record.eventDayKey && isValidDateKey(record.eventDayKey)
      ? record.eventDayKey
      : formatLocalDateKey(new Date(record.checkInAt), eventTimezone);
  const dayNumber = record.eventDayNumber || 1;

  const newDailyEntry: IAttendanceDailyRecord = {
    eventDayKey: dayKey,
    eventDayNumber: dayNumber,
    hoursServed: finalHours,
    status: 'present',
    checkInAt: record.checkInAt,
    checkOutAt: record.checkOutAt || now,
    qrSessionId: record.checkInSessionId,
    verifiedAt: now,
  };

  const existingAttendance = await Attendance.findOne({
    eventId: record.eventId,
    studentUserId: record.studentUserId,
  }).lean();

  const mergedDailyRecords: IAttendanceDailyRecord[] = Array.isArray(
    existingAttendance?.dailyRecords
  )
    ? existingAttendance.dailyRecords
        .filter((d) => d.eventDayKey !== dayKey)
        .map((d) => ({
          eventDayKey: d.eventDayKey,
          eventDayNumber: d.eventDayNumber,
          hoursServed: d.hoursServed,
          status: d.status,
          checkInAt: d.checkInAt || null,
          checkOutAt: d.checkOutAt || null,
          qrSessionId: d.qrSessionId || null,
          verifiedAt: d.verifiedAt || null,
        }))
    : [];

  mergedDailyRecords.push(newDailyEntry);
  mergedDailyRecords.sort((a, b) => a.eventDayKey.localeCompare(b.eventDayKey));

  const totalHours = Math.min(
    200,
    Math.round(
      mergedDailyRecords.reduce(
        (sum, d) => sum + (d.status === 'present' ? Number(d.hoursServed || 0) : 0),
        0
      ) * 100
    ) / 100
  );

  const earliestCheckIn = mergedDailyRecords.reduce<Date>(
    (min, d) => {
      if (!d.checkInAt) return min;
      const dt = new Date(d.checkInAt);
      return dt.getTime() < min.getTime() ? dt : min;
    },
    new Date(record.checkInAt)
  );
  const latestCheckOut = mergedDailyRecords.reduce<Date>(
    (max, d) => {
      if (!d.checkOutAt) return max;
      const dt = new Date(d.checkOutAt);
      return dt.getTime() > max.getTime() ? dt : max;
    },
    new Date(record.checkOutAt || now)
  );

  const attendedDaysCount = mergedDailyRecords.filter((d) => d.status === 'present').length;
  const lastEventDayKey = mergedDailyRecords[mergedDailyRecords.length - 1].eventDayKey;

  const attendance = await Attendance.findOneAndUpdate(
    {eventId: record.eventId, studentUserId: record.studentUserId},
    {
      $set: {
        markedByNgoId: params.ngoUserId,
        status: 'present',
        hoursServed: totalHours,
        notes:
          params.notes ||
          `Confirmed via QR attendance (${attendedDaysCount} day${attendedDaysCount === 1 ? '' : 's'}).`,
        markedAt: earliestCheckIn,
        verificationStatus: 'verified',
        verifiedByNgoId: params.ngoUserId,
        verifiedAt: now,
        checkInMethod: 'qr',
        checkInAt: earliestCheckIn,
        checkOutAt: latestCheckOut,
        qrSessionId: record.checkInSessionId,
        dailyRecords: mergedDailyRecords,
        attendedDaysCount,
        lastEventDayKey,
      },
    },
    {upsert: true, new: true, runValidators: true}
  );

  record.eventDayKey = dayKey;
  record.eventDayNumber = dayNumber;
  record.calculatedHours = finalHours;
  record.status = 'confirmed';
  record.attendanceId = attendance._id as mongoose.Types.ObjectId;
  record.confirmedAt = now;
  record.confirmedByNgoId = new mongoose.Types.ObjectId(String(params.ngoUserId));
  await record.save();

  await AuditLog.create({
    actorUserId: params.ngoUserId,
    actorRole: 'ngo',
    action: 'NGO_QR_ATTENDANCE_CONFIRMED',
    targetUserId: record.studentUserId,
    details: {
      eventId: String(record.eventId),
      qrCheckInId: String(record._id),
      attendanceId: String(attendance._id),
      eventDayKey: dayKey,
      eventDayNumber: dayNumber,
      dayHoursServed: finalHours,
      totalEventHours: totalHours,
      attendedDaysCount,
    },
  }).catch(() => undefined);

  return {ok: true as const, record, attendance};
}

export async function getNgoEventQrOverview(params: {
  eventId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  dayKey?: string;
  now?: Date;
}) {
  const event = await Event.findById(params.eventId)
    .select('ngoUserId title status startDate endDate eventTimezone isOutdoor')
    .lean();
  if (!event) {
    return {ok: false as const, status: 404, error: 'Event not found.'};
  }
  if (String(event.ngoUserId) !== String(params.ngoUserId)) {
    return {
      ok: false as const,
      status: 403,
      error: 'Access restricted to event owner.',
    };
  }

  const now = params.now ? new Date(params.now.getTime()) : new Date();
  const nowMs = now.getTime();
  const schedule = resolveCurrentEventDay(event, now);
  const eventTimezone = schedule.eventTimezone;

  let canGenerateToday = true;
  let eligibilityReason = `Ready to issue attendance QR for Day ${schedule.currentDay?.dayNumber ?? 1} (${schedule.todayKey}).`;

  if (event.status === 'cancelled') {
    canGenerateToday = false;
    eligibilityReason = 'This event has been cancelled.';
  } else if (event.status === 'draft') {
    canGenerateToday = false;
    eligibilityReason = 'Publish this event before issuing attendance QR codes.';
  } else if (event.status === 'completed') {
    canGenerateToday = false;
    eligibilityReason = 'This event is already marked completed.';
  } else if (schedule.state === 'before_event') {
    canGenerateToday = false;
    eligibilityReason = `Available starting ${schedule.days[0].dateKey} (${eventTimezone}). Today is ${schedule.todayKey}.`;
  } else if (schedule.state === 'after_event' || !schedule.currentDay) {
    canGenerateToday = false;
    eligibilityReason = `Event ended on ${schedule.days[schedule.days.length - 1].dateKey} (${eventTimezone}).`;
  } else if (event.isOutdoor) {
    const safety = await isOutdoorSafetyReadyForPublish(event as unknown as IEvent);
    if (!safety.ready) {
      canGenerateToday = false;
      eligibilityReason =
        safety.error ||
        'Complete the mandatory NGO Outdoor-Event Responsibility Agreement first.';
    }
  }

  const [sessions, allCheckIns] = await Promise.all([
    EventQrSession.find({eventId: params.eventId})
      .select(
        'purpose eventDayKey eventDayNumber eventTimezone issuedByUserId ngoUserId validFrom expiresAt revokedAt revokedByUserId revocationReason replacedSessionId usedCount createdAt'
      )
      .sort({createdAt: -1})
      .limit(100)
      .lean(),
    QrCheckIn.find({eventId: params.eventId})
      .sort({checkInAt: -1})
      .limit(500)
      .lean(),
  ]);

  const userIds = Array.from(
    new Set(
      [
        ...sessions.map((s) => (s.issuedByUserId ? String(s.issuedByUserId) : String(s.ngoUserId))),
        ...sessions
          .filter((s) => Boolean(s.revokedByUserId))
          .map((s) => String(s.revokedByUserId)),
      ].filter(Boolean)
    )
  );
  const studentIds = Array.from(new Set(allCheckIns.map((c) => String(c.studentUserId))));

  const [users, profiles] = await Promise.all([
    userIds.length > 0
      ? User.find({_id: {$in: userIds}}).select('email').lean()
      : [],
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select('userId fullName institution')
          .lean()
      : [],
  ]);
  const userMap = new Map(users.map((u) => [String(u._id), u.email]));
  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));

  const normalizedSessions = sessions.map((s) => {
    const derivedDayKey =
      s.eventDayKey && isValidDateKey(s.eventDayKey)
        ? s.eventDayKey
        : formatLocalDateKey(new Date(s.validFrom), eventTimezone);
    const matchedDay = schedule.days.find((d) => d.dateKey === derivedDayKey);
    const status = computeSessionStatus(s, nowMs);
    const issuerId = s.issuedByUserId ? String(s.issuedByUserId) : String(s.ngoUserId);
    const revokerId = s.revokedByUserId ? String(s.revokedByUserId) : null;

    return {
      id: String(s._id),
      purpose: s.purpose,
      eventDayKey: derivedDayKey,
      eventDayNumber: s.eventDayNumber || matchedDay?.dayNumber || 1,
      eventTimezone: s.eventTimezone || eventTimezone,
      validFrom: s.validFrom,
      expiresAt: s.expiresAt,
      revokedAt: s.revokedAt || null,
      revocationReason: s.revocationReason || '',
      replacedSessionId: s.replacedSessionId ? String(s.replacedSessionId) : null,
      issuedByEmail: userMap.get(issuerId) || '',
      revokedByEmail: revokerId ? userMap.get(revokerId) || '' : '',
      usedCount: s.usedCount,
      status,
      isActive: status === 'active',
      createdAt: s.createdAt,
    };
  });

  const normalizedCheckIns = allCheckIns.map((c) => {
    const derivedDayKey =
      c.eventDayKey && isValidDateKey(c.eventDayKey)
        ? c.eventDayKey
        : formatLocalDateKey(new Date(c.checkInAt), eventTimezone);
    const matchedDay = schedule.days.find((d) => d.dateKey === derivedDayKey);
    const p = profileMap.get(String(c.studentUserId));
    return {
      id: String(c._id),
      studentName: p?.fullName || 'Volunteer',
      institution: p?.institution || '',
      eventDayKey: derivedDayKey,
      eventDayNumber: c.eventDayNumber || matchedDay?.dayNumber || 1,
      checkInAt: c.checkInAt,
      checkOutAt: c.checkOutAt || null,
      calculatedHours: c.calculatedHours,
      status: c.status,
    };
  });

  const summarizeDaySessionStatus = (
    dayKey: string,
    purpose: QrSessionPurpose
  ): {status: QrSessionVisualStatus | 'not_issued'; activeId: string | null} => {
    const daySessions = normalizedSessions.filter(
      (s) => s.eventDayKey === dayKey && s.purpose === purpose
    );
    if (daySessions.length === 0) return {status: 'not_issued', activeId: null};
    const active = daySessions.find((s) => s.status === 'active');
    if (active) return {status: 'active', activeId: active.id};
    return {status: daySessions[0].status, activeId: null};
  };

  const days = schedule.days.map((d) => {
    const inSummary = summarizeDaySessionStatus(d.dateKey, 'check_in');
    const outSummary = summarizeDaySessionStatus(d.dateKey, 'check_out');
    const dayRecords = normalizedCheckIns.filter((c) => c.eventDayKey === d.dateKey);
    const isToday = d.dateKey === schedule.todayKey;
    const isPast = d.dateKey < schedule.todayKey;
    const isFuture = d.dateKey > schedule.todayKey;
    const totalHours =
      Math.round(dayRecords.reduce((sum, r) => sum + Number(r.calculatedHours || 0), 0) * 100) /
      100;

    let dayReason = 'Issued only on this event day.';
    if (isToday) {
      dayReason = eligibilityReason;
    } else if (isPast) {
      dayReason = `This event day (${d.dateKey}) has passed.`;
    } else if (isFuture) {
      dayReason = `Available on ${d.dateKey} (${eventTimezone}).`;
    }

    return {
      dayNumber: d.dayNumber,
      dateKey: d.dateKey,
      label: d.label,
      isToday,
      isPast,
      isFuture,
      checkInStatus: inSummary.status,
      checkOutStatus: outSummary.status,
      activeCheckInSessionId: inSummary.activeId,
      activeCheckOutSessionId: outSummary.activeId,
      checkInCount: dayRecords.length,
      checkedOutCount: dayRecords.filter(
        (r) => r.status === 'checked_out' || r.status === 'confirmed'
      ).length,
      confirmedCount: dayRecords.filter((r) => r.status === 'confirmed').length,
      totalHours,
      canGenerateNow: isToday && canGenerateToday,
      eligibilityReason: dayReason,
    };
  });

  const filteredCheckIns =
    params.dayKey && isValidDateKey(params.dayKey)
      ? normalizedCheckIns.filter((c) => c.eventDayKey === params.dayKey)
      : normalizedCheckIns;

  return {
    ok: true as const,
    event: {
      id: String(event._id),
      title: event.title,
      status: event.status,
      startDate: event.startDate,
      endDate: event.endDate,
      eventTimezone,
      totalDays: schedule.totalDays,
      todayKey: schedule.todayKey,
      currentDayNumber: schedule.currentDay?.dayNumber ?? null,
      scheduleState: schedule.state,
      isOutdoor: Boolean(event.isOutdoor),
    },
    eligibility: {
      canGenerateToday,
      reason: eligibilityReason,
    },
    days,
    sessions: normalizedSessions,
    checkIns: filteredCheckIns,
  };
}

export async function getAdminQrOversight(params?: {
  eventId?: string;
  dayKey?: string;
  limit?: number;
}) {
  const limit = Math.max(10, Math.min(200, Number(params?.limit) || 50));
  const sessionFilter: Record<string, unknown> = {};
  const checkInFilter: Record<string, unknown> = {};

  if (params?.eventId && mongoose.isValidObjectId(params.eventId)) {
    sessionFilter.eventId = params.eventId;
    checkInFilter.eventId = params.eventId;
  }
  if (params?.dayKey && isValidDateKey(params.dayKey)) {
    sessionFilter.eventDayKey = params.dayKey;
    checkInFilter.eventDayKey = params.dayKey;
  }

  const auditFilter: Record<string, unknown> = {
    action: {$in: [...QR_AUDIT_ACTIONS]},
  };
  if (params?.eventId && mongoose.isValidObjectId(params.eventId)) {
    auditFilter['details.eventId'] = params.eventId;
  }
  if (params?.dayKey && isValidDateKey(params.dayKey)) {
    auditFilter['details.eventDayKey'] = params.dayKey;
  }

  const [sessions, checkIns, auditLogs] = await Promise.all([
    EventQrSession.find(sessionFilter).sort({createdAt: -1}).limit(limit).lean(),
    QrCheckIn.find(checkInFilter).sort({checkInAt: -1}).limit(limit).lean(),
    AuditLog.find(auditFilter).sort({createdAt: -1}).limit(limit).lean(),
  ]);

  const eventIds = Array.from(
    new Set([
      ...sessions.map((s) => String(s.eventId)),
      ...checkIns.map((c) => String(c.eventId)),
    ])
  );
  const ngoIds = Array.from(
    new Set(sessions.map((s) => String(s.ngoUserId)))
  );
  const userIds = Array.from(
    new Set([
      ...ngoIds,
      ...sessions.map((s) => (s.issuedByUserId ? String(s.issuedByUserId) : '')),
      ...sessions.map((s) => (s.revokedByUserId ? String(s.revokedByUserId) : '')),
      ...checkIns.map((c) => String(c.studentUserId)),
      ...auditLogs.map((a) => (a.actorUserId ? String(a.actorUserId) : '')),
    ].filter(Boolean))
  );

  const [events, ngoProfiles, studentProfiles, users] = await Promise.all([
    eventIds.length > 0
      ? Event.find({_id: {$in: eventIds}})
          .select('title startDate endDate eventTimezone status')
          .lean()
      : [],
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}})
          .select('userId organizationName')
          .lean()
      : [],
    checkIns.length > 0
      ? StudentProfile.find({userId: {$in: checkIns.map((c) => c.studentUserId)}})
          .select('userId fullName institution')
          .lean()
      : [],
    userIds.length > 0
      ? User.find({_id: {$in: userIds}}).select('email role').lean()
      : [],
  ]);

  const evMap = new Map(events.map((e) => [String(e._id), e]));
  const ngoMap = new Map(ngoProfiles.map((n) => [String(n.userId), n.organizationName]));
  const stuMap = new Map(studentProfiles.map((s) => [String(s.userId), s]));
  const userMap = new Map(users.map((u) => [String(u._id), u.email]));

  const nowMs = Date.now();
  const mappedSessions = sessions.map((s) => {
    const ev = evMap.get(String(s.eventId));
    const tz = normalizeEventTimezone(s.eventTimezone || ev?.eventTimezone || DEFAULT_EVENT_TIMEZONE);
    const derivedDayKey =
      s.eventDayKey && isValidDateKey(s.eventDayKey)
        ? s.eventDayKey
        : formatLocalDateKey(new Date(s.validFrom), tz);
    const status = computeSessionStatus(s, nowMs);
    return {
      id: String(s._id),
      eventId: String(s.eventId),
      eventTitle: ev?.title || 'Event',
      organizationName: ngoMap.get(String(s.ngoUserId)) || 'NGO',
      purpose: s.purpose,
      eventDayKey: derivedDayKey,
      eventDayNumber: s.eventDayNumber || 1,
      eventTimezone: tz,
      issuedByEmail: userMap.get(String(s.issuedByUserId || s.ngoUserId)) || '',
      revokedByEmail: s.revokedByUserId ? userMap.get(String(s.revokedByUserId)) || '' : '',
      revocationReason: s.revocationReason || '',
      replacedSessionId: s.replacedSessionId ? String(s.replacedSessionId) : null,
      validFrom: s.validFrom,
      expiresAt: s.expiresAt,
      revokedAt: s.revokedAt || null,
      usedCount: s.usedCount,
      status,
    };
  });

  const mappedCheckIns = checkIns.map((c) => {
    const ev = evMap.get(String(c.eventId));
    const tz = normalizeEventTimezone(ev?.eventTimezone || DEFAULT_EVENT_TIMEZONE);
    const derivedDayKey =
      c.eventDayKey && isValidDateKey(c.eventDayKey)
        ? c.eventDayKey
        : formatLocalDateKey(new Date(c.checkInAt), tz);
    const sp = stuMap.get(String(c.studentUserId));
    return {
      id: String(c._id),
      eventId: String(c.eventId),
      eventTitle: ev?.title || 'Event',
      studentName: sp?.fullName || 'Volunteer',
      studentEmail: userMap.get(String(c.studentUserId)) || '',
      eventDayKey: derivedDayKey,
      eventDayNumber: c.eventDayNumber || 1,
      eventTimezone: tz,
      checkInAt: c.checkInAt,
      checkOutAt: c.checkOutAt || null,
      calculatedHours: c.calculatedHours,
      status: c.status,
    };
  });

  const mappedAuditLogs = auditLogs.map((a) => ({
    id: String(a._id),
    action: a.action,
    actorRole: a.actorRole,
    actorEmail: a.actorUserId ? userMap.get(String(a.actorUserId)) || '' : 'system',
    details: a.details || {},
    createdAt: a.createdAt,
  }));

  return {
    summary: {
      totalSessions: mappedSessions.length,
      activeSessions: mappedSessions.filter((s) => s.status === 'active').length,
      revokedSessions: mappedSessions.filter((s) => s.status === 'revoked').length,
      totalCheckIns: mappedCheckIns.length,
      confirmedCheckIns: mappedCheckIns.filter((c) => c.status === 'confirmed').length,
      totalAuditEntries: mappedAuditLogs.length,
    },
    sessions: mappedSessions,
    checkIns: mappedCheckIns,
    auditLogs: mappedAuditLogs,
  };
}
