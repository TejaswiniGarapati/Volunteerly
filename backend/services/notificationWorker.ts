import mongoose from 'mongoose';
import {AuditLog} from '../models/AuditLog.ts';
import {Notification} from '../models/Notification.ts';
import {NotificationLog, type INotificationLog} from '../models/NotificationLog.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {buildDigestEmail} from '../utils/emailTemplates.ts';
import {
  DEFAULT_QUIET_HOURS,
  buildNotificationDedupeKey,
} from '../utils/engagementConstants.ts';
import {
  lookupUserEmailForDispatch,
  mailerGateway,
  sanitizeMailerError,
} from './notificationService.ts';
import {
  recoverStuckAutomationJobs,
  runEventLifecycleEngineTick,
} from './lifecycleEngineService.ts';
import {runDailyGraduationClassificationJob} from './graduationClassificationService.ts';
import {extendActiveProgrammeSessionWindows} from './programmeService.ts';

export const DEFAULT_BATCH_SIZE = 10;
export const DEFAULT_MIN_SEND_DELAY_MS = 150;
export const DEFAULT_BASE_BACKOFF_MS = 60_000; // 1 minute
export const DEFAULT_STALE_LOCK_MS = 5 * 60_000; // 5 minutes
export const DEFAULT_WORKER_INTERVAL_MS = 30_000; // 30 seconds
export const DEFAULT_DIGEST_INTERVAL_MS = 15 * 60_000; // 15 minutes

let workerTimer: NodeJS.Timeout | null = null;
let digestTimer: NodeJS.Timeout | null = null;
let isTickRunning = false;
let isDigestRunning = false;
let lastTickAt: Date | null = null;
let lastRecoveryCount = 0;

export function getNotificationWorkerState() {
  return {
    running: Boolean(workerTimer),
    tickInFlight: isTickRunning,
    digestInFlight: isDigestRunning,
    lastTickAt,
    lastRecoveryCount,
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function computeExponentialBackoffMs(
  attemptNumber: number,
  baseBackoffMs = DEFAULT_BASE_BACKOFF_MS
): number {
  const safeAttempt = Math.max(1, attemptNumber);
  return Math.min(60 * 60_000, baseBackoffMs * 2 ** (safeAttempt - 1));
}

export function formatLocalDateKey(
  date: Date,
  timezone: string,
  frequency: 'daily' | 'weekly'
): string {
  const tz = timezone?.trim() || 'UTC';
  let year = date.getUTCFullYear();
  let month = date.getUTCMonth() + 1;
  let day = date.getUTCDate();

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    year = Number(parts.find((p) => p.type === 'year')?.value || year);
    month = Number(parts.find((p) => p.type === 'month')?.value || month);
    day = Number(parts.find((p) => p.type === 'day')?.value || day);
  } catch {
    // Fallback to UTC when timezone is invalid
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  if (frequency === 'daily') {
    return `${year}-${mm}-${dd}`;
  }

  // ISO-like week number derived from the local calendar date
  const localUtc = new Date(Date.UTC(year, month - 1, day));
  const dayNum = localUtc.getUTCDay() || 7;
  localUtc.setUTCDate(localUtc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(localUtc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((localUtc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${localUtc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Startup & periodic recovery for Render Free restarts/sleep:
 * resets any job abandoned in 'processing' longer than staleMs.
 */
export async function recoverStuckNotificationJobs(options: {
  staleMs?: number;
  now?: Date;
} = {}): Promise<{recoveredCount: number; failedCount: number}> {
  const now = options.now ?? new Date();
  const staleMs = options.staleMs ?? DEFAULT_STALE_LOCK_MS;
  const cutoff = new Date(now.getTime() - staleMs);

  const stuckJobs = await NotificationLog.find({
    status: 'processing',
    lockedAt: {$lt: cutoff},
  } as Record<string, unknown>).lean();

  let recoveredCount = 0;
  let failedCount = 0;

  for (const job of stuckJobs) {
    const exceeded = Number(job.attempts || 0) >= Number(job.maxAttempts || 3);
    const updated = await NotificationLog.findOneAndUpdate(
      {
        _id: job._id,
        status: 'processing',
        lockedAt: {$lt: cutoff},
      } as Record<string, unknown>,
      {
        $set: {
          status: exceeded ? 'failed' : 'pending',
          lockedAt: null,
          nextAttemptAt: exceeded ? null : now,
          lastError: exceeded
            ? 'Job interrupted across restarts and reached maximum retry attempts.'
            : 'Recovered interrupted processing job after worker restart.',
        },
      },
      {new: true}
    );

    if (updated) {
      if (exceeded) failedCount += 1;
      else recoveredCount += 1;
    }
  }

  lastRecoveryCount = recoveredCount + failedCount;
  if (recoveredCount > 0 || failedCount > 0) {
    await AuditLog.create({
      actorUserId: null,
      actorRole: 'system',
      action: 'NOTIFICATION_JOBS_RECOVERED',
      targetUserId: null,
      details: {recoveredCount, failedCount},
      ipAddress: '',
    }).catch(() => undefined);
  }

  return {recoveredCount, failedCount};
}

/**
 * Atomically claims and processes one batch of due email notification jobs
 * from the MongoDB-backed NotificationLog queue.
 */
export async function processNotificationBatch(options: {
  batchSize?: number;
  minDelayMs?: number;
  baseBackoffMs?: number;
  now?: Date;
} = {}): Promise<{
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
}> {
  const batchSize = Math.max(1, Math.min(50, options.batchSize ?? DEFAULT_BATCH_SIZE));
  const minDelayMs = options.minDelayMs ?? DEFAULT_MIN_SEND_DELAY_MS;
  const baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  const now = options.now ?? new Date();

  let claimed = 0;
  let sent = 0;
  let retried = 0;
  let failed = 0;

  for (let i = 0; i < batchSize; i += 1) {
    // Atomic claim prevents duplicate processing across overlapping workers/restarts
    const job = (await NotificationLog.findOneAndUpdate(
      {
        channel: 'email',
        status: {$in: ['pending', 'skipped_quiet_hours']},
        $or: [{nextAttemptAt: null}, {nextAttemptAt: {$lte: now}}],
      } as Record<string, unknown>,
      {
        $set: {
          status: 'processing',
          lockedAt: now,
        },
        $inc: {attempts: 1},
      },
      {
        new: true,
        sort: {priority: 1, nextAttemptAt: 1, createdAt: 1},
      }
    )) as INotificationLog | null;

    if (!job) break;
    claimed += 1;

    if (i > 0 && minDelayMs > 0) {
      await sleep(minDelayMs);
    }

    const recipientEmail = await lookupUserEmailForDispatch(job.recipientUserId);
    if (!recipientEmail) {
      await NotificationLog.findOneAndUpdate(
        {_id: job._id},
        {
          $set: {
            status: 'failed',
            lockedAt: null,
            nextAttemptAt: null,
            lastError: 'Recipient email address is missing or invalid.',
          },
        }
      );
      if (job.notificationId) {
        await Notification.findOneAndUpdate(
          {_id: job.notificationId},
          {$set: {emailSent: false, emailError: 'Recipient email address is missing or invalid.'}}
        ).catch(() => undefined);
      }
      failed += 1;
      continue;
    }

    let sendResult: {sent: boolean; messageId?: string; error?: string};
    try {
      sendResult = await mailerGateway.send({
        to: recipientEmail,
        subject: job.subject,
        html: job.bodyHtml,
        text: job.bodyText,
      });
    } catch (err) {
      sendResult = {
        sent: false,
        error: sanitizeMailerError(err),
      };
    }

    if (sendResult.sent) {
      await NotificationLog.findOneAndUpdate(
        {_id: job._id},
        {
          $set: {
            status: 'sent',
            sentAt: now,
            lockedAt: null,
            nextAttemptAt: null,
            lastError: null,
            providerMessageId: sendResult.messageId || null,
          },
        }
      );
      if (job.notificationId) {
        await Notification.findOneAndUpdate(
          {_id: job.notificationId},
          {$set: {emailSent: true, emailError: null}}
        ).catch(() => undefined);
      }
      sent += 1;
    } else {
      const safeErr = sanitizeMailerError(sendResult.error || 'Email delivery failed.');
      const currentAttempts = Number(job.attempts || 1);
      const maxAttempts = Number(job.maxAttempts || 3);

      if (currentAttempts < maxAttempts) {
        const backoffMs = computeExponentialBackoffMs(currentAttempts, baseBackoffMs);
        await NotificationLog.findOneAndUpdate(
          {_id: job._id},
          {
            $set: {
              status: 'pending',
              lockedAt: null,
              nextAttemptAt: new Date(now.getTime() + backoffMs),
              lastError: safeErr,
            },
          }
        );
        retried += 1;
      } else {
        await NotificationLog.findOneAndUpdate(
          {_id: job._id},
          {
            $set: {
              status: 'failed',
              lockedAt: null,
              nextAttemptAt: null,
              lastError: safeErr,
            },
          }
        );
        if (job.notificationId) {
          await Notification.findOneAndUpdate(
            {_id: job.notificationId},
            {$set: {emailSent: false, emailError: safeErr}}
          ).catch(() => undefined);
        }
        failed += 1;
      }
    }
  }

  lastTickAt = now;
  return {claimed, sent, retried, failed};
}

/**
 * Generates daily or weekly email digests from deferred_digest NotificationLog rows.
 * Skips empty digests, prevents duplicates per local timezone period, and tracks lastDigestSentAt.
 * Never claims included rows were delivered until the queued digest email is actually sent.
 */
export async function generatePendingDigests(options: {
  frequency: 'daily' | 'weekly';
  now?: Date;
}): Promise<{digestsQueued: number; skippedEmpty: number; skippedDuplicate: number}> {
  const {frequency, now = new Date()} = options;

  const subscribedPrefs = await StudentPreference.find({
    'notificationPreferences.frequency': frequency,
    'notificationPreferences.emailEnabled': {$ne: false},
    'notificationPreferences.pausePromotional': {$ne: true},
  } as Record<string, unknown>).lean();

  let digestsQueued = 0;
  let skippedEmpty = 0;
  let skippedDuplicate = 0;

  for (const pref of subscribedPrefs) {
    const timezone =
      pref.notificationPreferences?.quietHours?.timezone || DEFAULT_QUIET_HOURS.timezone;
    const dateKey = formatLocalDateKey(now, timezone, frequency);
    const dedupeKey = buildNotificationDedupeKey([
      'digest',
      frequency,
      dateKey,
      String(pref.studentUserId),
    ]);

    const existingDigest = await NotificationLog.findOne({
      recipientUserId: pref.studentUserId,
      channel: 'email',
      dedupeKey,
    } as Record<string, unknown>)
      .select('_id')
      .lean();
    if (existingDigest) {
      skippedDuplicate += 1;
      continue;
    }

    const deferredItems = await NotificationLog.find({
      recipientUserId: pref.studentUserId,
      channel: 'email',
      status: 'deferred_digest',
      digestForDate: null,
    } as Record<string, unknown>)
      .sort({createdAt: 1})
      .limit(25)
      .lean();

    if (deferredItems.length === 0) {
      skippedEmpty += 1;
      continue;
    }

    const profile = await StudentProfile.findOne({userId: pref.studentUserId})
      .select('fullName')
      .lean()
      .catch(() => null);

    const emailContent = buildDigestEmail({
      recipientName: profile?.fullName || 'Volunteer',
      frequency,
      periodLabel: dateKey,
      items: deferredItems.map((item) => ({
        title: item.subject,
        summary: (item.bodyText || '').split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 180),
        url: item.deepLink || undefined,
      })),
    });

    try {
      const digestLog = await NotificationLog.create({
        notificationId: null,
        recipientUserId: pref.studentUserId,
        eventId: null,
        channel: 'email',
        category: 'promotional',
        priority: 'normal',
        notificationType: 'reminder',
        subject: emailContent.subject,
        bodyText: emailContent.text.slice(0, 4000),
        bodyHtml: emailContent.html.slice(0, 16000),
        status: 'pending',
        attempts: 0,
        maxAttempts: 3,
        nextAttemptAt: now,
        dedupeKey,
        digestForDate: dateKey,
        metadata: {
          isDigest: true,
          frequency,
          itemCount: deferredItems.length,
          includedLogIds: deferredItems.map((d) => String(d._id)),
        },
      });

      // Tag included deferred rows with digestForDate so they are never bundled twice.
      // Intentionally do NOT set their status to 'sent' — actual delivery is tracked on digestLog.
      await NotificationLog.updateMany(
        {_id: {$in: deferredItems.map((d) => d._id)}} as Record<string, unknown>,
        {
          $set: {
            digestForDate: dateKey,
            'metadata.bundledInDigestId': String(digestLog._id),
          },
        }
      );

      await StudentPreference.findOneAndUpdate(
        {studentUserId: pref.studentUserId},
        {$set: {lastDigestSentAt: now}}
      ).catch(() => undefined);

      digestsQueued += 1;
    } catch (err: unknown) {
      const mongoErr = err as {code?: number};
      if (mongoErr?.code === 11000) {
        skippedDuplicate += 1;
      }
    }
  }

  return {digestsQueued, skippedEmpty, skippedDuplicate};
}

export function startNotificationWorker(options: {
  intervalMs?: number;
  digestIntervalMs?: number;
} = {}): void {
  if (workerTimer || mongoose.connection.readyState !== 1) {
    return;
  }

  // Immediate startup recovery for interrupted jobs across Render restarts/sleep
  recoverStuckNotificationJobs().catch(() => undefined);
  recoverStuckAutomationJobs()
    .then(() =>
      Promise.all([
        runEventLifecycleEngineTick({triggerSource: 'startup'}),
        runDailyGraduationClassificationJob({
          triggerSource: 'startup',
          respectNextRunAt: true,
        }),
      ])
    )
    .catch(() => undefined);

  const intervalMs = options.intervalMs ?? DEFAULT_WORKER_INTERVAL_MS;
  const digestIntervalMs = options.digestIntervalMs ?? DEFAULT_DIGEST_INTERVAL_MS;

  workerTimer = setInterval(() => {
    if (isTickRunning || mongoose.connection.readyState !== 1) return;
    isTickRunning = true;
    processNotificationBatch()
      .catch(() => undefined)
      .finally(() => {
        isTickRunning = false;
      });
  }, intervalMs);
  workerTimer.unref?.();

  digestTimer = setInterval(() => {
    if (isDigestRunning || mongoose.connection.readyState !== 1) return;
    isDigestRunning = true;
    Promise.all([
      generatePendingDigests({frequency: 'daily'}),
      generatePendingDigests({frequency: 'weekly'}),
      runEventLifecycleEngineTick({triggerSource: 'interval'}),
      runDailyGraduationClassificationJob({
        triggerSource: 'interval',
        respectNextRunAt: true,
      }),
      extendActiveProgrammeSessionWindows(),
    ])
      .catch(() => undefined)
      .finally(() => {
        isDigestRunning = false;
      });
  }, digestIntervalMs);
  digestTimer.unref?.();
}

export function stopNotificationWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  if (digestTimer) {
    clearInterval(digestTimer);
    digestTimer = null;
  }
}
