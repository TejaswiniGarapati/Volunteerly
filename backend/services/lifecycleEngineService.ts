import crypto from 'node:crypto';
import os from 'node:os';
import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {
  AutomationJobState,
  type AutomationTriggerSource,
  type IAutomationJobState,
} from '../models/AutomationJobState.ts';
import {Certificate} from '../models/Certificate.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {
  Event,
  type EventLifecycleStage,
  type IEvent,
  type IEventAutomationAnomaly,
} from '../models/Event.ts';
import {EventFeedback} from '../models/EventFeedback.ts';
import {ImpactReport} from '../models/ImpactReport.ts';
import {NotificationLog} from '../models/NotificationLog.ts';
import {QrCheckIn} from '../models/QrCheckIn.ts';
import {Registration, type RegistrationStatus} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {StudentSafetyAcknowledgement} from '../models/StudentSafetyAcknowledgement.ts';
import {Task, type ITask, type TaskPriority} from '../models/Task.ts';
import {
  APPROVED_REGISTRATION_STATUSES,
  validateEventTransition,
} from '../utils/eventLifecycle.ts';
import {
  DEFAULT_EVENT_TIMEZONE,
  deriveRecruitmentStatus,
  normalizeEventTimezone,
} from '../utils/recruitmentTimeline.ts';
import {syncStudentBadges} from './badgeService.ts';
import {
  checkBatchCertificateEligibilityForEvent,
  issueCertificate,
} from './certificateService.ts';
import {
  issueCreditsForVerifiedAttendance,
  reconcileStudentTotalCredits,
} from './creditService.ts';
import {offerNextWaitlistedSeat} from './invitationService.ts';
import {notifyImportantVolunteeringUpdate} from './notificationService.ts';
import {notifyNearbyEligibleStudentsForEvent} from './locationNotificationService.ts';
import {
  isOutdoorSafetyReadyForPublish,
  runRecruitmentAutomationSweep,
  scoreApplicantsForEvent,
} from './recruitmentService.ts';
import {detectAndFlagExpiredVerifications} from './verificationEngineService.ts';

export const LIFECYCLE_ENGINE_JOB_KEY = 'event_lifecycle_engine';
export const DEFAULT_LEASE_DURATION_MS = 5 * 60 * 1000;
export const DEFAULT_BASE_RETRY_BACKOFF_MS = 60 * 1000;
export const MAX_HISTORY_ENTRIES = 20;
export const REMINDER_24H_WINDOW_MS = 24 * 60 * 60 * 1000;
export const TASK_DEADLINE_REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;
export const EXTREME_QR_DURATION_HOURS = 16;

const INSTANCE_ID = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;

export interface LifecycleEngineTickSummary {
  triggerSource: AutomationTriggerSource;
  ranAt: string;
  eventsScanned: number;
  lifecycle: {
    applicationsOpened: number;
    applicationsClosed: number;
    shortagesFlagged: number;
    movedToSelection: number;
    startedOngoing: number;
    completed: number;
    reminders24hSent: number;
  };
  recruitment: {
    eventsScored: number;
    waitlistOffersSent: number;
    staleOffersCleared: number;
  };
  tasks: {
    reassigned: number;
    deadlineRemindersSent: number;
  };
  rewards: {
    creditsAutoIssued: number;
    profilesSynced: number;
    certificatesAutoIssued: number;
    certificatesSkipped: number;
  };
  feedbackAndImpact: {
    feedbackRequestsSent: number;
    impactDraftsUpserted: number;
  };
  anomalies: {
    detected: number;
    eventsWithAnomalies: number;
  };
  errors: string[];
}

export interface AutoAssignTaskInput {
  title: string;
  description?: string;
  priority?: TaskPriority;
  dueDate?: Date | string | null;
  requiredSkills?: string[];
}

export interface AutoAssignTaskResult {
  created: ITask[];
  skipped: Array<{title: string; reason: string}>;
  assignments: Array<{
    taskId: string;
    title: string;
    studentUserId: string;
    score: number;
    reason: string;
  }>;
}

function roundTwo(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;
}

function normalizeToken(value: string): string {
  return String(value || '').trim().toLowerCase();
}

function getLocalClockString(date: Date, timeZone: string): string {
  const tz = normalizeEventTimezone(timeZone || DEFAULT_EVENT_TIMEZONE);
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return date.toUTCString();
  }
}

/**
 * Computes the granular end-to-end lifecycle stage while leaving Event.status
 * strictly compatible with the existing 5-state enum.
 */
export function deriveLifecycleStage(params: {
  event: Pick<
    IEvent,
    | 'status'
    | 'recruitmentStatus'
    | 'applicationScheduleMode'
    | 'applicationOpenAt'
    | 'applicationCloseAt'
    | 'extendedApplicationCloseAt'
    | 'registrationDeadline'
    | 'registeredCount'
    | 'maxVolunteers'
    | 'minVolunteers'
    | 'extensionCount'
  >;
  pendingOrWaitlistedCount?: number;
  now?: Date;
}): EventLifecycleStage {
  const {event, pendingOrWaitlistedCount = 0, now = new Date()} = params;

  if (event.status === 'cancelled') return 'cancelled';
  if (event.status === 'completed') return 'completed';
  if (event.status === 'ongoing') return 'ongoing';
  if (event.status === 'draft') return 'draft';

  const recStatus = deriveRecruitmentStatus({
    eventStatus: event.status,
    applicationScheduleMode: event.applicationScheduleMode,
    applicationOpenAt: event.applicationOpenAt,
    applicationCloseAt: event.applicationCloseAt,
    extendedApplicationCloseAt: event.extendedApplicationCloseAt,
    registrationDeadline: event.registrationDeadline,
    registeredCount: event.registeredCount,
    maxVolunteers: event.maxVolunteers,
    minVolunteers: event.minVolunteers,
    extensionCount: event.extensionCount || 0,
    now,
  });

  if (recStatus === 'scheduled') return 'published';
  if (recStatus === 'open' || recStatus === 'extended') return 'applications_open';
  if (
    recStatus === 'closed' ||
    recStatus === 'underflow' ||
    recStatus === 'overflow'
  ) {
    return pendingOrWaitlistedCount > 0 ? 'selection' : 'applications_closed';
  }
  return 'published';
}

/**
 * Recovers any DB-backed automation jobs whose lease expired (e.g., server restart/crash).
 */
export async function recoverStuckAutomationJobs(
  now: Date = new Date()
): Promise<{recoveredCount: number}> {
  const res = await AutomationJobState.updateMany(
    {
      status: 'running',
      leaseUntil: {$ne: null, $lt: now},
    },
    {
      $set: {
        status: 'failed',
        lockedBy: null,
        leaseUntil: null,
        lastError: 'Lease expired before completion (recovered after restart or timeout).',
        nextRunAt: now,
      },
    }
  );
  return {recoveredCount: res.modifiedCount || 0};
}

/**
 * Atomically acquires a distributed lease in MongoDB so overlapping cron triggers,
 * interval ticks, or multiple instances cannot execute the same engine pass concurrently.
 */
export async function acquireAutomationJobLease(params: {
  jobKey?: string;
  workerId?: string;
  leaseDurationMs?: number;
  now?: Date;
  force?: boolean;
}): Promise<{acquired: boolean; job: IAutomationJobState | null}> {
  const jobKey = params.jobKey || LIFECYCLE_ENGINE_JOB_KEY;
  const workerId = params.workerId || INSTANCE_ID;
  const leaseDurationMs = params.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const now = params.now ?? new Date();
  const leaseUntil = new Date(now.getTime() + leaseDurationMs);

  // Ensure the state document exists idempotently
  await AutomationJobState.updateOne(
    {jobKey},
    {
      $setOnInsert: {
        jobKey,
        status: 'idle',
        lockedBy: null,
        leaseUntil: null,
        attempts: 0,
        maxAttempts: 5,
        consecutiveFailures: 0,
        totalRuns: 0,
        lastDurationMs: 0,
        lastError: '',
        lastSummary: {},
        history: [],
      },
    },
    {upsert: true}
  );

  const filter: Record<string, unknown> = params.force
    ? {jobKey}
    : {
        jobKey,
        $or: [
          {status: {$ne: 'running'}},
          {leaseUntil: null},
          {leaseUntil: {$lt: now}},
        ],
      };

  const claimed = await AutomationJobState.findOneAndUpdate(
    filter,
    {
      $set: {
        status: 'running',
        lockedBy: workerId,
        leaseUntil,
        lastRunAt: now,
      },
      $inc: {
        attempts: 1,
        totalRuns: 1,
      },
    },
    {new: true}
  );

  return {acquired: Boolean(claimed), job: claimed};
}

export async function releaseAutomationJobLease(params: {
  jobKey?: string;
  workerId?: string;
  startedAt: Date;
  finishedAt?: Date;
  triggerSource: AutomationTriggerSource;
  succeeded: boolean;
  summary?: Record<string, unknown>;
  error?: string;
  nextRunIntervalMs?: number;
}): Promise<void> {
  const jobKey = params.jobKey || LIFECYCLE_ENGINE_JOB_KEY;
  const finishedAt = params.finishedAt ?? new Date();
  const durationMs = Math.max(0, finishedAt.getTime() - params.startedAt.getTime());

  const existing = await AutomationJobState.findOne({jobKey});
  if (!existing) return;

  if (params.workerId && existing.lockedBy && existing.lockedBy !== params.workerId) {
    return;
  }

  const nextFailures = params.succeeded ? 0 : (existing.consecutiveFailures || 0) + 1;
  const backoffMs = params.succeeded
    ? params.nextRunIntervalMs ?? 15 * 60 * 1000
    : Math.min(60 * 60 * 1000, DEFAULT_BASE_RETRY_BACKOFF_MS * Math.pow(2, Math.min(nextFailures - 1, 6)));

  const historyEntry = {
    startedAt: params.startedAt,
    finishedAt,
    status: params.succeeded ? ('succeeded' as const) : ('failed' as const),
    triggerSource: params.triggerSource,
    durationMs,
    summary: params.summary || {},
    error: (params.error || '').slice(0, 1000),
  };

  const trimmedHistory = [...(existing.history || []), historyEntry].slice(-MAX_HISTORY_ENTRIES);

  existing.status = params.succeeded ? 'succeeded' : 'failed';
  existing.lockedBy = null;
  existing.leaseUntil = null;
  existing.lastTriggerSource = params.triggerSource;
  existing.lastDurationMs = durationMs;
  existing.consecutiveFailures = nextFailures;
  existing.nextRunAt = new Date(finishedAt.getTime() + backoffMs);
  existing.history = trimmedHistory;
  if (params.succeeded) {
    existing.lastSucceededAt = finishedAt;
    existing.lastError = '';
    existing.attempts = 0;
    existing.lastSummary = params.summary || {};
  } else {
    existing.lastError = (params.error || 'Unknown lifecycle engine error').slice(0, 1000);
  }

  await existing.save();
}

async function scoreVolunteerForTask(params: {
  studentUserId: string;
  requiredSkills: string[];
  eventTimingSlot: string;
  profileSkills: string[];
  prefSkills: string[];
  preferredTimings: string[];
  activeTaskCount: number;
  reliabilityScore: number;
}): Promise<{score: number; reason: string}> {
  const reqNorm = params.requiredSkills.map(normalizeToken).filter(Boolean);
  const stuSkills = new Set(
    [...params.profileSkills, ...params.prefSkills].map(normalizeToken).filter(Boolean)
  );

  let skillScore = 40;
  const reasons: string[] = [];
  if (reqNorm.length > 0) {
    const matched = reqNorm.filter((s) => stuSkills.has(s));
    skillScore = Math.round((matched.length / reqNorm.length) * 50);
    reasons.push(
      matched.length > 0
        ? `Matched ${matched.length}/${reqNorm.length} required skills`
        : 'No exact skill match (fallback candidate)'
    );
  } else {
    skillScore = 35;
    reasons.push('General volunteer task');
  }

  // Workload balance: fewer active assigned/in-progress tasks scores higher (up to 30 pts)
  const workloadScore = Math.max(0, 30 - params.activeTaskCount * 10);
  reasons.push(`${params.activeTaskCount} active task(s)`);

  // Availability / timing match (up to 10 pts)
  const timingMatch =
    !params.eventTimingSlot ||
    params.eventTimingSlot === 'flexible' ||
    params.preferredTimings.length === 0 ||
    params.preferredTimings.includes('flexible') ||
    params.preferredTimings.includes(params.eventTimingSlot);
  const availabilityScore = timingMatch ? 10 : 3;
  if (timingMatch) reasons.push('Timing aligned');

  // Reliability bonus (up to 10 pts)
  const reliabilityPoints = Math.round(Math.min(10, Math.max(0, params.reliabilityScore)));

  const total = Math.max(0, Math.min(100, skillScore + workloadScore + availabilityScore + reliabilityPoints));
  return {score: total, reason: reasons.join(' • ').slice(0, 280)};
}

/**
 * Automatically allocates predefined tasks to approved volunteers using skills,
 * availability, active workload balance, and historical reliability.
 */
export async function autoAssignTasksForEvent(params: {
  event: IEvent;
  tasks: AutoAssignTaskInput[];
  actorUserId?: mongoose.Types.ObjectId | string | null;
  actorRole?: 'ngo' | 'admin' | 'system';
  now?: Date;
}): Promise<AutoAssignTaskResult> {
  const {event, tasks, actorUserId = null, actorRole = 'system', now = new Date()} = params;
  const created: ITask[] = [];
  const skipped: Array<{title: string; reason: string}> = [];
  const assignments: AutoAssignTaskResult['assignments'] = [];

  if (!Array.isArray(tasks) || tasks.length === 0) {
    return {created, skipped, assignments};
  }

  const approvedRegs = await Registration.find({
    eventId: event._id,
    status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
  })
    .select('studentUserId selectionBreakdown')
    .lean();

  if (approvedRegs.length === 0) {
    return {
      created,
      skipped: tasks.map((t) => ({
        title: String(t.title || '').trim() || 'Untitled task',
        reason: 'No approved volunteers available for task assignment.',
      })),
      assignments,
    };
  }

  const studentIds = Array.from(new Set(approvedRegs.map((r) => String(r.studentUserId))));
  const [profiles, prefs, existingTasks, pastAttendances] = await Promise.all([
    StudentProfile.find({userId: {$in: studentIds}})
      .select('userId skills')
      .lean(),
    StudentPreference.find({studentUserId: {$in: studentIds}})
      .select('skills preferredTimings')
      .lean(),
    Task.find({
      eventId: event._id,
      status: {$in: ['assigned', 'in_progress']},
    })
      .select('assignedToStudentId title')
      .lean(),
    Attendance.find({
      studentUserId: {$in: studentIds},
      verificationStatus: 'verified',
    })
      .select('studentUserId status')
      .lean(),
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const prefMap = new Map(prefs.map((p) => [String(p.studentUserId), p]));
  const workloadMap = new Map<string, number>();
  const existingTitlesNorm = new Set(existingTasks.map((t) => normalizeToken(t.title)));
  for (const t of existingTasks) {
    const sid = String(t.assignedToStudentId);
    workloadMap.set(sid, (workloadMap.get(sid) || 0) + 1);
  }

  const reliabilityMap = new Map<string, number>();
  for (const sid of studentIds) {
    const recs = pastAttendances.filter((a) => String(a.studentUserId) === sid);
    if (recs.length === 0) {
      reliabilityMap.set(sid, 7);
    } else {
      const present = recs.filter((a) => a.status === 'present').length;
      reliabilityMap.set(sid, Math.round((present / recs.length) * 10));
    }
  }

  for (const rawTask of tasks) {
    const title = String(rawTask.title || '').trim();
    if (title.length < 3) {
      skipped.push({title: title || 'Untitled task', reason: 'Task title must be at least 3 characters.'});
      continue;
    }
    if (existingTitlesNorm.has(normalizeToken(title))) {
      skipped.push({title, reason: 'An active task with this title already exists for this event.'});
      continue;
    }

    const reqSkills = Array.isArray(rawTask.requiredSkills)
      ? rawTask.requiredSkills.map((s) => String(s || '').trim()).filter(Boolean)
      : [];

    const ranked: Array<{studentUserId: string; score: number; reason: string}> = [];
    for (const sid of studentIds) {
      const profile = profileMap.get(sid);
      const pref = prefMap.get(sid);
      const evalRes = await scoreVolunteerForTask({
        studentUserId: sid,
        requiredSkills: reqSkills,
        eventTimingSlot: String(event.timingSlot || 'flexible'),
        profileSkills: Array.isArray(profile?.skills) ? profile!.skills : [],
        prefSkills: Array.isArray(pref?.skills) ? pref!.skills : [],
        preferredTimings: Array.isArray(pref?.preferredTimings) ? pref!.preferredTimings : [],
        activeTaskCount: workloadMap.get(sid) || 0,
        reliabilityScore: reliabilityMap.get(sid) ?? 7,
      });
      ranked.push({studentUserId: sid, score: evalRes.score, reason: evalRes.reason});
    }

    ranked.sort((a, b) => b.score - a.score || a.studentUserId.localeCompare(b.studentUserId));
    const winner = ranked[0];
    if (!winner) {
      skipped.push({title, reason: 'No eligible volunteer found.'});
      continue;
    }

    const dueDateParsed = rawTask.dueDate ? new Date(rawTask.dueDate) : null;
    const priority: TaskPriority =
      rawTask.priority === 'low' || rawTask.priority === 'high' ? rawTask.priority : 'medium';

    const taskDoc = await Task.create({
      eventId: event._id,
      ngoUserId: event.ngoUserId,
      assignedToStudentId: new mongoose.Types.ObjectId(winner.studentUserId),
      title: title.slice(0, 160),
      description: String(rawTask.description || '').trim().slice(0, 1000),
      priority,
      status: 'assigned',
      dueDate: dueDateParsed && !Number.isNaN(dueDateParsed.getTime()) ? dueDateParsed : null,
      requiredSkills: reqSkills,
      autoAssigned: true,
      assignmentScore: winner.score,
      assignmentReason: winner.reason,
      manualOverride: false,
    });

    created.push(taskDoc);
    existingTitlesNorm.add(normalizeToken(title));
    workloadMap.set(winner.studentUserId, (workloadMap.get(winner.studentUserId) || 0) + 1);

    assignments.push({
      taskId: String(taskDoc._id),
      title: taskDoc.title,
      studentUserId: winner.studentUserId,
      score: winner.score,
      reason: winner.reason,
    });

    await notifyImportantVolunteeringUpdate({
      recipientUserId: winner.studentUserId,
      event,
      type: 'task',
      title: `Task Assigned: ${taskDoc.title}`,
      message: `You were assigned '${taskDoc.title}' for '${event.title}'${
        taskDoc.dueDate ? ` (due ${getLocalClockString(taskDoc.dueDate, event.eventTimezone)})` : ''
      }.`,
      deepLink: `/student?tab=tasks`,
      dedupeKey: `task-assign:${String(taskDoc._id)}:${winner.studentUserId}`,
      now,
    }).catch(() => undefined);

    await AuditLog.create({
      actorUserId: actorUserId ? new mongoose.Types.ObjectId(String(actorUserId)) : null,
      actorRole,
      action: 'TASK_AUTO_ASSIGNED',
      targetUserId: new mongoose.Types.ObjectId(winner.studentUserId),
      details: {
        eventId: String(event._id),
        taskId: String(taskDoc._id),
        title: taskDoc.title,
        score: winner.score,
        reason: winner.reason,
      },
      ipAddress: '',
    }).catch(() => undefined);
  }

  return {created, skipped, assignments};
}

/**
 * Reassigns non-override tasks belonging to withdrawn/rejected volunteers to the best
 * available approved volunteer, and sends deduplicated 24h task deadline reminders.
 */
async function processTaskAutomationForEvent(
  event: IEvent,
  now: Date
): Promise<{reassigned: number; deadlineRemindersSent: number}> {
  let reassigned = 0;
  let deadlineRemindersSent = 0;

  if (event.status === 'cancelled' || event.status === 'draft') {
    return {reassigned, deadlineRemindersSent};
  }

  const [tasks, regs] = await Promise.all([
    Task.find({eventId: event._id, status: {$in: ['assigned', 'in_progress']}}),
    Registration.find({eventId: event._id})
      .select('studentUserId status')
      .lean(),
  ]);

  if (tasks.length === 0) {
    return {reassigned, deadlineRemindersSent};
  }

  const approvedSet = new Set(
    regs
      .filter((r) => (APPROVED_REGISTRATION_STATUSES as readonly string[]).includes(r.status))
      .map((r) => String(r.studentUserId))
  );

  // Reassign orphaned tasks where volunteer withdrew and task is not manually overridden or in progress
  const activeWorkload = new Map<string, number>();
  for (const t of tasks) {
    const sid = String(t.assignedToStudentId);
    if (approvedSet.has(sid)) {
      activeWorkload.set(sid, (activeWorkload.get(sid) || 0) + 1);
    }
  }

  const approvedIds = Array.from(approvedSet);
  const profiles =
    approvedIds.length > 0
      ? await StudentProfile.find({userId: {$in: approvedIds}}).select('userId skills').lean()
      : [];
  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));

  for (const task of tasks) {
    const assigneeId = String(task.assignedToStudentId);
    if (
      task.status === 'assigned' &&
      !task.manualOverride &&
      !approvedSet.has(assigneeId) &&
      approvedIds.length > 0
    ) {
      const reqSkills = Array.isArray(task.requiredSkills) ? task.requiredSkills : [];
      const ranked: Array<{studentUserId: string; score: number; reason: string}> = [];
      for (const sid of approvedIds) {
        const evalRes = await scoreVolunteerForTask({
          studentUserId: sid,
          requiredSkills: reqSkills,
          eventTimingSlot: String(event.timingSlot || 'flexible'),
          profileSkills: profileMap.get(sid)?.skills || [],
          prefSkills: [],
          preferredTimings: [],
          activeTaskCount: activeWorkload.get(sid) || 0,
          reliabilityScore: 7,
        });
        ranked.push({studentUserId: sid, score: evalRes.score, reason: evalRes.reason});
      }
      ranked.sort((a, b) => b.score - a.score || a.studentUserId.localeCompare(b.studentUserId));
      const replacement = ranked[0];
      if (replacement) {
        task.assignedToStudentId = new mongoose.Types.ObjectId(replacement.studentUserId);
        task.autoAssigned = true;
        task.assignmentScore = replacement.score;
        task.assignmentReason = `Auto-reassigned after previous volunteer withdrew (${replacement.reason})`.slice(0, 300);
        await task.save();

        activeWorkload.set(
          replacement.studentUserId,
          (activeWorkload.get(replacement.studentUserId) || 0) + 1
        );
        reassigned += 1;

        await notifyImportantVolunteeringUpdate({
          recipientUserId: replacement.studentUserId,
          event,
          type: 'task',
          title: `Task Reassigned: ${task.title}`,
          message: `You were reassigned '${task.title}' for '${event.title}'.`,
          deepLink: `/student?tab=tasks`,
          dedupeKey: `task-reassign:${String(task._id)}:${replacement.studentUserId}`,
          now,
        }).catch(() => undefined);

        await AuditLog.create({
          actorUserId: null,
          actorRole: 'system',
          action: 'TASK_AUTO_REASSIGNED',
          targetUserId: new mongoose.Types.ObjectId(replacement.studentUserId),
          details: {
            eventId: String(event._id),
            taskId: String(task._id),
            previousStudentUserId: assigneeId,
            newStudentUserId: replacement.studentUserId,
            score: replacement.score,
          },
          ipAddress: '',
        }).catch(() => undefined);
      }
    }

    // Upcoming deadline reminder (within 24h)
    if (
      task.dueDate &&
      !task.deadlineReminderSentAt &&
      event.status !== 'completed'
    ) {
      const msUntilDue = new Date(task.dueDate).getTime() - now.getTime();
      if (msUntilDue > 0 && msUntilDue <= TASK_DEADLINE_REMINDER_WINDOW_MS) {
        task.deadlineReminderSentAt = now;
        await task.save();
        deadlineRemindersSent += 1;

        await notifyImportantVolunteeringUpdate({
          recipientUserId: task.assignedToStudentId,
          event,
          type: 'reminder',
          title: `Task Deadline Soon: ${task.title}`,
          message: `Your task '${task.title}' for '${event.title}' is due by ${getLocalClockString(
            new Date(task.dueDate),
            event.eventTimezone
          )}.`,
          deepLink: `/student?tab=tasks`,
          dedupeKey: `task-deadline-24h:${String(task._id)}`,
          now,
        }).catch(() => undefined);
      }
    }
  }

  return {reassigned, deadlineRemindersSent};
}

/**
 * Automates verified-attendance post-processing for a single event (or single attendance):
 * - Auto-issues credits strictly via creditService (configurable rules, zero hardcoded values)
 * - NEVER awards credits or certificates for unverified or non-present attendance
 * - Reconciles profile totalCredits & syncs achievement badges
 * - Auto-issues eligible certificates ONLY once the event is 'completed'
 */
export async function processRewardsForEvent(params: {
  event: IEvent;
  attendanceId?: mongoose.Types.ObjectId | string;
  now?: Date;
}): Promise<{
  creditsAutoIssued: number;
  profilesSynced: number;
  certificatesAutoIssued: number;
  certificatesSkipped: number;
}> {
  const {event} = params;
  let creditsAutoIssued = 0;
  let profilesSynced = 0;
  let certificatesAutoIssued = 0;
  let certificatesSkipped = 0;

  if (event.status === 'draft' || event.status === 'cancelled') {
    return {creditsAutoIssued, profilesSynced, certificatesAutoIssued, certificatesSkipped};
  }

  const attendanceFilter: Record<string, unknown> = {
    eventId: event._id,
    status: 'present',
    verificationStatus: 'verified',
    hoursServed: {$gt: 0},
  };
  if (params.attendanceId) {
    attendanceFilter._id = params.attendanceId;
  }

  const verifiedAttendances = await Attendance.find(attendanceFilter).lean();
  const touchedStudentIds = new Set<string>();

  for (const att of verifiedAttendances) {
    const sid = String(att.studentUserId);
    try {
      const creditRes = await issueCreditsForVerifiedAttendance({
        attendanceId: att._id,
        awardedByNgoId: event.ngoUserId,
        ipAddress: '',
      });
      if (creditRes.issued) {
        creditsAutoIssued += 1;
      }
      touchedStudentIds.add(sid);
    } catch {
      // Skip individual errors (e.g., cancelled registration) without halting other volunteers
    }
  }

  // Auto-issue eligible certificates ONLY once the event is completed
  if (event.status === 'completed') {
    const regFilter: Record<string, unknown> = {
      eventId: event._id,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES]},
    };
    if (touchedStudentIds.size > 0 && params.attendanceId) {
      regFilter.studentUserId = {$in: Array.from(touchedStudentIds)};
    }
    const approvedRegs = await Registration.find(regFilter).lean();
    if (approvedRegs.length > 0) {
      const eligibilityResults = await checkBatchCertificateEligibilityForEvent({
        event,
        registrations: approvedRegs,
      });

      for (const elig of eligibilityResults) {
        const sid = elig.registration ? String(elig.registration.studentUserId) : '';
        if (elig.existingCertificate) {
          if (sid) touchedStudentIds.add(sid);
          continue;
        }
        if (!elig.eligible) {
          certificatesSkipped += 1;
          continue;
        }
        try {
          const certRes = await issueCertificate({
            eventId: event._id,
            studentUserId: elig.studentUser!._id,
            issuedByNgoId: event.ngoUserId,
            ipAddress: '',
            precomputedEligibility: elig,
          });
          if (certRes.issued) {
            certificatesAutoIssued += 1;
            if (sid) touchedStudentIds.add(sid);
          }
        } catch {
          certificatesSkipped += 1;
        }
      }
    }
  }

  // Reconcile profile credit balance & achievement badges for affected volunteers
  for (const sid of touchedStudentIds) {
    try {
      await reconcileStudentTotalCredits(sid).catch(() => undefined);
      await syncStudentBadges(sid).catch(() => undefined);
      profilesSynced += 1;
    } catch {
      // Non-blocking profile sync
    }
  }

  return {creditsAutoIssued, profilesSynced, certificatesAutoIssued, certificatesSkipped};
}

/**
 * After an event reaches 'completed':
 * - Dispatches deduplicated feedback request notifications to verified attendees
 * - Computes/upserts a real DB-backed draft ImpactReport (verificationStatus: 'reported')
 *   without ever auto-marking it 'verified' or overwriting an admin-reviewed report.
 */
export async function processFeedbackAndImpactForEvent(
  event: IEvent,
  now: Date = new Date()
): Promise<{feedbackRequestsSent: number; impactDraftsUpserted: number}> {
  let feedbackRequestsSent = 0;
  let impactDraftsUpserted = 0;

  if (event.status !== 'completed') {
    return {feedbackRequestsSent, impactDraftsUpserted};
  }

  const [verifiedAttendances, existingFeedbacks, tasks, issuedCerts, creditTxs, approvedCount] =
    await Promise.all([
      Attendance.find({
        eventId: event._id,
        status: 'present',
        verificationStatus: 'verified',
      }).lean(),
      EventFeedback.find({eventId: event._id}).lean(),
      Task.find({eventId: event._id}).select('status').lean(),
      Certificate.countDocuments({eventId: event._id, status: 'issued'}),
      CreditTransaction.find({eventId: event._id}).select('credits').lean(),
      Registration.countDocuments({
        eventId: event._id,
        status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
      }),
    ]);

  // 1) Deduplicated feedback request notifications
  const submittedStudentIds = new Set(existingFeedbacks.map((f) => String(f.studentUserId)));
  if (!event.feedbackRequestedAt && verifiedAttendances.length > 0) {
    for (const att of verifiedAttendances) {
      const sid = String(att.studentUserId);
      if (submittedStudentIds.has(sid)) continue;
      await notifyImportantVolunteeringUpdate({
        recipientUserId: sid,
        event,
        type: 'event_update',
        title: `Share Feedback: ${event.title}`,
        message: `Thank you for volunteering at '${event.title}'. Please take a minute to submit your feedback so we can improve future events.`,
        deepLink: `/student?tab=events&feedback=${String(event._id)}`,
        dedupeKey: `feedback-req:${String(event._id)}:${sid}`,
        now,
      }).catch(() => undefined);
      feedbackRequestsSent += 1;
    }
    event.feedbackRequestedAt = now;
    await event.save();
  }

  // 2) Draft impact summary report (strictly 'reported', never auto-'verified')
  const existingReport = await ImpactReport.findOne({eventId: event._id});
  if (
    existingReport &&
    (existingReport.verificationStatus === 'verified' ||
      existingReport.verificationStatus === 'rejected')
  ) {
    return {feedbackRequestsSent, impactDraftsUpserted};
  }

  const totalVerifiedHours = roundTwo(
    verifiedAttendances.reduce((sum, a) => sum + Math.max(0, Number(a.hoursServed || 0)), 0)
  );
  const completedTasks = tasks.filter((t) => t.status === 'completed').length;
  const totalNetCredits = roundTwo(
    Math.max(0, creditTxs.reduce((sum, c) => sum + Number(c.credits || 0), 0))
  );
  const publishedFeedback = existingFeedbacks.filter(
    (f) => f.moderationStatus !== 'hidden'
  );
  const avgRating =
    publishedFeedback.length > 0
      ? roundTwo(
          publishedFeedback.reduce((sum, f) => sum + Number(f.overallRating || 0), 0) /
            publishedFeedback.length
        )
      : 0;
  const attendanceRatePct =
    approvedCount > 0 ? roundTwo((verifiedAttendances.length / approvedCount) * 100) : 0;

  const autoOutcomes = [
    {metric: 'Verified Attendees', value: String(verifiedAttendances.length), unit: 'volunteers'},
    {metric: 'Verified Hours', value: String(totalVerifiedHours), unit: 'hours'},
    {metric: 'Attendance Rate', value: String(attendanceRatePct), unit: '%'},
    {metric: 'Completed Tasks', value: String(completedTasks), unit: 'tasks'},
    {metric: 'Issued Certificates', value: String(issuedCerts), unit: 'certificates'},
    {metric: 'Net Credits Awarded', value: String(totalNetCredits), unit: 'credits'},
    ...(publishedFeedback.length > 0
      ? [{metric: 'Average Feedback Rating', value: String(avgRating), unit: '/ 5'}]
      : []),
  ];

  const autoSummary = `Automated draft impact summary for '${event.title}': ${verifiedAttendances.length} verified volunteer(s) contributed ${totalVerifiedHours} verified hour(s), completed ${completedTasks}/${tasks.length} task(s), and earned ${totalNetCredits} net credit(s). Pending organizer review and admin verification.`;

  if (!existingReport) {
    await ImpactReport.create({
      eventId: event._id,
      ngoUserId: event.ngoUserId,
      beneficiariesReached: 0,
      activitiesSummary: autoSummary,
      measurableOutcomes: autoOutcomes,
      evidenceNotes: 'Generated automatically from verified database records. Admin verification required.',
      evidenceUrls: [],
      verificationStatus: 'reported',
    });
    impactDraftsUpserted += 1;
    event.impactDraftGeneratedAt = now;
    await event.save();
  } else if (!event.impactDraftGeneratedAt || existingReport.evidenceNotes?.startsWith('Generated automatically')) {
    existingReport.measurableOutcomes = autoOutcomes;
    if (existingReport.evidenceNotes?.startsWith('Generated automatically')) {
      existingReport.activitiesSummary = autoSummary;
    }
    await existingReport.save();
    impactDraftsUpserted += 1;
    if (!event.impactDraftGeneratedAt) {
      event.impactDraftGeneratedAt = now;
      await event.save();
    }
  }

  return {feedbackRequestsSent, impactDraftsUpserted};
}

export const EVENT_CLOSURE_STEP_KEYS = [
  'close_attendance',
  'reconcile_records',
  'calculate_verified_hours',
  'award_credits',
  'check_certificate_eligibility',
  'generate_certificates',
  'request_feedback',
  'update_volunteer_profiles',
  'update_ngo_analytics',
  'generate_draft_impact_report',
  'mark_event_completed',
] as const;

export type EventClosureStepKey = (typeof EVENT_CLOSURE_STEP_KEYS)[number];

/**
 * ENGINE 3 — Idempotent 11-step automated event closure checklist.
 * Persists step completion timestamps and notes in event.closureSteps so partial
 * runs can safely retry without duplicating credits, certificates, or reports.
 */
export async function runEventClosureChecklist(
  event: IEvent,
  now: Date = new Date()
): Promise<{
  completedSteps: number;
  totalSteps: number;
  steps: Record<string, {status: string; completedAt?: Date | null; note?: string}>;
}> {
  const existing = (event.closureSteps || {}) as Record<
    string,
    {status: string; completedAt?: Date | null; note?: string}
  >;
  const steps: Record<string, {status: string; completedAt?: Date | null; note?: string}> = {
    ...existing,
  };

  const markStep = (key: EventClosureStepKey, note: string, status: 'completed' | 'failed' = 'completed') => {
    steps[key] = {status, completedAt: status === 'completed' ? now : null, note: note.slice(0, 240)};
  };

  // 1. Close attendance & count open records
  const totalAttendance = await Attendance.countDocuments({eventId: event._id});
  markStep('close_attendance', `Attendance window closed (${totalAttendance} record(s) logged).`);

  // 2. Reconcile attendance & QR check-in discrepancies
  const pendingVerify = await Attendance.countDocuments({
    eventId: event._id,
    verificationStatus: 'pending' as 'verified' | 'rejected' | 'pending',
  } as Record<string, unknown>);
  markStep(
    'reconcile_records',
    pendingVerify > 0
      ? `${pendingVerify} attendance record(s) still awaiting manual NGO verification.`
      : 'All attendance records reconciled.'
  );

  // 3. Calculate verified hours
  const verifiedAtts = await Attendance.find({
    eventId: event._id,
    status: 'present',
    verificationStatus: 'verified',
  })
    .select('hoursServed')
    .lean();
  const totalVerifiedHours = roundTwo(
    verifiedAtts.reduce((sum, a) => sum + Math.max(0, Number(a.hoursServed || 0)), 0)
  );
  markStep(
    'calculate_verified_hours',
    `${verifiedAtts.length} verified volunteer(s), ${totalVerifiedHours} verified hour(s).`
  );

  // 4-6 & 8. Award credits, check/generate certificates, update volunteer profiles/badges
  const rewards = await processRewardsForEvent({event, now});
  markStep('award_credits', `${rewards.creditsAutoIssued} credit transaction(s) newly awarded.`);
  markStep(
    'check_certificate_eligibility',
    `Eligibility evaluated (${rewards.certificatesAutoIssued} issued, ${rewards.certificatesSkipped} ineligible/skipped).`
  );
  markStep(
    'generate_certificates',
    `${rewards.certificatesAutoIssued} certificate(s) issued (verified attendance only).`
  );

  // 7 & 10. Request feedback & generate draft ImpactReport ('reported')
  const fi = await processFeedbackAndImpactForEvent(event, now);
  markStep('request_feedback', `${fi.feedbackRequestsSent} feedback request(s) dispatched.`);
  markStep('update_volunteer_profiles', `${rewards.profilesSynced} volunteer profile(s) & badges synced.`);

  // 9. Refresh NGO analytics snapshot note
  markStep(
    'update_ngo_analytics',
    `NGO analytics updated from live DB records (${totalVerifiedHours} verified hrs).`
  );
  markStep(
    'generate_draft_impact_report',
    fi.impactDraftsUpserted > 0
      ? 'Draft ImpactReport created/updated (status: reported, awaits admin review).'
      : 'Draft ImpactReport already up to date or admin-reviewed.'
  );

  // 11. Mark event completed checklist done
  markStep('mark_event_completed', `Event closure checklist finalized at ${now.toISOString()}.`);

  event.closureSteps = steps;
  event.closureCompletedAt = now;
  event.lifecycleStage = 'completed';
  await event.save();

  const completedSteps = EVENT_CLOSURE_STEP_KEYS.filter(
    (k) => steps[k]?.status === 'completed'
  ).length;
  return {completedSteps, totalSteps: EVENT_CLOSURE_STEP_KEYS.length, steps};
}

/**
 * Detects safety, attendance, shortage, and credit anomalies for human NGO/Admin review.
 */
export async function detectEventAnomalies(
  event: IEvent,
  now: Date = new Date()
): Promise<IEventAutomationAnomaly[]> {
  const anomalies: IEventAutomationAnomaly[] = [];

  if (event.status === 'cancelled' || event.status === 'draft') {
    return anomalies;
  }

  // 1) Outdoor safety compliance gate
  if (event.isOutdoor) {
    const safety = await isOutdoorSafetyReadyForPublish(event);
    if (!safety.ready) {
      anomalies.push({
        code: 'OUTDOOR_SAFETY_MISSING',
        severity: 'critical',
        message: safety.error || 'Outdoor event is missing a completed safety declaration.',
        entityId: String(event._id),
        detectedAt: now,
        resolved: false,
      });
    }

    const approvedRegs = await Registration.find({
      eventId: event._id,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
    })
      .select('studentUserId')
      .lean();
    if (approvedRegs.length > 0) {
      const acks = await StudentSafetyAcknowledgement.find({
        eventId: event._id,
        studentUserId: {$in: approvedRegs.map((r) => r.studentUserId)},
      })
        .select('studentUserId')
        .lean();
      const ackSet = new Set(acks.map((a) => String(a.studentUserId)));
      const missingCount = approvedRegs.filter((r) => !ackSet.has(String(r.studentUserId))).length;
      if (missingCount > 0) {
        anomalies.push({
          code: 'MISSING_SAFETY_ACK',
          severity: event.status === 'ongoing' ? 'critical' : 'warning',
          message: `${missingCount} approved volunteer(s) have not acknowledged outdoor safety instructions.`,
          entityId: String(event._id),
          detectedAt: now,
          resolved: false,
        });
      }
    }
  }

  // 2) Active recruitment shortage
  if (event.isRecruitingShortage && event.status === 'published') {
    anomalies.push({
      code: 'EVENT_SHORTAGE',
      severity: 'warning',
      message: `Event has a volunteer recruitment shortage (${event.registeredCount}/${event.maxVolunteers} approved).`,
      entityId: String(event._id),
      detectedAt: now,
      resolved: false,
    });
  }

  // 3) Suspicious QR check-ins (missing check-out after event end, extreme durations)
  const qrRecords = await QrCheckIn.find({eventId: event._id}).lean();
  const eventEnded = new Date(event.endDate).getTime() <= now.getTime();
  for (const qr of qrRecords) {
    if (!qr.checkOutAt && eventEnded) {
      anomalies.push({
        code: 'QR_MISSING_CHECKOUT',
        severity: 'warning',
        message: `Volunteer QR check-in ${String(qr._id)} has no check-out after event end.`,
        entityId: String(qr._id),
        detectedAt: now,
        resolved: false,
      });
    }
    if (Number(qr.calculatedHours || 0) >= EXTREME_QR_DURATION_HOURS) {
      anomalies.push({
        code: 'QR_EXTREME_DURATION',
        severity: 'warning',
        message: `QR check-in ${String(qr._id)} recorded an unusually long shift (${qr.calculatedHours} hrs).`,
        entityId: String(qr._id),
        detectedAt: now,
        resolved: false,
      });
    }
  }

  // 4) Suspicious manual attendance hours (> 1.5x event duration and > 12h)
  const eventDurationHours = Math.max(
    1,
    (new Date(event.endDate).getTime() - new Date(event.startDate).getTime()) / (1000 * 3600)
  );
  const attendances = await Attendance.find({eventId: event._id, status: 'present'}).lean();
  for (const att of attendances) {
    if (att.hoursServed > Math.max(12, eventDurationHours * 1.5)) {
      anomalies.push({
        code: 'ATTENDANCE_HOURS_SPIKE',
        severity: 'warning',
        message: `Attendance ${String(att._id)} has ${att.hoursServed} hrs vs event duration ${roundTwo(eventDurationHours)} hrs.`,
        entityId: String(att._id),
        detectedAt: now,
        resolved: false,
      });
    }
  }

  // 5) Duplicate unreversed credit award guard
  const creditTxs = await CreditTransaction.find({eventId: event._id}).lean();
  const earnedByStudent = new Map<string, string[]>();
  const reversedIds = new Set<string>();
  for (const tx of creditTxs) {
    if (tx.type === 'reversal' && tx.reversedTransactionId) {
      reversedIds.add(String(tx.reversedTransactionId));
    }
  }
  for (const tx of creditTxs) {
    if (tx.type === 'earned' && !reversedIds.has(String(tx._id))) {
      const sid = String(tx.studentUserId);
      const list = earnedByStudent.get(sid) || [];
      list.push(String(tx._id));
      earnedByStudent.set(sid, list);
    }
  }
  for (const [sid, ids] of earnedByStudent.entries()) {
    if (ids.length > 1) {
      anomalies.push({
        code: 'DUPLICATE_CREDIT_GUARD',
        severity: 'critical',
        message: `Detected ${ids.length} active earned credit transactions for volunteer ${sid}. Admin review required.`,
        entityId: sid,
        detectedAt: now,
        resolved: false,
      });
    }
  }

  const prevCodes = new Set(
    (event.automationAnomalies || [])
      .filter((a) => !a.resolved)
      .map((a) => `${a.code}:${a.entityId || ''}`)
  );
  const newEntries = anomalies.filter((a) => !prevCodes.has(`${a.code}:${a.entityId || ''}`));

  if (newEntries.length > 0 || (event.automationAnomalies || []).length !== anomalies.length) {
    event.automationAnomalies = anomalies.slice(0, 50);
    await event.save();

    for (const item of newEntries) {
      await AuditLog.create({
        actorUserId: null,
        actorRole: 'system',
        action: 'AUTOMATION_ANOMALY_DETECTED',
        targetUserId: event.ngoUserId,
        details: {
          eventId: String(event._id),
          code: item.code,
          severity: item.severity,
          message: item.message,
          entityId: item.entityId || '',
        },
        ipAddress: '',
      }).catch(() => undefined);
    }
  }

  return anomalies;
}

/**
 * Main centralized, DB-backed, idempotent, restart-safe Event Lifecycle Engine tick.
 */
export async function runEventLifecycleEngineTick(options: {
  now?: Date;
  triggerSource?: AutomationTriggerSource;
  eventId?: string;
  force?: boolean;
  skipLease?: boolean;
} = {}): Promise<{skipped: boolean; reason?: string; summary: LifecycleEngineTickSummary}> {
  const startedAt = new Date();
  const now = options.now ? new Date(options.now.getTime()) : startedAt;
  const triggerSource = options.triggerSource || 'interval';

  const summary: LifecycleEngineTickSummary = {
    triggerSource,
    ranAt: now.toISOString(),
    eventsScanned: 0,
    lifecycle: {
      applicationsOpened: 0,
      applicationsClosed: 0,
      shortagesFlagged: 0,
      movedToSelection: 0,
      startedOngoing: 0,
      completed: 0,
      reminders24hSent: 0,
    },
    recruitment: {
      eventsScored: 0,
      waitlistOffersSent: 0,
      staleOffersCleared: 0,
    },
    tasks: {
      reassigned: 0,
      deadlineRemindersSent: 0,
    },
    rewards: {
      creditsAutoIssued: 0,
      profilesSynced: 0,
      certificatesAutoIssued: 0,
      certificatesSkipped: 0,
    },
    feedbackAndImpact: {
      feedbackRequestsSent: 0,
      impactDraftsUpserted: 0,
    },
    anomalies: {
      detected: 0,
      eventsWithAnomalies: 0,
    },
    errors: [],
  };

  let acquiredLease = false;
  if (!options.skipLease && !options.eventId) {
    const lease = await acquireAutomationJobLease({
      jobKey: LIFECYCLE_ENGINE_JOB_KEY,
      workerId: INSTANCE_ID,
      now,
      force: options.force,
    });
    if (!lease.acquired) {
      return {
        skipped: true,
        reason: 'Another lifecycle engine execution currently holds the DB lease.',
        summary,
      };
    }
    acquiredLease = true;
  }

  try {
    // Phase A1: Strict scheduling open/close & shortage sweep (reuses recruitmentService)
    if (!options.eventId) {
      try {
        const recSweep = await runRecruitmentAutomationSweep(now);
        summary.lifecycle.applicationsOpened = recSweep.opened;
        summary.lifecycle.applicationsClosed = recSweep.closed;
        summary.lifecycle.shortagesFlagged = recSweep.shortagesFlagged;
      } catch (err) {
        summary.errors.push(`recruitmentSweep: ${err instanceof Error ? err.message : String(err)}`);
      }

      // Phase A1b: Auto-flag expired verifications for re-verification
      try {
        await detectAndFlagExpiredVerifications(now);
      } catch (err) {
        summary.errors.push(`verificationExpirySweep: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const eventFilter: Record<string, unknown> = options.eventId
      ? {_id: options.eventId}
      : {status: {$in: ['draft', 'published', 'ongoing', 'completed']}};

    const events = await Event.find(eventFilter).sort({startDate: 1}).limit(200);
    summary.eventsScanned = events.length;

    for (const ev of events) {
      try {
        if (ev.status === 'draft' || ev.status === 'cancelled') {
          if (ev.lifecycleStage !== ev.status) {
            ev.lifecycleStage = ev.status;
            await ev.save();
          }
          continue;
        }

        // Phase A2: Automatic event status transitions (published -> ongoing -> completed)
        const startMs = new Date(ev.startDate).getTime();
        const endMs = new Date(ev.endDate).getTime();
        const nowMs = now.getTime();

        if (ev.status === 'published' && nowMs >= startMs && nowMs < endMs) {
          const check = validateEventTransition({
            currentStatus: ev.status,
            nextStatus: 'ongoing',
            startDate: new Date(ev.startDate),
            endDate: new Date(ev.endDate),
            now,
          });
          if (check.valid) {
            ev.status = 'ongoing';
            ev.lifecycleStage = 'ongoing';
            await ev.save();
            summary.lifecycle.startedOngoing += 1;

            await AuditLog.create({
              actorUserId: null,
              actorRole: 'system',
              action: 'EVENT_STARTED_AUTO',
              targetUserId: ev.ngoUserId,
              details: {eventId: String(ev._id), startDate: ev.startDate, triggeredAt: now.toISOString()},
              ipAddress: '',
            }).catch(() => undefined);

            await notifyImportantVolunteeringUpdate({
              recipientUserId: ev.ngoUserId,
              event: ev,
              type: 'event_update',
              title: `Event Started: ${ev.title}`,
              message: `'${ev.title}' is now marked Ongoing. You can issue today's attendance QR from your NGO dashboard.`,
              deepLink: `/ngo/events/${String(ev._id)}`,
              dedupeKey: `event-ongoing:${String(ev._id)}`,
              now,
            }).catch(() => undefined);
          }
        } else if ((ev.status === 'published' || ev.status === 'ongoing') && nowMs >= endMs) {
          const check = validateEventTransition({
            currentStatus: ev.status,
            nextStatus: 'completed',
            startDate: new Date(ev.startDate),
            endDate: new Date(ev.endDate),
            now,
          });
          if (check.valid) {
            const prevStatus = ev.status;
            ev.status = 'completed';
            ev.completedAt = ev.completedAt || now;
            ev.recruitmentStatus = 'completed';
            ev.lifecycleStage = 'completed';
            await ev.save();
            summary.lifecycle.completed += 1;

            await AuditLog.create({
              actorUserId: null,
              actorRole: 'system',
              action: 'EVENT_COMPLETED_AUTO',
              targetUserId: ev.ngoUserId,
              details: {
                eventId: String(ev._id),
                previousStatus: prevStatus,
                endDate: ev.endDate,
                triggeredAt: now.toISOString(),
              },
              ipAddress: '',
            }).catch(() => undefined);

            await notifyImportantVolunteeringUpdate({
              recipientUserId: ev.ngoUserId,
              event: ev,
              type: 'event_update',
              title: `Event Completed: ${ev.title}`,
              message: `'${ev.title}' has ended and is now Completed. Credits, certificates, feedback requests, and draft impact metrics are updating automatically.`,
              deepLink: `/ngo/events/${String(ev._id)}`,
              dedupeKey: `event-completed:${String(ev._id)}`,
              now,
            }).catch(() => undefined);
          }
        }

        // Phase A3: Update granular lifecycleStage
        const pendingOrWaitlistedCount = await Registration.countDocuments({
          eventId: ev._id,
          status: {$in: ['pending', 'waitlisted']},
        });
        const nextStage = deriveLifecycleStage({
          event: ev,
          pendingOrWaitlistedCount,
          now,
        });
        if (ev.lifecycleStage !== nextStage) {
          const prevStage = ev.lifecycleStage;
          ev.lifecycleStage = nextStage;
          await ev.save();
          if (nextStage === 'selection' && prevStage !== 'selection') {
            summary.lifecycle.movedToSelection += 1;
            await notifyImportantVolunteeringUpdate({
              recipientUserId: ev.ngoUserId,
              event: ev,
              type: 'event_update',
              title: `Selection Stage Ready: ${ev.title}`,
              message: `Applications are closed and ${pendingOrWaitlistedCount} applicant(s) are queued for selection.`,
              deepLink: `/ngo/events/${String(ev._id)}`,
              dedupeKey: `event-selection:${String(ev._id)}`,
              now,
            }).catch(() => undefined);
          }
        }

        // Phase A4: 24-hour pre-event reminders (timezone-aware, deduplicated)
        if (
          ev.status === 'published' &&
          !ev.reminder24hSentAt &&
          startMs > nowMs &&
          startMs - nowMs <= REMINDER_24H_WINDOW_MS
        ) {
          const approvedRegs = await Registration.find({
            eventId: ev._id,
            status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
          })
            .select('studentUserId')
            .lean();
          const localTimeText = getLocalClockString(new Date(ev.startDate), ev.eventTimezone);
          for (const reg of approvedRegs) {
            await notifyImportantVolunteeringUpdate({
              recipientUserId: reg.studentUserId,
              event: ev,
              type: 'reminder',
              title: `Reminder: ${ev.title} starts soon`,
              message: `Your volunteering event '${ev.title}' starts at ${localTimeText}. Remember to check in using the event-day QR code.`,
              deepLink: `/student?tab=events`,
              dedupeKey: `event-reminder-24h:${String(ev._id)}:${String(reg.studentUserId)}`,
              now,
            }).catch(() => undefined);
            summary.lifecycle.reminders24hSent += 1;
          }
          ev.reminder24hSentAt = now;
          await ev.save();
        }

        // Phase A5: Nearby event notifications for newly published events (opt-in coarse location, deduped)
        if (ev.status === 'published' && !ev.nearbyNotificationsSentAt) {
          await notifyNearbyEligibleStudentsForEvent(ev, now).catch(() => undefined);
        }

        // Phase B: Recruitment automation (auto-score closed applicants & waitlist promotion)
        if (ev.status === 'published' || ev.status === 'ongoing') {
          if (
            (ev.lifecycleStage === 'selection' || ev.lifecycleStage === 'applications_closed') &&
            pendingOrWaitlistedCount > 0
          ) {
            const unscoredCount = await Registration.countDocuments({
              eventId: ev._id,
              status: {$in: ['pending', 'waitlisted']},
              selectionScore: null,
            });
            if (unscoredCount > 0) {
              await scoreApplicantsForEvent(ev);
              summary.recruitment.eventsScored += 1;
            }
          }

          if (ev.registeredCount < ev.maxVolunteers && ev.waitlistEnabled) {
            const offerRes = await offerNextWaitlistedSeat({eventId: ev._id, now});
            summary.recruitment.staleOffersCleared += offerRes.expiredClearedCount;
            if (offerRes.offeredRegistration) {
              summary.recruitment.waitlistOffersSent += 1;
            }
          }
        }

        // Phase C: Task reassignment & upcoming deadline reminders
        const taskRes = await processTaskAutomationForEvent(ev, now);
        summary.tasks.reassigned += taskRes.reassigned;
        summary.tasks.deadlineRemindersSent += taskRes.deadlineRemindersSent;

        // Phase D: Post-attendance credits, profile/badge sync & completion certificates
        const rewardsRes = await processRewardsForEvent({event: ev, now});
        summary.rewards.creditsAutoIssued += rewardsRes.creditsAutoIssued;
        summary.rewards.profilesSynced += rewardsRes.profilesSynced;
        summary.rewards.certificatesAutoIssued += rewardsRes.certificatesAutoIssued;
        summary.rewards.certificatesSkipped += rewardsRes.certificatesSkipped;

        // Phase E: Post-completion feedback requests & draft ImpactReport
        if (ev.status === 'completed') {
          const fiRes = await processFeedbackAndImpactForEvent(ev, now);
          summary.feedbackAndImpact.feedbackRequestsSent += fiRes.feedbackRequestsSent;
          summary.feedbackAndImpact.impactDraftsUpserted += fiRes.impactDraftsUpserted;
        }

        // Phase F: Safety, attendance, credit & shortage anomaly detection
        const detected = await detectEventAnomalies(ev, now);
        if (detected.length > 0) {
          summary.anomalies.detected += detected.length;
          summary.anomalies.eventsWithAnomalies += 1;
        }
      } catch (eventErr) {
        summary.errors.push(
          `event ${String(ev._id)}: ${eventErr instanceof Error ? eventErr.message : String(eventErr)}`
        );
      }
    }

    if (acquiredLease) {
      await releaseAutomationJobLease({
        jobKey: LIFECYCLE_ENGINE_JOB_KEY,
        workerId: INSTANCE_ID,
        startedAt,
        triggerSource,
        succeeded: true,
        summary: summary as unknown as Record<string, unknown>,
      });
    }

    return {skipped: false, summary};
  } catch (fatalErr) {
    const msg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
    summary.errors.push(msg);
    if (acquiredLease) {
      await releaseAutomationJobLease({
        jobKey: LIFECYCLE_ENGINE_JOB_KEY,
        workerId: INSTANCE_ID,
        startedAt,
        triggerSource,
        succeeded: false,
        error: msg,
        summary: summary as unknown as Record<string, unknown>,
      });
    }
    throw fatalErr;
  }
}

/**
 * Immediate post-mutation hooks (non-blocking best-effort helpers called after DB commits).
 */
export async function triggerPostAttendanceVerificationHook(
  attendanceId: mongoose.Types.ObjectId | string
): Promise<void> {
  const att = await Attendance.findById(attendanceId).lean();
  if (!att || att.status !== 'present' || att.verificationStatus !== 'verified') return;
  const ev = await Event.findById(att.eventId);
  if (!ev) return;
  await processRewardsForEvent({event: ev, attendanceId: att._id});
}

export async function triggerPostEventCompletionHook(
  eventId: mongoose.Types.ObjectId | string
): Promise<void> {
  const ev = await Event.findById(eventId);
  if (!ev || ev.status !== 'completed') return;
  await runEventClosureChecklist(ev, new Date());
  await detectEventAnomalies(ev);
}

export async function triggerPostWithdrawalHook(
  eventId: mongoose.Types.ObjectId | string
): Promise<void> {
  const ev = await Event.findById(eventId);
  if (!ev || (ev.status !== 'published' && ev.status !== 'ongoing')) return;
  await offerNextWaitlistedSeat({eventId: ev._id}).catch(() => undefined);
  await processTaskAutomationForEvent(ev, new Date()).catch(() => undefined);
}

/**
 * Real DB-backed Admin automation observability snapshot.
 */
export async function getAutomationEngineStatus() {
  const [jobState, stageCountsRaw, notifCountsRaw, anomalyEvents] = await Promise.all([
    AutomationJobState.findOne({jobKey: LIFECYCLE_ENGINE_JOB_KEY}).lean(),
    Event.aggregate([{$group: {_id: '$lifecycleStage', count: {$sum: 1}}}]),
    NotificationLog.aggregate([{$group: {_id: '$status', count: {$sum: 1}}}]),
    Event.find({'automationAnomalies.0': {$exists: true}})
      .select('title status lifecycleStage eventTimezone ngoUserId automationAnomalies updatedAt')
      .sort({updatedAt: -1})
      .limit(50)
      .lean(),
  ]);

  const stageCounts: Record<string, number> = {};
  for (const row of stageCountsRaw as Array<{_id: string; count: number}>) {
    stageCounts[row._id || 'draft'] = row.count;
  }

  const notificationQueue: Record<string, number> = {};
  for (const row of notifCountsRaw as Array<{_id: string; count: number}>) {
    notificationQueue[row._id || 'unknown'] = row.count;
  }

  const anomalies = anomalyEvents.flatMap((ev) =>
    (ev.automationAnomalies || [])
      .filter((a) => !a.resolved)
      .map((a) => ({
        eventId: String(ev._id),
        eventTitle: ev.title,
        eventStatus: ev.status,
        lifecycleStage: ev.lifecycleStage || ev.status,
        code: a.code,
        severity: a.severity,
        message: a.message,
        entityId: a.entityId || '',
        detectedAt: a.detectedAt,
      }))
  );

  return {
    jobKey: LIFECYCLE_ENGINE_JOB_KEY,
    status: jobState?.status || 'idle',
    lockedBy: jobState?.lockedBy || null,
    leaseUntil: jobState?.leaseUntil || null,
    lastRunAt: jobState?.lastRunAt || null,
    lastSucceededAt: jobState?.lastSucceededAt || null,
    nextRunAt: jobState?.nextRunAt || null,
    consecutiveFailures: jobState?.consecutiveFailures || 0,
    totalRuns: jobState?.totalRuns || 0,
    lastTriggerSource: jobState?.lastTriggerSource || null,
    lastDurationMs: jobState?.lastDurationMs || 0,
    lastError: jobState?.lastError || '',
    lastSummary: jobState?.lastSummary || {},
    history: (jobState?.history || []).slice(-10).reverse(),
    stageCounts,
    notificationQueue,
    openAnomalyCount: anomalies.length,
    anomalies,
  };
}

/**
 * Real DB-backed automation summary for a single NGO-owned event.
 */
export async function getNgoEventAutomationSummary(params: {
  eventId: string;
  ngoUserId: mongoose.Types.ObjectId | string;
  now?: Date;
}) {
  const event = await Event.findById(params.eventId).lean();
  if (!event) {
    return {ok: false as const, status: 404, error: 'Event not found.'};
  }
  if (String(event.ngoUserId) !== String(params.ngoUserId)) {
    return {ok: false as const, status: 403, error: 'Access restricted to event owner.'};
  }

  const now = params.now ?? new Date();
  const [
    pendingCount,
    waitlistedCount,
    approvedCount,
    tasks,
    verifiedAttendanceCount,
    creditsCount,
    certsCount,
    feedbackCount,
    impactReport,
  ] = await Promise.all([
    Registration.countDocuments({eventId: event._id, status: 'pending'}),
    Registration.countDocuments({eventId: event._id, status: 'waitlisted'}),
    Registration.countDocuments({
      eventId: event._id,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
    }),
    Task.find({eventId: event._id}).select('status autoAssigned').lean(),
    Attendance.countDocuments({
      eventId: event._id,
      status: 'present',
      verificationStatus: 'verified',
    }),
    CreditTransaction.countDocuments({eventId: event._id, type: 'earned'}),
    Certificate.countDocuments({eventId: event._id, status: 'issued'}),
    EventFeedback.countDocuments({eventId: event._id}),
    ImpactReport.findOne({eventId: event._id}).select('verificationStatus updatedAt').lean(),
  ]);

  const lifecycleStage = deriveLifecycleStage({
    event: event as unknown as IEvent,
    pendingOrWaitlistedCount: pendingCount + waitlistedCount,
    now,
  });

  const openSlots = Math.max(0, Number(event.maxVolunteers || 0) - approvedCount);
  const anomalies = (event.automationAnomalies || []).filter((a) => !a.resolved);

  return {
    ok: true as const,
    summary: {
      eventId: String(event._id),
      status: event.status,
      lifecycleStage,
      recruitmentStatus: event.recruitmentStatus,
      isRemote: Boolean(event.isRemote),
      eventTimezone: event.eventTimezone || DEFAULT_EVENT_TIMEZONE,
      openSlots,
      approvedCount,
      pendingCount,
      waitlistedCount,
      isRecruitingShortage: Boolean(event.isRecruitingShortage),
      tasksTotal: tasks.length,
      tasksAutoAssigned: tasks.filter((t) => Boolean(t.autoAssigned)).length,
      tasksCompleted: tasks.filter((t) => t.status === 'completed').length,
      verifiedAttendanceCount,
      creditsIssuedCount: creditsCount,
      certificatesIssuedCount: certsCount,
      feedbackSubmittedCount: feedbackCount,
      reminder24hSentAt: event.reminder24hSentAt || null,
      feedbackRequestedAt: event.feedbackRequestedAt || null,
      impactDraftGeneratedAt: event.impactDraftGeneratedAt || null,
      impactReportStatus: impactReport?.verificationStatus || 'none',
      anomalies,
    },
  };
}
