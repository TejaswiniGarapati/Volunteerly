import {env} from '../config/env.ts';
import type {INgoProfile} from '../models/NgoProfile.ts';
import type {
  IOfficialFieldComparison,
  IOfficialQueryDetails,
  IOfficialRetrievedRecord,
  VerificationResult,
} from '../models/VerificationLog.ts';
import {
  buildMatchSummary,
  mapStandardStatusToLegacyResult,
  sanitizeErrorDetails,
  type NgoVerificationInput,
  type RegistryVerificationAdapter,
  type StandardVerificationResult,
  type StandardVerificationStatus,
} from './verification/types.ts';

export const MCA_DATASET_SOURCE_LABEL =
  'MCA Company Master Data (data.gov.in — Official Periodically Updated Dataset, NOT a live MCA portal query)';

export const NGO_DARPAN_UNAVAILABLE_MESSAGE =
  'Automatic verification unavailable – authorized access required';

export const AP_REGISTRY_UNAVAILABLE_MESSAGE =
  'Automatic verification unavailable – authorized access required';

const INDIAN_CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;

const STATE_CODE_MAP: Record<string, string> = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CH: 'Chandigarh',
  CG: 'Chhattisgarh',
  CT: 'Chhattisgarh',
  DD: 'Daman and Diu',
  DL: 'Delhi',
  DN: 'Dadra and Nagar Haveli',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  LD: 'Lakshadweep',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OD: 'Odisha',
  OR: 'Odisha',
  PB: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TG: 'Telangana',
  TS: 'Telangana',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  UK: 'Uttarakhand',
  UL: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  UR: 'Uttarakhand',
  WB: 'West Bengal',
};

const ROC_STATE_HINTS: Array<[RegExp, string]> = [
  [/DELHI/i, 'Delhi'],
  [/MUMBAI|PUNE/i, 'Maharashtra'],
  [/BANGALORE|BENGALURU/i, 'Karnataka'],
  [/HYDERABAD/i, 'Telangana'],
  [/VIJAYAWADA|ANDHRA/i, 'Andhra Pradesh'],
  [/CHENNAI|COIMBATORE/i, 'Tamil Nadu'],
  [/KOLKATA/i, 'West Bengal'],
  [/AHMEDABAD/i, 'Gujarat'],
  [/JAIPUR/i, 'Rajasthan'],
  [/CHANDIGARH/i, 'Chandigarh'],
  [/KANPUR|LUCKNOW/i, 'Uttar Pradesh'],
  [/ERNAKULAM|KERALA/i, 'Kerala'],
  [/CUTTACK|ORISSA|ODISHA/i, 'Odisha'],
  [/PATNA/i, 'Bihar'],
  [/GWALIOR|INDORE/i, 'Madhya Pradesh'],
  [/GUWAHATI|SHILLONG/i, 'Assam'],
  [/RANCHI/i, 'Jharkhand'],
  [/BILASPUR/i, 'Chhattisgarh'],
  [/DEHRADUN/i, 'Uttarakhand'],
  [/GOA/i, 'Goa'],
  [/JAMMU/i, 'Jammu and Kashmir'],
  [/HIMACHAL/i, 'Himachal Pradesh'],
  [/PONDICHERRY|PUDUCHERRY/i, 'Puducherry'],
];

const cachedCinFilterKeys = new Map<string, string>();

export function normalizeCin(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidIndianCin(cin: string): boolean {
  return INDIAN_CIN_REGEX.test(normalizeCin(cin));
}

function readRecordField(
  record: Record<string, unknown>,
  candidates: string[]
): string {
  const keys = Object.keys(record);
  for (const candidate of candidates) {
    if (candidate in record && record[candidate] !== null && record[candidate] !== undefined) {
      const val = String(record[candidate]).trim();
      if (val && val.toUpperCase() !== 'NA') return val;
    }
    const lowerCandidate = candidate.toLowerCase();
    const matchedKey = keys.find((k) => k.toLowerCase() === lowerCandidate);
    if (matchedKey && record[matchedKey] !== null && record[matchedKey] !== undefined) {
      const val = String(record[matchedKey]).trim();
      if (val && val.toUpperCase() !== 'NA') return val;
    }
  }
  return '';
}

function inferStateFromRecord(
  rawState: string,
  rocCode: string,
  cin: string
): string {
  const cleaned = rawState.trim();
  if (cleaned) {
    const upper = cleaned.toUpperCase();
    if (STATE_CODE_MAP[upper]) return STATE_CODE_MAP[upper];
    for (const [pattern, stateName] of ROC_STATE_HINTS) {
      if (pattern.test(cleaned)) return stateName;
    }
    return cleaned;
  }

  for (const [pattern, stateName] of ROC_STATE_HINTS) {
    if (pattern.test(rocCode)) return stateName;
  }

  const cinStateCode = normalizeCin(cin).slice(6, 8);
  if (STATE_CODE_MAP[cinStateCode]) {
    return STATE_CODE_MAP[cinStateCode];
  }

  return '';
}

function normalizeStateName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (STATE_CODE_MAP[upper]) return STATE_CODE_MAP[upper].toLowerCase();
  return trimmed
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCompanyName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\bprivate\b/g, 'pvt')
    .replace(/\blimited\b/g, 'ltd')
    .replace(/\bsection[\s-]*8\b/g, 'sec8')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDateToIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';

  // YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    return `${dmyMatch[3]}-${month}-${day}`;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return trimmed;
}

function tokenizeAddress(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3);
}

function sanitizeRawRecord(record: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (/key|token|secret|password/i.test(k)) continue;
    safe[k] = v;
  }
  return safe;
}

export function extractMcaRecordFields(
  rawRecord: Record<string, unknown>
): IOfficialRetrievedRecord {
  const cin = normalizeCin(
    readRecordField(rawRecord, [
      'CIN',
      'cin',
      'corporate_identification_number',
      'CorporateIdentificationNumber',
    ])
  );
  const companyName = readRecordField(rawRecord, [
    'CompanyName',
    'company_name',
    'Company_Name',
    'name',
  ]);
  const companyStatus = readRecordField(rawRecord, [
    'CompanyStatus',
    'company_status',
    'Company_Status',
    'status',
  ]);
  const companyCategory = readRecordField(rawRecord, [
    'CompanyCategory',
    'company_category',
    'category',
  ]);
  const companySubCategory = readRecordField(rawRecord, [
    'CompanySubCategory',
    'company_sub_category',
    'sub_category',
  ]);
  const companyClass = readRecordField(rawRecord, [
    'CompanyClass',
    'company_class',
    'class',
  ]);
  const incorporationDateRaw = readRecordField(rawRecord, [
    'CompanyRegistrationdate_date',
    'date_of_registration',
    'company_registration_date',
    'DateOfIncorporation',
    'incorporation_date',
  ]);
  const rocCode = readRecordField(rawRecord, [
    'CompanyROCcode',
    'roc',
    'registrar_of_companies',
    'roc_code',
  ]);
  const rawState = readRecordField(rawRecord, [
    'CompanyStateCode',
    'state',
    'registered_state',
    'State',
  ]);
  const registeredOfficeAddress = readRecordField(rawRecord, [
    'Registered_Office_Address',
    'registered_office_address',
    'RegisteredOfficeAddress',
    'address',
  ]);
  const industrialClassification = readRecordField(rawRecord, [
    'CompanyIndustrialClassification',
    'principal_business_activity_as_per_cin',
    'nic_code',
  ]);

  return {
    cin,
    companyName,
    companyStatus,
    companyCategory,
    companySubCategory,
    companyClass,
    incorporationDate: normalizeDateToIso(incorporationDateRaw),
    registeredState: inferStateFromRecord(rawState, rocCode, cin),
    registeredOfficeAddress,
    rocCode,
    industrialClassification,
    rawFields: sanitizeRawRecord(rawRecord),
  };
}

export function compareNgoWithMcaRecord(
  ngo: Pick<
    INgoProfile,
    | 'organizationName'
    | 'registrationNumber'
    | 'organizationType'
    | 'city'
    | 'state'
    | 'incorporationDate'
    | 'address'
  >,
  gov: IOfficialRetrievedRecord
): {
  comparisons: IOfficialFieldComparison[];
  queryStatus: 'matched' | 'partial_mismatch' | 'mismatch';
  verificationResult: VerificationResult;
  summaryMessage: string;
} {
  const comparisons: IOfficialFieldComparison[] = [];
  const submittedCin = normalizeCin(ngo.registrationNumber);

  // 1. CIN
  const cinMatched = Boolean(gov.cin && submittedCin === gov.cin);
  comparisons.push({
    field: 'cin',
    label: 'CIN',
    submittedValue: submittedCin,
    retrievedValue: gov.cin || 'Not returned',
    status: cinMatched ? 'match' : 'mismatch',
    notes: cinMatched
      ? 'Submitted CIN exactly matches the official MCA dataset record.'
      : 'Retrieved CIN does not match the NGO-submitted registration number.',
  });

  // 2. Company Name
  const normSubName = normalizeCompanyName(ngo.organizationName);
  const normGovName = normalizeCompanyName(gov.companyName);
  let nameStatus: IOfficialFieldComparison['status'] = 'mismatch';
  let nameNotes = 'Company name differs from the official MCA dataset record.';
  if (!gov.companyName) {
    nameStatus = 'not_provided';
    nameNotes = 'Dataset record did not include a company name.';
  } else if (normSubName === normGovName) {
    nameStatus = 'match';
    nameNotes = 'Normalized legal company name matches the official MCA record.';
  } else if (
    normSubName &&
    normGovName &&
    (normSubName.includes(normGovName) || normGovName.includes(normSubName))
  ) {
    nameStatus = 'partial_match';
    nameNotes = 'Submitted organization name partially overlaps the official MCA legal name.';
  }
  comparisons.push({
    field: 'companyName',
    label: 'Company Name',
    submittedValue: ngo.organizationName,
    retrievedValue: gov.companyName || 'Not returned',
    status: nameStatus,
    notes: nameNotes,
  });

  // 3. Company Status
  const isStatusActive = /^active\b/i.test(gov.companyStatus);
  comparisons.push({
    field: 'companyStatus',
    label: 'Company Status',
    submittedValue: 'Active registration required',
    retrievedValue: gov.companyStatus || 'Not returned',
    status: !gov.companyStatus
      ? 'not_provided'
      : isStatusActive
        ? 'match'
        : 'mismatch',
    notes: isStatusActive
      ? 'Official MCA status is Active.'
      : gov.companyStatus
        ? `Company status is "${gov.companyStatus}" (must be Active for approval).`
        : 'Dataset record did not include CompanyStatus.',
  });

  // 4. Company Category & Sub-Category
  const govCatCombined = [gov.companyCategory, gov.companySubCategory, gov.companyClass]
    .filter(Boolean)
    .join(' · ');
  const isNplInCin = submittedCin.length === 21 && submittedCin.slice(12, 15) === 'NPL';
  const catText = `${gov.companyCategory} ${gov.companySubCategory} ${gov.companyClass}`.toLowerCase();
  const isSection8Indicator =
    isNplInCin ||
    /non[-\s]?profit|section\s*8|guarantee|charitable/i.test(catText);
  comparisons.push({
    field: 'companyCategory',
    label: 'Company Category & Sub-Category',
    submittedValue: ngo.organizationType,
    retrievedValue: govCatCombined || 'Not returned',
    status:
      ngo.organizationType === 'Section 8 Company'
        ? isSection8Indicator
          ? 'match'
          : govCatCombined
            ? 'partial_match'
            : 'not_provided'
        : 'info_only',
    notes:
      ngo.organizationType === 'Section 8 Company'
        ? isSection8Indicator
          ? 'CIN/category metadata is consistent with Section 8 (NPL / non-profit) registration.'
          : 'Review category/sub-category and uploaded Certificate of Incorporation to confirm Section 8 status.'
        : 'Official corporate category metadata retrieved.',
  });

  // 5. Incorporation Date
  const submittedDateNorm = normalizeDateToIso(ngo.incorporationDate || '');
  let dateStatus: IOfficialFieldComparison['status'] = 'not_provided';
  let dateNotes = 'Incorporation date was not provided at registration; official date retrieved.';
  if (!gov.incorporationDate) {
    dateStatus = 'not_provided';
    dateNotes = 'Dataset record did not include an incorporation date.';
  } else if (submittedDateNorm) {
    if (submittedDateNorm === gov.incorporationDate) {
      dateStatus = 'match';
      dateNotes = 'Incorporation date matches official MCA registration date.';
    } else {
      dateStatus = 'mismatch';
      dateNotes = `Submitted date (${submittedDateNorm}) differs from official MCA date (${gov.incorporationDate}).`;
    }
  }
  comparisons.push({
    field: 'incorporationDate',
    label: 'Incorporation Date',
    submittedValue: ngo.incorporationDate || 'Not provided by applicant',
    retrievedValue: gov.incorporationDate || 'Not returned',
    status: dateStatus,
    notes: dateNotes,
  });

  // 6. Registered State
  const submittedStateNorm = normalizeStateName(ngo.state || '');
  const govStateNorm = normalizeStateName(gov.registeredState);
  const addressAndCityLower = `${ngo.city} ${ngo.address}`.toLowerCase();
  let stateStatus: IOfficialFieldComparison['status'] = 'not_provided';
  let stateNotes = 'Registered state was not separately provided; check address below.';
  if (!govStateNorm) {
    stateStatus = 'not_provided';
    stateNotes = 'Official state could not be determined from the dataset record.';
  } else if (submittedStateNorm) {
    if (
      submittedStateNorm === govStateNorm ||
      submittedStateNorm.includes(govStateNorm) ||
      govStateNorm.includes(submittedStateNorm)
    ) {
      stateStatus = 'match';
      stateNotes = 'Registered state matches the official MCA state/RoC record.';
    } else {
      stateStatus = 'mismatch';
      stateNotes = `Submitted state (${ngo.state}) differs from official MCA state (${gov.registeredState}).`;
    }
  } else if (addressAndCityLower.includes(govStateNorm)) {
    stateStatus = 'partial_match';
    stateNotes = `Official state (${gov.registeredState}) appears inside the submitted NGO address/city.`;
  }
  comparisons.push({
    field: 'registeredState',
    label: 'Registered State',
    submittedValue: ngo.state || `${ngo.city} (state field omitted)`,
    retrievedValue: gov.registeredState || 'Not returned',
    status: stateStatus,
    notes: stateNotes,
  });

  // 7. Registered Office Address
  let addressStatus: IOfficialFieldComparison['status'] = 'not_provided';
  let addressNotes = 'Registered office address not included in this dataset entry.';
  const submittedFullAddr = [ngo.address, ngo.city, ngo.state].filter(Boolean).join(', ');
  if (gov.registeredOfficeAddress) {
    const subTokens = tokenizeAddress(submittedFullAddr);
    const govTokens = new Set(tokenizeAddress(gov.registeredOfficeAddress));
    const overlap = subTokens.filter((t) => govTokens.has(t));
    const overlapRatio = subTokens.length > 0 ? overlap.length / subTokens.length : 0;

    if (overlapRatio >= 0.65) {
      addressStatus = 'match';
      addressNotes = 'Registered office address closely matches the official MCA address.';
    } else if (overlapRatio >= 0.3 || overlap.length >= 2) {
      addressStatus = 'partial_match';
      addressNotes = 'Registered office address partially overlaps official MCA address.';
    } else {
      addressStatus = 'mismatch';
      addressNotes = 'Submitted address differs significantly from the official MCA registered office address.';
    }
  }
  comparisons.push({
    field: 'registeredOfficeAddress',
    label: 'Registered Office Address',
    submittedValue: submittedFullAddr,
    retrievedValue: gov.registeredOfficeAddress || 'Not returned by dataset',
    status: addressStatus,
    notes: addressNotes,
  });

  const hasHardMismatch =
    !cinMatched ||
    nameStatus === 'mismatch' ||
    !isStatusActive ||
    dateStatus === 'mismatch' ||
    stateStatus === 'mismatch';

  const hasPartialOrAddressIssue =
    nameStatus === 'partial_match' ||
    addressStatus === 'mismatch' ||
    addressStatus === 'partial_match';

  if (hasHardMismatch) {
    return {
      comparisons,
      queryStatus: 'mismatch',
      verificationResult: 'discrepancy_found',
      summaryMessage:
        'Official MCA dataset record retrieved, but one or more critical fields (CIN, Company Name, Status, Date, or State) do not match.',
    };
  }

  if (hasPartialOrAddressIssue) {
    return {
      comparisons,
      queryStatus: 'partial_mismatch',
      verificationResult: 'discrepancy_found',
      summaryMessage:
        'Official MCA dataset record retrieved with partial match differences (e.g., legal name wording or registered office address). Administrator review required before approval.',
    };
  }

  return {
    comparisons,
    queryStatus: 'matched',
    verificationResult: 'verified',
    summaryMessage:
      'Section 8 CIN matched an Active company record in the official data.gov.in MCA Company Master Data dataset.',
  };
}

async function discoverCinFilterKey(
  resourceId: string,
  apiKey: string
): Promise<{
  ok: true;
  filterKey: string;
  httpStatus: number;
  datasetTitle: string;
  datasetUpdatedAt: string;
} | {
  ok: false;
  queryStatus: 'auth_failed' | 'rate_limited' | 'source_unavailable';
  httpStatus: number | null;
  message: string;
}> {
  const cached = cachedCinFilterKeys.get(resourceId);
  if (cached) {
    return {
      ok: true,
      filterKey: cached,
      httpStatus: 200,
      datasetTitle: '',
      datasetUpdatedAt: '',
    };
  }

  const probeUrl = new URL(
    `https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}`
  );
  probeUrl.searchParams.set('api-key', apiKey);
  probeUrl.searchParams.set('format', 'json');
  probeUrl.searchParams.set('limit', '1');

  const res = await fetchSafeDataGovIn(probeUrl);
  if (!res.ok) return res;

  const fields = Array.isArray(res.body.field)
    ? (res.body.field as Array<{id?: string; name?: string}>)
    : [];
  const sampleRecord =
    Array.isArray(res.body.records) && res.body.records[0] && typeof res.body.records[0] === 'object'
      ? (res.body.records[0] as Record<string, unknown>)
      : null;

  let detectedKey = 'CIN';
  const fieldIds = fields.map((f) => f.id || '').filter(Boolean);
  const recordKeys = sampleRecord ? Object.keys(sampleRecord) : [];
  const allKeys = [...fieldIds, ...recordKeys];

  const exactMatch = allKeys.find((k) =>
    /^(cin|corporate_identification_number)$/i.test(k)
  );
  if (exactMatch) {
    detectedKey = exactMatch;
  }

  cachedCinFilterKeys.set(resourceId, detectedKey);
  return {
    ok: true,
    filterKey: detectedKey,
    httpStatus: res.httpStatus,
    datasetTitle: typeof res.body.title === 'string' ? res.body.title : '',
    datasetUpdatedAt:
      typeof res.body.updated_date === 'string'
        ? res.body.updated_date
        : typeof res.body.updated === 'string'
          ? res.body.updated
          : '',
  };
}

async function fetchSafeDataGovIn(url: URL): Promise<
  | {ok: true; httpStatus: number; body: Record<string, unknown>}
  | {
      ok: false;
      queryStatus: 'auth_failed' | 'rate_limited' | 'source_unavailable';
      httpStatus: number | null;
      message: string;
    }
> {
  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(12000),
    });

    const httpStatus = response.status;
    const rawText = await response.text();

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (httpStatus === 401 || httpStatus === 403) {
      return {
        ok: false,
        queryStatus: 'auth_failed',
        httpStatus,
        message: `data.gov.in API authentication failed (HTTP ${httpStatus}). Verify DATA_GOV_IN_API_KEY in server secrets.`,
      };
    }

    if (httpStatus === 429) {
      return {
        ok: false,
        queryStatus: 'rate_limited',
        httpStatus,
        message:
          'data.gov.in API rate limit exceeded (HTTP 429). Retry official verification shortly.',
      };
    }

    if (!response.ok || !parsed || typeof parsed !== 'object') {
      return {
        ok: false,
        queryStatus: 'source_unavailable',
        httpStatus,
        message: `Official data.gov.in MCA API returned HTTP ${httpStatus} or an invalid non-JSON response.`,
      };
    }

    const body = parsed as Record<string, unknown>;
    if (body.status === 'error') {
      const apiMsg = typeof body.message === 'string' ? body.message : 'API error';
      const isAuthErr = /key|auth|unauthorized|invalid.*api/i.test(apiMsg);
      return {
        ok: false,
        queryStatus: isAuthErr ? 'auth_failed' : 'source_unavailable',
        httpStatus,
        message: `data.gov.in API error: ${apiMsg}`,
      };
    }

    return {ok: true, httpStatus, body};
  } catch (err) {
    const e = err as Error & {cause?: {code?: string; message?: string}};
    const detail = e?.cause?.code
      ? `${e.cause.code} (${e.cause.message || e.message})`
      : e?.message || 'Network request failed';
    return {
      ok: false,
      queryStatus: 'source_unavailable',
      httpStatus: null,
      message: `Unable to reach official data.gov.in MCA dataset API: ${detail}.`,
    };
  }
}

export interface McaVerificationRunResult {
  retrievedAt: Date;
  verificationSource: 'MCA (data.gov.in Dataset)';
  sourceLabel: string;
  verificationResult: VerificationResult;
  officialQuery: IOfficialQueryDetails;
  adminRemarks: string;
  referenceDetails: string;
}

export async function verifySection8NgoWithMca(params: {
  ngo: Pick<
    INgoProfile,
    | 'organizationName'
    | 'registrationNumber'
    | 'organizationType'
    | 'city'
    | 'state'
    | 'incorporationDate'
    | 'address'
  >;
  cinOverride?: string;
}): Promise<McaVerificationRunResult> {
  const retrievedAt = new Date();
  const targetCin = normalizeCin(params.cinOverride || params.ngo.registrationNumber);
  const resourceId = env.dataGovIn.mcaResourceId;
  const apiKey = env.dataGovIn.apiKey;

  if (!isValidIndianCin(targetCin)) {
    return {
      retrievedAt,
      verificationSource: 'MCA (data.gov.in Dataset)',
      sourceLabel: MCA_DATASET_SOURCE_LABEL,
      verificationResult: 'discrepancy_found',
      referenceDetails: `Invalid CIN format: ${targetCin}`,
      adminRemarks:
        'Submitted registration identifier is not a valid 21-character Indian CIN (expected format e.g. U85100DL2020NPL123456).',
      officialQuery: {
        queryStatus: 'invalid_cin',
        httpStatus: null,
        resourceId: resourceId || '',
        datasetTitle: 'MCA Company Master Data (data.gov.in)',
        datasetUpdatedAt: '',
        message:
          'Invalid 21-character Indian CIN format. Query to official data.gov.in API skipped.',
        retrievedRecord: null,
        comparisons: [],
      },
    };
  }

  if (!apiKey || !resourceId) {
    const missing: string[] = [];
    if (!apiKey) missing.push('DATA_GOV_IN_API_KEY');
    if (!resourceId) missing.push('DATA_GOV_IN_MCA_RESOURCE_ID');

    return {
      retrievedAt,
      verificationSource: 'MCA (data.gov.in Dataset)',
      sourceLabel: MCA_DATASET_SOURCE_LABEL,
      verificationResult: 'source_unavailable',
      referenceDetails: `CIN ${targetCin} — server credentials incomplete`,
      adminRemarks: `Automatic MCA dataset lookup could not run: missing server environment variable(s): ${missing.join(', ')}.`,
      officialQuery: {
        queryStatus: 'not_configured',
        httpStatus: null,
        resourceId: resourceId || '',
        datasetTitle: 'MCA Company Master Data (data.gov.in)',
        datasetUpdatedAt: '',
        message: `Missing server environment configuration: ${missing.join(', ')}.`,
        retrievedRecord: null,
        comparisons: [],
      },
    };
  }

  const schemaProbe = await discoverCinFilterKey(resourceId, apiKey);
  if (!schemaProbe.ok) {
    return {
      retrievedAt,
      verificationSource: 'MCA (data.gov.in Dataset)',
      sourceLabel: MCA_DATASET_SOURCE_LABEL,
      verificationResult: 'source_unavailable',
      referenceDetails: `CIN ${targetCin} — resource ${resourceId}`,
      adminRemarks: `${schemaProbe.message} Account was NOT marked verified.`,
      officialQuery: {
        queryStatus: schemaProbe.queryStatus,
        httpStatus: schemaProbe.httpStatus,
        resourceId,
        datasetTitle: 'MCA Company Master Data (data.gov.in)',
        datasetUpdatedAt: '',
        message: schemaProbe.message,
        retrievedRecord: null,
        comparisons: [],
      },
    };
  }

  const queryUrl = new URL(
    `https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}`
  );
  queryUrl.searchParams.set('api-key', apiKey);
  queryUrl.searchParams.set('format', 'json');
  queryUrl.searchParams.set('limit', '5');
  queryUrl.searchParams.set(`filters[${schemaProbe.filterKey}]`, targetCin);

  const queryRes = await fetchSafeDataGovIn(queryUrl);
  if (!queryRes.ok) {
    return {
      retrievedAt,
      verificationSource: 'MCA (data.gov.in Dataset)',
      sourceLabel: MCA_DATASET_SOURCE_LABEL,
      verificationResult: 'source_unavailable',
      referenceDetails: `CIN ${targetCin} — resource ${resourceId}`,
      adminRemarks: `${queryRes.message} Account was NOT marked verified.`,
      officialQuery: {
        queryStatus: queryRes.queryStatus,
        httpStatus: queryRes.httpStatus,
        resourceId,
        datasetTitle: schemaProbe.datasetTitle || 'MCA Company Master Data (data.gov.in)',
        datasetUpdatedAt: schemaProbe.datasetUpdatedAt,
        message: queryRes.message,
        retrievedRecord: null,
        comparisons: [],
      },
    };
  }

  const records = Array.isArray(queryRes.body.records)
    ? (queryRes.body.records as Array<Record<string, unknown>>)
    : [];

  const datasetTitle =
    (typeof queryRes.body.title === 'string' && queryRes.body.title) ||
    schemaProbe.datasetTitle ||
    'MCA Company Master Data (data.gov.in)';
  const datasetUpdatedAt =
    (typeof queryRes.body.updated_date === 'string' && queryRes.body.updated_date) ||
    (typeof queryRes.body.updated === 'string' && queryRes.body.updated) ||
    schemaProbe.datasetUpdatedAt ||
    '';

  if (records.length === 0) {
    return {
      retrievedAt,
      verificationSource: 'MCA (data.gov.in Dataset)',
      sourceLabel: MCA_DATASET_SOURCE_LABEL,
      verificationResult: 'discrepancy_found',
      referenceDetails: `CIN ${targetCin} — no matching record in data.gov.in resource ${resourceId}`,
      adminRemarks:
        'No matching company record was found for this CIN in the configured official data.gov.in MCA Company Master Data dataset. Remember data.gov.in datasets are periodically updated.',
      officialQuery: {
        queryStatus: 'not_found',
        httpStatus: queryRes.httpStatus,
        resourceId,
        datasetTitle,
        datasetUpdatedAt,
        message: `No matching record found for CIN ${targetCin} in resource ${resourceId}.`,
        retrievedRecord: null,
        comparisons: [],
      },
    };
  }

  // Pick record matching exact CIN if multiple returned
  const exactRecord =
    records.find((r) => extractMcaRecordFields(r).cin === targetCin) || records[0];
  const retrievedRecord = extractMcaRecordFields(exactRecord);
  const comparison = compareNgoWithMcaRecord(
    {
      ...params.ngo,
      registrationNumber: targetCin,
    },
    retrievedRecord
  );

  return {
    retrievedAt,
    verificationSource: 'MCA (data.gov.in Dataset)',
    sourceLabel: MCA_DATASET_SOURCE_LABEL,
    verificationResult: comparison.verificationResult,
    referenceDetails: `CIN ${retrievedRecord.cin || targetCin} · ${retrievedRecord.companyName || 'Unknown'} (${retrievedRecord.companyStatus || 'Status N/A'})`,
    adminRemarks: comparison.summaryMessage,
    officialQuery: {
      queryStatus: comparison.queryStatus,
      httpStatus: queryRes.httpStatus,
      resourceId,
      datasetTitle,
      datasetUpdatedAt,
      message: comparison.summaryMessage,
      retrievedRecord,
      comparisons: comparison.comparisons,
    },
  };
}

export function buildAccessRequiredRegistryResult(params: {
  source: 'ngo_darpan' | 'ap_igrs_society';
  registrationNumber: string;
}): {
  retrievedAt: Date;
  verificationSource: 'NGO Darpan' | 'Andhra Pradesh IGRS Registry';
  sourceLabel: string;
  verificationResult: 'access_required';
  referenceDetails: string;
  adminRemarks: string;
  officialQuery: IOfficialQueryDetails;
} {
  const retrievedAt = new Date();
  if (params.source === 'ngo_darpan') {
    return {
      retrievedAt,
      verificationSource: 'NGO Darpan',
      sourceLabel:
        'NITI Aayog NGO Darpan (https://ngodarpan.gov.in / API Setu)',
      verificationResult: 'access_required',
      referenceDetails: `Registration ID ${params.registrationNumber} — Authorized API Setu / NITI Aayog credentials required`,
      adminRemarks:
        'Automatic verification unavailable – authorized access required. Public NGO Darpan search is CAPTCHA-protected and requires authorized API Setu partner credentials.',
      officialQuery: {
        queryStatus: 'access_required',
        httpStatus: null,
        resourceId: '',
        datasetTitle: 'NITI Aayog NGO Darpan Registry',
        datasetUpdatedAt: '',
        message: NGO_DARPAN_UNAVAILABLE_MESSAGE,
        retrievedRecord: null,
        comparisons: [],
      },
    };
  }

  return {
    retrievedAt,
    verificationSource: 'Andhra Pradesh IGRS Registry',
    sourceLabel:
      'Andhra Pradesh Society & Trust Registry (https://registration.ap.gov.in)',
    verificationResult: 'access_required',
    referenceDetails: `Registration ID ${params.registrationNumber} — Authorized state/API Setu access required`,
    adminRemarks:
      'Automatic verification unavailable – authorized access required. Andhra Pradesh IGRS / AP Seva society portals do not expose an open public REST API.',
    officialQuery: {
      queryStatus: 'access_required',
      httpStatus: null,
      resourceId: '',
      datasetTitle: 'Andhra Pradesh IGRS Society & Trust Registry',
      datasetUpdatedAt: '',
      message: AP_REGISTRY_UNAVAILABLE_MESSAGE,
      retrievedRecord: null,
      comparisons: [],
    },
  };
}

export const MCA_OFFICIAL_SOURCE_URL = 'https://www.mca.gov.in';

export async function verifyMcaRegistration(
  input: NgoVerificationInput
): Promise<StandardVerificationResult> {
  const retrievedAt = new Date();
  const targetCin = normalizeCin(
    input.searchedIdentifierOverride || input.registrationNumber
  );

  const ngoFields = {
    organizationName: input.organizationName,
    registrationNumber: targetCin,
    organizationType: 'Section 8 Company' as const,
    city: input.city || '',
    state: input.state || '',
    incorporationDate: input.incorporationDate || '',
    address: input.address || '',
  };

  if (!isValidIndianCin(targetCin)) {
    const msg =
      'Invalid 21-character Indian CIN format. Query to official MCA source skipped.';
    const comparisons: IOfficialFieldComparison[] = [
      {
        field: 'cin',
        label: 'CIN',
        submittedValue: targetCin || 'Not provided',
        retrievedValue: 'Query skipped (invalid CIN)',
        status: 'mismatch',
        notes: msg,
      },
    ];
    return {
      adapterKey: 'mcaRegistryService',
      status: 'MISMATCH',
      legacyVerificationResult: 'discrepancy_found',
      verificationSource: 'MCA (data.gov.in Dataset)',
      verificationOrigin: 'none',
      isLiveVerification: false,
      sourceName: MCA_DATASET_SOURCE_LABEL,
      officialSourceUrl: MCA_OFFICIAL_SOURCE_URL,
      retrievalTimestamp: retrievedAt,
      searchedIdentifier: targetCin,
      fieldsCompared: comparisons,
      matchSummary: buildMatchSummary(comparisons),
      sourceDataLastUpdatedAt: '',
      retrievedRecord: null,
      httpStatus: null,
      errorDetailsSafe: msg,
      summaryMessage: msg,
      officialQuery: {
        queryStatus: 'invalid_cin',
        httpStatus: null,
        resourceId: env.dataGovIn.mcaResourceId || '',
        datasetTitle: 'MCA Company Master Data (data.gov.in)',
        datasetUpdatedAt: '',
        message: msg,
        retrievedRecord: null,
        comparisons,
      },
    };
  }

  // Optional admin-imported official MCA snapshot lookup when explicitly requested or when remote API fails
  const runImportedSnapshotLookup = async (
    fallbackReason?: string
  ): Promise<StandardVerificationResult | null> => {
    if (!input.importedMcaLookup) return null;
    const match = await input.importedMcaLookup(targetCin);
    if (!match) {
      if (!input.importedMcaSnapshotMeta) return null;
      const snapshotMeta = await input.importedMcaSnapshotMeta();
      if (!snapshotMeta) return null;

      const absentMsg =
        `CIN ${targetCin} was not found in the active imported MCA snapshot (dated ${snapshotMeta.datasetDate}, coverage: ${snapshotMeta.dataCoverage}, ${snapshotMeta.snapshotAgeDays} day(s) old). ` +
        `An absent CIN in a snapshot may reflect incomplete dataset coverage or newer incorporation and is NOT treated as a mismatch or verified match. Manual review or live registry check is required.`;
      const combinedMsg = fallbackReason
        ? `${fallbackReason} ${absentMsg}`
        : absentMsg;

      return {
        adapterKey: 'mcaRegistryService',
        status: 'MANUAL_VERIFICATION_REQUIRED',
        legacyVerificationResult: 'access_required',
        verificationSource: 'MCA (Imported Official Dataset)',
        verificationOrigin: 'imported_dataset_snapshot',
        isLiveVerification: false,
        sourceName: `${snapshotMeta.datasetSource} (Imported Snapshot dated ${snapshotMeta.datasetDate}; coverage: ${snapshotMeta.dataCoverage}; ${snapshotMeta.snapshotAgeDays}d old — NOT live verification)`,
        officialSourceUrl: snapshotMeta.sourceUrl || MCA_OFFICIAL_SOURCE_URL,
        retrievalTimestamp: retrievedAt,
        searchedIdentifier: targetCin,
        fieldsCompared: [],
        matchSummary: buildMatchSummary([]),
        sourceDataLastUpdatedAt: snapshotMeta.datasetDate,
        retrievedRecord: null,
        httpStatus: null,
        errorDetailsSafe: combinedMsg,
        summaryMessage: combinedMsg,
        officialQuery: {
          queryStatus: 'not_found',
          httpStatus: null,
          resourceId: '',
          datasetTitle: `${snapshotMeta.datasetSource} (Imported Official Dataset — NOT live verification)`,
          datasetUpdatedAt: snapshotMeta.datasetDate,
          datasetCoverage: snapshotMeta.dataCoverage,
          snapshotAgeDays: snapshotMeta.snapshotAgeDays,
          importId: snapshotMeta.importId,
          message: combinedMsg,
          retrievedRecord: null,
          comparisons: [],
        },
      };
    }

    const extracted = extractMcaRecordFields(match.record);
    const comparison = compareNgoWithMcaRecord(ngoFields, extracted);
    const status: StandardVerificationStatus =
      comparison.queryStatus === 'matched' ? 'VERIFIED_MATCH' : 'MISMATCH';

    const computedAge =
      typeof match.snapshotAgeDays === 'number'
        ? match.snapshotAgeDays
        : Number.isNaN(new Date(match.datasetDate).getTime())
          ? null
          : Math.max(
              0,
              Math.floor(
                (Date.now() - new Date(match.datasetDate).getTime()) /
                  (24 * 60 * 60 * 1000)
              )
            );
    const ageLabel =
      computedAge !== null ? `${computedAge} day(s) old` : 'age unknown';

    const snapshotLabel = `MCA Company Master Data — Imported Official Snapshot (${match.datasetSource}; dataset date ${match.datasetDate}, ${ageLabel}; coverage: ${match.dataCoverage} — NOT live verification)`;
    const summaryPrefix = fallbackReason
      ? `${fallbackReason} Fell back to imported MCA dataset snapshot. `
      : '';

    return {
      adapterKey: 'mcaRegistryService',
      status,
      legacyVerificationResult: mapStandardStatusToLegacyResult(status),
      verificationSource: 'MCA (Imported Official Dataset)',
      verificationOrigin: 'imported_dataset_snapshot',
      isLiveVerification: false,
      sourceName: snapshotLabel,
      officialSourceUrl: match.sourceUrl || MCA_OFFICIAL_SOURCE_URL,
      retrievalTimestamp: retrievedAt,
      searchedIdentifier: targetCin,
      fieldsCompared: comparison.comparisons,
      matchSummary: buildMatchSummary(comparison.comparisons),
      sourceDataLastUpdatedAt: match.datasetDate,
      retrievedRecord: extracted as unknown as Record<string, unknown>,
      httpStatus: null,
      errorDetailsSafe: status === 'MISMATCH' ? comparison.summaryMessage : '',
      summaryMessage: `${summaryPrefix}${comparison.summaryMessage} (Verified against imported dataset dated ${match.datasetDate}, ${ageLabel}, coverage: ${match.dataCoverage} — NOT a live MCA query and does not auto-approve.)`,
      officialQuery: {
        queryStatus: comparison.queryStatus,
        httpStatus: null,
        resourceId: '',
        datasetTitle: snapshotLabel,
        datasetUpdatedAt: match.datasetDate,
        datasetCoverage: match.dataCoverage,
        snapshotAgeDays: computedAge,
        importId: match.importId || '',
        message: `${comparison.summaryMessage} [Imported Dataset Snapshot — ${match.datasetDate}, ${ageLabel}]`,
        retrievedRecord: extracted,
        comparisons: comparison.comparisons,
      },
    };
  };

  if (input.preferImportedMcaSnapshot && input.importedMcaLookup) {
    const snapshotResult = await runImportedSnapshotLookup();
    if (snapshotResult) return snapshotResult;
  }

  const mcaRun = await verifySection8NgoWithMca({
    ngo: ngoFields,
    cinOverride: targetCin,
  });

  const qStatus = mcaRun.officialQuery.queryStatus;
  if (
    (qStatus === 'source_unavailable' ||
      qStatus === 'not_configured' ||
      qStatus === 'rate_limited') &&
    input.importedMcaLookup
  ) {
    const snapshotFallback = await runImportedSnapshotLookup(
      mcaRun.officialQuery.message
    );
    if (snapshotFallback) return snapshotFallback;
  }

  let standardStatus: StandardVerificationStatus;
  if (qStatus === 'matched') {
    standardStatus = 'VERIFIED_MATCH';
  } else if (
    qStatus === 'partial_mismatch' ||
    qStatus === 'mismatch' ||
    qStatus === 'not_found' ||
    qStatus === 'invalid_cin'
  ) {
    standardStatus = 'MISMATCH';
  } else {
    standardStatus = 'SOURCE_UNAVAILABLE';
  }

  const comparisons = mcaRun.officialQuery.comparisons;
  const safeError =
    standardStatus === 'VERIFIED_MATCH'
      ? ''
      : sanitizeErrorDetails(mcaRun.officialQuery.message, [
          env.dataGovIn.apiKey,
        ]);

  return {
    adapterKey: 'mcaRegistryService',
    status: standardStatus,
    legacyVerificationResult: mapStandardStatusToLegacyResult(standardStatus),
    verificationSource: 'MCA (data.gov.in Dataset)',
    verificationOrigin: 'periodically_updated_dataset',
    isLiveVerification: false,
    sourceName: MCA_DATASET_SOURCE_LABEL,
    officialSourceUrl: 'https://data.gov.in',
    retrievalTimestamp: mcaRun.retrievedAt,
    searchedIdentifier: targetCin,
    fieldsCompared: comparisons,
    matchSummary: buildMatchSummary(comparisons),
    sourceDataLastUpdatedAt: mcaRun.officialQuery.datasetUpdatedAt,
    retrievedRecord: mcaRun.officialQuery.retrievedRecord as unknown as Record<
      string,
      unknown
    > | null,
    httpStatus: mcaRun.officialQuery.httpStatus,
    errorDetailsSafe: safeError,
    summaryMessage: mcaRun.officialQuery.message,
    officialQuery: mcaRun.officialQuery,
  };
}

export const mcaRegistryService: RegistryVerificationAdapter = {
  adapterKey: 'mcaRegistryService',
  verify: verifyMcaRegistration,
};

