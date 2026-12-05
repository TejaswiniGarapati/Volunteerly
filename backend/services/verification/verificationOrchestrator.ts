import {
  getActiveMcaSnapshotSummary,
  lookupImportedMcaByCin,
} from '../mcaDatasetService.ts';
import {mcaRegistryService} from '../mcaRegistryService.ts';
import {fcraRegistryService} from './fcraRegistryService.ts';
import {ngoDarpanService} from './ngoDarpanService.ts';
import {stateSocietyRegistryService} from './stateSocietyRegistryService.ts';
import {trustRegistryService} from './trustRegistryService.ts';
import type {
  NgoVerificationInput,
  RegistryVerificationAdapter,
  StandardVerificationResult,
  VerificationAdapterKey,
} from './types.ts';

const ADAPTER_REGISTRY: Record<VerificationAdapterKey, RegistryVerificationAdapter> = {
  mcaRegistryService,
  stateSocietyRegistryService,
  trustRegistryService,
  ngoDarpanService,
  fcraRegistryService,
};

function enrichInputForAdapter(
  adapterKey: VerificationAdapterKey,
  input: NgoVerificationInput
): NgoVerificationInput {
  if (adapterKey !== 'mcaRegistryService') {
    return input;
  }
  return {
    ...input,
    importedMcaLookup: input.importedMcaLookup || lookupImportedMcaByCin,
    importedMcaSnapshotMeta:
      input.importedMcaSnapshotMeta || getActiveMcaSnapshotSummary,
  };
}

export function selectPrimaryAdapterKey(
  organizationType: string
): VerificationAdapterKey {
  switch (organizationType) {
    case 'Section 8 Company':
      return 'mcaRegistryService';
    case 'Registered Society':
    case 'Society':
      return 'stateSocietyRegistryService';
    case 'Registered Trust':
    case 'Trust':
      return 'trustRegistryService';
    case 'NGO with NGO Darpan ID':
      return 'ngoDarpanService';
    case 'FCRA Registered Association':
      return 'fcraRegistryService';
    default:
      return 'ngoDarpanService';
  }
}

function applySection8UnavailableFallback(
  adapterKey: VerificationAdapterKey,
  result: StandardVerificationResult
): StandardVerificationResult {
  if (
    adapterKey !== 'mcaRegistryService' ||
    result.status !== 'SOURCE_UNAVAILABLE'
  ) {
    return result;
  }

  const rawReason = result.errorDetailsSafe || result.summaryMessage;
  const fallbackSummary =
    'Official MCA source/dataset is currently unavailable. Section 8 Company verification fell back to MANUAL_VERIFICATION_REQUIRED — inspect the uploaded Certificate of Incorporation and record an audited Manual Verification Decision with official source, reference number, verification date, result, remarks, and supporting evidence.';

  return {
    ...result,
    status: 'MANUAL_VERIFICATION_REQUIRED',
    legacyVerificationResult: 'access_required',
    verificationOrigin: 'none',
    isLiveVerification: false,
    errorDetailsSafe: rawReason,
    summaryMessage: fallbackSummary,
    officialQuery: {
      ...result.officialQuery,
      message: `${fallbackSummary}${rawReason ? ` (${rawReason})` : ''}`,
    },
  };
}

export async function runPrimaryVerification(
  input: NgoVerificationInput
): Promise<StandardVerificationResult> {
  const adapterKey = selectPrimaryAdapterKey(input.organizationType);
  const result = await ADAPTER_REGISTRY[adapterKey].verify(
    enrichInputForAdapter(adapterKey, input)
  );
  return applySection8UnavailableFallback(adapterKey, result);
}

export async function runVerificationByAdapter(
  adapterKey: VerificationAdapterKey,
  input: NgoVerificationInput
): Promise<StandardVerificationResult> {
  const result = await ADAPTER_REGISTRY[adapterKey].verify(
    enrichInputForAdapter(adapterKey, input)
  );
  return applySection8UnavailableFallback(adapterKey, result);
}

export async function runMultiSourceNgoVerification(
  input: NgoVerificationInput
): Promise<{
  primaryResult: StandardVerificationResult;
  secondaryResults: StandardVerificationResult[];
}> {
  const primaryAdapter = selectPrimaryAdapterKey(input.organizationType);
  const rawPrimaryResult = await ADAPTER_REGISTRY[primaryAdapter].verify(
    enrichInputForAdapter(primaryAdapter, input)
  );
  const primaryResult = applySection8UnavailableFallback(
    primaryAdapter,
    rawPrimaryResult
  );
  const secondaryResults: StandardVerificationResult[] = [];

  if (
    primaryAdapter !== 'ngoDarpanService' &&
    input.additionalRegistrations?.darpanId?.trim()
  ) {
    secondaryResults.push(
      await ngoDarpanService.verify({
        ...input,
        searchedIdentifierOverride: input.additionalRegistrations.darpanId.trim(),
      })
    );
  }

  if (
    primaryAdapter !== 'fcraRegistryService' &&
    input.additionalRegistrations?.fcraRegistrationNumber?.trim()
  ) {
    secondaryResults.push(
      await fcraRegistryService.verify({
        ...input,
        searchedIdentifierOverride:
          input.additionalRegistrations.fcraRegistrationNumber.trim(),
      })
    );
  }

  return {
    primaryResult,
    secondaryResults,
  };
}
