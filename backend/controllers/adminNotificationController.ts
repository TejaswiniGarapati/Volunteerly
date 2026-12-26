import type {Response} from 'express';
import mongoose from 'mongoose';
import {
  getActiveMailerProvider,
  isGmailConfigured,
  isMailerConfigured,
} from '../config/mailer.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event} from '../models/Event.ts';
import {EventInvitation} from '../models/EventInvitation.ts';
import {EventResponse} from '../models/EventResponse.ts';
import {Notification} from '../models/Notification.ts';
import {NotificationLog} from '../models/NotificationLog.ts';
import {Registration} from '../models/Registration.ts';
import {sanitizeMailerError} from '../services/notificationService.ts';
import {
  generatePendingDigests,
  getNotificationWorkerState,
  processNotificationBatch,
} from '../services/notificationWorker.ts';
import {
  NOTIFICATION_LOG_CHANNELS,
  NOTIFICATION_LOG_STATUSES,
} from '../utils/engagementConstants.ts';
import {optionalPlainString} from '../utils/sanitize.ts';

function parseAdminLogPagination(query: Record<string, unknown>) {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '20'), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(50, rawLimit) : 20;
  return {page, limit, skip: (page - 1) * limit};
}

/**
 * Admin-only notification and email queue metrics.
 * Never exposes OAuth tokens, refresh tokens, client secrets, API keys, or raw error stacks.
 */
export async function getAdminNotificationMetrics(
  _req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const [
    totalNotifications,
    inAppUnreadCount,
    emailTotal,
    emailSent,
    emailPending,
    emailProcessing,
    emailFailed,
    emailSkippedPref,
    emailSkippedQuietHours,
    emailDeferredDigest,
    retryAggRows,
    digestDailyQueued,
    digestDailySent,
    digestWeeklyQueued,
    digestWeeklySent,
    latestDigest,
    recentFailuresRaw,
  ] = await Promise.all([
    Notification.countDocuments({}),
    Notification.countDocuments({isRead: false}),
    NotificationLog.countDocuments({channel: 'email'}),
    NotificationLog.countDocuments({channel: 'email', status: 'sent'}),
    NotificationLog.countDocuments({channel: 'email', status: 'pending'}),
    NotificationLog.countDocuments({channel: 'email', status: 'processing'}),
    NotificationLog.countDocuments({channel: 'email', status: 'failed'}),
    NotificationLog.countDocuments({channel: 'email', status: 'skipped_pref'}),
    NotificationLog.countDocuments({channel: 'email', status: 'skipped_quiet_hours'}),
    NotificationLog.countDocuments({channel: 'email', status: 'deferred_digest'}),
    NotificationLog.find({channel: 'email', attempts: {$gt: 1}} as Record<string, unknown>)
      .select('attempts')
      .lean(),
    NotificationLog.countDocuments({
      channel: 'email',
      'metadata.isDigest': true,
      'metadata.frequency': 'daily',
      status: 'pending',
    } as Record<string, unknown>),
    NotificationLog.countDocuments({
      channel: 'email',
      'metadata.isDigest': true,
      'metadata.frequency': 'daily',
      status: 'sent',
    } as Record<string, unknown>),
    NotificationLog.countDocuments({
      channel: 'email',
      'metadata.isDigest': true,
      'metadata.frequency': 'weekly',
      status: 'pending',
    } as Record<string, unknown>),
    NotificationLog.countDocuments({
      channel: 'email',
      'metadata.isDigest': true,
      'metadata.frequency': 'weekly',
      status: 'sent',
    } as Record<string, unknown>),
    NotificationLog.find({
      channel: 'email',
      'metadata.isDigest': true,
    } as Record<string, unknown>)
      .sort({createdAt: -1})
      .limit(1)
      .select('createdAt sentAt status digestForDate')
      .lean(),
    NotificationLog.find({channel: 'email', status: 'failed'} as Record<string, unknown>)
      .sort({updatedAt: -1})
      .limit(10)
      .select('notificationType category priority attempts maxAttempts status lastError updatedAt')
      .lean(),
  ]);

  const totalRetryAttempts = retryAggRows.reduce(
    (sum, row) => sum + Math.max(0, Number(row.attempts || 0) - 1),
    0
  );

  const recentFailures = recentFailuresRaw.map((row) => ({
    id: String(row._id),
    notificationType: row.notificationType,
    category: row.category,
    priority: row.priority,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    status: row.status,
    lastError: row.lastError ? sanitizeMailerError(row.lastError) : null,
    updatedAt: row.updatedAt,
  }));

  res.status(200).json({
    success: true,
    metrics: {
      totalNotifications,
      inAppUnreadCount,
      emails: {
        total: emailTotal,
        sent: emailSent,
        pending: emailPending,
        processing: emailProcessing,
        failed: emailFailed,
        skippedPromotionalOrPref: emailSkippedPref,
        skippedQuietHours: emailSkippedQuietHours,
        deferredDigest: emailDeferredDigest,
        totalRetryAttempts,
      },
      digests: {
        dailyQueued: digestDailyQueued,
        dailySent: digestDailySent,
        weeklyQueued: digestWeeklyQueued,
        weeklySent: digestWeeklySent,
        lastDigest: latestDigest[0]
          ? {
              digestForDate: latestDigest[0].digestForDate || null,
              status: latestDigest[0].status,
              createdAt: latestDigest[0].createdAt,
              sentAt: latestDigest[0].sentAt || null,
            }
          : null,
      },
      recentFailures,
      mailer: {
        provider: getActiveMailerProvider(),
        configured: isMailerConfigured(),
        gmailConfigured: isGmailConfigured(),
      },
      worker: getNotificationWorkerState(),
    },
  });
}

export async function listAdminNotificationLogs(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {page, limit, skip} = parseAdminLogPagination(
    req.query as Record<string, unknown>
  );
  const statusParam = optionalPlainString(req.query?.status).toLowerCase();
  const channelParam = optionalPlainString(req.query?.channel).toLowerCase();
  const typeParam = optionalPlainString(req.query?.notificationType).toLowerCase();

  const filter: Record<string, unknown> = {};
  if (statusParam) {
    if (!(NOTIFICATION_LOG_STATUSES as readonly string[]).includes(statusParam)) {
      res.status(400).json({
        success: false,
        error: `Invalid status filter. Allowed: ${NOTIFICATION_LOG_STATUSES.join(', ')}.`,
      });
      return;
    }
    filter.status = statusParam;
  }
  if (channelParam) {
    if (!(NOTIFICATION_LOG_CHANNELS as readonly string[]).includes(channelParam)) {
      res.status(400).json({
        success: false,
        error: `Invalid channel filter. Allowed: ${NOTIFICATION_LOG_CHANNELS.join(', ')}.`,
      });
      return;
    }
    filter.channel = channelParam;
  }
  if (typeParam) {
    filter.notificationType = typeParam;
  }

  const [total, rows] = await Promise.all([
    NotificationLog.countDocuments(filter),
    NotificationLog.find(filter)
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .select(
        'channel category priority notificationType subject status attempts maxAttempts nextAttemptAt sentAt digestForDate lastError createdAt updatedAt'
      )
      .lean(),
  ]);

  // Privacy & secret guard: omit bodyHtml/bodyText/recipient email/tokens
  const logs = rows.map((row) => ({
    id: String(row._id),
    channel: row.channel,
    category: row.category,
    priority: row.priority,
    notificationType: row.notificationType,
    subject: row.subject,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextAttemptAt: row.nextAttemptAt || null,
    sentAt: row.sentAt || null,
    digestForDate: row.digestForDate || null,
    lastError: row.lastError ? sanitizeMailerError(row.lastError) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  res.status(200).json({
    success: true,
    logs,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function triggerAdminNotificationQueueBatch(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  let batchSize = 10;
  if (req.body?.batchSize !== undefined) {
    const parsed = Number(req.body.batchSize);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
      res.status(400).json({
        success: false,
        error: 'batchSize must be an integer between 1 and 50.',
      });
      return;
    }
    batchSize = parsed;
  }

  const outcome = await processNotificationBatch({batchSize});

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_NOTIFICATION_BATCH_PROCESSED',
    targetUserId: adminUser._id,
    details: {batchSize, ...outcome},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: `Processed ${outcome.claimed} notification job(s).`,
    ...outcome,
  });
}

export async function triggerAdminDigestRun(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const freqParam = optionalPlainString(req.body?.frequency).toLowerCase() || 'both';
  if (freqParam !== 'daily' && freqParam !== 'weekly' && freqParam !== 'both') {
    res.status(400).json({
      success: false,
      error: "frequency must be 'daily', 'weekly', or 'both'.",
    });
    return;
  }

  const results: Record<string, unknown> = {};
  if (freqParam === 'daily' || freqParam === 'both') {
    results.daily = await generatePendingDigests({frequency: 'daily'});
  }
  if (freqParam === 'weekly' || freqParam === 'both') {
    results.weekly = await generatePendingDigests({frequency: 'weekly'});
  }

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_NOTIFICATION_DIGEST_TRIGGERED',
    targetUserId: adminUser._id,
    details: {frequency: freqParam, results},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'Digest generation cycle completed.',
    results,
  });
}

/**
 * Admin-only aggregated platform engagement & event activity overview.
 * Never exposes individual student preferences, emails, or private records.
 */
export async function getAdminEngagementOverview(
  _req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const [
    totalInvitations,
    invUnanswered,
    invYes,
    invNo,
    invMaybe,
    invExpired,
    totalResponses,
    respYes,
    respNo,
    respMaybe,
    eventsDraft,
    eventsPublished,
    eventsOngoing,
    eventsCompleted,
    eventsCancelled,
    totalRegistrations,
    approvedRegistrations,
    waitlistedRegistrations,
    completedParticipants,
  ] = await Promise.all([
    EventInvitation.countDocuments({}),
    EventInvitation.countDocuments({status: 'unanswered'} as Record<string, unknown>),
    EventInvitation.countDocuments({status: 'yes'} as Record<string, unknown>),
    EventInvitation.countDocuments({status: 'no'} as Record<string, unknown>),
    EventInvitation.countDocuments({status: 'maybe'} as Record<string, unknown>),
    EventInvitation.countDocuments({status: 'expired'} as Record<string, unknown>),
    EventResponse.countDocuments({}),
    EventResponse.countDocuments({response: 'yes'} as Record<string, unknown>),
    EventResponse.countDocuments({response: 'no'} as Record<string, unknown>),
    EventResponse.countDocuments({response: 'maybe'} as Record<string, unknown>),
    Event.countDocuments({status: 'draft'} as Record<string, unknown>),
    Event.countDocuments({status: 'published'} as Record<string, unknown>),
    Event.countDocuments({status: 'ongoing'} as Record<string, unknown>),
    Event.countDocuments({status: 'completed'} as Record<string, unknown>),
    Event.countDocuments({status: 'cancelled'} as Record<string, unknown>),
    Registration.countDocuments({}),
    Registration.countDocuments({
      status: {$in: ['approved', 'registered'] as unknown as string[]},
    } as Record<string, unknown>),
    Registration.countDocuments({status: 'waitlisted'} as Record<string, unknown>),
    Attendance.countDocuments({
      status: 'present',
      verificationStatus: 'verified',
    } as Record<string, unknown>),
  ]);

  res.status(200).json({
    success: true,
    overview: {
      invitations: {
        total: totalInvitations,
        unanswered: invUnanswered,
        yes: invYes,
        no: invNo,
        maybe: invMaybe,
        expired: invExpired,
      },
      responses: {
        total: totalResponses,
        yes: respYes,
        no: respNo,
        maybe: respMaybe,
      },
      events: {
        total:
          eventsDraft +
          eventsPublished +
          eventsOngoing +
          eventsCompleted +
          eventsCancelled,
        draft: eventsDraft,
        published: eventsPublished,
        ongoing: eventsOngoing,
        completed: eventsCompleted,
        cancelled: eventsCancelled,
      },
      participation: {
        totalRegistrations,
        approvedRegistrations,
        waitlistedRegistrations,
        completedParticipants,
      },
    },
  });
}

/**
 * Authorises a retry for a single failed email NotificationLog entry.
 * Re-queues the job as 'pending' without claiming delivery succeeded.
 */
export async function retryAdminFailedNotificationLog(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {logId} = req.params;

  if (!mongoose.isValidObjectId(logId)) {
    res.status(400).json({
      success: false,
      error: 'Invalid notification log ID.',
    });
    return;
  }

  const log = await NotificationLog.findById(logId);
  if (!log) {
    res.status(404).json({
      success: false,
      error: 'Notification log entry not found.',
    });
    return;
  }

  if (log.channel !== 'email') {
    res.status(400).json({
      success: false,
      error: 'Only email notification jobs can be retried.',
    });
    return;
  }

  if (log.status !== 'failed') {
    res.status(400).json({
      success: false,
      error: `Only failed notification jobs can be retried (current status: '${log.status}').`,
    });
    return;
  }

  const now = new Date();
  const nextMaxAttempts = Math.min(
    10,
    Math.max(Number(log.maxAttempts || 3), Number(log.attempts || 0) + 1)
  );
  log.status = 'pending';
  log.lockedAt = null;
  log.nextAttemptAt = now;
  log.lastError = null;
  log.maxAttempts = nextMaxAttempts;
  await log.save();

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_NOTIFICATION_RETRY_QUEUED',
    targetUserId: adminUser._id,
    details: {
      notificationLogId: String(log._id),
      notificationType: log.notificationType,
      previousAttempts: log.attempts,
      maxAttempts: nextMaxAttempts,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'Failed notification job re-queued for delivery.',
    log: {
      id: String(log._id),
      status: log.status,
      attempts: log.attempts,
      maxAttempts: log.maxAttempts,
      nextAttemptAt: log.nextAttemptAt,
    },
  });
}
