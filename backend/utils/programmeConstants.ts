import {VOLUNTEERING_SECTORS, type VolunteeringSector} from './volunteeringSectors.ts';

export const PROGRAMME_STATUSES = [
  'draft',
  'pending_review',
  'changes_requested',
  'active',
  'paused',
  'completed',
  'rejected',
  'cancelled',
] as const;
export type ProgrammeStatus = (typeof PROGRAMME_STATUSES)[number];

export const PROGRAMME_SESSION_STATUSES = [
  'scheduled',
  'open',
  'ongoing',
  'completed',
  'cancelled',
  'rescheduled',
] as const;
export type ProgrammeSessionStatus = (typeof PROGRAMME_SESSION_STATUSES)[number];

export const PROGRAMME_APPLICATION_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
] as const;
export type ProgrammeApplicationStatus = (typeof PROGRAMME_APPLICATION_STATUSES)[number];

export const PROGRAMME_DAYS_OF_WEEK = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;
export type ProgrammeDayOfWeek = (typeof PROGRAMME_DAYS_OF_WEEK)[number];

export const DAY_NAME_TO_JS_DAY: Record<ProgrammeDayOfWeek, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

export const JS_DAY_TO_DAY_NAME: Record<number, ProgrammeDayOfWeek> = {
  0: 'sunday',
  1: 'monday',
  2: 'tuesday',
  3: 'wednesday',
  4: 'thursday',
  5: 'friday',
  6: 'saturday',
};

export const INSTITUTION_TYPES = [
  'government_school',
  'aided_school',
  'private_school',
  'college',
  'community_center',
  'anganwadi',
  'shelter_home',
  'health_center',
  'other',
  'not_applicable',
] as const;
export type InstitutionType = (typeof INSTITUTION_TYPES)[number];

export const SAFEGUARDING_DECLARATION_KEYS = [
  'permissionObtained',
  'supervisionArranged',
  'childProtectionFollowed',
  'noUnauthorisedContact',
  'noUnnecessaryChildData',
  'mediaConsentFollowed',
] as const;
export type SafeguardingDeclarationKey = (typeof SAFEGUARDING_DECLARATION_KEYS)[number];

export const PROGRAMME_REPORT_STATUSES = [
  'ngo_reported',
  'changes_requested',
  'admin_reviewed',
  'admin_verified',
  'rejected',
] as const;
export type ProgrammeReportStatus = (typeof PROGRAMME_REPORT_STATUSES)[number];

export const SAFEGUARDING_INCIDENT_STATUSES = [
  'open',
  'under_review',
  'escalated',
  'resolved',
] as const;
export type SafeguardingIncidentStatus = (typeof SAFEGUARDING_INCIDENT_STATUSES)[number];

export const DEFAULT_SESSION_GENERATION_WINDOW_DAYS = 90;
export const MAX_SESSION_GENERATION_WINDOW_DAYS = 180;
export const MAX_SESSIONS_PER_BATCH = 120;

export {VOLUNTEERING_SECTORS, type VolunteeringSector};

const TIME_HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeHHMM(value: unknown): value is string {
  return typeof value === 'string' && TIME_HH_MM_RE.test(value.trim());
}

export function parseTimeToMinutes(value: string): number {
  const match = TIME_HH_MM_RE.exec(value.trim());
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function requiresChildSafeguardingDeclaration(input: {
  involvesChildren?: boolean;
  institutionType?: string;
  sector?: string | null;
}): boolean {
  if (input.involvesChildren === true) return true;
  const childInstitutions = new Set([
    'government_school',
    'aided_school',
    'private_school',
    'anganwadi',
    'shelter_home',
  ]);
  if (input.institutionType && childInstitutions.has(input.institutionType)) {
    return true;
  }
  return false;
}

export function areAllSafeguardingDeclarationsAccepted(
  decl?: Partial<Record<SafeguardingDeclarationKey, boolean>> | null
): boolean {
  if (!decl || typeof decl !== 'object') return false;
  return SAFEGUARDING_DECLARATION_KEYS.every((k) => decl[k] === true);
}

export const DAY_DISPLAY_LABELS: Record<ProgrammeDayOfWeek, string> = {
  monday: 'Mon',
  tuesday: 'Tue',
  wednesday: 'Wed',
  thursday: 'Thu',
  friday: 'Fri',
  saturday: 'Sat',
  sunday: 'Sun',
};

export function formatProgrammeScheduleSummary(schedule?: {
  recurringDays?: string[];
  startTime?: string;
  endTime?: string;
  timezone?: string;
} | null): string {
  if (!schedule) return 'Schedule pending';
  const days = (schedule.recurringDays || [])
    .map((d) => DAY_DISPLAY_LABELS[d as ProgrammeDayOfWeek] || d)
    .join(', ');
  const timeRange =
    schedule.startTime && schedule.endTime
      ? `${schedule.startTime}–${schedule.endTime}`
      : '';
  const tz = schedule.timezone ? ` (${schedule.timezone})` : '';
  return [days, timeRange].filter(Boolean).join(' · ') + tz;
}
