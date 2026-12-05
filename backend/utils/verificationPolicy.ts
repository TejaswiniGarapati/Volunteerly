import type mongoose from 'mongoose';
import type {INgoProfile} from '../models/NgoProfile.ts';
import type {
  IAutomatedChecks,
  StandardVerificationStatus,
  VerificationMode,
  VerificationOrigin,
  VerificationResult,
  VerificationSourceType,
} from '../models/VerificationLog.ts';
import type {StandardVerificationResult} from '../services/verification/types.ts';

export interface PolicyLogLike {
  verificationSource: string;
  verificationMode?: string;
  verificationResult: string;
  standardStatus?: StandardVerificationStatus | string | null;
  verificationOrigin?: VerificationOrigin | string;
  isLiveVerification?: boolean;
  sourceLastUpdatedAt?: string;
  checkedByAdminId?: unknown;
  supportingEvidence?: string;
  adminRemarks?: string;
  officialQuery?: {
    queryStatus?: string;
    datasetCoverage?: string;
    snapshotAgeDays?: number | null;
  } | null;
}

export interface ApprovalEligibilityReport {
  eligible: boolean;
  reason: string;
  primaryStatus: StandardVerificationStatus | 'PENDING_REVIEW';
  secondaryStatuses: Array<{
    channel: 'ngo_darpan' | 'fcra_registry';
    source: string;
    status: StandardVerificationStatus | 'PENDING_REVIEW';
  }>;
  hasConflict: boolean;
}

export function deriveStandardStatusFromLog(
  log: PolicyLogLike
): StandardVerificationStatus | 'PENDING_REVIEW' {
  if (
    log.standardStatus === 'VERIFIED_MATCH' ||
    log.standardStatus === 'MISMATCH' ||
    log.standardStatus === 'SOURCE_UNAVAILABLE' ||
    log.standardStatus === 'MANUAL_VERIFICATION_REQUIRED'
  ) {
    return log.standardStatus;
  }

  switch (log.verificationResult) {
    case 'verified':
      return 'VERIFIED_MATCH';
    case 'discrepancy_found':
    case 'rejected':
      return 'MISMATCH';
    case 'source_unavailable':
      return 'SOURCE_UNAVAILABLE';
    case 'access_required':
    case 'additional_docs_requested':
      return 'MANUAL_VERIFICATION_REQUIRED';
    default:
      return 'PENDING_REVIEW';
  }
}

export function isManualReviewLog(log: PolicyLogLike): boolean {
  return (
    log.verificationOrigin === 'manual_admin_review' ||
    log.verificationMode === 'manual_fallback'
  );
}

export function buildVerificationLogDocument(params: {
  ngoUserId: mongoose.Types.ObjectId | string;
  ngoProfileId: mongoose.Types.ObjectId | string;
  registrationNumber: string;
  result: StandardVerificationResult;
  automatedChecks: IAutomatedChecks;
  checkedByAdminId?: mongoose.Types.ObjectId | string | null;
}) {
  const {result} = params;
  const verificationMode: VerificationMode =
    result.verificationOrigin === 'imported_dataset_snapshot'
      ? 'imported_dataset_snapshot'
      : result.status === 'MANUAL_VERIFICATION_REQUIRED'
        ? 'source_access_required'
        : 'automated_dataset';

  const sourceType: VerificationSourceType =
    result.verificationOrigin === 'imported_dataset_snapshot'
      ? 'imported_dataset_snapshot'
      : result.verificationOrigin === 'live_api'
        ? 'live_api'
        : result.verificationOrigin === 'periodically_updated_dataset'
          ? 'periodically_updated_dataset'
          : 'live_api_unavailable';

  return {
    ngoUserId: params.ngoUserId,
    ngoProfileId: params.ngoProfileId,
    registrationNumber: params.registrationNumber,
    searchedIdentifier: result.searchedIdentifier || params.registrationNumber,
    verificationSource: result.verificationSource,
    verificationMode,
    sourceType,
    verificationOrigin: result.verificationOrigin,
    isLiveVerification: result.isLiveVerification,
    sourceLabel: result.sourceName,
    officialSourceUrl: result.officialSourceUrl,
    sourceLastUpdatedAt: result.sourceDataLastUpdatedAt,
    referenceDetails: result.searchedIdentifier
      ? `${result.sourceName} · ID ${result.searchedIdentifier}`
      : result.sourceName,
    supportingEvidence: '',
    errorDetailsSafe: result.errorDetailsSafe,
    automatedChecks: params.automatedChecks,
    retrievedAt: result.retrievalTimestamp,
    officialQuery: result.officialQuery,
    dateChecked: result.retrievalTimestamp,
    verificationResult: result.legacyVerificationResult,
    standardStatus: result.status,
    adminRemarks: result.summaryMessage,
    checkedByAdminId: params.checkedByAdminId || null,
  };
}

export function evaluateNgoApprovalPolicy(params: {
  profile: Pick<
    INgoProfile,
    'organizationType' | 'additionalRegistrations'
  >;
  logsNewestFirst: PolicyLogLike[];
}): ApprovalEligibilityReport {
  const {profile, logsNewestFirst} = params;

  const hasSecondaryDarpan = Boolean(
    profile.organizationType !== 'NGO with NGO Darpan ID' &&
      profile.additionalRegistrations?.darpanId?.trim()
  );
  const hasSecondaryFcra = Boolean(
    profile.organizationType !== 'FCRA Registered Association' &&
      profile.additionalRegistrations?.fcraRegistrationNumber?.trim()
  );

  // Latest log per verification channel (logsNewestFirst is sorted createdAt: -1)
  let latestPrimary: PolicyLogLike | null = null;
  let latestSecondaryDarpan: PolicyLogLike | null = null;
  let latestSecondaryFcra: PolicyLogLike | null = null;

  for (const log of logsNewestFirst) {
    if (log.verificationSource === 'Automated Pre-Check') continue;

    if (hasSecondaryDarpan && log.verificationSource === 'NGO Darpan') {
      if (!latestSecondaryDarpan) latestSecondaryDarpan = log;
      continue;
    }
    if (hasSecondaryFcra && log.verificationSource === 'MHA FCRA Online') {
      if (!latestSecondaryFcra) latestSecondaryFcra = log;
      continue;
    }
    if (!latestPrimary) {
      latestPrimary = log;
    }
  }

  const primaryStatus: StandardVerificationStatus | 'PENDING_REVIEW' = latestPrimary
    ? deriveStandardStatusFromLog(latestPrimary)
    : 'PENDING_REVIEW';

  const secondaryStatuses: ApprovalEligibilityReport['secondaryStatuses'] = [];
  if (hasSecondaryDarpan) {
    secondaryStatuses.push({
      channel: 'ngo_darpan',
      source: 'NGO Darpan',
      status: latestSecondaryDarpan
        ? deriveStandardStatusFromLog(latestSecondaryDarpan)
        : 'PENDING_REVIEW',
    });
  }
  if (hasSecondaryFcra) {
    secondaryStatuses.push({
      channel: 'fcra_registry',
      source: 'MHA FCRA Online',
      status: latestSecondaryFcra
        ? deriveStandardStatusFromLog(latestSecondaryFcra)
        : 'PENDING_REVIEW',
    });
  }

  const allStatuses = [
    {label: `Primary (${profile.organizationType})`, status: primaryStatus},
    ...secondaryStatuses.map((s) => ({label: `Secondary (${s.source})`, status: s.status})),
  ];

  const mismatchedChannels = allStatuses.filter((s) => s.status === 'MISMATCH');
  const verifiedChannels = allStatuses.filter((s) => s.status === 'VERIFIED_MATCH');
  const hasConflict =
    mismatchedChannels.length > 0 && verifiedChannels.length > 0;

  if (mismatchedChannels.length > 0) {
    const names = mismatchedChannels.map((m) => m.label).join(', ');
    return {
      eligible: false,
      hasConflict,
      primaryStatus,
      secondaryStatuses,
      reason: hasConflict
        ? `Conflicting verification results: ${names} reported MISMATCH while another check passed. Resolve the discrepancy or record an explicit Administrator Manual Verification with remarks and supporting evidence before approval.`
        : `Verification blocked: ${names} reported MISMATCH. Re-verify or record an Administrator Manual Verification with remarks and supporting evidence if resolved.`,
    };
  }

  // Primary must be VERIFIED_MATCH (either from official matched dataset/API or manual admin verification with remarks+evidence)
  if (primaryStatus !== 'VERIFIED_MATCH') {
    return {
      eligible: false,
      hasConflict: false,
      primaryStatus,
      secondaryStatuses,
      reason:
        primaryStatus === 'SOURCE_UNAVAILABLE'
          ? 'Primary source returned SOURCE_UNAVAILABLE (neither verified nor a mismatch). Run verification again or record a Manual Verification Decision with mandatory remarks and supporting evidence.'
          : primaryStatus === 'MANUAL_VERIFICATION_REQUIRED'
            ? 'Primary registration requires Manual Verification. Inspect private Cloudinary documents and record a Manual Verification Decision with mandatory remarks and supporting evidence.'
            : 'Run "Official Source Pre-Checks" or record a Manual Verification Decision with mandatory remarks and supporting evidence before approval.',
    };
  }

  // Claimed secondary registrations cannot be left unverified
  const unverifiedSecondary = secondaryStatuses.filter(
    (s) => s.status !== 'VERIFIED_MATCH'
  );
  if (unverifiedSecondary.length > 0) {
    const labels = unverifiedSecondary
      .map((s) => `${s.source} (${s.status})`)
      .join(', ');
    return {
      eligible: false,
      hasConflict: false,
      primaryStatus,
      secondaryStatuses,
      reason: `Primary registration is verified, but optional secondary registration(s) [${labels}] require either an official VERIFIED_MATCH or a Manual Verification Decision confirming the uploaded certificate with remarks and supporting evidence.`,
    };
  }

  const isImportedSnapshotPrimary =
    latestPrimary?.verificationOrigin === 'imported_dataset_snapshot';
  const snapshotMetaSuffix = isImportedSnapshotPrimary
    ? ` (Non-live imported MCA snapshot dated ${
        latestPrimary?.sourceLastUpdatedAt || 'unknown'
      }${
        latestPrimary?.officialQuery?.datasetCoverage
          ? `, coverage: ${latestPrimary.officialQuery.datasetCoverage}`
          : ''
      }${
        typeof latestPrimary?.officialQuery?.snapshotAgeDays === 'number'
          ? `, ${latestPrimary.officialQuery.snapshotAgeDays} day(s) old`
          : ''
      } — never auto-approved; inspect uploaded documents before clicking Approve).`
    : '.';

  return {
    eligible: true,
    hasConflict: false,
    primaryStatus,
    secondaryStatuses,
    reason:
      secondaryStatuses.length > 0
        ? `Primary and all optional secondary registrations verified with zero unresolved conflicts${snapshotMetaSuffix}`
        : `Primary registration verified with zero unresolved conflicts${snapshotMetaSuffix}`,
  };
}

export function mapManualResultToStandardStatus(
  result: VerificationResult
): StandardVerificationStatus {
  switch (result) {
    case 'verified':
      return 'VERIFIED_MATCH';
    case 'discrepancy_found':
    case 'rejected':
      return 'MISMATCH';
    case 'source_unavailable':
      return 'SOURCE_UNAVAILABLE';
    default:
      return 'MANUAL_VERIFICATION_REQUIRED';
  }
}
