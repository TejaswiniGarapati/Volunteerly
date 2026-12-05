import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {
  Certificate,
  type CertificateStatus,
  type ICertificate,
} from '../models/Certificate.ts';
import {Event, type IEvent} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {
  Registration,
  type IRegistration,
  type RegistrationStatus,
} from '../models/Registration.ts';
import {generateCertificatePdfById} from '../services/certificatePdfService.ts';
import {
  checkBatchCertificateEligibilityForEvent,
  issueCertificate,
  revokeCertificate,
  verifyCertificateByCode,
} from '../services/certificateService.ts';
import {APPROVED_REGISTRATION_STATUSES} from '../utils/eventLifecycle.ts';
import {assertPlainString, optionalPlainString} from '../utils/sanitize.ts';

function createHttpError(
  message: string,
  statusCode: number
): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

function assertValidObjectIdParam(value: unknown, label: string): string {
  const raw = typeof value === 'string' ? value.trim() : String(value || '');
  if (!raw || !mongoose.isValidObjectId(raw)) {
    throw createHttpError(`Invalid ${label}.`, 400);
  }
  return raw;
}

function parsePaginationParams(query: Record<string, unknown> | undefined) {
  const pageRaw = Number(query?.page);
  const limitRaw = Number(query?.limit);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
  const limit =
    Number.isFinite(limitRaw) && limitRaw >= 1
      ? Math.min(Math.floor(limitRaw), 100)
      : 20;
  return {page, limit, skip: (page - 1) * limit};
}

async function loadOwnedEvent(
  eventIdParam: unknown,
  ngoUserId: mongoose.Types.ObjectId
): Promise<IEvent> {
  const eventId = assertValidObjectIdParam(eventIdParam, 'event ID');
  const event = await Event.findById(eventId);
  if (!event) {
    throw createHttpError('Event not found.', 404);
  }
  if (String(event.ngoUserId) !== String(ngoUserId)) {
    throw createHttpError('Forbidden: you do not own this event.', 403);
  }
  return event;
}

function serializeCertificate(cert: ICertificate | Record<string, unknown>) {
  const c = cert as Record<string, unknown>;
  return {
    id: String(c._id),
    _id: String(c._id),
    certificateCode: String(c.certificateCode || ''),
    eventId: String(c.eventId),
    studentUserId: String(c.studentUserId),
    ngoUserId: String(c.ngoUserId),
    issuedByUserId: c.issuedByUserId ? String(c.issuedByUserId) : null,
    attendanceId: String(c.attendanceId),
    registrationId: String(c.registrationId),
    studentPlatformId: String(c.studentPlatformId || ''),
    ngoPlatformId: String(c.ngoPlatformId || ''),
    studentName: String(c.studentName || ''),
    ngoName: String(c.ngoName || ''),
    signatoryName: String(c.signatoryName || ''),
    signatoryDesignation: String(c.signatoryDesignation || ''),
    eventTitle: String(c.eventTitle || ''),
    eventStartDate: c.eventStartDate,
    eventEndDate: c.eventEndDate,
    hoursServed: Number(c.hoursServed || 0),
    creditsEarned: Number(c.creditsEarned || 0),
    issuedAt: c.issuedAt,
    status: (c.status as CertificateStatus) || 'issued',
    revokedAt: c.revokedAt || null,
    revocationReason: String(c.revocationReason || ''),
    createdAt: c.createdAt,
  };
}

// ============================================================================
// NGO Certificate Endpoints (/api/ngo/...)
// ============================================================================

export async function listNgoEventCertificates(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);
  const statusFilter = optionalPlainString(req.query?.status);
  const {page, limit, skip} = parsePaginationParams(
    req.query as Record<string, unknown> | undefined
  );

  const filter: Record<string, unknown> = {eventId: event._id};
  if (statusFilter) {
    if (statusFilter !== 'issued' && statusFilter !== 'revoked') {
      throw createHttpError(
        'Certificate status filter must be issued or revoked.',
        400
      );
    }
    filter.status = statusFilter;
  }

  const [certificates, filteredTotal, issuedCount, revokedCount] =
    await Promise.all([
      Certificate.find(filter)
        .sort({issuedAt: -1})
        .skip(skip)
        .limit(limit)
        .lean(),
      Certificate.countDocuments(filter),
      Certificate.countDocuments({eventId: event._id, status: 'issued'}),
      Certificate.countDocuments({eventId: event._id, status: 'revoked'}),
    ]);

  const serialized = certificates.map(serializeCertificate);

  res.status(200).json({
    success: true,
    event: {
      id: String(event._id),
      title: event.title,
      status: event.status,
      startDate: event.startDate,
      endDate: event.endDate,
    },
    summary: {
      total: issuedCount + revokedCount,
      issuedCount,
      revokedCount,
    },
    pagination: {
      page,
      limit,
      total: filteredTotal,
      totalPages: Math.max(1, Math.ceil(filteredTotal / limit)),
    },
    certificates: serialized,
  });
}

export async function previewNgoEventCertificateEligibility(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);

  const registrations = await Registration.find({
    eventId: event._id,
    status: {
      $in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[],
    },
  })
    .sort({registeredAt: 1})
    .lean();

  const ngoProfile = await NgoProfile.findOne({userId: ngoUser._id}).lean();
  const signatoryName = String(ngoProfile?.authorizedSignatoryName || '').trim();
  const signatoryDesignation = String(
    ngoProfile?.authorizedSignatoryDesignation || ''
  ).trim();
  const certificateIssuanceAuthorized =
    ngoProfile?.certificateIssuanceAuthorized !== false;
  const signatoryConfigured = Boolean(signatoryName && signatoryDesignation);

  const eligibilities = await checkBatchCertificateEligibilityForEvent({
    event,
    registrations: registrations as unknown as IRegistration[],
  });

  const participants = eligibilities.map((eligibility) => {
    const reg = eligibility.registration!;
    const existing = eligibility.existingCertificate;
    return {
      studentUserId: String(reg.studentUserId),
      studentName: eligibility.studentProfile?.fullName || '',
      studentPlatformId: eligibility.studentUser?.uniquePlatformId || '',
      registrationId: String(reg._id),
      registrationStatus: reg.status,
      attendanceStatus: eligibility.attendance?.status || null,
      attendanceVerificationStatus:
        eligibility.attendance?.verificationStatus || null,
      hoursServed: eligibility.hoursServed,
      netCredits: eligibility.netCredits,
      eligible: Boolean(eligibility.eligible && !existing),
      alreadyIssued: existing?.status === 'issued',
      revoked: existing?.status === 'revoked',
      reason: existing
        ? existing.status === 'revoked'
          ? 'Certificate has been revoked and cannot be re-issued.'
          : `Certificate already issued (${existing.certificateCode}).`
        : eligibility.reason,
      certificate: existing ? serializeCertificate(existing) : null,
    };
  });

  const alreadyIssuedCount = participants.filter((p) => p.alreadyIssued).length;
  const revokedCount = participants.filter((p) => p.revoked).length;
  const eligibleCount = participants.filter((p) => p.eligible).length;
  const ineligibleCount = participants.filter(
    (p) => !p.eligible && !p.alreadyIssued && !p.revoked
  ).length;

  res.status(200).json({
    success: true,
    event: {
      id: String(event._id),
      title: event.title,
      status: event.status,
      startDate: event.startDate,
      endDate: event.endDate,
    },
    ngoAuthorization: {
      certificateIssuanceAuthorized,
      signatoryConfigured,
      authorizedSignatoryName: signatoryName,
      authorizedSignatoryDesignation: signatoryDesignation,
    },
    summary: {
      totalApprovedVolunteers: participants.length,
      eligibleCount,
      alreadyIssuedCount,
      revokedCount,
      ineligibleCount,
    },
    participants,
  });
}

export async function issueNgoCertificate(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);

  const body = (req.body || {}) as Record<string, unknown>;
  const rawStudentId = assertPlainString(body.studentUserId, 'studentUserId');
  const studentUserId = assertValidObjectIdParam(rawStudentId, 'studentUserId');

  // Strictly ignore any client-supplied certificate snapshot details.
  const result = await issueCertificate({
    eventId: event._id,
    studentUserId,
    issuedByNgoId: ngoUser._id,
    ipAddress: req.ip || '',
  });

  res.status(result.issued ? 201 : 200).json({
    success: true,
    issued: result.issued,
    alreadyIssued: result.alreadyIssued,
    message: result.alreadyIssued
      ? 'Certificate was already issued for this volunteer and event.'
      : 'Volunteer certificate issued successfully.',
    certificate: serializeCertificate(result.certificate),
  });
}

export async function bulkIssueNgoEventCertificates(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEvent(req.params.eventId, ngoUser._id);

  if (event.status !== 'completed') {
    throw createHttpError(
      `Certificates can only be issued after the event is marked as 'completed' (current status: '${event.status}').`,
      400
    );
  }

  const ngoProfile = await NgoProfile.findOne({userId: ngoUser._id}).lean();
  if (!ngoProfile) {
    throw createHttpError('Organizing NGO profile not found.', 404);
  }
  if (ngoProfile.certificateIssuanceAuthorized === false) {
    throw createHttpError(
      'Certificate issuance authorization is currently suspended or disabled for this NGO.',
      403
    );
  }
  if (
    !String(ngoProfile.authorizedSignatoryName || '').trim() ||
    !String(ngoProfile.authorizedSignatoryDesignation || '').trim()
  ) {
    throw createHttpError(
      'Approved organizing NGO must configure an authorized signatory name and designation before issuing certificates.',
      400
    );
  }

  const body = (req.body || {}) as Record<string, unknown>;
  let targetStudentIdsSet: Set<string> | null = null;
  if (body.studentUserIds !== undefined) {
    if (!Array.isArray(body.studentUserIds)) {
      throw createHttpError('studentUserIds must be an array of user IDs.', 400);
    }
    const cleanIds = body.studentUserIds.map((id) =>
      assertValidObjectIdParam(id, 'studentUserId')
    );
    if (cleanIds.length > 0) {
      targetStudentIdsSet = new Set(cleanIds);
    }
  }

  const registrations = await Registration.find({
    eventId: event._id,
    status: {
      $in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[],
    },
  })
    .sort({registeredAt: 1})
    .lean();

  const filteredRegistrations = targetStudentIdsSet
    ? registrations.filter((reg) =>
        targetStudentIdsSet!.has(String(reg.studentUserId))
      )
    : registrations;

  const results: Array<{
    studentUserId: string;
    studentName: string;
    outcome: 'issued' | 'already_issued' | 'ineligible' | 'skipped_revoked';
    reason: string;
    certificate: ReturnType<typeof serializeCertificate> | null;
  }> = [];

  let issuedCount = 0;
  let alreadyIssuedCount = 0;
  let ineligibleCount = 0;
  let skippedCount = 0;

  const batchEligibilities = await checkBatchCertificateEligibilityForEvent({
    event,
    registrations: filteredRegistrations as unknown as IRegistration[],
  });

  for (const eligibility of batchEligibilities) {
    const reg = eligibility.registration!;
    const studentName = eligibility.studentProfile?.fullName || '';

    if (eligibility.existingCertificate) {
      if (eligibility.existingCertificate.status === 'revoked') {
        skippedCount += 1;
        results.push({
          studentUserId: String(reg.studentUserId),
          studentName,
          outcome: 'skipped_revoked',
          reason: 'Certificate was previously revoked and cannot be re-issued.',
          certificate: serializeCertificate(eligibility.existingCertificate),
        });
      } else {
        alreadyIssuedCount += 1;
        results.push({
          studentUserId: String(reg.studentUserId),
          studentName,
          outcome: 'already_issued',
          reason: `Certificate already issued (${eligibility.existingCertificate.certificateCode}).`,
          certificate: serializeCertificate(eligibility.existingCertificate),
        });
      }
      continue;
    }

    if (!eligibility.eligible) {
      ineligibleCount += 1;
      results.push({
        studentUserId: String(reg.studentUserId),
        studentName,
        outcome: 'ineligible',
        reason: eligibility.reason,
        certificate: null,
      });
      continue;
    }

    const issueRes = await issueCertificate({
      eventId: event._id,
      studentUserId: reg.studentUserId,
      issuedByNgoId: ngoUser._id,
      ipAddress: req.ip || '',
      precomputedEligibility: eligibility,
    });

    if (issueRes.issued) {
      issuedCount += 1;
      results.push({
        studentUserId: String(reg.studentUserId),
        studentName,
        outcome: 'issued',
        reason: 'Certificate issued.',
        certificate: serializeCertificate(issueRes.certificate),
      });
    } else {
      alreadyIssuedCount += 1;
      results.push({
        studentUserId: String(reg.studentUserId),
        studentName,
        outcome: 'already_issued',
        reason: `Certificate already issued (${issueRes.certificate.certificateCode}).`,
        certificate: serializeCertificate(issueRes.certificate),
      });
    }
  }

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'CERTIFICATES_BULK_ISSUED',
    targetUserId: null,
    details: {
      eventId: String(event._id),
      totalEvaluated: filteredRegistrations.length,
      issuedCount,
      alreadyIssuedCount,
      ineligibleCount,
      skippedCount,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    event: {
      id: String(event._id),
      title: event.title,
      status: event.status,
    },
    summary: {
      totalEvaluated: filteredRegistrations.length,
      issuedCount,
      alreadyIssuedCount,
      ineligibleCount,
      skippedCount,
    },
    results,
  });
}

export async function revokeNgoCertificate(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const certificateId = assertValidObjectIdParam(
    req.params.certificateId,
    'certificate ID'
  );

  const body = (req.body || {}) as Record<string, unknown>;
  const reason = assertPlainString(body.reason, 'Revocation reason');

  const certificate = await Certificate.findById(certificateId);
  if (!certificate) {
    throw createHttpError('Certificate not found.', 404);
  }

  const event = await Event.findById(certificate.eventId);
  if (
    String(certificate.ngoUserId) !== String(ngoUser._id) ||
    (event && String(event.ngoUserId) !== String(ngoUser._id))
  ) {
    throw createHttpError(
      'Forbidden: only the organizing NGO can revoke this certificate.',
      403
    );
  }

  const result = await revokeCertificate({
    certificateId: certificate._id,
    revokedByUserId: ngoUser._id,
    actorRole: 'ngo',
    reason,
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    revoked: result.revoked,
    alreadyRevoked: result.alreadyRevoked,
    message: result.alreadyRevoked
      ? 'Certificate was already revoked.'
      : 'Certificate revoked successfully.',
    certificate: serializeCertificate(result.certificate),
  });
}

export async function downloadNgoCertificatePdf(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const certificateId = assertValidObjectIdParam(
    req.params.certificateId,
    'certificate ID'
  );

  const certificate = await Certificate.findById(certificateId);
  if (!certificate) {
    throw createHttpError('Certificate not found.', 404);
  }

  const event = await Event.findById(certificate.eventId);
  if (
    String(certificate.ngoUserId) !== String(ngoUser._id) ||
    (event && String(event.ngoUserId) !== String(ngoUser._id))
  ) {
    throw createHttpError(
      'Forbidden: only the organizing NGO can download this certificate.',
      403
    );
  }

  const pdf = await generateCertificatePdfById(certificate._id);

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'CERTIFICATE_PDF_DOWNLOADED',
    targetUserId: certificate.studentUserId,
    details: {
      certificateId: String(certificate._id),
      certificateCode: certificate.certificateCode,
      eventId: String(certificate.eventId),
    },
    ipAddress: req.ip || '',
  });

  res.set(pdf.headers);
  res.status(200).send(Buffer.from(pdf.buffer));
}

// ============================================================================
// Student Certificate Endpoints (/api/student/...)
// ============================================================================

export async function listStudentCertificates(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const statusFilter = optionalPlainString(req.query?.status);
  const {page, limit, skip} = parsePaginationParams(
    req.query as Record<string, unknown> | undefined
  );

  const filter: Record<string, unknown> = {studentUserId: studentUser._id};
  if (statusFilter) {
    if (statusFilter !== 'issued' && statusFilter !== 'revoked') {
      throw createHttpError(
        'Certificate status filter must be issued or revoked.',
        400
      );
    }
    filter.status = statusFilter;
  }

  const [certificates, total] = await Promise.all([
    Certificate.find(filter)
      .sort({issuedAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
    Certificate.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    total,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    certificates: certificates.map(serializeCertificate),
  });
}

export async function downloadStudentCertificatePdf(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const studentUser = req.authUser!;
  const certificateId = assertValidObjectIdParam(
    req.params.certificateId,
    'certificate ID'
  );

  const certificate = await Certificate.findById(certificateId);
  if (!certificate) {
    throw createHttpError('Certificate not found.', 404);
  }

  if (String(certificate.studentUserId) !== String(studentUser._id)) {
    throw createHttpError(
      'Forbidden: you can only download your own certificates.',
      403
    );
  }

  const pdf = await generateCertificatePdfById(certificate._id);

  await AuditLog.create({
    actorUserId: studentUser._id,
    actorRole: 'student',
    action: 'CERTIFICATE_PDF_DOWNLOADED',
    targetUserId: studentUser._id,
    details: {
      certificateId: String(certificate._id),
      certificateCode: certificate.certificateCode,
      eventId: String(certificate.eventId),
    },
    ipAddress: req.ip || '',
  });

  res.set(pdf.headers);
  res.status(200).send(Buffer.from(pdf.buffer));
}

// ============================================================================
// Public Certificate Verification Endpoint (/api/certificates/verify/:certificateCode)
// ============================================================================

export async function verifyPublicCertificate(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const rawCode = optionalPlainString(req.params.certificateCode);
  if (!rawCode) {
    throw createHttpError('Certificate code is required.', 400);
  }

  const result = await verifyCertificateByCode(rawCode);

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const httpStatus =
    result.status === 'not_found'
      ? 404
      : result.status === 'tampered'
        ? 422
        : 200;

  res.status(httpStatus).json({
    success: result.status === 'valid' || result.status === 'revoked',
    valid: result.valid,
    status: result.status,
    integrityVerified: result.integrityVerified,
    message: result.message,
    certificate: result.certificate,
  });
}
