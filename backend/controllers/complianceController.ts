import type {Response} from 'express';
import mongoose from 'mongoose';
import {
  deletePrivateCloudinaryAsset,
  isCloudinaryConfigured,
  uploadPrivateBufferToCloudinary,
} from '../config/cloudinary.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {NgoProfile, type NgoDocType} from '../models/NgoProfile.ts';
import {StudentProfile, type StudentDocType} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {
  DEFAULT_COMPLIANCE_GRACE_DAYS,
  evaluateUserCompliance,
  getUserComplianceSnapshot,
  runExistingUserComplianceScan,
} from '../services/complianceService.ts';
import {validateVerificationDocumentFiles} from '../utils/fileSignatures.ts';
import {
  NGO_IDENTITY_DOC_TYPES,
  NGO_REGISTRATION_DOC_TYPES,
  STUDENT_ACADEMIC_DOC_TYPES,
  STUDENT_IDENTITY_DOC_TYPES,
  detectUnmaskedAadhaarInUpload,
  validateIdentityMetadataInput,
  validateNoRawAadhaarInFields,
} from '../utils/requiredDocuments.ts';
import {optionalPlainString} from '../utils/sanitize.ts';

function extractNamedFiles(req: AuthenticatedRequest): Record<string, Express.Multer.File[]> {
  if (Array.isArray(req.files)) {
    return {documents: req.files};
  }
  if (req.files && typeof req.files === 'object') {
    return req.files as Record<string, Express.Multer.File[]>;
  }
  return {};
}

function parseBool(value: unknown): boolean {
  const s = String(value ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'on';
}

export async function getMyComplianceStatus(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const snapshot = await getUserComplianceSnapshot(String(req.authUser!._id));
  if (!snapshot) {
    res.status(404).json({success: false, error: 'Account not found.'});
    return;
  }
  res.status(200).json({
    success: true,
    uniquePlatformId: snapshot.user.uniquePlatformId || null,
    role: snapshot.user.role,
    compliance: snapshot.evaluation,
    history: (snapshot.user.compliance?.history || []).slice(-15).reverse(),
  });
}

export async function submitComplianceUpdate(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const authUser = req.authUser!;
  if (authUser.role !== 'student' && authUser.role !== 'ngo') {
    res.status(403).json({
      success: false,
      error: 'Compliance submission is only applicable to Student and NGO accounts.',
    });
    return;
  }

  const user = await User.findById(authUser._id);
  if (!user) {
    res.status(404).json({success: false, error: 'Account not found.'});
    return;
  }

  const namedFiles = extractNamedFiles(req);
  const allUploadedRaw = [
    ...(namedFiles.academicProof || []),
    ...(namedFiles.registrationProof || []),
    ...(namedFiles.identityProof || []),
    ...(namedFiles.signingAuthorityProof || []),
  ];

  if (allUploadedRaw.length > 0 && !isCloudinaryConfigured()) {
    res.status(503).json({
      success: false,
      error: 'Private document storage is not configured on the server.',
    });
    return;
  }

  if (allUploadedRaw.length > 0) {
    validateVerificationDocumentFiles(allUploadedRaw);
    for (const file of allUploadedRaw) {
      const scan = detectUnmaskedAadhaarInUpload(file);
      if (scan.rejected) {
        res.status(400).json({
          success: false,
          code: 'UNMASKED_AADHAAR_REJECTED',
          error: scan.reason,
        });
        return;
      }
    }
  }

  const now = new Date();
  const declarationAcceptedInput = parseBool(req.body?.declarationAccepted);
  const identityConsentInput = parseBool(req.body?.identityConsent);
  const maskedAadhaarConfirmed = parseBool(req.body?.maskedAadhaarConfirmed);
  const identityFiles = namedFiles.identityProof || [];
  const rawIdentityDocType = optionalPlainString(req.body?.identityDocType) || 'masked_aadhaar';

  if (identityFiles.length > 0) {
    const validIdType =
      rawIdentityDocType === 'alternative_identity_proof'
        ? 'alternative_identity_proof'
        : 'masked_aadhaar';
    const metaCheck = validateIdentityMetadataInput({
      role: user.role === 'ngo' ? 'ngo' : 'student',
      identityDocType: validIdType,
      consentGiven: identityConsentInput || Boolean(user.identityVerification?.consentGiven),
      maskedAadhaarConfirmed,
      maskedLast4Raw: optionalPlainString(req.body?.maskedLast4),
      alternativeReasonRaw: optionalPlainString(req.body?.alternativeIdentityReason),
      providerReferenceRaw: optionalPlainString(req.body?.identityProviderReference),
    });
    if (!metaCheck.ok) {
      res.status(400).json({
        success: false,
        code: metaCheck.code,
        error: metaCheck.error,
      });
      return;
    }

    user.identityVerification = {
      method: metaCheck.method,
      status: 'pending',
      consentGiven: true,
      consentAt: now,
      maskedLast4: metaCheck.maskedLast4,
      providerReference: metaCheck.providerReference,
      verifiedAt: null,
      verifiedByAdminId: null,
      notes: metaCheck.notes,
    };
  } else if (identityConsentInput && !user.identityVerification?.consentGiven) {
    user.identityVerification = {
      method: user.identityVerification?.method || 'masked_document',
      status: user.identityVerification?.status || 'pending',
      consentGiven: true,
      consentAt: now,
      maskedLast4: user.identityVerification?.maskedLast4 || '',
      providerReference: user.identityVerification?.providerReference || '',
      notes: user.identityVerification?.notes || 'Consent recorded during compliance update.',
    };
  }

  const uploadedAssets: Array<{publicId: string; resourceType: string}> = [];

  try {
    let updatedProfileDoc: Record<string, unknown> | null = null;

    if (user.role === 'student') {
      const profile = await StudentProfile.findOne({userId: user._id});
      if (!profile) {
        res.status(404).json({success: false, error: 'Student profile not found.'});
        return;
      }

      const rawAcademicDocType = (optionalPlainString(req.body?.academicDocType) ||
        'college_id_card') as StudentDocType;
      const academicDocType: StudentDocType = STUDENT_ACADEMIC_DOC_TYPES.has(rawAcademicDocType)
        ? rawAcademicDocType
        : 'college_id_card';
      const idDocType: StudentDocType = STUDENT_IDENTITY_DOC_TYPES.has(
        rawIdentityDocType as StudentDocType
      )
        ? (rawIdentityDocType as StudentDocType)
        : 'masked_aadhaar';

      const tagged: Array<{file: Express.Multer.File; docType: StudentDocType}> = [
        ...(namedFiles.academicProof || []).map((file) => ({file, docType: academicDocType})),
        ...identityFiles.map((file) => ({file, docType: idDocType})),
      ];

      for (const item of tagged) {
        const uploaded = await uploadPrivateBufferToCloudinary(
          item.file.buffer,
          'volunteerly/private-docs/students',
          item.file.originalname
        );
        uploadedAssets.push({publicId: uploaded.publicId, resourceType: uploaded.resourceType});
        profile.documents.push({
          _id: new mongoose.Types.ObjectId(),
          docType: item.docType,
          cloudinaryPublicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          format: uploaded.format,
          bytes: uploaded.bytes,
          accessMode: 'authenticated',
          originalName: item.file.originalname,
          mimeType: item.file.mimetype,
          uploadedAt: now,
          verificationStatus: 'pending',
          reviewNote: '',
        });
        if (STUDENT_ACADEMIC_DOC_TYPES.has(item.docType)) {
          profile.collegeVerificationStatus = 'pending';
          profile.collegeVerifiedAt = null;
        }
      }

      await profile.save();
      updatedProfileDoc = profile.toObject() as unknown as Record<string, unknown>;
    } else {
      const profile = await NgoProfile.findOne({userId: user._id});
      if (!profile) {
        res.status(404).json({success: false, error: 'NGO profile not found.'});
        return;
      }

      // Allow completing missing required NGO organization details only (never modifying immutable status/badges)
      const editableOrgFields: Array<{
        bodyKey: string;
        profileKey:
          | 'contactPersonName'
          | 'contactPhone'
          | 'city'
          | 'address'
          | 'authorizedSignatoryName'
          | 'authorizedSignatoryDesignation';
      }> = [
        {bodyKey: 'contactPersonName', profileKey: 'contactPersonName'},
        {bodyKey: 'contactPhone', profileKey: 'contactPhone'},
        {bodyKey: 'city', profileKey: 'city'},
        {bodyKey: 'address', profileKey: 'address'},
        {bodyKey: 'authorizedSignatoryName', profileKey: 'authorizedSignatoryName'},
        {
          bodyKey: 'authorizedSignatoryDesignation',
          profileKey: 'authorizedSignatoryDesignation',
        },
      ];
      const rawCheck = validateNoRawAadhaarInFields(
        editableOrgFields.map((f) => ({label: f.bodyKey, value: req.body?.[f.bodyKey]}))
      );
      if (!rawCheck.ok) {
        res.status(400).json({success: false, code: 'RAW_AADHAAR_FORBIDDEN', error: rawCheck.error});
        return;
      }
      for (const f of editableOrgFields) {
        const val = optionalPlainString(req.body?.[f.bodyKey]);
        if (val) {
          profile[f.profileKey] = val.slice(0, 200);
        }
      }

      const rawRegDocType = (optionalPlainString(req.body?.registrationDocType) ||
        'registration_certificate') as NgoDocType;
      const regDocType: NgoDocType = NGO_REGISTRATION_DOC_TYPES.has(rawRegDocType)
        ? rawRegDocType
        : 'registration_certificate';
      const idDocType: NgoDocType = NGO_IDENTITY_DOC_TYPES.has(
        rawIdentityDocType as NgoDocType
      )
        ? (rawIdentityDocType as NgoDocType)
        : 'masked_aadhaar';

      const tagged: Array<{file: Express.Multer.File; docType: NgoDocType}> = [
        ...(namedFiles.registrationProof || []).map((file) => ({file, docType: regDocType})),
        ...identityFiles.map((file) => ({file, docType: idDocType})),
        ...(namedFiles.signingAuthorityProof || []).map((file) => ({
          file,
          docType: 'signing_authority_proof' as NgoDocType,
        })),
      ];

      for (const item of tagged) {
        const uploaded = await uploadPrivateBufferToCloudinary(
          item.file.buffer,
          'volunteerly/private-docs/ngos',
          item.file.originalname
        );
        uploadedAssets.push({publicId: uploaded.publicId, resourceType: uploaded.resourceType});
        profile.documents.push({
          _id: new mongoose.Types.ObjectId(),
          docType: item.docType,
          cloudinaryPublicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          format: uploaded.format,
          bytes: uploaded.bytes,
          accessMode: 'authenticated',
          originalName: item.file.originalname,
          mimeType: item.file.mimetype,
          uploadedAt: now,
          verificationStatus: 'pending',
          reviewNote: '',
        });
        if (NGO_REGISTRATION_DOC_TYPES.has(item.docType)) {
          profile.registrationVerificationStatus = 'pending';
          profile.registrationVerifiedAt = null;
        } else if (item.docType === 'signing_authority_proof') {
          profile.signingAuthorityVerificationStatus = 'pending';
          profile.signingAuthorityVerifiedAt = null;
          profile.certificateIssuanceAuthorized = false;
        }
      }

      await profile.save();
      updatedProfileDoc = profile.toObject() as unknown as Record<string, unknown>;
    }

    const declarationAccepted =
      declarationAcceptedInput || Boolean(user.compliance?.declarationAccepted);
    const prevGrace = Number(user.compliance?.gracePeriodDays || DEFAULT_COMPLIANCE_GRACE_DAYS);
    const prevDeadline = user.compliance?.deadlineAt
      ? new Date(user.compliance.deadlineAt)
      : new Date(now.getTime() + prevGrace * 24 * 60 * 60 * 1000);

    user.compliance = {
      required: true,
      status: 'pending_review',
      missingRequirements: [],
      deadlineAt: prevDeadline,
      gracePeriodDays: prevGrace,
      declarationAccepted,
      declarationAcceptedAt: declarationAccepted
        ? user.compliance?.declarationAcceptedAt || now
        : null,
      initialEmailSentAt: user.compliance?.initialEmailSentAt || null,
      lastReminderSentAt: user.compliance?.lastReminderSentAt || null,
      reminderCount: Number(user.compliance?.reminderCount || 0),
      lastCheckedAt: now,
      history: [
        ...(user.compliance?.history || []).slice(-19),
        {
          action: 'COMPLIANCE_EVIDENCE_SUBMITTED',
          note: `Uploaded ${allUploadedRaw.length} document(s). Declaration accepted: ${declarationAccepted ? 'yes' : 'no'}.`,
          actorRole: user.role === 'ngo' ? 'ngo' : 'student',
          at: now,
        },
      ],
    };

    const evaluation = evaluateUserCompliance(user, updatedProfileDoc, now);
    user.compliance.status = evaluation.status;
    user.compliance.missingRequirements = evaluation.missingRequirements;
    user.compliance.required = evaluation.required;

    await user.save();

    await AuditLog.create({
      actorUserId: user._id,
      actorRole: user.role,
      action: 'EXISTING_USER_COMPLIANCE_SUBMITTED',
      targetUserId: user._id,
      details: {
        uniquePlatformId: user.uniquePlatformId || null,
        uploadedDocsCount: allUploadedRaw.length,
        declarationAccepted,
        nextComplianceStatus: evaluation.status,
        remainingMissingCount: evaluation.missingRequirements.length,
      },
      ipAddress: req.ip || '',
    }).catch(() => undefined);

    res.status(200).json({
      success: true,
      message:
        evaluation.missingRequirements.length === 0
          ? 'Compliance evidence submitted. Your updated documents are now pending administrator review (never auto-approved).'
          : `Saved your update. Still missing ${evaluation.missingRequirements.length} requirement(s).`,
      compliance: evaluation,
    });
  } catch (err) {
    for (const asset of uploadedAssets) {
      await deletePrivateCloudinaryAsset(asset.publicId, asset.resourceType);
    }
    throw err;
  }
}

export async function adminRunComplianceScan(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  // Default to dryRun=true so development checks never dispatch unexpected bulk emails
  const dryRun = req.body?.dryRun !== false;
  const gracePeriodDays = req.body?.gracePeriodDays
    ? Number(req.body.gracePeriodDays)
    : DEFAULT_COMPLIANCE_GRACE_DAYS;
  const reminderIntervalDays = req.body?.reminderIntervalDays
    ? Number(req.body.reminderIntervalDays)
    : 7;

  const summary = await runExistingUserComplianceScan({
    dryRun,
    gracePeriodDays,
    reminderIntervalDays,
    actorUserId: String(req.authUser!._id),
  });

  res.status(200).json({
    success: true,
    message: dryRun
      ? `Compliance preview scanned ${summary.scanned} account(s). No emails were queued (dry run).`
      : `Compliance scan processed ${summary.scanned} account(s). Queued ${summary.emailsQueued} notification(s).`,
    summary,
  });
}
