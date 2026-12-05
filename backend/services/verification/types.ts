import type {INgoAdditionalRegistrations, NgoOrganizationType} from '../../models/NgoProfile.ts';
import type {
  IOfficialFieldComparison,
  IOfficialQueryDetails,
  StandardVerificationStatus,
  VerificationOrigin,
  VerificationResult,
  VerificationSource,
} from '../../models/VerificationLog.ts';

export type {StandardVerificationStatus, VerificationOrigin};

export type VerificationAdapterKey =
  | 'mcaRegistryService'
  | 'stateSocietyRegistryService'
  | 'trustRegistryService'
  | 'ngoDarpanService'
  | 'fcraRegistryService';

export interface ImportedMcaSnapshotMatch {
  record: Record<string, unknown>;
  datasetSource: string;
  sourceUrl?: string;
  datasetDate: string;
  dataCoverage: string;
  snapshotAgeDays?: number;
  importId?: string;
}

export interface ActiveMcaSnapshotSummary {
  importId: string;
  datasetSource: string;
  sourceUrl: string;
  datasetDate: string;
  dataCoverage: string;
  snapshotAgeDays: number;
  activeRecordCount: number;
}

export type ImportedMcaSnapshotLookup = (
  cin: string
) => Promise<ImportedMcaSnapshotMatch | null>;

export interface NgoVerificationInput {
  organizationName: string;
  registrationNumber: string;
  organizationType: NgoOrganizationType | string;
  city?: string;
  state?: string;
  district?: string;
  address?: string;
  incorporationDate?: string;
  registrationYear?: string;
  registeringAuthority?: string;
  additionalRegistrations?: INgoAdditionalRegistrations;
  searchedIdentifierOverride?: string;
  importedMcaLookup?: ImportedMcaSnapshotLookup;
  importedMcaSnapshotMeta?: () => Promise<ActiveMcaSnapshotSummary | null>;
  preferImportedMcaSnapshot?: boolean;
}

export interface MatchMismatchSummary {
  matchedFields: string[];
  partialFields: string[];
  mismatchedFields: string[];
  notProvidedFields: string[];
}

export interface StandardVerificationResult {
  adapterKey: VerificationAdapterKey;
  status: StandardVerificationStatus;
  legacyVerificationResult: VerificationResult;
  verificationSource: VerificationSource;
  verificationOrigin: VerificationOrigin;
  isLiveVerification: boolean;
  sourceName: string;
  officialSourceUrl: string;
  retrievalTimestamp: Date;
  searchedIdentifier: string;
  fieldsCompared: IOfficialFieldComparison[];
  matchSummary: MatchMismatchSummary;
  sourceDataLastUpdatedAt: string;
  retrievedRecord: Record<string, unknown> | null;
  httpStatus: number | null;
  errorDetailsSafe: string;
  summaryMessage: string;
  officialQuery: IOfficialQueryDetails;
}

export interface RegistryVerificationAdapter {
  readonly adapterKey: VerificationAdapterKey;
  verify(input: NgoVerificationInput): Promise<StandardVerificationResult>;
}

export function buildMatchSummary(
  comparisons: IOfficialFieldComparison[]
): MatchMismatchSummary {
  const matchedFields: string[] = [];
  const partialFields: string[] = [];
  const mismatchedFields: string[] = [];
  const notProvidedFields: string[] = [];

  for (const cmp of comparisons) {
    if (cmp.status === 'match') matchedFields.push(cmp.field);
    else if (cmp.status === 'partial_match') partialFields.push(cmp.field);
    else if (cmp.status === 'mismatch') mismatchedFields.push(cmp.field);
    else if (cmp.status === 'not_provided') notProvidedFields.push(cmp.field);
  }

  return {
    matchedFields,
    partialFields,
    mismatchedFields,
    notProvidedFields,
  };
}

export function mapStandardStatusToLegacyResult(
  status: StandardVerificationStatus
): VerificationResult {
  switch (status) {
    case 'VERIFIED_MATCH':
      return 'verified';
    case 'MISMATCH':
      return 'discrepancy_found';
    case 'SOURCE_UNAVAILABLE':
      return 'source_unavailable';
    case 'MANUAL_VERIFICATION_REQUIRED':
      return 'access_required';
  }
}

export function sanitizeErrorDetails(raw: string, secretsToRedact: string[] = []): string {
  let clean = raw
    .replace(/(api[-_]?key|token|secret|password|authorization)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');

  for (const secret of secretsToRedact) {
    if (secret && secret.length >= 4) {
      clean = clean.split(secret).join('[REDACTED]');
    }
  }

  return clean.slice(0, 480);
}
