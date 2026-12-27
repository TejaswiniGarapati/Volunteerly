export const APPLICATION_OPEN_DAYS_BEFORE = 25;
export const APPLICATION_CLOSE_DAYS_BEFORE = 20;
export const DEFAULT_EVENT_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_EXTENSION_DAYS = 2;
export const DEFAULT_EXTENSION_MS = DEFAULT_EXTENSION_DAYS * 24 * 60 * 60 * 1000;
export const OUTDOOR_SAFETY_POLICY_VERSION = 'VOL-SAFE-1.0';
export const OUTDOOR_SAFETY_DISCLAIMER =
  'This declaration documents the organizing NGO\'s safety planning and volunteer care responsibilities for this outdoor event. Completing this agreement does not eliminate, waive, or automatically transfer legal liability or statutory duties under applicable law.';

export function isValidIanaTimezone(tz: string): boolean {
  if (!tz || typeof tz !== 'string' || tz.trim().length > 64) return false;
  try {
    Intl.DateTimeFormat(undefined, {timeZone: tz.trim()});
    return true;
  } catch {
    return false;
  }
}

export function normalizeEventTimezone(raw: unknown): string {
  const candidate = typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_EVENT_TIMEZONE;
  return isValidIanaTimezone(candidate) ? candidate : DEFAULT_EVENT_TIMEZONE;
}

function getTzParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);

  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
  const rawHour = read('hour');
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: read('minute'),
    second: read('second'),
  };
}

function getTimezoneOffsetMs(utcDate: Date, timeZone: string): number {
  const p = getTzParts(utcDate, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - utcDate.getTime();
}

/**
 * Adds whole calendar days in the specified IANA timezone while preserving local wall-clock time.
 * Correctly handles DST transitions and timezone boundaries.
 */
export function addCalendarDaysInTimezone(
  baseDate: Date,
  deltaDays: number,
  rawTimezone?: string
): Date {
  const tz = normalizeEventTimezone(rawTimezone);
  const p = getTzParts(baseDate, tz);
  const targetLocalUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day + deltaDays,
    p.hour,
    p.minute,
    p.second
  );
  // First pass offset
  const guess = new Date(targetLocalUtc);
  const offset1 = getTimezoneOffsetMs(guess, tz);
  const adjusted1 = new Date(targetLocalUtc - offset1);
  // Second pass handles DST edge boundary accurately
  const offset2 = getTimezoneOffsetMs(adjusted1, tz);
  return new Date(targetLocalUtc - offset2);
}

export interface ComputedApplicationWindow {
  eventTimezone: string;
  applicationOpenAt: Date;
  applicationCloseAt: Date;
  windowDays: number;
  requiresAdminException: boolean;
  msUntilOpen: number;
  msUntilClose: number;
  windowState: 'before_open' | 'open' | 'closed';
}

export function computeApplicationWindow(
  startDate: Date,
  rawTimezone?: string,
  createdAtOrNow: Date = new Date()
): ComputedApplicationWindow {
  const eventTimezone = normalizeEventTimezone(rawTimezone);
  const applicationOpenAt = addCalendarDaysInTimezone(
    startDate,
    -APPLICATION_OPEN_DAYS_BEFORE,
    eventTimezone
  );
  const applicationCloseAt = addCalendarDaysInTimezone(
    startDate,
    -APPLICATION_CLOSE_DAYS_BEFORE,
    eventTimezone
  );
  const requiresAdminException = createdAtOrNow.getTime() > applicationOpenAt.getTime();
  const msUntilOpen = applicationOpenAt.getTime() - createdAtOrNow.getTime();
  const msUntilClose = applicationCloseAt.getTime() - createdAtOrNow.getTime();
  const windowState: 'before_open' | 'open' | 'closed' =
    createdAtOrNow.getTime() < applicationOpenAt.getTime()
      ? 'before_open'
      : createdAtOrNow.getTime() <= applicationCloseAt.getTime()
        ? 'open'
        : 'closed';

  return {
    eventTimezone,
    applicationOpenAt,
    applicationCloseAt,
    windowDays: APPLICATION_OPEN_DAYS_BEFORE - APPLICATION_CLOSE_DAYS_BEFORE,
    requiresAdminException,
    msUntilOpen,
    msUntilClose,
    windowState,
  };
}

export type EffectiveRecruitmentStatus =
  | 'scheduled'
  | 'open'
  | 'closed'
  | 'overflow'
  | 'underflow'
  | 'extended'
  | 'completed'
  | 'cancelled';

export function deriveRecruitmentStatus(params: {
  eventStatus: string;
  applicationScheduleMode?: string;
  applicationOpenAt?: Date | string | null;
  applicationCloseAt?: Date | string | null;
  registrationDeadline: Date | string;
  registeredCount: number;
  maxVolunteers: number;
  minVolunteers?: number | null;
  extensionCount?: number;
  now?: Date;
}): EffectiveRecruitmentStatus {
  const nowMs = (params.now || new Date()).getTime();
  if (params.eventStatus === 'cancelled') return 'cancelled';
  if (params.eventStatus === 'completed') return 'completed';
  if (params.eventStatus === 'draft') return 'scheduled';

  const openMs =
    params.applicationScheduleMode === 'enforced' && params.applicationOpenAt
      ? new Date(params.applicationOpenAt).getTime()
      : -Infinity;
  const closeDate = params.registrationDeadline || params.applicationCloseAt;
  const closeMs = closeDate ? new Date(closeDate).getTime() : Infinity;

  if (Number(params.registeredCount || 0) >= Number(params.maxVolunteers || 1)) {
    return 'overflow';
  }
  if (nowMs < openMs) {
    return 'scheduled';
  }
  if (nowMs > closeMs) {
    if (
      typeof params.minVolunteers === 'number' &&
      params.minVolunteers > 0 &&
      Number(params.registeredCount || 0) < params.minVolunteers
    ) {
      return 'underflow';
    }
    return 'closed';
  }
  if ((params.extensionCount || 0) > 0) {
    return 'extended';
  }
  if (
    typeof params.minVolunteers === 'number' &&
    params.minVolunteers > 0 &&
    Number(params.registeredCount || 0) < params.minVolunteers
  ) {
    return 'open';
  }
  return 'open';
}
