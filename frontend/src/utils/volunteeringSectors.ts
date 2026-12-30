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

export const STUDENT_SECTOR_MIN = 1;
export const STUDENT_SECTOR_MAX = 4;

export const TEACHING_SUBJECTS = [
  'English',
  'Mathematics',
  'Science',
  'Social Studies',
  'Computer Science',
  'Telugu',
  'Hindi',
  'Other regional languages',
  'Basic literacy',
  'Communication skills',
  'Other',
] as const;
export type TeachingSubject = (typeof TEACHING_SUBJECTS)[number];

export const TEACHING_CLASS_GROUPS = [
  'Primary classes (1–5)',
  'Upper primary (6–8)',
  'Secondary (9–10)',
  'Intermediate (11–12)',
  'Adults / basic literacy',
] as const;
export type TeachingClassGroup = (typeof TEACHING_CLASS_GROUPS)[number];

export const TEACHING_EXPERIENCE_LEVELS = [
  {value: 'beginner', label: 'Beginner / No formal experience'},
  {value: 'some_experience', label: 'Some experience'},
  {value: 'experienced', label: 'Experienced'},
] as const;
export type TeachingExperienceLevel = (typeof TEACHING_EXPERIENCE_LEVELS)[number]['value'];

export const TEACHING_LANGUAGES = ['English', 'Telugu', 'Hindi', 'Other'] as const;
export type TeachingLanguage = (typeof TEACHING_LANGUAGES)[number];

export interface TeachingPreferencesDto {
  subjects: string[];
  otherSubjectDescription?: string;
  classGroups: string[];
  experienceLevel: TeachingExperienceLevel | null;
  preferredLanguages: string[];
  otherLanguageDescription?: string;
  additionalDetails?: string;
  selfDeclared?: boolean;
  updatedAt?: string | null;
}

export function getTeachingExperienceLabel(level?: string | null): string {
  const match = TEACHING_EXPERIENCE_LEVELS.find((item) => item.value === level);
  return match ? match.label : 'Not specified';
}

export const PROGRAMME_DAYS = [
  {value: 'monday', label: 'Mon'},
  {value: 'tuesday', label: 'Tue'},
  {value: 'wednesday', label: 'Wed'},
  {value: 'thursday', label: 'Thu'},
  {value: 'friday', label: 'Fri'},
  {value: 'saturday', label: 'Sat'},
  {value: 'sunday', label: 'Sun'},
] as const;

export const INSTITUTION_TYPE_OPTIONS = [
  {value: 'government_school', label: 'Government School'},
  {value: 'aided_school', label: 'Aided School'},
  {value: 'private_school', label: 'Private School'},
  {value: 'college', label: 'College'},
  {value: 'community_center', label: 'Community Center'},
  {value: 'anganwadi', label: 'Anganwadi Center'},
  {value: 'shelter_home', label: 'Shelter Home'},
  {value: 'health_center', label: 'Health Center'},
  {value: 'other', label: 'Other Institution'},
  {value: 'not_applicable', label: 'Not Applicable'},
] as const;

