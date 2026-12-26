export const VOLUNTEERING_CATEGORIES = [
  'Education',
  'Environment',
  'Healthcare awareness',
  'Women empowerment',
  'Child welfare',
  'Animal welfare',
  'Community development',
  'Elderly care',
  'Disaster relief',
  'Digital literacy',
] as const;

export type VolunteeringCategory = (typeof VOLUNTEERING_CATEGORIES)[number];

export const DAYS_OF_WEEK = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];

export const TIMING_SLOTS = ['morning', 'afternoon', 'evening', 'flexible'] as const;
export type TimingSlot = (typeof TIMING_SLOTS)[number];

export const VOLUNTEERING_MODES = ['online', 'offline', 'both'] as const;
export type VolunteeringMode = (typeof VOLUNTEERING_MODES)[number];

export const INVITATION_RESPONSE_OPTIONS = ['yes', 'no', 'maybe'] as const;
export type InvitationResponseOption = (typeof INVITATION_RESPONSE_OPTIONS)[number];

export const INVITATION_STATUSES = [
  'unanswered',
  'yes',
  'no',
  'maybe',
  'expired',
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const INVITATION_SOURCES = [
  'auto_publish',
  'shortage_followup',
  'manual_match',
] as const;
export type InvitationSource = (typeof INVITATION_SOURCES)[number];

export const DECLINE_REASONS = [
  'date_timing_conflict',
  'location_too_far',
  'not_interested_activity',
  'skills_mismatch',
  'other',
] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

export const DECLINE_REASON_LABELS: Record<DeclineReason, string> = {
  date_timing_conflict: 'Date or timing conflict',
  location_too_far: 'Location too far',
  not_interested_activity: 'Not interested in this activity',
  skills_mismatch: 'Does not match my skills',
  other: 'Other',
};

export const NOTIFICATION_FREQUENCIES = [
  'immediate',
  'daily',
  'weekly',
  'important_only',
] as const;
export type NotificationFrequency = (typeof NOTIFICATION_FREQUENCIES)[number];

export const NOTIFICATION_PRIORITIES = ['normal', 'important'] as const;
export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number];

export const NOTIFICATION_CATEGORIES = ['transactional', 'promotional'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_LOG_CHANNELS = ['in_app', 'email'] as const;
export type NotificationLogChannel = (typeof NOTIFICATION_LOG_CHANNELS)[number];

export const NOTIFICATION_LOG_STATUSES = [
  'pending',
  'processing',
  'sent',
  'skipped_pref',
  'skipped_quiet_hours',
  'deferred_digest',
  'failed',
] as const;
export type NotificationLogStatus = (typeof NOTIFICATION_LOG_STATUSES)[number];

export const EVENT_UPDATE_CHANGE_TYPES = [
  'date_change',
  'timing_change',
  'location_change',
  'deadline_extended',
  'capacity_adjusted',
  'cancelled',
  'rescheduled',
  'general',
] as const;
export type EventUpdateChangeType = (typeof EVENT_UPDATE_CHANGE_TYPES)[number];

export const CATEGORY_AFFINITY_MIN = -10;
export const CATEGORY_AFFINITY_MAX = 20;

export interface MatchingConfig {
  categoryWeight: number;
  skillsWeight: number;
  locationWeight: number;
  modeWeight: number;
  scheduleWeight: number;
  historyBonusMax: number;
  minMatchScore: number;
}

export const DEFAULT_MATCHING_CONFIG: Readonly<MatchingConfig> = Object.freeze({
  categoryWeight: 30,
  skillsWeight: 25,
  locationWeight: 15,
  modeWeight: 10,
  scheduleWeight: 15,
  historyBonusMax: 5,
  minMatchScore: 40,
});

export interface QuietHoursConfig {
  enabled: boolean;
  startHour: number; // 0..23
  endHour: number; // 0..23
  timezone: string;
}

export const DEFAULT_QUIET_HOURS: Readonly<QuietHoursConfig> = Object.freeze({
  enabled: false,
  startHour: 22,
  endHour: 7,
  timezone: 'UTC',
});

export function normalizeCategoryName(raw: unknown): VolunteeringCategory | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  return (
    VOLUNTEERING_CATEGORIES.find((cat) => cat.toLowerCase() === cleaned) || null
  );
}

export function normalizeStringList(
  raw: unknown,
  options: {maxItems?: number; maxLength?: number; lowercase?: boolean} = {}
): string[] {
  const maxItems = options.maxItems ?? 30;
  const maxLength = options.maxLength ?? 80;
  const lowercase = options.lowercase ?? false;

  if (raw === undefined || raw === null) return [];

  let items: string[];
  if (Array.isArray(raw)) {
    items = raw.map((item) => {
      if (typeof item !== 'string') {
        const err = new Error('Each list entry must be a plain string.') as Error & {
          statusCode?: number;
        };
        err.statusCode = 400;
        throw err;
      }
      return item;
    });
  } else if (typeof raw === 'string') {
    items = raw.split(',');
  } else {
    const err = new Error('Expected an array of strings or comma-separated text.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of items) {
    const trimmed = item.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    if (trimmed.length > maxLength) {
      const err = new Error(
        `Entry '${trimmed.slice(0, 20)}...' exceeds max length of ${maxLength} characters.`
      ) as Error & {statusCode?: number};
      err.statusCode = 400;
      throw err;
    }
    const dedupeKey = trimmed.toLowerCase();
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      result.push(lowercase ? dedupeKey : trimmed);
    }
    if (result.length >= maxItems) break;
  }

  return result;
}

export function clampCategoryAffinity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(
    CATEGORY_AFFINITY_MIN,
    Math.min(CATEGORY_AFFINITY_MAX, Math.round(value * 100) / 100)
  );
}

export function deriveEventTimingSlot(startDate: Date): TimingSlot {
  if (!(startDate instanceof Date) || Number.isNaN(startDate.getTime())) {
    return 'flexible';
  }
  const hour = startDate.getUTCHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'flexible';
}

export function deriveDayOfWeekUtc(date: Date): DayOfWeek | null {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return null;
  }
  // JS getUTCDay(): 0 = Sunday .. 6 = Saturday
  const map: Record<number, DayOfWeek> = {
    0: 'sunday',
    1: 'monday',
    2: 'tuesday',
    3: 'wednesday',
    4: 'thursday',
    5: 'friday',
    6: 'saturday',
  };
  return map[date.getUTCDay()] || null;
}

export function validateMatchingConfig(raw: Partial<MatchingConfig>): {
  valid: boolean;
  error?: string;
} {
  const numericFields: Array<keyof MatchingConfig> = [
    'categoryWeight',
    'skillsWeight',
    'locationWeight',
    'modeWeight',
    'scheduleWeight',
    'historyBonusMax',
    'minMatchScore',
  ];

  for (const field of numericFields) {
    const val = raw[field];
    if (val === undefined) continue;
    if (!Number.isFinite(val) || val < 0 || val > 100) {
      return {
        valid: false,
        error: `matchingConfig.${field} must be a number between 0 and 100.`,
      };
    }
  }

  const merged: MatchingConfig = {
    categoryWeight:
      raw.categoryWeight !== undefined ? raw.categoryWeight : DEFAULT_MATCHING_CONFIG.categoryWeight,
    skillsWeight:
      raw.skillsWeight !== undefined ? raw.skillsWeight : DEFAULT_MATCHING_CONFIG.skillsWeight,
    locationWeight:
      raw.locationWeight !== undefined ? raw.locationWeight : DEFAULT_MATCHING_CONFIG.locationWeight,
    modeWeight:
      raw.modeWeight !== undefined ? raw.modeWeight : DEFAULT_MATCHING_CONFIG.modeWeight,
    scheduleWeight:
      raw.scheduleWeight !== undefined ? raw.scheduleWeight : DEFAULT_MATCHING_CONFIG.scheduleWeight,
    historyBonusMax:
      raw.historyBonusMax !== undefined ? raw.historyBonusMax : DEFAULT_MATCHING_CONFIG.historyBonusMax,
    minMatchScore:
      raw.minMatchScore !== undefined ? raw.minMatchScore : DEFAULT_MATCHING_CONFIG.minMatchScore,
  };
  const weightSum =
    merged.categoryWeight +
    merged.skillsWeight +
    merged.locationWeight +
    merged.modeWeight +
    merged.scheduleWeight +
    merged.historyBonusMax;

  if (weightSum <= 0 || weightSum > 100) {
    return {
      valid: false,
      error: 'Sum of matchingConfig weights must be between 1 and 100.',
    };
  }

  return {valid: true};
}

export function validateQuietHoursConfig(raw: Partial<QuietHoursConfig>): {
  valid: boolean;
  error?: string;
} {
  if (raw.startHour !== undefined) {
    if (!Number.isInteger(raw.startHour) || raw.startHour < 0 || raw.startHour > 23) {
      return {valid: false, error: 'quietHours.startHour must be an integer 0–23.'};
    }
  }
  if (raw.endHour !== undefined) {
    if (!Number.isInteger(raw.endHour) || raw.endHour < 0 || raw.endHour > 23) {
      return {valid: false, error: 'quietHours.endHour must be an integer 0–23.'};
    }
  }
  if (raw.timezone !== undefined) {
    if (typeof raw.timezone !== 'string' || !raw.timezone.trim() || raw.timezone.length > 64) {
      return {valid: false, error: 'quietHours.timezone must be a valid IANA timezone string.'};
    }
    try {
      Intl.DateTimeFormat(undefined, {timeZone: raw.timezone.trim()});
    } catch {
      return {valid: false, error: `Invalid timezone '${raw.timezone}'.`};
    }
  }
  return {valid: true};
}

export function isWithinQuietHours(date: Date, quietHours: QuietHoursConfig): boolean {
  if (!quietHours.enabled) return false;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;

  const {startHour, endHour} = quietHours;
  if (startHour === endHour) return false;

  let hour = date.getUTCHours();
  const tz = quietHours.timezone?.trim() || 'UTC';
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      hour12: false,
      timeZone: tz,
    }).format(date);
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 24) {
      hour = parsed === 24 ? 0 : parsed;
    }
  } catch {
    hour = date.getUTCHours();
  }

  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Overnight quiet window (e.g., 22:00 to 07:00)
  return hour >= startHour || hour < endHour;
}

export function buildNotificationDedupeKey(
  parts: Array<string | number | null | undefined>
): string {
  return parts
    .map((part) => String(part ?? '').trim().toLowerCase().replace(/[^a-z0-9:_-]/g, '-'))
    .filter(Boolean)
    .join(':')
    .slice(0, 180);
}
