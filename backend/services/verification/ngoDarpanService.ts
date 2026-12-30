import type {IOfficialFieldComparison} from '../../models/VerificationLog.ts';
import {
  buildMatchSummary,
  mapStandardStatusToLegacyResult,
  type NgoVerificationInput,
  type RegistryVerificationAdapter,
  type StandardVerificationResult,
} from './types.ts';

export const NGO_DARPAN_OFFICIAL_URL = 'https://ngodarpan.gov.in';
const DARPAN_ID_REGEX = /^[A-Z]{2}\/\d{4}\/\d{6,8}$/;

export function normalizeDarpanId(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidDarpanId(raw: string): boolean {
  return DARPAN_ID_REGEX.test(normalizeDarpanId(raw));
}

/**
 * Manual official-source verification adapter for NITI Aayog NGO Darpan.
 * Live government API integration is disabled because public Darpan search is
 * CAPTCHA-protected and government partner API credentials are not issued.
 */
export async function verifyNgoDarpanRegistration(
  input: NgoVerificationInput
): Promise<StandardVerificationResult> {
  const retrievalTimestamp = new Date();
  const rawIdentifier =
    input.searchedIdentifierOverride ||
    input.additionalRegistrations?.darpanId ||
    input.registrationNumber;
  const searchedIdentifier = normalizeDarpanId(rawIdentifier);

  if (!searchedIdentifier || !isValidDarpanId(searchedIdentifier)) {
    const comparisons: IOfficialFieldComparison[] = [
      {
        field: 'darpanId',
        label: 'NGO Darpan Unique ID',
        submittedValue: rawIdentifier || 'Not provided',
        retrievedValue: 'Pre-check failed (invalid format)',
        status: 'mismatch',
        notes:
          'Expected format: STATE/YEAR/NUMBER (e.g. DL/2021/0284512 or AP/2020/0251111).',
      },
    ];
    const msg =
      'Invalid NGO Darpan Unique ID format. Expected pattern e.g. AP/2020/0251111.';
    return {
      adapterKey: 'ngoDarpanService',
      status: 'MISMATCH',
      legacyVerificationResult: 'discrepancy_found',
      verificationSource: 'NGO Darpan',
      verificationOrigin: 'none',
      isLiveVerification: false,
      sourceName: 'NITI Aayog NGO Darpan (Manual Official-Source Verification)',
      officialSourceUrl: NGO_DARPAN_OFFICIAL_URL,
      retrievalTimestamp,
      searchedIdentifier: rawIdentifier.trim(),
      fieldsCompared: comparisons,
      matchSummary: buildMatchSummary(comparisons),
      sourceDataLastUpdatedAt: '',
      retrievedRecord: null,
      httpStatus: null,
      errorDetailsSafe: msg,
      summaryMessage: msg,
      officialQuery: {
        queryStatus: 'invalid_identifier',
        httpStatus: null,
        resourceId: '',
        datasetTitle: 'NITI Aayog NGO Darpan Registry',
        datasetUpdatedAt: '',
        message: msg,
        retrievedRecord: null,
        comparisons,
      },
    };
  }

  const guidance =
    'Official source access is currently unavailable. Please proceed with manual document verification. NGO Darpan lookup is optional — verify uploaded registration documents manually before approval.';
  const comparisons: IOfficialFieldComparison[] = [
    {
      field: 'darpanId',
      label: 'NGO Darpan Unique ID',
      submittedValue: searchedIdentifier,
      retrievedValue: 'Manual check on ngodarpan.gov.in required',
      status: 'info_only',
      notes: guidance,
    },
    {
      field: 'organizationName',
      label: 'Registered Organization Name',
      submittedValue: input.organizationName,
      retrievedValue: 'Not retrieved electronically (manual review)',
      status: 'info_only',
      notes: 'Verify organization name and Unique ID against uploaded NGO Darpan Certificate.',
    },
  ];

  return {
    adapterKey: 'ngoDarpanService',
    status: 'MANUAL_VERIFICATION_REQUIRED',
    legacyVerificationResult: mapStandardStatusToLegacyResult('MANUAL_VERIFICATION_REQUIRED'),
    verificationSource: 'NGO Darpan',
    verificationOrigin: 'none',
    isLiveVerification: false,
    sourceName: 'NITI Aayog NGO Darpan (Manual Official-Source Verification)',
    officialSourceUrl: NGO_DARPAN_OFFICIAL_URL,
    retrievalTimestamp,
    searchedIdentifier,
    fieldsCompared: comparisons,
    matchSummary: buildMatchSummary(comparisons),
    sourceDataLastUpdatedAt: '',
    retrievedRecord: null,
    httpStatus: null,
    errorDetailsSafe: guidance,
    summaryMessage: `MANUAL_VERIFICATION_REQUIRED: ${guidance}`,
    officialQuery: {
      queryStatus: 'access_required',
      httpStatus: null,
      resourceId: '',
      datasetTitle: 'NITI Aayog NGO Darpan Registry',
      datasetUpdatedAt: '',
      message: guidance,
      retrievedRecord: null,
      comparisons,
    },
  };
}

export const ngoDarpanService: RegistryVerificationAdapter = {
  adapterKey: 'ngoDarpanService',
  verify: verifyNgoDarpanRegistration,
};
