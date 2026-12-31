import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {env} from '../config/env.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {CommunityProgramme} from '../models/CommunityProgramme.ts';
import {ProgrammeApplication} from '../models/ProgrammeApplication.ts';
import {
  ProgrammeQrCheckIn,
  ProgrammeQrSession,
  type ProgrammeQrPurpose,
} from '../models/ProgrammeQr.ts';
import {ProgrammeSession} from '../models/ProgrammeSession.ts';
import {formatLocalDateKey} from '../utils/eventDays.ts';
import {roundCredits} from '../utils/creditCalculator.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
const PRE_SESSION_GRACE_MS = 60 * 60 * 1000; // 60 minutes before start
const POST_SESSION_GRACE_MS = 2 * 60 * 60 * 1000; // 2 hours after end

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function signTokenPayload(payload: string): string {
  const secret = env.jwtSecret || EPHEMERAL_SECRET;
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {code?: number; cause?: {code?: number}};
  return e.code === 11000 || e.cause?.code === 11000;
}

interface ParsedProgrammeQrToken {
  programmeId: string;
  programmeSessionId: string;
  purpose: ProgrammeQrPurpose;
  nonce: string;
  expiresMs: number;
  payload: string;
  sig: string;
}

function parseProgrammeQrToken(
  rawToken: string
): {ok: true; parsed: ParsedProgrammeQrToken} | {ok: false; error: string} {
  const parts = String(rawToken || '').trim().split('.');
  if (parts.length !== 7 || parts[0] !== 'VPQ1') {
    return {ok: false, error: 'Invalid programme session QR token format.'};
  }
  const [, programmeId, programmeSessionId, purpose, nonce, expiresMsStr, sig] = parts;
  const expiresMs = Number(expiresMsStr);
  if (
    !mongoose.isValidObjectId(programmeId) ||
    !mongoose.isValidObjectId(programmeSessionId) ||
    (purpose !== 'check_in' && purpose !== 'check_out') ||
    !nonce ||
    !sig ||
    !Number.isFinite(expiresMs)
  ) {
    return {ok: false, error: 'Malformed programme session QR token.'};
  }
  return {
    ok: true,
    parsed: {
      programmeId,
      programmeSessionId,
      purpose,
      nonce,
      expiresMs,
      payload: `VPQ1.${programmeId}.${programmeSessionId}.${purpose}.${nonce}.${expiresMsStr}`,
      sig,
    },
  };
}

/**
 * Generates a unique, session-specific HMAC-signed QR token strictly scoped to a single
 * ProgrammeSession, its date window, and the owning NGO.
 */
export async function generateProgrammeSessionQr(params: {
  programmeId: string;
  sessionId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  purpose: ProgrammeQrPurpose;
  ttlMinutes?: number;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const [programme, session] = await Promise.all([
    CommunityProgramme.findById(params.programmeId).lean(),
    ProgrammeSession.findById(params.sessionId),
  ]);
  if (!programme) {
    return {ok: false as const, status: 404, error: 'Programme not found.'};
  }
  if (String(programme.ngoUserId) !== String(params.ngoUserId)) {
    return {ok: false as const, status: 403, error: 'Access restricted to programme owner.'};
  }
  if (programme.status !== 'active') {
    return {
      ok: false as const,
      status: 400,
      error: `QR attendance can only be generated for active programmes (current status: ${programme.status}).`,
      errorCode: 'PROGRAMME_NOT_ACTIVE',
    };
  }
  if (!session || String(session.programmeId) !== String(programme._id)) {
    return {ok: false as const, status: 404, error: 'Programme session not found.'};
  }
  if (session.status === 'cancelled' || session.status === 'completed') {
    return {
      ok: false as const,
      status: 400,
      error: `Cannot generate QR code for a ${session.status} session.`,
      errorCode: 'SESSION_CLOSED',
    };
  }

  // Enforce strict session attendance window (with grace buffer)
  const windowStartMs = new Date(session.startAt).getTime() - PRE_SESSION_GRACE_MS;
  const windowEndMs = new Date(session.endAt).getTime() + POST_SESSION_GRACE_MS;
  if (now.getTime() < windowStartMs || now.getTime() > windowEndMs) {
    return {
      ok: false as const,
      status: 400,
      error: `QR codes for session #${session.sessionNumber} (${session.sessionDateKey}) can only be generated within its attendance window (60 min before start to 2 hrs after end).`,
      errorCode: 'OUTSIDE_SESSION_WINDOW',
    };
  }

  // Revoke any previous active QR for this exact (session, purpose)
  await ProgrammeQrSession.updateMany(
    {
      programmeSessionId: session._id,
      purpose: params.purpose,
      revokedAt: null,
    },
    {
      $set: {
        revokedAt: now,
        revokedByUserId: params.ngoUserId,
        revocationReason: 'Replaced by newly issued session QR.',
      },
    }
  );

  const ttlMs = Math.max(5, Math.min(240, Number(params.ttlMinutes) || 90)) * 60_000;
  const expiresAt = new Date(Math.min(now.getTime() + ttlMs, windowEndMs));
  const nonce = crypto.randomBytes(12).toString('base64url');
  const expiresMs = expiresAt.getTime();
  const payload = `VPQ1.${String(programme._id)}.${String(session._id)}.${params.purpose}.${nonce}.${expiresMs}`;
  const sig = signTokenPayload(payload);
  const token = `${payload}.${sig}`;
  const tokenHash = sha256Hex(token);

  const qrSession = await ProgrammeQrSession.create({
    programmeId: programme._id,
    programmeSessionId: session._id,
    ngoUserId: programme.ngoUserId,
    issuedByUserId: params.ngoUserId,
    purpose: params.purpose,
    sessionDateKey: session.sessionDateKey,
    timezone: session.timezone,
    tokenHash,
    nonce,
    validFrom: now,
    expiresAt,
    usedCount: 0,
  });

  if (session.status === 'scheduled' || session.status === 'rescheduled') {
    session.status = params.purpose === 'check_in' ? 'open' : 'ongoing';
    await session.save();
  }

  await AuditLog.create({
    actorUserId: params.ngoUserId,
    actorRole: 'ngo',
    action: 'PROGRAMME_QR_SESSION_ISSUED',
    details: {
      programmeId: String(programme._id),
      sessionId: String(session._id),
      sessionDateKey: session.sessionDateKey,
      purpose: params.purpose,
      expiresAt: expiresAt.toISOString(),
    },
  }).catch(() => undefined);

  return {
    ok: true as const,
    qrSession: {
      _id: String(qrSession._id),
      programmeId: String(programme._id),
      programmeSessionId: String(session._id),
      sessionNumber: session.sessionNumber,
      sessionDateKey: session.sessionDateKey,
      purpose: params.purpose,
      validFrom: qrSession.validFrom,
      expiresAt: qrSession.expiresAt,
      token,
    },
  };
}

export async function revokeProgrammeSessionQr(params: {
  qrSessionId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  reason?: string;
}) {
  const qr = await ProgrammeQrSession.findById(params.qrSessionId);
  if (!qr) return {ok: false as const, status: 404, error: 'QR session not found.'};
  if (String(qr.ngoUserId) !== String(params.ngoUserId)) {
    return {ok: false as const, status: 403, error: 'Access restricted to programme owner.'};
  }
  if (!qr.revokedAt) {
    qr.revokedAt = new Date();
    qr.revokedByUserId = new mongoose.Types.ObjectId(String(params.ngoUserId));
    qr.revocationReason = String(params.reason || 'Revoked by NGO').trim().slice(0, 300);
    await qr.save();
  }
  await AuditLog.create({
    actorUserId: params.ngoUserId,
    actorRole: 'ngo',
    action: 'PROGRAMME_QR_SESSION_REVOKED',
    details: {qrSessionId: String(qr._id), programmeSessionId: String(qr.programmeSessionId)},
  }).catch(() => undefined);
  return {ok: true as const, qrSession: qr};
}

/**
 * Validates and records a volunteer's check-in or check-out scan for a single ProgrammeSession.
 * Enforces signed token, expiration, revocation, active programme, approved volunteer assignment,
 * atomic duplicate protection, and strictly server-side duration calculation.
 */
export async function scanProgrammeSessionQr(params: {
  token: string;
  studentUserId: mongoose.Types.ObjectId | string;
  studentPlatformId?: string | null;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const parsedRes = parseProgrammeQrToken(params.token);
  if (!parsedRes.ok) {
    return {ok: false as const, status: 400, error: parsedRes.error, errorCode: 'QR_INVALID'};
  }
  const {parsed} = parsedRes;

  const expectedSig = signTokenPayload(parsed.payload);
  if (!safeEqual(parsed.sig, expectedSig)) {
    return {
      ok: false as const,
      status: 400,
      error: 'QR code signature verification failed.',
      errorCode: 'QR_TAMPERED',
    };
  }

  if (now.getTime() > parsed.expiresMs) {
    return {ok: false as const, status: 400, error: 'This session QR code has expired.', errorCode: 'QR_EXPIRED'};
  }

  const tokenHash = sha256Hex(params.token.trim());
  const qrSession = await ProgrammeQrSession.findOne({tokenHash}).lean();
  if (!qrSession) {
    return {ok: false as const, status: 404, error: 'Session QR code not recognized.', errorCode: 'QR_NOT_FOUND'};
  }
  if (qrSession.revokedAt) {
    return {ok: false as const, status: 400, error: 'This session QR code has been revoked.', errorCode: 'QR_REVOKED'};
  }
  if (now.getTime() > new Date(qrSession.expiresAt).getTime()) {
    return {ok: false as const, status: 400, error: 'This session QR code has expired.', errorCode: 'QR_EXPIRED'};
  }
  if (
    String(qrSession.programmeId) !== parsed.programmeId ||
    String(qrSession.programmeSessionId) !== parsed.programmeSessionId ||
    qrSession.purpose !== parsed.purpose
  ) {
    return {ok: false as const, status: 400, error: 'QR session mismatch.', errorCode: 'QR_MISMATCH'};
  }

  const [programme, session, application] = await Promise.all([
    CommunityProgramme.findById(parsed.programmeId).lean(),
    ProgrammeSession.findById(parsed.programmeSessionId).lean(),
    ProgrammeApplication.findOne({
      programmeId: parsed.programmeId,
      studentUserId: params.studentUserId,
      status: 'approved',
    }).lean(),
  ]);

  if (!programme || programme.status !== 'active') {
    return {ok: false as const, status: 400, error: 'Programme is not active.', errorCode: 'PROGRAMME_NOT_ACTIVE'};
  }
  if (!session || session.status === 'cancelled' || session.status === 'completed') {
    return {ok: false as const, status: 400, error: 'Programme session is closed or cancelled.', errorCode: 'SESSION_CLOSED'};
  }
  if (!application) {
    return {
      ok: false as const,
      status: 403,
      error: 'Only volunteers approved and assigned to this programme can scan session QR attendance.',
      errorCode: 'VOLUNTEER_NOT_ASSIGNED',
    };
  }
  const appStatus = (application as {assignmentStatus?: string; assignedDays?: string[]}).assignmentStatus || 'none';
  const appAssignedDays = (application as {assignedDays?: string[]}).assignedDays || [];
  if (appStatus === 'pending_confirmation') {
    return {
      ok: false as const,
      status: 403,
      error: 'Please accept your volunteer assignment before checking in to this session.',
      errorCode: 'ASSIGNMENT_CONFIRMATION_REQUIRED',
    };
  }
  if (appStatus === 'declined') {
    return {
      ok: false as const,
      status: 403,
      error: 'You declined this volunteer assignment and cannot check in to this session.',
      errorCode: 'ASSIGNMENT_DECLINED',
    };
  }
  const sessionAssignedList = (session.assignedVolunteerIds || []).map((id) => String(id));
  const isAssignedToThisSession = sessionAssignedList.includes(String(params.studentUserId));
  const isAssignedToThisDay =
    appAssignedDays.length === 0 || appAssignedDays.includes(session.dayOfWeek);
  if (
    (appStatus === 'accepted' && !isAssignedToThisDay) ||
    (sessionAssignedList.length > 0 && !isAssignedToThisSession && appAssignedDays.length > 0)
  ) {
    return {
      ok: false as const,
      status: 403,
      error: `You are not assigned to the ${session.dayOfWeek} session for this programme.`,
      errorCode: 'NOT_ASSIGNED_TO_SESSION_DAY',
    };
  }

  // Validate session calendar date in programme timezone matches QR sessionDateKey
  const todayKey = formatLocalDateKey(now, session.timezone);
  const graceDiffHours = Math.abs(now.getTime() - new Date(session.startAt).getTime()) / 3_600_000;
  if (todayKey !== qrSession.sessionDateKey && graceDiffHours > 6) {
    return {
      ok: false as const,
      status: 400,
      error: 'This QR code is not valid for today’s session date.',
      errorCode: 'QR_WRONG_SESSION_DATE',
    };
  }

  if (parsed.purpose === 'check_in') {
    try {
      const created = await ProgrammeQrCheckIn.create({
        programmeId: programme._id,
        programmeSessionId: session._id,
        studentUserId: params.studentUserId,
        studentPlatformId: params.studentPlatformId || null,
        sessionDateKey: session.sessionDateKey,
        checkInSessionId: qrSession._id,
        checkInAt: now,
        calculatedHours: 0,
        hoursAppliedToTotals: false,
        status: 'checked_in',
      });
      await ProgrammeQrSession.updateOne({_id: qrSession._id}, {$inc: {usedCount: 1}});
      await AuditLog.create({
        actorUserId: params.studentUserId,
        actorRole: 'student',
        action: 'PROGRAMME_QR_CHECK_IN',
        details: {
          programmeId: String(programme._id),
          sessionId: String(session._id),
          checkInId: String(created._id),
        },
      }).catch(() => undefined);
      return {ok: true as const, purpose: 'check_in' as const, checkIn: created};
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return {
          ok: false as const,
          status: 409,
          error: 'You have already checked in for this programme session.',
          errorCode: 'DUPLICATE_CHECK_IN',
        };
      }
      throw err;
    }
  }

  // CHECK-OUT: Atomic transition checked_in -> checked_out with strictly server-side hour computation
  const existing = await ProgrammeQrCheckIn.findOne({
    programmeSessionId: session._id,
    studentUserId: params.studentUserId,
  });
  if (!existing) {
    return {
      ok: false as const,
      status: 400,
      error: 'Please check in to this session before checking out.',
      errorCode: 'CHECK_IN_REQUIRED',
    };
  }
  if (existing.status === 'checked_out' || existing.status === 'confirmed') {
    return {
      ok: false as const,
      status: 409,
      error: 'You have already checked out for this programme session.',
      errorCode: 'DUPLICATE_CHECK_OUT',
    };
  }

  const rawHours = Math.max(0.01, (now.getTime() - new Date(existing.checkInAt).getTime()) / 3_600_000);
  const maxAllowedHours = Math.min(16, Math.max(4, (session.durationMinutes / 60) * 2));
  const calculatedHours = roundCredits(Math.min(rawHours, maxAllowedHours));
  const irregularity =
    rawHours > maxAllowedHours ? 'Checkout duration exceeded 2x scheduled session duration; flagged for review.' : '';

  const updated = await ProgrammeQrCheckIn.findOneAndUpdate(
    {
      _id: existing._id,
      status: 'checked_in',
    },
    {
      $set: {
        checkOutSessionId: qrSession._id,
        checkOutAt: now,
        calculatedHours,
        status: 'checked_out',
        flaggedIrregularity: irregularity,
      },
    },
    {new: true}
  );
  if (!updated) {
    return {
      ok: false as const,
      status: 409,
      error: 'Duplicate check-out rejected.',
      errorCode: 'DUPLICATE_CHECK_OUT',
    };
  }

  await ProgrammeQrSession.updateOne({_id: qrSession._id}, {$inc: {usedCount: 1}});
  await AuditLog.create({
    actorUserId: params.studentUserId,
    actorRole: 'student',
    action: 'PROGRAMME_QR_CHECK_OUT',
    details: {
      programmeId: String(programme._id),
      sessionId: String(session._id),
      checkInId: String(updated._id),
      calculatedHours,
      flaggedIrregularity: Boolean(irregularity),
    },
  }).catch(() => undefined);

  return {ok: true as const, purpose: 'check_out' as const, checkIn: updated};
}

/**
 * NGO confirmation of a checked-out programme session attendance.
 * Atomically increments cumulative programme & volunteer hours EXACTLY ONCE using `hoursAppliedToTotals: false`.
 */
export async function confirmProgrammeQrCheckIn(params: {
  checkInId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const checkIn = await ProgrammeQrCheckIn.findById(params.checkInId);
  if (!checkIn) {
    return {ok: false as const, status: 404, error: 'Attendance record not found.'};
  }
  const programme = await CommunityProgramme.findById(checkIn.programmeId).lean();
  if (!programme || String(programme.ngoUserId) !== String(params.ngoUserId)) {
    return {ok: false as const, status: 403, error: 'Access restricted to programme owner.'};
  }
  if (checkIn.status === 'checked_in') {
    return {
      ok: false as const,
      status: 400,
      error: 'Volunteer has not checked out yet. Cannot confirm hours.',
    };
  }

  // Atomic double-count protection
  const confirmed = await ProgrammeQrCheckIn.findOneAndUpdate(
    {
      _id: checkIn._id,
      hoursAppliedToTotals: false,
    },
    {
      $set: {
        status: 'confirmed',
        hoursAppliedToTotals: true,
        confirmedAt: now,
        confirmedByNgoId: params.ngoUserId,
      },
    },
    {new: true}
  );
  if (!confirmed) {
    return {
      ok: false as const,
      status: 409,
      error: 'This session attendance has already been confirmed and counted.',
    };
  }

  const hrs = roundCredits(confirmed.calculatedHours);
  await Promise.all([
    ProgrammeApplication.updateOne(
      {programmeId: confirmed.programmeId, studentUserId: confirmed.studentUserId},
      {$inc: {totalVerifiedHours: hrs, sessionsAttendedCount: 1}}
    ),
    CommunityProgramme.updateOne(
      {_id: confirmed.programmeId},
      {$inc: {totalVerifiedHours: hrs}}
    ),
    AuditLog.create({
      actorUserId: params.ngoUserId,
      actorRole: 'ngo',
      action: 'PROGRAMME_QR_ATTENDANCE_CONFIRMED',
      targetUserId: confirmed.studentUserId,
      details: {
        programmeId: String(confirmed.programmeId),
        sessionId: String(confirmed.programmeSessionId),
        calculatedHours: hrs,
      },
    }).catch(() => undefined),
  ]);

  return {ok: true as const, checkIn: confirmed};
}
