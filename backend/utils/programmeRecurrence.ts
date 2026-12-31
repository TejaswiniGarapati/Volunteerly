import {
  DEFAULT_SESSION_GENERATION_WINDOW_DAYS,
  JS_DAY_TO_DAY_NAME,
  MAX_SESSIONS_PER_BATCH,
  MAX_SESSION_GENERATION_WINDOW_DAYS,
  parseTimeToMinutes,
  type ProgrammeDayOfWeek,
} from './programmeConstants.ts';
import {
  formatLocalDateKey,
  resolveLocalDateTimeInTimezone,
} from './eventDays.ts';
import {
  DEFAULT_EVENT_TIMEZONE,
  normalizeEventTimezone,
} from './recruitmentTimeline.ts';

export interface GeneratedSessionSlot {
  sessionDateKey: string; // YYYY-MM-DD in programme timezone
  dayOfWeek: ProgrammeDayOfWeek;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  durationMinutes: number;
  volunteersRequired?: number;
  startAt: Date;
  endAt: Date;
  timezone: string;
}

export interface WeeklyScheduleSlotInput {
  dayOfWeek: ProgrammeDayOfWeek;
  startTime: string;
  endTime: string;
  volunteersRequired?: number;
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const u = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = u.getUTCFullYear();
  const mm = String(u.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(u.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getWeekdayOfDateKey(dateKey: string): ProgrammeDayOfWeek {
  const [y, m, d] = dateKey.split('-').map(Number);
  const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return JS_DAY_TO_DAY_NAME[jsDay];
}

/**
 * Generates timezone- and DST-accurate recurring session slots within a bounded rolling window.
 * Supports per-day weeklySchedule (different times & volunteer counts per day) as well as legacy uniform schedules.
 * Never generates unbounded future records.
 */
export function generateRecurringSessionSlots(params: {
  startDate: Date | string;
  endDate: Date | string;
  recurringDays?: ProgrammeDayOfWeek[];
  startTime?: string;
  endTime?: string;
  weeklySchedule?: WeeklyScheduleSlotInput[];
  timezone?: string | null;
  windowStart?: Date;
  windowDays?: number;
  maxSessions?: number;
}): GeneratedSessionSlot[] {
  const tz = normalizeEventTimezone(params.timezone || DEFAULT_EVENT_TIMEZONE);

  const dayScheduleMap = new Map<
    ProgrammeDayOfWeek,
    {
      startTime: string;
      endTime: string;
      startHour: number;
      startMinute: number;
      endHour: number;
      endMinute: number;
      durationMinutes: number;
      volunteersRequired?: number;
    }
  >();

  if (Array.isArray(params.weeklySchedule) && params.weeklySchedule.length > 0) {
    for (const entry of params.weeklySchedule) {
      const startMin = parseTimeToMinutes(entry.startTime);
      const endMin = parseTimeToMinutes(entry.endTime);
      if (startMin < 0 || endMin < 0 || endMin <= startMin) continue;
      dayScheduleMap.set(entry.dayOfWeek, {
        startTime: entry.startTime.trim(),
        endTime: entry.endTime.trim(),
        startHour: Math.floor(startMin / 60),
        startMinute: startMin % 60,
        endHour: Math.floor(endMin / 60),
        endMinute: endMin % 60,
        durationMinutes: endMin - startMin,
        volunteersRequired: entry.volunteersRequired,
      });
    }
  } else if (params.startTime && params.endTime && Array.isArray(params.recurringDays)) {
    const startMin = parseTimeToMinutes(params.startTime);
    const endMin = parseTimeToMinutes(params.endTime);
    if (startMin < 0 || endMin < 0 || endMin <= startMin) {
      return [];
    }
    for (const rawDay of params.recurringDays) {
      const day = rawDay.toLowerCase() as ProgrammeDayOfWeek;
      dayScheduleMap.set(day, {
        startTime: params.startTime.trim(),
        endTime: params.endTime.trim(),
        startHour: Math.floor(startMin / 60),
        startMinute: startMin % 60,
        endHour: Math.floor(endMin / 60),
        endMinute: endMin % 60,
        durationMinutes: endMin - startMin,
      });
    }
  }

  if (dayScheduleMap.size === 0) return [];

  const progStartKey = formatLocalDateKey(new Date(params.startDate), tz);
  const progEndKey = formatLocalDateKey(new Date(params.endDate), tz);

  const windowStartKey = params.windowStart
    ? formatLocalDateKey(params.windowStart, tz)
    : progStartKey;
  const effectiveStartKey = windowStartKey > progStartKey ? windowStartKey : progStartKey;

  const windowDays = Math.max(
    1,
    Math.min(
      MAX_SESSION_GENERATION_WINDOW_DAYS,
      params.windowDays ?? DEFAULT_SESSION_GENERATION_WINDOW_DAYS
    )
  );
  const maxSessions = Math.max(
    1,
    Math.min(MAX_SESSIONS_PER_BATCH, params.maxSessions ?? MAX_SESSIONS_PER_BATCH)
  );

  const windowEndKey = addDaysToDateKey(effectiveStartKey, windowDays - 1);
  const effectiveEndKey = windowEndKey < progEndKey ? windowEndKey : progEndKey;

  if (effectiveStartKey > effectiveEndKey) return [];

  const slots: GeneratedSessionSlot[] = [];
  let cursor = effectiveStartKey;
  let guard = 0;

  while (cursor <= effectiveEndKey && slots.length < maxSessions && guard <= MAX_SESSION_GENERATION_WINDOW_DAYS + 2) {
    guard += 1;
    const dayOfWeek = getWeekdayOfDateKey(cursor);
    const dayCfg = dayScheduleMap.get(dayOfWeek);
    if (dayCfg) {
      const startAt = resolveLocalDateTimeInTimezone(
        cursor,
        dayCfg.startHour,
        dayCfg.startMinute,
        0,
        0,
        tz
      );
      const endAt = resolveLocalDateTimeInTimezone(
        cursor,
        dayCfg.endHour,
        dayCfg.endMinute,
        0,
        0,
        tz
      );
      const actualMinutes = Math.max(
        15,
        Math.round((endAt.getTime() - startAt.getTime()) / 60_000) || dayCfg.durationMinutes
      );
      slots.push({
        sessionDateKey: cursor,
        dayOfWeek,
        startTime: dayCfg.startTime,
        endTime: dayCfg.endTime,
        durationMinutes: actualMinutes,
        volunteersRequired: dayCfg.volunteersRequired,
        startAt,
        endAt,
        timezone: tz,
      });
    }
    cursor = addDaysToDateKey(cursor, 1);
  }

  return slots;
}
