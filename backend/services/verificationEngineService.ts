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

export const ALLOWED_VERIFICATION_TRANSITIONS: Record<
  VerificationWorkflowState,
  VerificationWorkflowState[]
> = {
  pending: ['under_review', 'verified', 'rejected', 're_verification_required', 'suspended', 'revoked'],
  under_review: ['verified', 'rejected', 're_verification_required', 'suspended', 'revoked'],
  verified: ['re_verification_required', 'suspended', 'revoked'],
  rejected: ['pending', 'under_review', 'verified', 'suspended', 'revoked'],
  re_verification_required: ['under_review', 'verified', 'rejected', 'suspended', 'revoked'],
  suspended: ['under_review', 'verified', 'revoked'],
  revoked: ['under_review'],
};

// Reject any full 12-digit Aadhaar pattern (spaced, dashed, or continuous)
const RAW_AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const CONTINUOUS_12_DIGITS_REGEX = /\d{12}/;

export function containsRawAadhaarNumber(value: unknown): boolean {
  const str = String(value ?? '').trim();
  if (!str) return false;
  return RAW_AADHAAR_REGEX.test(str) || CONTINUOUS_12_DIGITS_REGEX.test(str.replace(/[\s-]/g, ''));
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
      error: `Invalid verification workflow transition from '${normalizedFrom}' to '${toState}'.`,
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
  const identityStatus = user?.identityVerification?.status;
  const identityVerified =
    identityStatus === 'verified' &&
    Boolean(user?.identityVerification?.consentGiven) &&
    workflowState !== 'suspended' &&
    workflowState !== 'revoked';

  const collegeVerified =
    (profile?.collegeVerificationStatus === 'verified' ||
      (workflowState === 'verified' && user?.status === 'approved')) &&
    workflowState !== 'suspended' &&
    workflowState !== 'revoked' &&
    workflowState !== 're_verification_required';

  const fullyVerified =
    workflowState === 'verified' &&
    user?.status === 'approved' &&
    collegeVerified;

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
        'College affiliation and submitted academic credentials reviewed by Volunteerly administrators. Does not imply government endorsement.',
      earned: collegeVerified,
      verifiedAt: profile?.collegeVerifiedAt
        ? new Date(profile.collegeVerifiedAt).toISOString()
        : user?.approvedAt
          ? new Date(user.approvedAt).toISOString()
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

  // Document upload alone never grants verification — explicit review status required.
  const regVerified =
    notBlocked &&
    (ngoProfile?.registrationVerificationStatus === 'verified' ||
      (workflowState === 'verified' && user?.status === 'approved'));

  const signingVerified =
    notBlocked &&
    ngoProfile?.signingAuthorityVerificationStatus === 'verified' &&
    Boolean(ngoProfile?.certificateIssuanceAuthorized);

  const platformVerifiedNgo =
    workflowState === 'verified' &&
    user?.status === 'approved' &&
    regVerified;

  return [
    {
      code: 'NGO_REGISTRATION_VERIFIED',
      label: 'NGO Registration Verified',
      description:
        'Organization registration records reviewed by Volunteerly administrators. Uploading a document alone does not grant this badge. Not a government endorsement.',
      earned: regVerified,
      verifiedAt: ngoProfile?.registrationVerifiedAt
        ? new Date(ngoProfile.registrationVerifiedAt).toISOString()
        : user?.approvedAt
          ? new Date(user.approvedAt).toISOString()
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
        'Organization has completed Volunteerly platform onboarding and verification review. Platform review only, not government endorsement.',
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
): Promise<{ok: true; identityVerification: IUser['identityVerification']} | {ok: false; status: number; error: string}> {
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
      error: 'Select a valid verification method: masked_document, authorized_provider, or alternative_review.',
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
  adminUserId: mongoose.Types.ObjectId;
  nextState: VerificationWorkflowState;
  reason?: string;
  expiresInDays?: number | null;
  verifyIdentity?: boolean;
  verifyCollege?: boolean;
  verifyRegistration?: boolean;
  verifySigningAuthority?: boolean;
  signingAuthorityProofNote?: string;
  ipAddress?: string;
}

export async function reviewVerificationState(
  input: ReviewVerificationStateInput
): Promise<
  | {ok: true; user: IUser; badges: VerificationBadge[]; previousState: VerificationWorkflowState}
  | {ok: false; status: number; error: string}
> {
  if (!mongoose.isValidObjectId(input.targetUserId)) {
    return {ok: false, status: 400, error: 'Invalid user ID.'};
  }

  const user = await User.findById(input.targetUserId);
  if (!user) {
    return {ok: false, status: 404, error: 'Account not found.'};
  }
  if (user.role === 'admin') {
    return {ok: false, status: 400, error: 'Admin accounts cannot be modified via verification workflow.'};
  }

  const now = new Date();
  const previousState = resolveEffectiveWorkflowState(user, now);
  const transition = validateVerificationTransition(previousState, input.nextState);
  if (!transition.valid) {
    return {ok: false, status: 409, error: transition.error || 'Invalid state transition.'};
  }

  const reason = String(input.reason || '').trim().slice(0, 500) || `State changed to ${input.nextState} by admin.`;
  user.verificationState = input.nextState;
  user.verificationReviewedAt = now;
  user.verificationReviewedByAdminId = input.adminUserId;

  if (input.nextState === 'verified') {
    user.status = 'approved';
    user.approvedAt = user.approvedAt || now;
    user.approvedByAdminId = user.approvedByAdminId || input.adminUserId;
    if (typeof input.expiresInDays === 'number' && Number.isFinite(input.expiresInDays) && input.expiresInDays > 0) {
      const clampedDays = Math.min(1825, Math.max(1, Math.floor(input.expiresInDays)));
      user.verificationExpiresAt = new Date(now.getTime() + clampedDays * 24 * 60 * 60 * 1000);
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

  if (input.verifyIdentity !== undefined && user.role === 'student') {
    const existingMeta = user.identityVerification || {
      method: 'alternative_review' as IdentityVerificationMethod,
      status: 'pending' as VerificationWorkflowState,
      consentGiven: false,
    };
    user.identityVerification = {
      ...existingMeta,
      status: input.verifyIdentity ? 'verified' : input.nextState === 'rejected' ? 'rejected' : 're_verification_required',
      verifiedAt: input.verifyIdentity ? now : null,
      verifiedByAdminId: input.verifyIdentity ? input.adminUserId : null,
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
  if (user.role === 'student') {
    const studentProfile = await StudentProfile.findOne({userId: user._id});
    if (studentProfile) {
      if (input.verifyCollege === true || input.nextState === 'verified') {
        studentProfile.collegeVerificationStatus = 'verified';
        studentProfile.collegeVerifiedAt = now;
      } else if (input.nextState === 'rejected') {
        studentProfile.collegeVerificationStatus = 'rejected';
      } else if (input.nextState === 're_verification_required') {
        studentProfile.collegeVerificationStatus = 're_verification_required';
      }
      await studentProfile.save();
    }
    badges = computeStudentVerificationBadges(user, studentProfile, now);
  } else if (user.role === 'ngo') {
    const ngoProfile = await NgoProfile.findOne({userId: user._id});
    if (ngoProfile) {
      if (input.verifyRegistration === true || input.nextState === 'verified') {
        ngoProfile.registrationVerificationStatus = 'verified';
        ngoProfile.registrationVerifiedAt = now;
      } else if (input.nextState === 'rejected') {
        ngoProfile.registrationVerificationStatus = 'rejected';
      } else if (input.nextState === 're_verification_required') {
        ngoProfile.registrationVerificationStatus = 're_verification_required';
      }

      if (input.verifySigningAuthority !== undefined) {
        ngoProfile.signingAuthorityVerificationStatus = input.verifySigningAuthority
          ? 'verified'
          : 're_verification_required';
        ngoProfile.signingAuthorityVerifiedAt = input.verifySigningAuthority ? now : null;
        ngoProfile.signingAuthorityVerifiedByAdminId = input.verifySigningAuthority
          ? input.adminUserId
          : null;
        if (input.verifySigningAuthority) {
          ngoProfile.certificateIssuanceAuthorized = true;
        }
      }
      if (typeof input.signingAuthorityProofNote === 'string') {
        ngoProfile.signingAuthorityProofNote = input.signingAuthorityProofNote.trim().slice(0, 500);
      }
      await ngoProfile.save();
    }
    badges = computeNgoVerificationBadges(user, ngoProfile, now);
  }

  await AuditLog.create({
    actorUserId: input.adminUserId,
    actorRole: 'admin',
    action: 'VERIFICATION_WORKFLOW_UPDATED',
    targetUserId: user._id,
    details: {
      previousState,
      nextState: input.nextState,
      reason,
      expiresAt: user.verificationExpiresAt || null,
      verifyIdentity: input.verifyIdentity,
      verifyCollege: input.verifyCollege,
      verifyRegistration: input.verifyRegistration,
      verifySigningAuthority: input.verifySigningAuthority,
    },
    ipAddress: input.ipAddress || '',
  }).catch(() => undefined);

  const notifDoc = await Notification.create({
    recipientUserId: user._id,
    type: 'verification',
    priority: 'important',
    category: 'transactional',
    title: `Verification Status Updated: ${input.nextState.replace(/_/g, ' ')}`,
    message: `Your account verification status changed from '${previousState}' to '${input.nextState}'. Note: ${reason}`,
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

  return {ok: true, user, badges, previousState};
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
