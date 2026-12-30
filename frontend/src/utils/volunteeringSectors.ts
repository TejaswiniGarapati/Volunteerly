export const VOLUNTEERING_SECTORS = [
  'Healthcare',
  'Education',
  'Environment',
  'Animal Welfare',
  'Women Empowerment',
  'Community Development',
  'Disaster Relief',
  'Technology',
  'Sports',
  'Arts and Culture',
  'Other',
] as const;

export type VolunteeringSector = (typeof VOLUNTEERING_SECTORS)[number];

export type SectorClassificationStatus = 'classified' | 'requires_classification';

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

export type EducationClassification = 'student' | 'graduate' | 'pending_graduation_info';

export function formatEventSectorDisplay(
  sector?: string | null,
  sectorOtherDescription?: string | null
): string {
  if (!sector) return 'Requires Classification';
  if (sector === 'Other' && sectorOtherDescription && sectorOtherDescription.trim()) {
    return `Other (${sectorOtherDescription.trim()})`;
  }
  return sector;
}

export function formatGraduationLabel(
  graduationMonth?: number | null,
  graduationYear?: number | null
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

export function getEducationClassificationMeta(classification?: EducationClassification | null): {
  label: string;
  shortLabel: string;
  className: string;
} {
  switch (classification) {
    case 'student':
      return {
        label: 'Currently studying',
        shortLabel: 'Student',
        className: 'bg-sky-50 text-sky-800 border-sky-200',
      };
    case 'graduate':
      return {
        label: 'Graduated / Non-student',
        shortLabel: 'Graduate',
        className: 'bg-purple-50 text-purple-800 border-purple-200',
      };
    case 'pending_graduation_info':
    default:
      return {
        label: 'Graduation info pending',
        shortLabel: 'Info Pending',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
  }
}

export function buildGraduationYearOptions(minYear = 1980, maxYear = new Date().getFullYear() + 12): number[] {
  const years: number[] = [];
  for (let y = maxYear; y >= minYear; y--) {
    years.push(y);
  }
  return years;
}
