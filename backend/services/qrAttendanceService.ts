import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {env} from '../config/env.ts';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event} from '../models/Event.ts';
import {EventQrSession, type QrSessionPurpose} from '../models/EventQrSession.ts';
import {QrCheckIn} from '../models/QrCheckIn.ts';
import {Registration, type RegistrationStatus} from '../models/Registration.ts';
import {StudentSafetyAcknowledgement} from '../models/StudentSafetyAcknowledgement.ts';
import {APPROVED_REGISTRATION_STATUSES} from '../utils/eventLifecycle.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function signQrPayload(payload: string): string {
  const secret = env.jwtSecret || crypto.randomBytes(32).toString('hex');
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export async function generateEventQrSession(params: {
  eventId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  purpose: QrSessionPurpose;
  ttlMinutes?: number;
}) {
  const event = await Event.findById(params.eventId).lean();
  if (!event) return {ok: false as const, status: 404, error: 'Event not found.'};
  if (String(event.ngoUserId) !== String(params.ngoUserId)) {
    return {ok: false as const, status: 403, error: 'Access restricted to event owner.'};
  }
  if (event.status === 'cancelled') {
    return {ok: false as const, status: 400, error: 'Cannot generate QR codes for cancelled events.'};
  }

  const ttl = Math.max(5, Math.min(480, Number(params.ttlMinutes) || 120));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttl * 60 * 1000);
  const nonce = crypto.randomBytes(12).toString('base64url');
  const payload = `VQ1.${event._id}.${params.purpose}.${nonce}.${expiresAt.getTime()}`;
  const sig = signQrPayload(payload);
  const token = `${payload}.${sig}`;
  const tokenHash = sha256Hex(token);

  // Revoke any prior active session for the same event & purpose
  await EventQrSession.updateMany(
    {eventId: event._id, purpose: params.purpose, revokedAt: null},
    {$set: {revokedAt: now}}
  );

  const session = await EventQrSession.create({
    eventId: event._id,
    ngoUserId: params.ngoUserId,
    purpose: params.purpose,
    tokenHash,
    nonce,
    validFrom: now,
    expiresAt,
    usedCount: 0,
  });

  return {
    ok: true as const,
    session: {
      id: String(session._id),
      purpose: session.purpose,
      token,
      validFrom: session.validFrom,
      expiresAt: session.expiresAt,
    },
  };
}

export async function processStudentQrScan(params: {
  studentUserId: mongoose.Types.ObjectId | string;
  token: string;
}) {
  const parts = params.token.trim().split('.');
  if (parts.length !== 6 || parts[0] !== 'VQ1') {
    return {ok: false as const, status: 400, error: 'Invalid QR attendance code format.'};
  }
  const [, eventId, purpose, nonce, expiresMsStr, sig] = parts;
  if (!mongoose.isValidObjectId(eventId) || (purpose !== 'check_in' && purpose !== 'check_out')) {
    return {ok: false as const, status: 400, error: 'Malformed QR attendance code.'};
  }
  const payload = `VQ1.${eventId}.${purpose}.${nonce}.${expiresMsStr}`;
  const expectedSig = signQrPayload(payload);
  if (!safeEqual(sig, expectedSig)) {
    return {ok: false as const, status: 401, error: 'QR signature verification failed.'};
  }

  const now = Date.now();
  const expiresMs = Number(expiresMsStr);
  if (!Number.isFinite(expiresMs) || expiresMs < now) {
    return {ok: false as const, status: 400, error: 'This QR code has expired.'};
  }

  const session = await EventQrSession.findOne({tokenHash: sha256Hex(params.token.trim())});
  if (!session) {
    return {ok: false as const, status: 404, error: 'QR attendance session not found.'};
  }
  if (session.revokedAt) {
    return {ok: false as const, status: 400, error: 'This QR code has been revoked by the organizer.'};
  }
  if (new Date(session.expiresAt).getTime() < now || new Date(session.validFrom).getTime() > now) {
    return {ok: false as const, status: 400, error: 'QR code is outside its valid time window.'};
  }

  const reg = await Registration.findOne({
    eventId,
    studentUserId: params.studentUserId,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
  }).lean();
  if (!reg) {
    return {
      ok: false as const,
      status: 403,
      error: 'Only approved registered volunteers for this event can check in or out.',
    };
  }

  const nowDate = new Date(now);
  if (purpose === 'check_in') {
    const eventDoc = await Event.findById(eventId).select('isOutdoor title').lean();
    if (eventDoc?.isOutdoor) {
      const ack = await StudentSafetyAcknowledgement.findOne({
        eventId,
        studentUserId: params.studentUserId,
      }).lean();
      if (!ack) {
        return {
          ok: false as const,
          status: 403,
          error:
            'Please acknowledge the outdoor event safety instructions in your Student Portal before checking in.',
        };
      }
    }
    const existing = await QrCheckIn.findOne({eventId, studentUserId: params.studentUserId});
    if (existing) {
      return {
        ok: false as const,
        status: 409,
        error: 'You have already checked in for this event.',
      };
    }
    const created = await QrCheckIn.create({
      eventId,
      studentUserId: params.studentUserId,
      checkInSessionId: session._id,
      checkInAt: nowDate,
      status: 'checked_in',
      calculatedHours: 0,
    });
    session.usedCount = (session.usedCount || 0) + 1;
    await session.save();
    return {
      ok: true as const,
      action: 'checked_in' as const,
      message: 'Check-in recorded. Please scan the check-out QR when leaving.',
      record: {
        id: String(created._id),
        eventId: String(created.eventId),
        checkInAt: created.checkInAt,
        status: created.status,
      },
    };
  }

  const record = await QrCheckIn.findOne({eventId, studentUserId: params.studentUserId});
  if (!record) {
    return {
      ok: false as const,
      status: 400,
      error: 'Please check in before scanning the check-out QR code.',
    };
  }
  if (record.checkOutAt) {
    return {
      ok: false as const,
      status: 409,
      error: 'You have already checked out for this event.',
    };
  }

  const elapsedHours = (nowDate.getTime() - new Date(record.checkInAt).getTime()) / (1000 * 3600);
  const clampedHours = Math.round(Math.max(0.25, Math.min(24, elapsedHours)) * 100) / 100;

  record.checkOutSessionId = session._id as mongoose.Types.ObjectId;
  record.checkOutAt = nowDate;
  record.calculatedHours = clampedHours;
  record.status = 'checked_out';
  await record.save();

  session.usedCount = (session.usedCount || 0) + 1;
  await session.save();

  return {
    ok: true as const,
    action: 'checked_out' as const,
    message: `Check-out recorded (${clampedHours} hrs calculated). Pending organizer confirmation.`,
    record: {
      id: String(record._id),
      eventId: String(record.eventId),
      checkInAt: record.checkInAt,
      checkOutAt: record.checkOutAt,
      calculatedHours: record.calculatedHours,
      status: record.status,
    },
  };
}

export async function confirmQrAttendanceRecord(params: {
  ngoUserId: mongoose.Types.ObjectId | string;
  qrCheckInId: string;
  overrideHours?: number;
  notes?: string;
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
    return {ok: false as const, status: 403, error: 'Access restricted to event owner.'};
  }

  let finalHours = record.calculatedHours > 0 ? record.calculatedHours : 0;
  if (typeof params.overrideHours === 'number' && Number.isFinite(params.overrideHours)) {
    if (params.overrideHours <= 0 || params.overrideHours > 24) {
      return {ok: false as const, status: 400, error: 'Hours must be between 0.25 and 24.'};
    }
    finalHours = Math.round(params.overrideHours * 100) / 100;
  }
  if (finalHours <= 0) {
    const elapsed = (Date.now() - new Date(record.checkInAt).getTime()) / (1000 * 3600);
    finalHours = Math.round(Math.max(0.25, Math.min(24, elapsed)) * 100) / 100;
  }

  const now = new Date();
  const attendance = await Attendance.findOneAndUpdate(
    {eventId: record.eventId, studentUserId: record.studentUserId},
    {
      $set: {
        markedByNgoId: params.ngoUserId,
        status: 'present',
        hoursServed: finalHours,
        notes: params.notes || 'Confirmed via QR attendance.',
        markedAt: record.checkInAt,
        verificationStatus: 'verified',
        verifiedByNgoId: params.ngoUserId,
        verifiedAt: now,
        checkInMethod: 'qr',
        checkInAt: record.checkInAt,
        checkOutAt: record.checkOutAt || now,
        qrSessionId: record.checkInSessionId,
      },
    },
    {upsert: true, new: true, runValidators: true}
  );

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
      hoursServed: finalHours,
    },
  }).catch(() => undefined);

  return {ok: true as const, record, attendance};
}
