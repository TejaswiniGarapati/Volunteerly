import type {IOfficialFieldComparison} from '../../models/VerificationLog.ts';
import {
  buildMatchSummary,
  mapStandardStatusToLegacyResult,
  type NgoVerificationInput,
  type RegistryVerificationAdapter,
  type StandardVerificationResult,
} from './types.ts';

interface TrustJurisdictionDescriptor {
  sourceName: string;
  verificationSource: 'Charity Commissioner' | 'Trust Registry / Sub-Registrar';
  officialSourceUrl: string;
  guidance: string;
}

export function resolveTrustJurisdiction(params: {
  state?: string;
  registeringAuthority?: string;
}): TrustJurisdictionDescriptor {
  const combined = `${params.state || ''} ${params.registeringAuthority || ''}`.trim();

  if (/maharashtra|\bmh\b|bombay\s*public\s*trust/i.test(combined)) {
    return {
      sourceName:
        params.registeringAuthority?.trim() ||
        'Office of the Charity Commissioner, Maharashtra (Public Trust Registry)',
      verificationSource: 'Charity Commissioner',
      officialSourceUrl: 'https://charity.maharashtra.gov.in',
      guidance:
        'Public Trusts in Maharashtra are registered with the Charity Commissioner; no open automated verification API is exposed.',
    };
  }

  if (/gujarat|\bgj\b/i.test(combined)) {
    return {
      sourceName:
        params.registeringAuthority?.trim() ||
        'Office of the Charity Commissioner, Gujarat',
      verificationSource: 'Charity Commissioner',
      officialSourceUrl: 'https://charity.gujarat.gov.in',
      guidance:
        'Public Trusts in Gujarat fall under the Charity Commissioner; manual verification of Trust Deed & PTR extract is required.',
    };
  }

  if (/rajasthan|\brj\b|devasthan/i.test(combined)) {
    return {
      sourceName:
        params.registeringAuthority?.trim() ||
        'Devasthan Department, Government of Rajasthan (Public Trust Registry)',
      verificationSource: 'Charity Commissioner',
      officialSourceUrl: 'https://devasthan.rajasthan.gov.in',
      guidance:
        'Rajasthan Public Trusts are governed by the Devasthan Department; no open REST API exists.',
    };
  }

  const stateSuffix = params.state?.trim() ? ` (${params.state.trim()})` : '';
  return {
    sourceName:
      params.registeringAuthority?.trim() ||
      `District Sub-Registrar / Trust Registration Office${stateSuffix}`,
    verificationSource: 'Trust Registry / Sub-Registrar',
    officialSourceUrl: 'https://www.india.gov.in',
    guidance:
      'Trust deeds under the Indian Trusts Act, 1882 are registered decentralized at local Sub-Registrar or state offices with no common national trust registry API. Manual verification of the registered Trust Deed is required.',
  };
}

const TRUST_REG_REGEX = /^[A-Z0-9][A-Z0-9\-\/\.\s]{3,58}[A-Z0-9]$/i;

export async function verifyTrustRegistration(
  input: NgoVerificationInput
): Promise<StandardVerificationResult> {
  const retrievalTimestamp = new Date();
  const searchedIdentifier = (
    input.searchedIdentifierOverride || input.registrationNumber
  ).trim();
  const jurisdiction = resolveTrustJurisdiction({
    state: input.state,
    registeringAuthority: input.registeringAuthority,
  });

  const regFormatValid = TRUST_REG_REGEX.test(searchedIdentifier);
  const effectiveDate = input.incorporationDate || input.registrationYear || '';

  const comparisons: IOfficialFieldComparison[] = [
    {
      field: 'registrationNumber',
      label: 'Trust Registration Number',
      submittedValue: searchedIdentifier || 'Not provided',
      retrievedValue: 'Manual check required (no unified national Trust API)',
      status: regFormatValid ? 'info_only' : 'mismatch',
      notes: regFormatValid
        ? 'Trust deed/registration identifier format valid; inspect uploaded Trust Deed.'
        : 'Trust registration number format appears invalid.',
    },
    {
      field: 'organizationName',
      label: 'Trust Legal Name',
      submittedValue: input.organizationName,
      retrievedValue: 'Not retrieved electronically',
      status: 'info_only',
      notes: 'Verify exact trust name against Trust Deed / PTR extract.',
    },
    {
      field: 'registeringAuthority',
      label: 'Registering Authority',
      submittedValue: input.registeringAuthority || 'Not specified',
      retrievedValue: jurisdiction.sourceName,
      status: input.registeringAuthority?.trim() ? 'info_only' : 'not_provided',
      notes: jurisdiction.guidance,
    },
    {
      field: 'state',
      label: 'Registration State',
      submittedValue: input.state || 'Not specified',
      retrievedValue: input.state || 'Jurisdiction unspecified',
      status: input.state?.trim() ? 'info_only' : 'not_provided',
      notes: 'Trust rules vary by state (Sub-Registrar vs Charity Commissioner).',
    },
    {
      field: 'registrationDate',
      label: 'Trust Registration Date',
      submittedValue: effectiveDate || 'Not specified',
      retrievedValue: 'Manual check required',
      status: effectiveDate ? 'info_only' : 'not_provided',
      notes: 'Confirm execution/registration date on stamped Trust Deed.',
    },
  ];

  const status = !regFormatValid ? 'MISMATCH' : 'MANUAL_VERIFICATION_REQUIRED';
  const summaryMessage = !regFormatValid
    ? 'Trust registration identifier failed format validation; inspect uploaded Trust Deed.'
    : `MANUAL_VERIFICATION_REQUIRED: ${jurisdiction.guidance}`;

  return {
    adapterKey: 'trustRegistryService',
    status,
    legacyVerificationResult: mapStandardStatusToLegacyResult(status),
    verificationSource: jurisdiction.verificationSource,
    verificationOrigin: 'none',
    isLiveVerification: false,
    sourceName: jurisdiction.sourceName,
    officialSourceUrl: jurisdiction.officialSourceUrl,
    retrievalTimestamp,
    searchedIdentifier,
    fieldsCompared: comparisons,
    matchSummary: buildMatchSummary(comparisons),
    sourceDataLastUpdatedAt: '',
    retrievedRecord: null,
    httpStatus: null,
    errorDetailsSafe: jurisdiction.guidance,
    summaryMessage,
    officialQuery: {
      queryStatus: !regFormatValid ? 'invalid_identifier' : 'access_required',
      httpStatus: null,
      resourceId: '',
      datasetTitle: jurisdiction.sourceName,
      datasetUpdatedAt: '',
      message: summaryMessage,
      retrievedRecord: null,
      comparisons,
    },
  };
}

export const trustRegistryService: RegistryVerificationAdapter = {
  adapterKey: 'trustRegistryService',
  verify: verifyTrustRegistration,
};
