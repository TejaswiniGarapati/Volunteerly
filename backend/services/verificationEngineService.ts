import mongoose from 'mongoose';
import {AuditLog} from '../models/AuditLog.ts';
import {NgoProfile, type INgoProfile} from '../models/NgoProfile.ts';
import {StudentProfile, type IStudentProfile} from '../models/StudentProfile.ts';
import {Notification} from '../models/Notification.ts';
import {
  User,
  type IUser,
  type IdentityVerificationMethod,
  type VerificationWorkflowState,
} from '../models/User.ts';
import {enqueueEmailForExistingNotification} from './notificationService.ts';

export type VerificationRequirementStatus =
  | 'pending'
  | 'under_review'
  | 'verified'
  | 'rejected'
  | 're_verification_required';

export const ALLOWED_VERIFICATION_TRANSITIONS: Record<
  VerificationWorkflowState,
  VerificationWorkflowState[]
> = {
  pending: ['under_review', 'verified', 'rejected', 're_verification_required', 'suspended', 'revoked'],
  under_review: ['pending', 'verified', 'rejected', 're_verification_required', 'suspended', 'revoked'],
  verified: ['re_verification_required', 'suspended', 'revoked'],
  rejected: ['pending', 'under_review', 're_verification_required', 'suspended', 'revoked'],
  re_verification_required: ['under_review', 'verified', 'rejected', 'suspended', 'revoked'],
  suspended: ['under_review', 'verified', 'revoked'],
  revoked: ['under_review'],
};

const PLATFORM_ID_REGEX = /^VOL-(STU|NGO|ADM)-(?:\d{4}-)?\d{4,}$/i;
const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

// Reject any full 12-digit Aadhaar pattern (spaced, dashed, or continuous)
const RAW_AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const CONTINUOUS_12_DIGITS_REGEX = /\d{12}/;

export function containsRawAadhaarNumber(value: unknown): boolean {
  const str = String(value ?? '').trim();
  if (!str) return false;
  return RAW_AADHAAR_REGEX.test(str) || CONTINUOUS_12_DIGITS_REGEX.test(str.replace(/[\s-]/g, ''));
}

export function isVolunteerlyPlatformId(value: string): boolean {
  return PLATFORM_ID_REGEX.test(value.trim());
}

/**
 * Resolves either a Volunteerly-issued public Platform ID (VOL-STU-YYYY-XXXX / VOL-NGO-YYYY-XXXX)
 * or an internal 24-hex MongoDB ObjectId to the corresponding User document without confusing them.
 */
export async function resolveAdminTargetUser(
  rawIdentifier: string,
  options: {expectedRole?: 'student' | 'ngo'; allowAdmin?: boolean} = {}
): Promise<
  | {ok: true; user: IUser; matchedBy: 'uniquePlatformId' | 'objectId'}
  | {ok: false; status: number; error: string; code: string}
> {
  const trimmed = String(rawIdentifier ?? '').trim();
  if (!trimmed) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_IDENTIFIER',
      error: 'Enter a Volunteerly ID (e.g. VOL-STU-2026-0001 or VOL-NGO-2026-0001) or select an account.',
    };
  }

  let user: IUser | null = null;
  let matchedBy: 'uniquePlatformId' | 'objectId' = 'uniquePlatformId';

  if (isVolunteerlyPlatformId(trimmed)) {
    const normalizedId = trimmed.toUpperCase();
    matchedBy = 'uniquePlatformId';
    user = await User.findOne({uniquePlatformId: normalizedId});
    if (!user) {
      return {
        ok: false,
        status: 404,
        code: 'ACCOUNT_NOT_FOUND',
        error: `No account found with Volunteerly ID '${normalizedId}'.`,
      };
    }
  } else if (OBJECT_ID_REGEX.test(trimmed) && mongoose.isValidObjectId(trimmed)) {
    matchedBy = 'objectId';
    user = await User.findById(trimmed);
    if (!user) {
      return {
        ok: false,
        status: 404,
        code: 'ACCOUNT_NOT_FOUND',
        error: 'No account found for the specified internal user ID.',
      };
    }
  } else {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_IDENTIFIER_FORMAT',
      error:
        'Invalid ID format. Use a Volunteerly ID (e.g. VOL-STU-2026-0001 or VOL-NGO-2026-0001) or select a user from the search list.',
    };
  }

  if (!options.allowAdmin && user.role === 'admin') {
    return {
      ok: false,
      status: 400,
      code: 'ADMIN_ACCOUNT_BLOCKED',
      error: 'Admin accounts cannot be modified via the verification workflow.',
    };
  }

  if (options.expectedRole && user.role !== options.expectedRole) {
    const expectedLabel = options.expectedRole === 'ngo' ? 'NGO' : 'Student';
    const actualLabel =
      user.role === 'ngo' ? 'NGO' : user.role === 'student' ? 'Student' : 'Admin';
    const displayId = user.uniquePlatformId || trimmed;
    return {
      ok: false,
      status: 400,
      code: 'WRONG_ACCOUNT_TYPE',
      error: `Account '${displayId}' belongs to a ${actualLabel} account, not a ${expectedLabel} account.`,
    };
  }

  return {ok: true, user, matchedBy};
}

export function validateVerificationTransition(
  fromState: VerificationWorkflowState | string | undefined,
  toState: VerificationWorkflowState
): {valid: boolean; error?: string} {
  const normalizedFrom: VerificationWorkflowState = (
    fromState && fromState in ALLOWED_VERIFICATION_TRANSITIONS ? fromState : 'pending'
  ) as VerificationWorkflowState;

  if (normalizedFrom === toState) {
    return {valid: true};
  }

  const allowed = ALLOWED_VERIFICATION_TRANSITIONS[normalizedFrom] || [];
  if (!allowed.includes(toState)) {
    return {
      valid: false,
      error: `Invalid verification workflow transition from '${normalizedFrom.replace(/_/g, ' ')}' to '${toState.replace(/_/g, ' ')}'.`,
    };
  }
  return {valid: true};
}

export interface VerificationBadge {
  code:
    | 'IDENTITY_VERIFIED'
    | 'COLLEGE_VERIFIED'
    | 'VOLUNTEERLY_VERIFIED'
    | 'NGO_REGISTRATION_VERIFIED'
    | 'SIGNING_AUTHORITY_VERIFIED'
    | 'VOLUNTEERLY_VERIFIED_NGO';
  label: string;
  description: string;
  earned: boolean;
  verifiedAt?: string | null;
  impliesGovernmentEndorsement: false;
  scope: 'platform_review';
}

export function resolveEffectiveWorkflowState(
  user: Pick<IUser, 'status' | 'verificationState' | 'verificationExpiresAt'> | null | undefined,
  now: Date = new Date()
): VerificationWorkflowState {
  if (!user) return 'pending';
  const raw = user.verificationState;
  if (raw === 'verified' && user.verificationExpiresAt) {
    if (new Date(user.verificationExpiresAt).getTime() <= now.getTime()) {
      return 're_verification_required';
    }
  }
  if (raw && raw in ALLOWED_VERIFICATION_TRANSITIONS) {
    return raw;
  }
  if (user.status === 'approved') return 'verified';
  if (user.status === 'rejected') return 'rejected';
  if (user.status === 'suspended') return 'suspended';
  if (user.status === 'more_docs_needed') return 're_verification_required';
  return 'pending';
}

export function computeStudentVerificationBadges(
  user: Partial<IUser> | null | undefined,
  profile: Partial<IStudentProfile> | null | undefined,
  now: Date = new Date()
): VerificationBadge[] {
  const workflowState = resolveEffectiveWorkflowState(
    user as Pick<IUser, 'status' | 'verificationState' | 'verificationExpiresAt'> | null | undefined,
    now
  );
  const notBlocked =
    workflowState !== 'suspended' &&
    workflowState !== 'revoked' &&
    workflowState !== 'rejected' &&
    workflowState !== 're_verification_required';

  const identityStatus = user?.identityVerification?.status;
  const identityVerified =
    notBlocked &&
    identityStatus === 'verified' &&
    Boolean(user?.identityVerification?.consentGiven);

  // Document upload alone never grants College Verified — explicit admin approval required.
  const collegeVerified =
    notBlocked &&
    profile?.collegeVerificationStatus === 'verified';

  // Final badge requires explicit approval of BOTH college proof and identity verification.
  const fullyVerified =
    workflowState === 'verified' &&
    user?.status === 'approved' &&
    collegeVerified &&
    identityVerified;

  return [
    {
      code: 'IDENTITY_VERIFIED',
      label: 'Identity Verified',
      description:
        'Identity reviewed via privacy-preserving consent verification (no full Aadhaar stored). Does not imply government endorsement.',
      earned: identityVerified,
      verifiedAt: user?.identityVerification?.verifiedAt
        ? new Date(user.identityVerification.verifiedAt).toISOString()
        : null,
      impliesGovernmentEndorsement: false,
      scope: 'platform_review',
    },
    {
      code: 'COLLEGE_VERIFIED',
      label: 'College Verified',
      description:
        'College affiliation, roll number, and submitted academic proof reviewed by Volunteerly administrators. Does not imply government endorsement.',
      earned: collegeVerified,
      verifiedAt: profile?.collegeVerifiedAt
        ? new Date(profile.collegeVerifiedAt).toISOString()
        : null,
      impliesGovernmentEndorsement: false,
      scope: 'platform_review',
    },
    {
      code: 'VOLUNTEERLY_VERIFIED',
      label: 'Volunteerly Verified',
      description:
        'Active student account approved under Volunteerly platform verification standards. Platform review only, not government endorsement.',
      earned: fullyVerified,
      verifiedAt: user?.verificationReviewedAt
        ? new Date(user.verificationReviewedAt).toISOString()
        : user?.approvedAt
          ? new Date(user.approvedAt).toISOString()
          : null,
      impliesGovernmentEndorsement: false,
      scope: 'platform_review',
    },
  ];
}

export function computeNgoVerificationBadges(
  user: Partial<IUser> | null | undefined,
  ngoProfile: Partial<INgoProfile> | null | undefined,
  now: Date = new Date()
): VerificationBadge[] {
  const workflowState = resolveEffectiveWorkflowState(
    user as Pick<IUser, 'status' | 'verificationState' | 'verificationExpiresAt'> | null | undefined,
    now
  );
  const notBlocked =
    workflowState !== 'suspended' &&
    workflowState !== 'revoked' &&
    workflowState !== 'rejected' &&
    workflowState !== 're_verification_required';

  // Document upload alone never grants verification — explicit administrator approval required.
  const regVerified =
    notBlocked && ngoProfile?.registrationVerificationStatus === 'verified';

  const identityDetailsVerified =
    notBlocked &&
    (ngoProfile?.identityDetailsVerificationStatus === 'verified' ||
      (ngoProfile?.identityDetailsVerificationStatus === undefined &&
        workflowState === 'verified' &&
        user?.status === 'approved' &&
        regVerified));

  const representativeVerified =
    notBlocked &&
    (ngoProfile?.representativeVerificationStatus === 'verified' ||
      (ngoProfile?.representativeVerificationStatus === undefined &&
        workflowState === 'verified' &&
        user?.status === 'approved' &&
        regVerified));

  const identityStatus = user?.identityVerification?.status;
  const repIdentityVerified =
    notBlocked &&
    identityStatus === 'verified' &&
    Boolean(user?.identityVerification?.consentGiven);

  const signingVerified =
    notBlocked &&
    ngoProfile?.signingAuthorityVerificationStatus === 'verified' &&
    Boolean(ngoProfile?.certificateIssuanceAuthorized);

  const platformVerifiedNgo =
    workflowState === 'verified' &&
    user?.status === 'approved' &&
    regVerified &&
    identityDetailsVerified &&
    representativeVerified &&
    repIdentityVerified;

  return [
    {
      code: 'NGO_REGISTRATION_VERIFIED',
      label: 'NGO Registration Verified',
      description:
        'Organization registration records reviewed by Volunteerly administrators. Uploading a document alone does not grant this badge. Not a government endorsement.',
      earned: regVerified,
      verifiedAt: ngoProfile?.registrationVerifiedAt
        ? new Date(ngoProfile.registrationVerifiedAt).toISOString()
        : null,
      impliesGovernmentEndorsement: false,
      scope: 'platform_review',
    },
    {
      code: 'SIGNING_AUTHORITY_VERIFIED',
      label: 'Signing Authority Verified',
      description:
        'Authorized representative and certificate signing proof independently reviewed by Volunteerly administrators. Not a government endorsement.',
      earned: signingVerified,
      verifiedAt: ngoProfile?.signingAuthorityVerifiedAt
        ? new Date(ngoProfile.signingAuthorityVerifiedAt).toISOString()
        : null,
      impliesGovernmentEndorsement: false,
      scope: 'platform_review',
    },
    {
      code: 'VOLUNTEERLY_VERIFIED_NGO',
      label: 'Volunteerly Verified NGO',
      description:
        'Organization registration, identity/details, and authorized representative passed Volunteerly platform review. Platform review only, not government endorsement.',
      earned: platformVerifiedNgo,
      verifiedAt: user?.verificationReviewedAt
        ? new Date(user.verificationReviewedAt).toISOString()
        : user?.approvedAt
          ? new Date(user.approvedAt).toISOString()
          : null,
      impliesGovernmentEndorsement: false,
      scope: 'platform_review',
    },
  ];
}

export interface SubmitIdentityConsentInput {
  studentUserId: mongoose.Types.ObjectId | string;
  method: IdentityVerificationMethod;
  consentGiven: boolean;
  providerReference?: string;
  maskedLast4?: string;
  notes?: string;
  ipAddress?: string;
}

/**
 * Privacy-preserving identity verification submission:
 * - Requires explicit consent.
 * - Strictly rejects raw 12-digit Aadhaar numbers in any field.
 * - Never stores unmasked Aadhaar images or complete Aadhaar numbers.
 */
export async function submitStudentIdentityVerification(
  input: SubmitIdentityConsentInput
): Promise<
  | {ok: true; identityVerification: IUser['identityVerification']}
  | {ok: false; status: number; error: string}
> {
  if (input.consentGiven !== true) {
    return {
      ok: false,
      status: 400,
      error: 'Explicit consent is required before submitting identity verification information.',
    };
  }

  const allowedMethods: IdentityVerificationMethod[] = [
    'masked_document',
    'authorized_provider',
    'alternative_review',
  ];
  if (!allowedMethods.includes(input.method)) {
    return {
      ok: false,
      status: 400,
      error:
        'Select a valid verification method: masked_document, authorized_provider, or alternative_review.',
    };
  }

  const providerRef = String(input.providerReference ?? '').trim().slice(0, 120);
  const maskedLast4Raw = String(input.maskedLast4 ?? '').trim();
  const notes = String(input.notes ?? '').trim().slice(0, 400);

  if (
    containsRawAadhaarNumber(providerRef) ||
    containsRawAadhaarNumber(maskedLast4Raw) ||
    containsRawAadhaarNumber(notes)
  ) {
    return {
      ok: false,
      status: 400,
      error:
        'Privacy protection blocked this request: never submit a full 12-digit Aadhaar number. Provide only the last 4 digits or an authorized verification reference.',
    };
  }

  let maskedLast4 = '';
  if (maskedLast4Raw) {
    if (!/^\d{4}$/.test(maskedLast4Raw)) {
      return {
        ok: false,
        status: 400,
        error: 'maskedLast4 must contain exactly 4 digits.',
      };
    }
    maskedLast4 = maskedLast4Raw;
  }

  const user = await User.findById(input.studentUserId);
  if (!user || user.role !== 'student') {
    return {ok: false, status: 404, error: 'Student account not found.'};
  }

  const now = new Date();
  user.identityVerification = {
    method: input.method,
    status: 'under_review',
    consentGiven: true,
    consentAt: now,
    providerReference: providerRef,
    maskedLast4,
    verifiedAt: null,
    verifiedByAdminId: null,
    notes,
  };

  if (user.verificationState === 'pending' || !user.verificationState) {
    user.verificationHistory = [
      ...(user.verificationHistory || []),
      {
        fromState: user.verificationState || 'pending',
        toState: 'under_review' as VerificationWorkflowState,
        reason: `Student submitted consent-based identity verification (${input.method}).`,
        actorUserId: user._id,
        actorRole: 'student' as const,
        changedAt: now,
      },
    ].slice(-50);
    user.verificationState = 'under_review';
  }

  await user.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'student',
    action: 'IDENTITY_VERIFICATION_CONSENT_SUBMITTED',
    targetUserId: user._id,
    details: {
      method: input.method,
      hasMaskedLast4: Boolean(maskedLast4),
      hasProviderReference: Boolean(providerRef),
    },
    ipAddress: input.ipAddress || '',
  }).catch(() => undefined);

  return {ok: true, identityVerification: user.identityVerification};
}

export interface ReviewVerificationStateInput {
  targetUserId: string;
  expectedRole?: 'student' | 'ngo';
  adminUserId: mongoose.Types.ObjectId;
  nextState: VerificationWorkflowState;
  reason?: string;
  expiresInDays?: number | null;
  // Student requirements
  verifyIdentity?: boolean;
  identityDecision?: VerificationRequirementStatus;
  verifyCollege?: boolean;
  collegeDecision?: VerificationRequirementStatus;
  // NGO requirements
  verifyRegistration?: boolean;
  registrationDecision?: VerificationRequirementStatus;
  verifyIdentityDetails?: boolean;
  identityDetailsDecision?: VerificationRequirementStatus;
  verifyRepresentative?: boolean;
  representativeDecision?: VerificationRequirementStatus;
  verifySigningAuthority?: boolean;
  signingAuthorityDecision?: VerificationRequirementStatus;
  signingAuthorityProofNote?: string;
  ipAddress?: string;
}

const VALID_REQ_STATUSES = new Set<VerificationRequirementStatus>([
  'pending',
  'under_review',
  'verified',
  'rejected',
  're_verification_required',
]);

function normalizeRequirementDecision(
  explicitDecision: VerificationRequirementStatus | undefined,
  booleanFlag: boolean | undefined,
  nextState: VerificationWorkflowState
): VerificationRequirementStatus | undefined {
  if (explicitDecision && VALID_REQ_STATUSES.has(explicitDecision)) {
    return explicitDecision;
  }
  if (booleanFlag === true) return 'verified';
  if (booleanFlag === false) {
    return nextState === 'rejected' ? 'rejected' : 're_verification_required';
  }
  return undefined;
}

export async function reviewVerificationState(
  input: ReviewVerificationStateInput
): Promise<
  | {
      ok: true;
      user: IUser;
      badges: VerificationBadge[];
      previousState: VerificationWorkflowState;
      profileSummary: Record<string, unknown> | null;
    }
  | {ok: false; status: number; error: string; code?: string}
> {
  const resolved = await resolveAdminTargetUser(input.targetUserId, {
    expectedRole: input.expectedRole,
  });
  if (!resolved.ok) {
    return resolved;
  }
  const user = resolved.user;

  const reason = String(input.reason || '').trim().slice(0, 500);
  if (reason.length < 5) {
    return {
      ok: false,
      status: 400,
      code: 'REASON_REQUIRED',
      error: 'A meaningful administrator reason (at least 5 characters) is required for every verification change.',
    };
  }

  // Strictly separate Student vs NGO verification fields server-side
  const hasNgoOnlyFields =
    input.verifyRegistration !== undefined ||
    input.registrationDecision !== undefined ||
    input.verifyIdentityDetails !== undefined ||
    input.identityDetailsDecision !== undefined ||
    input.verifyRepresentative !== undefined ||
    input.representativeDecision !== undefined ||
    input.verifySigningAuthority !== undefined ||
    input.signingAuthorityDecision !== undefined ||
    Boolean(input.signingAuthorityProofNote?.trim());

  const hasStudentOnlyFields =
    input.verifyCollege !== undefined ||
    input.collegeDecision !== undefined;

  if (user.role === 'student' && hasNgoOnlyFields) {
    return {
      ok: false,
      status: 400,
      code: 'ROLE_FIELD_MISMATCH',
      error:
        'NGO registration, representative, and signing-authority verification controls apply only to NGO accounts.',
    };
  }
  if (user.role === 'ngo' && hasStudentOnlyFields) {
    return {
      ok: false,
      status: 400,
      code: 'ROLE_FIELD_MISMATCH',
      error:
        'Student college verification controls apply only to Student accounts.',
    };
  }

  const now = new Date();
  const previousState = resolveEffectiveWorkflowState(user, now);
  const transition = validateVerificationTransition(previousState, input.nextState);
  if (!transition.valid) {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATUS_TRANSITION',
      error: transition.error || 'Invalid state transition.',
    };
  }

  const studentProfile =
    user.role === 'student' ? await StudentProfile.findOne({userId: user._id}) : null;
  const ngoProfile =
    user.role === 'ngo' ? await NgoProfile.findOne({userId: user._id}) : null;

  const collegeDecision = normalizeRequirementDecision(
    input.collegeDecision,
    input.verifyCollege,
    input.nextState
  );
  const identityDecision = normalizeRequirementDecision(
    input.identityDecision,
    input.verifyIdentity,
    input.nextState
  );

  const registrationDecision = normalizeRequirementDecision(
    input.registrationDecision,
    input.verifyRegistration,
    input.nextState
  );
  const identityDetailsDecision = normalizeRequirementDecision(
    input.identityDetailsDecision,
    input.verifyIdentityDetails,
    input.nextState
  );
  const representativeDecision = normalizeRequirementDecision(
    input.representativeDecision,
    input.verifyRepresentative,
    input.nextState
  );
  const signingAuthorityDecision = normalizeRequirementDecision(
    input.signingAuthorityDecision,
    input.verifySigningAuthority,
    input.nextState
  );

  const anyRequirementChanged = Boolean(
    collegeDecision ||
      identityDecision ||
      registrationDecision ||
      identityDetailsDecision ||
      representativeDecision ||
      signingAuthorityDecision ||
      typeof input.signingAuthorityProofNote === 'string' && input.signingAuthorityProofNote.trim()
  );

  if (previousState === input.nextState && !anyRequirementChanged) {
    return {
      ok: false,
      status: 409,
      code: 'NO_OP_TRANSITION',
      error: `Account is already '${previousState.replace(/_/g, ' ')}'. Choose a different target status or update a specific verification requirement.`,
    };
  }

  // Enforce explicit requirement completion before awarding final 'verified' status
  if (input.nextState === 'verified') {
    if (user.role === 'student') {
      const nextCollegeStatus = collegeDecision || studentProfile?.collegeVerificationStatus || 'pending';
      if (nextCollegeStatus !== 'verified') {
        return {
          ok: false,
          status: 400,
          code: 'STUDENT_REQUIREMENTS_INCOMPLETE',
          error:
            'Confirm College ID / Bonafide verification before marking this student as Volunteerly Verified.',
        };
      }
    } else if (user.role === 'ngo') {
      const missing: string[] = [];
      const nextReg = registrationDecision || ngoProfile?.registrationVerificationStatus || 'pending';
      const nextOrgDetails =
        identityDetailsDecision || ngoProfile?.identityDetailsVerificationStatus || 'pending';
      const nextRep =
        representativeDecision || ngoProfile?.representativeVerificationStatus || 'pending';

      if (nextReg !== 'verified') missing.push('NGO Registration Document verification');
      if (nextOrgDetails !== 'verified') missing.push('NGO Identity & Organizational Details verification');
      if (nextRep !== 'verified') missing.push('Authorized Representative verification');

      if (missing.length > 0) {
        return {
          ok: false,
          status: 400,
          code: 'NGO_REQUIREMENTS_INCOMPLETE',
          error: `Complete these NGO verification requirements before granting Volunteerly Verified NGO status: ${missing.join(', ')}.`,
        };
      }
    }
  }

  // Require signing authority confirmation note when explicitly approving signing authority
  if (signingAuthorityDecision === 'verified' && user.role === 'ngo') {
    const existingNote = ngoProfile?.signingAuthorityProofNote?.trim() || '';
    const nextNote = input.signingAuthorityProofNote?.trim() || existingNote;
    if (!nextNote && reason.length < 5) {
      return {
        ok: false,
        status: 400,
        code: 'SIGNING_PROOF_NOTE_REQUIRED',
        error: 'Provide a proof note or reason confirming review of signing authority documentation.',
      };
    }
  }

  // Validate identity consent before mutating any user fields (applies to both Student and NGO representative)
  if (identityDecision === 'verified') {
    const existingMeta = user.identityVerification || {
      method: 'alternative_review' as IdentityVerificationMethod,
      status: 'pending' as VerificationWorkflowState,
      consentGiven: false,
    };
    if (!existingMeta.consentGiven) {
      return {
        ok: false,
        status: 400,
        code: 'IDENTITY_CONSENT_REQUIRED',
        error:
          'Identity verification cannot be marked verified without explicit consent on record.',
      };
    }
  }

  user.verificationState = input.nextState;
  user.verificationReviewedAt = now;
  user.verificationReviewedByAdminId = input.adminUserId;

  if (input.nextState === 'verified') {
    user.status = 'approved';
    user.approvedAt = user.approvedAt || now;
    user.approvedByAdminId = user.approvedByAdminId || input.adminUserId;
    user.rejectionReason = null;
    user.additionalDocsRequestedNote = null;
    if (
      typeof input.expiresInDays === 'number' &&
      Number.isFinite(input.expiresInDays) &&
      input.expiresInDays > 0
    ) {
      const clampedDays = Math.min(1825, Math.max(1, Math.floor(input.expiresInDays)));
      user.verificationExpiresAt = new Date(now.getTime() + clampedDays * 24 * 60 * 60 * 1000);
    }
  } else if (input.nextState === 'pending' || input.nextState === 'under_review') {
    if (user.status !== 'approved') {
      user.status = 'pending';
    }
  } else if (input.nextState === 'rejected') {
    user.status = 'rejected';
    user.rejectionReason = reason;
  } else if (input.nextState === 're_verification_required') {
    user.status = 'more_docs_needed';
    user.additionalDocsRequestedNote = reason;
  } else if (input.nextState === 'suspended' || input.nextState === 'revoked') {
    user.status = 'suspended';
    user.tokenVersion = (user.tokenVersion || 0) + 1;
  }

  if (identityDecision) {
    const existingMeta = user.identityVerification || {
      method: 'alternative_review' as IdentityVerificationMethod,
      status: 'pending' as VerificationWorkflowState,
      consentGiven: false,
    };
    user.identityVerification = {
      ...existingMeta,
      status: identityDecision,
      verifiedAt: identityDecision === 'verified' ? now : null,
      verifiedByAdminId: identityDecision === 'verified' ? input.adminUserId : null,
    };
  }

  user.verificationHistory = [
    ...(user.verificationHistory || []),
    {
      fromState: previousState,
      toState: input.nextState,
      reason,
      actorUserId: input.adminUserId,
      actorRole: 'admin' as const,
      changedAt: now,
    },
  ].slice(-50);

  await user.save();

  let badges: VerificationBadge[] = [];
  let profileSummary: Record<string, unknown> | null = null;

  if (user.role === 'student') {
    if (studentProfile) {
      if (collegeDecision) {
        studentProfile.collegeVerificationStatus = collegeDecision;
        studentProfile.collegeVerifiedAt = collegeDecision === 'verified' ? now : null;
      } else if (input.nextState === 'rejected') {
        studentProfile.collegeVerificationStatus = 'rejected';
        studentProfile.collegeVerifiedAt = null;
      } else if (input.nextState === 're_verification_required') {
        studentProfile.collegeVerificationStatus = 're_verification_required';
      }
      await studentProfile.save();
    }
    badges = computeStudentVerificationBadges(user, studentProfile, now);
    profileSummary = studentProfile
      ? {
          displayName: studentProfile.fullName,
          institution: studentProfile.institution,
          studentRollNumber: studentProfile.studentRollNumber,
          collegeVerificationStatus: studentProfile.collegeVerificationStatus || 'pending',
          collegeVerifiedAt: studentProfile.collegeVerifiedAt || null,
          identityVerification: user.identityVerification || {
            method: 'none',
            status: 'pending',
            consentGiven: false,
          },
          documentsCount: (studentProfile.documents || []).length,
        }
      : null;
  } else if (user.role === 'ngo') {
    if (ngoProfile) {
      if (registrationDecision) {
        ngoProfile.registrationVerificationStatus = registrationDecision;
        ngoProfile.registrationVerifiedAt = registrationDecision === 'verified' ? now : null;
      } else if (input.nextState === 'rejected') {
        ngoProfile.registrationVerificationStatus = 'rejected';
        ngoProfile.registrationVerifiedAt = null;
      } else if (input.nextState === 're_verification_required') {
        ngoProfile.registrationVerificationStatus = 're_verification_required';
      }

      if (identityDetailsDecision) {
        ngoProfile.identityDetailsVerificationStatus = identityDetailsDecision;
        ngoProfile.identityDetailsVerifiedAt =
          identityDetailsDecision === 'verified' ? now : null;
      } else if (input.nextState === 'rejected') {
        ngoProfile.identityDetailsVerificationStatus = 'rejected';
        ngoProfile.identityDetailsVerifiedAt = null;
      } else if (input.nextState === 're_verification_required') {
        ngoProfile.identityDetailsVerificationStatus = 're_verification_required';
      }

      if (representativeDecision) {
        ngoProfile.representativeVerificationStatus = representativeDecision;
        ngoProfile.representativeVerifiedAt =
          representativeDecision === 'verified' ? now : null;
      } else if (input.nextState === 'rejected') {
        ngoProfile.representativeVerificationStatus = 'rejected';
        ngoProfile.representativeVerifiedAt = null;
      } else if (input.nextState === 're_verification_required') {
        ngoProfile.representativeVerificationStatus = 're_verification_required';
      }

      if (signingAuthorityDecision) {
        ngoProfile.signingAuthorityVerificationStatus = signingAuthorityDecision;
        ngoProfile.signingAuthorityVerifiedAt =
          signingAuthorityDecision === 'verified' ? now : null;
        ngoProfile.signingAuthorityVerifiedByAdminId =
          signingAuthorityDecision === 'verified' ? input.adminUserId : null;
        if (signingAuthorityDecision === 'verified') {
          ngoProfile.certificateIssuanceAuthorized = true;
        } else if (
          signingAuthorityDecision === 'rejected' ||
          signingAuthorityDecision === 're_verification_required'
        ) {
          ngoProfile.certificateIssuanceAuthorized = false;
        }
      }
      if (typeof input.signingAuthorityProofNote === 'string') {
        ngoProfile.signingAuthorityProofNote = input.signingAuthorityProofNote.trim().slice(0, 500);
      }
      if (input.nextState === 'suspended' || input.nextState === 'revoked') {
        ngoProfile.certificateIssuanceAuthorized = false;
      }
      await ngoProfile.save();
    }
    badges = computeNgoVerificationBadges(user, ngoProfile, now);
    profileSummary = ngoProfile
      ? {
          displayName: ngoProfile.organizationName,
          registrationNumber: ngoProfile.registrationNumber,
          organizationType: ngoProfile.organizationType,
          authorizedSignatoryName: ngoProfile.authorizedSignatoryName || '',
          authorizedSignatoryDesignation: ngoProfile.authorizedSignatoryDesignation || '',
          registrationVerificationStatus: ngoProfile.registrationVerificationStatus || 'pending',
          registrationVerifiedAt: ngoProfile.registrationVerifiedAt || null,
          identityDetailsVerificationStatus:
            ngoProfile.identityDetailsVerificationStatus || 'pending',
          identityDetailsVerifiedAt: ngoProfile.identityDetailsVerifiedAt || null,
          representativeVerificationStatus:
            ngoProfile.representativeVerificationStatus || 'pending',
          representativeVerifiedAt: ngoProfile.representativeVerifiedAt || null,
          signingAuthorityVerificationStatus:
            ngoProfile.signingAuthorityVerificationStatus || 'pending',
          signingAuthorityVerifiedAt: ngoProfile.signingAuthorityVerifiedAt || null,
          signingAuthorityProofNote: ngoProfile.signingAuthorityProofNote || '',
          certificateIssuanceAuthorized: Boolean(ngoProfile.certificateIssuanceAuthorized),
          documentsCount: (ngoProfile.documents || []).length,
        }
      : null;
  }

  await AuditLog.create({
    actorUserId: input.adminUserId,
    actorRole: 'admin',
    action: 'VERIFICATION_WORKFLOW_UPDATED',
    targetUserId: user._id,
    details: {
      uniquePlatformId: user.uniquePlatformId || null,
      matchedBy: resolved.matchedBy,
      role: user.role,
      previousState,
      nextState: input.nextState,
      reason,
      expiresAt: user.verificationExpiresAt || null,
      collegeDecision,
      identityDecision,
      registrationDecision,
      identityDetailsDecision,
      representativeDecision,
      signingAuthorityDecision,
    },
    ipAddress: input.ipAddress || '',
  }).catch(() => undefined);

  const notifDoc = await Notification.create({
    recipientUserId: user._id,
    type: 'verification',
    priority: 'important',
    category: 'transactional',
    title: `Verification Status Updated: ${input.nextState.replace(/_/g, ' ')}`,
    message: `Your account verification status changed from '${previousState.replace(/_/g, ' ')}' to '${input.nextState.replace(/_/g, ' ')}'. Note: ${reason}`,
    isRead: false,
    emailSent: false,
  }).catch(() => null);
  if (notifDoc) {
    await enqueueEmailForExistingNotification({
      notificationId: notifDoc._id,
      recipientUserId: user._id,
      title: `Verification Status Updated: ${input.nextState.replace(/_/g, ' ')}`,
      message: notifDoc.message,
      type: 'verification',
      priority: 'important',
      category: 'transactional',
    }).catch(() => undefined);
  }

  return {ok: true, user, badges, previousState, profileSummary};
}

/**
 * Transitions expired 'verified' accounts to 're_verification_required' automatically.
 */
export async function detectAndFlagExpiredVerifications(
  now: Date = new Date()
): Promise<{flaggedCount: number; userIds: string[]}> {
  const expiredUsers = await User.find({
    role: {$in: ['student', 'ngo']},
    verificationState: 'verified',
    verificationExpiresAt: {$ne: null, $lte: now},
  }).limit(100);

  const userIds: string[] = [];
  for (const user of expiredUsers) {
    user.verificationState = 're_verification_required';
    user.status = 'more_docs_needed';
    user.verificationHistory = [
      ...(user.verificationHistory || []),
      {
        fromState: 'verified',
        toState: 're_verification_required' as VerificationWorkflowState,
        reason: 'Verification validity period expired automatically.',
        actorUserId: null,
        actorRole: 'system' as const,
        changedAt: now,
      },
    ].slice(-50);
    await user.save();
    userIds.push(String(user._id));

    await AuditLog.create({
      actorUserId: null,
      actorRole: 'system',
      action: 'VERIFICATION_EXPIRED_AUTO',
      targetUserId: user._id,
      details: {expiredAt: user.verificationExpiresAt},
      ipAddress: '',
    }).catch(() => undefined);

    const expNotif = await Notification.create({
      recipientUserId: user._id,
      type: 'verification',
      priority: 'important',
      category: 'transactional',
      title: 'Re-verification Required',
      message:
        'Your verification period has expired. Please upload updated documents to renew your verified badge.',
      isRead: false,
      emailSent: false,
    }).catch(() => null);
    if (expNotif) {
      await enqueueEmailForExistingNotification({
        notificationId: expNotif._id,
        recipientUserId: user._id,
        title: 'Re-verification Required',
        message: expNotif.message,
        type: 'verification',
        priority: 'important',
        category: 'transactional',
      }).catch(() => undefined);
    }
  }

  return {flaggedCount: userIds.length, userIds};
}
