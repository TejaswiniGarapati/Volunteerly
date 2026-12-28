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
  computeNgoVerificationBadges,
  computeStudentVerificationBadges,
  resolveEffectiveWorkflowState,
  reviewVerificationState,
  submitStudentIdentityVerification,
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
      .select('registrationVerificationStatus registrationVerifiedAt signingAuthorityVerificationStatus signingAuthorityVerifiedAt certificateIssuanceAuthorized signingAuthorityProofNote')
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
      ngoProfile?.registrationVerificationStatus || (user.status === 'approved' ? 'verified' : 'pending'),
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

  const result = await reviewVerificationState({
    targetUserId: userId,
    adminUserId: req.authUser!._id,
    nextState,
    reason: optionalPlainString(req.body?.reason),
    expiresInDays:
      req.body?.expiresInDays !== undefined && req.body?.expiresInDays !== null
        ? Number(req.body.expiresInDays)
        : null,
    verifyIdentity:
      typeof req.body?.verifyIdentity === 'boolean' ? req.body.verifyIdentity : undefined,
    verifyCollege:
      typeof req.body?.verifyCollege === 'boolean' ? req.body.verifyCollege : undefined,
    verifyRegistration:
      typeof req.body?.verifyRegistration === 'boolean' ? req.body.verifyRegistration : undefined,
    verifySigningAuthority:
      typeof req.body?.verifySigningAuthority === 'boolean'
        ? req.body.verifySigningAuthority
        : undefined,
    signingAuthorityProofNote: optionalPlainString(req.body?.signingAuthorityProofNote),
    ipAddress: req.ip || '',
  });

  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }

  res.status(200).json({
    success: true,
    message: `Verification state updated from '${result.previousState}' to '${nextState}'.`,
    user: {
      id: result.user._id,
      email: result.user.email,
      role: result.user.role,
      status: result.user.status,
      verificationState: result.user.verificationState,
      verificationExpiresAt: result.user.verificationExpiresAt || null,
    },
    badges: result.badges,
  });
}

export async function adminGetUserEffectiveness(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }
  const effectiveness = await computeVolunteerEffectivenessProfile(userId);
  res.status(200).json({success: true, effectiveness});
}

export async function adminGetNgoReliability(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }
  const reliability = await computeNgoReliabilityProfile(userId);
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
        detectedAt: new Date(a.detectedAt || ev.updatedAt).toISOString(),
      });
    }
  }

  for (const log of failedLogs) {
    items.push({
      id: `email-fail-${String(log._id)}`,
      category: 'email_delivery_failure',
      severity: 'warning',
      title: `Email Delivery Failed: ${log.subject || 'Notification'}`,
      message: `User ${String(log.recipientUserId || 'unknown')}: ${log.lastError || 'Unknown SMTP/API delivery error.'}`,
      entityId: String(log._id),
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
      detectedAt: new Date(job.lastRunAt || Date.now()).toISOString(),
    });
  }

  for (const u of expiredUsers) {
    items.push({
      id: `verif-exp-${String(u._id)}`,
      category: 'verification_expired',
      severity: 'warning',
      title: `Re-verification Required: ${u.role.toUpperCase()}`,
      message: `${u.email} requires renewed verification${
        u.verificationExpiresAt
          ? ` (expired ${new Date(u.verificationExpiresAt).toISOString().slice(0, 10)})`
          : ''
      }.`,
      entityId: String(u._id),
      detectedAt: new Date(u.updatedAt || Date.now()).toISOString(),
    });
  }

  for (const d of disputes) {
    const details = (d.details || {}) as Record<string, unknown>;
    items.push({
      id: `dispute-${String(d._id)}`,
      category: 'effectiveness_dispute',
      severity: 'info',
      title: `Effectiveness Score Dispute (${String(details.dimension || 'general')})`,
      message: String(details.reason || 'Volunteer submitted a score review request.'),
      entityId: String(d.targetUserId || d._id),
      detectedAt: new Date(d.createdAt || Date.now()).toISOString(),
    });
  }

  for (const ev of cancelledEvents) {
    items.push({
      id: `evt-cancel-${String(ev._id)}`,
      category: 'event_cancellation',
      severity: 'warning',
      title: `Cancelled Event: ${ev.title}`,
      message: ev.cancellationReason || 'Event was cancelled; verify volunteer notifications and refunds if applicable.',
      entityId: String(ev._id),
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
