export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const EDUCATION_CLASSIFICATIONS = [
  'student',
  'graduate',
  'pending_graduation_info',
] as const;

export type EducationClassification = (typeof EDUCATION_CLASSIFICATIONS)[number];

export type GraduationReviewStatus = 'none' | 'pending_review' | 'approved' | 'rejected';

export const MIN_GRADUATION_YEAR = 1950;
export const MAX_GRADUATION_YEAR = 2050;
export const DEFAULT_PLATFORM_TIMEZONE = 'Asia/Kolkata';

export interface GraduationValidationResult {
  ok: boolean;
  graduationMonth: number | null;
  graduationYear: number | null;
  error?: string;
}

/**
 * Validates graduation month (1-12) and graduation year (reasonable integer range, allows past years).
 * Both must be provided together when either is supplied.
 */
export function validateGraduationInput(
  rawMonth: unknown,
  rawYear: unknown,
  options: { required?: boolean } = {}
): GraduationValidationResult {
  const monthEmpty = rawMonth === undefined || rawMonth === null || String(rawMonth).trim() === '';
  const yearEmpty = rawYear === undefined || rawYear === null || String(rawYear).trim() === '';

  if (monthEmpty && yearEmpty) {
    if (options.required) {
      return {
        ok: false,
        graduationMonth: null,
        graduationYear: null,
        error: 'Please provide both your Graduation Month and Graduation Year.',
      };
    }
    return { ok: true, graduationMonth: null, graduationYear: null };
  }

  if (monthEmpty || yearEmpty) {
    return {
      ok: false,
      graduationMonth: null,
      graduationYear: null,
      error: 'Please provide both Graduation Month and Graduation Year together.',
    };
  }

  const monthNum = typeof rawMonth === 'number' ? rawMonth : Number(String(rawMonth).trim());
  if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
    return {
      ok: false,
      graduationMonth: null,
      graduationYear: null,
      error: 'Graduation month must be an integer between 1 (January) and 12 (December).',
    };
  }

  const yearStr = String(rawYear).trim();
  if (!/^\d{4}$/.test(yearStr)) {
    return {
      ok: false,
      graduationMonth: null,
      graduationYear: null,
      error: 'Graduation year must be a valid 4-digit year.',
    };
  }

  const yearNum = Number(yearStr);
  if (!Number.isInteger(yearNum) || yearNum < MIN_GRADUATION_YEAR || yearNum > MAX_GRADUATION_YEAR) {
    return {
      ok: false,
      graduationMonth: null,
      graduationYear: null,
      error: `Graduation year must be between ${MIN_GRADUATION_YEAR} and ${MAX_GRADUATION_YEAR}.`,
    };
  }

  return {
    ok: true,
    graduationMonth: monthNum,
    graduationYear: yearNum,
  };
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveSafeTimezone(tz?: string | null): string {
  const candidate = (tz || '').trim();
  if (candidate && isValidTimezone(candidate)) return candidate;
  return DEFAULT_PLATFORM_TIMEZONE;
}

/**
 * Extracts calendar { year, month } (month 1-12) for a given Date in the configured IANA timezone.
 */
export function getYearMonthInTimezone(
  date: Date = new Date(),
  timezone: string = DEFAULT_PLATFORM_TIMEZONE
): { year: number; month: number; day: number } {
  const tz = resolveSafeTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = Number(parts.find((p) => p.type === 'year')?.value || '0');
  const month = Number(parts.find((p) => p.type === 'month')?.value || '0');
  const day = Number(parts.find((p) => p.type === 'day')?.value || '0');

  return { year, month, day };
}

/**
 * Deterministic backend classification rule:
 * - Missing graduation month or year => 'pending_graduation_info'
 * - Remains 'student' through the ENTIRE declared graduation month in the platform timezone
 * - Transitions to 'graduate' starting on the 1st day of the FOLLOWING month
 *
 * Example: Graduation May 2028
 * - May 31, 2028 (23:59:59 IST) => 'student'
 * - June 1, 2028 (00:00:00 IST) => 'graduate'
 */
export function computeEducationClassification(
  graduationMonth: number | null | undefined,
  graduationYear: number | null | undefined,
  now: Date = new Date(),
  timezone: string = DEFAULT_PLATFORM_TIMEZONE
): EducationClassification {
  if (
    typeof graduationMonth !== 'number' ||
    !Number.isInteger(graduationMonth) ||
    graduationMonth < 1 ||
    graduationMonth > 12 ||
    typeof graduationYear !== 'number' ||
    !Number.isInteger(graduationYear) ||
    graduationYear < MIN_GRADUATION_YEAR ||
    graduationYear > MAX_GRADUATION_YEAR
  ) {
    return 'pending_graduation_info';
  }

  const current = getYearMonthInTimezone(now, timezone);
  if (current.year < graduationYear) return 'student';
  if (current.year === graduationYear && current.month <= graduationMonth) return 'student';
  return 'graduate';
}

export function formatGraduationLabel(
  graduationMonth: number | null | undefined,
  graduationYear: number | null | undefined
): string {
  if (
    typeof graduationMonth !== 'number' ||
    graduationMonth < 1 ||
    graduationMonth > 12 ||
    typeof graduationYear !== 'number'
  ) {
    return 'Not provided';
  }
  return `${MONTH_NAMES[graduationMonth - 1]} ${graduationYear}`;
}

export function getEducationClassificationDisplayLabel(
  classification: EducationClassification | null | undefined
): string {
  switch (classification) {
    case 'student':
      return 'Currently studying';
    case 'graduate':
      return 'Graduated / Non-student';
    case 'pending_graduation_info':
    default:
      return 'Graduation info pending';
  }
}

export function getGraduationTransitionDateLabel(
  graduationMonth: number | null | undefined,
  graduationYear: number | null | undefined
): string | null {
  if (
    typeof graduationMonth !== 'number' ||
    graduationMonth < 1 ||
    graduationMonth > 12 ||
    typeof graduationYear !== 'number'
  ) {
    return null;
  }
  const nextMonthIndex = graduationMonth === 12 ? 0 : graduationMonth;
  const nextYear = graduationMonth === 12 ? graduationYear + 1 : graduationYear;
  return `${MONTH_NAMES[nextMonthIndex]} 1, ${nextYear}`;
}
