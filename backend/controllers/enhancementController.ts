import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {AutomationJobState} from '../models/AutomationJobState.ts';
import {Event} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {NotificationLog} from '../models/NotificationLog.ts';
import {Registration} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User, type VerificationWorkflowState} from '../models/User.ts';
import {
  computeNgoReliabilityProfile,
  computeVolunteerEffectivenessProfile,
  submitEffectivenessDispute,
} from '../services/effectivenessService.ts';
import {findNearbyEventsForStudent} from '../services/locationNotificationService.ts';
import {
  ALLOWED_VERIFICATION_TRANSITIONS,
  computeNgoVerificationBadges,
  computeStudentVerificationBadges,
  resolveAdminTargetUser,
  resolveEffectiveWorkflowState,
  reviewVerificationState,
  submitStudentIdentityVerification,
  type VerificationRequirementStatus,
} from '../services/verificationEngineService.ts';
import {optionalPlainString} from '../utils/sanitize.ts';

// --- STUDENT ENDPOINTS ---

export async function getStudentVerificationStatus(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const userId = req.authUser!._id;
  const [user, profile] = await Promise.all([
    User.findById(userId)
      .select('status verificationState verificationExpiresAt verificationReviewedAt verificationHistory identityVerification approvedAt')
      .lean(),
    StudentProfile.findOne({userId})
      .select('collegeVerificationStatus collegeVerifiedAt institution studentRollNumber')
      .lean(),
  ]);
  if (!user) {
    res.status(404).json({success: false, error: 'Account not found.'});
    return;
  }

  res.status(200).json({
    success: true,
    workflowState: resolveEffectiveWorkflowState(user),
    accountStatus: user.status,
    verificationExpiresAt: user.verificationExpiresAt || null,
    collegeVerificationStatus: profile?.collegeVerificationStatus || (user.status === 'approved' ? 'verified' : 'pending'),
    identityVerification: user.identityVerification || {
      method: 'none',
      status: 'pending',
      consentGiven: false,
    },
    badges: computeStudentVerificationBadges(user, profile),
    history: (user.verificationHistory || []).slice(-20).reverse(),
  });
}

export async function submitStudentIdentityConsent(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const result = await submitStudentIdentityVerification({
    studentUserId: req.authUser!._id,
    method: req.body?.method,
    consentGiven: req.body?.consentGiven === true,
    providerReference: req.body?.providerReference,
    maskedLast4: req.body?.maskedLast4,
    notes: req.body?.notes,
    ipAddress: req.ip || '',
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }
  res.status(200).json({
    success: true,
    message: 'Privacy-preserving identity verification request submitted for admin review.',
    identityVerification: result.identityVerification,
  });
}

export async function getMyEffectivenessProfile(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const profile = await computeVolunteerEffectivenessProfile(req.authUser!._id);
  res.status(200).json({success: true, effectiveness: profile});
}

export async function createMyEffectivenessDispute(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const result = await submitEffectivenessDispute({
    studentUserId: req.authUser!._id,
    dimension: req.body?.dimension,
    reason: req.body?.reason,
    evidenceNote: req.body?.evidenceNote,
    ipAddress: req.ip || '',
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }
  res.status(201).json({
    success: true,
    message: 'Dispute recorded and queued for administrator review.',
    auditLogId: result.auditLogId,
  });
}

export async function listStudentNearbyEvents(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const rawLimit = Number(req.query?.limit ?? 12);
  const limit = Number.isFinite(rawLimit) ? Math.min(30, Math.max(1, Math.floor(rawLimit))) : 12;
  const events = await findNearbyEventsForStudent({
    studentUserId: String(req.authUser!._id),
    limit,
  });
  res.status(200).json({success: true, events});
}

// --- NGO ENDPOINTS ---

export async function getNgoVerificationStatus(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const userId = req.authUser!._id;
  const [user, ngoProfile] = await Promise.all([
    User.findById(userId)
      .select('status verificationState verificationExpiresAt verificationReviewedAt verificationHistory approvedAt')
      .lean(),
    NgoProfile.findOne({userId})
      .select(
        'registrationVerificationStatus registrationVerifiedAt identityDetailsVerificationStatus identityDetailsVerifiedAt representativeVerificationStatus representativeVerifiedAt signingAuthorityVerificationStatus signingAuthorityVerifiedAt certificateIssuanceAuthorized signingAuthorityProofNote'
      )
      .lean(),
  ]);
  if (!user) {
    res.status(404).json({success: false, error: 'Account not found.'});
    return;
  }

  res.status(200).json({
    success: true,
    workflowState: resolveEffectiveWorkflowState(user),
    accountStatus: user.status,
    verificationExpiresAt: user.verificationExpiresAt || null,
    registrationVerificationStatus:
      ngoProfile?.registrationVerificationStatus || 'pending',
    identityDetailsVerificationStatus:
      ngoProfile?.identityDetailsVerificationStatus || 'pending',
    representativeVerificationStatus:
      ngoProfile?.representativeVerificationStatus || 'pending',
    signingAuthorityVerificationStatus:
      ngoProfile?.signingAuthorityVerificationStatus || 'pending',
    signingAuthorityProofNote: ngoProfile?.signingAuthorityProofNote || '',
    certificateIssuanceAuthorized: Boolean(ngoProfile?.certificateIssuanceAuthorized),
    badges: computeNgoVerificationBadges(user, ngoProfile),
    history: (user.verificationHistory || []).slice(-20).reverse(),
  });
}

export async function getMyNgoReliabilityProfile(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const reliability = await computeNgoReliabilityProfile(req.authUser!._id);
  res.status(200).json({success: true, reliability});
}

/**
 * Privacy-safe candidate effectiveness view for event owners only.
 * Never returns phone, street address, Aadhaar, or coarse home location.
 */
export async function getNgoEventCandidatesEffectiveness(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }
  const event = await Event.findById(eventId).select('ngoUserId title').lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(req.authUser!._id)) {
    res.status(403).json({success: false, error: 'Access restricted to event owner.'});
    return;
  }

  const regs = await Registration.find({eventId})
    .select('studentUserId status selectionScore')
    .limit(100)
    .lean();

  const candidateIds = Array.from(new Set(regs.map((r) => String(r.studentUserId))));
  const profiles = await StudentProfile.find({userId: {$in: candidateIds}})
    .select('userId fullName institution profileImage')
    .lean();
  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));

  const candidates = await Promise.all(
    regs.map(async (r) => {
      const sid = String(r.studentUserId);
      const eff = await computeVolunteerEffectivenessProfile(sid);
      const prof = profileMap.get(sid);
      return {
        studentUserId: sid,
        fullName: prof?.fullName || 'Volunteer',
        institution: prof?.institution || '',
        avatarUrl: prof?.profileImage?.thumbnailUrl || prof?.profileImage?.url || null,
        registrationStatus: r.status,
        selectionScore: r.selectionScore ?? null,
        scores: {
          reliability: eff.scores.reliability.score,
          performance: eff.scores.performance.score,
          experience: eff.scores.experience.score,
        },
        autoExclusionAllowed: false,
      };
    })
  );

  res.status(200).json({success: true, eventTitle: event.title, candidates});
}

// --- ADMIN ENDPOINTS ---

const VALID_WORKFLOW_STATES = new Set<VerificationWorkflowState>([
  'pending',
  'under_review',
  'verified',
  'rejected',
  're_verification_required',
  'suspended',
  'revoked',
]);

const VALID_REQ_DECISIONS = new Set<VerificationRequirementStatus>([
  'pending',
  'under_review',
  'verified',
  'rejected',
  're_verification_required',
]);

function parseOptionalDecision(raw: unknown): VerificationRequirementStatus | undefined {
  const s = optionalPlainString(raw) as VerificationRequirementStatus;
  return VALID_REQ_DECISIONS.has(s) ? s : undefined;
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function adminLookupVerificationUsers(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const q = optionalPlainString(req.query?.q).slice(0, 120);
  const roleParam = optionalPlainString(req.query?.role);
  const roleFilter = roleParam === 'student' || roleParam === 'ngo' ? roleParam : null;

  const userQuery: Record<string, unknown> = {
    role: roleFilter || {$in: ['student', 'ngo']},
  };

  if (q) {
    const safeRegex = new RegExp(escapeRegexLiteral(q), 'i');
    const [matchedStudents, matchedNgos] = await Promise.all([
      roleFilter === 'ngo'
        ? []
        : StudentProfile.find({
            $or: [{fullName: safeRegex}, {studentRollNumber: safeRegex}, {institution: safeRegex}],
          })
            .select('userId')
            .limit(40)
            .lean(),
      roleFilter === 'student'
        ? []
        : NgoProfile.find({
            $or: [
              {organizationName: safeRegex},
              {registrationNumber: safeRegex},
              {authorizedSignatoryName: safeRegex},
            ],
          })
            .select('userId')
            .limit(40)
            .lean(),
    ]);
    const matchedProfileUserIds = [
      ...matchedStudents.map((s) => s.userId),
      ...matchedNgos.map((n) => n.userId),
    ];

    userQuery.$or = [
      {uniquePlatformId: safeRegex},
      {email: safeRegex},
      ...(matchedProfileUserIds.length > 0 ? [{_id: {$in: matchedProfileUserIds}}] : []),
      ...(mongoose.isValidObjectId(q) ? [{_id: new mongoose.Types.ObjectId(q)}] : []),
    ];
  }

  const users = await User.find(userQuery)
    .select(
      'email role uniquePlatformId status verificationState verificationExpiresAt verificationReviewedAt verificationHistory identityVerification approvedAt updatedAt'
    )
    .sort({updatedAt: -1})
    .limit(25)
    .lean();

  const studentIds = users.filter((u) => u.role === 'student').map((u) => u._id);
  const ngoIds = users.filter((u) => u.role === 'ngo').map((u) => u._id);

  const [students, ngos] = await Promise.all([
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select('userId fullName institution studentRollNumber collegeVerificationStatus collegeVerifiedAt documents')
          .lean()
      : [],
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}})
          .select(
            'userId organizationName registrationNumber organizationType authorizedSignatoryName authorizedSignatoryDesignation registrationVerificationStatus registrationVerifiedAt identityDetailsVerificationStatus identityDetailsVerifiedAt representativeVerificationStatus representativeVerifiedAt signingAuthorityVerificationStatus signingAuthorityVerifiedAt signingAuthorityProofNote certificateIssuanceAuthorized documents'
          )
          .lean()
      : [],
  ]);

  const studentMap = new Map(students.map((s) => [String(s.userId), s]));
  const ngoMap = new Map(ngos.map((n) => [String(n.userId), n]));

  const results = users.map((u) => {
    const workflowState = resolveEffectiveWorkflowState(u);
    const allowedNextStates = ALLOWED_VERIFICATION_TRANSITIONS[workflowState] || [];
    if (u.role === 'student') {
      const sp = studentMap.get(String(u._id)) || null;
      return {
        id: String(u._id),
        uniquePlatformId: u.uniquePlatformId || null,
        email: u.email,
        role: 'student' as const,
        displayName: sp?.fullName || u.email,
        secondaryLabel: sp ? `${sp.institution} · Roll: ${sp.studentRollNumber}` : '',
        status: u.status,
        verificationState: workflowState,
        allowedNextStates,
        verificationExpiresAt: u.verificationExpiresAt || null,
        verificationBadges: computeStudentVerificationBadges(u, sp),
        history: (u.verificationHistory || []).slice(-15).reverse(),
        profileSummary: sp
          ? {
              collegeVerificationStatus: sp.collegeVerificationStatus || 'pending',
              collegeVerifiedAt: sp.collegeVerifiedAt || null,
              institution: sp.institution,
              studentRollNumber: sp.studentRollNumber,
              identityVerification: {
                method: u.identityVerification?.method || 'none',
                status: u.identityVerification?.status || 'pending',
                consentGiven: Boolean(u.identityVerification?.consentGiven),
                maskedLast4: u.identityVerification?.maskedLast4 || '',
                providerReference: u.identityVerification?.providerReference || '',
                verifiedAt: u.identityVerification?.verifiedAt || null,
              },
              documentsCount: (sp.documents || []).length,
            }
          : null,
      };
    }

    const np = ngoMap.get(String(u._id)) || null;
    return {
      id: String(u._id),
      uniquePlatformId: u.uniquePlatformId || null,
      email: u.email,
      role: 'ngo' as const,
      displayName: np?.organizationName || u.email,
      secondaryLabel: np ? `${np.organizationType} · Reg: ${np.registrationNumber}` : '',
      status: u.status,
      verificationState: workflowState,
      allowedNextStates,
      verificationExpiresAt: u.verificationExpiresAt || null,
      verificationBadges: computeNgoVerificationBadges(u, np),
      history: (u.verificationHistory || []).slice(-15).reverse(),
      profileSummary: np
        ? {
            registrationNumber: np.registrationNumber,
            organizationType: np.organizationType,
            authorizedSignatoryName: np.authorizedSignatoryName || '',
            authorizedSignatoryDesignation: np.authorizedSignatoryDesignation || '',
            registrationVerificationStatus: np.registrationVerificationStatus || 'pending',
            registrationVerifiedAt: np.registrationVerifiedAt || null,
            identityDetailsVerificationStatus: np.identityDetailsVerificationStatus || 'pending',
            identityDetailsVerifiedAt: np.identityDetailsVerifiedAt || null,
            representativeVerificationStatus: np.representativeVerificationStatus || 'pending',
            representativeVerifiedAt: np.representativeVerifiedAt || null,
            signingAuthorityVerificationStatus: np.signingAuthorityVerificationStatus || 'pending',
            signingAuthorityVerifiedAt: np.signingAuthorityVerifiedAt || null,
            signingAuthorityProofNote: np.signingAuthorityProofNote || '',
            certificateIssuanceAuthorized: Boolean(np.certificateIssuanceAuthorized),
            identityVerification: {
              method: u.identityVerification?.method || 'none',
              status: u.identityVerification?.status || 'pending',
              consentGiven: Boolean(u.identityVerification?.consentGiven),
              maskedLast4: u.identityVerification?.maskedLast4 || '',
              providerReference: u.identityVerification?.providerReference || '',
              verifiedAt: u.identityVerification?.verifiedAt || null,
            },
            documentsCount: (np.documents || []).length,
          }
        : null,
    };
  });

  res.status(200).json({success: true, users: results});
}

export async function adminUpdateVerificationWorkflowState(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  const nextState = optionalPlainString(req.body?.nextState) as VerificationWorkflowState;
  if (!VALID_WORKFLOW_STATES.has(nextState)) {
    res.status(400).json({
      success: false,
      error:
        'Invalid nextState. Use pending, under_review, verified, rejected, re_verification_required, suspended, or revoked.',
    });
    return;
  }

  const expectedRoleRaw = optionalPlainString(req.body?.expectedRole);
  const expectedRole =
    expectedRoleRaw === 'student' || expectedRoleRaw === 'ngo' ? expectedRoleRaw : undefined;

  const result = await reviewVerificationState({
    targetUserId: userId,
    expectedRole,
    adminUserId: req.authUser!._id,
    nextState,
    reason: optionalPlainString(req.body?.reason),
    expiresInDays:
      req.body?.expiresInDays !== undefined && req.body?.expiresInDays !== null
        ? Number(req.body.expiresInDays)
        : null,
    verifyIdentity:
      typeof req.body?.verifyIdentity === 'boolean' ? req.body.verifyIdentity : undefined,
    identityDecision: parseOptionalDecision(req.body?.identityDecision),
    verifyCollege:
      typeof req.body?.verifyCollege === 'boolean' ? req.body.verifyCollege : undefined,
    collegeDecision: parseOptionalDecision(req.body?.collegeDecision),
    verifyRegistration:
      typeof req.body?.verifyRegistration === 'boolean' ? req.body.verifyRegistration : undefined,
    registrationDecision: parseOptionalDecision(req.body?.registrationDecision),
    verifyIdentityDetails:
      typeof req.body?.verifyIdentityDetails === 'boolean'
        ? req.body.verifyIdentityDetails
        : undefined,
    identityDetailsDecision: parseOptionalDecision(req.body?.identityDetailsDecision),
    verifyRepresentative:
      typeof req.body?.verifyRepresentative === 'boolean'
        ? req.body.verifyRepresentative
        : undefined,
    representativeDecision: parseOptionalDecision(req.body?.representativeDecision),
    verifySigningAuthority:
      typeof req.body?.verifySigningAuthority === 'boolean'
        ? req.body.verifySigningAuthority
        : undefined,
    signingAuthorityDecision: parseOptionalDecision(req.body?.signingAuthorityDecision),
    signingAuthorityProofNote: optionalPlainString(req.body?.signingAuthorityProofNote),
    ipAddress: req.ip || '',
  });

  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      error: result.error,
    });
    return;
  }

  const effectiveState = resolveEffectiveWorkflowState(result.user);
  res.status(200).json({
    success: true,
    message: `Verification state updated from '${result.previousState.replace(/_/g, ' ')}' to '${nextState.replace(/_/g, ' ')}'.`,
    user: {
      id: String(result.user._id),
      uniquePlatformId: result.user.uniquePlatformId || null,
      email: result.user.email,
      role: result.user.role,
      status: result.user.status,
      verificationState: effectiveState,
      allowedNextStates: ALLOWED_VERIFICATION_TRANSITIONS[effectiveState] || [],
      verificationExpiresAt: result.user.verificationExpiresAt || null,
      history: (result.user.verificationHistory || []).slice(-15).reverse(),
    },
    badges: result.badges,
    profileSummary: result.profileSummary,
  });
}

export async function adminGetUserEffectiveness(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const resolved = await resolveAdminTargetUser(req.params.userId, {expectedRole: 'student'});
  if (!resolved.ok) {
    res.status(resolved.status).json({success: false, error: resolved.error});
    return;
  }
  const effectiveness = await computeVolunteerEffectivenessProfile(resolved.user._id);
  res.status(200).json({success: true, effectiveness});
}

export async function adminGetNgoReliability(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const resolved = await resolveAdminTargetUser(req.params.userId, {expectedRole: 'ngo'});
  if (!resolved.ok) {
    res.status(resolved.status).json({success: false, error: resolved.error});
    return;
  }
  const reliability = await computeNgoReliabilityProfile(resolved.user._id);
  res.status(200).json({success: true, reliability});
}

export interface UnifiedExceptionItem {
  id: string;
  category:
    | 'event_anomaly'
    | 'email_delivery_failure'
    | 'automation_job_failure'
    | 'verification_expired'
    | 'effectiveness_dispute'
    | 'event_cancellation';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  entityId: string;
  affectedPlatformId?: string | null;
  recommendedAction?: string;
  deepLink?: string;
  detectedAt: string;
}

export async function adminGetUnifiedExceptionQueue(
  _req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const [anomalyEvents, failedLogs, failedJobs, expiredUsers, disputes, cancelledEvents] =
    await Promise.all([
      Event.find({'automationAnomalies.0': {$exists: true}})
        .select('title automationAnomalies updatedAt')
        .sort({updatedAt: -1})
        .limit(40)
        .lean(),
      NotificationLog.find({status: 'failed'})
        .select('recipientUserId subject lastError updatedAt')
        .sort({updatedAt: -1})
        .limit(25)
        .lean(),
      AutomationJobState.find({status: 'failed'})
        .select('jobKey lastError consecutiveFailures lastRunAt')
        .lean(),
      User.find({verificationState: 're_verification_required'})
        .select('email role verificationExpiresAt updatedAt')
        .sort({updatedAt: -1})
        .limit(25)
        .lean(),
      AuditLog.find({action: 'EFFECTIVENESS_DISPUTE_SUBMITTED'})
        .sort({createdAt: -1})
        .limit(25)
        .lean(),
      Event.find({status: 'cancelled'})
        .select('title cancellationReason cancelledAt updatedAt')
        .sort({cancelledAt: -1, updatedAt: -1})
        .limit(15)
        .lean(),
    ]);

  const lookupUserIds = new Set<string>();
  for (const log of failedLogs) {
    if (log.recipientUserId && mongoose.isValidObjectId(String(log.recipientUserId))) {
      lookupUserIds.add(String(log.recipientUserId));
    }
  }
  for (const d of disputes) {
    if (d.targetUserId && mongoose.isValidObjectId(String(d.targetUserId))) {
      lookupUserIds.add(String(d.targetUserId));
    }
  }
  const userLookupRows =
    lookupUserIds.size > 0
      ? await User.find({_id: {$in: Array.from(lookupUserIds)}})
          .select('uniquePlatformId email')
          .lean()
          .catch(() => [])
      : [];
  const pidMap = new Map(
    userLookupRows.map((u) => [String(u._id), u.uniquePlatformId || u.email || String(u._id)])
  );

  const items: UnifiedExceptionItem[] = [];

  for (const ev of anomalyEvents) {
    for (const a of ev.automationAnomalies || []) {
      if (a.resolved) continue;
      items.push({
        id: `evt-anom-${String(ev._id)}-${a.code}-${a.entityId || 'root'}`,
        category: 'event_anomaly',
        severity: a.severity,
        title: `${ev.title} • ${a.code}`,
        message: a.message,
        entityId: String(ev._id),
        recommendedAction:
          a.code.toLowerCase().includes('safety')
            ? 'Manual safety review required before approving'
            : 'Inspect event metrics and resolve or escalate',
        deepLink: `/dashboard?tab=automation&eventId=${String(ev._id)}`,
        detectedAt: new Date(a.detectedAt || ev.updatedAt).toISOString(),
      });
    }
  }

  for (const log of failedLogs) {
    const pid = log.recipientUserId ? pidMap.get(String(log.recipientUserId)) || null : null;
    items.push({
      id: `email-fail-${String(log._id)}`,
      category: 'email_delivery_failure',
      severity: 'warning',
      title: `Email Delivery Failed: ${log.subject || 'Notification'}`,
      message: `${pid || 'Account'}: ${log.lastError || 'Unknown SMTP/API delivery error.'}`,
      entityId: String(log._id),
      affectedPlatformId: pid,
      recommendedAction: 'Verify mail credentials and retry delivery',
      deepLink: `/dashboard?tab=notifications&logId=${String(log._id)}`,
      detectedAt: new Date(log.updatedAt || Date.now()).toISOString(),
    });
  }

  for (const job of failedJobs) {
    items.push({
      id: `job-fail-${job.jobKey}`,
      category: 'automation_job_failure',
      severity: job.consecutiveFailures >= 3 ? 'critical' : 'warning',
      title: `Scheduled Job Failed: ${job.jobKey}`,
      message: `${job.lastError || 'Execution failed.'} (${job.consecutiveFailures} consecutive failure(s))`,
      entityId: job.jobKey,
      recommendedAction: 'Inspect error details and retry the job idempotently',
      deepLink: `/dashboard?tab=automation`,
      detectedAt: new Date(job.lastRunAt || Date.now()).toISOString(),
    });
  }

  for (const u of expiredUsers) {
    const pid = u.uniquePlatformId || null;
    items.push({
      id: `verif-exp-${String(u._id)}`,
      category: 'verification_expired',
      severity: 'warning',
      title: `Re-verification Required: ${u.role.toUpperCase()}`,
      message: `${pid ? `${pid} (${u.email})` : u.email} requires renewed verification${
        u.verificationExpiresAt
          ? ` (expired ${new Date(u.verificationExpiresAt).toISOString().slice(0, 10)})`
          : ''
      }.`,
      entityId: pid || String(u._id),
      affectedPlatformId: pid,
      recommendedAction: 'Review updated documents in Verification Workflow',
      deepLink: `/dashboard?tab=verifications&userId=${encodeURIComponent(pid || String(u._id))}`,
      detectedAt: new Date(u.updatedAt || Date.now()).toISOString(),
    });
  }

  for (const d of disputes) {
    const details = (d.details || {}) as Record<string, unknown>;
    const pid = d.targetUserId ? pidMap.get(String(d.targetUserId)) || null : null;
    items.push({
      id: `dispute-${String(d._id)}`,
      category: 'effectiveness_dispute',
      severity: 'info',
      title: `Effectiveness Score Dispute (${String(details.dimension || 'general')})`,
      message: String(details.reason || 'Volunteer submitted a score review request.'),
      entityId: pid || String(d.targetUserId || d._id),
      affectedPlatformId: pid,
      recommendedAction: 'Review volunteer attendance evidence before deciding',
      deepLink: `/dashboard?tab=verifications&userId=${encodeURIComponent(pid || String(d.targetUserId || d._id))}`,
      detectedAt: new Date(d.createdAt || Date.now()).toISOString(),
    });
  }

  for (const ev of cancelledEvents) {
    items.push({
      id: `evt-cancel-${String(ev._id)}`,
      category: 'event_cancellation',
      severity: 'warning',
      title: `Cancelled Event: ${ev.title}`,
      message: ev.cancellationReason || 'Event was cancelled; verify volunteer notifications and follow-up actions.',
      entityId: String(ev._id),
      recommendedAction: 'Confirm volunteer cancellation notices were sent',
      deepLink: `/dashboard?tab=recruitment&eventId=${String(ev._id)}`,
      detectedAt: new Date(ev.cancelledAt || ev.updatedAt).toISOString(),
    });
  }

  items.sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime());

  res.status(200).json({
    success: true,
    total: items.length,
    counts: {
      event_anomaly: items.filter((i) => i.category === 'event_anomaly').length,
      email_delivery_failure: items.filter((i) => i.category === 'email_delivery_failure').length,
      automation_job_failure: items.filter((i) => i.category === 'automation_job_failure').length,
      verification_expired: items.filter((i) => i.category === 'verification_expired').length,
      effectiveness_dispute: items.filter((i) => i.category === 'effectiveness_dispute').length,
      event_cancellation: items.filter((i) => i.category === 'event_cancellation').length,
    },
    exceptions: items.slice(0, 100),
  });
}
