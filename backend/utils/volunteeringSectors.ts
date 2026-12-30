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

export const VOLUNTEERING_SECTOR_SET = new Set<string>(VOLUNTEERING_SECTORS);

export const OTHER_SECTOR_MIN_LENGTH = 3;
export const OTHER_SECTOR_MAX_LENGTH = 160;

export function isValidVolunteeringSector(value: unknown): value is VolunteeringSector {
  return typeof value === 'string' && VOLUNTEERING_SECTOR_SET.has(value.trim());
}

export function normalizeVolunteeringSector(value: unknown): VolunteeringSector | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Exact match (case-sensitive canonical) or case-insensitive fallback strictly against the 11 values
  if (VOLUNTEERING_SECTOR_SET.has(trimmed)) {
    return trimmed as VolunteeringSector;
  }
  const lower = trimmed.toLowerCase();
  const matched = VOLUNTEERING_SECTORS.find((sector) => sector.toLowerCase() === lower);
  return matched ?? null;
}

export interface EventSectorValidationResult {
  ok: boolean;
  sector: VolunteeringSector | null;
  sectorOtherDescription: string | null;
  error?: string;
}

/**
 * Validates an NGO event's Volunteering Sector against the canonical 11-sector list.
 * Rejects arbitrary free-text values and requires a short description when sector === 'Other'.
 */
export function validateEventSectorInput(
  rawSector: unknown,
  rawOtherDescription: unknown,
  options: { required?: boolean } = {}
): EventSectorValidationResult {
  const isEmpty =
    rawSector === undefined ||
    rawSector === null ||
    (typeof rawSector === 'string' && rawSector.trim() === '');

  if (isEmpty) {
    if (options.required) {
      return {
        ok: false,
        sector: null,
        sectorOtherDescription: null,
        error: 'Please select a Volunteering Sector from the predefined list before publishing.',
      };
    }
    return {
      ok: true,
      sector: null,
      sectorOtherDescription: null,
    };
  }

  const normalized = normalizeVolunteeringSector(rawSector);
  if (!normalized) {
    return {
      ok: false,
      sector: null,
      sectorOtherDescription: null,
      error: `Invalid volunteering sector. Please select one of: ${VOLUNTEERING_SECTORS.join(', ')}.`,
    };
  }

  if (normalized === 'Other') {
    const desc =
      typeof rawOtherDescription === 'string' ? rawOtherDescription.trim().replace(/\s+/g, ' ') : '';
    if (desc.length < OTHER_SECTOR_MIN_LENGTH) {
      return {
        ok: false,
        sector: null,
        sectorOtherDescription: null,
        error: 'Please provide a brief description (at least 3 characters) when selecting "Other" as the Volunteering Sector.',
      };
    }
    if (desc.length > OTHER_SECTOR_MAX_LENGTH) {
      return {
        ok: false,
        sector: null,
        sectorOtherDescription: null,
        error: `Other sector description must be ${OTHER_SECTOR_MAX_LENGTH} characters or fewer.`,
      };
    }
    return {
      ok: true,
      sector: normalized,
      sectorOtherDescription: desc,
    };
  }

  return {
    ok: true,
    sector: normalized,
    sectorOtherDescription: null,
  };
}

export interface StudentInterestsValidationResult {
  ok: boolean;
  interests: VolunteeringSector[];
  error?: string;
}

/**
 * Validates a student's multi-select Volunteering Interests against the canonical 11-sector list.
 * Deduplicates while preserving canonical order. Empty array is valid (no assumed interests).
 */
export function validateStudentInterestsInput(rawInterests: unknown): StudentInterestsValidationResult {
  if (rawInterests === undefined || rawInterests === null) {
    return { ok: true, interests: [] };
  }
  if (!Array.isArray(rawInterests)) {
    return {
      ok: false,
      interests: [],
      error: 'Volunteering interests must be provided as a list of predefined sectors.',
    };
  }
  if (rawInterests.length > VOLUNTEERING_SECTORS.length * 2) {
    return {
      ok: false,
      interests: [],
      error: 'Too many volunteering interests provided.',
    };
  }

  const seen = new Set<VolunteeringSector>();
  const invalid: string[] = [];

  for (const item of rawInterests) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const normalized = normalizeVolunteeringSector(item);
    if (!normalized) {
      invalid.push(item.trim());
    } else {
      seen.add(normalized);
    }
  }

  if (invalid.length > 0) {
    return {
      ok: false,
      interests: [],
      error: `Invalid volunteering interest(s): ${invalid.join(', ')}. Please choose only from the predefined sectors.`,
    };
  }

  const ordered = VOLUNTEERING_SECTORS.filter((sector) => seen.has(sector));
  return { ok: true, interests: ordered };
}

export function formatEventSectorDisplay(
  sector: string | null | undefined,
  sectorOtherDescription?: string | null
): string {
  if (!sector) return 'Requires Classification';
  if (sector === 'Other' && sectorOtherDescription && sectorOtherDescription.trim()) {
    return `Other (${sectorOtherDescription.trim()})`;
  }
  return sector;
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
  'beginner',
  'some_experience',
  'experienced',
] as const;
export type TeachingExperienceLevel = (typeof TEACHING_EXPERIENCE_LEVELS)[number];

export const TEACHING_EXPERIENCE_LABELS: Record<TeachingExperienceLevel, string> = {
  beginner: 'Beginner / No formal experience',
  some_experience: 'Some experience',
  experienced: 'Experienced',
};

export const TEACHING_LANGUAGES = [
  'English',
  'Telugu',
  'Hindi',
  'Other',
] as const;
export type TeachingLanguage = (typeof TEACHING_LANGUAGES)[number];

export interface TeachingPreferencesInput {
  subjects: TeachingSubject[];
  otherSubjectDescription: string;
  classGroups: TeachingClassGroup[];
  experienceLevel: TeachingExperienceLevel | null;
  preferredLanguages: TeachingLanguage[];
  otherLanguageDescription: string;
  additionalDetails: string;
  selfDeclared: boolean;
}

function normalizeCanonicalList<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  label: string
): {ok: true; values: T[]} | {ok: false; error: string} {
  if (raw === undefined || raw === null) {
    return {ok: true, values: []};
  }
  if (!Array.isArray(raw)) {
    return {ok: false, error: `${label} must be provided as a list.`};
  }
  const map = new Map<string, T>(allowed.map((a) => [a.toLowerCase(), a]));
  // Accept hyphen/en-dash variants for class groups gracefully
  const seen = new Set<T>();
  const invalid: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const key = item.trim().toLowerCase().replace(/-/g, '–');
    const matched = map.get(item.trim().toLowerCase()) || map.get(key);
    if (!matched) {
      invalid.push(item.trim());
    } else {
      seen.add(matched);
    }
  }
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `Invalid ${label}: ${invalid.join(', ')}. Choose only from the predefined options.`,
    };
  }
  return {
    ok: true,
    values: allowed.filter((item) => seen.has(item)),
  };
}

export interface StudentMandatorySectorsResult {
  ok: boolean;
  interests: VolunteeringSector[];
  sectorOtherDescription: string | null;
  error?: string;
}

/**
 * Validates mandatory student sector selection (1–4 predefined sectors) plus optional Other description.
 * Rejects arbitrary free text, enforces min/max strictly on the backend.
 */
export function validateMandatoryStudentSectorsInput(
  rawInterests: unknown,
  rawOtherDescription: unknown,
  options: {required?: boolean} = {required: true}
): StudentMandatorySectorsResult {
  const base = validateStudentInterestsInput(rawInterests);
  if (!base.ok) {
    return {ok: false, interests: [], sectorOtherDescription: null, error: base.error};
  }

  const count = base.interests.length;
  if (options.required !== false && count < STUDENT_SECTOR_MIN) {
    return {
      ok: false,
      interests: [],
      sectorOtherDescription: null,
      error: `Please select at least ${STUDENT_SECTOR_MIN} volunteering sector (up to ${STUDENT_SECTOR_MAX}).`,
    };
  }

  if (count > STUDENT_SECTOR_MAX) {
    return {
      ok: false,
      interests: [],
      sectorOtherDescription: null,
      error: `You can select a maximum of ${STUDENT_SECTOR_MAX} volunteering sectors.`,
    };
  }

  if (base.interests.includes('Other')) {
    const desc =
      typeof rawOtherDescription === 'string'
        ? rawOtherDescription.trim().replace(/\s+/g, ' ')
        : '';
    if (desc.length < OTHER_SECTOR_MIN_LENGTH) {
      return {
        ok: false,
        interests: [],
        sectorOtherDescription: null,
        error: 'Please provide a brief description (at least 3 characters) when selecting "Other" as a sector.',
      };
    }
    if (desc.length > OTHER_SECTOR_MAX_LENGTH) {
      return {
        ok: false,
        interests: [],
        sectorOtherDescription: null,
        error: `Other sector description must be ${OTHER_SECTOR_MAX_LENGTH} characters or fewer.`,
      };
    }
    return {ok: true, interests: base.interests, sectorOtherDescription: desc};
  }

  return {ok: true, interests: base.interests, sectorOtherDescription: null};
}

/**
 * Validates Education-specific teaching preferences.
 * When `required === true` (i.e. Education sector is selected), subjects, classGroups,
 * experienceLevel, and preferredLanguages are mandatory.
 * Beginners are always accepted (never rejected).
 */
export function validateTeachingPreferencesInput(
  raw: unknown,
  options: {required: boolean}
): {ok: true; value: TeachingPreferencesInput} | {ok: false; error: string} {
  const empty: TeachingPreferencesInput = {
    subjects: [],
    otherSubjectDescription: '',
    classGroups: [],
    experienceLevel: null,
    preferredLanguages: [],
    otherLanguageDescription: '',
    additionalDetails: '',
    selfDeclared: true,
  };

  if (raw === undefined || raw === null || raw === '') {
    if (options.required) {
      return {
        ok: false,
        error:
          'Teaching preferences (subjects, class groups, experience level, and preferred languages) are required when Education is selected.',
      };
    }
    return {ok: true, value: empty};
  }

  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {ok: false, error: 'Teaching preferences must be an object.'};
  }

  const obj = raw as Record<string, unknown>;

  const subjCheck = normalizeCanonicalList(obj.subjects, TEACHING_SUBJECTS, 'teaching subjects');
  if (!subjCheck.ok) return subjCheck;

  const classCheck = normalizeCanonicalList(
    obj.classGroups,
    TEACHING_CLASS_GROUPS,
    'class or age groups'
  );
  if (!classCheck.ok) return classCheck;

  const langCheck = normalizeCanonicalList(
    obj.preferredLanguages,
    TEACHING_LANGUAGES,
    'preferred teaching languages'
  );
  if (!langCheck.ok) return langCheck;

  let experienceLevel: TeachingExperienceLevel | null = null;
  if (
    typeof obj.experienceLevel === 'string' &&
    obj.experienceLevel.trim() !== ''
  ) {
    const normalizedExp = obj.experienceLevel.trim().toLowerCase();
    const matchedExp = TEACHING_EXPERIENCE_LEVELS.find((lvl) => lvl === normalizedExp);
    if (!matchedExp) {
      return {
        ok: false,
        error:
          'Invalid teaching experience level. Choose beginner, some_experience, or experienced.',
      };
    }
    experienceLevel = matchedExp;
  }

  const otherSubjectDescription =
    typeof obj.otherSubjectDescription === 'string'
      ? obj.otherSubjectDescription.trim().replace(/\s+/g, ' ').slice(0, 160)
      : '';
  const otherLanguageDescription =
    typeof obj.otherLanguageDescription === 'string'
      ? obj.otherLanguageDescription.trim().replace(/\s+/g, ' ').slice(0, 120)
      : '';
  const additionalDetails =
    typeof obj.additionalDetails === 'string'
      ? obj.additionalDetails.trim().slice(0, 1000)
      : '';

  if (options.required) {
    if (subjCheck.values.length === 0) {
      return {ok: false, error: 'Please select at least one subject you can teach.'};
    }
    if (subjCheck.values.includes('Other') && otherSubjectDescription.length < 2) {
      return {
        ok: false,
        error: 'Please describe the "Other" subject you can teach.',
      };
    }
    if (classCheck.values.length === 0) {
      return {
        ok: false,
        error: 'Please select at least one class or age group you can teach.',
      };
    }
    if (!experienceLevel) {
      return {
        ok: false,
        error: 'Please select your teaching experience level (beginners are welcome).',
      };
    }
    if (langCheck.values.length === 0) {
      return {
        ok: false,
        error: 'Please select at least one preferred teaching language.',
      };
    }
    if (langCheck.values.includes('Other') && otherLanguageDescription.length < 2) {
      return {
        ok: false,
        error: 'Please specify the "Other" teaching language.',
      };
    }
  } else {
    if (subjCheck.values.includes('Other') && otherSubjectDescription.length < 2) {
      return {ok: false, error: 'Please describe the "Other" subject you specified.'};
    }
    if (langCheck.values.includes('Other') && otherLanguageDescription.length < 2) {
      return {ok: false, error: 'Please specify the "Other" teaching language.'};
    }
  }

  return {
    ok: true,
    value: {
      subjects: subjCheck.values,
      otherSubjectDescription: subjCheck.values.includes('Other') ? otherSubjectDescription : '',
      classGroups: classCheck.values,
      experienceLevel,
      preferredLanguages: langCheck.values,
      otherLanguageDescription: langCheck.values.includes('Other') ? otherLanguageDescription : '',
      additionalDetails,
      selfDeclared: true,
    },
  };
}

