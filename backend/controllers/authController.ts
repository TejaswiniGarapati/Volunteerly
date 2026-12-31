import bcrypt from 'bcryptjs';
import type {Request, Response} from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import {
  deletePrivateCloudinaryAsset,
  isCloudinaryConfigured,
  uploadPrivateBufferToCloudinary,
} from '../config/cloudinary.ts';
import {env, requireJwtSecret} from '../config/env.ts';
import {
  clearSessionCookie,
  extractToken,
  setSessionCookie,
  signSessionToken,
  type AuthTokenPayload,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {
  NgoProfile,
  type INgoAdditionalRegistrations,
  type NgoDocType,
  type NgoOrganizationType,
} from '../models/NgoProfile.ts';
import {
  StudentProfile,
  type StudentDocType,
} from '../models/StudentProfile.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {User, type IUser} from '../models/User.ts';
import {
  computeEducationClassification,
  validateGraduationInput,
} from '../utils/graduationClassification.ts';
import {
  validateMandatoryStudentSectorsInput,
  validateTeachingPreferencesInput,
} from '../utils/volunteeringSectors.ts';
import {
  getProfileCompletionStatus,
  validateWeeklyAvailabilityInput,
} from '../utils/volunteerAvailability.ts';
import {VerificationLog} from '../models/VerificationLog.ts';
import {
  hashOpaqueToken,
  timingSafeCompare,
  validatePasswordStrength,
} from '../utils/credentials.ts';
import {runAutomatedNgoChecks} from '../utils/ngoValidation.ts';
import {isValidIndianCin} from '../services/mcaRegistryService.ts';
import {isValidFcraNumber} from '../services/verification/fcraRegistryService.ts';
import {isValidDarpanId} from '../services/verification/ngoDarpanService.ts';
import {runMultiSourceNgoVerification} from '../services/verification/verificationOrchestrator.ts';
import {buildVerificationLogDocument} from '../utils/verificationPolicy.ts';
import {validateVerificationDocumentFiles} from '../utils/fileSignatures.ts';
import {
  NGO_IDENTITY_DOC_TYPES,
  NGO_REGISTRATION_DOC_TYPES,
  STUDENT_ACADEMIC_DOC_TYPES,
  STUDENT_IDENTITY_DOC_TYPES,
  detectUnmaskedAadhaarInUpload,
  evaluateNgoDocumentChecklist,
  evaluateStudentDocumentChecklist,
  validateIdentityMetadataInput,
  validateNoRawAadhaarInFields,
} from '../utils/requiredDocuments.ts';
import {assertPlainString, optionalPlainString} from '../utils/sanitize.ts';

const STUDENT_DOC_TYPES = new Set<StudentDocType>([
  'college_id_card',
  'bonafide_certificate',
  'letter_of_conduct',
  'masked_aadhaar',
  'alternative_identity_proof',
  'additional_proof',
]);

const NGO_DOC_TYPES = new Set<NgoDocType>([
  'registration_certificate',
  'tax_exemption_doc',
  'trust_deed',
  'darpan_certificate',
  'fcra_certificate',
  'masked_aadhaar',
  'alternative_identity_proof',
  'signing_authority_proof',
  'additional_proof',
]);

function extractNamedFiles(req: Request): Record<string, Express.Multer.File[]> {
  if (Array.isArray(req.files)) {
    return {documents: req.files};
  }
  if (req.files && typeof req.files === 'object') {
    return req.files as Record<string, Express.Multer.File[]>;
  }
  return {};
}

function parseBoolField(value: unknown): boolean {
  const s = String(value ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'on';
}

const NGO_ORG_TYPES = new Set<NgoOrganizationType>([
  'Section 8 Company',
  'Registered Society',
  'Registered Trust',
  'NGO with NGO Darpan ID',
  'FCRA Registered Association',
  'Trust',
  'Society',
  'Non-Profit Foundation',
  'Community Organization',
  'Other',
]);

function serializeUser(user: IUser) {
  return {
    id: String(user._id),
    email: user.email,
    role: user.role,
    uniquePlatformId: user.uniquePlatformId || null,
    status: user.status,
    mustChangePassword: user.mustChangePassword,
    approvedAt: user.approvedAt || null,
    lastLoginAt: user.lastLoginAt || null,
    profileImage: user.profileImage || null,
    createdAt: user.createdAt,
  };
}

export async function getBootstrapStatus(_req: Request, res: Response): Promise<void> {
  const adminExists = await User.exists({role: 'admin'});
  res.status(200).json({
    success: true,
    adminInitialized: Boolean(adminExists),
    bootstrapKeyConfigured: Boolean(env.adminBootstrapKey),
    jwtSecretConfigured: Boolean(env.jwtSecret && env.jwtSecret.length >= 16),
  });
}

export async function bootstrapAdmin(req: Request, res: Response): Promise<void> {
  requireJwtSecret();

  if (!env.adminBootstrapKey) {
    res.status(503).json({
      success: false,
      error:
        'ADMIN_BOOTSTRAP_KEY is not configured on the server. Set ADMIN_BOOTSTRAP_KEY in server secrets before initializing an administrator.',
    });
    return;
  }

  const bootstrapKey = assertPlainString(req.body?.bootstrapKey, 'Bootstrap key');
  const email = assertPlainString(req.body?.email, 'Administrator email').toLowerCase();
  const password = assertPlainString(req.body?.password, 'Password');

  if (!timingSafeCompare(bootstrapKey, env.adminBootstrapKey)) {
    await AuditLog.create({
      actorRole: 'system',
      action: 'ADMIN_BOOTSTRAP_FAILED_KEY',
      details: {email},
      ipAddress: req.ip || '',
    });
    res.status(403).json({
      success: false,
      error: 'Invalid ADMIN_BOOTSTRAP_KEY.',
    });
    return;
  }

  const strengthError = validatePasswordStrength(password);
  if (strengthError) {
    res.status(400).json({success: false, error: strengthError});
    return;
  }

  const existingAdmin = await User.exists({role: 'admin'});
  if (existingAdmin) {
    res.status(409).json({
      success: false,
      error:
        'Administrator already initialized. One-time bootstrap is permanently locked.',
    });
    return;
  }

  const existingEmail = await User.exists({email});
  if (existingEmail) {
    res.status(409).json({
      success: false,
      error: 'An account with this email already exists.',
    });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);

  try {
    const adminUser = await User.create({
      email,
      role: 'admin',
      uniquePlatformId: 'VOL-ADM-0001',
      status: 'approved',
      passwordHash,
      tempPasswordHash: null,
      tempPasswordExpiresAt: null,
      tempPasswordUsed: true,
      mustChangePassword: false,
      isBootstrapAdmin: true,
      approvedAt: new Date(),
      lastLoginAt: new Date(),
    });

    await AuditLog.create({
      actorUserId: adminUser._id,
      actorRole: 'admin',
      action: 'ADMIN_BOOTSTRAPPED',
      targetUserId: adminUser._id,
      details: {email: adminUser.email, uniquePlatformId: adminUser.uniquePlatformId},
      ipAddress: req.ip || '',
    });

    const token = signSessionToken({
      userId: String(adminUser._id),
      role: 'admin',
      scope: 'full',
      tokenVersion: Number(adminUser.tokenVersion ?? 0),
    });
    setSessionCookie(res, token, 'full');

    res.status(201).json({
      success: true,
      message: 'Initial Administrator initialized successfully.',
      token,
      user: serializeUser(adminUser),
    });
  } catch (err: unknown) {
    const mongoErr = err as {code?: number};
    if (mongoErr?.code === 11000) {
      res.status(409).json({
        success: false,
        error: 'Administrator already initialized.',
      });
      return;
    }
    throw err;
  }
}

export async function registerStudent(req: Request, res: Response): Promise<void> {
  if (!isCloudinaryConfigured()) {
    res.status(503).json({
      success: false,
      error:
        'Cloudinary private document storage is not configured on the server. Student registration requires document upload.',
    });
    return;
  }

  const namedFiles = extractNamedFiles(req);
  const academicFiles = namedFiles.academicProof || [];
  const identityFiles = namedFiles.identityProof || [];
  const legacyFiles = namedFiles.documents || [];

  const rawDocType = assertPlainString(
    req.body?.academicDocType || req.body?.docType || 'college_id_card',
    'Academic proof document type'
  ) as StudentDocType;

  if (!STUDENT_ACADEMIC_DOC_TYPES.has(rawDocType)) {
    res.status(400).json({
      success: false,
      error:
        'Student academic proof type must be college_id_card, bonafide_certificate, or letter_of_conduct.',
    });
    return;
  }

  const rawIdentityDocType = assertPlainString(
    req.body?.identityDocType ||
      (String(req.body?.identityMethod || '').trim().toLowerCase() === 'alternative_review'
        ? 'alternative_identity_proof'
        : 'masked_aadhaar'),
    'Identity document type'
  ) as StudentDocType;

  if (!STUDENT_IDENTITY_DOC_TYPES.has(rawIdentityDocType)) {
    res.status(400).json({
      success: false,
      error:
        'Student identity document type must be masked_aadhaar or alternative_identity_proof.',
    });
    return;
  }

  // Assemble tagged upload list from named fields (with optional legacy fallback check)
  const taggedFiles: Array<{file: Express.Multer.File; docType: StudentDocType}> = [];
  for (const f of academicFiles) {
    taggedFiles.push({file: f, docType: rawDocType});
  }
  for (const f of identityFiles) {
    taggedFiles.push({file: f, docType: rawIdentityDocType});
  }
  if (taggedFiles.length === 0 && legacyFiles.length > 0) {
    // Reject single uncategorized legacy upload because mandatory checklist requires BOTH academic + identity proofs
    for (const f of legacyFiles) {
      taggedFiles.push({file: f, docType: rawDocType});
    }
  }

  const checklistPrecheck = evaluateStudentDocumentChecklist(
    taggedFiles.map((t) => ({docType: t.docType, originalName: t.file.originalname}))
  );
  if (!checklistPrecheck.complete) {
    res.status(400).json({
      success: false,
      code: 'MISSING_REQUIRED_DOCUMENTS',
      missingDocuments: checklistPrecheck.missing,
      error: `Student registration requires all mandatory documents. Missing: ${checklistPrecheck.missing.join('; ')}.`,
    });
    return;
  }

  const allFiles = taggedFiles.map((t) => t.file);
  const validatedFiles = validateVerificationDocumentFiles(allFiles);

  // Reject unmasked Aadhaar numbers in uploaded filenames or PDF text streams
  for (const entry of taggedFiles) {
    const aadhaarScan = detectUnmaskedAadhaarInUpload(entry.file);
    if (aadhaarScan.rejected) {
      res.status(400).json({
        success: false,
        code: 'UNMASKED_AADHAAR_REJECTED',
        error: aadhaarScan.reason,
      });
      return;
    }
  }

  const identityMetaCheck = validateIdentityMetadataInput({
    role: 'student',
    identityDocType: rawIdentityDocType as 'masked_aadhaar' | 'alternative_identity_proof',
    consentGiven: parseBoolField(req.body?.identityConsent),
    maskedAadhaarConfirmed: parseBoolField(req.body?.maskedAadhaarConfirmed),
    maskedLast4Raw: optionalPlainString(req.body?.maskedLast4),
    alternativeReasonRaw: optionalPlainString(req.body?.alternativeIdentityReason),
    providerReferenceRaw: optionalPlainString(req.body?.identityProviderReference),
  });
  if (!identityMetaCheck.ok) {
    res.status(400).json({
      success: false,
      code: identityMetaCheck.code,
      error: identityMetaCheck.error,
    });
    return;
  }

  const fullName = assertPlainString(req.body?.fullName, 'Full name');
  const email = assertPlainString(req.body?.email, 'Email').toLowerCase();
  const phone = assertPlainString(req.body?.phone, 'Phone number');
  const institution = assertPlainString(req.body?.institution, 'College / Institution');
  const department = assertPlainString(req.body?.department, 'Department');
  const yearOfStudy = assertPlainString(req.body?.yearOfStudy, 'Year of study');
  const studentRollNumber = assertPlainString(
    req.body?.studentRollNumber,
    'Official college roll number'
  );

  const skillsRaw = optionalPlainString(req.body?.skills);
  const skills = skillsRaw
    ? skillsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20)
    : [];

  const bio = optionalPlainString(req.body?.bio);

  // Validate graduation month & year (optional during API-compat tests if omitted, required on UI registration)
  const graduationCheck = validateGraduationInput(
    req.body?.graduationMonth,
    req.body?.graduationYear,
    {required: false}
  );
  if (!graduationCheck.ok) {
    res.status(400).json({
      success: false,
      code: 'INVALID_GRADUATION_INFO',
      error: graduationCheck.error,
    });
    return;
  }

  // Parse mandatory multi-select volunteering sectors (1–4 predefined sectors)
  let rawInterestsInput: unknown = req.body?.interestedSectors;
  if (typeof rawInterestsInput === 'string') {
    const trimmed = rawInterestsInput.trim();
    if (!trimmed) {
      rawInterestsInput = [];
    } else if (trimmed.startsWith('[')) {
      try {
        rawInterestsInput = JSON.parse(trimmed);
      } catch {
        res.status(400).json({
          success: false,
          code: 'INVALID_INTERESTED_SECTORS',
          error: 'Volunteering sectors must be a valid list of predefined sectors.',
        });
        return;
      }
    } else {
      rawInterestsInput = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  const interestsCheck = validateMandatoryStudentSectorsInput(
    rawInterestsInput,
    req.body?.sectorOtherDescription,
    {required: true}
  );
  if (!interestsCheck.ok) {
    res.status(400).json({
      success: false,
      code: 'INVALID_INTERESTED_SECTORS',
      error: interestsCheck.error,
    });
    return;
  }

  // Parse Education-specific teaching preferences (mandatory when Education is selected)
  const hasEducationSector = interestsCheck.interests.includes('Education');
  let rawTeachingInput: unknown = req.body?.teachingPreferences;
  if (typeof rawTeachingInput === 'string') {
    const trimmed = rawTeachingInput.trim();
    if (!trimmed) {
      rawTeachingInput = null;
    } else {
      try {
        rawTeachingInput = JSON.parse(trimmed);
      } catch {
        res.status(400).json({
          success: false,
          code: 'INVALID_TEACHING_PREFERENCES',
          error: 'Teaching preferences must be valid JSON.',
        });
        return;
      }
    }
  }
  const teachingCheck = validateTeachingPreferencesInput(rawTeachingInput, {
    required: hasEducationSector,
  });
  if (!teachingCheck.ok) {
    res.status(400).json({
      success: false,
      code: 'INVALID_TEACHING_PREFERENCES',
      error: teachingCheck.error,
    });
    return;
  }

  const rawFieldCheck = validateNoRawAadhaarInFields([
    {label: 'full name', value: fullName},
    {label: 'college roll number', value: studentRollNumber},
    {label: 'skills', value: skillsRaw},
    {label: 'bio', value: bio},
  ]);
  if (!rawFieldCheck.ok) {
    res.status(400).json({success: false, code: 'RAW_AADHAAR_FORBIDDEN', error: rawFieldCheck.error});
    return;
  }

  const existingEmail = await User.exists({email});
  if (existingEmail) {
    res.status(409).json({
      success: false,
      error: 'An account with this email address is already registered.',
    });
    return;
  }

  const institutionNormalized = institution.trim().toLowerCase().replace(/\s+/g, ' ');
  const rollNumberNormalized = studentRollNumber.trim().toUpperCase().replace(/\s+/g, '');

  const duplicateRoll = await StudentProfile.exists({
    institutionNormalized,
    rollNumberNormalized,
  });
  if (duplicateRoll) {
    res.status(409).json({
      success: false,
      error:
        'A student with this official college roll number is already registered for this institution.',
    });
    return;
  }

  const uploadedAssets: Array<{
    docType: StudentDocType;
    publicId: string;
    resourceType: string;
    format: string;
    bytes: number;
    originalName: string;
    mimeType: string;
  }> = [];

  try {
    for (let i = 0; i < taggedFiles.length; i++) {
      const {file, docType} = taggedFiles[i];
      const uploaded = await uploadPrivateBufferToCloudinary(
        file.buffer,
        'volunteerly/private-docs/students',
        file.originalname
      );
      uploadedAssets.push({
        docType,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        format: uploaded.format,
        bytes: uploaded.bytes,
        originalName: file.originalname,
        mimeType: validatedFiles[i]?.canonicalMimeType || file.mimetype,
      });
    }

    const now = new Date();
    const user = await User.create({
      email,
      role: 'student',
      status: 'pending',
      verificationState: 'pending',
      mustChangePassword: true,
      tempPasswordUsed: false,
      isBootstrapAdmin: false,
      identityVerification: {
        method: identityMetaCheck.method,
        status: 'pending',
        consentGiven: true,
        consentAt: now,
        maskedLast4: identityMetaCheck.maskedLast4,
        providerReference: identityMetaCheck.providerReference,
        notes: identityMetaCheck.notes,
      },
    });

    try {
      const computedClassification = computeEducationClassification(
        graduationCheck.graduationMonth,
        graduationCheck.graduationYear,
        now,
        env.platformTimezone
      );

      const profile = await StudentProfile.create({
        userId: user._id,
        fullName,
        phone,
        institution,
        institutionNormalized,
        department,
        yearOfStudy,
        studentRollNumber,
        rollNumberNormalized,
        skills,
        bio,
        graduationMonth: graduationCheck.graduationMonth,
        graduationYear: graduationCheck.graduationYear,
        educationClassification: computedClassification,
        classificationUpdatedAt: now,
        graduationReviewStatus: 'none',
        graduationChangeHistory:
          graduationCheck.graduationMonth && graduationCheck.graduationYear
            ? [
                {
                  previousMonth: null,
                  previousYear: null,
                  newMonth: graduationCheck.graduationMonth,
                  newYear: graduationCheck.graduationYear,
                  previousClassification: 'pending_graduation_info',
                  newClassification: computedClassification,
                  changedByUserId: user._id,
                  source: 'registration',
                  note: 'Initial graduation timeline submitted during registration.',
                  changedAt: now,
                },
              ]
            : [],
        collegeVerificationStatus: 'pending',
        documents: uploadedAssets.map((asset) => ({
          docType: asset.docType,
          cloudinaryPublicId: asset.publicId,
          resourceType: asset.resourceType,
          format: asset.format,
          bytes: asset.bytes,
          accessMode: 'authenticated' as const,
          originalName: asset.originalName,
          mimeType: asset.mimeType,
          verificationStatus: 'pending' as const,
          reviewNote: '',
        })),
        totalCredits: 0,
      });

      const hasTeachingData =
        hasEducationSector ||
        teachingCheck.value.subjects.length > 0 ||
        teachingCheck.value.classGroups.length > 0 ||
        Boolean(teachingCheck.value.experienceLevel) ||
        teachingCheck.value.preferredLanguages.length > 0;

      const prefSet: Record<string, unknown> = {
        interestedSectors: interestsCheck.interests,
        sectorOtherDescription: interestsCheck.sectorOtherDescription,
      };
      if (hasTeachingData) {
        prefSet.teachingPreferences = {
          ...teachingCheck.value,
          selfDeclared: true,
          reviewStatus: 'none',
          updatedAt: now,
        };
      }
      if (req.body?.weeklyAvailability) {
        let parsedAvail: unknown = req.body.weeklyAvailability;
        if (typeof parsedAvail === 'string') {
          try {
            parsedAvail = JSON.parse(parsedAvail);
          } catch {
            parsedAvail = null;
          }
        }
        const availCheck = validateWeeklyAvailabilityInput(parsedAvail, {required: false});
        if (availCheck.ok && availCheck.value.configured) {
          prefSet.weeklyAvailability = availCheck.value;
        }
      }

      await StudentPreference.findOneAndUpdate(
        {studentUserId: user._id},
        {$set: prefSet},
        {upsert: true, new: true}
      );

      await AuditLog.create({
        actorUserId: user._id,
        actorRole: 'student',
        action: 'STUDENT_REGISTERED',
        targetUserId: user._id,
        details: {
          email: user.email,
          institution,
          studentRollNumber,
          academicDocType: rawDocType,
          identityMethod: identityMetaCheck.method,
          docsCount: uploadedAssets.length,
        },
        ipAddress: req.ip || '',
      });

      res.status(201).json({
        success: true,
        message:
          'Student registration submitted with all mandatory documents. Your account is pending administrator verification.',
        application: {
          userId: String(user._id),
          profileId: String(profile._id),
          email: user.email,
          status: user.status,
          studentRollNumber: profile.studentRollNumber,
          documentsStored: profile.documents.length,
          identityMethod: identityMetaCheck.method,
          graduationMonth: profile.graduationMonth ?? null,
          graduationYear: profile.graduationYear ?? null,
          educationClassification: profile.educationClassification || 'pending_graduation_info',
          interestedSectors: interestsCheck.interests,
          sectorOtherDescription: interestsCheck.sectorOtherDescription,
          teachingPreferences: hasEducationSector ? teachingCheck.value : null,
        },
      });
    } catch (profileErr) {
      await User.deleteOne({_id: user._id});
      throw profileErr;
    }
  } catch (err) {
    for (const asset of uploadedAssets) {
      await deletePrivateCloudinaryAsset(asset.publicId, asset.resourceType);
    }
    const mongoErr = err as {code?: number};
    if (mongoErr?.code === 11000) {
      res.status(409).json({
        success: false,
        error: 'Duplicate email or institution roll number detected.',
      });
      return;
    }
    throw err;
  }
}

export async function registerNgo(req: Request, res: Response): Promise<void> {
  if (!isCloudinaryConfigured()) {
    res.status(503).json({
      success: false,
      error:
        'Cloudinary private document storage is not configured on the server. NGO registration requires legal document upload.',
    });
    return;
  }

  const namedFiles = extractNamedFiles(req);
  const registrationFiles = namedFiles.registrationProof || [];
  const identityFiles = namedFiles.identityProof || [];
  const signingFiles = namedFiles.signingAuthorityProof || [];
  const legacyFiles = namedFiles.documents || [];

  const rawDocType = assertPlainString(
    req.body?.registrationDocType || req.body?.docType || 'registration_certificate',
    'Document type'
  ) as NgoDocType;

  if (!NGO_REGISTRATION_DOC_TYPES.has(rawDocType)) {
    res.status(400).json({
      success: false,
      error:
        'NGO registration document type must be registration_certificate, tax_exemption_doc, trust_deed, darpan_certificate, or fcra_certificate.',
    });
    return;
  }

  const rawIdentityDocType = assertPlainString(
    req.body?.identityDocType ||
      (String(req.body?.identityMethod || '').trim().toLowerCase() === 'alternative_review'
        ? 'alternative_identity_proof'
        : 'masked_aadhaar'),
    'Representative identity document type'
  ) as NgoDocType;

  if (!NGO_IDENTITY_DOC_TYPES.has(rawIdentityDocType)) {
    res.status(400).json({
      success: false,
      error:
        'Representative identity document type must be masked_aadhaar or alternative_identity_proof.',
    });
    return;
  }

  const taggedNgoFiles: Array<{file: Express.Multer.File; docType: NgoDocType}> = [];
  for (const f of registrationFiles) {
    taggedNgoFiles.push({file: f, docType: rawDocType});
  }
  for (const f of identityFiles) {
    taggedNgoFiles.push({file: f, docType: rawIdentityDocType});
  }
  for (const f of signingFiles) {
    taggedNgoFiles.push({file: f, docType: 'signing_authority_proof'});
  }
  if (taggedNgoFiles.length === 0 && legacyFiles.length > 0) {
    for (const f of legacyFiles) {
      taggedNgoFiles.push({file: f, docType: rawDocType});
    }
  }

  const ngoChecklistPrecheck = evaluateNgoDocumentChecklist(
    taggedNgoFiles.map((t) => ({docType: t.docType, originalName: t.file.originalname}))
  );
  if (!ngoChecklistPrecheck.complete) {
    res.status(400).json({
      success: false,
      code: 'MISSING_REQUIRED_DOCUMENTS',
      missingDocuments: ngoChecklistPrecheck.missing,
      error: `NGO registration requires all mandatory documents. Missing: ${ngoChecklistPrecheck.missing.join('; ')}.`,
    });
    return;
  }

  const files = taggedNgoFiles.map((t) => t.file);
  const validatedFiles = validateVerificationDocumentFiles(files);

  for (const entry of taggedNgoFiles) {
    const aadhaarScan = detectUnmaskedAadhaarInUpload(entry.file);
    if (aadhaarScan.rejected) {
      res.status(400).json({
        success: false,
        code: 'UNMASKED_AADHAAR_REJECTED',
        error: aadhaarScan.reason,
      });
      return;
    }
  }

  const ngoIdentityCheck = validateIdentityMetadataInput({
    role: 'ngo',
    identityDocType: rawIdentityDocType as 'masked_aadhaar' | 'alternative_identity_proof',
    consentGiven: parseBoolField(req.body?.identityConsent),
    maskedAadhaarConfirmed: parseBoolField(req.body?.maskedAadhaarConfirmed),
    maskedLast4Raw: optionalPlainString(req.body?.maskedLast4),
    alternativeReasonRaw: optionalPlainString(req.body?.alternativeIdentityReason),
    providerReferenceRaw: optionalPlainString(req.body?.identityProviderReference),
  });
  if (!ngoIdentityCheck.ok) {
    res.status(400).json({
      success: false,
      code: ngoIdentityCheck.code,
      error: ngoIdentityCheck.error,
    });
    return;
  }

  const organizationName = assertPlainString(
    req.body?.organizationName,
    'Organization name'
  );
  const registrationNumber = assertPlainString(
    req.body?.registrationNumber,
    'Government registration number'
  );
  const organizationType = assertPlainString(
    req.body?.organizationType,
    'Organization type'
  ) as NgoOrganizationType;

  if (!NGO_ORG_TYPES.has(organizationType)) {
    res.status(400).json({
      success: false,
      error: 'Invalid NGO organization type.',
    });
    return;
  }

  const city = assertPlainString(req.body?.city, 'City');
  const state = optionalPlainString(req.body?.state);
  const district = optionalPlainString(req.body?.district);
  const registrationYear = optionalPlainString(req.body?.registrationYear);
  const registeringAuthority = optionalPlainString(req.body?.registeringAuthority);
  const incorporationDate = optionalPlainString(req.body?.incorporationDate);

  // Optional secondary registrations (never force FCRA details when not FCRA registered)
  const optionalDarpanId = optionalPlainString(req.body?.darpanId);
  const optionalFcraNumber = optionalPlainString(req.body?.fcraRegistrationNumber);
  const optionalFcraValidUntil = optionalPlainString(req.body?.fcraValidUntil);
  const optionalFcraCategory = optionalPlainString(req.body?.fcraCategory);

  const address = assertPlainString(req.body?.address, 'Registered address');
  const contactPersonName = assertPlainString(
    req.body?.contactPersonName,
    'Contact person name'
  );
  const contactPhone = assertPlainString(req.body?.contactPhone, 'Contact phone');
  const email = assertPlainString(req.body?.email, 'Official email').toLowerCase();
  const missionStatement = assertPlainString(
    req.body?.missionStatement,
    'Mission statement'
  );
  const website = optionalPlainString(req.body?.website);
  const rawSignatoryName = optionalPlainString(req.body?.authorizedSignatoryName);
  const rawSignatoryDesignation = optionalPlainString(
    req.body?.authorizedSignatoryDesignation
  );
  const authorizedSignatoryName = (rawSignatoryName || contactPersonName).slice(0, 120);
  const authorizedSignatoryDesignation = (
    rawSignatoryDesignation || 'Authorized Signatory'
  ).slice(0, 120);

  const ngoRawFieldCheck = validateNoRawAadhaarInFields([
    {label: 'organization name', value: organizationName},
    {label: 'contact person name', value: contactPersonName},
    {label: 'authorized signatory name', value: authorizedSignatoryName},
    {label: 'mission statement', value: missionStatement},
  ]);
  if (!ngoRawFieldCheck.ok) {
    res.status(400).json({success: false, code: 'RAW_AADHAAR_FORBIDDEN', error: ngoRawFieldCheck.error});
    return;
  }

  // Conditional field validation by primary legal registration type
  if (organizationType === 'Section 8 Company') {
    if (!isValidIndianCin(registrationNumber)) {
      res.status(400).json({
        success: false,
        error:
          'Section 8 Company registration requires a valid 21-character Corporate Identification Number (CIN, e.g. U85100DL2020NPL123456).',
      });
      return;
    }
    if (!state) {
      res.status(400).json({
        success: false,
        error: 'Registered state is required for Section 8 Company registration.',
      });
      return;
    }
    if (!incorporationDate) {
      res.status(400).json({
        success: false,
        error: 'Incorporation date is required for Section 8 Company registration.',
      });
      return;
    }
  } else if (organizationType === 'Registered Society') {
    if (!state || !district || !registrationYear) {
      res.status(400).json({
        success: false,
        error:
          'Registered Society requires registration state, district, and registration year.',
      });
      return;
    }
    if (!/^(18|19|20)\d{2}$/.test(registrationYear)) {
      res.status(400).json({
        success: false,
        error: 'Registration year must be a valid 4-digit year (e.g. 2021).',
      });
      return;
    }
  } else if (organizationType === 'Registered Trust') {
    if (!registeringAuthority || !state || !incorporationDate) {
      res.status(400).json({
        success: false,
        error:
          'Registered Trust requires registering authority, registration state, and trust registration date.',
      });
      return;
    }
  } else if (organizationType === 'NGO with NGO Darpan ID') {
    if (!isValidDarpanId(registrationNumber)) {
      res.status(400).json({
        success: false,
        error:
          'NGO Darpan Unique ID must match STATE/YEAR/NUMBER format (e.g. AP/2020/0251111).',
      });
      return;
    }
  } else if (organizationType === 'FCRA Registered Association') {
    if (!isValidFcraNumber(registrationNumber)) {
      res.status(400).json({
        success: false,
        error:
          'FCRA registration number must be 8-15 alphanumeric characters (e.g. 9-digit MHA FCRA registration number).',
      });
      return;
    }
  }

  // Validate optional secondary identifiers only when supplied
  if (
    organizationType !== 'NGO with NGO Darpan ID' &&
    optionalDarpanId &&
    !isValidDarpanId(optionalDarpanId)
  ) {
    res.status(400).json({
      success: false,
      error:
        'Optional NGO Darpan ID must match STATE/YEAR/NUMBER format (e.g. AP/2020/0251111).',
    });
    return;
  }

  if (
    organizationType !== 'FCRA Registered Association' &&
    optionalFcraNumber &&
    !isValidFcraNumber(optionalFcraNumber)
  ) {
    res.status(400).json({
      success: false,
      error:
        'Optional FCRA registration number must be 8-15 alphanumeric characters.',
    });
    return;
  }

  const additionalRegistrations: INgoAdditionalRegistrations = {
    darpanId:
      organizationType === 'NGO with NGO Darpan ID'
        ? registrationNumber.trim().toUpperCase()
        : optionalDarpanId.trim().toUpperCase(),
    fcraRegistrationNumber:
      organizationType === 'FCRA Registered Association'
        ? registrationNumber.trim().toUpperCase()
        : optionalFcraNumber.trim().toUpperCase(),
    fcraValidUntil: optionalFcraValidUntil,
    fcraCategory: optionalFcraCategory,
  };

  const existingEmail = await User.exists({email});
  if (existingEmail) {
    res.status(409).json({
      success: false,
      error: 'An account with this email address is already registered.',
    });
    return;
  }

  const registrationNumberNormalized = registrationNumber
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

  const duplicateReg = await NgoProfile.exists({registrationNumberNormalized});
  if (duplicateReg) {
    res.status(409).json({
      success: false,
      error:
        'An NGO with this government registration number is already registered on VOLUNTEERLY.',
    });
    return;
  }

  const automatedChecks = runAutomatedNgoChecks({
    registrationNumber,
    duplicateRegFound: false,
    docsCount: files.length,
  });

  if (!automatedChecks.regFormatValid) {
    res.status(400).json({
      success: false,
      error:
        'Government registration number format is invalid (expected 5-60 alphanumeric characters with optional hyphens or slashes).',
    });
    return;
  }

  const uploadedAssets: Array<{
    docType: NgoDocType;
    publicId: string;
    resourceType: string;
    format: string;
    bytes: number;
    originalName: string;
    mimeType: string;
  }> = [];

  try {
    for (let i = 0; i < taggedNgoFiles.length; i++) {
      const {file, docType} = taggedNgoFiles[i];
      const uploaded = await uploadPrivateBufferToCloudinary(
        file.buffer,
        'volunteerly/private-docs/ngos',
        file.originalname
      );
      uploadedAssets.push({
        docType,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        format: uploaded.format,
        bytes: uploaded.bytes,
        originalName: file.originalname,
        mimeType: validatedFiles[i]?.canonicalMimeType || file.mimetype,
      });
    }

    const now = new Date();
    const user = await User.create({
      email,
      role: 'ngo',
      status: 'pending',
      verificationState: 'pending',
      mustChangePassword: true,
      tempPasswordUsed: false,
      isBootstrapAdmin: false,
      identityVerification: {
        method: ngoIdentityCheck.method,
        status: 'pending',
        consentGiven: true,
        consentAt: now,
        maskedLast4: ngoIdentityCheck.maskedLast4,
        providerReference: ngoIdentityCheck.providerReference,
        notes: ngoIdentityCheck.notes,
      },
    });

    try {
      const profile = await NgoProfile.create({
        userId: user._id,
        organizationName,
        registrationNumber,
        registrationNumberNormalized,
        organizationType,
        city,
        state,
        district,
        registrationYear,
        registeringAuthority,
        incorporationDate,
        additionalRegistrations,
        address,
        website,
        contactPersonName,
        contactPhone,
        missionStatement,
        authorizedSignatoryName,
        authorizedSignatoryDesignation,
        certificateIssuanceAuthorized: false,
        registrationVerificationStatus: 'pending',
        identityDetailsVerificationStatus: 'pending',
        representativeVerificationStatus: 'pending',
        signingAuthorityVerificationStatus: 'pending',
        documents: uploadedAssets.map((asset) => ({
          docType: asset.docType,
          cloudinaryPublicId: asset.publicId,
          resourceType: asset.resourceType,
          format: asset.format,
          bytes: asset.bytes,
          accessMode: 'authenticated' as const,
          originalName: asset.originalName,
          mimeType: asset.mimeType,
          verificationStatus: 'pending' as const,
          reviewNote: '',
        })),
      });

      const multiVerification = await runMultiSourceNgoVerification({
        organizationName: profile.organizationName,
        registrationNumber: profile.registrationNumber,
        organizationType: profile.organizationType,
        city: profile.city,
        state: profile.state,
        district: profile.district,
        address: profile.address,
        incorporationDate: profile.incorporationDate,
        registrationYear: profile.registrationYear,
        registeringAuthority: profile.registeringAuthority,
        additionalRegistrations: profile.additionalRegistrations,
      });

      await VerificationLog.create(
        buildVerificationLogDocument({
          ngoUserId: user._id,
          ngoProfileId: profile._id,
          registrationNumber: profile.registrationNumber,
          result: multiVerification.primaryResult,
          automatedChecks,
        })
      );

      for (const secResult of multiVerification.secondaryResults) {
        await VerificationLog.create(
          buildVerificationLogDocument({
            ngoUserId: user._id,
            ngoProfileId: profile._id,
            registrationNumber: profile.registrationNumber,
            result: secResult,
            automatedChecks,
          })
        );
      }

      const officialSummary = {
        source: multiVerification.primaryResult.sourceName,
        officialSourceUrl: multiVerification.primaryResult.officialSourceUrl,
        standardStatus: multiVerification.primaryResult.status,
        queryStatus: multiVerification.primaryResult.officialQuery.queryStatus,
        verificationResult:
          multiVerification.primaryResult.legacyVerificationResult,
        message: multiVerification.primaryResult.summaryMessage,
      };

      const secondarySummaries = multiVerification.secondaryResults.map((s) => ({
        adapterKey: s.adapterKey,
        source: s.sourceName,
        officialSourceUrl: s.officialSourceUrl,
        standardStatus: s.status,
        searchedIdentifier: s.searchedIdentifier,
        message: s.summaryMessage,
      }));

      await AuditLog.create({
        actorUserId: user._id,
        actorRole: 'ngo',
        action: 'NGO_REGISTERED',
        targetUserId: user._id,
        details: {
          email: user.email,
          organizationName,
          organizationType,
          registrationNumber,
          hasOptionalDarpan: Boolean(additionalRegistrations.darpanId),
          hasOptionalFcra: Boolean(additionalRegistrations.fcraRegistrationNumber),
          docsCount: uploadedAssets.length,
          primaryStandardStatus: multiVerification.primaryResult.status,
          secondaryStandardStatuses: secondarySummaries.map((s) => ({
            adapterKey: s.adapterKey,
            status: s.standardStatus,
          })),
        },
        ipAddress: req.ip || '',
      });

      res.status(201).json({
        success: true,
        message: `NGO registration (${organizationType}) submitted. Primary check status: ${multiVerification.primaryResult.status}. Application queued for Administrator review.`,
        application: {
          userId: String(user._id),
          profileId: String(profile._id),
          email: user.email,
          status: user.status,
          organizationType: profile.organizationType,
          registrationNumber: profile.registrationNumber,
          automatedChecks,
          officialVerification: officialSummary,
          secondaryVerifications: secondarySummaries,
        },
      });
    } catch (profileErr) {
      await User.deleteOne({_id: user._id});
      throw profileErr;
    }
  } catch (err) {
    for (const asset of uploadedAssets) {
      await deletePrivateCloudinaryAsset(asset.publicId, asset.resourceType);
    }
    const mongoErr = err as {code?: number};
    if (mongoErr?.code === 11000) {
      res.status(409).json({
        success: false,
        error: 'Duplicate NGO email or government registration number detected.',
      });
      return;
    }
    throw err;
  }
}

export async function resubmitDocuments(req: Request, res: Response): Promise<void> {
  if (!isCloudinaryConfigured()) {
    res.status(503).json({
      success: false,
      error: 'Cloudinary private document storage is not configured on the server.',
    });
    return;
  }

  const files = (req.files as Express.Multer.File[] | undefined) || [];
  if (files.length === 0) {
    res.status(400).json({
      success: false,
      error: 'Please upload at least one additional supporting document.',
    });
    return;
  }

  const validatedFiles = validateVerificationDocumentFiles(files);
  for (const file of files) {
    const aadhaarScan = detectUnmaskedAadhaarInUpload(file);
    if (aadhaarScan.rejected) {
      res.status(400).json({
        success: false,
        code: 'UNMASKED_AADHAAR_REJECTED',
        error: aadhaarScan.reason,
      });
      return;
    }
  }

  const email = assertPlainString(req.body?.email, 'Email').toLowerCase();
  const token = assertPlainString(req.body?.token, 'Resubmission token');
  const requestedDocType = optionalPlainString(req.body?.docType);
  const incomingHash = hashOpaqueToken(token);
  const dummyHash = '0'.repeat(64);

  const user = await User.findOne({email});
  const storedHash =
    user && typeof user.resubmitTokenHash === 'string' && user.resubmitTokenHash.length === 64
      ? user.resubmitTokenHash
      : dummyHash;
  const tokenMatches =
    Boolean(user && user.resubmitTokenHash) && timingSafeCompare(incomingHash, storedHash);
  const notExpired = Boolean(
    user?.resubmitTokenExpiresAt && user.resubmitTokenExpiresAt.getTime() >= Date.now()
  );

  if (!user || user.status !== 'more_docs_needed' || !tokenMatches || !notExpired) {
    res.status(401).json({
      success: false,
      error: 'Invalid or expired document resubmission request.',
    });
    return;
  }

  const folder =
    user.role === 'ngo'
      ? 'volunteerly/private-docs/ngos'
      : 'volunteerly/private-docs/students';

  const resolvedResubmitDocType =
    user.role === 'student'
      ? STUDENT_DOC_TYPES.has(requestedDocType as StudentDocType)
        ? (requestedDocType as StudentDocType)
        : 'additional_proof'
      : NGO_DOC_TYPES.has(requestedDocType as NgoDocType)
        ? (requestedDocType as NgoDocType)
        : 'additional_proof';

  const uploadedAssets: Array<{
    publicId: string;
    resourceType: string;
    format: string;
    bytes: number;
    originalName: string;
    mimeType: string;
  }> = [];

  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const uploaded = await uploadPrivateBufferToCloudinary(
        file.buffer,
        folder,
        file.originalname
      );
      uploadedAssets.push({
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        format: uploaded.format,
        bytes: uploaded.bytes,
        originalName: file.originalname,
        mimeType: validatedFiles[i]?.canonicalMimeType || file.mimetype,
      });
    }

    if (user.role === 'student') {
      const profile = await StudentProfile.findOne({userId: user._id});
      if (!profile) {
        throw new Error('Student profile not found.');
      }
      for (const asset of uploadedAssets) {
        profile.documents.push({
          docType: resolvedResubmitDocType as StudentDocType,
          cloudinaryPublicId: asset.publicId,
          resourceType: asset.resourceType,
          format: asset.format,
          bytes: asset.bytes,
          accessMode: 'authenticated',
          originalName: asset.originalName,
          mimeType: asset.mimeType,
          verificationStatus: 'pending',
          reviewNote: '',
          uploadedAt: new Date(),
        } as never);
      }
      await profile.save();
    } else if (user.role === 'ngo') {
      const profile = await NgoProfile.findOne({userId: user._id});
      if (!profile) {
        throw new Error('NGO profile not found.');
      }
      for (const asset of uploadedAssets) {
        profile.documents.push({
          docType: resolvedResubmitDocType as NgoDocType,
          cloudinaryPublicId: asset.publicId,
          resourceType: asset.resourceType,
          format: asset.format,
          bytes: asset.bytes,
          accessMode: 'authenticated',
          originalName: asset.originalName,
          mimeType: asset.mimeType,
          verificationStatus: 'pending',
          reviewNote: '',
          uploadedAt: new Date(),
        } as never);
      }
      await profile.save();

      const automatedChecks = runAutomatedNgoChecks({
        registrationNumber: profile.registrationNumber,
        duplicateRegFound: false,
        docsCount: profile.documents.length,
      });

      await VerificationLog.create({
        ngoUserId: user._id,
        ngoProfileId: profile._id,
        registrationNumber: profile.registrationNumber,
        verificationSource: 'Automated Pre-Check',
        referenceDetails: 'Supplemental documents uploaded by applicant',
        automatedChecks,
        dateChecked: new Date(),
        verificationResult: 'pending_review',
        adminRemarks: 'Applicant submitted additional requested documents for review.',
      });
    }

    user.status = 'pending';
    user.resubmitTokenHash = null;
    user.resubmitTokenExpiresAt = null;
    user.additionalDocsRequestedNote = null;
    await user.save();

    await AuditLog.create({
      actorUserId: user._id,
      actorRole: user.role,
      action: 'DOCUMENTS_RESUBMITTED',
      targetUserId: user._id,
      details: {docsAdded: uploadedAssets.length},
      ipAddress: req.ip || '',
    });

    res.status(200).json({
      success: true,
      message:
        'Additional verification documents uploaded privately. Your application is back under administrator review.',
    });
  } catch (err) {
    for (const asset of uploadedAssets) {
      await deletePrivateCloudinaryAsset(asset.publicId, asset.resourceType);
    }
    throw err;
  }
}

const DUMMY_BCRYPT_HASH = bcrypt.hashSync('volunteerly-timing-guard-placeholder', 12);

function sendAccountStatusBlocked(res: Response, user: IUser): boolean {
  if (user.status === 'pending') {
    res.status(403).json({
      success: false,
      code: 'VERIFICATION_PENDING',
      error:
        'Your account is pending administrator verification. You will receive your Unique ID and temporary credentials via email once approved.',
    });
    return true;
  }

  if (user.status === 'more_docs_needed') {
    res.status(403).json({
      success: false,
      code: 'ADDITIONAL_DOCS_REQUESTED',
      error: `Additional documents requested: ${user.additionalDocsRequestedNote || 'Check your email for resubmission instructions.'}`,
    });
    return true;
  }

  if (user.status === 'rejected') {
    res.status(403).json({
      success: false,
      code: 'APPLICATION_REJECTED',
      error: `Your application was rejected: ${user.rejectionReason || 'No reason specified.'}`,
    });
    return true;
  }

  if (user.status === 'suspended') {
    res.status(403).json({
      success: false,
      code: 'ACCOUNT_SUSPENDED',
      error: 'Your account has been suspended by an administrator.',
    });
    return true;
  }

  return false;
}

export async function login(req: Request, res: Response): Promise<void> {
  requireJwtSecret();

  const rawIdentifier = assertPlainString(
    req.body?.identifier ?? req.body?.email,
    'Email or Platform ID'
  );
  const rawPassword = assertPlainString(req.body?.password, 'Password');

  const identifier = rawIdentifier.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim();
  const password = rawPassword.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim();

  const normalizedEmail = identifier.toLowerCase();
  const normalizedId = identifier.toUpperCase();

  const user = await User.findOne({
    $or: [{email: normalizedEmail}, {uniquePlatformId: normalizedId}],
  });

  if (!user) {
    await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
    res.status(401).json({
      success: false,
      error: 'Invalid credentials.',
    });
    return;
  }

  // First-login single-use expiring temporary password flow:
  // Always verify credentials BEFORE exposing account status, expiry, or single-use state.
  if (user.mustChangePassword) {
    if (user.tempPasswordUsed || !user.tempPasswordHash) {
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
      res.status(401).json({
        success: false,
        error: 'Invalid credentials.',
      });
      return;
    }

    const tempMatches = await bcrypt.compare(password, user.tempPasswordHash);
    if (!tempMatches) {
      res.status(401).json({
        success: false,
        error: 'Invalid credentials.',
      });
      return;
    }

    if (sendAccountStatusBlocked(res, user)) {
      return;
    }

    if (
      !user.tempPasswordExpiresAt ||
      user.tempPasswordExpiresAt.getTime() < Date.now()
    ) {
      res.status(401).json({
        success: false,
        code: 'TEMP_PASSWORD_EXPIRED',
        error:
          'Your temporary password has expired (48-hour limit). Contact an administrator to reissue a fresh temporary password.',
      });
      return;
    }

    // Atomic single-use invalidation so concurrent logins cannot reuse the temp password
    const consumedUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        tempPasswordUsed: false,
        tempPasswordHash: {$ne: null},
      },
      {
        $set: {
          tempPasswordUsed: true,
          tempPasswordHash: null,
        },
      },
      {new: true}
    );

    if (!consumedUser) {
      res.status(401).json({
        success: false,
        code: 'TEMP_PASSWORD_USED',
        error: 'Temporary password has already been used.',
      });
      return;
    }

    await AuditLog.create({
      actorUserId: consumedUser._id,
      actorRole: consumedUser.role,
      action: 'TEMP_PASSWORD_LOGIN',
      targetUserId: consumedUser._id,
      details: {uniquePlatformId: consumedUser.uniquePlatformId},
      ipAddress: req.ip || '',
    });

    const restrictedToken = signSessionToken({
      userId: String(consumedUser._id),
      role: consumedUser.role,
      scope: 'password_change_only',
      tokenVersion: Number(consumedUser.tokenVersion ?? 0),
    });
    setSessionCookie(res, restrictedToken, 'password_change_only');

    res.status(200).json({
      success: true,
      mustChangePassword: true,
      message:
        'Temporary password verified and invalidated (single-use). Set a permanent password now to access your workspace.',
      token: restrictedToken,
      user: serializeUser(consumedUser),
    });
    return;
  }

  // Standard permanent password login: verify hash before checking status
  if (!user.passwordHash) {
    await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
    res.status(401).json({
      success: false,
      error: 'Invalid credentials.',
    });
    return;
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    res.status(401).json({
      success: false,
      error: 'Invalid credentials.',
    });
    return;
  }

  if (sendAccountStatusBlocked(res, user)) {
    return;
  }

  user.lastLoginAt = new Date();
  await user.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'USER_LOGIN',
    targetUserId: user._id,
    details: {uniquePlatformId: user.uniquePlatformId},
    ipAddress: req.ip || '',
  });

  const token = signSessionToken({
    userId: String(user._id),
    role: user.role,
    scope: 'full',
    tokenVersion: Number(user.tokenVersion ?? 0),
  });
  setSessionCookie(res, token, 'full');

  let profileCompletion: ReturnType<typeof getProfileCompletionStatus> | null = null;
  if (user.role === 'student') {
    const prefDoc = await StudentPreference.findOne({studentUserId: user._id})
      .select('interestedSectors sectorOtherDescription teachingPreferences weeklyAvailability')
      .lean()
      .catch(() => null);
    profileCompletion = getProfileCompletionStatus(prefDoc);
  }

  res.status(200).json({
    success: true,
    mustChangePassword: false,
    token,
    user: serializeUser(user),
    ...(profileCompletion ? {profileCompletion} : {}),
  });
}

export async function changePassword(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser;
  if (!user) {
    res.status(401).json({success: false, error: 'Authentication required.'});
    return;
  }

  const newPassword = assertPlainString(req.body?.newPassword, 'New password');
  const strengthError = validatePasswordStrength(newPassword);
  if (strengthError) {
    res.status(400).json({success: false, error: strengthError});
    return;
  }

  if (!user.mustChangePassword) {
    const currentPassword = assertPlainString(
      req.body?.currentPassword,
      'Current password'
    );
    if (!user.passwordHash) {
      res.status(400).json({success: false, error: 'Current password is not set.'});
      return;
    }
    const matches = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!matches) {
      res.status(401).json({
        success: false,
        error: 'Current password is incorrect.',
      });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({
        success: false,
        error: 'New password must differ from your current password.',
      });
      return;
    }
  }

  const newHash = await bcrypt.hash(newPassword, 12);
  user.passwordHash = newHash;
  user.mustChangePassword = false;
  user.tempPasswordHash = null;
  user.tempPasswordUsed = true;
  user.tokenVersion = Number(user.tokenVersion ?? 0) + 1;
  user.lastLoginAt = new Date();
  await user.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'PASSWORD_CHANGED',
    targetUserId: user._id,
    details: {firstLoginReset: req.authScope === 'password_change_only'},
    ipAddress: req.ip || '',
  });

  const fullToken = signSessionToken({
    userId: String(user._id),
    role: user.role,
    scope: 'full',
    tokenVersion: user.tokenVersion,
  });
  setSessionCookie(res, fullToken, 'full');

  res.status(200).json({
    success: true,
    mustChangePassword: false,
    message: 'Password updated successfully. Full workspace access is now unlocked.',
    token: fullToken,
    user: serializeUser(user),
  });
}

export async function getMe(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser;
  if (!user) {
    res.status(401).json({success: false, error: 'Authentication required.'});
    return;
  }

  let profile: unknown = null;
  let profileCompletion: ReturnType<typeof getProfileCompletionStatus> | null = null;
  if (user.role === 'student') {
    const [stuProfile, prefDoc] = await Promise.all([
      StudentProfile.findOne({userId: user._id}).select('-documents.cloudinaryPublicId'),
      StudentPreference.findOne({studentUserId: user._id})
        .select('interestedSectors sectorOtherDescription teachingPreferences weeklyAvailability')
        .lean()
        .catch(() => null),
    ]);
    profile = stuProfile;
    profileCompletion = getProfileCompletionStatus(prefDoc);
  } else if (user.role === 'ngo') {
    profile = await NgoProfile.findOne({userId: user._id}).select(
      '-documents.cloudinaryPublicId'
    );
  }

  res.status(200).json({
    success: true,
    mustChangePassword: user.mustChangePassword,
    scope: req.authScope,
    user: serializeUser(user),
    profile,
    ...(profileCompletion ? {profileCompletion} : {}),
  });
}

export async function logout(req: Request, res: Response): Promise<void> {
  const token = extractToken(req);
  if (token && env.jwtSecret && mongoose.connection.readyState === 1) {
    try {
      const decoded = jwt.verify(token, env.jwtSecret) as AuthTokenPayload;
      if (decoded?.userId) {
        const user = await User.findById(decoded.userId);
        if (user) {
          user.tokenVersion = Number(user.tokenVersion ?? 0) + 1;
          if (typeof user.save === 'function') {
            await user.save();
          } else if (typeof User.findByIdAndUpdate === 'function') {
            await User.findByIdAndUpdate(decoded.userId, {$inc: {tokenVersion: 1}});
          }
          await AuditLog.create({
            actorUserId: user._id,
            actorRole: user.role,
            action: 'USER_LOGOUT',
            targetUserId: user._id,
            details: {uniquePlatformId: user.uniquePlatformId || null},
            ipAddress: req.ip || '',
          }).catch(() => undefined);
        }
      }
    } catch {
      // Ignore expired/invalid tokens during logout and still clear session cookie cleanly
    }
  }

  clearSessionCookie(res);
  res.status(200).json({
    success: true,
    message: 'Signed out successfully.',
  });
}
