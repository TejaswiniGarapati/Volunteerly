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

export const OFFICIAL_SOURCE_UNAVAILABLE_MESSAGE =
  'Official source access is currently unavailable. Please proceed with manual document verification.';

export type VerificationPolicyStatus =
  | 'not_checked'
  | 'source_unavailable'
  | 'manual_verification_required'
  | 'check_completed'
  | 'evidence_reviewed';

export interface PolicyLogLike {
  verificationSource: string;
  verificationMode?: string;
  verificationResult: string;
  standardStatus?: StandardVerificationStatus | string | null;
  verificationOrigin?: VerificationOrigin | string;
  isLiveVerification?: boolean;
  isDemoData?: boolean;
  sourceLabel?: string;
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
  officialSourceCheckOptional: true;
  hasDemoDataOnly: boolean;
  primaryStatus: StandardVerificationStatus | 'PENDING_REVIEW';
  primaryPolicyStatus: VerificationPolicyStatus;
  secondaryStatuses: Array<{
    channel: 'ngo_darpan' | 'fcra_registry';
    source: string;
    status: StandardVerificationStatus | 'PENDING_REVIEW';
    policyStatus: VerificationPolicyStatus;
  }>;
  hasConflict: boolean;
}

export function isDemoVerificationLog(log: PolicyLogLike | null | undefined): boolean {
  if (!log) return false;
  if (log.isDemoData === true) return true;
  if (log.verificationOrigin === 'demo_sample') return true;
  const label = `${log.sourceLabel || ''} ${log.adminRemarks || ''}`;
  return /DEMO\s*\/\s*SAMPLE\s*DATA|\(Demo\)|Synthetic demo/i.test(label);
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

export function derivePolicyStatusFromLog(
  log: PolicyLogLike | null | undefined
): VerificationPolicyStatus {
  if (!log || isDemoVerificationLog(log)) {
    return 'not_checked';
  }
  const std = deriveStandardStatusFromLog(log);
  if (std === 'VERIFIED_MATCH') {
    return isManualReviewLog(log) ? 'evidence_reviewed' : 'check_completed';
  }
  if (std === 'SOURCE_UNAVAILABLE') {
    return 'source_unavailable';
  }
  if (std === 'MANUAL_VERIFICATION_REQUIRED' || std === 'MISMATCH') {
    return 'manual_verification_required';
  }
  return 'not_checked';
}

export function buildVerificationLogDocument(params: {
  ngoUserId: mongoose.Types.ObjectId | string;
  ngoProfileId: mongoose.Types.ObjectId | string;
  registrationNumber: string;
  result: StandardVerificationResult;
  automatedChecks: IAutomatedChecks;
  checkedByAdminId?: mongoose.Types.ObjectId | string | null;
  isDemoData?: boolean;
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
    isDemoData: Boolean(params.isDemoData),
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

/**
 * Evaluates NGO approval eligibility under the Optional Official-Source Verification Policy.
 *
 * Official government registry checks (MCA, State Society, Trust Registry, NGO Darpan, FCRA)
 * are strictly OPTIONAL supplementary tools. Missing checks, SOURCE_UNAVAILABLE,
 * MANUAL_VERIFICATION_REQUIRED, or missing FCRA registration NEVER block NGO approval.
 * Demo/sample records are never treated as authentic government verification results.
 *
 * Only an unresolved authentic MISMATCH discrepancy blocks approval until Admin resolves it
 * via a documented manual verification review.
 */
export function evaluateNgoApprovalPolicy(params: {
  profile: Pick<
    INgoProfile,
    'organizationType' | 'additionalRegistrations'
  >;
  logsNewestFirst: PolicyLogLike[];
}): ApprovalEligibilityReport {
  const {profile, logsNewestFirst} = params;

  const nonPrecheckLogs = logsNewestFirst.filter(
    (log) => log.verificationSource !== 'Automated Pre-Check'
  );
  const realLogs = nonPrecheckLogs.filter((log) => !isDemoVerificationLog(log));
  const hasDemoDataOnly = nonPrecheckLogs.length > 0 && realLogs.length === 0;

  const hasSecondaryDarpan = Boolean(
    profile.organizationType !== 'NGO with NGO Darpan ID' &&
      profile.additionalRegistrations?.darpanId?.trim()
  );
  const hasSecondaryFcra = Boolean(
    profile.organizationType !== 'FCRA Registered Association' &&
      profile.additionalRegistrations?.fcraRegistrationNumber?.trim()
  );

  // Latest authentic (non-demo) log per verification channel
  let latestPrimary: PolicyLogLike | null = null;
  let latestSecondaryDarpan: PolicyLogLike | null = null;
  let latestSecondaryFcra: PolicyLogLike | null = null;

  for (const log of realLogs) {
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
  const primaryPolicyStatus: VerificationPolicyStatus = derivePolicyStatusFromLog(latestPrimary);

  const secondaryStatuses: ApprovalEligibilityReport['secondaryStatuses'] = [];
  if (hasSecondaryDarpan) {
    secondaryStatuses.push({
      channel: 'ngo_darpan',
      source: 'NGO Darpan',
      status: latestSecondaryDarpan
        ? deriveStandardStatusFromLog(latestSecondaryDarpan)
        : 'PENDING_REVIEW',
      policyStatus: derivePolicyStatusFromLog(latestSecondaryDarpan),
    });
  }
  if (hasSecondaryFcra) {
    secondaryStatuses.push({
      channel: 'fcra_registry',
      source: 'MHA FCRA Online',
      status: latestSecondaryFcra
        ? deriveStandardStatusFromLog(latestSecondaryFcra)
        : 'PENDING_REVIEW',
      policyStatus: derivePolicyStatusFromLog(latestSecondaryFcra),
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
      officialSourceCheckOptional: true,
      hasDemoDataOnly,
      hasConflict,
      primaryStatus,
      primaryPolicyStatus,
      secondaryStatuses,
      reason: hasConflict
        ? `Conflicting verification results: ${names} reported MISMATCH while another review passed. Resolve the discrepancy or record an explicit Administrator Manual Verification with remarks and supporting evidence before approval.`
        : `Verification blocked: ${names} reported MISMATCH. Review the submitted documents and record an Administrator Manual Verification with remarks and supporting evidence if the discrepancy is resolved.`,
    };
  }

  if (primaryStatus === 'VERIFIED_MATCH') {
    const isImportedSnapshotPrimary =
      latestPrimary?.verificationOrigin === 'imported_dataset_snapshot';
    const isManualEvidenceReviewed = primaryPolicyStatus === 'evidence_reviewed';
    const detailSuffix = isManualEvidenceReviewed
      ? ' (Evidence reviewed manually by Administrator).'
      : isImportedSnapshotPrimary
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
      officialSourceCheckOptional: true,
      hasDemoDataOnly,
      hasConflict: false,
      primaryStatus,
      primaryPolicyStatus,
      secondaryStatuses,
      reason:
        secondaryStatuses.length > 0
          ? `Ready for approval after document inspection. Primary review complete; optional secondary checks do not block approval${detailSuffix}`
          : `Ready for approval after document inspection. Primary review complete with zero unresolved conflicts${detailSuffix}`,
    };
  }

  if (hasDemoDataOnly) {
    return {
      eligible: true,
      officialSourceCheckOptional: true,
      hasDemoDataOnly: true,
      hasConflict: false,
      primaryStatus: 'PENDING_REVIEW',
      primaryPolicyStatus: 'not_checked',
      secondaryStatuses,
      reason:
        'Only DEMO / SAMPLE DATA records are present (not authentic government verification). Official-source checks are optional — proceed with manual document verification before approving.',
    };
  }

  if (primaryStatus === 'SOURCE_UNAVAILABLE' || primaryStatus === 'MANUAL_VERIFICATION_REQUIRED') {
    return {
      eligible: true,
      officialSourceCheckOptional: true,
      hasDemoDataOnly: false,
      hasConflict: false,
      primaryStatus,
      primaryPolicyStatus,
      secondaryStatuses,
      reason: `${OFFICIAL_SOURCE_UNAVAILABLE_MESSAGE} Official registry cross-checks are optional and do not block NGO approval once submitted documents are verified manually.`,
    };
  }

  return {
    eligible: true,
    officialSourceCheckOptional: true,
    hasDemoDataOnly: false,
    hasConflict: false,
    primaryStatus: 'PENDING_REVIEW',
    primaryPolicyStatus: 'not_checked',
    secondaryStatuses,
    reason:
      'Optional government registry cross-check has not been run (external access not configured). Please inspect the NGO registration proof, representative identity document, and signing-authority evidence manually before approving.',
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
