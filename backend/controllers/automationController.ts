import crypto from 'node:crypto';
import type {Request, Response} from 'express';
import mongoose from 'mongoose';
import {env} from '../config/env.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event} from '../models/Event.ts';
import type {TaskPriority} from '../models/Task.ts';
import {
  autoAssignTasksForEvent,
  getAutomationEngineStatus,
  getNgoEventAutomationSummary,
  recoverStuckAutomationJobs,
  runEventLifecycleEngineTick,
  type AutoAssignTaskInput,
} from '../services/lifecycleEngineService.ts';
import {
  generatePendingDigests,
  processNotificationBatch,
  recoverStuckNotificationJobs,
} from '../services/notificationWorker.ts';
import {optionalPlainString} from '../utils/sanitize.ts';

function timingSafeSecretEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Secret-protected HTTP cron trigger endpoint for external schedulers
 * (e.g., Render Cron Job, GitHub Actions, uptime monitor) so lifecycle
 * automation runs reliably even when a free-tier web dyno sleeps.
 */
export async function triggerCronAutomationTick(
  req: Request,
  res: Response
): Promise<void> {
  const configuredSecret = env.automationCronSecret;
  if (!configuredSecret || configuredSecret.length < 16) {
    res.status(503).json({
      success: false,
      error:
        'External automation trigger is not configured. Set AUTOMATION_CRON_SECRET (>= 16 chars) on the server.',
    });
    return;
  }

  const headerSecret = String(req.headers['x-automation-secret'] || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerSecret = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const provided = headerSecret || bearerSecret;

  if (!provided || !timingSafeSecretEqual(provided, configuredSecret)) {
    res.status(401).json({
      success: false,
      error: 'Unauthorized automation trigger request.',
    });
    return;
  }

  await recoverStuckAutomationJobs().catch(() => undefined);
  await recoverStuckNotificationJobs().catch(() => undefined);

  const engineResult = await runEventLifecycleEngineTick({
    triggerSource: 'cron_http',
  });

  const [notificationBatch, dailyDigests, weeklyDigests] = await Promise.all([
    processNotificationBatch().catch(() => null),
    generatePendingDigests({frequency: 'daily'}).catch(() => null),
    generatePendingDigests({frequency: 'weekly'}).catch(() => null),
  ]);

  res.status(200).json({
    success: true,
    skipped: engineResult.skipped,
    reason: engineResult.reason || null,
    summary: engineResult.summary,
    notifications: notificationBatch,
    digests: {daily: dailyDigests, weekly: weeklyDigests},
  });
}

export async function getAdminAutomationStatus(
  _req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const status = await getAutomationEngineStatus();
  res.status(200).json({
    success: true,
    automation: status,
  });
}

export async function runAdminAutomationTick(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const force = Boolean(req.body?.force);

  await recoverStuckAutomationJobs().catch(() => undefined);
  const result = await runEventLifecycleEngineTick({
    triggerSource: 'admin_manual',
    force,
  });

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_AUTOMATION_TICK_TRIGGERED',
    targetUserId: adminUser._id,
    details: {
      force,
      skipped: result.skipped,
      eventsScanned: result.summary.eventsScanned,
      completed: result.summary.lifecycle.completed,
      creditsAutoIssued: result.summary.rewards.creditsAutoIssued,
      certificatesAutoIssued: result.summary.rewards.certificatesAutoIssued,
      anomaliesDetected: result.summary.anomalies.detected,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    skipped: result.skipped,
    reason: result.reason || null,
    summary: result.summary,
  });
}

export async function resolveAdminEventAnomaly(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }

  const code = optionalPlainString(req.body?.code);
  const entityId = optionalPlainString(req.body?.entityId);
  const note = optionalPlainString(req.body?.note).slice(0, 400);
  const rawAction = optionalPlainString(req.body?.action).toLowerCase() || 'resolve';
  const action =
    rawAction === 'escalate' || rawAction === 'reject' ? rawAction : 'resolve';

  if (!code) {
    res.status(400).json({success: false, error: 'Anomaly code is required.'});
    return;
  }
  if ((action === 'escalate' || action === 'reject') && note.length < 5) {
    res.status(400).json({
      success: false,
      error: 'Provide a clear reason (at least 5 characters) when escalating or rejecting an exception.',
    });
    return;
  }

  const event = await Event.findById(eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }

  let resolvedCount = 0;
  event.automationAnomalies = (event.automationAnomalies || []).map((item) => {
    if (
      item.code === code &&
      (!entityId || String(item.entityId || '') === entityId) &&
      !item.resolved
    ) {
      resolvedCount += 1;
      if (action === 'escalate') {
        return {...item, severity: 'critical' as const, resolved: false};
      }
      return {...item, resolved: true};
    }
    return item;
  });

  if (resolvedCount > 0) {
    await event.save();
    await AuditLog.create({
      actorUserId: adminUser._id,
      actorRole: 'admin',
      action:
        action === 'escalate'
          ? 'AUTOMATION_ANOMALY_ESCALATED'
          : action === 'reject'
            ? 'AUTOMATION_ANOMALY_REJECTED'
            : 'AUTOMATION_ANOMALY_RESOLVED',
      targetUserId: event.ngoUserId,
      details: {
        eventId: String(event._id),
        code,
        entityId: entityId || '',
        action,
        resolvedCount,
        note,
        actorPlatformId: adminUser.uniquePlatformId || null,
      },
      ipAddress: req.ip || '',
    }).catch(() => undefined);
  }

  res.status(200).json({
    success: true,
    action,
    resolvedCount,
  });
}

export async function retryAdminAutomationJob(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const adminUser = req.authUser!;
  const jobKey = optionalPlainString(req.params.jobKey).slice(0, 120);
  if (!jobKey) {
    res.status(400).json({success: false, error: 'Job key is required.'});
    return;
  }

  await recoverStuckAutomationJobs().catch(() => undefined);
  await recoverStuckNotificationJobs().catch(() => undefined);

  const result = await runEventLifecycleEngineTick({
    triggerSource: 'admin_manual',
    force: false,
  });

  await AuditLog.create({
    actorUserId: adminUser._id,
    actorRole: 'admin',
    action: 'ADMIN_AUTOMATION_JOB_RETRIED',
    targetUserId: adminUser._id,
    details: {
      jobKey,
      skipped: result.skipped,
      reason: result.reason || null,
      actorPlatformId: adminUser.uniquePlatformId || null,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: result.skipped
      ? `Job retry skipped: ${result.reason || 'already running'}.`
      : `Automation job '${jobKey}' retried idempotently.`,
    skipped: result.skipped,
    summary: result.summary,
  });
}

export async function getNgoEventAutomationSummaryController(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }

  const result = await getNgoEventAutomationSummary({
    eventId,
    ngoUserId: ngoUser._id,
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }

  res.status(200).json({
    success: true,
    summary: result.summary,
  });
}

export async function autoAssignNgoEventTasks(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {eventId} = req.params;
  if (!mongoose.isValidObjectId(eventId)) {
    res.status(400).json({success: false, error: 'Invalid event ID.'});
    return;
  }

  const event = await Event.findById(eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Event not found.'});
    return;
  }
  if (String(event.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({success: false, error: 'Access restricted to event owner.'});
    return;
  }
  if (event.status === 'cancelled' || event.status === 'completed') {
    res.status(400).json({
      success: false,
      error: `Cannot auto-assign tasks for an event in '${event.status}' status.`,
    });
    return;
  }

  const rawTasks = Array.isArray(req.body?.tasks) ? req.body.tasks : [];
  if (rawTasks.length === 0) {
    res.status(400).json({
      success: false,
      error: 'Provide at least one task definition in tasks[].',
    });
    return;
  }
  if (rawTasks.length > 25) {
    res.status(400).json({
      success: false,
      error: 'Maximum 25 tasks can be auto-assigned in a single batch.',
    });
    return;
  }

  const sanitized: AutoAssignTaskInput[] = rawTasks.map((entry: Record<string, unknown>) => {
    const rawPriority = String(entry?.priority || 'medium').toLowerCase();
    const priority: TaskPriority =
      rawPriority === 'low' || rawPriority === 'high' ? rawPriority : 'medium';
    const rawSkills = Array.isArray(entry?.requiredSkills)
      ? entry.requiredSkills.map((s) => optionalPlainString(s)).filter(Boolean).slice(0, 10)
      : [];
    return {
      title: optionalPlainString(entry?.title).slice(0, 160),
      description: optionalPlainString(entry?.description).slice(0, 1000),
      priority,
      dueDate: entry?.dueDate ? String(entry.dueDate) : null,
      requiredSkills: rawSkills,
    };
  });

  const result = await autoAssignTasksForEvent({
    event,
    tasks: sanitized,
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
  });

  res.status(200).json({
    success: true,
    message: `Auto-assigned ${result.created.length} task(s).${
      result.skipped.length > 0 ? ` Skipped ${result.skipped.length}.` : ''
    }`,
    createdCount: result.created.length,
    skippedCount: result.skipped.length,
    assignments: result.assignments,
    skipped: result.skipped,
    tasks: result.created,
  });
}
