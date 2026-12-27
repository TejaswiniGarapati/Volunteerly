import mongoose from 'mongoose';
import {env} from '../config/env.ts';
import {sendTransactionalEmail, type EmailSendResult} from '../config/mailer.ts';
import {sanitizeLogText} from '../middleware/errorHandler.ts';
import {AuditLog} from '../models/AuditLog.ts';
import type {IEvent} from '../models/Event.ts';
import {EventInvitation, type IEventInvitation} from '../models/EventInvitation.ts';
import {Notification, type INotification, type NotificationType} from '../models/Notification.ts';
import {NotificationLog, type INotificationLog} from '../models/NotificationLog.ts';
import {Registration} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {
  buildApplicationStatusEmail,
  buildEventCancellationEmail,
  buildEventInvitationEmail,
  buildEventUpdateEmail,
  buildImportantVolunteeringUpdateEmail,
  buildRegistrationConfirmationEmail,
  buildWaitlistUpdateEmail,
} from '../utils/emailTemplates.ts';
import {
  DEFAULT_QUIET_HOURS,
  buildNotificationDedupeKey,
  isWithinQuietHours,
  type EventUpdateChangeType,
  type NotificationCategory,
  type NotificationFrequency,
  type NotificationLogStatus,
  type NotificationPriority,
  type QuietHoursConfig,
} from '../utils/engagementConstants.ts';
import {ACTIVE_REGISTRATION_STATUSES} from '../utils/eventLifecycle.ts';

/**
 * Injectable transport wrapper reusing the existing Gmail API OAuth 2.0 mailer.
 * Tests may override mailerGateway.send to verify behavior without sending real emails.
 */
export const mailerGateway: {
  send: (params: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }) => Promise<EmailSendResult>;
} = {
  send: (params) => sendTransactionalEmail(params),
};

export interface EffectiveNotificationPrefs {
  frequency: NotificationFrequency;
  pausePromotional: boolean;
  emailEnabled: boolean;
  quietHours: QuietHoursConfig;
}

export interface EmailPolicyDecision {
  status: NotificationLogStatus;
  nextAttemptAt: Date | null;
  reason: string;
}

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidRecipientEmail(email: unknown): email is string {
  return typeof email === 'string' && EMAIL_FORMAT_REGEX.test(email.trim());
}

export function sanitizeMailerError(rawError: unknown): string {
  const raw = rawError instanceof Error ? rawError.message : String(rawError || 'Email delivery failed.');
  const redacted = sanitizeLogText(raw)
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/1\/\/[A-Za-z0-9._-]+/g, '[REDACTED_REFRESH_TOKEN]')
    .replace(/GOCSPX-[A-Za-z0-9._-]+/g, '[REDACTED_SECRET]')
    .replace(/re_[A-Za-z0-9._-]+/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');

  if (/invalid_grant|token.*expired|unauthorized|invalid_client|401/i.test(redacted)) {
    return `GMAIL_AUTH_ERROR: OAuth credentials appear expired or invalid (${redacted.slice(0, 220)})`;
  }
  return redacted.slice(0, 500);
}

/**
 * Computes the earliest UTC instant strictly after the current quiet-hours window ends.
 */
export function getNextQuietHoursExit(now: Date, quietHours: QuietHoursConfig): Date {
  if (!quietHours.enabled || !isWithinQuietHours(now, quietHours)) {
    return now;
  }
  const probe = new Date(now.getTime());
  probe.setUTCMinutes(0, 0, 0);
  for (let h = 1; h <= 24; h += 1) {
    probe.setTime(probe.getTime() + 60 * 60 * 1000);
    if (!isWithinQuietHours(probe, quietHours)) {
      return probe;
    }
  }
  return new Date(now.getTime() + 60 * 60 * 1000);
}

export function evaluateEmailNotificationPolicy(params: {
  prefs: EffectiveNotificationPrefs;
  category: NotificationCategory;
  priority: NotificationPriority;
  now?: Date;
  bypassDigest?: boolean;
}): EmailPolicyDecision {
  const {prefs, category, priority, now = new Date(), bypassDigest = false} = params;
  const isImportant = priority === 'important';
  const isPromotional = category === 'promotional';

  // Critical/important transactional updates ALWAYS bypass promotional pause, important_only, digest deferral, and quiet hours.
  if (isImportant && !isPromotional) {
    return {
      status: 'pending',
      nextAttemptAt: now,
      reason: 'important_transactional_bypass',
    };
  }

  // Respect explicit email opt-out for non-critical notifications
  if (!prefs.emailEnabled) {
    return {
      status: 'skipped_pref',
      nextAttemptAt: null,
      reason: 'email_disabled_by_user',
    };
  }

  // Promotional pause suppresses promotional emails
  if (isPromotional && prefs.pausePromotional) {
    return {
      status: 'skipped_pref',
      nextAttemptAt: null,
      reason: 'promotional_paused',
    };
  }

  // "important_only" suppresses normal-priority promotional & non-critical emails
  if (prefs.frequency === 'important_only' && !isImportant) {
    return {
      status: 'skipped_pref',
      nextAttemptAt: null,
      reason: 'important_only_mode',
    };
  }

  // Daily/weekly digest mode holds eligible promotional notifications until digest sweep
  if (
    !bypassDigest &&
    isPromotional &&
    (prefs.frequency === 'daily' || prefs.frequency === 'weekly')
  ) {
    return {
      status: 'deferred_digest',
      nextAttemptAt: null,
      reason: `deferred_to_${prefs.frequency}_digest`,
    };
  }

  // Quiet-hours deferral for non-important messages
  if (!isImportant && isWithinQuietHours(now, prefs.quietHours)) {
    return {
      status: 'skipped_quiet_hours',
      nextAttemptAt: getNextQuietHoursExit(now, prefs.quietHours),
      reason: 'deferred_quiet_hours',
    };
  }

  return {
    status: 'pending',
    nextAttemptAt: now,
    reason: 'queued_immediate',
  };
}

const origStudentPreferenceFindOne = StudentPreference.findOne;
const origStudentProfileFindOne = StudentProfile.findOne;
const origNotificationLogCreate = NotificationLog.create;
const origAuditLogCreate = AuditLog.create;
const origRegistrationFind = Registration.find;
const origEventInvitationFind = EventInvitation.find;

function isModelAvailable(current: unknown, original: unknown): boolean {
  return mongoose.connection.readyState === 1 || current !== original;
}

export async function loadRecipientNotificationPrefs(
  recipientUserId: mongoose.Types.ObjectId | string
): Promise<EffectiveNotificationPrefs> {
  const pref = isModelAvailable(StudentPreference.findOne, origStudentPreferenceFindOne)
    ? await StudentPreference.findOne({studentUserId: recipientUserId})
        .select('notificationPreferences')
        .lean()
        .catch(() => null)
    : null;

  const np = pref?.notificationPreferences;
  return {
    frequency: np?.frequency || 'immediate',
    pausePromotional: Boolean(np?.pausePromotional),
    emailEnabled: np?.emailEnabled !== false,
    quietHours: {
      enabled: Boolean(np?.quietHours?.enabled),
      startHour: np?.quietHours?.startHour ?? DEFAULT_QUIET_HOURS.startHour,
      endHour: np?.quietHours?.endHour ?? DEFAULT_QUIET_HOURS.endHour,
      timezone: np?.quietHours?.timezone || DEFAULT_QUIET_HOURS.timezone,
    },
  };
}

async function resolveRecipientDisplayName(
  userId: mongoose.Types.ObjectId | string
): Promise<string> {
  if (!isModelAvailable(StudentProfile.findOne, origStudentProfileFindOne)) {
    return 'Volunteer';
  }
  const profile = await StudentProfile.findOne({userId})
    .select('fullName')
    .lean()
    .catch(() => null);
  return profile?.fullName || 'Volunteer';
}

function buildAppUrl(relativePath?: string | null): string {
  const path = (relativePath || '').trim();
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  const base = (env.appUrl || '').trim().replace(/\/+$/, '');
  if (!base) return path.startsWith('/') ? path : `/${path}`;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export interface EnqueueNotificationInput {
  recipientUserId: mongoose.Types.ObjectId | string;
  type: NotificationType;
  title: string;
  message: string;
  category?: NotificationCategory;
  priority?: NotificationPriority;
  relatedEntityId?: string | null;
  eventId?: mongoose.Types.ObjectId | string | null;
  deepLink?: string | null;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown>;
  email?: {
    subject: string;
    html: string;
    text: string;
    bypassDigest?: boolean;
    maxAttempts?: number;
  };
  skipInApp?: boolean;
  now?: Date;
}

/**
 * Safely creates an in-app Notification and queues a MongoDB-backed email job
 * in NotificationLog without blocking the HTTP request on SMTP/Gmail API I/O.
 * Never sets Notification.emailSent = true at queue time.
 */
export async function enqueueNotification(
  input: EnqueueNotificationInput
): Promise<{
  notification: INotification | null;
  emailLog: INotificationLog | null;
  skippedDuplicate: boolean;
}> {
  const now = input.now ?? new Date();
  if (!mongoose.isValidObjectId(String(input.recipientUserId))) {
    return {notification: null, emailLog: null, skippedDuplicate: false};
  }

  const recipientObjectId = new mongoose.Types.ObjectId(String(input.recipientUserId));
  const eventObjectId =
    input.eventId && mongoose.isValidObjectId(String(input.eventId))
      ? new mongoose.Types.ObjectId(String(input.eventId))
      : null;

  const category: NotificationCategory = input.category || 'transactional';
  const priority: NotificationPriority = input.priority || 'normal';
  const dedupeKey = input.dedupeKey
    ? buildNotificationDedupeKey([input.dedupeKey])
    : null;

  let notification: INotification | null = null;
  let skippedDuplicate = false;

  if (!input.skipInApp) {
    try {
      notification = await Notification.create({
        recipientUserId: recipientObjectId,
        title: input.title.slice(0, 200),
        message: input.message.slice(0, 1200),
        type: input.type,
        priority,
        category,
        isRead: false,
        emailSent: false, // Only flipped to true by the worker AFTER verified delivery
        emailError: null,
        relatedEntityId: input.relatedEntityId || null,
        eventId: eventObjectId,
        deepLink: input.deepLink ? input.deepLink.slice(0, 300) : null,
        dedupeKey,
        metadata: input.metadata || {},
      });
    } catch (err: unknown) {
      const mongoErr = err as {code?: number};
      if (mongoErr?.code === 11000) {
        skippedDuplicate = true;
      } else {
        throw err;
      }
    }
  }

  let emailLog: INotificationLog | null = null;
  if (input.email && isModelAvailable(NotificationLog.create, origNotificationLogCreate)) {
    const prefs = await loadRecipientNotificationPrefs(recipientObjectId);
    const decision = evaluateEmailNotificationPolicy({
      prefs,
      category,
      priority,
      now,
      bypassDigest: input.email.bypassDigest,
    });

    try {
      emailLog = await NotificationLog.create({
        notificationId: notification?._id || null,
        recipientUserId: recipientObjectId,
        eventId: eventObjectId,
        channel: 'email',
        category,
        priority,
        notificationType: input.type,
        subject: input.email.subject.slice(0, 200),
        bodyText: input.email.text.slice(0, 4000),
        bodyHtml: input.email.html.slice(0, 16000),
        deepLink: input.deepLink ? input.deepLink.slice(0, 300) : null,
        status: decision.status,
        attempts: 0,
        maxAttempts: Math.min(10, Math.max(1, input.email.maxAttempts ?? 3)),
        nextAttemptAt: decision.nextAttemptAt,
        lockedAt: null,
        lastError: null,
        dedupeKey,
        metadata: {
          ...(input.metadata || {}),
          policyReason: decision.reason,
        },
      });
    } catch (err: unknown) {
      const mongoErr = err as {code?: number};
      if (mongoErr?.code === 11000) {
        skippedDuplicate = true;
      } else {
        throw err;
      }
    }
  }

  return {notification, emailLog, skippedDuplicate};
}

/**
 * Queues an email-only NotificationLog entry (used where an existing flow already
 * creates its own legacy in-app Notification document).
 */
export async function enqueueEmailForExistingNotification(params: {
  recipientUserId: mongoose.Types.ObjectId | string;
  notificationId?: mongoose.Types.ObjectId | string | null;
  type: NotificationType;
  category?: NotificationCategory;
  priority?: NotificationPriority;
  eventId?: mongoose.Types.ObjectId | string | null;
  title: string;
  message: string;
  dedupeKey?: string | null;
  deepLink?: string | null;
  badgeText?: string;
  recipientName?: string;
}): Promise<INotificationLog | null> {
  try {
    const recipientName =
      params.recipientName?.trim() ||
      (await resolveRecipientDisplayName(params.recipientUserId));
    const emailContent = buildImportantVolunteeringUpdateEmail({
      recipientName,
      title: params.title,
      message: params.message,
      badgeText: params.badgeText,
      actionUrl: buildAppUrl(params.deepLink),
    });

    const result = await enqueueNotification({
      recipientUserId: params.recipientUserId,
      type: params.type,
      title: params.title,
      message: params.message,
      category: params.category || 'transactional',
      priority: params.priority || 'important',
      eventId: params.eventId,
      deepLink: params.deepLink,
      dedupeKey: params.dedupeKey,
      skipInApp: true,
      email: emailContent,
    });

    if (result.emailLog && params.notificationId && mongoose.isValidObjectId(String(params.notificationId))) {
      result.emailLog.notificationId = new mongoose.Types.ObjectId(String(params.notificationId));
      await result.emailLog.save().catch(() => undefined);
    }

    return result.emailLog;
  } catch {
    return null;
  }
}

// ============================================================================
// Domain Notification Dispatch Helpers (Non-throwing for legacy test safety)
// ============================================================================

export async function notifyEventInvitation(params: {
  invitation: IEventInvitation;
  event: IEvent;
  ngoName?: string;
  now?: Date;
}): Promise<void> {
  try {
    const {invitation, event, ngoName = 'An approved NGO', now = new Date()} = params;
    const recipientName = await resolveRecipientDisplayName(invitation.studentUserId);
    const deepLink = `/dashboard?tab=invitations&invitationId=${String(invitation._id)}`;
    const email = buildEventInvitationEmail({
      recipientName,
      eventTitle: event.title,
      ngoName,
      category: event.category,
      location: event.location,
      isRemote: Boolean(event.isRemote),
      startDate: event.startDate,
      matchScore: invitation.matchScore,
      matchReasons: invitation.matchReasons || [],
      actionUrl: buildAppUrl(deepLink),
    });

    await enqueueNotification({
      recipientUserId: invitation.studentUserId,
      type: 'invitation',
      category: 'promotional',
      priority: 'normal',
      title: `Invited: ${event.title}`,
      message: `${ngoName} invited you to '${event.title}' (${invitation.matchScore}% match). Reply YES, NO, or MAYBE before the deadline.`,
      relatedEntityId: String(invitation._id),
      eventId: event._id,
      deepLink,
      dedupeKey: `invite:${String(event._id)}:${String(invitation.studentUserId)}`,
      metadata: {
        invitationId: String(invitation._id),
        matchScore: invitation.matchScore,
        round: invitation.round,
        source: invitation.source,
      },
      email,
      now,
    });
  } catch {
    // Non-blocking: never abort invitation creation if notification store is mocked/unavailable
  }
}

export async function notifyInvitationResponseFollowup(params: {
  invitation: IEventInvitation;
  event: IEvent;
  response: 'yes' | 'no' | 'maybe';
  reminderRequested?: boolean;
  now?: Date;
}): Promise<void> {
  try {
    const {invitation, event, response, reminderRequested = false, now = new Date()} = params;
    if (response === 'no') return; // Never send nagging follow-ups on NO

    if (response === 'yes') {
      const deepLink = `/dashboard?tab=discover&eventId=${String(event._id)}`;
      await enqueueNotification({
        recipientUserId: invitation.studentUserId,
        type: 'reminder',
        category: 'transactional',
        priority: 'normal',
        title: `Next Step: Register for ${event.title}`,
        message: `You marked YES for '${event.title}'. Submit your registration before the deadline to request a confirmed volunteer seat.`,
        relatedEntityId: String(invitation._id),
        eventId: event._id,
        deepLink,
        dedupeKey: `resp-yes:${String(invitation._id)}`,
        skipInApp: false,
        now,
      });
    } else if (response === 'maybe' && reminderRequested) {
      await enqueueNotification({
        recipientUserId: invitation.studentUserId,
        type: 'reminder',
        category: 'promotional',
        priority: 'normal',
        title: `Reminder Saved: ${event.title}`,
        message: `We noted your MAYBE response for '${event.title}' and will remind you before the registration deadline.`,
        relatedEntityId: String(invitation._id),
        eventId: event._id,
        deepLink: `/dashboard?tab=invitations`,
        dedupeKey: `resp-maybe:${String(invitation._id)}`,
        now,
      });
    }
  } catch {
    // Non-blocking
  }
}

export async function notifyEventUpdate(params: {
  event: IEvent;
  changeType: EventUpdateChangeType;
  summary: string;
  previousValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  extraRecipientIds?: Array<mongoose.Types.ObjectId | string>;
  skipInAppForIds?: Array<mongoose.Types.ObjectId | string>;
  now?: Date;
}): Promise<{notifiedCount: number}> {
  const {
    event,
    changeType,
    summary,
    previousValues = {},
    newValues = {},
    extraRecipientIds = [],
    skipInAppForIds = [],
    now = new Date(),
  } = params;
  const isCriticalChange =
    changeType === 'cancelled' ||
    changeType === 'rescheduled' ||
    changeType === 'date_change' ||
    changeType === 'timing_change' ||
    changeType === 'location_change';

  const recipientSet = new Set<string>(extraRecipientIds.map((id) => String(id)));
  const skipInAppSet = new Set<string>(skipInAppForIds.map((id) => String(id)));
  try {
    const [activeRegs, interestedInvites] = await Promise.all([
      isModelAvailable(Registration.find, origRegistrationFind)
        ? Registration.find({
            eventId: event._id,
            status: {$in: [...ACTIVE_REGISTRATION_STATUSES] as unknown as string[]},
          } as Record<string, unknown>)
            .select('studentUserId')
            .lean()
        : Promise.resolve([]),
      isCriticalChange && isModelAvailable(EventInvitation.find, origEventInvitationFind)
        ? EventInvitation.find({
            eventId: event._id,
            status: {$in: ['yes', 'maybe'] as unknown as string[]},
          } as Record<string, unknown>)
            .select('studentUserId')
            .lean()
        : Promise.resolve([]),
    ]);

    for (const r of activeRegs) recipientSet.add(String(r.studentUserId));
    for (const inv of interestedInvites) recipientSet.add(String(inv.studentUserId));
  } catch {
    if (recipientSet.size === 0) return {notifiedCount: 0};
  }

  let notifiedCount = 0;
  const deepLink = `/dashboard?tab=registrations&eventId=${String(event._id)}`;
  const actionUrl = buildAppUrl(deepLink);
  const dedupeStamp = Math.floor(now.getTime() / 60_000);

  for (const recipientId of recipientSet) {
    try {
      const recipientName = await resolveRecipientDisplayName(recipientId);
      const email =
        changeType === 'cancelled'
          ? buildEventCancellationEmail({
              recipientName,
              eventTitle: event.title,
              reason: String(newValues.cancellationReason || summary),
              actionUrl,
            })
          : buildEventUpdateEmail({
              recipientName,
              eventTitle: event.title,
              changeType,
              summary,
              previousValues,
              newValues,
              actionUrl,
            });

      const res = await enqueueNotification({
        recipientUserId: recipientId,
        type: 'event_update',
        category: 'transactional', // Never treat cancellations/reschedules/updates as promotional
        priority: isCriticalChange ? 'important' : 'normal',
        title:
          changeType === 'cancelled'
            ? `Event Cancelled: ${event.title}`
            : `Event Updated: ${event.title}`,
        message: summary,
        relatedEntityId: String(event._id),
        eventId: event._id,
        deepLink,
        dedupeKey: `evupd:${String(event._id)}:${changeType}:${dedupeStamp}:${recipientId}`,
        metadata: {changeType, previousValues, newValues},
        skipInApp: skipInAppSet.has(recipientId),
        email: {
          ...email,
          bypassDigest: true,
        },
        now,
      });

      if (!res.skippedDuplicate) notifiedCount += 1;
    } catch {
      // Keep notifying remaining affected recipients even if one fails
    }
  }

  if (isModelAvailable(AuditLog.create, origAuditLogCreate)) {
    await AuditLog.create({
      actorUserId: null,
      actorRole: 'system',
      action: 'EVENT_UPDATE_NOTIFICATIONS_QUEUED',
      targetUserId: event.ngoUserId,
      details: {
        eventId: String(event._id),
        changeType,
        notifiedCount,
        isCriticalChange,
      },
      ipAddress: '',
    }).catch(() => undefined);
  }

  return {notifiedCount};
}

export async function notifyRegistrationStatus(params: {
  recipientUserId: mongoose.Types.ObjectId | string;
  event: IEvent;
  stage:
    | 'submitted'
    | 'approved'
    | 'rejected'
    | 'waitlisted'
    | 'seat_offered'
    | 'seat_accepted'
    | 'seat_expired';
  registrationId?: mongoose.Types.ObjectId | string | null;
  waitlistPosition?: number | null;
  expiresAt?: Date | null;
  reason?: string;
  skipInApp?: boolean;
  now?: Date;
}): Promise<void> {
  try {
    const {
      recipientUserId,
      event,
      stage,
      registrationId = null,
      waitlistPosition = null,
      expiresAt = null,
      reason = '',
      skipInApp = false,
      now = new Date(),
    } = params;
    const recipientName = await resolveRecipientDisplayName(recipientUserId);
    const deepLink = `/dashboard?tab=registrations&eventId=${String(event._id)}`;
    const actionUrl = buildAppUrl(deepLink);

    let type: NotificationType = 'event';
    let title = `Registration Update: ${event.title}`;
    let message = `Your registration for '${event.title}' was updated.`;
    let email;

    if (stage === 'submitted') {
      title = `Registration Submitted: ${event.title}`;
      message = `We received your application for '${event.title}'. It is currently pending NGO approval.`;
      email = buildRegistrationConfirmationEmail({
        recipientName,
        eventTitle: event.title,
        startDate: event.startDate,
        location: event.isRemote ? 'Remote / Online' : event.location,
        actionUrl,
      });
    } else if (stage === 'approved' || stage === 'rejected') {
      title =
        stage === 'approved'
          ? `Registration Approved: ${event.title}`
          : `Registration Update: ${event.title}`;
      message =
        stage === 'approved'
          ? `Your registration for '${event.title}' has been approved by the organizing NGO.`
          : `Your registration for '${event.title}' was not approved.${reason ? ` Reason: ${reason}` : ''}`;
      email = buildApplicationStatusEmail({
        recipientName,
        eventTitle: event.title,
        outcome: stage,
        reason,
        actionUrl,
      });
    } else {
      type = 'waitlist';
      if (stage === 'waitlisted') {
        title = `Waitlisted: ${event.title}`;
        message = `You were placed on the waitlist for '${event.title}'${waitlistPosition ? ` at position #${waitlistPosition}` : ''}.`;
      } else if (stage === 'seat_offered') {
        title = `Seat Offered: ${event.title}`;
        message = `A volunteer seat opened for '${event.title}'. Accept before ${expiresAt ? expiresAt.toUTCString() : 'expiry'}.`;
      } else if (stage === 'seat_accepted') {
        title = `Waitlist Seat Confirmed: ${event.title}`;
        message = `Your seat offer for '${event.title}' has been accepted and approved.`;
      } else {
        title = `Waitlist Offer Expired: ${event.title}`;
        message = `Your seat offer for '${event.title}' expired and was rotated to the back of the waitlist.`;
      }
      email = buildWaitlistUpdateEmail({
        recipientName,
        eventTitle: event.title,
        stage: stage === 'waitlisted' ? 'placed' : stage,
        waitlistPosition,
        expiresAt,
        actionUrl,
      });
    }

    const dedupeKey =
      stage === 'seat_offered' || stage === 'seat_expired'
        ? `reg:${stage}:${String(registrationId || event._id)}:${Math.floor(now.getTime() / 60_000)}`
        : `reg:${stage}:${String(event._id)}:${String(recipientUserId)}`;

    await enqueueNotification({
      recipientUserId,
      type,
      category: 'transactional',
      priority: 'important', // Decisions, confirmations & expiring waitlist offers bypass quiet hours/pause
      title,
      message,
      relatedEntityId: registrationId ? String(registrationId) : String(event._id),
      eventId: event._id,
      deepLink,
      dedupeKey,
      skipInApp,
      email: {...email, bypassDigest: true},
      now,
    });
  } catch {
    // Non-blocking
  }
}

export async function lookupUserEmailForDispatch(
  userId: mongoose.Types.ObjectId | string
): Promise<string | null> {
  const user = await User.findById(userId)
    .select('email status')
    .lean()
    .catch(() => null);
  if (!user || !isValidRecipientEmail(user.email)) return null;
  return user.email.trim();
}

export async function notifyImportantVolunteeringUpdate(params: {
  recipientUserId: mongoose.Types.ObjectId | string;
  event?: Pick<IEvent, '_id' | 'title'> | null;
  type?: NotificationType;
  title: string;
  message: string;
  deepLink?: string;
  dedupeKey: string;
  now?: Date;
}): Promise<void> {
  const {
    recipientUserId,
    event,
    type = 'event_update',
    title,
    message,
    deepLink = '/',
    dedupeKey,
    now = new Date(),
  } = params;

  try {
    const profile = await StudentProfile.findOne({userId: recipientUserId})
      .select('fullName')
      .lean()
      .catch(() => null);
    const recipientName = profile?.fullName || 'VOLUNTEERLY Member';
    const frontendBase = (env.appUrl || '').replace(/\/+$/, '');
    const actionUrl = frontendBase ? `${frontendBase}${deepLink.startsWith('/') ? deepLink : `/${deepLink}`}` : undefined;

    const email = buildImportantVolunteeringUpdateEmail({
      recipientName,
      title,
      message,
      badgeText: type === 'safety' ? 'Safety Notice' : type === 'shortage' ? 'Recruitment Alert' : 'Volunteering Update',
      actionUrl,
    });

    await enqueueNotification({
      recipientUserId,
      type,
      category: 'transactional',
      priority: 'important', // Safety, deadlines, capacity, and shortages always bypass promotional pause/quiet hours
      title,
      message,
      relatedEntityId: event ? String(event._id) : undefined,
      eventId: event?._id || null,
      deepLink,
      dedupeKey,
      email: {...email, bypassDigest: true},
      now,
    });
  } catch {
    // Non-blocking
  }
}

export async function notifyOutdoorSafetyInstructions(params: {
  recipientUserId: mongoose.Types.ObjectId | string;
  event: Pick<IEvent, '_id' | 'title' | 'safetyInstructions'>;
  now?: Date;
}): Promise<void> {
  const summary =
    params.event.safetyInstructions?.trim() ||
    'Please review and acknowledge the outdoor event safety guidelines in your Student Portal before participating.';
  await notifyImportantVolunteeringUpdate({
    recipientUserId: params.recipientUserId,
    event: params.event,
    type: 'safety',
    title: `Safety Instructions Required: ${params.event.title}`,
    message: `Before participating in '${params.event.title}', please review and acknowledge the event safety instructions: ${summary.slice(0, 600)}`,
    deepLink: `/student?event=${String(params.event._id)}`,
    dedupeKey: `safety-instr:${String(params.event._id)}:${String(params.recipientUserId)}`,
    now: params.now,
  });
}

