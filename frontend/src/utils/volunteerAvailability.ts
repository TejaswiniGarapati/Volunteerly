export const WEEKLY_DAY_ORDER = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

export type ProgrammeDayOfWeek = (typeof WEEKLY_DAY_ORDER)[number];

export const DAY_SHORT_LABELS: Record<ProgrammeDayOfWeek, string> = {
  monday: 'Mon',
  tuesday: 'Tue',
  wednesday: 'Wed',
  thursday: 'Thu',
  friday: 'Fri',
  saturday: 'Sat',
  sunday: 'Sun',
};

export const DAY_FULL_LABELS: Record<ProgrammeDayOfWeek, string> = {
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

export const AVAILABILITY_TIME_SLOT_LABELS: Record<AvailabilityTimeSlot, string> = {
  morning: 'Morning (6 AM–12 PM)',
  afternoon: 'Afternoon (12–5 PM)',
  evening: 'Evening (5–9 PM)',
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

export type ScheduleMatchStatus = 'full' | 'partial' | 'none' | 'availability_missing';
export type AssignmentStatus = 'none' | 'pending_confirmation' | 'accepted' | 'declined';

export interface WeeklyAvailabilityDayEntry {
  dayOfWeek: ProgrammeDayOfWeek;
  morning: boolean;
  afternoon: boolean;
  evening: boolean;
  customStartTime?: string | null;
  customEndTime?: string | null;
}

export interface WeeklyAvailabilityDto {
  configured: boolean;
  days: WeeklyAvailabilityDayEntry[];
  preferredFrequency: VolunteerFrequency | null;
  preferredCommitment: VolunteerCommitment | null;
  validityType: AvailabilityValidityType;
  availableUntilDate?: string | null;
  routineNote?: string;
  updatedAt?: string | null;
}

export interface ProgrammeWeeklyScheduleSlotDto {
  dayOfWeek: ProgrammeDayOfWeek;
  startTime: string;
  endTime: string;
  sessionDurationMinutes?: number;
  volunteersRequired: number;
}

export interface ProgrammeCommitmentPolicyDto {
  mustAttendAllDays: boolean;
  allowDaySelection: boolean;
  minWeeklyDays: number;
  requiredDaysPerWeek: number;
  acceptFlexibleVolunteers: boolean;
}

export interface ProfileCompletionDto {
  missingSectorSelection: boolean;
  missingTeachingPreferences: boolean;
  missingAvailability: boolean;
  isComplete: boolean;
  canApplyToEvents: boolean;
  canApplyToRecurringProgrammes: boolean;
  missingReasons: string[];
}

export const EMPTY_WEEKLY_AVAILABILITY: WeeklyAvailabilityDto = {
  configured: false,
  days: [],
  preferredFrequency: null,
  preferredCommitment: null,
  validityType: 'current',
  availableUntilDate: null,
  routineNote: '',
  updatedAt: null,
};

export function validateWeeklyAvailabilityClient(
  val: WeeklyAvailabilityDto,
  required = true
): string | null {
  if (!val.days || val.days.length === 0) {
    return required ? 'Please select at least one available day and time slot.' : null;
  }
  for (const d of val.days) {
    const hasSlot = d.morning || d.afternoon || d.evening || Boolean(d.customStartTime && d.customEndTime);
    if (!hasSlot) {
      return `Please choose at least one time window (morning, afternoon, evening, or custom hours) for ${DAY_FULL_LABELS[d.dayOfWeek]}.`;
    }
    if ((d.customStartTime && !d.customEndTime) || (!d.customStartTime && d.customEndTime)) {
      return `Enter both custom start and end times for ${DAY_FULL_LABELS[d.dayOfWeek]}.`;
    }
    if (d.customStartTime && d.customEndTime && d.customEndTime <= d.customStartTime) {
      return `Custom end time must be after start time for ${DAY_FULL_LABELS[d.dayOfWeek]}.`;
    }
  }
  if (required && !val.preferredFrequency) {
    return 'Please select your preferred weekly volunteering frequency.';
  }
  if (required && !val.preferredCommitment) {
    return 'Please select your preferred commitment type.';
  }
  if (val.validityType === 'until_date' && !val.availableUntilDate) {
    return 'Please choose an end date for your availability.';
  }
  return null;
}

export function getScheduleMatchBadge(status?: ScheduleMatchStatus | null): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'full':
      return {
        label: 'Full schedule match',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'partial':
      return {
        label: 'Partial match',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'none':
      return {
        label: 'Schedule conflict',
        className: 'bg-rose-50 text-rose-800 border-rose-200',
      };
    case 'availability_missing':
    default:
      return {
        label: 'Add availability to match',
        className: 'bg-slate-50 text-slate-700 border-slate-200',
      };
  }
}

export function getAssignmentStatusBadge(status?: AssignmentStatus | null): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'pending_confirmation':
      return {
        label: 'Awaiting your confirmation',
        className: 'bg-amber-50 text-amber-900 border-amber-200',
      };
    case 'accepted':
      return {
        label: 'Assignment confirmed',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'declined':
      return {
        label: 'Assignment declined',
        className: 'bg-rose-50 text-rose-800 border-rose-200',
      };
    case 'none':
    default:
      return {
        label: 'Not assigned yet',
        className: 'bg-slate-50 text-slate-600 border-slate-200',
      };
  }
}

export function formatAvailabilityShort(avail?: WeeklyAvailabilityDto | null): string {
  if (!avail || !avail.configured || !avail.days?.length) {
    return 'Not declared';
  }
  const dayStr = avail.days
    .map((d) => {
      const wins: string[] = [];
      if (d.morning) wins.push('AM');
      if (d.afternoon) wins.push('PM');
      if (d.evening) wins.push('Eve');
      if (d.customStartTime && d.customEndTime) wins.push(`${d.customStartTime}–${d.customEndTime}`);
      return `${DAY_SHORT_LABELS[d.dayOfWeek]}${wins.length ? ` (${wins.join('/')})` : ''}`;
    })
    .join(', ');
  const freq = avail.preferredFrequency ? VOLUNTEER_FREQUENCY_LABELS[avail.preferredFrequency] : '';
  return [dayStr, freq].filter(Boolean).join(' · ');
}
