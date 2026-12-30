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
