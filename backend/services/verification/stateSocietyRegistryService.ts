import type {IOfficialFieldComparison} from '../../models/VerificationLog.ts';
import {
  buildMatchSummary,
  mapStandardStatusToLegacyResult,
  type NgoVerificationInput,
  type RegistryVerificationAdapter,
  type StandardVerificationResult,
} from './types.ts';

interface StateSocietyRegistryDescriptor {
  stateCanonical: string;
  authorityName: string;
  portalUrl: string;
  notes: string;
}

const STATE_SOCIETY_REGISTRIES: Array<{
  pattern: RegExp;
  descriptor: StateSocietyRegistryDescriptor;
}> = [
  {
    pattern: /andhra\s*pradesh|\bap\b/i,
    descriptor: {
      stateCanonical: 'Andhra Pradesh',
      authorityName: 'Inspector General of Registration & Stamps (AP IGRS / AP Seva)',
      portalUrl: 'https://registration.ap.gov.in',
      notes:
        'Andhra Pradesh society lookup requires authorized AP IGRS / AP Seva department credentials; public portal has no open REST API.',
    },
  },
  {
    pattern: /telangana|\btg\b|\bts\b/i,
    descriptor: {
      stateCanonical: 'Telangana',
      authorityName: 'Registration & Stamps Department, Government of Telangana',
      portalUrl: 'https://registration.telangana.gov.in',
      notes:
        'Telangana society records do not expose an unauthenticated public JSON verification API.',
    },
  },
  {
    pattern: /maharashtra|\bmh\b/i,
    descriptor: {
      stateCanonical: 'Maharashtra',
      authorityName:
        'Office of the Charity Commissioner / Registrar of Societies, Maharashtra',
      portalUrl: 'https://charity.maharashtra.gov.in',
      notes:
        'Maharashtra Societies Registration Act / Bombay Public Trusts records require manual review or authorized departmental API access.',
    },
  },
  {
    pattern: /delhi|\bdel\b|\bdl\b/i,
    descriptor: {
      stateCanonical: 'Delhi',
      authorityName: 'Registrar of Societies, Government of NCT of Delhi',
      portalUrl: 'https://edistrict.delhigovt.nic.in',
      notes:
        'Delhi e-District society verification is portal/CAPTCHA-gated and exposes no open public API.',
    },
  },
  {
    pattern: /karnataka|\bka\b/i,
    descriptor: {
      stateCanonical: 'Karnataka',
      authorityName: 'Department of Co-operation / Registrar of Societies, Karnataka',
      portalUrl: 'https://sahakara.karnataka.gov.in',
      notes:
        'Karnataka Registrar of Societies does not expose an unauthenticated verification REST API.',
    },
  },
  {
    pattern: /tamil\s*nadu|\btn\b/i,
    descriptor: {
      stateCanonical: 'Tamil Nadu',
      authorityName: 'Inspector General of Registration (TNREGINET), Tamil Nadu',
      portalUrl: 'https://tnreginet.gov.in',
      notes:
        'TNREGINET society verification is CAPTCHA-protected and requires manual document check.',
    },
  },
  {
    pattern: /west\s*bengal|\bwb\b/i,
    descriptor: {
      stateCanonical: 'West Bengal',
      authorityName: 'Registrar of Firms, Societies & Non-Trading Corporations, West Bengal',
      portalUrl: 'https://wbregistration.gov.in',
      notes:
        'West Bengal society portal does not offer an open automated lookup API.',
    },
  },
  {
    pattern: /kerala|\bkl\b/i,
    descriptor: {
      stateCanonical: 'Kerala',
      authorityName: 'Inspector General of Registration, Kerala',
      portalUrl: 'https://keralaregistration.gov.in',
      notes:
        'Kerala society records require manual certificate verification or authorized department integration.',
    },
  },
  {
    pattern: /uttar\s*pradesh|\bup\b/i,
    descriptor: {
      stateCanonical: 'Uttar Pradesh',
      authorityName: 'Firms, Societies and Chits Department, Uttar Pradesh',
      portalUrl: 'https://upsocieties.gov.in',
      notes:
        'Uttar Pradesh societies portal is CAPTCHA-protected without an open public API.',
    },
  },
  {
    pattern: /rajasthan|\brj\b/i,
    descriptor: {
      stateCanonical: 'Rajasthan',
      authorityName: 'Registrar of Societies, Co-operative Department, Rajasthan',
      portalUrl: 'https://rajsahakar.rajasthan.gov.in',
      notes:
        'Rajasthan society verification requires manual certificate review.',
    },
  },
  {
    pattern: /gujarat|\bgj\b/i,
    descriptor: {
      stateCanonical: 'Gujarat',
      authorityName: 'Charity Commissioner / Registrar of Societies, Gujarat',
      portalUrl: 'https://charity.gujarat.gov.in',
      notes:
        'Gujarat society/trust records require manual verification against submitted certificates.',
    },
  },
];

export function resolveStateSocietyRegistry(stateInput?: string): StateSocietyRegistryDescriptor {
  const cleaned = (stateInput || '').trim();
  for (const entry of STATE_SOCIETY_REGISTRIES) {
    if (entry.pattern.test(cleaned)) {
      return entry.descriptor;
    }
  }
  return {
    stateCanonical: cleaned || 'Unspecified State',
    authorityName: cleaned
      ? `State Registrar of Societies (${cleaned})`
      : 'State Registrar of Societies (Jurisdiction Pending)',
    portalUrl: 'https://www.india.gov.in',
    notes: cleaned
      ? `No authorized open REST API or official downloadable dataset is configured for ${cleaned} Registrar of Societies.`
      : 'Registration state was not specified; provide registration state to identify the state Registrar of Societies.',
  };
}

const SOCIETY_REG_REGEX = /^[A-Z0-9][A-Z0-9\-\/\.\s]{3,58}[A-Z0-9]$/i;

export async function verifyStateSocietyRegistration(
  input: NgoVerificationInput
): Promise<StandardVerificationResult> {
  const retrievalTimestamp = new Date();
  const searchedIdentifier = (
    input.searchedIdentifierOverride || input.registrationNumber
  ).trim();
  const descriptor = resolveStateSocietyRegistry(input.state || input.city);

  const regFormatValid = SOCIETY_REG_REGEX.test(searchedIdentifier);

  const comparisons: IOfficialFieldComparison[] = [
    {
      field: 'registrationNumber',
      label: 'Society Registration Number',
      submittedValue: searchedIdentifier || 'Not provided',
      retrievedValue: 'Manual check required (no open API)',
      status: regFormatValid ? 'info_only' : 'mismatch',
      notes: regFormatValid
        ? 'Format accepted; automated external lookup unavailable without state API authorization.'
        : 'Society registration number format looks incomplete or invalid.',
    },
    {
      field: 'organizationName',
      label: 'Registered Society Name',
      submittedValue: input.organizationName,
      retrievedValue: 'Not retrieved electronically',
      status: 'info_only',
      notes: 'Compare manually against uploaded Society Registration Certificate.',
    },
    {
      field: 'state',
      label: 'Registration State / Authority',
      submittedValue: input.state || 'Not provided',
      retrievedValue: descriptor.authorityName,
      status: input.state?.trim() ? 'info_only' : 'not_provided',
      notes: descriptor.notes,
    },
    {
      field: 'district',
      label: 'District',
      submittedValue: input.district || 'Not provided',
      retrievedValue: 'Manual check required',
      status: input.district?.trim() ? 'info_only' : 'not_provided',
      notes: 'Jurisdiction district recorded for Registrar verification.',
    },
    {
      field: 'registrationYear',
      label: 'Registration Year',
      submittedValue: input.registrationYear || 'Not provided',
      retrievedValue: 'Manual check required',
      status: input.registrationYear?.trim() ? 'info_only' : 'not_provided',
      notes: 'Verify year matches society certificate.',
    },
  ];

  const status = !regFormatValid ? 'MISMATCH' : 'MANUAL_VERIFICATION_REQUIRED';
  const summaryMessage = !regFormatValid
    ? 'Society registration number failed format validation; review uploaded Society Registration Certificate before decision.'
    : `MANUAL_VERIFICATION_REQUIRED: ${descriptor.notes}`;

  return {
    adapterKey: 'stateSocietyRegistryService',
    status,
    legacyVerificationResult: mapStandardStatusToLegacyResult(status),
    verificationSource:
      descriptor.stateCanonical === 'Andhra Pradesh'
        ? 'Andhra Pradesh IGRS Registry'
        : 'State Registrar of Societies',
    verificationOrigin: 'none',
    isLiveVerification: false,
    sourceName: descriptor.authorityName,
    officialSourceUrl: descriptor.portalUrl,
    retrievalTimestamp,
    searchedIdentifier,
    fieldsCompared: comparisons,
    matchSummary: buildMatchSummary(comparisons),
    sourceDataLastUpdatedAt: '',
    retrievedRecord: null,
    httpStatus: null,
    errorDetailsSafe: descriptor.notes,
    summaryMessage,
    officialQuery: {
      queryStatus: !regFormatValid ? 'invalid_identifier' : 'access_required',
      httpStatus: null,
      resourceId: '',
      datasetTitle: descriptor.authorityName,
      datasetUpdatedAt: '',
      message: summaryMessage,
      retrievedRecord: null,
      comparisons,
    },
  };
}

export const stateSocietyRegistryService: RegistryVerificationAdapter = {
  adapterKey: 'stateSocietyRegistryService',
  verify: verifyStateSocietyRegistration,
};
