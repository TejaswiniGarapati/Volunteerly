import {
  getEducationClassificationDisplayLabel,
  type EducationClassification,
} from './graduationClassification.ts';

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
}

export const APPLICANT_CATEGORY_META: Record<ApplicantCategory, ApplicantCategoryMeta> = {
  students_only: {
    value: 'students_only',
    label: 'Students only',
    shortLabel: 'Students only',
    description: 'Only currently studying volunteers (classified as Student) may apply.',
  },
  non_students_only: {
    value: 'non_students_only',
    label: 'Non-students / Graduates only',
    shortLabel: 'Graduates / Non-students only',
    description: 'Only eligible non-student or graduated volunteers may apply.',
  },
  both: {
    value: 'both',
    label: 'Both students and non-students',
    shortLabel: 'Students & Non-students',
    description: 'Open to both currently studying students and graduated / non-student volunteers.',
  },
};

export function isValidApplicantCategory(value: unknown): value is ApplicantCategory {
  return (
    typeof value === 'string' &&
    (APPLICANT_CATEGORIES as readonly string[]).includes(value.trim())
  );
}

export function normalizeApplicantCategory(value: unknown): ApplicantCategory | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if ((APPLICANT_CATEGORIES as readonly string[]).includes(trimmed)) {
    return trimmed as ApplicantCategory;
  }
  return null;
}

export function formatApplicantCategoryLabel(
  category: ApplicantCategory | string | null | undefined
): string {
  if (isValidApplicantCategory(category)) {
    return APPLICANT_CATEGORY_META[category].label;
  }
  return APPLICANT_CATEGORY_META.both.label;
}

export function validateApplicantCategoryInput(
  raw: unknown,
  options: {required?: boolean} = {}
): {ok: true; category: ApplicantCategory | null} | {ok: false; error: string} {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (options.required) {
      return {
        ok: false,
        error:
          'Please select "Who can apply for this opportunity?" (Students only, Non-students / Graduates only, or Both students and non-students).',
      };
    }
    return {ok: true, category: null};
  }
  const normalized = normalizeApplicantCategory(raw);
  if (!normalized) {
    return {
      ok: false,
      error:
        'Invalid applicant category. Allowed values are students_only, non_students_only, or both.',
    };
  }
  return {ok: true, category: normalized};
}

/**
 * Resolves the effective applicant category for an event or programme.
 * Existing legacy records without an explicit applicantCategory safely default to 'both'
 * and are flagged with isLegacyDefaulted: true for NGO/Admin review.
 */
export function resolveEffectiveApplicantCategory(doc: {
  applicantCategory?: string | null;
  applicantCategoryDefaulted?: boolean | null;
}): {
  applicantCategory: ApplicantCategory;
  applicantCategoryLabel: string;
  isLegacyDefaulted: boolean;
} {
  const normalized = normalizeApplicantCategory(doc?.applicantCategory);
  if (!normalized) {
    return {
      applicantCategory: 'both',
      applicantCategoryLabel: APPLICANT_CATEGORY_META.both.label,
      isLegacyDefaulted: true,
    };
  }
  return {
    applicantCategory: normalized,
    applicantCategoryLabel: APPLICANT_CATEGORY_META[normalized].label,
    isLegacyDefaulted: Boolean(doc?.applicantCategoryDefaulted),
  };
}

export type EligibilityResultCode =
  | 'ELIGIBLE'
  | 'STUDENTS_ONLY'
  | 'NON_STUDENTS_ONLY'
  | 'GRADUATION_INFO_REQUIRED';

export interface ApplicantEligibilityEvaluation {
  eligible: boolean;
  code: EligibilityResultCode;
  applicantCategory: ApplicantCategory;
  applicantCategoryLabel: string;
  classification: EducationClassification;
  classificationLabel: string;
  reason: string;
}

/**
 * Authoritative server-side eligibility evaluator comparing an opportunity's
 * applicantCategory against a volunteer's server-computed educationClassification.
 * NEVER pass client-submitted classification into this function.
 */
export function evaluateApplicantEligibility(
  applicantCategoryRaw: string | null | undefined,
  classification: EducationClassification
): ApplicantEligibilityEvaluation {
  const {applicantCategory, applicantCategoryLabel} = resolveEffectiveApplicantCategory({
    applicantCategory: applicantCategoryRaw,
    applicantCategoryDefaulted: false,
  });
  const classificationLabel = getEducationClassificationDisplayLabel(classification);

  if (applicantCategory === 'both') {
    return {
      eligible: true,
      code: 'ELIGIBLE',
      applicantCategory,
      applicantCategoryLabel,
      classification,
      classificationLabel,
      reason: 'Open to both students and non-student / graduate volunteers.',
    };
  }

  if (classification === 'pending_graduation_info') {
    return {
      eligible: false,
      code: 'GRADUATION_INFO_REQUIRED',
      applicantCategory,
      applicantCategoryLabel,
      classification,
      classificationLabel,
      reason: `This opportunity is restricted to "${applicantCategoryLabel}". Please add your expected or completed graduation month and year in your Profile so Volunteerly can verify your eligibility.`,
    };
  }

  if (applicantCategory === 'students_only') {
    if (classification === 'student') {
      return {
        eligible: true,
        code: 'ELIGIBLE',
        applicantCategory,
        applicantCategoryLabel,
        classification,
        classificationLabel,
        reason: 'Eligible as a currently studying student volunteer.',
      };
    }
    return {
      eligible: false,
      code: 'STUDENTS_ONLY',
      applicantCategory,
      applicantCategoryLabel,
      classification,
      classificationLabel,
      reason:
        'This opportunity is open to Students only. Your account is currently classified as Graduate / Non-student based on your graduation date.',
    };
  }

  // applicantCategory === 'non_students_only'
  if (classification === 'graduate') {
    return {
      eligible: true,
      code: 'ELIGIBLE',
      applicantCategory,
      applicantCategoryLabel,
      classification,
      classificationLabel,
      reason: 'Eligible as a graduate / non-student volunteer.',
    };
  }

  return {
    eligible: false,
    code: 'NON_STUDENTS_ONLY',
    applicantCategory,
    applicantCategoryLabel,
    classification,
    classificationLabel,
    reason:
      'This opportunity is open to Non-students / Graduates only. Your account is currently classified as Student based on your graduation date.',
  };
}

/**
 * Normalizes NGO/Admin classification filter values supporting both canonical
 * keys and user-friendly aliases.
 */
export function normalizeClassificationFilter(
  raw: unknown
): 'student' | 'graduate' | 'pending_graduation_info' | null | 'invalid' {
  if (raw === undefined || raw === null) return null;
  const val = String(raw).trim().toLowerCase();
  if (!val || val === 'all') return null;
  if (val === 'student' || val === 'students') return 'student';
  if (val === 'graduate' || val === 'graduates' || val === 'non_student' || val === 'non_students') {
    return 'graduate';
  }
  if (val === 'pending_graduation_info' || val === 'pending') {
    return 'pending_graduation_info';
  }
  return 'invalid';
}
