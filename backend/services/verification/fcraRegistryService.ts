import type {IOfficialFieldComparison} from '../../models/VerificationLog.ts';
import {
  buildMatchSummary,
  mapStandardStatusToLegacyResult,
  type NgoVerificationInput,
  type RegistryVerificationAdapter,
  type StandardVerificationResult,
} from './types.ts';

export const FCRA_OFFICIAL_URL = 'https://fcraonline.nic.in';
// Standard 9-digit MHA FCRA registration numbers (or alphanumeric transition IDs)
const FCRA_NUMBER_REGEX = /^[A-Z0-9]{8,15}$/;

export function normalizeFcraNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidFcraNumber(raw: string): boolean {
  return FCRA_NUMBER_REGEX.test(normalizeFcraNumber(raw));
}

/**
 * Manual official-source verification adapter for MHA FCRA Online Services.
 * Live government API integration is disabled; FCRA remains strictly optional
 * for non-FCRA NGOs and requires manual official-source review when declared.
 */
export async function verifyFcraRegistration(
  input: NgoVerificationInput
): Promise<StandardVerificationResult> {
  const retrievalTimestamp = new Date();
  const isPrimaryFcra = input.organizationType === 'FCRA Registered Association';
  const rawFcra =
    input.searchedIdentifierOverride ||
    input.additionalRegistrations?.fcraRegistrationNumber ||
    (isPrimaryFcra ? input.registrationNumber : '');
  const searchedIdentifier = normalizeFcraNumber(rawFcra);

  if (!searchedIdentifier) {
    const msg = isPrimaryFcra
      ? 'FCRA registration number was not provided.'
      : 'FCRA registration is optional and was not claimed by this NGO.';
    const comparisons: IOfficialFieldComparison[] = [
      {
        field: 'fcraRegistrationNumber',
        label: 'FCRA Registration Number',
        submittedValue: 'Not provided',
        retrievedValue: isPrimaryFcra ? 'Required for FCRA category' : 'Optional (not applicable)',
        status: isPrimaryFcra ? 'mismatch' : 'not_provided',
        notes: msg,
      },
    ];
    const status = isPrimaryFcra ? 'MISMATCH' : 'MANUAL_VERIFICATION_REQUIRED';
    return {
      adapterKey: 'fcraRegistryService',
      status,
      legacyVerificationResult: mapStandardStatusToLegacyResult(status),
      verificationSource: 'MHA FCRA Online',
      verificationOrigin: 'none',
      isLiveVerification: false,
      sourceName: 'Ministry of Home Affairs (MHA) — FCRA Online Services (Manual Official-Source Verification)',
      officialSourceUrl: FCRA_OFFICIAL_URL,
      retrievalTimestamp,
      searchedIdentifier: '',
      fieldsCompared: comparisons,
      matchSummary: buildMatchSummary(comparisons),
      sourceDataLastUpdatedAt: '',
      retrievedRecord: null,
      httpStatus: null,
      errorDetailsSafe: msg,
      summaryMessage: msg,
      officialQuery: {
        queryStatus: isPrimaryFcra ? 'invalid_identifier' : 'access_required',
        httpStatus: null,
        resourceId: '',
        datasetTitle: 'MHA FCRA Online Services',
        datasetUpdatedAt: '',
        message: msg,
        retrievedRecord: null,
        comparisons,
      },
    };
  }

  if (!isValidFcraNumber(searchedIdentifier)) {
    const msg =
      'Invalid FCRA registration number format (expected 8-15 alphanumeric characters, e.g. 9-digit MHA FCRA number).';
    const comparisons: IOfficialFieldComparison[] = [
      {
        field: 'fcraRegistrationNumber',
        label: 'FCRA Registration Number',
        submittedValue: rawFcra.trim(),
        retrievedValue: 'Pre-check skipped (invalid format)',
        status: 'mismatch',
        notes: msg,
      },
    ];
    return {
      adapterKey: 'fcraRegistryService',
      status: 'MISMATCH',
      legacyVerificationResult: 'discrepancy_found',
      verificationSource: 'MHA FCRA Online',
      verificationOrigin: 'none',
      isLiveVerification: false,
      sourceName: 'Ministry of Home Affairs (MHA) — FCRA Online Services (Manual Official-Source Verification)',
      officialSourceUrl: FCRA_OFFICIAL_URL,
      retrievalTimestamp,
      searchedIdentifier,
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
        datasetTitle: 'MHA FCRA Online Services',
        datasetUpdatedAt: '',
        message: msg,
        retrievedRecord: null,
        comparisons,
      },
    };
  }

  const reason =
    'Official source access is currently unavailable. Please proceed with manual document verification. FCRA verification is optional and only applicable where relevant; domestic NGOs are never blocked without FCRA registration.';
  const comparisons: IOfficialFieldComparison[] = [
    {
      field: 'fcraRegistrationNumber',
      label: 'FCRA Registration Number',
      submittedValue: searchedIdentifier,
      retrievedValue: 'Manual check on fcraonline.nic.in required',
      status: 'info_only',
      notes: reason,
    },
    {
      field: 'fcraValidUntil',
      label: 'FCRA Validity / Certificate Details',
      submittedValue:
        input.additionalRegistrations?.fcraValidUntil ||
        input.additionalRegistrations?.fcraCategory ||
        'Check uploaded FCRA certificate',
      retrievedValue: 'Manual review required',
      status:
        input.additionalRegistrations?.fcraValidUntil ||
        input.additionalRegistrations?.fcraCategory
          ? 'info_only'
          : 'not_provided',
      notes: 'Verify FCRA registration validity date and renewal status.',
    },
  ];

  return {
    adapterKey: 'fcraRegistryService',
    status: 'MANUAL_VERIFICATION_REQUIRED',
    legacyVerificationResult: mapStandardStatusToLegacyResult('MANUAL_VERIFICATION_REQUIRED'),
    verificationSource: 'MHA FCRA Online',
    verificationOrigin: 'none',
    isLiveVerification: false,
    sourceName: 'Ministry of Home Affairs (MHA) — FCRA Online Services (Manual Official-Source Verification)',
    officialSourceUrl: FCRA_OFFICIAL_URL,
    retrievalTimestamp,
    searchedIdentifier,
    fieldsCompared: comparisons,
    matchSummary: buildMatchSummary(comparisons),
    sourceDataLastUpdatedAt: '',
    retrievedRecord: null,
    httpStatus: null,
    errorDetailsSafe: reason,
    summaryMessage: `MANUAL_VERIFICATION_REQUIRED: ${reason}`,
    officialQuery: {
      queryStatus: 'access_required',
      httpStatus: null,
      resourceId: '',
      datasetTitle: 'MHA FCRA Online Services',
      datasetUpdatedAt: '',
      message: reason,
      retrievedRecord: null,
      comparisons,
    },
  };
}

export const fcraRegistryService: RegistryVerificationAdapter = {
  adapterKey: 'fcraRegistryService',
  verify: verifyFcraRegistration,
};
