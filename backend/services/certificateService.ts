import crypto from 'crypto';
import mongoose from 'mongoose';
import {requireJwtSecret} from '../config/env.ts';
import {Attendance, type IAttendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {
  Certificate,
  type CertificateStatus,
  type ICertificate,
} from '../models/Certificate.ts';
import {Counter} from '../models/Counter.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {Event, type IEvent} from '../models/Event.ts';
import {NgoProfile, type INgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {Registration, type IRegistration} from '../models/Registration.ts';
import {StudentProfile, type IStudentProfile} from '../models/StudentProfile.ts';
import {User, type IUser} from '../models/User.ts';
import {timingSafeCompare} from '../utils/credentials.ts';
import {roundCredits} from '../utils/creditCalculator.ts';
import {isApprovedRegistrationStatus} from '../utils/eventLifecycle.ts';
import {assertPlainString} from '../utils/sanitize.ts';
import {runOptionalTransaction} from '../utils/transaction.ts';
import {enqueueEmailForExistingNotification} from './notificationService.ts';

function createServiceError(
  message: string,
  statusCode = 400
): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

function isDuplicateKeyError(err: unknown): boolean {
  const e = err as {code?: number; message?: string};
  return e?.code === 11000 || Boolean(e?.message?.includes('E11000'));
}

function assertValidObjectId(
  value: mongoose.Types.ObjectId | string | undefined | null,
  fieldName: string
): string {
  const str = typeof value === 'string' ? value.trim() : String(value || '');
  if (!str || !mongoose.Types.ObjectId.isValid(str)) {
    throw createServiceError(`Valid ${fieldName} is required.`, 400);
  }
  return str;
}

export function getCertificateSigningSecret(): string {
  const dedicatedSecret = process.env.CERTIFICATE_SIGNING_SECRET?.trim();
  if (dedicatedSecret) {
    if (dedicatedSecret.length < 16) {
      throw createServiceError(
        'CERTIFICATE_SIGNING_SECRET must be at least 16 characters when configured.',
        503
      );
    }
    return dedicatedSecret;
  }
  return requireJwtSecret();
}

export interface CertificateSigningFields {
  certificateCode: string;
  eventId: mongoose.Types.ObjectId | string;
  studentUserId: mongoose.Types.ObjectId | string;
  ngoUserId: mongoose.Types.ObjectId | string;
  attendanceId: mongoose.Types.ObjectId | string;
  registrationId: mongoose.Types.ObjectId | string;
  hoursServed: number;
  creditsEarned: number;
  issuedAt: Date | string;
  signatoryName?: string;
  signatoryDesignation?: string;
}

export function buildCertificateSigningPayload(
  fields: CertificateSigningFields
): string {
  const issuedDate = new Date(fields.issuedAt);
  if (Number.isNaN(issuedDate.getTime())) {
    throw createServiceError('Certificate issuedAt timestamp is invalid.', 400);
  }

  const parts = [
    String(fields.certificateCode || '').trim(),
    String(fields.eventId || ''),
    String(fields.studentUserId || ''),
    String(fields.ngoUserId || ''),
    String(fields.attendanceId || ''),
    String(fields.registrationId || ''),
    roundCredits(Number(fields.hoursServed)).toFixed(2),
    roundCredits(Number(fields.creditsEarned)).toFixed(2),
    issuedDate.toISOString(),
  ];

  const signatoryName = String(fields.signatoryName || '').trim();
  const signatoryDesignation = String(fields.signatoryDesignation || '').trim();
  if (signatoryName || signatoryDesignation) {
    parts.push(signatoryName, signatoryDesignation);
  }

  return parts.join('|');
}

export function computeCertificateVerificationHash(
  fields: CertificateSigningFields
): string {
  const secret = getCertificateSigningSecret();
  const payload = buildCertificateSigningPayload(fields);
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyCertificateHashIntegrity(
  certificate: Pick<
    ICertificate,
    | 'certificateCode'
    | 'eventId'
    | 'studentUserId'
    | 'ngoUserId'
    | 'attendanceId'
    | 'registrationId'
    | 'hoursServed'
    | 'creditsEarned'
    | 'issuedAt'
    | 'verificationHash'
  > &
    Partial<Pick<ICertificate, 'signatoryName' | 'signatoryDesignation'>>
): boolean {
  if (
    !certificate ||
    typeof certificate.verificationHash !== 'string' ||
    certificate.verificationHash.length !== 64
  ) {
    return false;
  }

  // Let missing/misconfigured server signing secret surface as 503 rather than misreporting tampering
  getCertificateSigningSecret();

  try {
    const expectedHash = computeCertificateVerificationHash({
      certificateCode: certificate.certificateCode,
      eventId: certificate.eventId,
      studentUserId: certificate.studentUserId,
      ngoUserId: certificate.ngoUserId,
      attendanceId: certificate.attendanceId,
      registrationId: certificate.registrationId,
      hoursServed: certificate.hoursServed,
      creditsEarned: certificate.creditsEarned,
      issuedAt: certificate.issuedAt,
      signatoryName: certificate.signatoryName,
      signatoryDesignation: certificate.signatoryDesignation,
    });
    return timingSafeCompare(expectedHash, certificate.verificationHash);
  } catch {
    return false;
  }
}

export async function generateNextCertificateCode(
  session: mongoose.ClientSession | null = null,
  now: Date = new Date()
): Promise<string> {
  const year = now.getUTCFullYear();
  const counterKey = `certificate_code_${year}`;

  const counter = await Counter.findOneAndUpdate(
    {key: counterKey},
    {$inc: {seq: 1}},
    session ? {new: true, upsert: true, session} : {new: true, upsert: true}
  );

  if (!counter || !Number.isInteger(counter.seq) || counter.seq < 1) {
    throw createServiceError('Unable to generate unique certificate code.', 500);
  }

  const padded = String(counter.seq).padStart(6, '0');
  return `VOL-CERT-${year}-${padded}`;
}

export type CertificateExecutionMode =
  | 'transaction'
  | 'recoverable_fallback'
  | 'idempotent_existing';

export interface CheckCertificateEligibilityParams {
  eventId: mongoose.Types.ObjectId | string;
  studentUserId: mongoose.Types.ObjectId | string;
  requestedByNgoId?: mongoose.Types.ObjectId | string;
}

export interface CertificateEligibilityResult {
  eligible: boolean;
  reason: string;
  event: IEvent;
  registration: IRegistration | null;
  attendance: IAttendance | null;
  studentUser: IUser | null;
  studentProfile: IStudentProfile | null;
  ngoUser: IUser | null;
  ngoProfile: INgoProfile | null;
  hoursServed: number;
  netCredits: number;
  existingCertificate: ICertificate | null;
}

export async function checkCertificateEligibility(
  params: CheckCertificateEligibilityParams
): Promise<CertificateEligibilityResult> {
  const eventIdStr = assertValidObjectId(params.eventId, 'eventId');
  const studentUserIdStr = assertValidObjectId(
    params.studentUserId,
    'studentUserId'
  );

  const event = await Event.findById(eventIdStr);
  if (!event) {
    throw createServiceError('Associated event not found.', 404);
  }

  if (params.requestedByNgoId !== undefined && params.requestedByNgoId !== null) {
    const ngoIdStr = assertValidObjectId(
      params.requestedByNgoId,
      'requestedByNgoId'
    );
    if (String(event.ngoUserId) !== ngoIdStr) {
      throw createServiceError(
        'Forbidden: only the organizing NGO can manage certificates for this event.',
        403
      );
    }
  }

  const [
    existingCertificate,
    registration,
    attendance,
    creditTxs,
    studentUser,
    studentProfile,
    ngoUser,
    ngoProfile,
  ] = await Promise.all([
    Certificate.findOne({
      eventId: event._id,
      studentUserId: studentUserIdStr,
    }),
    Registration.findOne({
      eventId: event._id,
      studentUserId: studentUserIdStr,
    }),
    Attendance.findOne({
      eventId: event._id,
      studentUserId: studentUserIdStr,
    }),
    CreditTransaction.find({
      eventId: event._id,
      studentUserId: studentUserIdStr,
    }).lean(),
    User.findById(studentUserIdStr),
    StudentProfile.findOne({userId: studentUserIdStr}),
    User.findById(event.ngoUserId),
    NgoProfile.findOne({userId: event.ngoUserId}),
  ]);

  return computeEligibilityFromRecords({
    event,
    registration,
    attendance,
    creditTxs,
    studentUser,
    studentProfile,
    ngoUser,
    ngoProfile,
    existingCertificate,
  });
}

function computeEligibilityFromRecords(params: {
  event: IEvent;
  registration: IRegistration | null;
  attendance: IAttendance | null;
  creditTxs: Array<{credits?: unknown}>;
  studentUser: IUser | null;
  studentProfile: IStudentProfile | null;
  ngoUser: IUser | null;
  ngoProfile: INgoProfile | null;
  existingCertificate: ICertificate | null;
}): CertificateEligibilityResult {
  const {
    event,
    registration,
    attendance,
    creditTxs,
    studentUser,
    studentProfile,
    ngoUser,
    ngoProfile,
    existingCertificate,
  } = params;

  const netCredits = roundCredits(
    (creditTxs || []).reduce(
      (sum, tx) =>
        sum + (Number.isFinite(Number(tx.credits)) ? Number(tx.credits) : 0),
      0
    )
  );
  const hoursServed =
    attendance && Number.isFinite(Number(attendance.hoursServed))
      ? roundCredits(Number(attendance.hoursServed))
      : 0;

  let eligible = true;
  let reason = 'Volunteer is eligible for a certificate.';

  if (existingCertificate?.status === 'revoked') {
    eligible = false;
    reason =
      'A certificate for this volunteer and event has been revoked and cannot be re-issued.';
  } else if (event.status !== 'completed') {
    eligible = false;
    reason = `Certificates can only be issued after the event is marked as 'completed' (current status: '${event.status}').`;
  } else if (!registration || !isApprovedRegistrationStatus(registration.status)) {
    eligible = false;
    reason =
      'Certificates require an approved event registration for the volunteer.';
  } else if (
    !attendance ||
    attendance.status !== 'present' ||
    attendance.verificationStatus !== 'verified' ||
    hoursServed <= 0
  ) {
    eligible = false;
    reason =
      'Certificates require verified present attendance with positive hours served.';
  } else if (netCredits <= 0) {
    eligible = false;
    reason =
      'Certificates require positive net active volunteer credits in the credit ledger.';
  } else if (
    !studentUser ||
    studentUser.role !== 'student' ||
    studentUser.status !== 'approved' ||
    !studentProfile
  ) {
    eligible = false;
    reason = 'An approved student account and profile are required.';
  } else if (
    !ngoUser ||
    ngoUser.role !== 'ngo' ||
    ngoUser.status !== 'approved' ||
    !ngoProfile
  ) {
    eligible = false;
    reason = 'An approved organizing NGO account and profile are required.';
  } else if (ngoProfile.certificateIssuanceAuthorized === false) {
    eligible = false;
    reason =
      'Certificate issuance authorization is currently suspended or disabled for this NGO.';
  } else if (
    !String(ngoProfile.authorizedSignatoryName || '').trim() ||
    !String(ngoProfile.authorizedSignatoryDesignation || '').trim()
  ) {
    eligible = false;
    reason =
      'Approved organizing NGO must configure an authorized signatory name and designation before issuing certificates.';
  }

  return {
    eligible,
    reason,
    event,
    registration,
    attendance,
    studentUser,
    studentProfile,
    ngoUser,
    ngoProfile,
    hoursServed,
    netCredits,
    existingCertificate,
  };
}

export async function checkBatchCertificateEligibilityForEvent(params: {
  event: IEvent;
  registrations: IRegistration[];
}): Promise<CertificateEligibilityResult[]> {
  const {event, registrations} = params;
  if (registrations.length === 0) {
    return [];
  }

  const studentUserIds = Array.from(
    new Set(registrations.map((r) => String(r.studentUserId)))
  );

  const [
    existingCertificates,
    attendances,
    creditTxs,
    studentUsers,
    studentProfiles,
    ngoUser,
    ngoProfile,
  ] = await Promise.all([
    Certificate.find({
      eventId: event._id,
      studentUserId: {$in: studentUserIds},
    }),
    Attendance.find({
      eventId: event._id,
      studentUserId: {$in: studentUserIds},
    }),
    CreditTransaction.find({
      eventId: event._id,
      studentUserId: {$in: studentUserIds},
    }).lean(),
    User.find({_id: {$in: studentUserIds}}),
    StudentProfile.find({userId: {$in: studentUserIds}}),
    User.findById(event.ngoUserId),
    NgoProfile.findOne({userId: event.ngoUserId}),
  ]);

  const certByStudent = new Map<string, ICertificate>();
  for (const cert of existingCertificates) {
    certByStudent.set(String(cert.studentUserId), cert);
  }

  const attByStudent = new Map<string, IAttendance>();
  for (const att of attendances) {
    attByStudent.set(String(att.studentUserId), att);
  }

  const creditsByStudent = new Map<string, Array<{credits?: unknown}>>();
  for (const tx of creditTxs) {
    const key = String(tx.studentUserId);
    const list = creditsByStudent.get(key) || [];
    list.push(tx);
    creditsByStudent.set(key, list);
  }

  const userById = new Map<string, IUser>();
  for (const u of studentUsers) {
    userById.set(String(u._id), u);
  }

  const profileByUserId = new Map<string, IStudentProfile>();
  for (const p of studentProfiles) {
    profileByUserId.set(String(p.userId), p);
  }

  return registrations.map((reg) => {
    const sid = String(reg.studentUserId);
    return computeEligibilityFromRecords({
      event,
      registration: reg,
      attendance: attByStudent.get(sid) || null,
      creditTxs: creditsByStudent.get(sid) || [],
      studentUser: userById.get(sid) || null,
      studentProfile: profileByUserId.get(sid) || null,
      ngoUser: ngoUser || null,
      ngoProfile: ngoProfile || null,
      existingCertificate: certByStudent.get(sid) || null,
    });
  });
}

export interface IssueCertificateParams {
  eventId: mongoose.Types.ObjectId | string;
  studentUserId: mongoose.Types.ObjectId | string;
  issuedByNgoId: mongoose.Types.ObjectId | string;
  ipAddress?: string;
  precomputedEligibility?: CertificateEligibilityResult;
}

export interface IssueCertificateResult {
  issued: boolean;
  alreadyIssued: boolean;
  certificate: ICertificate;
  executionMode: CertificateExecutionMode;
}

export async function issueCertificate(
  params: IssueCertificateParams
): Promise<IssueCertificateResult> {
  const issuedByNgoId = assertValidObjectId(
    params.issuedByNgoId,
    'issuedByNgoId'
  );

  // Strictly derive all eligibility & certificate snapshot attributes from authoritative DB records.
  const eligibility =
    params.precomputedEligibility ??
    (await checkCertificateEligibility({
      eventId: params.eventId,
      studentUserId: params.studentUserId,
      requestedByNgoId: issuedByNgoId,
    }));

  if (eligibility.existingCertificate) {
    if (eligibility.existingCertificate.status === 'revoked') {
      throw createServiceError(
        'A certificate for this volunteer and event has been revoked and cannot be re-issued.',
        409
      );
    }
    return {
      issued: false,
      alreadyIssued: true,
      certificate: eligibility.existingCertificate,
      executionMode: 'idempotent_existing',
    };
  }

  if (
    !eligibility.eligible ||
    !eligibility.registration ||
    !eligibility.attendance ||
    !eligibility.studentUser ||
    !eligibility.studentProfile ||
    !eligibility.ngoUser ||
    !eligibility.ngoProfile
  ) {
    const statusCode =
      eligibility.ngoProfile?.certificateIssuanceAuthorized === false ? 403 : 400;
    throw createServiceError(
      eligibility.reason ||
        'Volunteer does not meet server-side certificate eligibility requirements.',
      statusCode
    );
  }

  // Ensure signing secret is configured before starting a counter/certificate write.
  getCertificateSigningSecret();

  let createdCertificate: ICertificate | null = null;
  let duplicateConcurrent = false;

  const signatoryName = String(
    eligibility.ngoProfile!.authorizedSignatoryName || ''
  ).trim();
  const signatoryDesignation = String(
    eligibility.ngoProfile!.authorizedSignatoryDesignation || ''
  ).trim();

  const executionMode = await runOptionalTransaction(async (session) => {
    createdCertificate = null;
    duplicateConcurrent = false;

    const issuedAt = new Date();
    const certificateCode = await generateNextCertificateCode(session, issuedAt);
    const verificationHash = computeCertificateVerificationHash({
      certificateCode,
      eventId: eligibility.event._id,
      studentUserId: eligibility.studentUser!._id,
      ngoUserId: eligibility.event.ngoUserId,
      attendanceId: eligibility.attendance!._id,
      registrationId: eligibility.registration!._id,
      hoursServed: eligibility.hoursServed,
      creditsEarned: eligibility.netCredits,
      issuedAt,
      signatoryName,
      signatoryDesignation,
    });

    try {
      const [inserted] = await Certificate.create(
        [
          {
            certificateCode,
            eventId: eligibility.event._id,
            studentUserId: eligibility.studentUser!._id,
            ngoUserId: eligibility.event.ngoUserId,
            issuedByUserId: issuedByNgoId,
            attendanceId: eligibility.attendance!._id,
            registrationId: eligibility.registration!._id,
            studentPlatformId: eligibility.studentUser!.uniquePlatformId || '',
            ngoPlatformId: eligibility.ngoUser!.uniquePlatformId || '',
            studentName: eligibility.studentProfile!.fullName,
            ngoName: eligibility.ngoProfile!.organizationName,
            signatoryName,
            signatoryDesignation,
            eventTitle: eligibility.event.title,
            eventStartDate: eligibility.event.startDate,
            eventEndDate: eligibility.event.endDate,
            hoursServed: eligibility.hoursServed,
            creditsEarned: eligibility.netCredits,
            issuedAt,
            verificationHash,
            status: 'issued',
          },
        ],
        session ? {session} : undefined
      );
      createdCertificate = inserted;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        duplicateConcurrent = true;
        return;
      }
      throw err;
    }
  });

  if (duplicateConcurrent || !createdCertificate) {
    const existing = await Certificate.findOne({
      eventId: eligibility.event._id,
      studentUserId: eligibility.studentUser._id,
    });
    if (!existing) {
      throw createServiceError(
        'Certificate issuance failed due to a concurrent duplicate conflict.',
        409
      );
    }
    if (existing.status === 'revoked') {
      throw createServiceError(
        'A certificate for this volunteer and event has been revoked and cannot be re-issued.',
        409
      );
    }
    return {
      issued: false,
      alreadyIssued: true,
      certificate: existing,
      executionMode: 'idempotent_existing',
    };
  }

  const finalCert: ICertificate = createdCertificate;

  await AuditLog.create({
    actorUserId: issuedByNgoId,
    actorRole: 'ngo',
    action: 'CERTIFICATE_ISSUED',
    targetUserId: eligibility.studentUser._id,
    details: {
      certificateId: String(finalCert._id),
      certificateCode: finalCert.certificateCode,
      eventId: String(finalCert.eventId),
      attendanceId: String(finalCert.attendanceId),
      registrationId: String(finalCert.registrationId),
      hoursServed: finalCert.hoursServed,
      creditsEarned: finalCert.creditsEarned,
      signatoryName: finalCert.signatoryName,
      signatoryDesignation: finalCert.signatoryDesignation,
      verificationHash: finalCert.verificationHash,
      executionMode,
    },
    ipAddress: params.ipAddress || '',
  });

  const issuedNotif = await Notification.create({
    recipientUserId: eligibility.studentUser._id,
    title: `Volunteer Certificate Issued: ${finalCert.eventTitle}`,
    message: `Your verified volunteer certificate (${finalCert.certificateCode}) for '${finalCert.eventTitle}' with ${finalCert.ngoName} has been issued (${finalCert.hoursServed} hours, ${finalCert.creditsEarned} credits).`,
    type: 'certificate',
    emailSent: false,
    relatedEntityId: String(finalCert._id),
  });

  await enqueueEmailForExistingNotification({
    recipientUserId: eligibility.studentUser._id,
    notificationId: issuedNotif?._id || null,
    type: 'certificate',
    category: 'transactional',
    priority: 'important',
    eventId: finalCert.eventId,
    title: `Volunteer Certificate Issued: ${finalCert.eventTitle}`,
    message: `Your verified volunteer certificate (${finalCert.certificateCode}) for '${finalCert.eventTitle}' with ${finalCert.ngoName} has been issued (${finalCert.hoursServed} hours, ${finalCert.creditsEarned} credits).`,
    dedupeKey: `cert:issued:${String(finalCert._id)}`,
    deepLink: '/dashboard?tab=certificates',
    badgeText: 'Certificate Ready',
    recipientName: finalCert.studentName,
  });

  return {
    issued: true,
    alreadyIssued: false,
    certificate: finalCert,
    executionMode,
  };
}

export interface RevokeCertificateParams {
  certificateId: mongoose.Types.ObjectId | string;
  revokedByUserId: mongoose.Types.ObjectId | string;
  actorRole: 'ngo' | 'admin';
  reason: string;
  ipAddress?: string;
  trigger?: string;
  session?: mongoose.ClientSession | null;
}

export interface RevokeCertificateResult {
  revoked: boolean;
  alreadyRevoked: boolean;
  certificate: ICertificate;
  executionMode: CertificateExecutionMode;
}

export async function recordCertificateRevocationSideEffects(params: {
  certificate: ICertificate;
  revokedByUserId: string;
  actorRole: 'ngo' | 'admin';
  reason: string;
  executionMode: CertificateExecutionMode;
  ipAddress?: string;
  trigger?: string;
}): Promise<void> {
  const {certificate: finalCert, revokedByUserId, actorRole, reason, executionMode} = params;

  await AuditLog.create({
    actorUserId: revokedByUserId,
    actorRole,
    action: 'CERTIFICATE_REVOKED',
    targetUserId: finalCert.studentUserId,
    details: {
      certificateId: String(finalCert._id),
      certificateCode: finalCert.certificateCode,
      eventId: String(finalCert.eventId),
      reason,
      revokedAt: finalCert.revokedAt,
      automatic: Boolean(params.trigger),
      trigger: params.trigger || null,
      executionMode,
    },
    ipAddress: params.ipAddress || '',
  });

  const revNotif = await Notification.create({
    recipientUserId: finalCert.studentUserId,
    title: `Volunteer Certificate Revoked: ${finalCert.eventTitle}`,
    message: `Your volunteer certificate (${finalCert.certificateCode}) for '${finalCert.eventTitle}' has been revoked. Reason: ${reason}`,
    type: 'certificate',
    emailSent: false,
    relatedEntityId: String(finalCert._id),
  });

  await enqueueEmailForExistingNotification({
    recipientUserId: finalCert.studentUserId,
    notificationId: revNotif?._id || null,
    type: 'certificate',
    category: 'transactional',
    priority: 'important',
    eventId: finalCert.eventId,
    title: `Volunteer Certificate Revoked: ${finalCert.eventTitle}`,
    message: `Your volunteer certificate (${finalCert.certificateCode}) for '${finalCert.eventTitle}' has been revoked. Reason: ${reason}`,
    dedupeKey: `cert:revoked:${String(finalCert._id)}`,
    deepLink: '/dashboard?tab=certificates',
    badgeText: 'Certificate Update',
    recipientName: finalCert.studentName,
  });
}

export async function revokeCertificate(
  params: RevokeCertificateParams
): Promise<RevokeCertificateResult> {
  const certificateId = assertValidObjectId(
    params.certificateId,
    'certificateId'
  );
  const revokedByUserId = assertValidObjectId(
    params.revokedByUserId,
    'revokedByUserId'
  );

  if (params.actorRole !== 'ngo' && params.actorRole !== 'admin') {
    throw createServiceError(
      'Forbidden: only the issuing NGO or an administrator can revoke a certificate.',
      403
    );
  }

  const cleanReason = assertPlainString(params.reason, 'Revocation reason');
  if (cleanReason.length < 5) {
    throw createServiceError(
      'Revocation reason must be at least 5 characters.',
      400
    );
  }
  if (cleanReason.length > 500) {
    throw createServiceError(
      'Revocation reason cannot exceed 500 characters.',
      400
    );
  }

  const findQuery = Certificate.findById(certificateId);
  const certificate = params.session ? await findQuery.session(params.session) : await findQuery;
  if (!certificate) {
    throw createServiceError('Certificate not found.', 404);
  }

  if (
    params.actorRole === 'ngo' &&
    String(certificate.ngoUserId) !== revokedByUserId
  ) {
    throw createServiceError(
      'Forbidden: only the issuing NGO can revoke this certificate.',
      403
    );
  }

  if (certificate.status === 'revoked') {
    return {
      revoked: false,
      alreadyRevoked: true,
      certificate,
      executionMode: 'idempotent_existing',
    };
  }

  let updatedCertificate: ICertificate | null = null;
  const revokedAt = new Date();

  const applyRevokeUpdate = async (session: mongoose.ClientSession | null) => {
    updatedCertificate = await Certificate.findOneAndUpdate(
      {_id: certificate._id, status: 'issued'},
      {
        $set: {
          status: 'revoked',
          revokedAt,
          revokedByUserId,
          revocationReason: cleanReason,
        },
      },
      session ? {new: true, session} : {new: true}
    );
  };

  let executionMode: CertificateExecutionMode;
  if (params.session !== undefined) {
    await applyRevokeUpdate(params.session);
    executionMode = params.session ? 'transaction' : 'recoverable_fallback';
  } else {
    executionMode = await runOptionalTransaction(applyRevokeUpdate);
  }

  if (!updatedCertificate) {
    const latestQuery = Certificate.findById(certificate._id);
    const latest = params.session
      ? await latestQuery.session(params.session)
      : await latestQuery;
    if (latest && latest.status === 'revoked') {
      return {
        revoked: false,
        alreadyRevoked: true,
        certificate: latest,
        executionMode: 'idempotent_existing',
      };
    }
    throw createServiceError(
      'Certificate revocation failed due to a concurrent state update.',
      409
    );
  }

  const finalCert: ICertificate = updatedCertificate;

  if (params.session === undefined) {
    await recordCertificateRevocationSideEffects({
      certificate: finalCert,
      revokedByUserId,
      actorRole: params.actorRole,
      reason: cleanReason,
      executionMode,
      ipAddress: params.ipAddress,
      trigger: params.trigger,
    });
  }

  return {
    revoked: true,
    alreadyRevoked: false,
    certificate: finalCert,
    executionMode,
  };
}

export async function revokeIssuedCertificateForReversalInSession(params: {
  eventId: mongoose.Types.ObjectId | string;
  studentUserId: mongoose.Types.ObjectId | string;
  revokedByNgoId: mongoose.Types.ObjectId | string;
  reason: string;
  session: mongoose.ClientSession | null;
}): Promise<{
  revokedCertificate: ICertificate | null;
  wasRevokedNow: boolean;
  reason: string;
}> {
  const cleanSuffix = assertPlainString(params.reason, 'Revocation reason');
  const prefix = 'Automatic revocation due to attendance/credit reversal: ';
  const combinedReason = `${prefix}${cleanSuffix}`.slice(0, 500);

  const findCertQuery = Certificate.findOne({
    eventId: params.eventId,
    studentUserId: params.studentUserId,
  });
  const existing = params.session
    ? await findCertQuery.session(params.session)
    : await findCertQuery;

  if (!existing || existing.status !== 'issued') {
    return {
      revokedCertificate: null,
      wasRevokedNow: false,
      reason: combinedReason,
    };
  }

  const res = await revokeCertificate({
    certificateId: existing._id,
    revokedByUserId: params.revokedByNgoId,
    actorRole: 'ngo',
    reason: combinedReason,
    trigger: 'attendance_or_credit_reversal',
    session: params.session,
  });

  return {
    revokedCertificate: res.certificate,
    wasRevokedNow: res.revoked,
    reason: combinedReason,
  };
}

export type CertificateVerificationStatus =
  | 'valid'
  | 'revoked'
  | 'not_found'
  | 'tampered';

export interface PublicCertificateSummary {
  certificateCode: string;
  status: CertificateStatus;
  studentName: string;
  studentPlatformId: string;
  ngoName: string;
  ngoPlatformId: string;
  signatoryName: string;
  signatoryDesignation: string;
  eventTitle: string;
  eventStartDate: Date;
  eventEndDate: Date;
  hoursServed: number;
  creditsEarned: number;
  issuedAt: Date;
  revokedAt?: Date | null;
  revocationReason?: string;
}

export interface CertificateVerificationResult {
  valid: boolean;
  status: CertificateVerificationStatus;
  integrityVerified: boolean;
  message: string;
  certificate: PublicCertificateSummary | null;
}

export async function verifyCertificateByCode(
  certificateCode: string
): Promise<CertificateVerificationResult> {
  if (typeof certificateCode !== 'string' || !certificateCode.trim()) {
    throw createServiceError('Certificate code is required.', 400);
  }

  const cleanCode = certificateCode.trim().toUpperCase();
  const certificate = await Certificate.findOne({certificateCode: cleanCode});

  if (!certificate) {
    return {
      valid: false,
      status: 'not_found',
      integrityVerified: false,
      message: 'No certificate was found matching the provided certificate code.',
      certificate: null,
    };
  }

  const integrityVerified = verifyCertificateHashIntegrity(certificate);
  if (!integrityVerified) {
    return {
      valid: false,
      status: 'tampered',
      integrityVerified: false,
      message:
        'Certificate authenticity verification failed because stored details do not match the cryptographic signature.',
      certificate: null,
    };
  }

  const publicSummary: PublicCertificateSummary = {
    certificateCode: certificate.certificateCode,
    status: certificate.status,
    studentName: certificate.studentName,
    studentPlatformId: certificate.studentPlatformId || '',
    ngoName: certificate.ngoName,
    ngoPlatformId: certificate.ngoPlatformId || '',
    signatoryName: certificate.signatoryName || '',
    signatoryDesignation: certificate.signatoryDesignation || '',
    eventTitle: certificate.eventTitle,
    eventStartDate: certificate.eventStartDate,
    eventEndDate: certificate.eventEndDate,
    hoursServed: certificate.hoursServed,
    creditsEarned: certificate.creditsEarned,
    issuedAt: certificate.issuedAt,
    ...(certificate.status === 'revoked'
      ? {
          revokedAt: certificate.revokedAt || null,
          revocationReason: certificate.revocationReason || '',
        }
      : {}),
  };

  if (certificate.status === 'revoked') {
    return {
      valid: false,
      status: 'revoked',
      integrityVerified: true,
      message:
        'This certificate was issued authentically but has since been revoked.',
      certificate: publicSummary,
    };
  }

  return {
    valid: true,
    status: 'valid',
    integrityVerified: true,
    message: 'Certificate is authentic and valid.',
    certificate: publicSummary,
  };
}
