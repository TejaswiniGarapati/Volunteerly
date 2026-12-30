import {env} from '../config/env.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {
  computeEducationClassification,
  formatGraduationLabel,
  resolveSafeTimezone,
  type EducationClassification,
} from '../utils/graduationClassification.ts';
import {
  acquireAutomationJobLease,
  releaseAutomationJobLease,
} from './lifecycleEngineService.ts';
import type {AutomationTriggerSource} from '../models/AutomationJobState.ts';

export const GRADUATION_CLASSIFICATION_JOB_KEY = 'graduation_classification_daily';
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LEASE_DURATION_MS = 5 * 60 * 1000;

export interface GraduationJobSummary {
  timezone: string;
  scannedCount: number;
  updatedCount: number;
  transitionedToGraduateCount: number;
  transitionedToStudentCount: number;
  pendingInfoCount: number;
  unchangedCount: number;
  errorCount: number;
  dryRun: boolean;
  ranAt: string;
}

export interface GraduationJobResult {
  acquired: boolean;
  skippedReason?: string;
  summary: GraduationJobSummary;
}

/**
 * Re-evaluates educationClassification for all student profiles in the configured platform timezone.
 * - Uses MongoDB distributed lease via AutomationJobState so overlapping timers/instances cannot duplicate work.
 * - Idempotent: only updates documents & logs history/audit entries when classification actually changes.
 * - Preserves all student records, Platform IDs, credentials, applications, attendance, credits, and certificates.
 */
export async function runDailyGraduationClassificationJob(options: {
  now?: Date;
  timezone?: string;
  triggerSource?: AutomationTriggerSource;
  actorUserId?: string | null;
  dryRun?: boolean;
  force?: boolean;
  respectNextRunAt?: boolean;
} = {}): Promise<GraduationJobResult> {
  const now = options.now ?? new Date();
  const timezone = resolveSafeTimezone(options.timezone || env.platformTimezone);
  const triggerSource: AutomationTriggerSource = options.triggerSource || 'interval';
  const dryRun = Boolean(options.dryRun);

  const emptySummary: GraduationJobSummary = {
    timezone,
    scannedCount: 0,
    updatedCount: 0,
    transitionedToGraduateCount: 0,
    transitionedToStudentCount: 0,
    pendingInfoCount: 0,
    unchangedCount: 0,
    errorCount: 0,
    dryRun,
    ranAt: now.toISOString(),
  };

  // Optional gate for interval timer so the job only performs a full scan once every 24h
  if (options.respectNextRunAt && !options.force && !dryRun) {
    const {AutomationJobState} = await import('../models/AutomationJobState.ts');
    const existing = await AutomationJobState.findOne({jobKey: GRADUATION_CLASSIFICATION_JOB_KEY})
      .select('nextRunAt status leaseUntil')
      .lean();
    if (
      existing?.nextRunAt &&
      existing.nextRunAt.getTime() > now.getTime() &&
      existing.status !== 'failed'
    ) {
      return {
        acquired: false,
        skippedReason: 'next_run_not_due',
        summary: emptySummary,
      };
    }
  }

  let leaseAcquired = false;
  if (!dryRun) {
    const lease = await acquireAutomationJobLease({
      jobKey: GRADUATION_CLASSIFICATION_JOB_KEY,
      leaseDurationMs: LEASE_DURATION_MS,
      now,
      force: options.force,
    });
    if (!lease.acquired) {
      return {
        acquired: false,
        skippedReason: 'lease_held_by_another_worker',
        summary: emptySummary,
      };
    }
    leaseAcquired = true;
  }

  const startedAt = new Date();
  const summary: GraduationJobSummary = {...emptySummary};
  let lastErrText = '';

  try {
    const cursor = StudentProfile.find({})
      .select('_id userId graduationMonth graduationYear educationClassification')
      .lean()
      .cursor();

    for await (const profile of cursor) {
      summary.scannedCount += 1;
      try {
        const previousClassification: EducationClassification =
          (profile.educationClassification as EducationClassification) || 'pending_graduation_info';

        const computed = computeEducationClassification(
          profile.graduationMonth ?? null,
          profile.graduationYear ?? null,
          now,
          timezone
        );

        if (computed === 'pending_graduation_info') {
          summary.pendingInfoCount += 1;
        }

        if (computed === previousClassification) {
          summary.unchangedCount += 1;
          continue;
        }

        summary.updatedCount += 1;
        if (computed === 'graduate') {
          summary.transitionedToGraduateCount += 1;
        } else if (computed === 'student') {
          summary.transitionedToStudentCount += 1;
        }

        if (dryRun) continue;

        const historyEntry = {
          previousMonth: profile.graduationMonth ?? null,
          previousYear: profile.graduationYear ?? null,
          newMonth: profile.graduationMonth ?? null,
          newYear: profile.graduationYear ?? null,
          previousClassification,
          newClassification: computed,
          changedByUserId: options.actorUserId || null,
          source: 'scheduler' as const,
          note: `Automatic timezone-safe classification update (${timezone}) for graduation ${formatGraduationLabel(
            profile.graduationMonth,
            profile.graduationYear
          )}.`,
          changedAt: now,
        };

        await StudentProfile.updateOne(
          {
            _id: profile._id,
            educationClassification: {$ne: computed},
          },
          {
            $set: {
              educationClassification: computed,
              classificationUpdatedAt: now,
            },
            $push: {
              graduationChangeHistory: {
                $each: [historyEntry],
                $slice: -30,
              },
            },
          }
        );

        await AuditLog.create({
          actorUserId: options.actorUserId || null,
          actorRole: options.actorUserId ? 'admin' : 'system',
          action: 'STUDENT_GRADUATION_CLASSIFICATION_CHANGED',
          targetUserId: profile.userId,
          details: {
            previousClassification,
            newClassification: computed,
            graduationMonth: profile.graduationMonth ?? null,
            graduationYear: profile.graduationYear ?? null,
            timezone,
            source: 'scheduler',
            triggerSource,
          },
        }).catch(() => undefined);
      } catch (rowErr) {
        summary.errorCount += 1;
        lastErrText = rowErr instanceof Error ? rowErr.message : String(rowErr);
      }
    }

    if (leaseAcquired) {
      await releaseAutomationJobLease({
        jobKey: GRADUATION_CLASSIFICATION_JOB_KEY,
        startedAt,
        finishedAt: new Date(),
        triggerSource,
        succeeded: summary.errorCount === 0,
        summary: summary as unknown as Record<string, unknown>,
        error: summary.errorCount > 0 ? lastErrText.slice(0, 400) : '',
        nextRunIntervalMs: DAILY_INTERVAL_MS,
      });
    }

    return {
      acquired: !dryRun,
      summary,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (leaseAcquired) {
      await releaseAutomationJobLease({
        jobKey: GRADUATION_CLASSIFICATION_JOB_KEY,
        startedAt,
        finishedAt: new Date(),
        triggerSource,
        succeeded: false,
        summary: summary as unknown as Record<string, unknown>,
        error: errMsg.slice(0, 400),
        nextRunIntervalMs: 15 * 60 * 1000, // Retry sooner on job failure
      }).catch(() => undefined);
    }
    throw err;
  }
}
