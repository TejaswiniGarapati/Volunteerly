export const OFFLINE_MIN_ADVANCE_DAYS = 25;
export const OFFLINE_APPLICATION_WINDOW_DAYS = 20;
export const OFFLINE_EXTENSION_DAYS = 2;
export const ONLINE_MIN_ADVANCE_DAYS = 10;

// Backwards-compatible aliases aligned with the strict offline policy
export const APPLICATION_OPEN_DAYS_BEFORE = OFFLINE_MIN_ADVANCE_DAYS;
export const APPLICATION_CLOSE_DAYS_BEFORE =
  OFFLINE_MIN_ADVANCE_DAYS - OFFLINE_APPLICATION_WINDOW_DAYS;
export const DEFAULT_EVENT_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_EXTENSION_DAYS = OFFLINE_EXTENSION_DAYS;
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
  // Truncate sub-second ms so offset stays aligned to whole seconds
  const wholeSecUtcMs = Math.floor(utcDate.getTime() / 1000) * 1000;
  return asUtc - wholeSecUtcMs;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Returns the local calendar date key (YYYY-MM-DD) for the given instant in the event's IANA timezone.
 */
export function getCalendarDateKey(date: Date, rawTimezone?: string): string {
  const tz = normalizeEventTimezone(rawTimezone);
  const p = getTzParts(date, tz);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

function dateKeyToUtcDayNumber(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Computes signed whole calendar days from `fromDate` to `toDate` in the specified IANA timezone.
 * Correctly handles midnight boundaries and DST transitions (23h / 25h local days).
 */
export function calendarDaysBetween(
  fromDate: Date,
  toDate: Date,
  rawTimezone?: string
): number {
  const tz = normalizeEventTimezone(rawTimezone);
  const fromKey = getCalendarDateKey(fromDate, tz);
  const toKey = getCalendarDateKey(toDate, tz);
  return dateKeyToUtcDayNumber(toKey) - dateKeyToUtcDayNumber(fromKey);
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
  originalApplicationCloseAt: Date;
  applicationCloseAt: Date;
  windowDays: number;
  minAdvanceDays: number;
  daysBeforeStart: number;
  requiresAdminException: boolean;
  msUntilOpen: number;
  msUntilClose: number;
  windowState: 'before_open' | 'open' | 'closed';
}

export function computeApplicationWindow(
  startDate: Date,
  rawTimezone?: string,
  publishedOrNow: Date = new Date(),
  options: {isRemote?: boolean; registrationDeadline?: Date | null} = {}
): ComputedApplicationWindow {
  const eventTimezone = normalizeEventTimezone(rawTimezone);
  const isRemote = Boolean(options.isRemote);
  const minAdvanceDays = isRemote ? ONLINE_MIN_ADVANCE_DAYS : OFFLINE_MIN_ADVANCE_DAYS;
  const daysBeforeStart = calendarDaysBetween(publishedOrNow, startDate, eventTimezone);

  const applicationOpenAt = new Date(publishedOrNow.getTime());
  const originalApplicationCloseAt = isRemote
    ? options.registrationDeadline && !Number.isNaN(new Date(options.registrationDeadline).getTime())
      ? new Date(options.registrationDeadline)
      : startDate
    : addCalendarDaysInTimezone(
        applicationOpenAt,
        OFFLINE_APPLICATION_WINDOW_DAYS,
        eventTimezone
      );

  const windowDays = isRemote
    ? Math.max(0, calendarDaysBetween(applicationOpenAt, originalApplicationCloseAt, eventTimezone))
    : OFFLINE_APPLICATION_WINDOW_DAYS;

  const msUntilOpen = applicationOpenAt.getTime() - publishedOrNow.getTime();
  const msUntilClose = originalApplicationCloseAt.getTime() - publishedOrNow.getTime();
  const windowState: 'before_open' | 'open' | 'closed' =
    publishedOrNow.getTime() < applicationOpenAt.getTime()
      ? 'before_open'
      : publishedOrNow.getTime() <= originalApplicationCloseAt.getTime()
        ? 'open'
        : 'closed';

  return {
    eventTimezone,
    applicationOpenAt,
    originalApplicationCloseAt,
    applicationCloseAt: originalApplicationCloseAt,
    windowDays,
    minAdvanceDays,
    daysBeforeStart,
    requiresAdminException: daysBeforeStart < minAdvanceDays,
    msUntilOpen,
    msUntilClose,
    windowState,
  };
}

export interface EventScheduleValidationResult {
  valid: boolean;
  code?:
    | 'OFFLINE_MIN_ADVANCE_REQUIRED'
    | 'ONLINE_MIN_ADVANCE_REQUIRED'
    | 'INVALID_REGISTRATION_DEADLINE'
    | 'INVALID_EVENT_DATE';
  error?: string;
  eventTimezone: string;
  minAdvanceDays: number;
  daysBeforeStart: number;
  eventDateKey: string;
  referenceDateKey: string;
  applicationOpenAt: Date;
  originalApplicationCloseAt: Date;
  applicationCloseAt: Date;
  windowDays: number;
}

/**
 * Authoritative backend validator for strict offline & online event scheduling rules:
 * - Offline events: must be created & published >= 25 calendar days before startDate (event TZ);
 *   applications open at publish and remain open for 20 calendar days.
 * - Online events: must be published & available >= 10 calendar days before startDate (event TZ);
 *   applications open at publish and close at the valid NGO-selected deadline (<= startDate).
 */
export function validateEventSchedulePolicy(params: {
  isRemote: boolean;
  startDate: Date;
  endDate: Date;
  registrationDeadline?: Date | null;
  eventTimezone?: string;
  now?: Date;
  publishedAt?: Date | null;
  enforceLeadTime?: boolean;
  enforceDeadlineRange?: boolean;
}): EventScheduleValidationResult {
  const {
    isRemote,
    startDate,
    endDate,
    registrationDeadline,
    now = new Date(),
    publishedAt = null,
    enforceLeadTime = true,
    enforceDeadlineRange = true,
  } = params;

  const eventTimezone = normalizeEventTimezone(params.eventTimezone);
  const referenceDate = publishedAt ? new Date(publishedAt) : new Date(now);
  const minAdvanceDays = isRemote ? ONLINE_MIN_ADVANCE_DAYS : OFFLINE_MIN_ADVANCE_DAYS;

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return {
      valid: false,
      code: 'INVALID_EVENT_DATE',
      error: 'Event start and end dates must be valid dates.',
      eventTimezone,
      minAdvanceDays,
      daysBeforeStart: 0,
      eventDateKey: '',
      referenceDateKey: '',
      applicationOpenAt: referenceDate,
      originalApplicationCloseAt: referenceDate,
      applicationCloseAt: referenceDate,
      windowDays: 0,
    };
  }

  const eventDateKey = getCalendarDateKey(startDate, eventTimezone);
  const referenceDateKey = getCalendarDateKey(referenceDate, eventTimezone);
  const daysBeforeStart = calendarDaysBetween(referenceDate, startDate, eventTimezone);

  const applicationOpenAt = new Date(referenceDate.getTime());
  let originalApplicationCloseAt: Date;
  let windowDays: number;

  if (!isRemote) {
    originalApplicationCloseAt = addCalendarDaysInTimezone(
      applicationOpenAt,
      OFFLINE_APPLICATION_WINDOW_DAYS,
      eventTimezone
    );
    windowDays = OFFLINE_APPLICATION_WINDOW_DAYS;
  } else {
    const candidateDeadline =
      registrationDeadline && !Number.isNaN(new Date(registrationDeadline).getTime())
        ? new Date(registrationDeadline)
        : startDate;
    originalApplicationCloseAt = candidateDeadline;
    windowDays = Math.max(
      0,
      calendarDaysBetween(applicationOpenAt, originalApplicationCloseAt, eventTimezone)
    );
  }

  if (enforceLeadTime && daysBeforeStart < minAdvanceDays) {
    const dayLabel = daysBeforeStart === 1 ? 'calendar day' : 'calendar days';
    if (!isRemote) {
      return {
        valid: false,
        code: 'OFFLINE_MIN_ADVANCE_REQUIRED',
        error: `Offline events must be created and published at least ${OFFLINE_MIN_ADVANCE_DAYS} calendar days before the event date (${eventTimezone}). Event date ${eventDateKey} is only ${daysBeforeStart} ${dayLabel} from ${referenceDateKey}.`,
        eventTimezone,
        minAdvanceDays,
        daysBeforeStart,
        eventDateKey,
        referenceDateKey,
        applicationOpenAt,
        originalApplicationCloseAt,
        applicationCloseAt: originalApplicationCloseAt,
        windowDays,
      };
    }
    return {
      valid: false,
      code: 'ONLINE_MIN_ADVANCE_REQUIRED',
      error: `Online events must be published and available for applications at least ${ONLINE_MIN_ADVANCE_DAYS} calendar days before the event date (${eventTimezone}). Event date ${eventDateKey} is only ${daysBeforeStart} ${dayLabel} from ${referenceDateKey}.`,
      eventTimezone,
      minAdvanceDays,
      daysBeforeStart,
      eventDateKey,
      referenceDateKey,
      applicationOpenAt,
      originalApplicationCloseAt,
      applicationCloseAt: originalApplicationCloseAt,
      windowDays,
    };
  }

  if (!isRemote && originalApplicationCloseAt.getTime() > startDate.getTime()) {
    return {
      valid: false,
      code: 'OFFLINE_MIN_ADVANCE_REQUIRED',
      error: `The mandatory 20-calendar-day offline application window cannot extend beyond the event start date (${eventDateKey}, ${eventTimezone}).`,
      eventTimezone,
      minAdvanceDays,
      daysBeforeStart,
      eventDateKey,
      referenceDateKey,
      applicationOpenAt,
      originalApplicationCloseAt,
      applicationCloseAt: originalApplicationCloseAt,
      windowDays,
    };
  }

  if (isRemote && enforceDeadlineRange) {
    if (originalApplicationCloseAt.getTime() <= applicationOpenAt.getTime()) {
      return {
        valid: false,
        code: 'INVALID_REGISTRATION_DEADLINE',
        error:
          'Online event registration deadline must be later than the application opening time.',
        eventTimezone,
        minAdvanceDays,
        daysBeforeStart,
        eventDateKey,
        referenceDateKey,
        applicationOpenAt,
        originalApplicationCloseAt,
        applicationCloseAt: originalApplicationCloseAt,
        windowDays,
      };
    }
    if (originalApplicationCloseAt.getTime() > startDate.getTime()) {
      return {
        valid: false,
        code: 'INVALID_REGISTRATION_DEADLINE',
        error:
          'Online event registration deadline cannot be after the scheduled event start date.',
        eventTimezone,
        minAdvanceDays,
        daysBeforeStart,
        eventDateKey,
        referenceDateKey,
        applicationOpenAt,
        originalApplicationCloseAt,
        applicationCloseAt: originalApplicationCloseAt,
        windowDays,
      };
    }
  }

  return {
    valid: true,
    eventTimezone,
    minAdvanceDays,
    daysBeforeStart,
    eventDateKey,
    referenceDateKey,
    applicationOpenAt,
    originalApplicationCloseAt,
    applicationCloseAt: originalApplicationCloseAt,
    windowDays,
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
  extendedApplicationCloseAt?: Date | string | null;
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
  const closeDate =
    params.extendedApplicationCloseAt ||
    params.applicationCloseAt ||
    params.registrationDeadline;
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
  return 'open';
}
