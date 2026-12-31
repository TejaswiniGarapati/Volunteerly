import {
  PROGRAMME_DAYS_OF_WEEK,
  DAY_DISPLAY_LABELS,
  isValidTimeHHMM,
  parseTimeToMinutes,
  type ProgrammeDayOfWeek,
} from './programmeConstants.ts';

export {PROGRAMME_DAYS_OF_WEEK, DAY_DISPLAY_LABELS, type ProgrammeDayOfWeek};

export const WEEKLY_DAY_ORDER: readonly ProgrammeDayOfWeek[] = PROGRAMME_DAYS_OF_WEEK;

export const WEEKLY_DAY_FULL_LABELS: Record<ProgrammeDayOfWeek, string> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

export const AVAILABILITY_TIME_SLOTS = ['morning', 'afternoon', 'evening'] as const;
export type AvailabilityTimeSlot = (typeof AVAILABILITY_TIME_SLOTS)[number];

export const AVAILABILITY_TIME_SLOT_RANGES: Record<
  AvailabilityTimeSlot,
  {label: string; startTime: string; endTime: string; startMin: number; endMin: number}
> = {
  morning: {label: 'Morning (06:00–12:00)', startTime: '06:00', endTime: '12:00', startMin: 360, endMin: 720},
  afternoon: {label: 'Afternoon (12:00–17:00)', startTime: '12:00', endTime: '17:00', startMin: 720, endMin: 1020},
  evening: {label: 'Evening (17:00–21:00)', startTime: '17:00', endTime: '21:00', startMin: 1020, endMin: 1260},
};

export const VOLUNTEER_FREQUENCIES = [
  'once_a_week',
  'twice_a_week',
  'three_times_a_week',
  'four_times_a_week',
  'five_plus_a_week',
  'flexible',
] as const;
export type VolunteerFrequency = (typeof VOLUNTEER_FREQUENCIES)[number];

export const VOLUNTEER_FREQUENCY_LABELS: Record<VolunteerFrequency, string> = {
  once_a_week: 'Once a week',
  twice_a_week: 'Twice a week',
  three_times_a_week: '3 times a week',
  four_times_a_week: '4 times a week',
  five_plus_a_week: '5+ times a week',
  flexible: 'Flexible',
};

export const VOLUNTEER_FREQUENCY_NUMERIC: Record<VolunteerFrequency, number> = {
  once_a_week: 1,
  twice_a_week: 2,
  three_times_a_week: 3,
  four_times_a_week: 4,
  five_plus_a_week: 5,
  flexible: 0,
};

export const VOLUNTEER_COMMITMENTS = [
  'occasional',
  'short_term',
  'long_term',
  'ongoing_weekly',
] as const;
export type VolunteerCommitment = (typeof VOLUNTEER_COMMITMENTS)[number];

export const VOLUNTEER_COMMITMENT_LABELS: Record<VolunteerCommitment, string> = {
  occasional: 'Occasional events',
  short_term: 'Short-term campaigns',
  long_term: 'Long-term programmes',
  ongoing_weekly: 'Ongoing weekly programmes',
};

export const AVAILABILITY_VALIDITY_TYPES = [
  'current',
  'until_date',
  'flexible_ongoing',
] as const;
export type AvailabilityValidityType = (typeof AVAILABILITY_VALIDITY_TYPES)[number];

export const AVAILABILITY_VALIDITY_LABELS: Record<AvailabilityValidityType, string> = {
  current: 'Currently available',
  until_date: 'Available until a specific date',
  flexible_ongoing: 'Flexible / ongoing',
};

export const ASSIGNMENT_STATUSES = [
  'none',
  'pending_confirmation',
  'accepted',
  'declined',
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const SCHEDULE_MATCH_STATUSES = [
  'full',
  'partial',
  'none',
  'availability_missing',
] as const;
export type ScheduleMatchStatus = (typeof SCHEDULE_MATCH_STATUSES)[number];

export interface WeeklyAvailabilityDayEntry {
  dayOfWeek: ProgrammeDayOfWeek;
  morning: boolean;
  afternoon: boolean;
  evening: boolean;
  customStartTime?: string | null;
  customEndTime?: string | null;
}

export interface WeeklyAvailabilityConfig {
  configured: boolean;
  days: WeeklyAvailabilityDayEntry[];
  preferredFrequency: VolunteerFrequency | null;
  preferredCommitment: VolunteerCommitment | null;
  validityType: AvailabilityValidityType;
  availableUntilDate?: Date | string | null;
  routineNote?: string;
  updatedAt?: Date | string | null;
}

export interface ProgrammeWeeklyScheduleSlot {
  dayOfWeek: ProgrammeDayOfWeek;
  startTime: string;
  endTime: string;
  sessionDurationMinutes: number;
  volunteersRequired: number;
}

export interface ProgrammeCommitmentPolicy {
  mustAttendAllDays: boolean;
  allowDaySelection: boolean;
  minWeeklyDays: number;
  requiredDaysPerWeek: number;
  acceptFlexibleVolunteers: boolean;
}

export const EMPTY_WEEKLY_AVAILABILITY: WeeklyAvailabilityConfig = {
  configured: false,
  days: [],
  preferredFrequency: null,
  preferredCommitment: null,
  validityType: 'current',
  availableUntilDate: null,
  routineNote: '',
  updatedAt: null,
};

const VALID_DAY_SET = new Set<string>(PROGRAMME_DAYS_OF_WEEK);
const VALID_FREQ_SET = new Set<string>(VOLUNTEER_FREQUENCIES);
const VALID_COMMIT_SET = new Set<string>(VOLUNTEER_COMMITMENTS);
const VALID_VALIDITY_SET = new Set<string>(AVAILABILITY_VALIDITY_TYPES);

export function normalizeDayOfWeek(raw: unknown): ProgrammeDayOfWeek | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  return VALID_DAY_SET.has(lower) ? (lower as ProgrammeDayOfWeek) : null;
}

export function validateWeeklyAvailabilityInput(
  raw: unknown,
  options: {required?: boolean} = {}
): {ok: true; value: WeeklyAvailabilityConfig} | {ok: false; error: string} {
  if (raw === undefined || raw === null) {
    if (options.required) {
      return {
        ok: false,
        error: 'Please declare your weekly volunteering availability before continuing.',
      };
    }
    return {ok: true, value: {...EMPTY_WEEKLY_AVAILABILITY, days: []}};
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {ok: false, error: 'Weekly availability must be provided as an object.'};
  }
  const obj = raw as Record<string, unknown>;
  const rawDays = obj.days;
  const days: WeeklyAvailabilityDayEntry[] = [];
  const seenDays = new Set<ProgrammeDayOfWeek>();

  if (rawDays !== undefined && rawDays !== null) {
    if (!Array.isArray(rawDays)) {
      return {ok: false, error: 'Available days must be a list.'};
    }
    for (const item of rawDays) {
      if (!item || typeof item !== 'object') {
        return {ok: false, error: 'Each availability day entry must be an object.'};
      }
      const entry = item as Record<string, unknown>;
      const day = normalizeDayOfWeek(entry.dayOfWeek);
      if (!day) {
        return {ok: false, error: `Invalid day of week: "${String(entry.dayOfWeek || '')}".`};
      }
      if (seenDays.has(day)) continue;
      seenDays.add(day);

      const morning = Boolean(entry.morning);
      const afternoon = Boolean(entry.afternoon);
      const evening = Boolean(entry.evening);
      const customStartTime =
        typeof entry.customStartTime === 'string' && entry.customStartTime.trim()
          ? entry.customStartTime.trim()
          : null;
      const customEndTime =
        typeof entry.customEndTime === 'string' && entry.customEndTime.trim()
          ? entry.customEndTime.trim()
          : null;

      if ((customStartTime && !customEndTime) || (!customStartTime && customEndTime)) {
        return {
          ok: false,
          error: `Please provide both custom start and end times for ${WEEKLY_DAY_FULL_LABELS[day]}.`,
        };
      }
      if (customStartTime && customEndTime) {
        if (!isValidTimeHHMM(customStartTime) || !isValidTimeHHMM(customEndTime)) {
          return {
            ok: false,
            error: `Custom times for ${WEEKLY_DAY_FULL_LABELS[day]} must be in HH:MM format.`,
          };
        }
        if (parseTimeToMinutes(customEndTime) <= parseTimeToMinutes(customStartTime)) {
          return {
            ok: false,
            error: `Custom end time must be after start time for ${WEEKLY_DAY_FULL_LABELS[day]}.`,
          };
        }
      }

      if (morning || afternoon || evening || (customStartTime && customEndTime)) {
        days.push({
          dayOfWeek: day,
          morning,
          afternoon,
          evening,
          customStartTime,
          customEndTime,
        });
      }
    }
  }

  // Keep canonical Mon–Sun ordering
  days.sort(
    (a, b) => WEEKLY_DAY_ORDER.indexOf(a.dayOfWeek) - WEEKLY_DAY_ORDER.indexOf(b.dayOfWeek)
  );

  const rawFreq = typeof obj.preferredFrequency === 'string' ? obj.preferredFrequency.trim() : '';
  let preferredFrequency: VolunteerFrequency | null = null;
  if (rawFreq) {
    if (!VALID_FREQ_SET.has(rawFreq)) {
      return {ok: false, error: `Invalid preferred frequency: "${rawFreq}".`};
    }
    preferredFrequency = rawFreq as VolunteerFrequency;
  }

  const rawCommit = typeof obj.preferredCommitment === 'string' ? obj.preferredCommitment.trim() : '';
  let preferredCommitment: VolunteerCommitment | null = null;
  if (rawCommit) {
    if (!VALID_COMMIT_SET.has(rawCommit)) {
      return {ok: false, error: `Invalid preferred commitment type: "${rawCommit}".`};
    }
    preferredCommitment = rawCommit as VolunteerCommitment;
  }

  const rawValidity =
    typeof obj.validityType === 'string' && obj.validityType.trim()
      ? obj.validityType.trim()
      : 'current';
  if (!VALID_VALIDITY_SET.has(rawValidity)) {
    return {ok: false, error: `Invalid availability validity type: "${rawValidity}".`};
  }
  const validityType = rawValidity as AvailabilityValidityType;

  let availableUntilDate: Date | null = null;
  if (validityType === 'until_date') {
    if (!obj.availableUntilDate) {
      return {
        ok: false,
        error: 'Please select an end date when choosing "Available until a specific date".',
      };
    }
    const parsed = new Date(String(obj.availableUntilDate));
    if (Number.isNaN(parsed.getTime())) {
      return {ok: false, error: 'Invalid available-until date.'};
    }
    availableUntilDate = parsed;
  }

  const routineNote =
    typeof obj.routineNote === 'string' ? obj.routineNote.trim().slice(0, 400) : '';

  const configured = days.length > 0 && Boolean(preferredFrequency) && Boolean(preferredCommitment);

  if (options.required && !configured) {
    if (days.length === 0) {
      return {
        ok: false,
        error: 'Please select at least one day and time window when you are available to volunteer.',
      };
    }
    if (!preferredFrequency) {
      return {
        ok: false,
        error: 'Please select your preferred weekly volunteering frequency.',
      };
    }
    return {
      ok: false,
      error: 'Please select your preferred commitment type.',
    };
  }

  return {
    ok: true,
    value: {
      configured,
      days,
      preferredFrequency,
      preferredCommitment,
      validityType,
      availableUntilDate,
      routineNote,
      updatedAt: new Date(),
    },
  };
}

export function isWeeklyAvailabilityComplete(
  pref:
    | {
        weeklyAvailability?: Partial<WeeklyAvailabilityConfig> | null;
      }
    | null
    | undefined
): {complete: boolean; missingReason?: string} {
  const wa = pref?.weeklyAvailability;
  if (!wa || !wa.configured) {
    return {
      complete: false,
      missingReason: 'Please declare your weekly volunteering availability (days, time windows, frequency, and commitment type).',
    };
  }
  if (!Array.isArray(wa.days) || wa.days.length === 0) {
    return {
      complete: false,
      missingReason: 'Please select at least one available day and time slot.',
    };
  }
  if (!wa.preferredFrequency) {
    return {
      complete: false,
      missingReason: 'Please choose your preferred volunteering frequency.',
    };
  }
  if (!wa.preferredCommitment) {
    return {
      complete: false,
      missingReason: 'Please choose your preferred commitment type.',
    };
  }
  if (wa.validityType === 'until_date' && wa.availableUntilDate) {
    const until = new Date(wa.availableUntilDate);
    if (!Number.isNaN(until.getTime()) && until.getTime() < Date.now() - 86_400_000) {
      return {
        complete: false,
        missingReason: 'Your previously declared availability end date has passed. Please update your availability.',
      };
    }
  }
  return {complete: true};
}

export interface ProfileCompletionStatus {
  missingSectorSelection: boolean;
  missingTeachingPreferences: boolean;
  missingAvailability: boolean;
  isComplete: boolean;
  canApplyToEvents: boolean;
  canApplyToRecurringProgrammes: boolean;
  missingReasons: string[];
}

export function getProfileCompletionStatus(
  pref:
    | {
        interestedSectors?: string[] | null;
        sectorOtherDescription?: string | null;
        teachingPreferences?: {
          subjects?: string[] | null;
          classGroups?: string[] | null;
          experienceLevel?: string | null;
          preferredLanguages?: string[] | null;
        } | null;
        weeklyAvailability?: Partial<WeeklyAvailabilityConfig> | null;
      }
    | null
    | undefined
): ProfileCompletionStatus {
  const sectors = Array.isArray(pref?.interestedSectors) ? pref!.interestedSectors! : [];
  const missingSectorSelection =
    sectors.length === 0 ||
    (sectors.includes('Other') && (!pref?.sectorOtherDescription || pref.sectorOtherDescription.trim().length < 3));

  const missingTeachingPreferences =
    sectors.includes('Education') &&
    (!pref?.teachingPreferences ||
      !pref.teachingPreferences.subjects?.length ||
      !pref.teachingPreferences.classGroups?.length ||
      !pref.teachingPreferences.experienceLevel ||
      !pref.teachingPreferences.preferredLanguages?.length);

  const availCheck = isWeeklyAvailabilityComplete(pref);
  const missingAvailability = !availCheck.complete;

  const missingReasons: string[] = [];
  if (missingSectorSelection) {
    missingReasons.push('Select 1 to 4 volunteering sectors to receive relevant opportunities and apply.');
  }
  if (missingTeachingPreferences) {
    missingReasons.push(
      'Complete your Education teaching preferences (subjects, class groups, experience level, and preferred languages).'
    );
  }
  if (missingAvailability && availCheck.missingReason) {
    missingReasons.push(availCheck.missingReason);
  }

  return {
    missingSectorSelection,
    missingTeachingPreferences,
    missingAvailability,
    isComplete: !missingSectorSelection && !missingTeachingPreferences && !missingAvailability,
    canApplyToEvents: !missingSectorSelection && !missingTeachingPreferences,
    canApplyToRecurringProgrammes:
      !missingSectorSelection && !missingTeachingPreferences && !missingAvailability,
    missingReasons,
  };
}

/**
 * Validates an NGO's per-day weekly programme schedule. Supports 1–7 distinct days
 * with potentially different start/end times and volunteer counts per day.
 */
export function validateProgrammeWeeklyScheduleInput(
  raw: unknown,
  defaultVolunteersRequired = 1
): {ok: true; value: ProgrammeWeeklyScheduleSlot[]} | {ok: false; error: string} {
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      error: 'Please configure at least one day in the weekly programme schedule.',
    };
  }
  const seen = new Set<ProgrammeDayOfWeek>();
  const slots: ProgrammeWeeklyScheduleSlot[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      return {ok: false, error: 'Each weekly schedule slot must be an object.'};
    }
    const obj = item as Record<string, unknown>;
    const day = normalizeDayOfWeek(obj.dayOfWeek);
    if (!day) {
      return {ok: false, error: `Invalid day of week: "${String(obj.dayOfWeek || '')}".`};
    }
    if (seen.has(day)) {
      return {
        ok: false,
        error: `Duplicate day "${WEEKLY_DAY_FULL_LABELS[day]}" in weekly schedule. Each weekday should appear once.`,
      };
    }
    seen.add(day);

    const startTime = typeof obj.startTime === 'string' ? obj.startTime.trim() : '';
    const endTime = typeof obj.endTime === 'string' ? obj.endTime.trim() : '';
    if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
      return {
        ok: false,
        error: `Please provide valid HH:MM start and end times for ${WEEKLY_DAY_FULL_LABELS[day]}.`,
      };
    }
    const sMin = parseTimeToMinutes(startTime);
    const eMin = parseTimeToMinutes(endTime);
    if (eMin <= sMin) {
      return {
        ok: false,
        error: `End time must be after start time for ${WEEKLY_DAY_FULL_LABELS[day]}.`,
      };
    }
    const durationMinutes = eMin - sMin;
    if (durationMinutes < 15 || durationMinutes > 720) {
      return {
        ok: false,
        error: `Session duration for ${WEEKLY_DAY_FULL_LABELS[day]} must be between 15 minutes and 12 hours.`,
      };
    }

    const rawCount =
      obj.volunteersRequired !== undefined && obj.volunteersRequired !== null
        ? Number(obj.volunteersRequired)
        : defaultVolunteersRequired;
    if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 500) {
      return {
        ok: false,
        error: `Volunteers required for ${WEEKLY_DAY_FULL_LABELS[day]} must be a whole number between 1 and 500.`,
      };
    }

    slots.push({
      dayOfWeek: day,
      startTime,
      endTime,
      sessionDurationMinutes: durationMinutes,
      volunteersRequired: rawCount,
    });
  }

  slots.sort(
    (a, b) => WEEKLY_DAY_ORDER.indexOf(a.dayOfWeek) - WEEKLY_DAY_ORDER.indexOf(b.dayOfWeek)
  );
  return {ok: true, value: slots};
}

export function validateCommitmentPolicyInput(
  raw: unknown,
  scheduleDayCount: number
): {ok: true; value: ProgrammeCommitmentPolicy} | {ok: false; error: string} {
  const safeCount = Math.max(1, scheduleDayCount);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: true,
      value: {
        mustAttendAllDays: false,
        allowDaySelection: safeCount > 1,
        minWeeklyDays: 1,
        requiredDaysPerWeek: safeCount,
        acceptFlexibleVolunteers: true,
      },
    };
  }
  const obj = raw as Record<string, unknown>;
  const mustAttendAllDays = Boolean(obj.mustAttendAllDays);
  const allowDaySelection = mustAttendAllDays
    ? false
    : obj.allowDaySelection !== undefined
      ? Boolean(obj.allowDaySelection)
      : safeCount > 1;
  const acceptFlexibleVolunteers =
    obj.acceptFlexibleVolunteers !== undefined ? Boolean(obj.acceptFlexibleVolunteers) : true;

  let minWeeklyDays = Number(obj.minWeeklyDays ?? 1);
  if (!Number.isInteger(minWeeklyDays) || minWeeklyDays < 1) minWeeklyDays = 1;
  if (minWeeklyDays > safeCount) minWeeklyDays = safeCount;
  if (mustAttendAllDays) minWeeklyDays = safeCount;

  let requiredDaysPerWeek = Number(obj.requiredDaysPerWeek ?? (mustAttendAllDays ? safeCount : minWeeklyDays));
  if (!Number.isInteger(requiredDaysPerWeek) || requiredDaysPerWeek < 1) {
    requiredDaysPerWeek = minWeeklyDays;
  }
  if (requiredDaysPerWeek > safeCount) requiredDaysPerWeek = safeCount;
  if (mustAttendAllDays) requiredDaysPerWeek = safeCount;

  return {
    ok: true,
    value: {
      mustAttendAllDays,
      allowDaySelection,
      minWeeklyDays,
      requiredDaysPerWeek,
      acceptFlexibleVolunteers,
    },
  };
}

/**
 * Resolves effective per-day weekly schedule and commitment policy for any programme,
 * transparently synthesizing from legacy recurringDays/startTime/endTime fields if absent.
 */
export function resolveEffectiveProgrammeSchedule(programme: {
  schedule?: {
    recurringDays?: string[];
    startTime?: string;
    endTime?: string;
    sessionDurationMinutes?: number;
    weeklySchedule?: Array<Partial<ProgrammeWeeklyScheduleSlot>> | null;
    timezone?: string;
  } | null;
  requirements?: {volunteersRequired?: number} | null;
  commitmentPolicy?: Partial<ProgrammeCommitmentPolicy> | null;
}): {
  weeklySchedule: ProgrammeWeeklyScheduleSlot[];
  commitmentPolicy: ProgrammeCommitmentPolicy;
  isLegacySchedule: boolean;
} {
  const defaultVol = Math.max(1, Number(programme.requirements?.volunteersRequired || 1));
  const rawWeekly = programme.schedule?.weeklySchedule;
  let weeklySchedule: ProgrammeWeeklyScheduleSlot[] = [];
  let isLegacySchedule = false;

  if (Array.isArray(rawWeekly) && rawWeekly.length > 0) {
    weeklySchedule = rawWeekly
      .map((slot) => {
        const day = normalizeDayOfWeek(slot.dayOfWeek);
        if (!day || !slot.startTime || !slot.endTime) return null;
        const sMin = parseTimeToMinutes(slot.startTime);
        const eMin = parseTimeToMinutes(slot.endTime);
        const dur =
          Number(slot.sessionDurationMinutes) ||
          (sMin >= 0 && eMin > sMin ? eMin - sMin : 60);
        return {
          dayOfWeek: day,
          startTime: slot.startTime,
          endTime: slot.endTime,
          sessionDurationMinutes: dur,
          volunteersRequired: Math.max(1, Number(slot.volunteersRequired || defaultVol)),
        };
      })
      .filter((x): x is ProgrammeWeeklyScheduleSlot => x !== null);
    weeklySchedule.sort(
      (a, b) => WEEKLY_DAY_ORDER.indexOf(a.dayOfWeek) - WEEKLY_DAY_ORDER.indexOf(b.dayOfWeek)
    );
  } else {
    isLegacySchedule = true;
    const days = (programme.schedule?.recurringDays || [])
      .map((d) => normalizeDayOfWeek(d))
      .filter((d): d is ProgrammeDayOfWeek => d !== null);
    const startTime = programme.schedule?.startTime || '09:00';
    const endTime = programme.schedule?.endTime || '11:00';
    const sMin = parseTimeToMinutes(startTime);
    const eMin = parseTimeToMinutes(endTime);
    const dur =
      Number(programme.schedule?.sessionDurationMinutes) ||
      (sMin >= 0 && eMin > sMin ? eMin - sMin : 60);
    weeklySchedule = [...new Set(days)]
      .sort((a, b) => WEEKLY_DAY_ORDER.indexOf(a) - WEEKLY_DAY_ORDER.indexOf(b))
      .map((day) => ({
        dayOfWeek: day,
        startTime,
        endTime,
        sessionDurationMinutes: dur,
        volunteersRequired: defaultVol,
      }));
  }

  const dayCount = Math.max(1, weeklySchedule.length);
  const cp = programme.commitmentPolicy;
  const mustAttendAllDays = Boolean(cp?.mustAttendAllDays);
  const minWeeklyDays = mustAttendAllDays
    ? dayCount
    : Math.max(1, Math.min(dayCount, Number(cp?.minWeeklyDays || 1)));
  const commitmentPolicy: ProgrammeCommitmentPolicy = {
    mustAttendAllDays,
    allowDaySelection: mustAttendAllDays
      ? false
      : cp?.allowDaySelection !== undefined
        ? Boolean(cp.allowDaySelection)
        : dayCount > 1,
    minWeeklyDays,
    requiredDaysPerWeek: mustAttendAllDays
      ? dayCount
      : Math.max(minWeeklyDays, Math.min(dayCount, Number(cp?.requiredDaysPerWeek || dayCount))),
    acceptFlexibleVolunteers:
      cp?.acceptFlexibleVolunteers !== undefined ? Boolean(cp.acceptFlexibleVolunteers) : true,
  };

  return {weeklySchedule, commitmentPolicy, isLegacySchedule};
}

function slotWindowIntervals(day: WeeklyAvailabilityDayEntry): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  if (day.morning) ranges.push([360, 720]);
  if (day.afternoon) ranges.push([720, 1020]);
  if (day.evening) ranges.push([1020, 1260]);
  if (day.customStartTime && day.customEndTime) {
    const s = parseTimeToMinutes(day.customStartTime);
    const e = parseTimeToMinutes(day.customEndTime);
    if (s >= 0 && e > s) ranges.push([s, e]);
  }
  return ranges;
}

function doesAvailabilityCoverSlot(
  day: WeeklyAvailabilityDayEntry,
  slot: ProgrammeWeeklyScheduleSlot
): boolean {
  const sMin = parseTimeToMinutes(slot.startTime);
  const eMin = parseTimeToMinutes(slot.endTime);
  if (sMin < 0 || eMin <= sMin) return false;
  const intervals = slotWindowIntervals(day);
  if (intervals.length === 0) return false;

  // Check if any single window overlaps at least 50% of the session (or full coverage across merged intervals)
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    if (!merged.length || start > merged[merged.length - 1][1]) {
      merged.push([start, end]);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], end);
    }
  }
  const sessionDuration = eMin - sMin;
  let covered = 0;
  for (const [mStart, mEnd] of merged) {
    const overlapStart = Math.max(sMin, mStart);
    const overlapEnd = Math.min(eMin, mEnd);
    if (overlapEnd > overlapStart) covered += overlapEnd - overlapStart;
  }
  return covered >= Math.min(sessionDuration, Math.max(30, sessionDuration * 0.75));
}

export interface ScheduleCompatibilityResult {
  status: ScheduleMatchStatus;
  matchingDays: ProgrammeDayOfWeek[];
  dayMatchesTimeMismatch: ProgrammeDayOfWeek[];
  missingDays: ProgrammeDayOfWeek[];
  meetsCommitment: boolean;
  meetsFrequency: boolean;
  overlapRatio: number; // 0..1
  reason: string;
}

/**
 * Evaluates a volunteer's declared weekly availability against an NGO programme's
 * per-day schedule and commitment policy. Never assumes undeclared availability = available!
 */
export function evaluateScheduleCompatibility(
  availability: Partial<WeeklyAvailabilityConfig> | null | undefined,
  weeklySchedule: ProgrammeWeeklyScheduleSlot[],
  commitmentPolicy: ProgrammeCommitmentPolicy
): ScheduleCompatibilityResult {
  if (!weeklySchedule || weeklySchedule.length === 0) {
    return {
      status: 'none',
      matchingDays: [],
      dayMatchesTimeMismatch: [],
      missingDays: [],
      meetsCommitment: false,
      meetsFrequency: false,
      overlapRatio: 0,
      reason: 'Programme schedule has not been configured yet.',
    };
  }

  if (
    !availability ||
    !availability.configured ||
    !Array.isArray(availability.days) ||
    availability.days.length === 0
  ) {
    return {
      status: 'availability_missing',
      matchingDays: [],
      dayMatchesTimeMismatch: [],
      missingDays: weeklySchedule.map((s) => s.dayOfWeek),
      meetsCommitment: false,
      meetsFrequency: false,
      overlapRatio: 0,
      reason: 'Declare your weekly volunteering availability to check schedule compatibility.',
    };
  }

  const byDay = new Map<ProgrammeDayOfWeek, WeeklyAvailabilityDayEntry>();
  for (const d of availability.days) {
    byDay.set(d.dayOfWeek, d);
  }

  const matchingDays: ProgrammeDayOfWeek[] = [];
  const dayMatchesTimeMismatch: ProgrammeDayOfWeek[] = [];
  const missingDays: ProgrammeDayOfWeek[] = [];

  for (const slot of weeklySchedule) {
    const availDay = byDay.get(slot.dayOfWeek);
    if (!availDay) {
      missingDays.push(slot.dayOfWeek);
      continue;
    }
    if (doesAvailabilityCoverSlot(availDay, slot)) {
      matchingDays.push(slot.dayOfWeek);
    } else {
      dayMatchesTimeMismatch.push(slot.dayOfWeek);
      missingDays.push(slot.dayOfWeek);
    }
  }

  const overlapRatio = matchingDays.length / weeklySchedule.length;
  const freq = availability.preferredFrequency;
  const freqNumeric = freq ? VOLUNTEER_FREQUENCY_NUMERIC[freq] : 0;
  const meetsFrequency =
    freq === 'flexible'
      ? Boolean(commitmentPolicy.acceptFlexibleVolunteers)
      : freqNumeric >= commitmentPolicy.minWeeklyDays;

  const meetsCommitment = commitmentPolicy.mustAttendAllDays
    ? matchingDays.length === weeklySchedule.length
    : matchingDays.length >= commitmentPolicy.minWeeklyDays;

  let status: ScheduleMatchStatus = 'none';
  if (matchingDays.length === weeklySchedule.length) {
    status = 'full';
  } else if (matchingDays.length > 0) {
    status = 'partial';
  } else {
    status = 'none';
  }

  const fmtDays = (arr: ProgrammeDayOfWeek[]) => arr.map((d) => DAY_DISPLAY_LABELS[d]).join(', ');
  let reason = '';
  if (status === 'full') {
    reason = `Full schedule match: available for all ${matchingDays.length} session day(s) (${fmtDays(matchingDays)}).`;
  } else if (status === 'partial') {
    reason = `Partial match: available for ${matchingDays.length}/${weeklySchedule.length} day(s) (${fmtDays(matchingDays)})${
      meetsCommitment ? ' — meets minimum weekly commitment.' : ` — programme asks for at least ${commitmentPolicy.minWeeklyDays} day(s)/week.`
    }`;
  } else if (dayMatchesTimeMismatch.length > 0) {
    reason = `Time window mismatch on ${fmtDays(dayMatchesTimeMismatch)}.`;
  } else {
    reason = `No overlapping days with programme schedule (${fmtDays(weeklySchedule.map((s) => s.dayOfWeek))}).`;
  }

  return {
    status,
    matchingDays,
    dayMatchesTimeMismatch,
    missingDays,
    meetsCommitment,
    meetsFrequency,
    overlapRatio,
    reason,
  };
}

export function formatWeeklyScheduleDetailedSummary(
  weeklySchedule: ProgrammeWeeklyScheduleSlot[],
  timezone?: string
): string {
  if (!weeklySchedule || weeklySchedule.length === 0) return 'Schedule pending';
  const parts = weeklySchedule.map(
    (s) => `${DAY_DISPLAY_LABELS[s.dayOfWeek]} ${s.startTime}–${s.endTime}`
  );
  return `${parts.join(', ')}${timezone ? ` (${timezone})` : ''}`;
}

export function formatWeeklyAvailabilitySummary(
  availability?: Partial<WeeklyAvailabilityConfig> | null
): string {
  if (!availability || !availability.configured || !availability.days?.length) {
    return 'Availability not declared';
  }
  const dayLabels = availability.days.map((d) => {
    const slots: string[] = [];
    if (d.morning) slots.push('AM');
    if (d.afternoon) slots.push('PM');
    if (d.evening) slots.push('Eve');
    if (d.customStartTime && d.customEndTime) slots.push(`${d.customStartTime}–${d.customEndTime}`);
    return `${DAY_DISPLAY_LABELS[d.dayOfWeek]}${slots.length ? ` (${slots.join('/')})` : ''}`;
  });
  const freq = availability.preferredFrequency
    ? VOLUNTEER_FREQUENCY_LABELS[availability.preferredFrequency]
    : '';
  return [dayLabels.join(', '), freq].filter(Boolean).join(' · ');
}
