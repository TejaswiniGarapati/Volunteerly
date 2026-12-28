import {
  DEFAULT_EVENT_TIMEZONE,
  isValidIanaTimezone,
  normalizeEventTimezone,
} from './recruitmentTimeline.ts';

export const MAX_ENUMERATED_EVENT_DAYS = 90;

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface EventDayDescriptor {
  dayNumber: number;
  dateKey: string; // YYYY-MM-DD in event timezone
  label: string;
  dayStart: Date; // 00:00:00.000 local time in UTC Date
  dayEnd: Date; // 23:59:59.999 local time in UTC Date
}

export interface EventDayScheduleState {
  eventTimezone: string;
  totalDays: number;
  todayKey: string;
  days: EventDayDescriptor[];
  currentDay: EventDayDescriptor | null;
  state: 'before_event' | 'active_day' | 'after_event';
  firstDayStart: Date;
  lastDayEnd: Date;
}

function getTzParts(date: Date, timeZone: string): LocalDateParts {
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
  const wholeSecUtcMs = Math.floor(utcDate.getTime() / 1000) * 1000;
  return asUtc - wholeSecUtcMs;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDateKey(date: Date, rawTimezone?: string | null): string {
  const tz = normalizeEventTimezone(rawTimezone || DEFAULT_EVENT_TIMEZONE);
  const p = getTzParts(date, tz);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function isValidDateKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseDateKey(dateKey: string): {year: number; month: number; day: number} {
  const [y, m, d] = dateKey.split('-').map(Number);
  return {year: y, month: m, day: d};
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const {year, month, day} = parseDateKey(dateKey);
  const u = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return `${u.getUTCFullYear()}-${pad2(u.getUTCMonth() + 1)}-${pad2(u.getUTCDate())}`;
}

/**
 * Resolves a local wall-clock timestamp inside an IANA timezone to its UTC Date.
 * Uses a two-pass offset adjustment so DST spring-forward and fall-back days resolve accurately.
 */
export function resolveLocalDateTimeInTimezone(
  dateKey: string,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  rawTimezone?: string | null
): Date {
  const tz = normalizeEventTimezone(rawTimezone || DEFAULT_EVENT_TIMEZONE);
  const {year, month, day} = parseDateKey(dateKey);
  const targetLocalUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const guess = new Date(targetLocalUtc);
  const offset1 = getTimezoneOffsetMs(guess, tz);
  const adjusted1 = new Date(targetLocalUtc - offset1);
  const offset2 = getTimezoneOffsetMs(adjusted1, tz);
  return new Date(targetLocalUtc - offset2);
}

/**
 * Returns the exact UTC start (00:00:00.000) and end (23:59:59.999) of a calendar day
 * in the given IANA timezone. Handles DST spring-forward (23h) and fall-back (25h) boundaries.
 */
export function getLocalDayBounds(
  dateKey: string,
  rawTimezone?: string | null
): {dayStart: Date; dayEnd: Date} {
  const tz = normalizeEventTimezone(rawTimezone || DEFAULT_EVENT_TIMEZONE);
  const dayStart = resolveLocalDateTimeInTimezone(dateKey, 0, 0, 0, 0, tz);
  const nextDateKey = addDaysToDateKey(dateKey, 1);
  const nextDayStart = resolveLocalDateTimeInTimezone(nextDateKey, 0, 0, 0, 0, tz);
  const dayEnd = new Date(nextDayStart.getTime() - 1);
  return {dayStart, dayEnd};
}

/**
 * Enumerates every calendar day covered by an event in its configured timezone.
 */
export function enumerateEventDays(params: {
  startDate: Date | string;
  endDate: Date | string;
  eventTimezone?: string | null;
}): EventDayDescriptor[] {
  const tz = isValidIanaTimezone(String(params.eventTimezone || ''))
    ? String(params.eventTimezone).trim()
    : DEFAULT_EVENT_TIMEZONE;
  const start = new Date(params.startDate);
  const rawEnd = new Date(params.endDate);
  const end = rawEnd.getTime() >= start.getTime() ? rawEnd : start;

  const startKey = formatLocalDateKey(start, tz);
  const endKey = formatLocalDateKey(end, tz);

  const days: EventDayDescriptor[] = [];
  let cursor = startKey;
  let dayNumber = 1;

  while (cursor <= endKey && dayNumber <= MAX_ENUMERATED_EVENT_DAYS) {
    const {dayStart, dayEnd} = getLocalDayBounds(cursor, tz);
    days.push({
      dayNumber,
      dateKey: cursor,
      label: `Day ${dayNumber} · ${cursor}`,
      dayStart,
      dayEnd,
    });
    cursor = addDaysToDateKey(cursor, 1);
    dayNumber += 1;
  }

  return days;
}

/**
 * Evaluates which event day `now` falls on using the event's configured timezone.
 */
export function resolveCurrentEventDay(
  event: {
    startDate: Date | string;
    endDate: Date | string;
    eventTimezone?: string | null;
  },
  now: Date = new Date()
): EventDayScheduleState {
  const eventTimezone = normalizeEventTimezone(event.eventTimezone || DEFAULT_EVENT_TIMEZONE);
  const days = enumerateEventDays({
    startDate: event.startDate,
    endDate: event.endDate,
    eventTimezone,
  });
  const todayKey = formatLocalDateKey(now, eventTimezone);
  const currentDay = days.find((d) => d.dateKey === todayKey) || null;
  const firstDayStart = days[0].dayStart;
  const lastDayEnd = days[days.length - 1].dayEnd;

  let state: 'before_event' | 'active_day' | 'after_event';
  if (currentDay) {
    state = 'active_day';
  } else if (todayKey < days[0].dateKey) {
    state = 'before_event';
  } else {
    state = 'after_event';
  }

  return {
    eventTimezone,
    totalDays: days.length,
    todayKey,
    days,
    currentDay,
    state,
    firstDayStart,
    lastDayEnd,
  };
}

/**
 * Clamps QR session expiry strictly inside the current event day's attendance window.
 */
export function clampSessionExpiryToEventDay(params: {
  now: Date;
  requestedTtlMinutes?: number;
  dayEnd: Date;
}): Date {
  const ttl = Math.max(5, Math.min(480, Number(params.requestedTtlMinutes) || 120));
  const requestedExpiry = params.now.getTime() + ttl * 60 * 1000;
  const clamped = Math.min(requestedExpiry, params.dayEnd.getTime());
  return new Date(clamped);
}
