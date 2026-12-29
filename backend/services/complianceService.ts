import {AuditLog} from '../models/AuditLog.ts';
import {NgoProfile, type INgoProfile} from '../models/NgoProfile.ts';
import {StudentProfile, type IStudentProfile} from '../models/StudentProfile.ts';
import {User, type ComplianceStatus, type IUser} from '../models/User.ts';
import {
  evaluateNgoDocumentChecklist,
  evaluateStudentDocumentChecklist,
  type DocumentChecklistResult,
} from '../utils/requiredDocuments.ts';
import {enqueueNotification, isValidRecipientEmail} from './notificationService.ts';
import {buildImportantVolunteeringUpdateEmail} from '../utils/emailTemplates.ts';
import {env} from '../config/env.ts';

export const DEFAULT_COMPLIANCE_GRACE_DAYS = 30;
export const DEFAULT_REMINDER_INTERVAL_DAYS = 7;

export interface ComplianceEvaluation {
  required: boolean;
  status: ComplianceStatus;
  missingRequirements: string[];
  missingProfileFields: string[];
  checklist: DocumentChecklistResult;
  declarationAccepted: boolean;
  declarationAcceptedAt: string | null;
  identityConsentGiven: boolean;
  identityStatus: string;
  deadlineAt: string | null;
  gracePeriodDays: number;
  daysRemaining: number | null;
  isGracePeriodExpired: boolean;
  allowedFeatures: string[];
  restrictedFeatures: string[];
  reminderCount: number;
  initialEmailSentAt: string | null;
  lastReminderSentAt: string | null;
}

const REQUIRED_NGO_PROFILE_FIELDS: Array<{key: keyof INgoProfile; label: string}> = [
  {key: 'organizationName', label: 'Organization Name'},
  {key: 'registrationNumber', label: 'Registration Number'},
  {key: 'contactPersonName', label: 'Authorized Representative Name'},
  {key: 'contactPhone', label: 'Contact Phone'},
  {key: 'city', label: 'City'},
  {key: 'address', label: 'Registered Address'},
];

export function evaluateUserCompliance(
  user: Pick<
    IUser,
    'role' | 'status' | 'identityVerification' | 'compliance' | 'createdAt'
  >,
  profile: Record<string, any> | null | undefined,
  now: Date = new Date()
): ComplianceEvaluation {
  if (user.role === 'admin') {
    return {
      required: false,
      status: 'compliant',
      missingRequirements: [],
      missingProfileFields: [],
      checklist: {complete: true, allApproved: true, missing: [], slots: []},
      declarationAccepted: true,
      declarationAcceptedAt: null,
      identityConsentGiven: true,
      identityStatus: 'verified',
      deadlineAt: null,
      gracePeriodDays: DEFAULT_COMPLIANCE_GRACE_DAYS,
      daysRemaining: null,
      isGracePeriodExpired: false,
      allowedFeatures: ['All administrator features'],
      restrictedFeatures: [],
      reminderCount: 0,
      initialEmailSentAt: null,
      lastReminderSentAt: null,
    };
  }

  const docs = (profile?.documents || []) as Array<{
    _id?: unknown;
    docType: string;
    originalName?: string;
    verificationStatus?: string;
  }>;

  const checklist =
    user.role === 'student'
      ? evaluateStudentDocumentChecklist(docs)
      : evaluateNgoDocumentChecklist(docs);

  const missingProfileFields: string[] = [];
  if (user.role === 'ngo') {
    for (const field of REQUIRED_NGO_PROFILE_FIELDS) {
      const raw = profile?.[field.key];
      if (!raw || String(raw).trim().length === 0) {
        missingProfileFields.push(field.label);
      }
    }
  } else {
    if (!profile?.fullName || String(profile.fullName).trim().length === 0) {
      missingProfileFields.push('Full Name');
    }
    if (!profile?.institution || String(profile.institution).trim().length === 0) {
      missingProfileFields.push('College / Institution');
    }
    if (!profile?.studentRollNumber || String(profile.studentRollNumber).trim().length === 0) {
      missingProfileFields.push('Official College Roll Number');
    }
  }

  const declarationAccepted = Boolean(user.compliance?.declarationAccepted);
  const identityConsentGiven = Boolean(user.identityVerification?.consentGiven);
  const identityStatus = String(user.identityVerification?.status || 'pending');

  const missingRequirements: string[] = [...checklist.missing];
  for (const fieldLabel of missingProfileFields) {
    missingRequirements.push(`Organization/Profile field: ${fieldLabel}`);
  }
  if (!identityConsentGiven) {
    missingRequirements.push('Explicit consent for privacy-preserving identity verification');
  }
  if (!declarationAccepted) {
    missingRequirements.push('Acceptance of updated platform verification requirements');
  }

  const hasPendingDocs = docs.some(
    (d) => !d.verificationStatus || d.verificationStatus === 'pending'
  );
  const gracePeriodDays = Number(
    user.compliance?.gracePeriodDays || DEFAULT_COMPLIANCE_GRACE_DAYS
  );
  const existingDeadline = user.compliance?.deadlineAt
    ? new Date(user.compliance.deadlineAt)
    : null;
  const fallbackDeadline = new Date(
    now.getTime() + gracePeriodDays * 24 * 60 * 60 * 1000
  );
  const deadlineDate =
    missingRequirements.length > 0 ? existingDeadline || fallbackDeadline : existingDeadline;
  const daysRemaining = deadlineDate
    ? Math.ceil((deadlineDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
    : null;
  const isGracePeriodExpired =
    Boolean(deadlineDate) && now.getTime() > deadlineDate!.getTime();

  let status: ComplianceStatus;
  if (missingRequirements.length > 0) {
    status = isGracePeriodExpired ? 'restricted' : 'action_required';
  } else if (
    !checklist.allApproved ||
    hasPendingDocs ||
    identityStatus !== 'verified' ||
    (user.role === 'ngo' &&
      (profile?.registrationVerificationStatus !== 'verified' ||
        profile?.signingAuthorityVerificationStatus !== 'verified'))
  ) {
    status = 'pending_review';
  } else {
    status = 'compliant';
  }

  const allowedFeatures =
    user.role === 'student'
      ? [
          'View existing applications, attendance history, credits, and certificates',
          'Update profile and upload missing compliance documents',
          'View notifications and verification status',
        ]
      : [
          'View existing events, volunteers, attendance logs, and issued records',
          'Update organization profile and upload missing compliance documents',
          'Review feedback and notifications',
        ];

  const restrictedFeatures =
    status === 'restricted'
      ? user.role === 'student'
        ? ['Submitting new event applications until required verification documents are uploaded']
        : [
            'Publishing new events until mandatory documents are uploaded',
            'Issuing new certificates until signing-authority proof is verified',
          ]
      : [];

  return {
    required: status !== 'compliant',
    status,
    missingRequirements,
    missingProfileFields,
    checklist,
    declarationAccepted,
    declarationAcceptedAt: user.compliance?.declarationAcceptedAt
      ? new Date(user.compliance.declarationAcceptedAt).toISOString()
      : null,
    identityConsentGiven,
    identityStatus,
    deadlineAt: deadlineDate ? deadlineDate.toISOString() : null,
    gracePeriodDays,
    daysRemaining,
    isGracePeriodExpired,
    allowedFeatures,
    restrictedFeatures,
    reminderCount: Number(user.compliance?.reminderCount || 0),
    initialEmailSentAt: user.compliance?.initialEmailSentAt
      ? new Date(user.compliance.initialEmailSentAt).toISOString()
      : null,
    lastReminderSentAt: user.compliance?.lastReminderSentAt
      ? new Date(user.compliance.lastReminderSentAt).toISOString()
      : null,
  };
}

export async function getUserComplianceSnapshot(
  userId: string,
  now: Date = new Date()
): Promise<{user: IUser; evaluation: ComplianceEvaluation} | null> {
  const user = await User.findById(userId);
  if (!user) return null;
  const profile =
    user.role === 'student'
      ? await StudentProfile.findOne({userId: user._id}).select('-documents.cloudinaryPublicId').lean()
      : user.role === 'ngo'
        ? await NgoProfile.findOne({userId: user._id}).select('-documents.cloudinaryPublicId').lean()
        : null;

  const evaluation = evaluateUserCompliance(user, profile, now);
  return {user, evaluation};
}

/**
 * Admin-triggered compliance scan for existing approved Student and NGO accounts.
 * Safe by default: dryRun=true previews who needs action without queueing real bulk emails.
 * Never deletes or permanently disables accounts, never mutates passwords or Platform IDs.
 */
export async function runExistingUserComplianceScan(options: {
  dryRun?: boolean;
  gracePeriodDays?: number;
  reminderIntervalDays?: number;
  limit?: number;
  actorUserId?: string | null;
  now?: Date;
} = {}): Promise<{
  dryRun: boolean;
  scanned: number;
  compliant: number;
  actionRequired: number;
  pendingReview: number;
  restricted: number;
  emailsQueued: number;
  skippedDuplicateEmails: number;
  skippedInvalidEmails: number;
  items: Array<{
    userId: string;
    uniquePlatformId: string | null;
    role: string;
    email: string;
    status: ComplianceStatus;
    missingCount: number;
    missingRequirements: string[];
    deadlineAt: string | null;
    emailAction: 'none' | 'would_queue_initial' | 'would_queue_reminder' | 'queued_initial' | 'queued_reminder' | 'skipped_invalid_email';
  }>;
}> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun !== false;
  const gracePeriodDays = Math.min(
    180,
    Math.max(7, Number(options.gracePeriodDays ?? DEFAULT_COMPLIANCE_GRACE_DAYS))
  );
  const reminderIntervalDays = Math.min(
    60,
    Math.max(1, Number(options.reminderIntervalDays ?? DEFAULT_REMINDER_INTERVAL_DAYS))
  );
  const limit = Math.min(500, Math.max(1, Number(options.limit ?? 200)));

  const users = await User.find({
    role: {$in: ['student', 'ngo']},
    status: {$in: ['approved', 'more_docs_needed']},
  })
    .sort({createdAt: 1})
    .limit(limit);

  const studentIds = users.filter((u) => u.role === 'student').map((u) => u._id);
  const ngoIds = users.filter((u) => u.role === 'ngo').map((u) => u._id);

  const [students, ngos] = await Promise.all([
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}}).select('-documents.cloudinaryPublicId').lean()
      : [],
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}}).select('-documents.cloudinaryPublicId').lean()
      : [],
  ]);

  const studentMap = new Map(students.map((s) => [String(s.userId), s]));
  const ngoMap = new Map(ngos.map((n) => [String(n.userId), n]));

  let compliant = 0;
  let actionRequired = 0;
  let pendingReview = 0;
  let restricted = 0;
  let emailsQueued = 0;
  let skippedDuplicateEmails = 0;
  let skippedInvalidEmails = 0;
  const items: Array<{
    userId: string;
    uniquePlatformId: string | null;
    role: string;
    email: string;
    status: ComplianceStatus;
    missingCount: number;
    missingRequirements: string[];
    deadlineAt: string | null;
    emailAction:
      | 'none'
      | 'would_queue_initial'
      | 'would_queue_reminder'
      | 'queued_initial'
      | 'queued_reminder'
      | 'skipped_invalid_email';
  }> = [];

  for (const user of users) {
    const profile =
      user.role === 'student'
        ? studentMap.get(String(user._id)) || null
        : ngoMap.get(String(user._id)) || null;
    const evaluation = evaluateUserCompliance(user, profile, now);
    if (evaluation.status === 'compliant') compliant += 1;
    else if (evaluation.status === 'action_required') actionRequired += 1;
    else if (evaluation.status === 'pending_review') pendingReview += 1;
    else restricted += 1;

    let emailAction: (typeof items)[number]['emailAction'] = 'none';
    const needsNotice =
      evaluation.status === 'action_required' || evaluation.status === 'restricted';

    if (needsNotice) {
      if (!isValidRecipientEmail(user.email)) {
        emailAction = 'skipped_invalid_email';
        skippedInvalidEmails += 1;
      } else {
        const initialSent = user.compliance?.initialEmailSentAt
          ? new Date(user.compliance.initialEmailSentAt)
          : null;
        const lastReminder = user.compliance?.lastReminderSentAt
          ? new Date(user.compliance.lastReminderSentAt)
          : null;
        const msSinceLast = lastReminder
          ? now.getTime() - lastReminder.getTime()
          : initialSent
            ? now.getTime() - initialSent.getTime()
            : Number.POSITIVE_INFINITY;
        const shouldSendInitial = !initialSent;
        const shouldSendReminder =
          Boolean(initialSent) &&
          msSinceLast >= reminderIntervalDays * 24 * 60 * 60 * 1000;

        if (shouldSendInitial || shouldSendReminder) {
          if (dryRun) {
            emailAction = shouldSendInitial ? 'would_queue_initial' : 'would_queue_reminder';
          } else {
            const deepLink = '/dashboard?tab=compliance';
            const frontendBase = (env.appUrl || '').trim().replace(/\/+$/, '');
            const actionUrl = frontendBase ? `${frontendBase}${deepLink}` : undefined;
            const dateBucket = now.toISOString().slice(0, 10);
            const dedupeKey = shouldSendInitial
              ? `compliance-initial:${String(user._id)}`
              : `compliance-rem:${String(user._id)}:${dateBucket}`;
            const recipientName =
              user.role === 'student'
                ? (profile as Partial<IStudentProfile> | null)?.fullName || user.email
                : (profile as Partial<INgoProfile> | null)?.organizationName || user.email;
            const deadlineLabel = evaluation.deadlineAt
              ? new Date(evaluation.deadlineAt).toISOString().slice(0, 10)
              : 'the configured deadline';
            const title = shouldSendInitial
              ? `Action Required: Complete Updated Verification Requirements (${user.uniquePlatformId || user.role.toUpperCase()})`
              : `Reminder: Complete Pending Verification Requirements (${user.uniquePlatformId || user.role.toUpperCase()})`;
            const message = `To keep your Volunteerly account (${user.uniquePlatformId || user.email}) up to date, please upload the following missing items by ${deadlineLabel}: ${evaluation.missingRequirements.join('; ')}. Your existing records, credits, certificates, and history remain safe.`;

            const email = buildImportantVolunteeringUpdateEmail({
              recipientName,
              title,
              message,
              badgeText: 'Compliance Notice',
              actionUrl,
            });
            const enqueued = await enqueueNotification({
              recipientUserId: user._id,
              type: 'compliance',
              category: 'transactional',
              priority: 'important',
              title,
              message,
              deepLink,
              dedupeKey,
              metadata: {
                uniquePlatformId: user.uniquePlatformId || null,
                missingCount: evaluation.missingRequirements.length,
                deadlineAt: evaluation.deadlineAt,
              },
              email: {...email, bypassDigest: true},
              now,
            });
            if (enqueued.skippedDuplicate) {
              skippedDuplicateEmails += 1;
            } else {
              emailsQueued += 1;
              emailAction = shouldSendInitial ? 'queued_initial' : 'queued_reminder';
            }

            const existingDeadline = user.compliance?.deadlineAt
              ? new Date(user.compliance.deadlineAt)
              : new Date(now.getTime() + gracePeriodDays * 24 * 60 * 60 * 1000);
            user.compliance = {
              required: true,
              status: evaluation.status,
              missingRequirements: evaluation.missingRequirements,
              deadlineAt: existingDeadline,
              gracePeriodDays,
              declarationAccepted: Boolean(user.compliance?.declarationAccepted),
              declarationAcceptedAt: user.compliance?.declarationAcceptedAt || null,
              initialEmailSentAt: shouldSendInitial ? now : user.compliance?.initialEmailSentAt || now,
              lastReminderSentAt: shouldSendReminder ? now : user.compliance?.lastReminderSentAt || null,
              reminderCount:
                Number(user.compliance?.reminderCount || 0) + (shouldSendReminder ? 1 : 0),
              lastCheckedAt: now,
              history: [
                ...(user.compliance?.history || []).slice(-19),
                {
                  action: shouldSendInitial ? 'INITIAL_NOTICE_QUEUED' : 'REMINDER_QUEUED',
                  note: `${evaluation.missingRequirements.length} missing requirement(s).`,
                  actorRole: 'system' as const,
                  at: now,
                },
              ],
            };
            await user.save();
          }
        }
      }
    } else if (!dryRun) {
      user.compliance = {
        required: evaluation.required,
        status: evaluation.status,
        missingRequirements: [],
        deadlineAt: user.compliance?.deadlineAt || null,
        gracePeriodDays,
        declarationAccepted: Boolean(user.compliance?.declarationAccepted),
        declarationAcceptedAt: user.compliance?.declarationAcceptedAt || null,
        initialEmailSentAt: user.compliance?.initialEmailSentAt || null,
        lastReminderSentAt: user.compliance?.lastReminderSentAt || null,
        reminderCount: Number(user.compliance?.reminderCount || 0),
        lastCheckedAt: now,
        history: (user.compliance?.history || []).slice(-20),
      };
      await user.save();
    }

    items.push({
      userId: String(user._id),
      uniquePlatformId: user.uniquePlatformId || null,
      role: user.role,
      email: user.email,
      status: evaluation.status,
      missingCount: evaluation.missingRequirements.length,
      missingRequirements: evaluation.missingRequirements,
      deadlineAt: evaluation.deadlineAt,
      emailAction,
    });
  }

  if (!dryRun && options.actorUserId) {
    await AuditLog.create({
      actorUserId: options.actorUserId,
      actorRole: 'admin',
      action: 'ADMIN_COMPLIANCE_SCAN_EXECUTED',
      details: {
        scanned: users.length,
        compliant,
        actionRequired,
        pendingReview,
        restricted,
        emailsQueued,
        gracePeriodDays,
      },
    }).catch(() => undefined);
  }

  return {
    dryRun,
    scanned: users.length,
    compliant,
    actionRequired,
    pendingReview,
    restricted,
    emailsQueued,
    skippedDuplicateEmails,
    skippedInvalidEmails,
    items,
  };
}
