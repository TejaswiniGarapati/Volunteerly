export const APPLICANT_CATEGORIES = [
  'students_only',
  'non_students_only',
  'both',
] as const;

export type ApplicantCategory = (typeof APPLICANT_CATEGORIES)[number];

export interface ApplicantCategoryMeta {
  value: ApplicantCategory;
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
}

export const APPLICANT_CATEGORY_META: Record<ApplicantCategory, ApplicantCategoryMeta> = {
  students_only: {
    value: 'students_only',
    label: 'Students only',
    shortLabel: 'Students only',
    description: 'Only currently studying student volunteers may apply.',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  non_students_only: {
    value: 'non_students_only',
    label: 'Non-students / Graduates only',
    shortLabel: 'Graduates / Non-students only',
    description: 'Only eligible graduate or non-student volunteers may apply.',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
  },
  both: {
    value: 'both',
    label: 'Both students and non-students',
    shortLabel: 'Students & Non-students',
    description: 'Open to both currently studying students and graduated / non-student volunteers.',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
};

export const APPLICANT_CATEGORY_OPTIONS: ApplicantCategoryMeta[] = [
  APPLICANT_CATEGORY_META.students_only,
  APPLICANT_CATEGORY_META.non_students_only,
  APPLICANT_CATEGORY_META.both,
];

export function getApplicantCategoryMeta(
  value: string | null | undefined
): ApplicantCategoryMeta {
  if (value === 'students_only' || value === 'non_students_only' || value === 'both') {
    return APPLICANT_CATEGORY_META[value];
  }
  return APPLICANT_CATEGORY_META.both;
}

export function formatApplicantCategoryLabel(value: string | null | undefined): string {
  return getApplicantCategoryMeta(value).label;
}

export function formatVolunteerClassificationLabel(value: string | null | undefined): string {
  if (value === 'student') return 'Student';
  if (value === 'graduate') return 'Graduate / Non-student';
  return 'Pending graduation info';
}
