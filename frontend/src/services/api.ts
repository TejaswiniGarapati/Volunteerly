import type {
  AssignmentStatus,
  ProfileCompletionDto,
  ProgrammeCommitmentPolicyDto,
  ProgrammeDayOfWeek,
  ProgrammeWeeklyScheduleSlotDto,
  ScheduleMatchStatus,
  WeeklyAvailabilityDto,
} from '../utils/volunteerAvailability';

export type PublicHealthState = 'ready' | 'degraded' | 'unavailable';

export interface HealthResponse {
  success: boolean;
  platform: string;
  timestamp: string;
  status: PublicHealthState;
  overallStatus: PublicHealthState;
  services: {
    mongodb: {status: PublicHealthState};
    cloudinary: {status: 'ready' | 'unavailable'};
    mailer: {
      status: 'ready' | 'unavailable';
      provider?: 'gmail_api' | 'resend' | 'none';
      configured?: boolean;
      gmailConfigured?: boolean;
      resendConfigured?: boolean;
      accessTokenVerified?: boolean;
    };
  };
}

export type UserRole = 'admin' | 'ngo' | 'student';
export type AccountStatus =
  | 'pending'
  | 'more_docs_needed'
  | 'approved'
  | 'rejected'
  | 'suspended';

export interface ProfileImageAssetDto {
  publicId?: string;
  resourceType?: string;
  format?: string;
  url: string;
  thumbnailUrl?: string;
  bytes?: number;
  width?: number;
  height?: number;
  uploadedAt?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  uniquePlatformId: string | null;
  status: AccountStatus;
  mustChangePassword: boolean;
  approvedAt?: string | null;
  lastLoginAt?: string | null;
  profileImage?: ProfileImageAssetDto | null;
  createdAt?: string;
}

export interface DocumentMetadata {
  _id: string;
  docType: string;
  originalName: string;
  mimeType: string;
  bytes: number;
  accessMode: 'authenticated';
  verificationStatus?: 'pending' | 'approved' | 'rejected' | 'replacement_requested';
  reviewNote?: string;
  reviewedAt?: string | null;
  uploadedAt: string;
}

export interface DocumentChecklistSlotDto {
  key: string;
  label: string;
  required: boolean;
  acceptedDocTypes: string[];
  uploaded: boolean;
  approved: boolean;
  status: 'missing' | 'pending' | 'approved' | 'rejected' | 'replacement_requested';
  documentIds: string[];
}

export interface DocumentChecklistDto {
  complete: boolean;
  allApproved: boolean;
  missing: string[];
  slots: DocumentChecklistSlotDto[];
}

export interface StudentProfileDto {
  _id: string;
  fullName: string;
  phone: string;
  institution: string;
  department: string;
  yearOfStudy: string;
  studentRollNumber: string;
  skills: string[];
  bio: string;
  documents: DocumentMetadata[];
  totalCredits: number;
  profileImage?: ProfileImageAssetDto | null;
  collegeVerificationStatus?: string;
  collegeVerifiedAt?: string | null;
  graduationMonth?: number | null;
  graduationYear?: number | null;
  graduationLabel?: string;
  educationClassification?: 'student' | 'graduate' | 'pending_graduation_info';
  educationClassificationLabel?: string;
  missingGraduationInfo?: boolean;
  graduationReviewStatus?: 'none' | 'pending_review' | 'approved' | 'rejected';
}

export interface NgoAdditionalRegistrationsDto {
  darpanId?: string;
  fcraRegistrationNumber?: string;
  fcraValidUntil?: string;
  fcraCategory?: string;
}

export interface NgoProfileDto {
  _id: string;
  organizationName: string;
  registrationNumber: string;
  organizationType: string;
  city: string;
  state?: string;
  district?: string;
  registrationYear?: string;
  registeringAuthority?: string;
  incorporationDate?: string;
  additionalRegistrations?: NgoAdditionalRegistrationsDto;
  address: string;
  website: string;
  contactPersonName: string;
  contactPhone: string;
  authorizedSignatoryName?: string;
  authorizedSignatoryDesignation?: string;
  certificateIssuanceAuthorized?: boolean;
  signatoryUpdatedAt?: string | null;
  missionStatement: string;
  logoImage?: ProfileImageAssetDto | null;
  headProfileImage?: ProfileImageAssetDto | null;
  registrationVerificationStatus?: string;
  identityDetailsVerificationStatus?: string;
  representativeVerificationStatus?: string;
  signingAuthorityVerificationStatus?: string;
  signingAuthorityProofNote?: string;
  documents: DocumentMetadata[];
}

export type StandardVerificationStatus =
  | 'VERIFIED_MATCH'
  | 'MISMATCH'
  | 'SOURCE_UNAVAILABLE'
  | 'MANUAL_VERIFICATION_REQUIRED';

export type VerificationOrigin =
  | 'live_api'
  | 'periodically_updated_dataset'
  | 'imported_dataset_snapshot'
  | 'manual_admin_review'
  | 'demo_sample'
  | 'none';

export interface OfficialFieldComparisonDto {
  field: string;
  label: string;
  submittedValue: string;
  retrievedValue: string;
  status: 'match' | 'partial_match' | 'mismatch' | 'not_provided' | 'info_only';
  notes: string;
}

export interface OfficialRetrievedRecordDto {
  cin: string;
  companyName: string;
  companyStatus: string;
  companyCategory: string;
  companySubCategory: string;
  companyClass: string;
  incorporationDate: string;
  registeredState: string;
  registeredOfficeAddress: string;
  rocCode: string;
  industrialClassification: string;
  rawFields?: Record<string, unknown> | null;
}

export interface OfficialQueryDto {
  queryStatus:
    | 'matched'
    | 'partial_mismatch'
    | 'mismatch'
    | 'not_found'
    | 'invalid_cin'
    | 'invalid_identifier'
    | 'auth_failed'
    | 'rate_limited'
    | 'source_unavailable'
    | 'not_configured'
    | 'access_required';
  httpStatus: number | null;
  resourceId: string;
  datasetTitle: string;
  datasetUpdatedAt: string;
  datasetCoverage?: string;
  snapshotAgeDays?: number | null;
  importId?: string;
  message: string;
  retrievedRecord: OfficialRetrievedRecordDto | null;
  comparisons: OfficialFieldComparisonDto[];
}

export interface VerificationLogDto {
  _id: string;
  registrationNumber: string;
  searchedIdentifier?: string;
  verificationSource: string;
  verificationMode?: string;
  sourceType?: string;
  verificationOrigin?: VerificationOrigin;
  isLiveVerification?: boolean;
  isDemoData?: boolean;
  sourceLabel?: string;
  officialSourceUrl?: string;
  sourceLastUpdatedAt?: string;
  referenceDetails: string;
  supportingEvidence?: string;
  errorDetailsSafe?: string;
  automatedChecks: {
    regFormatValid: boolean;
    duplicateRegFound: boolean;
    docsUploadedValid: boolean;
    notes: string;
    checkedAt: string;
  };
  retrievedAt?: string | null;
  officialQuery?: OfficialQueryDto | null;
  dateChecked: string;
  verificationResult: string;
  standardStatus?: StandardVerificationStatus | null;
  adminRemarks: string;
  checkedByAdminId?: string | null;
  createdAt: string;
}

export type VerificationPolicyStatus =
  | 'not_checked'
  | 'source_unavailable'
  | 'manual_verification_required'
  | 'check_completed'
  | 'evidence_reviewed';

export interface ApprovalEligibilityDto {
  eligible: boolean;
  reason: string;
  officialSourceCheckOptional?: boolean;
  hasDemoDataOnly?: boolean;
  primaryStatus: StandardVerificationStatus | 'PENDING_REVIEW';
  primaryPolicyStatus?: VerificationPolicyStatus;
  secondaryStatuses: Array<{
    channel: 'ngo_darpan' | 'fcra_registry';
    source: string;
    status: StandardVerificationStatus | 'PENDING_REVIEW';
    policyStatus?: VerificationPolicyStatus;
  }>;
  hasConflict: boolean;
}

export interface VerificationBadgeItemDto {
  code: string;
  label: string;
  description: string;
  earned: boolean;
  verifiedAt?: string | null;
  impliesGovernmentEndorsement: false;
  scope: 'platform_review';
}

export interface VerificationHistoryEntryDto {
  fromState: string;
  toState: string;
  reason: string;
  actorRole: 'admin' | 'ngo' | 'student' | 'system';
  changedAt: string;
}

export interface StudentIdentitySummaryDto {
  method: string;
  status: string;
  consentGiven: boolean;
  maskedLast4?: string;
  providerReference?: string;
  verifiedAt?: string | null;
  notes?: string;
}

export interface VerificationQueueItem {
  user: AuthUser & {
    verificationState?: string;
    allowedNextStates?: string[];
    verificationExpiresAt?: string | null;
    verificationReviewedAt?: string | null;
    verificationHistory?: VerificationHistoryEntryDto[];
    identityVerification?: StudentIdentitySummaryDto | null;
    tempPasswordUsed: boolean;
    tempPasswordExpiresAt: string | null;
    rejectionReason: string | null;
    additionalDocsRequestedNote: string | null;
  };
  profile: StudentProfileDto | NgoProfileDto | null;
  documentChecklist?: DocumentChecklistDto | null;
  verificationBadges?: VerificationBadgeItemDto[];
  verificationLogs: VerificationLogDto[];
  approvalEligibility?: ApprovalEligibilityDto | null;
}

export interface EmailDeliveryStatus {
  sent: boolean;
  messageId?: string;
  error?: string;
}

export interface BootstrapStatusResponse {
  success: boolean;
  adminInitialized: boolean;
  bootstrapKeyConfigured: boolean;
  jwtSecretConfigured: boolean;
}

const DEFAULT_PRODUCTION_API_BASE_URL = 'https://volunteerly-backend.onrender.com';

interface ViteImportMetaEnv {
  VITE_API_BASE_URL?: string;
  PROD?: boolean;
  MODE?: string;
}

function readViteMetaEnv(): ViteImportMetaEnv | undefined {
  return (import.meta as ImportMeta & {env?: ViteImportMetaEnv}).env;
}

export function normalizeApiBaseUrl(rawBaseUrl?: string | null): string {
  const trimmed = String(rawBaseUrl || '').trim();
  if (!trimmed) {
    return '';
  }
  const withoutTrailingSlashes = trimmed.replace(/\/+$/, '');
  return withoutTrailingSlashes.replace(/\/api$/i, '');
}

export function resolveApiBaseUrl(overrideEnv?: ViteImportMetaEnv): string {
  const metaEnv = overrideEnv ?? readViteMetaEnv();
  const configured = normalizeApiBaseUrl(metaEnv?.VITE_API_BASE_URL);
  if (configured) {
    return configured;
  }
  if (metaEnv?.PROD || metaEnv?.MODE === 'production') {
    return DEFAULT_PRODUCTION_API_BASE_URL;
  }
  return '';
}

export function buildApiUrl(path: string, overrideBaseUrl?: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const baseUrl =
    overrideBaseUrl !== undefined
      ? normalizeApiBaseUrl(overrideBaseUrl)
      : resolveApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (!baseUrl) {
    return normalizedPath;
  }
  if (
    baseUrl.toLowerCase().endsWith('/api') &&
    normalizedPath.toLowerCase().startsWith('/api/')
  ) {
    return `${baseUrl}${normalizedPath.slice(4)}`;
  }
  return `${baseUrl}${normalizedPath}`;
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(
      payload?.error || `Request failed with HTTP ${response.status}`
    ) as Error & {status?: number};
    err.status = response.status;
    throw err;
  }
  return payload as T;
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const targetUrl = buildApiUrl(path);
  try {
    return await fetch(targetUrl, init);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Network error';
    throw new Error(
      `Network connection error (${rawMsg}). Ensure the backend server is reachable and any uploaded file is local and under 5 MB.`
    );
  }
}

function authHeaders(token: string | null): Record<string, string> {
  return token ? {Authorization: `Bearer ${token}`} : {};
}

export async function fetchHealthStatus(): Promise<HealthResponse> {
  const res = await apiFetch('/api/health', {
    method: 'GET',
    credentials: 'include',
    headers: {Accept: 'application/json'},
  });
  return parseApiResponse<HealthResponse>(res);
}

export async function fetchBootstrapStatus(): Promise<BootstrapStatusResponse> {
  const res = await apiFetch('/api/auth/bootstrap-status', {
    method: 'GET',
    credentials: 'include',
  });
  return parseApiResponse<BootstrapStatusResponse>(res);
}

export async function bootstrapAdmin(params: {
  bootstrapKey: string;
  email: string;
  password: string;
}): Promise<{
  success: boolean;
  message: string;
  token: string;
  user: AuthUser;
}> {
  const res = await apiFetch('/api/auth/admin-bootstrap', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(params),
  });
  return parseApiResponse(res);
}

export async function registerStudent(formData: FormData): Promise<{
  success: boolean;
  message: string;
}> {
  const res = await apiFetch('/api/auth/register/student', {
    method: 'POST',
    credentials: 'include',
    body: formData,
  });
  return parseApiResponse(res);
}

export async function registerNgo(formData: FormData): Promise<{
  success: boolean;
  message: string;
}> {
  const res = await apiFetch('/api/auth/register/ngo', {
    method: 'POST',
    credentials: 'include',
    body: formData,
  });
  return parseApiResponse(res);
}

export async function resubmitDocuments(formData: FormData): Promise<{
  success: boolean;
  message: string;
}> {
  const res = await apiFetch('/api/auth/resubmit-documents', {
    method: 'POST',
    credentials: 'include',
    body: formData,
  });
  return parseApiResponse(res);
}

export async function reviewAdminDocumentApi(
  token: string | null,
  userId: string,
  docId: string,
  body: {
    decision: 'approved' | 'rejected' | 'replacement_requested';
    note?: string;
  }
): Promise<{
  success: boolean;
  message: string;
  document: DocumentMetadata;
  documentChecklist: DocumentChecklistDto;
  badges: VerificationBadgeItemDto[];
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/documents/${encodeURIComponent(docId)}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      credentials: 'include',
      body: JSON.stringify(body),
    }
  );
  return parseApiResponse(res);
}

export async function login(params: {
  identifier: string;
  password: string;
}): Promise<{
  success: boolean;
  mustChangePassword: boolean;
  message?: string;
  token: string;
  user: AuthUser;
}> {
  const res = await apiFetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(params),
  });
  return parseApiResponse(res);
}

export async function changePassword(
  token: string | null,
  params: {currentPassword?: string; newPassword: string}
): Promise<{
  success: boolean;
  mustChangePassword: boolean;
  message: string;
  token: string;
  user: AuthUser;
}> {
  const res = await apiFetch('/api/auth/change-password', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify(params),
  });
  return parseApiResponse(res);
}

export async function fetchMe(token: string | null): Promise<{
  success: boolean;
  mustChangePassword: boolean;
  user: AuthUser;
  profile: StudentProfileDto | NgoProfileDto | null;
}> {
  const res = await apiFetch('/api/auth/me', {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...authHeaders(token),
    },
  });
  return parseApiResponse(res);
}

export async function logout(token: string | null): Promise<void> {
  await apiFetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(token),
  });
}

export async function fetchAdminVerifications(
  token: string | null,
  role: string,
  status: string,
  options?: {page?: number; limit?: number; q?: string; verificationState?: string}
): Promise<{
  success: boolean;
  count: number;
  items: VerificationQueueItem[];
  pagination?: PaginationDto;
}> {
  const params = new URLSearchParams({role, status});
  if (options?.page) params.set('page', String(options.page));
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.q) params.set('q', options.q);
  if (options?.verificationState && options.verificationState !== 'all') {
    params.set('verificationState', options.verificationState);
  }
  const res = await apiFetch(`/api/admin/verifications?${params.toString()}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchAdminDocumentBlob(
  token: string | null,
  userId: string,
  docId: string
): Promise<{blobUrl: string; contentType: string}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/documents/${encodeURIComponent(docId)}/preview`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  if (!res.ok) {
    const errPayload = await res.json().catch(() => null);
    throw new Error(
      errPayload?.error || `Document preview failed (HTTP ${res.status})`
    );
  }
  const blob = await res.blob();
  const contentType = res.headers.get('content-type') || blob.type;
  return {
    blobUrl: URL.createObjectURL(blob),
    contentType,
  };
}

export async function triggerOfficialNgoVerification(
  token: string | null,
  userId: string,
  payload: {
    source?:
      | 'all'
      | 'mca_datagovin'
      | 'state_society'
      | 'trust_registry'
      | 'ngo_darpan'
      | 'fcra_registry'
      | 'ap_igrs_society';
    identifierOverride?: string;
    cin?: string;
  }
): Promise<{
  success: boolean;
  message: string;
  verificationLog: VerificationLogDto;
  verificationLogs?: VerificationLogDto[];
  approvalEligibility?: ApprovalEligibilityDto;
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/verify-official`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function recordNgoVerificationLog(
  token: string | null,
  userId: string,
  payload: {
    verificationSource: string;
    referenceNumber?: string;
    referenceDetails: string;
    supportingEvidence: string;
    searchedIdentifier?: string;
    dateChecked: string;
    verificationResult: string;
    adminRemarks: string;
  }
): Promise<{success: boolean; message: string; verificationLog: VerificationLogDto}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/ngo-log`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function approveApplication(
  token: string | null,
  userId: string
): Promise<{
  success: boolean;
  message: string;
  uniquePlatformId: string;
  tempPasswordExpiresAt: string;
  emailDelivery: EmailDeliveryStatus;
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/approve`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function rejectApplication(
  token: string | null,
  userId: string,
  reason: string
): Promise<{
  success: boolean;
  message: string;
  emailDelivery: EmailDeliveryStatus;
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/reject`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({reason}),
    }
  );
  return parseApiResponse(res);
}

export async function requestAdditionalDocuments(
  token: string | null,
  userId: string,
  remarks: string
): Promise<{
  success: boolean;
  message: string;
  emailDelivery: EmailDeliveryStatus;
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/request-documents`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({remarks}),
    }
  );
  return parseApiResponse(res);
}

export async function reissueTempPassword(
  token: string | null,
  userId: string
): Promise<{
  success: boolean;
  message: string;
  tempPasswordExpiresAt: string;
  emailDelivery: EmailDeliveryStatus;
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/reissue-temp-password`,
    {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function adminUpdateNgoSignatoryApi(
  token: string | null,
  userId: string,
  payload: {
    authorizedSignatoryName?: string;
    authorizedSignatoryDesignation?: string;
    certificateIssuanceAuthorized?: boolean;
    reason?: string;
  }
): Promise<{
  success: boolean;
  message: string;
  profile: {
    _id: string;
    authorizedSignatoryName: string;
    authorizedSignatoryDesignation: string;
    certificateIssuanceAuthorized: boolean;
    signatoryUpdatedAt: string | null;
  };
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/signatory`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchAdminAuditLogs(
  token: string | null,
  options?: {
    page?: number;
    limit?: number;
    action?: string;
    actorRole?: 'admin' | 'ngo' | 'student' | 'system' | '';
    startDate?: string;
    endDate?: string;
  }
): Promise<{
  success: boolean;
  logs: Array<{
    _id: string;
    actorRole: string;
    action: string;
    details: Record<string, unknown>;
    createdAt: string;
  }>;
  pagination?: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (options?.page) params.set('page', String(options.page));
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.action?.trim()) params.set('action', options.action.trim());
  if (options?.actorRole) params.set('actorRole', options.actorRole);
  if (options?.startDate) params.set('startDate', options.startDate);
  if (options?.endDate) params.set('endDate', options.endDate);
  const qs = params.toString();
  const res = await apiFetch(`/api/admin/audit-logs${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export interface McaDatasetImportDto {
  _id: string;
  sourceUrl: string;
  sourceLabel: string;
  fileName: string;
  fileFormat: 'csv' | 'json';
  fileSizeBytes: number;
  datasetDate: string;
  datasetDateIso: string;
  downloadedAt: string;
  importedAt: string;
  coverage: string;
  status: 'staging' | 'validating' | 'active' | 'superseded' | 'failed' | 'rolled_back';
  isActiveSnapshot: boolean;
  recordCount: number;
  insertedCount: number;
  updatedCount: number;
  skippedOlderCount: number;
  rejectedCount: number;
  duplicateCount: number;
  validationErrors: Array<{rowNumber: number; cin: string; reason: string}>;
  errorSummary: string;
}

export interface ActiveMcaSnapshotSummaryDto {
  importId: string;
  datasetSource: string;
  sourceUrl: string;
  datasetDate: string;
  dataCoverage: string;
  snapshotAgeDays: number;
  activeRecordCount: number;
}

export async function fetchMcaDatasetImports(token: string | null): Promise<{
  success: boolean;
  activeSummary: ActiveMcaSnapshotSummaryDto | null;
  imports: McaDatasetImportDto[];
}> {
  const res = await apiFetch('/api/admin/mca-datasets/imports', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function uploadMcaDatasetImportApi(
  token: string | null,
  formData: FormData
): Promise<{
  success: boolean;
  message: string;
  promotionMode: string;
  importRecord: McaDatasetImportDto;
}> {
  const res = await apiFetch('/api/admin/mca-datasets/import', {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(token),
    body: formData,
  });
  return parseApiResponse(res);
}

export async function rollbackMcaDatasetImportApi(
  token: string | null,
  importId: string
): Promise<{
  success: boolean;
  message: string;
  deactivatedCount: number;
  restoredCount: number;
}> {
  const res = await apiFetch(
    `/api/admin/mca-datasets/imports/${encodeURIComponent(importId)}/rollback`,
    {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

// ============================================================================
// Step 4: Student Portal, Event Discovery & NGO Event Management APIs
// ============================================================================

export type EventStatus = 'draft' | 'published' | 'ongoing' | 'completed' | 'cancelled';
export type CreditAwardMode = 'per_event' | 'per_hour';
export type RegistrationStatus = 'pending' | 'waitlisted' | 'approved' | 'rejected' | 'cancelled';
export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'assigned' | 'in_progress' | 'completed';
export type AttendanceStatus = 'present' | 'absent' | 'excused';
export type AttendanceVerificationStatus = 'marked' | 'verified';
export type CreditTransactionType = 'earned' | 'bonus' | 'reversal' | 'adjustment';

export interface PaginationDto {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface EventSummaryNgoDto {
  organizationName: string;
  organizationType: string;
  city: string;
  state?: string;
  website?: string;
  missionStatement?: string;
}

export interface EventDto {
  _id: string;
  ngoUserId: string;
  title: string;
  description: string;
  category: string;
  sector?: string | null;
  sectorOtherDescription?: string | null;
  sectorDisplay?: string;
  sectorClassificationStatus?: 'classified' | 'requires_classification';
  applicantCategory?: 'students_only' | 'non_students_only' | 'both';
  applicantCategoryLabel?: string;
  isLegacyApplicantCategory?: boolean;
  myEligibility?: {
    eligible: boolean;
    code: 'ELIGIBLE' | 'STUDENTS_ONLY' | 'NON_STUDENTS_ONLY' | 'GRADUATION_INFO_REQUIRED';
    applicantCategory: 'students_only' | 'non_students_only' | 'both';
    applicantCategoryLabel: string;
    classification: 'student' | 'graduate' | 'pending_graduation_info';
    classificationLabel: string;
    reason: string;
  } | null;
  location: string;
  isRemote: boolean;
  startDate: string;
  endDate: string;
  registrationDeadline: string;
  maxVolunteers: number;
  overflowBuffer?: number;
  minVolunteers?: number | null;
  waitlistEnabled?: boolean;
  registeredCount: number;
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
  requiredSkills: string[];
  status: EventStatus;
  publishedAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string;
  eventTimezone?: string;
  applicationScheduleMode?: 'enforced' | 'legacy';
  applicationOpenAt?: string | null;
  originalApplicationCloseAt?: string | null;
  extendedApplicationCloseAt?: string | null;
  applicationCloseAt?: string | null;
  extensionCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveredEventDto extends EventDto {
  spotsRemaining: number;
  waitlistAvailable?: boolean;
  registrationNotice?: import('../utils/registrationMessages').RegistrationNotice | null;
  ngo: EventSummaryNgoDto | null;
  myRegistration: {
    _id: string;
    status: RegistrationStatus;
    registeredAt: string;
    motivationNote?: string;
    rejectionReason?: string;
  } | null;
}

export interface StudentDashboardStatsDto {
  totalRegistrations: number;
  approvedRegistrations: number;
  completedTasks: number;
  totalHoursServed: number;
  totalCredits: number;
}

export interface StudentRegistrationItemDto {
  _id: string;
  eventId: string;
  studentUserId: string;
  status: RegistrationStatus;
  legacyStatus?: string;
  motivationNote: string;
  registeredAt: string;
  reviewedAt?: string | null;
  rejectionReason?: string;
  cancelledAt?: string | null;
  cancellationReason?: string;
  waitlistPosition?: number | null;
  waitlistedAt?: string | null;
  seatOfferedAt?: string | null;
  seatOfferExpiresAt?: string | null;
  event: {
    _id: string;
    title: string;
    category: string;
    location: string;
    isRemote: boolean;
    startDate: string;
    endDate: string;
    registrationDeadline: string;
    status: EventStatus;
    creditAwardMode: CreditAwardMode;
    creditsOffered: number;
    maxCreditsPerEvent: number;
    ngo: EventSummaryNgoDto | null;
  } | null;
  attendance: {
    _id: string;
    status: AttendanceStatus;
    hoursServed: number;
    verificationStatus: AttendanceVerificationStatus;
    verifiedAt?: string | null;
  } | null;
  netCreditsEarned: number;
}

export type TaskProofStatus =
  | 'not_required'
  | 'awaiting_submission'
  | 'pending_review'
  | 'changes_requested'
  | 'rejected'
  | 'approved';

export type TaskProofSubmissionStatus =
  | 'pending_review'
  | 'changes_requested'
  | 'rejected'
  | 'approved';

export interface TaskProofConfigDto {
  required: boolean;
  instructions: string;
  minImages: number;
  maxImages: number;
  maxFileSizeBytes: number;
}

export interface TaskProofImageDto {
  _id: string;
  format: string;
  bytes: number;
  originalName: string;
  mimeType: string;
  uploadedAt: string;
  previewUrl: string;
}

export interface TaskProofSubmissionDto {
  _id: string;
  submissionNumber: number;
  submittedByStudentId: string;
  submittedAt: string;
  note: string;
  status: TaskProofSubmissionStatus;
  reviewNote: string;
  reviewedByUserId: string | null;
  reviewedByRole: 'ngo' | 'admin' | null;
  reviewedAt: string | null;
  images: TaskProofImageDto[];
}

export interface AdminTaskProofAuditItemDto {
  _id: string;
  action: string;
  actorRole: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AdminTaskProofItemDto {
  _id: string;
  eventId: string;
  ngoUserId: string;
  assignedToStudentId: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate?: string | null;
  completedAt?: string | null;
  proofConfig?: TaskProofConfigDto;
  proofStatus?: TaskProofStatus;
  proofSubmissions?: TaskProofSubmissionDto[];
  latestSubmissionId?: string | null;
  approvedSubmissionId?: string | null;
  createdAt: string;
  updatedAt: string;
  event: {
    _id: string;
    title: string;
    status: EventStatus;
    startDate: string;
    endDate: string;
  } | null;
  student: {
    userId: string;
    fullName: string;
    institution: string;
    uniquePlatformId: string | null;
    email: string;
  };
  ngo: {
    userId: string;
    organizationName: string;
    uniquePlatformId: string | null;
    email: string;
  };
  auditTrail: AdminTaskProofAuditItemDto[];
}

export interface StudentTaskItemDto {
  _id: string;
  eventId: string;
  ngoUserId: string;
  assignedToStudentId: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate?: string | null;
  completedAt?: string | null;
  completionNote?: string;
  proofConfig?: TaskProofConfigDto;
  proofStatus?: TaskProofStatus;
  proofSubmissions?: TaskProofSubmissionDto[];
  latestSubmissionId?: string | null;
  approvedSubmissionId?: string | null;
  createdAt: string;
  event: {
    _id: string;
    title: string;
    startDate: string;
    endDate: string;
    status: EventStatus;
    location: string;
    isRemote: boolean;
  } | null;
}

export interface StudentAttendanceItemDto {
  _id: string;
  eventId: string;
  studentUserId: string;
  status: AttendanceStatus;
  hoursServed: number;
  notes?: string;
  markedAt: string;
  verificationStatus: AttendanceVerificationStatus;
  verifiedAt?: string | null;
  verificationNotes?: string;
  event: {
    _id: string;
    title: string;
    category: string;
    startDate: string;
    endDate: string;
    creditAwardMode: CreditAwardMode;
    creditsOffered: number;
    maxCreditsPerEvent: number;
    status: EventStatus;
  } | null;
  netCreditsEarned: number;
}

export interface CreditTransactionItemDto {
  _id: string;
  studentUserId: string;
  eventId: string;
  attendanceId: string;
  awardedByNgoId: string;
  credits: number;
  type: CreditTransactionType;
  reversedTransactionId?: string | null;
  ruleApplied: string;
  reason: string;
  createdAt: string;
  event?: {
    _id: string;
    title: string;
    category?: string;
    startDate?: string;
    endDate?: string;
    creditAwardMode?: CreditAwardMode;
  } | null;
  student?: {
    studentUserId: string;
    uniquePlatformId: string | null;
    fullName: string;
    institution: string;
    totalCredits: number;
  } | null;
}

export interface StudentCreditsResponse {
  success: boolean;
  summary: {
    totalCredits: number;
    totalEarned: number;
    totalBonus: number;
    totalAdjustment: number;
    totalReversed: number;
    transactionCount: number;
  };
  transactions: CreditTransactionItemDto[];
  pagination: PaginationDto;
}

export interface NgoEventListItemDto extends EventDto {
  pendingCount: number;
  approvedCount: number;
}

export interface NgoEventRegistrationDto {
  _id: string;
  eventId: string;
  studentUserId: string;
  status: RegistrationStatus;
  legacyStatus?: string;
  motivationNote: string;
  registeredAt: string;
  reviewedAt?: string | null;
  rejectionReason?: string;
  cancelledAt?: string | null;
  cancellationReason?: string;
  volunteer: {
    studentUserId: string;
    uniquePlatformId: string | null;
    fullName: string;
    institution: string;
    department: string;
    yearOfStudy: string;
    skills: string[];
    bio: string;
    totalCredits: number;
    graduationMonth?: number | null;
    graduationYear?: number | null;
    graduationLabel?: string;
    educationClassification?: 'student' | 'graduate' | 'pending_graduation_info';
    educationClassificationLabel?: string;
    interestedSectors?: string[];
    teachingPreferences?: {
      subjects: string[];
      otherSubjectDescription?: string;
      classGroups: string[];
      experienceLevel: string | null;
      preferredLanguages: string[];
      selfDeclared?: boolean;
    } | null;
  } | null;
}

export interface NgoTaskItemDto {
  _id: string;
  eventId: string;
  ngoUserId: string;
  assignedToStudentId: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate?: string | null;
  completedAt?: string | null;
  completionNote?: string;
  proofConfig?: TaskProofConfigDto;
  proofStatus?: TaskProofStatus;
  proofSubmissions?: TaskProofSubmissionDto[];
  latestSubmissionId?: string | null;
  approvedSubmissionId?: string | null;
  createdAt: string;
  assignee: {
    userId: string;
    fullName: string;
    institution: string;
    department: string;
    uniquePlatformId?: string | null;
  } | null;
}

export interface NgoAttendanceRosterItemDto {
  studentUserId: string;
  uniquePlatformId: string | null;
  fullName: string;
  institution: string;
  department: string;
  attendance: {
    _id: string;
    status: AttendanceStatus;
    hoursServed: number;
    notes?: string;
    markedAt: string;
    verificationStatus: AttendanceVerificationStatus;
    verifiedAt?: string | null;
    verificationNotes?: string;
  } | null;
  netCreditsIssued: number;
}

export interface NgoEventCreditSummaryDto {
  eventId: string;
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
  totalIssued: number;
  totalReversed: number;
  netCredits: number;
  transactionCount: number;
}

// --- Student API Calls ---

export async function fetchStudentProfileApi(token: string | null): Promise<{
  success: boolean;
  user: AuthUser;
  profile: StudentProfileDto;
  stats: StudentDashboardStatsDto;
}> {
  const res = await apiFetch('/api/student/profile', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function updateStudentProfileApi(
  token: string | null,
  payload: {
    phone?: string;
    department?: string;
    yearOfStudy?: string;
    skills?: string[];
    bio?: string;
    graduationMonth?: number | null;
    graduationYear?: number | null;
  }
): Promise<{success: boolean; message: string; profile: StudentProfileDto}> {
  const res = await apiFetch('/api/student/profile', {
    method: 'PATCH',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchEventsApi(
  token: string | null,
  query: {
    q?: string;
    category?: string;
    location?: string;
    isRemote?: '' | 'true' | 'false';
    skill?: string;
    openOnly?: boolean;
    status?: '' | 'published' | 'ongoing' | 'completed';
    sort?: 'startDate' | 'credits' | 'newest';
    page?: number;
    limit?: number;
  } = {}
): Promise<{
  success: boolean;
  events: DiscoveredEventDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.category?.trim()) params.set('category', query.category.trim());
  if (query.location?.trim()) params.set('location', query.location.trim());
  if (query.isRemote) params.set('isRemote', query.isRemote);
  if (query.skill?.trim()) params.set('skill', query.skill.trim());
  if (query.openOnly) params.set('openOnly', 'true');
  if (query.status) params.set('status', query.status);
  if (query.sort) params.set('sort', query.sort);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));

  const qs = params.toString();
  const res = await apiFetch(`/api/events${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchEventDetailApi(
  token: string | null,
  eventId: string
): Promise<{success: boolean; event: DiscoveredEventDto}> {
  const res = await apiFetch(`/api/events/${encodeURIComponent(eventId)}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function registerForEventApi(
  token: string | null,
  eventId: string,
  motivationNote: string,
  options?: {joinWaitlist?: boolean}
): Promise<{
  success: boolean;
  message: string;
  waitlisted?: boolean;
  waitlistPosition?: number | null;
  registrationNotice?: import('../utils/registrationMessages').RegistrationNotice;
}> {
  const res = await apiFetch(`/api/events/${encodeURIComponent(eventId)}/register`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify({
      motivationNote,
      ...(options?.joinWaitlist ? {joinWaitlist: true} : {}),
    }),
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }
  if (!res.ok) {
    const err = new Error(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status}).`
    ) as Error & {
      status?: number;
      code?: string;
      waitlistAvailable?: boolean;
      registrationNotice?: import('../utils/registrationMessages').RegistrationNotice;
    };
    err.status = res.status;
    if (typeof data.code === 'string') err.code = data.code;
    if (typeof data.waitlistAvailable === 'boolean') err.waitlistAvailable = data.waitlistAvailable;
    if (data.registrationNotice && typeof data.registrationNotice === 'object') {
      err.registrationNotice =
        data.registrationNotice as import('../utils/registrationMessages').RegistrationNotice;
    }
    throw err;
  }
  return data as unknown as {
    success: boolean;
    message: string;
    waitlisted?: boolean;
    waitlistPosition?: number | null;
    registrationNotice?: import('../utils/registrationMessages').RegistrationNotice;
  };
}

export async function fetchStudentRegistrationsApi(
  token: string | null,
  query: {status?: string; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  registrations: StudentRegistrationItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/student/registrations${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function cancelStudentRegistrationApi(
  token: string | null,
  registrationId: string,
  cancellationReason: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/student/registrations/${encodeURIComponent(registrationId)}/cancel`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({cancellationReason}),
    }
  );
  return parseApiResponse(res);
}

export async function fetchStudentTasksApi(
  token: string | null,
  query: {status?: string; eventId?: string; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  tasks: StudentTaskItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.eventId) params.set('eventId', query.eventId);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/student/tasks${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function updateStudentTaskStatusApi(
  token: string | null,
  taskId: string,
  payload: {status: TaskStatus; completionNote?: string}
): Promise<{success: boolean; message: string; task: StudentTaskItemDto}> {
  const res = await apiFetch(
    `/api/student/tasks/${encodeURIComponent(taskId)}/status`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchStudentAttendanceApi(
  token: string | null,
  query: {page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  attendance: StudentAttendanceItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/student/attendance${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchStudentCreditsApi(
  token: string | null,
  query: {page?: number; limit?: number} = {}
): Promise<StudentCreditsResponse> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/student/credits${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

// --- NGO Portal API Calls ---

export interface NgoProfileUpdatePayload {
  authorizedSignatoryName?: string;
  authorizedSignatoryDesignation?: string;
  contactPersonName?: string;
  contactPhone?: string;
  website?: string;
  address?: string;
  city?: string;
  state?: string;
  district?: string;
  missionStatement?: string;
}

export async function fetchNgoProfileApi(token: string | null): Promise<{
  success: boolean;
  user: AuthUser;
  profile: NgoProfileDto;
}> {
  const res = await apiFetch('/api/ngo/profile', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function updateNgoProfileApi(
  token: string | null,
  payload: NgoProfileUpdatePayload
): Promise<{success: boolean; message: string; profile: NgoProfileDto}> {
  const res = await apiFetch('/api/ngo/profile', {
    method: 'PATCH',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export interface NgoEventPayload {
  title: string;
  description: string;
  category: string;
  location: string;
  isRemote: boolean;
  startDate: string;
  endDate: string;
  registrationDeadline: string;
  maxVolunteers: number;
  overflowBuffer?: number;
  minVolunteers?: number;
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
  requiredSkills: string[];
  status?: 'draft' | 'published';
  isOutdoor?: boolean;
  sector?: string | null;
  sectorOtherDescription?: string | null;
  applicantCategory?: 'students_only' | 'non_students_only' | 'both';
  eventTimezone?: string;
  eventCity?: string;
  eventArea?: string;
  eventPincode?: string;
  applicationScheduleMode?: 'legacy' | 'enforced';
}

export async function fetchNgoEventsApi(
  token: string | null,
  query: {status?: string; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  events: NgoEventListItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/ngo/events${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function createNgoEventApi(
  token: string | null,
  payload: NgoEventPayload
): Promise<{success: boolean; message: string; event: EventDto}> {
  const res = await apiFetch('/api/ngo/events', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchNgoEventDetailApi(
  token: string | null,
  eventId: string
): Promise<{
  success: boolean;
  event: EventDto;
  stats: {
    pendingCount: number;
    approvedCount: number;
    taskCount: number;
    attendanceCount: number;
  };
}> {
  const res = await apiFetch(`/api/ngo/events/${encodeURIComponent(eventId)}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function updateNgoEventApi(
  token: string | null,
  eventId: string,
  payload: Partial<NgoEventPayload>
): Promise<{success: boolean; message: string; event: EventDto}> {
  const res = await apiFetch(`/api/ngo/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function transitionNgoEventApi(
  token: string | null,
  eventId: string,
  action: 'publish' | 'start' | 'complete' | 'cancel',
  cancellationReason?: string
): Promise<{success: boolean; message: string; event: EventDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/${action}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: action === 'cancel' ? JSON.stringify({cancellationReason}) : JSON.stringify({}),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoEventRegistrationsApi(
  token: string | null,
  eventId: string,
  query: {status?: string; classification?: string; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  registrations: NgoEventRegistrationDto[];
  classificationCounts?: {
    student: number;
    graduate: number;
    pending_graduation_info: number;
  };
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.classification) params.set('classification', query.classification);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/registrations${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function approveNgoRegistrationApi(
  token: string | null,
  registrationId: string
): Promise<{success: boolean; message: string; registeredCount?: number}> {
  const res = await apiFetch(
    `/api/ngo/registrations/${encodeURIComponent(registrationId)}/approve`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function rejectNgoRegistrationApi(
  token: string | null,
  registrationId: string,
  rejectionReason: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/ngo/registrations/${encodeURIComponent(registrationId)}/reject`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({rejectionReason}),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoEventTasksApi(
  token: string | null,
  eventId: string,
  query: {status?: string; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  tasks: NgoTaskItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/tasks${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function createNgoEventTaskApi(
  token: string | null,
  eventId: string,
  payload: {
    assignedToStudentId: string;
    title: string;
    description?: string;
    priority: TaskPriority;
    dueDate?: string | null;
    proofConfig?: Partial<TaskProofConfigDto>;
  }
): Promise<{success: boolean; message: string; task: NgoTaskItemDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/tasks`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function updateNgoTaskApi(
  token: string | null,
  taskId: string,
  payload: {
    assignedToStudentId?: string;
    title?: string;
    description?: string;
    priority?: TaskPriority;
    status?: TaskStatus;
    dueDate?: string | null;
    proofConfig?: Partial<TaskProofConfigDto>;
  }
): Promise<{success: boolean; message: string; task: NgoTaskItemDto}> {
  const res = await apiFetch(`/api/ngo/tasks/${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export function submitStudentTaskProofWithProgressApi(
  token: string | null,
  taskId: string,
  files: File[],
  note: string,
  onProgress?: (percent: number) => void
): Promise<{
  success: boolean;
  message: string;
  submissionId: string;
  task: StudentTaskItemDto;
}> {
  return new Promise((resolve, reject) => {
    const url = buildApiUrl(
      `/api/student/tasks/${encodeURIComponent(taskId)}/proof-submissions`
    );
    const formData = new FormData();
    if (note.trim()) {
      formData.append('note', note.trim());
    }
    for (const file of files) {
      formData.append('images', file);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = true;
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      try {
        const payload = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(payload);
        } else {
          reject(
            new Error(payload?.error || `Upload failed with HTTP ${xhr.status}.`)
          );
        }
      } catch {
        reject(new Error(`Upload failed with HTTP ${xhr.status}.`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading proof images. Please try again.'));
    };

    xhr.send(formData);
  });
}

export async function reviewNgoTaskProofApi(
  token: string | null,
  taskId: string,
  submissionId: string,
  payload: {
    action: 'approve' | 'request_resubmission' | 'reject';
    reviewNote?: string;
  }
): Promise<{success: boolean; message: string; task: NgoTaskItemDto}> {
  const res = await apiFetch(
    `/api/ngo/tasks/${encodeURIComponent(taskId)}/proof-submissions/${encodeURIComponent(submissionId)}/review`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchAuthorizedTaskProofImageBlobUrl(
  token: string | null,
  previewUrl: string
): Promise<string> {
  const res = await apiFetch(previewUrl, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  if (!res.ok) {
    let message = `Unable to load image (HTTP ${res.status}).`;
    try {
      const json = (await res.json()) as {error?: string};
      if (json?.error) message = json.error;
    } catch {
      // Ignore non-JSON error
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function fetchAdminTaskProofsApi(
  token: string | null,
  query: {
    proofStatus?: string;
    eventId?: string;
    taskId?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}
): Promise<{
  success: boolean;
  tasks: AdminTaskProofItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.proofStatus) params.set('proofStatus', query.proofStatus);
  if (query.eventId) params.set('eventId', query.eventId);
  if (query.taskId) params.set('taskId', query.taskId);
  if (query.search) params.set('search', query.search);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/admin/tasks/proofs${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function recordAdminTaskProofNoteApi(
  token: string | null,
  taskId: string,
  payload: {note: string; notifyParties?: boolean}
): Promise<{success: boolean; message: string; deepLink: string}> {
  const res = await apiFetch(
    `/api/admin/tasks/${encodeURIComponent(taskId)}/proof-oversight-note`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function deleteNgoTaskApi(
  token: string | null,
  taskId: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(`/api/ngo/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchNgoEventAttendanceApi(
  token: string | null,
  eventId: string,
  query: {page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  roster: NgoAttendanceRosterItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/attendance${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function markNgoEventAttendanceApi(
  token: string | null,
  eventId: string,
  payload: {
    studentUserId: string;
    status: AttendanceStatus;
    hoursServed: number;
    notes?: string;
  }
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/attendance`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function verifyNgoAttendanceApi(
  token: string | null,
  attendanceId: string,
  payload: {
    status?: AttendanceStatus;
    hoursServed?: number;
    verificationNotes?: string;
    reversalReason?: string;
  }
): Promise<{
  success: boolean;
  message: string;
  creditOutcome?: {
    issued?: boolean;
    alreadyIssued?: boolean;
    reversed?: boolean;
    alreadyReversed?: boolean;
    totalCredits?: number;
  } | null;
}> {
  const res = await apiFetch(
    `/api/ngo/attendance/${encodeURIComponent(attendanceId)}/verify`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoEventCreditsApi(
  token: string | null,
  eventId: string,
  query: {page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  summary: NgoEventCreditSummaryDto;
  transactions: CreditTransactionItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/credits${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

// ============================================================================
// Phase 4 — Certificate Management, Student Certificates & Public Verification
// ============================================================================

export type CertificateStatus = 'issued' | 'revoked';

export interface CertificateDto {
  id: string;
  _id: string;
  certificateCode: string;
  eventId: string;
  studentUserId: string;
  ngoUserId: string;
  issuedByUserId?: string | null;
  attendanceId: string;
  registrationId: string;
  studentPlatformId: string;
  ngoPlatformId: string;
  studentName: string;
  ngoName: string;
  signatoryName?: string;
  signatoryDesignation?: string;
  eventTitle: string;
  eventStartDate: string;
  eventEndDate: string;
  hoursServed: number;
  creditsEarned: number;
  issuedAt: string;
  status: CertificateStatus;
  revokedAt: string | null;
  revocationReason: string;
  createdAt?: string;
}

export interface CertificateEventSummaryDto {
  id: string;
  title: string;
  status: EventStatus;
  startDate?: string;
  endDate?: string;
}

export interface NgoEventCertificateListResponse {
  success: boolean;
  event: CertificateEventSummaryDto;
  summary: {
    total: number;
    issuedCount: number;
    revokedCount: number;
  };
  certificates: CertificateDto[];
  pagination?: PaginationDto;
}

export interface NgoCertificateEligibilityParticipantDto {
  studentUserId: string;
  studentName: string;
  studentPlatformId: string;
  registrationId: string;
  registrationStatus: string;
  attendanceStatus: AttendanceStatus | null;
  attendanceVerificationStatus: AttendanceVerificationStatus | null;
  hoursServed: number;
  netCredits: number;
  eligible: boolean;
  alreadyIssued: boolean;
  revoked: boolean;
  reason: string;
  certificate: CertificateDto | null;
}

export interface NgoCertificateEligibilityResponse {
  success: boolean;
  event: CertificateEventSummaryDto;
  ngoAuthorization?: {
    certificateIssuanceAuthorized: boolean;
    signatoryConfigured: boolean;
    authorizedSignatoryName: string;
    authorizedSignatoryDesignation: string;
  };
  summary: {
    totalApprovedVolunteers: number;
    eligibleCount: number;
    alreadyIssuedCount: number;
    revokedCount: number;
    ineligibleCount: number;
  };
  participants: NgoCertificateEligibilityParticipantDto[];
}

export interface NgoIssueCertificateResponse {
  success: boolean;
  issued: boolean;
  alreadyIssued: boolean;
  message: string;
  certificate: CertificateDto;
}

export interface NgoBulkIssueCertificateResultItemDto {
  studentUserId: string;
  studentName: string;
  outcome: 'issued' | 'already_issued' | 'ineligible' | 'skipped_revoked';
  reason: string;
  certificate: CertificateDto | null;
}

export interface NgoBulkIssueCertificatesResponse {
  success: boolean;
  event: {
    id: string;
    title: string;
    status: EventStatus;
  };
  summary: {
    totalEvaluated: number;
    issuedCount: number;
    alreadyIssuedCount: number;
    ineligibleCount: number;
    skippedCount: number;
  };
  results: NgoBulkIssueCertificateResultItemDto[];
}

export interface NgoRevokeCertificateResponse {
  success: boolean;
  revoked: boolean;
  alreadyRevoked: boolean;
  message: string;
  certificate: CertificateDto;
}

export interface StudentCertificatesResponse {
  success: boolean;
  total: number;
  certificates: CertificateDto[];
  pagination?: PaginationDto;
}

export interface PublicCertificateSummaryDto {
  certificateCode: string;
  status: CertificateStatus;
  studentName: string;
  studentPlatformId: string;
  ngoName: string;
  ngoPlatformId: string;
  signatoryName?: string;
  signatoryDesignation?: string;
  eventTitle: string;
  eventStartDate: string;
  eventEndDate: string;
  hoursServed: number;
  creditsEarned: number;
  issuedAt: string;
  revokedAt: string | null;
  revocationReason: string;
}

export type PublicCertificateVerificationStatus =
  | 'valid'
  | 'revoked'
  | 'not_found'
  | 'tampered';

export interface PublicCertificateVerificationResponse {
  success: boolean;
  valid: boolean;
  status: PublicCertificateVerificationStatus;
  integrityVerified: boolean;
  message: string;
  certificate: PublicCertificateSummaryDto | null;
}

export interface CertificatePdfDownloadResult {
  blob: Blob;
  filename: string;
  contentType: string;
}

function extractPdfFilename(
  contentDisposition: string | null,
  fallbackIdentifier: string
): string {
  const safeFallback =
    fallbackIdentifier.replace(/[^a-zA-Z0-9._-]+/g, '-') || 'certificate';
  if (contentDisposition) {
    const match = contentDisposition.match(/filename="?([^";\r\n]+)"?/i);
    if (match?.[1]) {
      const cleaned = match[1].trim().replace(/[^a-zA-Z0-9._-]+/g, '-');
      if (cleaned) {
        return cleaned.toLowerCase().endsWith('.pdf')
          ? cleaned
          : `${cleaned}.pdf`;
      }
    }
  }
  return `volunteerly-certificate-${safeFallback}.pdf`;
}

async function fetchCertificatePdfBlob(
  url: string,
  token: string | null,
  fallbackIdentifier: string
): Promise<CertificatePdfDownloadResult> {
  const res = await apiFetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/pdf',
      ...authHeaders(token),
    },
  });

  if (!res.ok) {
    const errPayload = await res.json().catch(() => null);
    const err = new Error(
      errPayload?.error ||
        `Certificate PDF download failed with HTTP ${res.status}`
    ) as Error & {status?: number};
    err.status = res.status;
    throw err;
  }

  const blob = await res.blob();
  const contentType = res.headers.get('content-type') || blob.type || 'application/pdf';
  const filename = extractPdfFilename(
    res.headers.get('content-disposition'),
    fallbackIdentifier
  );

  return {
    blob,
    filename,
    contentType,
  };
}

export function triggerCertificateBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

export async function fetchNgoEventCertificatesApi(
  token: string | null,
  eventId: string,
  options?: {page?: number; limit?: number; status?: CertificateStatus | ''}
): Promise<NgoEventCertificateListResponse> {
  const params = new URLSearchParams();
  if (options?.page) params.set('page', String(options.page));
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.status) params.set('status', options.status);
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/certificates${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoEventCertificateEligibilityApi(
  token: string | null,
  eventId: string
): Promise<NgoCertificateEligibilityResponse> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/certificates/eligibility`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function issueNgoCertificateApi(
  token: string | null,
  eventId: string,
  studentUserId: string
): Promise<NgoIssueCertificateResponse> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/certificates/issue`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({studentUserId}),
    }
  );
  return parseApiResponse(res);
}

export async function bulkIssueNgoEventCertificatesApi(
  token: string | null,
  eventId: string,
  studentUserIds?: string[]
): Promise<NgoBulkIssueCertificatesResponse> {
  const body =
    studentUserIds && studentUserIds.length > 0 ? {studentUserIds} : {};
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/certificates/bulk-issue`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(body),
    }
  );
  return parseApiResponse(res);
}

export async function revokeNgoCertificateApi(
  token: string | null,
  certificateId: string,
  reason: string
): Promise<NgoRevokeCertificateResponse> {
  const res = await apiFetch(
    `/api/ngo/certificates/${encodeURIComponent(certificateId)}/revoke`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({reason}),
    }
  );
  return parseApiResponse(res);
}

export async function downloadNgoCertificatePdfApi(
  token: string | null,
  certificateId: string,
  certificateCode?: string
): Promise<CertificatePdfDownloadResult> {
  return fetchCertificatePdfBlob(
    `/api/ngo/certificates/${encodeURIComponent(certificateId)}/pdf`,
    token,
    certificateCode || certificateId
  );
}

export async function fetchStudentCertificatesApi(
  token: string | null,
  status?: CertificateStatus | '',
  options?: {page?: number; limit?: number}
): Promise<StudentCertificatesResponse> {
  const params = new URLSearchParams();
  if (status) {
    params.set('status', status);
  }
  if (options?.page) {
    params.set('page', String(options.page));
  }
  if (options?.limit) {
    params.set('limit', String(options.limit));
  }
  const qs = params.toString();
  const res = await apiFetch(`/api/student/certificates${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function downloadStudentCertificatePdfApi(
  token: string | null,
  certificateId: string,
  certificateCode?: string
): Promise<CertificatePdfDownloadResult> {
  return fetchCertificatePdfBlob(
    `/api/student/certificates/${encodeURIComponent(certificateId)}/pdf`,
    token,
    certificateCode || certificateId
  );
}

export async function verifyPublicCertificateApi(
  certificateCode: string
): Promise<PublicCertificateVerificationResponse> {
  const trimmedCode = certificateCode.trim();
  if (!trimmedCode) {
    throw new Error('Please enter a certificate code to verify.');
  }

  const res = await apiFetch(
    `/api/certificates/verify/${encodeURIComponent(trimmedCode)}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: {Accept: 'application/json'},
    }
  );

  const payload = await res.json().catch(() => null);

  // 200 (valid/revoked), 404 (not_found), and 422 (tampered) return structured verification DTOs.
  if (
    (res.status === 200 || res.status === 404 || res.status === 422) &&
    payload &&
    typeof payload.status === 'string' &&
    ['valid', 'revoked', 'not_found', 'tampered'].includes(payload.status)
  ) {
    return payload as PublicCertificateVerificationResponse;
  }

  const err = new Error(
    payload?.error || `Verification request failed with HTTP ${res.status}`
  ) as Error & {status?: number};
  err.status = res.status;
  throw err;
}

export type NotificationType =
  | 'verification'
  | 'compliance'
  | 'impact_report'
  | 'feedback'
  | 'safety'
  | 'shortage'
  | 'urgent'
  | 'nearby'
  | 'event'
  | 'task'
  | 'attendance'
  | 'credit'
  | 'certificate'
  | 'invitation'
  | 'event_update'
  | 'waitlist'
  | 'reminder';

export type NotificationPriority = 'normal' | 'important';
export type NotificationCategory = 'transactional' | 'promotional' | 'system';

export interface NotificationDto {
  _id: string;
  recipientUserId: string;
  title: string;
  message: string;
  type: NotificationType;
  priority?: NotificationPriority;
  category?: NotificationCategory;
  isRead: boolean;
  emailSent: boolean;
  emailError?: string | null;
  relatedEntityId?: string | null;
  eventId?: string | null;
  deepLink?: string | null;
  createdAt: string;
}

export interface NotificationsListResponse {
  success: boolean;
  notifications: NotificationDto[];
  unreadCount: number;
  pagination: PaginationDto;
}

export async function fetchNotificationsApi(
  token: string | null,
  options?: {
    page?: number;
    limit?: number;
    unreadOnly?: boolean;
    type?: NotificationType | '';
  }
): Promise<NotificationsListResponse> {
  const params = new URLSearchParams();
  if (options?.page) params.set('page', String(options.page));
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.unreadOnly) params.set('unreadOnly', 'true');
  if (options?.type) params.set('type', options.type);
  const qs = params.toString();
  const res = await apiFetch(`/api/notifications${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function markNotificationReadApi(
  token: string | null,
  notificationId: string
): Promise<{
  success: boolean;
  message: string;
  notification: NotificationDto;
  unreadCount: number;
}> {
  const res = await apiFetch(
    `/api/notifications/${encodeURIComponent(notificationId)}/read`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function markAllNotificationsReadApi(
  token: string | null
): Promise<{
  success: boolean;
  message: string;
  modifiedCount: number;
  unreadCount: number;
}> {
  const res = await apiFetch('/api/notifications/read-all', {
    method: 'PATCH',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

// ============================================================================
// Phase 6 — Student Engagement, Preferences, Invitations, Waitlist, NGO & Admin
// ============================================================================

export type VolunteeringMode = 'online' | 'offline' | 'both';
export type NotificationFrequency = 'immediate' | 'daily' | 'weekly' | 'important_only';
export type InvitationStatus = 'unanswered' | 'yes' | 'no' | 'maybe' | 'expired';
export type InvitationResponseOption = 'yes' | 'no' | 'maybe';
export type DeclineReason =
  | 'date_timing_conflict'
  | 'location_too_far'
  | 'not_interested_activity'
  | 'skills_mismatch'
  | 'other';

export interface QuietHoursDto {
  enabled: boolean;
  startHour: number;
  endHour: number;
  timezone: string;
}

export interface StudentNotificationPrefsDto {
  frequency: NotificationFrequency;
  pausePromotional: boolean;
  emailEnabled: boolean;
  opportunityNotificationsEnabled?: boolean;
  quietHours: QuietHoursDto;
}

export interface StudentPreferencesDto {
  preferredCategories: string[];
  interestedSectors?: string[];
  sectorOtherDescription?: string | null;
  teachingPreferences?: {
    subjects: string[];
    otherSubjectDescription?: string;
    classGroups: string[];
    experienceLevel: 'beginner' | 'some_experience' | 'experienced' | null;
    preferredLanguages: string[];
    otherLanguageDescription?: string;
    additionalDetails?: string;
    selfDeclared?: boolean;
    reviewStatus?: string;
    updatedAt?: string | null;
  } | null;
  skills: string[];
  qualifications: string[];
  preferredLocations: string[];
  homeCity?: string;
  homeArea?: string;
  homePincode?: string;
  maxTravelDistanceKm?: number | null;
  preferredDays: string[];
  preferredTimings: string[];
  weeklyAvailability?: WeeklyAvailabilityDto | null;
  volunteeringMode: VolunteeringMode;
  allowMaybeReminders: boolean;
  notificationPreferences: StudentNotificationPrefsDto;
  resetAt: string | null;
  updatedAt: string | null;
}

export interface StudentPreferencesResponse {
  success: boolean;
  message?: string;
  preferences: StudentPreferencesDto;
  learnedAffinities: Record<string, number>;
  profileSkills: string[];
  missingSectorSelection?: boolean;
  missingTeachingPreferences?: boolean;
  missingAvailability?: boolean;
  profileCompletion?: ProfileCompletionDto;
  options: {
    categories: string[];
    sectors?: string[];
    daysOfWeek: string[];
    timingSlots: string[];
    volunteeringModes: VolunteeringMode[];
    notificationFrequencies: NotificationFrequency[];
    volunteerFrequencies?: string[];
    volunteerCommitments?: string[];
    availabilityValidityTypes?: string[];
  };
}

export interface RecommendedEventItemDto {
  _id: string;
  eventId: string;
  score: number;
  scoreBreakdown: Record<string, number>;
  matchReasons: string[];
  computedAt: string;
  event: {
    _id: string;
    title: string;
    description: string;
    category: string;
    location: string;
    isRemote: boolean;
    startDate: string;
    endDate: string;
    registrationDeadline: string;
    timingSlot?: string;
    maxVolunteers: number;
    registeredCount: number;
    spotsRemaining: number;
    creditAwardMode: CreditAwardMode;
    creditsOffered: number;
    maxCreditsPerEvent: number;
    requiredSkills: string[];
    requiredQualifications: string[];
    status: EventStatus;
    ngo: EventSummaryNgoDto | null;
  };
}

export interface StudentInvitationItemDto {
  _id: string;
  eventId: string;
  ngoUserId: string;
  matchScore: number;
  matchReasons: string[];
  status: InvitationStatus;
  round: number;
  source: string;
  invitedAt: string;
  respondedAt?: string | null;
  expiresAt?: string | null;
  event: {
    _id: string;
    title: string;
    description: string;
    category: string;
    location: string;
    isRemote: boolean;
    startDate: string;
    endDate: string;
    registrationDeadline: string;
    maxVolunteers: number;
    registeredCount: number;
    spotsRemaining: number;
    isFull: boolean;
    status: EventStatus;
    creditAwardMode: CreditAwardMode;
    creditsOffered: number;
    waitlistEnabled?: boolean;
  } | null;
  ngo: {
    organizationName: string;
    organizationType: string;
    city: string;
    state?: string;
  } | null;
  myResponse: {
    response: InvitationResponseOption;
    declineReason: string;
    declineNote: string;
    reminderRequested: boolean;
    respondedAt: string;
    historyCount: number;
  } | null;
  registration: {
    _id: string;
    status: string;
    waitlistPosition: number | null;
    seatOfferExpiresAt: string | null;
  } | null;
}

export interface StudentEngagementHistoryResponse {
  success: boolean;
  responses: Array<{
    _id: string;
    eventId: string;
    invitationId: string;
    response: InvitationResponseOption;
    declineReason?: string;
    declineNote?: string;
    reminderRequested?: boolean;
    respondedAt: string;
    history?: Array<{
      previousResponse?: string;
      response: string;
      changedAt: string;
    }>;
    event: {
      _id: string;
      title: string;
      category: string;
      location: string;
      isRemote: boolean;
      startDate: string;
      endDate: string;
      status: EventStatus;
    } | null;
  }>;
  completedVolunteering: Array<{
    registrationId: string;
    status: string;
    registeredAt: string;
    event: {
      _id: string;
      title: string;
      category: string;
      location: string;
      isRemote: boolean;
      startDate: string;
      endDate: string;
      status: EventStatus;
    } | null;
  }>;
  pagination: PaginationDto;
}

export async function fetchStudentPreferencesApi(
  token: string | null
): Promise<StudentPreferencesResponse> {
  const res = await apiFetch('/api/student/preferences', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function updateStudentPreferencesApi(
  token: string | null,
  payload: Partial<{
    preferredCategories: string[];
    interestedSectors: string[];
    sectorOtherDescription?: string | null;
    teachingPreferences?: StudentPreferencesDto['teachingPreferences'];
    skills: string[];
    qualifications: string[];
    preferredLocations: string[];
    homeCity?: string;
    homeArea?: string;
    homePincode?: string;
    maxTravelDistanceKm?: number | null;
    preferredDays: string[];
    preferredTimings: string[];
    weeklyAvailability?: WeeklyAvailabilityDto | null;
    volunteeringMode: VolunteeringMode;
    allowMaybeReminders: boolean;
    notificationPreferences: Partial<StudentNotificationPrefsDto>;
  }>
): Promise<StudentPreferencesResponse> {
  const res = await apiFetch('/api/student/preferences', {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function resetStudentPreferencesApi(
  token: string | null,
  clearLearnedAffinities = true
): Promise<StudentPreferencesResponse> {
  const res = await apiFetch('/api/student/preferences/reset', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify({clearLearnedAffinities}),
  });
  return parseApiResponse(res);
}

export async function fetchStudentRecommendationsApi(
  token: string | null,
  query: {page?: number; limit?: number; category?: string; minScore?: number; refresh?: boolean} = {}
): Promise<{
  success: boolean;
  recommendations: RecommendedEventItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  if (query.category) params.set('category', query.category);
  if (typeof query.minScore === 'number') params.set('minScore', String(query.minScore));
  if (query.refresh) params.set('refresh', 'true');
  const qs = params.toString();
  const res = await apiFetch(`/api/student/recommendations${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchStudentInvitationsApi(
  token: string | null,
  query: {status?: InvitationStatus | ''; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  invitations: StudentInvitationItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/student/invitations${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function respondToInvitationApi(
  token: string | null,
  invitationId: string,
  payload: {
    response: InvitationResponseOption;
    declineReason?: DeclineReason | '';
    declineNote?: string;
    reminderRequested?: boolean;
  }
): Promise<{
  success: boolean;
  message: string;
  nextStep?: string | null;
}> {
  const res = await apiFetch(
    `/api/student/invitations/${encodeURIComponent(invitationId)}/respond`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchStudentEngagementHistoryApi(
  token: string | null,
  query: {page?: number; limit?: number} = {}
): Promise<StudentEngagementHistoryResponse> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/student/engagement-history${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function acceptStudentWaitlistOfferApi(
  token: string | null,
  registrationId: string
): Promise<{success: boolean; message: string; registeredCount: number}> {
  const res = await apiFetch(
    `/api/student/registrations/${encodeURIComponent(registrationId)}/accept-waitlist-offer`,
    {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

// --- NGO Engagement, Shortage, Waitlist & Update History APIs ---

export interface NgoEventInvitationsSummaryDto {
  statusCounts: {
    total: number;
    unanswered: number;
    yes: number;
    no: number;
    maybe: number;
    expired: number;
  };
  declineReasonCounts: Record<string, number>;
  declineReasonLabels: Record<string, string>;
}

export interface NgoEventShortageDto {
  eventId: string;
  status: EventStatus;
  maxVolunteers: number;
  minVolunteers: number | null;
  approvedCount: number;
  pendingCount: number;
  waitlistedCount: number;
  completedCount?: number;
  totalApplications: number;
  vacancies: number;
  belowMinVolunteers: boolean;
  minShortfall: number;
  isShortage: boolean;
  alreadyInvitedCount: number;
  uninvitedEligibleCount: number;
  recommendedActions: string[];
}

export interface NgoWaitlistItemDto {
  _id: string;
  waitlistPosition: number | null;
  waitlistedAt: string;
  seatOfferedAt: string | null;
  seatOfferExpiresAt: string | null;
  offerStatus: 'active' | 'expired' | 'none';
  volunteer: {
    studentUserId: string;
    uniquePlatformId: string | null;
    fullName: string;
    institution: string;
    department: string;
    yearOfStudy: string;
    skills: string[];
    totalCredits: number;
  } | null;
}

export interface NgoEventUpdateItemDto {
  _id: string;
  eventId: string;
  changeType: string;
  summary: string;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  affectedCount: number;
  notifiedCount: number;
  createdAt: string;
}

export async function fetchNgoEventInvitationsApi(
  token: string | null,
  eventId: string,
  query: {status?: InvitationStatus | ''; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  summary: NgoEventInvitationsSummaryDto;
  invitations: Array<{
    _id: string;
    matchScore: number;
    status: InvitationStatus;
    round: number;
    source: string;
    invitedAt: string;
    respondedAt: string | null;
    responseSummary: {
      response: InvitationResponseOption;
      declineReason: string;
      reminderRequested: boolean;
      respondedAt: string;
    } | null;
    volunteer: {
      studentUserId: string;
      uniquePlatformId: string | null;
      fullName: string;
      institution: string;
      department: string;
      yearOfStudy: string;
      skills: string[];
      totalCredits: number;
    } | null;
  }>;
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/invitations${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoEventShortageApi(
  token: string | null,
  eventId: string
): Promise<{success: boolean; shortage: NgoEventShortageDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/shortage`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function sendNgoTargetedInvitationsApi(
  token: string | null,
  eventId: string,
  limit?: number
): Promise<{
  success: boolean;
  message: string;
  round: number;
  invitedCount: number;
  skippedDuplicateCount: number;
}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/invitations/send-targeted`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(limit ? {limit} : {}),
    }
  );
  return parseApiResponse(res);
}

export async function extendNgoEventDeadlineApi(
  token: string | null,
  eventId: string,
  registrationDeadline: string
): Promise<{success: boolean; message: string; event: EventDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/deadline`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({registrationDeadline}),
    }
  );
  return parseApiResponse(res);
}

export async function adjustNgoEventCapacityApi(
  token: string | null,
  eventId: string,
  payload: {maxVolunteers?: number; minVolunteers?: number | null}
): Promise<{success: boolean; message: string; event: EventDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/capacity`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoEventWaitlistApi(
  token: string | null,
  eventId: string,
  query: {page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  waitlist: NgoWaitlistItemDto[];
  capacity: {
    maxVolunteers: number;
    registeredCount: number;
    spotsRemaining: number;
  };
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/waitlist${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function promoteNgoEventWaitlistApi(
  token: string | null,
  eventId: string,
  count = 1
): Promise<{
  success: boolean;
  message: string;
  offeredCount: number;
  expiredClearedCount: number;
}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/waitlist/promote`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({count}),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoEventUpdatesApi(
  token: string | null,
  eventId: string,
  query: {page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  updates: NgoEventUpdateItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/updates${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

// --- Admin Platform Engagement & Notification Monitoring APIs ---

export interface AdminEngagementOverviewDto {
  invitations: {
    total: number;
    unanswered: number;
    yes: number;
    no: number;
    maybe: number;
    expired: number;
  };
  responses: {
    total: number;
    yes: number;
    no: number;
    maybe: number;
  };
  events: {
    total: number;
    draft: number;
    published: number;
    ongoing: number;
    completed: number;
    cancelled: number;
  };
  participation: {
    totalRegistrations: number;
    approvedRegistrations: number;
    waitlistedRegistrations: number;
    completedParticipants: number;
  };
}

export interface AdminNotificationMetricsDto {
  totalNotifications: number;
  inAppUnreadCount: number;
  emails: {
    total: number;
    sent: number;
    pending: number;
    processing: number;
    failed: number;
    skippedPromotionalOrPref: number;
    skippedQuietHours: number;
    deferredDigest: number;
    totalRetryAttempts: number;
  };
  digests: {
    dailyQueued: number;
    dailySent: number;
    weeklyQueued: number;
    weeklySent: number;
    lastDigest: {
      digestForDate: string | null;
      status: string;
      createdAt: string;
      sentAt: string | null;
    } | null;
  };
  recentFailures: Array<{
    id: string;
    notificationType: string;
    category: string;
    priority: string;
    attempts: number;
    maxAttempts: number;
    status: string;
    lastError: string | null;
    updatedAt: string;
  }>;
  mailer: {
    provider: string;
    configured: boolean;
    gmailConfigured: boolean;
  };
  worker: {
    running: boolean;
    tickInFlight: boolean;
    digestInFlight: boolean;
    lastTickAt: string | null;
    lastRecoveryCount: number;
  };
}

export interface AdminNotificationLogItemDto {
  id: string;
  channel: string;
  category: string;
  priority: string;
  notificationType: string;
  subject: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  sentAt: string | null;
  digestForDate: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function fetchAdminEngagementOverviewApi(
  token: string | null
): Promise<{success: boolean; overview: AdminEngagementOverviewDto}> {
  const res = await apiFetch('/api/admin/engagement/overview', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchAdminNotificationMetricsApi(
  token: string | null
): Promise<{success: boolean; metrics: AdminNotificationMetricsDto}> {
  const res = await apiFetch('/api/admin/notifications/metrics', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchAdminNotificationLogsApi(
  token: string | null,
  query: {status?: string; channel?: string; notificationType?: string; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  logs: AdminNotificationLogItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.channel) params.set('channel', query.channel);
  if (query.notificationType) params.set('notificationType', query.notificationType);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/admin/notifications/logs${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function retryAdminNotificationLogApi(
  token: string | null,
  logId: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/admin/notifications/logs/${encodeURIComponent(logId)}/retry`,
    {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function processAdminNotificationQueueApi(
  token: string | null,
  batchSize = 10
): Promise<{
  success: boolean;
  message: string;
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
}> {
  const res = await apiFetch('/api/admin/notifications/process-queue', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify({batchSize}),
  });
  return parseApiResponse(res);
}

export async function triggerAdminDigestRunApi(
  token: string | null,
  frequency: 'daily' | 'weekly' | 'both' = 'both'
): Promise<{success: boolean; message: string; results: Record<string, unknown>}> {
  const res = await apiFetch('/api/admin/notifications/run-digests', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify({frequency}),
  });
  return parseApiResponse(res);
}

// ============================================================================
// Expansion — Volunteer Analytics, Badges, Portfolio, QR, Feedback, Impact & Calendar
// ============================================================================

export interface BadgeAwardDto {
  code: string;
  label: string;
  description: string;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  earnedAt: string;
}

export interface BadgeProgressItemDto {
  code: string;
  label: string;
  description: string;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  earned: boolean;
  earnedAt: string | null;
  current: number;
  target: number;
  percent: number;
}

export interface VerifiedStudentMetricsDto {
  verifiedEvents: number;
  verifiedHours: number;
  distinctCategories: number;
  issuedCertificates: number;
  netCredits: number;
}

export interface StudentAnalyticsDto {
  applications: {
    submitted: number;
    accepted: number;
    rejected: number;
    pending: number;
    withdrawn: number;
    waitlisted: number;
    acceptanceRate: number;
  };
  attendance: {
    attended: number;
    attendedVerified: number;
    attendedMarkedOnly: number;
    missed: number;
    excused: number;
    attendancePercentage: number;
    verifiedHours: number;
  };
  achievements: {
    netCredits: number;
    issuedCertificates: number;
    revokedCertificates: number;
    badgesEarned: number;
    badges: BadgeAwardDto[];
    badgeProgress: BadgeProgressItemDto[];
  };
  monthlyTrends: Array<{month: string; hours: number; events: number; applications: number}>;
  yearlyTrends: Array<{year: string; hours: number; events: number}>;
  categoryBreakdown: Array<{category: string; events: number; hours: number; applications: number}>;
}

export interface StudentPortfolioSettingsDto {
  fullName: string;
  institution: string;
  department: string;
  yearOfStudy: string;
  bio: string;
  skills: string[];
  totalCredits: number;
  portfolioPublic: boolean;
  portfolioSlug: string;
  portfolioHeadline: string;
  portfolioShowSkills: boolean;
  portfolioShowCertificates: boolean;
  portfolioShowEvents: boolean;
  portfolioShowBadges: boolean;
  metrics: VerifiedStudentMetricsDto;
  badges: BadgeAwardDto[];
  badgeProgress: BadgeProgressItemDto[];
}

export interface PublicPortfolioDto {
  slug: string;
  fullName: string;
  headline: string;
  institution: string;
  department: string;
  yearOfStudy: string;
  bio: string;
  metrics: VerifiedStudentMetricsDto;
  skills: string[];
  badges: BadgeAwardDto[];
  completedEvents: Array<{
    title: string;
    category: string;
    date: string | null;
    hoursServed: number;
  }>;
  certificates: Array<{
    certificateCode: string;
    eventTitle: string;
    ngoName: string;
    hoursServed: number;
    issuedAt: string;
  }>;
}

export type QrSessionVisualStatus = 'active' | 'expired' | 'revoked';

export interface QrSessionItemDto {
  id: string;
  purpose: 'check_in' | 'check_out';
  eventDayKey: string;
  eventDayNumber: number;
  eventTimezone: string;
  validFrom: string;
  expiresAt: string;
  revokedAt: string | null;
  revocationReason: string;
  replacedSessionId: string | null;
  issuedByEmail: string;
  revokedByEmail: string;
  usedCount: number;
  status: QrSessionVisualStatus;
  isActive: boolean;
  createdAt?: string;
}

export interface EventQrDaySummaryDto {
  dayNumber: number;
  dateKey: string;
  label: string;
  isToday: boolean;
  isPast: boolean;
  isFuture: boolean;
  checkInStatus: QrSessionVisualStatus | 'not_issued';
  checkOutStatus: QrSessionVisualStatus | 'not_issued';
  activeCheckInSessionId: string | null;
  activeCheckOutSessionId: string | null;
  checkInCount: number;
  checkedOutCount: number;
  confirmedCount: number;
  totalHours: number;
  canGenerateNow: boolean;
  eligibilityReason: string;
}

export interface NgoQrCheckInItemDto {
  id: string;
  studentName: string;
  institution: string;
  eventDayKey: string;
  eventDayNumber: number;
  checkInAt: string;
  checkOutAt: string | null;
  calculatedHours: number;
  status: 'checked_in' | 'checked_out' | 'confirmed';
}

export interface NgoQrOverviewResponse {
  success: boolean;
  event: {
    id: string;
    title: string;
    status: string;
    startDate: string;
    endDate: string;
    eventTimezone: string;
    totalDays: number;
    todayKey: string;
    currentDayNumber: number | null;
    scheduleState: 'before_event' | 'active_day' | 'after_event';
    isOutdoor: boolean;
  };
  eligibility: {
    canGenerateToday: boolean;
    reason: string;
  };
  days: EventQrDaySummaryDto[];
  sessions: QrSessionItemDto[];
  checkIns: NgoQrCheckInItemDto[];
}

export interface StudentQrCheckInItemDto {
  id: string;
  eventId: string;
  eventTitle: string;
  eventDayKey: string;
  eventDayNumber: number;
  eventTimezone: string;
  checkInAt: string;
  checkOutAt: string | null;
  calculatedHours: number;
  status: 'checked_in' | 'checked_out' | 'confirmed';
}

export interface AdminQrOversightResponse {
  success: boolean;
  summary: {
    totalSessions: number;
    activeSessions: number;
    revokedSessions: number;
    totalCheckIns: number;
    confirmedCheckIns: number;
    totalAuditEntries: number;
  };
  sessions: Array<{
    id: string;
    eventId: string;
    eventTitle: string;
    organizationName: string;
    purpose: 'check_in' | 'check_out';
    eventDayKey: string;
    eventDayNumber: number;
    eventTimezone: string;
    issuedByEmail: string;
    revokedByEmail: string;
    revocationReason: string;
    replacedSessionId: string | null;
    validFrom: string;
    expiresAt: string;
    revokedAt: string | null;
    usedCount: number;
    status: QrSessionVisualStatus;
  }>;
  checkIns: Array<{
    id: string;
    eventId: string;
    eventTitle: string;
    studentName: string;
    studentEmail: string;
    eventDayKey: string;
    eventDayNumber: number;
    eventTimezone: string;
    checkInAt: string;
    checkOutAt: string | null;
    calculatedHours: number;
    status: 'checked_in' | 'checked_out' | 'confirmed';
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, unknown>;
    createdAt: string;
  }>;
}

export interface StudentFeedbackItemDto {
  id: string;
  eventId: string;
  eventTitle: string;
  organizationRating: number;
  managementRating: number;
  communicationRating: number;
  safetyRating: number;
  overallRating: number;
  comment: string;
  moderationStatus: 'published' | 'flagged' | 'hidden';
  createdAt: string;
}

export interface NgoEventFeedbackResponse {
  success: boolean;
  summary: {
    totalReviews: number;
    averageOverall: number;
    averageOrganization: number;
    averageManagement: number;
    averageCommunication: number;
    averageSafety: number;
  };
  comments: Array<{
    id: string;
    overallRating: number;
    comment: string;
    submittedAt: string;
  }>;
}

export type FeedbackModerationStatusDto =
  | 'pending_moderation'
  | 'published'
  | 'flagged'
  | 'hidden'
  | 'rejected';

export interface FeedbackModerationHistoryDto {
  fromStatus: string;
  toStatus: string;
  note: string;
  actorPlatformId?: string | null;
  at: string;
}

export interface AdminFeedbackItemDto {
  id: string;
  eventId: string;
  eventTitle: string;
  ngoName?: string;
  ngoPlatformId?: string | null;
  organizationRating: number;
  managementRating: number;
  communicationRating: number;
  safetyRating: number;
  overallRating: number;
  comment: string;
  moderationStatus: FeedbackModerationStatusDto;
  moderationNote: string;
  moderatedAt?: string | null;
  moderationHistory?: FeedbackModerationHistoryDto[];
  createdAt: string;
}

export interface MeasurableOutcomeDto {
  metric: string;
  value: string;
  unit: string;
}

export type ImpactVerificationStatusDto =
  | 'reported'
  | 'changes_requested'
  | 'verified'
  | 'rejected';

export interface ImpactRevisionHistoryDto {
  version: number;
  beneficiariesReached: number;
  activitiesSummary: string;
  evidenceNotes?: string;
  savedAt: string;
}

export interface ImpactReviewHistoryDto {
  fromStatus: string;
  toStatus: string;
  note: string;
  actorPlatformId?: string | null;
  at: string;
}

export interface ImpactReportDto {
  _id?: string;
  eventId: string;
  beneficiariesReached: number;
  activitiesSummary: string;
  measurableOutcomes: MeasurableOutcomeDto[];
  evidenceNotes: string;
  evidenceUrls: string[];
  verificationStatus: ImpactVerificationStatusDto;
  verificationNote?: string;
  verifiedAt?: string | null;
  version?: number;
  updatedAt?: string;
}

export interface AdminImpactReportItemDto {
  id: string;
  eventId: string;
  eventTitle: string;
  category: string;
  ngoName: string;
  ngoPlatformId?: string | null;
  beneficiariesReached: number;
  activitiesSummary: string;
  measurableOutcomes: MeasurableOutcomeDto[];
  evidenceNotes: string;
  evidenceUrls: string[];
  verifiedVolunteers: number;
  verifiedHours: number;
  verificationStatus: ImpactVerificationStatusDto;
  verificationNote: string;
  verifiedAt: string | null;
  version?: number;
  revisionHistory?: ImpactRevisionHistoryDto[];
  reviewHistory?: ImpactReviewHistoryDto[];
  updatedAt: string;
}

export interface NgoAnalyticsDto {
  applications: {
    total: number;
    accepted: number;
    rejected: number;
    pending: number;
    withdrawn: number;
    waitlisted: number;
  };
  recruitment: {
    requiredVolunteers: number;
    recruitedVolunteers: number;
    attendedVolunteers: number;
    fillRate: number;
    returningVolunteers: number;
    firstTimeVolunteers: number;
  };
  attendance: {
    attended: number;
    attendedVerified: number;
    attendedMarkedOnly: number;
    noShows: number;
    attendancePercentage: number;
    verifiedHours: number;
  };
  feedback: {
    totalReviews: number;
    averageOverall: number;
    averageOrganization: number;
    averageManagement: number;
    averageCommunication: number;
    averageSafety: number;
  };
  declineReasonCounts: Record<string, number>;
  impactSummary: {
    totalReports: number;
    verifiedReports: number;
    reportedBeneficiaries: number;
    verifiedBeneficiaries: number;
  };
  eventBreakdown: Array<{
    eventId: string;
    title: string;
    category: string;
    status: string;
    startDate: string;
    requiredVolunteers: number;
    applications: number;
    accepted: number;
    attended: number;
    verifiedHours: number;
    averageRating: number | null;
    reviewCount: number;
    impactStatus: string;
    beneficiariesReached: number;
  }>;
  monthlyTrends: Array<{month: string; hours: number; attended: number; applications: number}>;
  yearlyTrends: Array<{year: string; hours: number; attended: number; events: number}>;
}

export interface AdminPlatformAnalyticsDto {
  users: {
    totalUsers: number;
    totalStudents: number;
    totalNgos: number;
    totalAdmins: number;
    activeUsers: number;
    studentProfiles: number;
    ngoProfiles: number;
    ngoApproved: number;
    ngoPending: number;
    ngoRejected: number;
  };
  events: {
    total: number;
    byStatus: Record<string, number>;
    byCategory: Record<string, number>;
    options: Array<{id: string; title: string; category: string}>;
  };
  applications: {
    total: number;
    accepted: number;
    rejected: number;
    pending: number;
    withdrawn: number;
    waitlisted: number;
  };
  attendance: {
    verifiedAttendance: number;
    noShows: number;
    verifiedHours: number;
    attendancePercentage: number;
  };
  impact: {
    issuedCertificates: number;
    revokedCertificates: number;
    netCredits: number;
    totalImpactReports: number;
    pendingImpactReports: number;
    verifiedImpactReports: number;
    reportedBeneficiaries: number;
    verifiedBeneficiaries: number;
    publishedFeedbackCount: number;
    flaggedFeedbackCount: number;
  };
  monthlyGrowth: Array<{month: string; users: number; events: number; verifiedHours: number}>;
  yearlyGrowth: Array<{year: string; users: number; events: number; verifiedHours: number}>;
}

async function fetchGenericDownloadBlob(
  url: string,
  token: string | null,
  fallbackFilename: string
): Promise<{blob: Blob; filename: string}> {
  const res = await apiFetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  if (!res.ok) {
    const errPayload = await res.json().catch(() => null);
    const err = new Error(
      errPayload?.error || `Download failed with HTTP ${res.status}`
    ) as Error & {status?: number};
    err.status = res.status;
    throw err;
  }
  const cd = res.headers.get('content-disposition');
  let filename = fallbackFilename;
  if (cd) {
    const m = cd.match(/filename="?([^";\r\n]+)"?/i);
    if (m?.[1]) filename = m[1].trim().replace(/[^a-zA-Z0-9._-]+/g, '-');
  }
  return {blob: await res.blob(), filename};
}

export async function fetchStudentAnalyticsApi(
  token: string | null,
  filters: {from?: string; to?: string; category?: string} = {}
): Promise<{success: boolean; analytics: StudentAnalyticsDto}> {
  const p = new URLSearchParams();
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  if (filters.category) p.set('category', filters.category);
  const qs = p.toString();
  const res = await apiFetch(`/api/student/analytics${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchStudentPortfolioSettingsApi(
  token: string | null
): Promise<{success: boolean; portfolio: StudentPortfolioSettingsDto}> {
  const res = await apiFetch('/api/student/portfolio', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function updateStudentPortfolioSettingsApi(
  token: string | null,
  payload: {
    portfolioPublic: boolean;
    portfolioSlug?: string;
    portfolioHeadline?: string;
    portfolioShowSkills: boolean;
    portfolioShowCertificates: boolean;
    portfolioShowEvents: boolean;
    portfolioShowBadges: boolean;
  }
): Promise<{success: boolean; message: string; portfolio: Partial<StudentPortfolioSettingsDto>}> {
  const res = await apiFetch('/api/student/portfolio', {
    method: 'PUT',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchPublicPortfolioApi(
  slug: string
): Promise<{success: boolean; portfolio: PublicPortfolioDto}> {
  const res = await apiFetch(`/api/portfolios/${encodeURIComponent(slug)}`, {
    method: 'GET',
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function scanStudentQrCodeApi(
  token: string | null,
  qrToken: string
): Promise<{
  success: boolean;
  action: 'checked_in' | 'checked_out';
  message: string;
  record: Record<string, unknown>;
}> {
  const res = await apiFetch('/api/student/qr-attendance/scan', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify({token: qrToken}),
  });
  return parseApiResponse(res);
}

export async function fetchStudentQrCheckInsApi(
  token: string | null
): Promise<{success: boolean; checkIns: StudentQrCheckInItemDto[]}> {
  const res = await apiFetch('/api/student/qr-attendance', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function submitStudentFeedbackApi(
  token: string | null,
  eventId: string,
  payload: {
    organizationRating: number;
    managementRating: number;
    communicationRating: number;
    safetyRating: number;
    comment?: string;
  }
): Promise<{success: boolean; message: string; feedback: StudentFeedbackItemDto}> {
  const res = await apiFetch(
    `/api/student/events/${encodeURIComponent(eventId)}/feedback`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchStudentFeedbackApi(
  token: string | null
): Promise<{success: boolean; feedback: StudentFeedbackItemDto[]}> {
  const res = await apiFetch('/api/student/feedback', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchStudentEventCalendarLinksApi(
  token: string | null,
  eventId: string
): Promise<{
  success: boolean;
  status: string;
  googleCalendarUrl: string | null;
  icsPath: string;
}> {
  const res = await apiFetch(
    `/api/student/events/${encodeURIComponent(eventId)}/calendar-links`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function downloadStudentEventIcsApi(
  token: string | null,
  eventId: string
): Promise<{blob: Blob; filename: string}> {
  return fetchGenericDownloadBlob(
    `/api/student/events/${encodeURIComponent(eventId)}/calendar.ics`,
    token,
    `volunteerly-event-${eventId}.ics`
  );
}

export async function fetchNgoAnalyticsApi(
  token: string | null,
  filters: {from?: string; to?: string; category?: string; eventId?: string; status?: string} = {}
): Promise<{success: boolean; analytics: NgoAnalyticsDto}> {
  const p = new URLSearchParams();
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  if (filters.category) p.set('category', filters.category);
  if (filters.eventId) p.set('eventId', filters.eventId);
  if (filters.status) p.set('status', filters.status);
  const qs = p.toString();
  const res = await apiFetch(`/api/ngo/analytics${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function downloadNgoAnalyticsReportApi(
  token: string | null,
  options: {
    format: 'csv' | 'pdf';
    scope: 'monthly' | 'yearly' | 'event';
    from?: string;
    to?: string;
    category?: string;
    eventId?: string;
  }
): Promise<{blob: Blob; filename: string}> {
  const p = new URLSearchParams({format: options.format, scope: options.scope});
  if (options.from) p.set('from', options.from);
  if (options.to) p.set('to', options.to);
  if (options.category) p.set('category', options.category);
  if (options.eventId) p.set('eventId', options.eventId);
  return fetchGenericDownloadBlob(
    `/api/ngo/analytics/export?${p.toString()}`,
    token,
    `volunteerly-ngo-${options.scope}-report.${options.format}`
  );
}

export async function createNgoQrSessionApi(
  token: string | null,
  eventId: string,
  payload: {purpose: 'check_in' | 'check_out'; ttlMinutes?: number; reason?: string}
): Promise<{
  success: boolean;
  message: string;
  session: {
    id: string;
    eventId: string;
    purpose: 'check_in' | 'check_out';
    token: string;
    eventDayKey: string;
    eventDayNumber: number;
    totalDays: number;
    eventTimezone: string;
    validFrom: string;
    expiresAt: string;
    replacedSessionId: string | null;
  };
}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/qr-sessions`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoQrSessionsApi(
  token: string | null,
  eventId: string,
  dayKey?: string
): Promise<NgoQrOverviewResponse> {
  const q = dayKey ? `?dayKey=${encodeURIComponent(dayKey)}` : '';
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/qr-sessions${q}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function revokeNgoQrSessionApi(
  token: string | null,
  sessionId: string,
  reason?: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/ngo/qr-sessions/${encodeURIComponent(sessionId)}/revoke`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(reason ? {reason} : {}),
    }
  );
  return parseApiResponse(res);
}

export async function confirmNgoQrCheckInApi(
  token: string | null,
  qrCheckInId: string,
  payload: {hoursServed?: number; notes?: string} = {}
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/ngo/qr-check-ins/${encodeURIComponent(qrCheckInId)}/confirm`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchAdminQrOversightApi(
  token: string | null,
  filters?: {eventId?: string; dayKey?: string; limit?: number}
): Promise<AdminQrOversightResponse> {
  const p = new URLSearchParams();
  if (filters?.eventId) p.set('eventId', filters.eventId);
  if (filters?.dayKey) p.set('dayKey', filters.dayKey);
  if (filters?.limit) p.set('limit', String(filters.limit));
  const qs = p.toString();
  const res = await apiFetch(`/api/admin/qr-oversight${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchNgoEventFeedbackApi(
  token: string | null,
  eventId: string
): Promise<NgoEventFeedbackResponse> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/feedback`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function fetchNgoImpactReportApi(
  token: string | null,
  eventId: string
): Promise<{
  success: boolean;
  report: ImpactReportDto | null;
  verifiedParticipation: {verifiedVolunteers: number; verifiedHours: number};
}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/impact-report`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function upsertNgoImpactReportApi(
  token: string | null,
  eventId: string,
  payload: {
    beneficiariesReached: number;
    activitiesSummary: string;
    measurableOutcomes: MeasurableOutcomeDto[];
    evidenceNotes?: string;
    evidenceUrls?: string[];
  }
): Promise<{success: boolean; message: string; report: ImpactReportDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/impact-report`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function downloadNgoImpactReportApi(
  token: string | null,
  eventId: string,
  format: 'pdf' | 'csv'
): Promise<{blob: Blob; filename: string}> {
  return fetchGenericDownloadBlob(
    `/api/ngo/events/${encodeURIComponent(eventId)}/impact-report/export?format=${format}`,
    token,
    `impact-report-${eventId}.${format}`
  );
}

export async function fetchAdminPlatformAnalyticsApi(
  token: string | null,
  filters: {from?: string; to?: string; category?: string; status?: string; eventId?: string} = {}
): Promise<{success: boolean; analytics: AdminPlatformAnalyticsDto}> {
  const p = new URLSearchParams();
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  if (filters.category) p.set('category', filters.category);
  if (filters.status) p.set('status', filters.status);
  if (filters.eventId) p.set('eventId', filters.eventId);
  const qs = p.toString();
  const res = await apiFetch(`/api/admin/analytics${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchAdminFeedbackApi(
  token: string | null,
  status?: FeedbackModerationStatusDto | ''
): Promise<{
  success: boolean;
  counts?: {
    all: number;
    pending_moderation: number;
    published: number;
    flagged: number;
    hidden: number;
    rejected: number;
  };
  feedback: AdminFeedbackItemDto[];
}> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await apiFetch(`/api/admin/feedback${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function moderateAdminFeedbackApi(
  token: string | null,
  feedbackId: string,
  payload: {moderationStatus: FeedbackModerationStatusDto; moderationNote?: string}
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/admin/feedback/${encodeURIComponent(feedbackId)}/moderate`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function fetchAdminImpactReportsApi(
  token: string | null,
  status?: ImpactVerificationStatusDto | ''
): Promise<{
  success: boolean;
  counts?: {
    all: number;
    reported: number;
    changes_requested: number;
    verified: number;
    rejected: number;
  };
  reports: AdminImpactReportItemDto[];
}> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await apiFetch(`/api/admin/impact-reports${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function verifyAdminImpactReportApi(
  token: string | null,
  reportId: string,
  payload: {
    verificationStatus: ImpactVerificationStatusDto;
    verificationNote?: string;
  }
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/admin/impact-reports/${encodeURIComponent(reportId)}/verify`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function downloadAdminPlatformImpactReportApi(
  token: string | null,
  format: 'pdf' | 'csv',
  filters: {from?: string; to?: string; category?: string; status?: string} = {}
): Promise<{blob: Blob; filename: string}> {
  const p = new URLSearchParams({format});
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  if (filters.category) p.set('category', filters.category);
  if (filters.status) p.set('status', filters.status);
  return fetchGenericDownloadBlob(
    `/api/admin/impact-reports/export?${p.toString()}`,
    token,
    `volunteerly-platform-impact.${format}`
  );
}

// ============================================================================
// RECRUITMENT SCHEDULING, SELECTION SCORING, SAFETY & OVERSIGHT
// ============================================================================

export interface StudentEventRecruitmentDto {
  eventId: string;
  isRemote?: boolean;
  startDate?: string;
  publishedAt?: string | null;
  eventTimezone: string;
  applicationScheduleMode: 'enforced' | 'legacy';
  applicationOpenAt: string;
  originalApplicationCloseAt?: string | null;
  extendedApplicationCloseAt?: string | null;
  applicationCloseAt: string;
  windowDays: number;
  minAdvanceDays?: number;
  msUntilOpen: number;
  msUntilClose: number;
  recruitmentStatus: string;
  minVolunteers: number | null;
  maxVolunteers: number;
  registeredCount: number;
  extensionCount: number;
  distance: {
    distanceKm: number | null;
    proximityLabel: string;
    withinPreferredDistance: boolean | null;
    source: string;
  };
  isOutdoor: boolean;
  safetyInstructions: string;
  safetyPolicyVersion: string;
  safetyAcknowledged: boolean;
  safetyAcknowledgedAt: string | null;
  myRegistration: {
    id: string;
    status: string;
    waitlistPosition: number | null;
    rejectionReason: string;
  } | null;
}

export async function fetchStudentEventRecruitmentApi(
  token: string | null,
  eventId: string
): Promise<{success: boolean; recruitment: StudentEventRecruitmentDto}> {
  const res = await apiFetch(
    `/api/student/events/${encodeURIComponent(eventId)}/recruitment`,
    {headers: authHeaders(token), credentials: 'include'}
  );
  return parseApiResponse(res);
}

export async function acknowledgeStudentEventSafetyApi(
  token: string | null,
  eventId: string,
  accepted: boolean
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/student/events/${encodeURIComponent(eventId)}/safety-acknowledge`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({accepted}),
    }
  );
  return parseApiResponse(res);
}

export interface NgoSelectionCandidateDto {
  registrationId: string;
  studentName: string;
  institution: string;
  department: string;
  yearOfStudy: string;
  status: string;
  waitlistPosition: number | null;
  registeredAt: string;
  selectionScore: number | null;
  selectionBreakdown: {
    skillsQualifications: number;
    volunteeringExperience: number;
    distance: number;
    availability: number;
    reliability: number;
  } | null;
  selectionReasons: string[];
  estimatedDistanceKm: number | null;
  withinMaxTravelNote: boolean | null;
  safetyAcknowledged: boolean;
  rejectionReason: string;
}

export interface NgoSelectionBoardDto {
  success: boolean;
  event: {
    id: string;
    title: string;
    isRemote?: boolean;
    publishedAt?: string | null;
    eventTimezone: string;
    applicationScheduleMode: string;
    applicationOpenAt: string | null;
    originalApplicationCloseAt?: string | null;
    extendedApplicationCloseAt?: string | null;
    applicationCloseAt: string;
    registrationDeadline: string;
    startDate: string;
    minVolunteers: number | null;
    maxVolunteers: number;
    registeredCount: number;
    recruitmentStatus: string;
    isOverflow: boolean;
    extensionCount: number;
    adminApprovedExtensionAllowance: number;
    minAdvanceDays?: number;
    windowDays?: number;
    requiresAdminException: boolean;
    adminExceptionStatus: string;
    isOutdoor: boolean;
    safetyDeclarationStatus: string;
  };
  shortage: {
    minVolunteers: number | null;
    maxVolunteers: number;
    approvedCount: number;
    pendingCount: number;
    waitlistedCount: number;
    eligibleCount: number;
    hasShortage: boolean;
    shortageCount: number;
    extensionCount: number;
    adminApprovedExtensionAllowance: number;
    canSelfExtendTwoDays: boolean;
    recruitmentStatus: string;
  };
  candidates: NgoSelectionCandidateDto[];
}

export async function fetchNgoSelectionBoardApi(
  token: string | null,
  eventId: string,
  refresh = false
): Promise<NgoSelectionBoardDto> {
  const q = refresh ? '?refresh=true' : '';
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/selection-board${q}`,
    {headers: authHeaders(token), credentials: 'include'}
  );
  return parseApiResponse(res);
}

export async function recalculateNgoSelectionScoresApi(
  token: string | null,
  eventId: string
): Promise<{success: boolean; message: string; scoredCount: number}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/selection-scores/recalculate`,
    {method: 'POST', credentials: 'include', headers: authHeaders(token)}
  );
  return parseApiResponse(res);
}

export async function waitlistNgoRegistrationApi(
  token: string | null,
  registrationId: string,
  reason?: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/ngo/registrations/${encodeURIComponent(registrationId)}/waitlist`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({reason: reason || ''}),
    }
  );
  return parseApiResponse(res);
}

export async function extendNgoEventTwoDaysApi(
  token: string | null,
  eventId: string,
  reason?: string
): Promise<{success: boolean; message: string; targetedInvitationsSent: number}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/extend-two-days`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({reason: reason || ''}),
    }
  );
  return parseApiResponse(res);
}

export async function requestNgoScheduleExceptionApi(
  token: string | null,
  eventId: string,
  reason: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/request-exception`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({reason}),
    }
  );
  return parseApiResponse(res);
}

export interface OutdoorSafetyDeclarationDto {
  _id?: string;
  policyVersion: string;
  disclaimerText?: string;
  disclaimerAcknowledged: boolean;
  safetyInstructions: string;
  supportingDocumentUrls: string[];
  acceptedAt?: string;
  adminReviewStatus?: string;
  adminReviewNote?: string;
  declarationResponses: {
    safeVenueAndPermissions: boolean;
    safeVenueNotes?: string;
    riskAssessmentAndWeather: boolean;
    riskAssessmentNotes?: string;
    volunteerSupervision: boolean;
    supervisionNotes?: string;
    firstAidAndEmergency: boolean;
    firstAidNotes?: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    emergencyContactRole?: string;
    transportationProvided: boolean;
    transportationSafety: boolean;
    transportationNotes?: string;
    attendanceAndSafeDeparture: boolean;
    departureNotes?: string;
    incidentReportingAndEscalation: boolean;
    incidentNotes?: string;
    volunteerReleaseProcedures: boolean;
    releaseNotes?: string;
  };
  history?: Array<{policyVersion: string; acceptedAt: string; summary: string}>;
}

export async function fetchNgoSafetyDeclarationApi(
  token: string | null,
  eventId: string
): Promise<{
  success: boolean;
  policyVersion: string;
  disclaimerText: string;
  isOutdoor: boolean;
  safetyDeclarationStatus: string;
  studentAcknowledgementsCount: number;
  declaration: OutdoorSafetyDeclarationDto | null;
}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/safety-declaration`,
    {headers: authHeaders(token), credentials: 'include'}
  );
  return parseApiResponse(res);
}

export async function submitNgoSafetyDeclarationApi(
  token: string | null,
  eventId: string,
  payload: {
    disclaimerAcknowledged: boolean;
    safetyInstructions: string;
    supportingDocumentUrls: string[];
    declarationResponses: OutdoorSafetyDeclarationDto['declarationResponses'];
  }
): Promise<{success: boolean; message: string; declaration: OutdoorSafetyDeclarationDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/safety-declaration`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export interface AdminRecruitmentOversightDto {
  pendingExceptions: Array<{
    id: string;
    title: string;
    ngoName: string;
    startDate: string;
    adminExceptionReason: string;
  }>;
  shortages: Array<{
    id: string;
    title: string;
    ngoName: string;
    registeredCount: number;
    minVolunteers: number | null;
    maxVolunteers: number;
    extensionCount: number;
    adminApprovedExtensionAllowance: number;
    recruitmentStatus: string;
  }>;
  extendedEvents: Array<{
    id: string;
    title: string;
    ngoName: string;
    extensionCount: number;
    registrationDeadline: string;
  }>;
  monitoredEvents: Array<{
    id: string;
    title: string;
    ngoName: string;
    status: string;
    isRemote?: boolean;
    eventTimezone: string;
    startDate?: string;
    applicationOpenAt: string | null;
    originalApplicationCloseAt?: string | null;
    extendedApplicationCloseAt?: string | null;
    applicationCloseAt: string;
    extensionCount?: number;
    registeredCount: number;
    minVolunteers: number | null;
    maxVolunteers: number;
    recruitmentStatus: string;
    isOutdoor: boolean;
    safetyDeclarationStatus: string;
  }>;
  safetyDeclarations: Array<{
    id: string;
    eventId: string;
    eventTitle: string;
    ngoName: string;
    policyVersion: string;
    acceptedAt: string;
    adminReviewStatus: string;
    adminReviewNote: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    transportationProvided: boolean;
    supportingDocumentUrls: string[];
  }>;
  selectionAudits: Array<{
    id: string;
    action: string;
    actorRole: string;
    details: Record<string, unknown>;
    createdAt: string;
  }>;
}

export async function fetchAdminRecruitmentOversightApi(
  token: string | null
): Promise<{success: boolean; oversight: AdminRecruitmentOversightDto}> {
  const res = await apiFetch('/api/admin/recruitment-oversight', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function decideAdminScheduleExceptionApi(
  token: string | null,
  eventId: string,
  decision: 'approved' | 'rejected',
  note: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/schedule-exception`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({decision, note}),
    }
  );
  return parseApiResponse(res);
}

export async function authorizeAdminExtraExtensionApi(
  token: string | null,
  eventId: string,
  applyImmediately = true,
  note = ''
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/authorize-extension`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({applyImmediately, note}),
    }
  );
  return parseApiResponse(res);
}

export async function reviewAdminSafetyDeclarationApi(
  token: string | null,
  declarationId: string,
  status: 'approved' | 'flagged',
  note: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/admin/safety-declarations/${encodeURIComponent(declarationId)}/review`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({status, note}),
    }
  );
  return parseApiResponse(res);
}

export interface NgoEventAutomationSummaryDto {
  eventId: string;
  status: string;
  lifecycleStage: string;
  recruitmentStatus: string;
  isRemote: boolean;
  eventTimezone: string;
  openSlots: number;
  approvedCount: number;
  pendingCount: number;
  waitlistedCount: number;
  isRecruitingShortage: boolean;
  tasksTotal: number;
  tasksAutoAssigned: number;
  tasksCompleted: number;
  verifiedAttendanceCount: number;
  creditsIssuedCount: number;
  certificatesIssuedCount: number;
  feedbackSubmittedCount: number;
  reminder24hSentAt: string | null;
  feedbackRequestedAt: string | null;
  impactDraftGeneratedAt: string | null;
  impactReportStatus: string;
  anomalies: Array<{
    code: string;
    severity: 'info' | 'warning' | 'critical';
    message: string;
    entityId?: string;
    detectedAt: string;
  }>;
}

export async function fetchNgoEventAutomationSummaryApi(
  token: string | null,
  eventId: string
): Promise<{success: boolean; summary: NgoEventAutomationSummaryDto}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/automation-summary`,
    {
      headers: authHeaders(token),
      credentials: 'include',
    }
  );
  return parseApiResponse(res);
}

export async function autoAssignNgoEventTasksApi(
  token: string | null,
  eventId: string,
  tasks: Array<{
    title: string;
    description?: string;
    priority?: 'low' | 'medium' | 'high';
    dueDate?: string | null;
    requiredSkills?: string[];
  }>
): Promise<{
  success: boolean;
  message: string;
  createdCount: number;
  skippedCount: number;
  assignments: Array<{
    taskId: string;
    title: string;
    studentUserId: string;
    score: number;
    reason: string;
  }>;
  skipped: Array<{title: string; reason: string}>;
}> {
  const res = await apiFetch(
    `/api/ngo/events/${encodeURIComponent(eventId)}/tasks/auto-assign`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({tasks}),
    }
  );
  return parseApiResponse(res);
}

export interface AdminAutomationStatusDto {
  jobKey: string;
  status: 'idle' | 'running' | 'succeeded' | 'failed';
  lockedBy: string | null;
  leaseUntil: string | null;
  lastRunAt: string | null;
  lastSucceededAt: string | null;
  nextRunAt: string | null;
  consecutiveFailures: number;
  totalRuns: number;
  lastTriggerSource: string | null;
  lastDurationMs: number;
  lastError: string;
  lastSummary: Record<string, unknown>;
  stageCounts: Record<string, number>;
  notificationQueue: Record<string, number>;
  openAnomalyCount: number;
  anomalies: Array<{
    eventId: string;
    eventTitle: string;
    eventStatus: string;
    lifecycleStage: string;
    code: string;
    severity: 'info' | 'warning' | 'critical';
    message: string;
    entityId: string;
    detectedAt: string;
  }>;
}

export async function fetchAdminAutomationStatusApi(
  token: string | null
): Promise<{success: boolean; automation: AdminAutomationStatusDto}> {
  const res = await apiFetch('/api/admin/automation/status', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function runAdminAutomationTickApi(
  token: string | null,
  force = false
): Promise<{success: boolean; skipped: boolean; reason: string | null; summary: Record<string, unknown>}> {
  const res = await apiFetch('/api/admin/automation/run', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify({force}),
  });
  return parseApiResponse(res);
}

export async function resolveAdminEventAnomalyApi(
  token: string | null,
  eventId: string,
  payload: {
    code: string;
    entityId?: string;
    note?: string;
    action?: 'resolve' | 'escalate' | 'reject';
  }
): Promise<{success: boolean; action?: string; resolvedCount: number}> {
  const res = await apiFetch(
    `/api/admin/automation/events/${encodeURIComponent(eventId)}/anomalies/resolve`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function retryAdminAutomationJobApi(
  token: string | null,
  jobKey: string
): Promise<{
  success: boolean;
  message: string;
  skipped: boolean;
  summary: Record<string, unknown>;
}> {
  const res = await apiFetch(
    `/api/admin/automation/jobs/${encodeURIComponent(jobKey)}/retry`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    }
  );
  return parseApiResponse(res);
}

// ============================================================================
// Platform Enhancement APIs (Verification, Effectiveness, Reliability, Media,
// Nearby Discovery, Unified Notification Center & Admin Exception Queue)
// ============================================================================

export async function listNotifications(
  token: string | null,
  query: {type?: string; unreadOnly?: boolean; limit?: number} = {}
): Promise<{
  success: boolean;
  notifications: Array<{
    _id: string;
    title: string;
    message: string;
    type: string;
    isRead: boolean;
    emailSent?: boolean;
    createdAt: string;
  }>;
  unreadCount: number;
}> {
  const params = new URLSearchParams();
  if (query.type) params.set('type', query.type);
  if (query.unreadOnly) params.set('unreadOnly', 'true');
  if (query.limit) params.set('limit', String(query.limit));
  const res = await apiFetch(`/api/notifications${params.toString() ? `?${params}` : ''}`, {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function markNotificationRead(token: string | null, id: string) {
  const res = await apiFetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
    method: 'PATCH',
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function markAllNotificationsRead(token: string | null) {
  const res = await apiFetch('/api/notifications/read-all', {
    method: 'PATCH',
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function getNotificationPreferences(token: string | null): Promise<{
  success: boolean;
  preferences: {
    pushEnabled?: boolean;
    emailEnabled?: boolean;
    nearbyEventsEnabled?: boolean;
    nearbyRadiusKm?: number;
    pausePromotional?: boolean;
    mutedCategories?: string[];
  };
  hasPushSubscription: boolean;
}> {
  const res = await apiFetch('/api/notifications/preferences', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function updateNotificationPreferences(
  token: string | null,
  payload: Record<string, unknown>
) {
  const res = await apiFetch('/api/notifications/preferences', {
    method: 'PATCH',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function savePushSubscription(
  token: string | null,
  sub: {endpoint: string; keys?: {p256dh?: string; auth?: string}}
) {
  const res = await apiFetch('/api/notifications/push-subscription', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(sub),
  });
  return parseApiResponse(res);
}

export async function removePushSubscription(token: string | null) {
  const res = await apiFetch('/api/notifications/push-subscription', {
    method: 'DELETE',
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

async function uploadImageAsset(token: string | null, endpoint: string, file: File) {
  const form = new FormData();
  form.append('image', file);
  const res = await apiFetch(endpoint, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(token),
    body: form,
  });
  return parseApiResponse(res);
}

export async function uploadStudentAvatarApi(token: string | null, file: File) {
  const res = (await uploadImageAsset(token, '/api/student/profile/image', file)) as {
    profileImage: {url: string; thumbnailUrl: string};
  };
  return res.profileImage;
}

export async function removeStudentAvatarApi(token: string | null) {
  const res = await apiFetch('/api/student/profile/image', {
    method: 'DELETE',
    headers: authHeaders(token),
    credentials: 'include',
  });
  await parseApiResponse(res);
}

export async function uploadNgoLogoApi(token: string | null, file: File) {
  const res = (await uploadImageAsset(token, '/api/ngo/profile/logo', file)) as {
    logoImage: {url: string; thumbnailUrl: string};
  };
  return res.logoImage;
}

export async function removeNgoLogoApi(token: string | null) {
  const res = await apiFetch('/api/ngo/profile/logo', {
    method: 'DELETE',
    headers: authHeaders(token),
    credentials: 'include',
  });
  await parseApiResponse(res);
}

export async function uploadNgoHeadImageApi(token: string | null, file: File) {
  const res = (await uploadImageAsset(token, '/api/ngo/profile/head-image', file)) as {
    headProfileImage: {url: string; thumbnailUrl: string};
  };
  return res.headProfileImage;
}

export async function removeNgoHeadImageApi(token: string | null) {
  const res = await apiFetch('/api/ngo/profile/head-image', {
    method: 'DELETE',
    headers: authHeaders(token),
    credentials: 'include',
  });
  await parseApiResponse(res);
}

export async function fetchStudentVerificationStatusApi(token: string | null) {
  const res = await apiFetch('/api/student/verification/status', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function submitStudentIdentityConsentApi(
  token: string | null,
  payload: {
    method: 'masked_document' | 'authorized_provider' | 'alternative_review';
    consentGiven: boolean;
    providerReference?: string;
    maskedLast4?: string;
    notes?: string;
  }
) {
  const res = await apiFetch('/api/student/verification/identity-consent', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchStudentEffectivenessApi(token: string | null) {
  const res = await apiFetch('/api/student/effectiveness', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function submitEffectivenessDisputeApi(
  token: string | null,
  payload: {dimension: 'reliability' | 'performance' | 'experience'; reason: string; evidenceNote?: string}
) {
  const res = await apiFetch('/api/student/effectiveness/dispute', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchStudentNearbyEventsApi(token: string | null) {
  const res = await apiFetch('/api/student/nearby-events', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function fetchNgoVerificationStatusApi(token: string | null) {
  const res = await apiFetch('/api/ngo/verification/status', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function fetchNgoReliabilityApi(token: string | null) {
  const res = await apiFetch('/api/ngo/reliability', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function fetchAdminUnifiedExceptionsApi(token: string | null) {
  const res = await apiFetch('/api/admin/exceptions', {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export interface VerificationWorkflowUserDto {
  id: string;
  uniquePlatformId: string | null;
  email: string;
  role: 'student' | 'ngo';
  displayName: string;
  secondaryLabel: string;
  status: AccountStatus;
  verificationState: string;
  allowedNextStates: string[];
  verificationExpiresAt: string | null;
  verificationBadges: VerificationBadgeItemDto[];
  history: VerificationHistoryEntryDto[];
  profileSummary: Record<string, any> | null;
}

export async function lookupAdminVerificationUsersApi(
  token: string | null,
  q: string,
  role?: 'student' | 'ngo' | 'all'
): Promise<{success: boolean; users: VerificationWorkflowUserDto[]}> {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (role && role !== 'all') params.set('role', role);
  const res = await apiFetch(`/api/admin/verifications/lookup?${params.toString()}`, {
    headers: authHeaders(token),
    credentials: 'include',
  });
  return parseApiResponse(res);
}

export async function updateAdminVerificationWorkflowStateApi(
  token: string | null,
  userId: string,
  payload: {
    expectedRole?: 'student' | 'ngo';
    nextState: string;
    reason: string;
    expiresInDays?: number;
    verifyIdentity?: boolean;
    identityDecision?: string;
    verifyCollege?: boolean;
    collegeDecision?: string;
    verifyRegistration?: boolean;
    registrationDecision?: string;
    verifyIdentityDetails?: boolean;
    identityDetailsDecision?: string;
    verifyRepresentative?: boolean;
    representativeDecision?: string;
    verifySigningAuthority?: boolean;
    signingAuthorityDecision?: string;
    signingAuthorityProofNote?: string;
  }
): Promise<{
  success: boolean;
  message: string;
  user: {
    id: string;
    uniquePlatformId: string | null;
    email: string;
    role: 'student' | 'ngo';
    status: AccountStatus;
    verificationState: string;
    allowedNextStates: string[];
    verificationExpiresAt: string | null;
    history: VerificationHistoryEntryDto[];
  };
  badges: VerificationBadgeItemDto[];
  profileSummary: Record<string, any> | null;
}> {
  const res = await apiFetch(
    `/api/admin/verifications/${encodeURIComponent(userId)}/workflow-state`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

// ============================================================================
// Existing User Mandatory Compliance APIs
// ============================================================================

export type ComplianceStatusDto =
  | 'compliant'
  | 'action_required'
  | 'pending_review'
  | 'restricted';

export interface ComplianceEvaluationDto {
  required: boolean;
  status: ComplianceStatusDto;
  missingRequirements: string[];
  missingProfileFields: string[];
  checklist: DocumentChecklistDto;
  declarationAccepted: boolean;
  declarationAcceptedAt: string | null;
  identityConsentGiven: boolean;
  identityStatus: string;
  deadlineAt: string | null;
  gracePeriodDays: number;
  daysRemaining: number | null;
  isGracePeriodExpired: boolean;
  allowedFeatures: string[];
  restrictedFeatures: string[];
  reminderCount: number;
  initialEmailSentAt: string | null;
  lastReminderSentAt: string | null;
}

export interface ComplianceHistoryEntryDto {
  action: string;
  note: string;
  actorRole: string;
  at: string;
}

export interface MyComplianceResponseDto {
  success: boolean;
  uniquePlatformId: string | null;
  role: UserRole;
  compliance: ComplianceEvaluationDto;
  history: ComplianceHistoryEntryDto[];
}

export interface ComplianceScanSummaryDto {
  dryRun: boolean;
  scanned: number;
  compliant: number;
  actionRequired: number;
  pendingReview: number;
  restricted: number;
  emailsQueued: number;
  skippedDuplicateEmails: number;
  skippedInvalidEmails: number;
  items: Array<{
    userId: string;
    uniquePlatformId: string | null;
    role: string;
    email: string;
    status: ComplianceStatusDto;
    missingCount: number;
    missingRequirements: string[];
    deadlineAt: string | null;
    emailAction: string;
  }>;
}

export async function fetchMyComplianceApi(
  token: string | null
): Promise<MyComplianceResponseDto> {
  const res = await apiFetch('/api/auth/compliance', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function submitMyComplianceApi(
  token: string | null,
  formData: FormData
): Promise<{
  success: boolean;
  message: string;
  compliance: ComplianceEvaluationDto;
}> {
  const res = await apiFetch('/api/auth/compliance/submit', {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(token),
    body: formData,
  });
  return parseApiResponse(res);
}

export async function runAdminComplianceScanApi(
  token: string | null,
  payload?: {dryRun?: boolean; gracePeriodDays?: number; reminderIntervalDays?: number}
): Promise<{
  success: boolean;
  message: string;
  summary: ComplianceScanSummaryDto;
}> {
  const res = await apiFetch('/api/admin/compliance/scan', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify({
      dryRun: payload?.dryRun !== false,
      gracePeriodDays: payload?.gracePeriodDays,
      reminderIntervalDays: payload?.reminderIntervalDays,
    }),
  });
  return parseApiResponse(res);
}

// ============================================================================
// Smart Recruitment & Graduation Classification (Admin)
// ============================================================================

export interface AdminClassificationItemDto {
  userId: string;
  uniquePlatformId: string | null;
  email: string;
  accountStatus: string;
  fullName: string;
  institution: string;
  department: string;
  yearOfStudy: string;
  graduationMonth: number | null;
  graduationYear: number | null;
  graduationLabel: string;
  educationClassification: 'student' | 'graduate' | 'pending_graduation_info';
  educationClassificationLabel: string;
  classificationUpdatedAt: string | null;
  graduationReviewStatus: 'none' | 'pending_review' | 'approved' | 'rejected';
  graduationChangeHistory: Array<{
    previousMonth: number | null;
    previousYear: number | null;
    newMonth: number | null;
    newYear: number | null;
    previousClassification: string;
    newClassification: string;
    source: string;
    note?: string;
    changedAt: string;
  }>;
}

export interface AdminSmartRecruitmentAnalyticsDto {
  success: boolean;
  timezone: string;
  classifications: {
    totalStudents: number;
    student: number;
    graduate: number;
    pending_graduation_info: number;
    pendingReview: number;
  };
  schedulerJobState: {
    status: string;
    lastRunAt?: string | null;
    nextRunAt?: string | null;
    lastError?: string;
    totalRuns?: number;
    lastSummary?: Record<string, unknown>;
  } | null;
  interestDistribution: Array<{sector: string; count: number}>;
  studentsWithInterests: number;
  studentsWithNoInterests: number;
  eventSectorDistribution: Array<{sector: string; count: number}>;
  missingSectorEventsCount: number;
  missingSectorEvents: Array<{
    eventId: string;
    title: string;
    ngoName: string;
    status: string;
    startDate: string;
    sectorClassificationStatus: string;
  }>;
  fullEventsCount: number;
  fullEvents: Array<{
    eventId: string;
    title: string;
    ngoName: string;
    sectorDisplay: string;
    registeredCount: number;
    maxVolunteers: number;
    startDate: string;
  }>;
  closedEventsCount: number;
  closedEvents: Array<{
    eventId: string;
    title: string;
    ngoName: string;
    sectorDisplay: string;
    registeredCount: number;
    maxVolunteers: number;
    closedAt: string;
    startDate: string;
  }>;
  notificationStats: Record<string, number>;
  interestMatchingSummary: {
    totalMatched: number;
    totalNotified: number;
    totalSkippedOptOut: number;
    totalSkippedDuplicate: number;
  };
  educationEngagement?: {
    interestedStudents: number;
    interestedGraduates: number;
    interestedPending: number;
    notificationsSent: number;
    notificationsDelivered: number;
    notificationsFailed: number;
    graduateNotificationsSent: number;
    educationStudentApplications: number;
    educationGraduateApplications: number;
    totalStudentApplications: number;
    totalGraduateApplications: number;
    totalPendingClassApplications: number;
    attendedStudentCount: number;
    attendedGraduateCount: number;
    completedProgrammes: number;
    totalVerifiedProgrammeHours: number;
  };
  applicantCategoryBreakdown?: {
    events: {
      students_only: number;
      non_students_only: number;
      both: number;
      legacyDefaulted: number;
    };
    programmes: {
      students_only: number;
      non_students_only: number;
      both: number;
      legacyDefaulted: number;
    };
  };
  eligibilityRejections?: {
    events: number;
    programmes: number;
    total: number;
  };
  profileCompletionGaps?: {
    incompleteSectors: number;
    incompleteTeachingPreferences: number;
    incompleteAvailability: number;
    completeProfiles: number;
    totalProfilesEvaluated: number;
  };
  availabilityDistribution?: {
    declaredCount: number;
    undeclaredCount: number;
    byDay: Array<{day: string; count: number}>;
    byFrequency: Array<{frequency: string; count: number}>;
  };
  ngoWeeklyScheduleStats?: {
    totalProgrammes: number;
    customPerDaySchedules: number;
    uniformLegacySchedules: number;
    averageDaysPerWeek: number;
    mustAttendAllCount: number;
    allowDaySelectionCount: number;
    acceptFlexibleCount: number;
    programmes: Array<{
      programmeId: string;
      name: string;
      sector: string;
      daysPerWeek: number;
      status: string;
      mustAttendAllDays: boolean;
    }>;
  };
  programmeMatchRates?: {
    full: number;
    partial: number;
    none: number;
    availability_missing: number;
    assignmentPendingConfirmation: number;
    assignmentAccepted: number;
    assignmentDeclined: number;
  };
  programmeAttendanceTrends?: {
    totalSessions: number;
    completedSessions: number;
    cancelledSessions: number;
    scheduledSessions: number;
    totalAbsencesReported: number;
    totalCheckIns: number;
    confirmedCheckIns: number;
    verifiedHoursFromCheckIns: number;
  };
  sectorInterestsByClassification?: {
    student: Record<string, number>;
    graduate: Record<string, number>;
  };
  recentAuditHistory: Array<{
    _id: string;
    action: string;
    actorRole: string;
    targetUserId: string | null;
    details: Record<string, unknown>;
    createdAt: string;
  }>;
}

export async function fetchAdminClassificationsApi(
  token: string | null,
  query: {
    search?: string;
    classification?: string;
    reviewStatus?: string;
    page?: number;
    limit?: number;
  } = {}
): Promise<{
  success: boolean;
  timezone: string;
  counts: {
    total: number;
    student: number;
    graduate: number;
    pending_graduation_info: number;
    pendingReview: number;
  };
  items: AdminClassificationItemDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.search?.trim()) params.set('search', query.search.trim());
  if (query.classification) params.set('classification', query.classification);
  if (query.reviewStatus) params.set('reviewStatus', query.reviewStatus);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  const res = await apiFetch(`/api/admin/classifications${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function reviewAdminClassificationApi(
  token: string | null,
  userId: string,
  payload: {
    decision: 'approved' | 'rejected';
    note?: string;
    graduationMonth?: number;
    graduationYear?: number;
  }
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(`/api/admin/classifications/${encodeURIComponent(userId)}/review`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function runAdminGraduationJobApi(
  token: string | null,
  dryRun = false
): Promise<{
  success: boolean;
  acquired: boolean;
  skippedReason?: string;
  summary: Record<string, unknown>;
}> {
  const res = await apiFetch('/api/admin/classifications/run', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify({dryRun}),
  });
  return parseApiResponse(res);
}

export async function fetchAdminSmartRecruitmentAnalyticsApi(
  token: string | null,
  search = ''
): Promise<AdminSmartRecruitmentAnalyticsDto> {
  const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
  const res = await apiFetch(`/api/admin/smart-recruitment/analytics${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function updateAdminEventSectorApi(
  token: string | null,
  eventId: string,
  payload: {
    sector: string;
    sectorOtherDescription?: string;
    note?: string;
    notifyMatchingStudents?: boolean;
  }
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(`/api/admin/events/${encodeURIComponent(eventId)}/sector`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

// ==================== COMMUNITY DEVELOPMENT PROGRAMMES ====================

export interface CommunityProgrammeDto {
  _id: string;
  programmeCode: string;
  ngoUserId: string;
  ngoPlatformId?: string | null;
  ngoName?: string | null;
  ngoVerified?: boolean;
  name: string;
  description: string;
  sector: string;
  sectorOtherDescription?: string | null;
  sectorDisplay: string;
  applicantCategory?: 'students_only' | 'non_students_only' | 'both';
  applicantCategoryLabel?: string;
  isLegacyApplicantCategory?: boolean;
  eligibilityRejectionCount?: number;
  myEligibility?: {
    eligible: boolean;
    code: 'ELIGIBLE' | 'STUDENTS_ONLY' | 'NON_STUDENTS_ONLY' | 'GRADUATION_INFO_REQUIRED';
    applicantCategory: 'students_only' | 'non_students_only' | 'both';
    applicantCategoryLabel: string;
    classification: 'student' | 'graduate' | 'pending_graduation_info';
    classificationLabel: string;
    reason: string;
  } | null;
  objectives?: string;
  institutionType: string;
  institutionName?: string;
  location: {
    village?: string;
    mandal?: string;
    district: string;
    state: string;
    pincode?: string;
    addressNote?: string;
  };
  coordinatorName: string;
  coordinatorContact?: string;
  involvesChildren: boolean;
  educationDetails?: {
    subjects: string[];
    otherSubjectDescription?: string;
    classGroups: string[];
    aggregateBeneficiaries: number;
    languagesRequired: string[];
    otherLanguageDescription?: string;
    preferredExperienceLevel?: string | null;
    preferredQualifications?: string;
  } | null;
  requirements: {
    volunteersRequired: number;
    skillsRequired: string[];
    preferredExperience?: string;
    qualificationsRequired?: string;
    preferredVolunteerSectors?: string[];
    responsibilities?: string;
    eligibilityRequirements?: string;
  };
  schedule: {
    startDate: string;
    endDate: string;
    recurringDays: string[];
    startTime: string;
    endTime: string;
    sessionDurationMinutes: number;
    timezone: string;
    extendedUntil?: string | null;
    weeklySchedule?: ProgrammeWeeklyScheduleSlotDto[];
  } | null;
  weeklySchedule?: ProgrammeWeeklyScheduleSlotDto[];
  commitmentPolicy?: ProgrammeCommitmentPolicyDto;
  isLegacySchedule?: boolean;
  scheduleSummary: string;
  safeguarding: {
    declarationAccepted: boolean;
    permissionObtained: boolean;
    supervisionArranged: boolean;
    childProtectionFollowed: boolean;
    noUnauthorisedContact: boolean;
    noUnnecessaryChildData: boolean;
    mediaConsentFollowed: boolean;
    declaredAt?: string | null;
    permissionDocumentsCount: number;
    permissionDocuments: Array<{
      _id: string;
      originalName: string;
      mimeType: string;
      bytes: number;
      description?: string;
      verificationStatus: string;
      reviewNote?: string;
      uploadedAt: string;
    }>;
  };
  status: string;
  reviewNote?: string;
  approvedVolunteerCount: number;
  totalCompletedSessions: number;
  totalVerifiedHours: number;
  matchScore?: number;
  matchReasons?: string[];
  scheduleMatchStatus?: ScheduleMatchStatus;
  matchingDays?: ProgrammeDayOfWeek[];
  missingDays?: ProgrammeDayOfWeek[];
  meetsCommitment?: boolean;
  myApplication?: {
    _id: string;
    status: string;
    requestedDays?: ProgrammeDayOfWeek[];
    assignedDays?: ProgrammeDayOfWeek[];
    scheduleMatchStatus?: ScheduleMatchStatus;
    assignmentStatus?: AssignmentStatus;
    assignmentNote?: string;
    expectedAttendanceFrequency?: string;
    assignmentDeclineReason?: string;
    assignedResponsibilities?: string;
    totalVerifiedHours: number;
    sessionsAttendedCount: number;
    createdAt: string;
  } | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ProgrammeSessionDto {
  _id: string;
  programmeId: string;
  programmeName?: string;
  sessionNumber: number;
  sessionDateKey: string;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  startAt: string;
  endAt: string;
  timezone: string;
  status: string;
  assignedVolunteerIds: string[];
  activityReport?: string;
  progressObservations?: string;
  cancellationReason?: string;
  replacementNeededCount?: number;
  replacementNote?: string;
}

export interface ProgrammeApplicationItemDto {
  _id: string;
  programmeId: string;
  studentUserId: string;
  studentPlatformId?: string | null;
  status: string;
  motivationNote?: string;
  availabilityNote?: string;
  requestedDays?: ProgrammeDayOfWeek[];
  assignedDays?: ProgrammeDayOfWeek[];
  scheduleMatchStatus?: ScheduleMatchStatus;
  assignmentStatus?: AssignmentStatus;
  assignmentNote?: string;
  expectedAttendanceFrequency?: string;
  assignmentDeclineReason?: string;
  assignedResponsibilities?: string;
  matchScore: number;
  matchBreakdown?: {
    reasons?: string[];
    scheduleMatchStatus?: ScheduleMatchStatus;
    matchingDays?: ProgrammeDayOfWeek[];
    missingDays?: ProgrammeDayOfWeek[];
    meetsCommitment?: boolean;
  };
  totalVerifiedHours: number;
  sessionsAttendedCount: number;
  volunteer?: {
    userId: string;
    platformId?: string | null;
    fullName: string;
    institution?: string;
    department?: string;
    yearOfStudy?: string;
    skills?: string[];
    educationClassification?: string;
    educationClassificationLabel?: string;
    interestedSectors?: string[];
    weeklyAvailability?: (WeeklyAvailabilityDto & {summary?: string}) | null;
    teachingPreferences?: {
      subjects: string[];
      classGroups: string[];
      experienceLevel: string | null;
      preferredLanguages: string[];
      additionalDetails?: string;
      selfDeclared?: boolean;
    } | null;
  };
  programme?: Partial<CommunityProgrammeDto> | null;
}

export interface ProgrammeReportDto {
  _id: string;
  programmeId: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  sessionsScheduled: number;
  sessionsCompleted: number;
  volunteerParticipationCount: number;
  verifiedVolunteerHours: number;
  aggregateBeneficiaries: number;
  activitiesCovered: string;
  attendanceConsistencyPercent: number;
  challengesFaced?: string;
  achievements?: string;
  educationObservations?: string;
  verificationStatus: string;
  verificationNote?: string;
  version: number;
  createdAt: string;
}

export interface SafeguardingIncidentDto {
  _id: string;
  programmeId: string;
  category: string;
  severity: string;
  summary: string;
  details: string;
  status: string;
  reportedByRole: string;
  resolutionNote?: string;
  createdAt: string;
}

export async function fetchStudentProgrammesApi(token: string | null): Promise<{
  success: boolean;
  programmes: CommunityProgrammeDto[];
  missingSectorSelection: boolean;
  missingTeachingPreferences?: boolean;
  missingAvailability?: boolean;
  profileCompletion?: ProfileCompletionDto;
}> {
  const res = await apiFetch('/api/student/programmes', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function fetchStudentProgrammeScheduleApi(token: string | null): Promise<{
  success: boolean;
  applications: ProgrammeApplicationItemDto[];
  sessions: ProgrammeSessionDto[];
  attendance: Array<{
    _id: string;
    programmeId: string;
    programmeSessionId: string;
    sessionDateKey: string;
    checkInAt: string;
    checkOutAt?: string | null;
    calculatedHours: number;
    status: string;
  }>;
  totalVerifiedHours: number;
}> {
  const res = await apiFetch('/api/student/programmes/my-schedule', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function applyToProgrammeApi(
  token: string | null,
  programmeId: string,
  payload: {
    motivationNote?: string;
    availabilityNote?: string;
    requestedDays?: ProgrammeDayOfWeek[];
  }
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(`/api/student/programmes/${encodeURIComponent(programmeId)}/apply`, {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function respondToProgrammeAssignmentApi(
  token: string | null,
  applicationId: string,
  payload: {decision: 'accept' | 'decline'; reason?: string}
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(
    `/api/student/programmes/applications/${encodeURIComponent(applicationId)}/assignment-response`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function withdrawProgrammeApplicationApi(
  token: string | null,
  applicationId: string,
  reason = ''
): Promise<{success: boolean}> {
  const res = await apiFetch(
    `/api/student/programme-applications/${encodeURIComponent(applicationId)}/withdraw`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({reason}),
    }
  );
  return parseApiResponse(res);
}

export async function scanStudentProgrammeQrApi(
  token: string | null,
  qrToken: string
): Promise<{success: boolean; purpose: 'check_in' | 'check_out'; checkIn: Record<string, unknown>}> {
  const res = await apiFetch('/api/student/programmes/qr-scan', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify({token: qrToken}),
  });
  return parseApiResponse(res);
}

export async function reportProgrammeIncidentApi(
  token: string | null,
  role: 'student' | 'ngo',
  programmeId: string,
  payload: {category: string; severity: string; summary: string; details: string}
): Promise<{success: boolean; message: string}> {
  const base = role === 'ngo' ? '/api/ngo/programmes' : '/api/student/programmes';
  const res = await apiFetch(`${base}/${encodeURIComponent(programmeId)}/incidents`, {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchNgoProgrammesApi(token: string | null): Promise<{
  success: boolean;
  programmes: CommunityProgrammeDto[];
}> {
  const res = await apiFetch('/api/ngo/programmes', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function createNgoProgrammeApi(
  token: string | null,
  payload: Record<string, unknown>
): Promise<{success: boolean; message: string; programme: CommunityProgrammeDto}> {
  const res = await apiFetch('/api/ngo/programmes', {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchNgoProgrammeDetailApi(
  token: string | null,
  programmeId: string,
  classification?: string
): Promise<{
  success: boolean;
  programme: CommunityProgrammeDto;
  applications: ProgrammeApplicationItemDto[];
  classificationCounts?: {
    student: number;
    graduate: number;
    pending_graduation_info: number;
  };
  sessions: ProgrammeSessionDto[];
  reports: ProgrammeReportDto[];
  qrCheckIns: Array<{
    _id: string;
    programmeSessionId: string;
    studentUserId: string;
    studentPlatformId?: string | null;
    sessionDateKey: string;
    checkInAt: string;
    checkOutAt?: string | null;
    calculatedHours: number;
    status: string;
  }>;
}> {
  const qs = classification ? `?classification=${encodeURIComponent(classification)}` : '';
  const res = await apiFetch(`/api/ngo/programmes/${encodeURIComponent(programmeId)}${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function submitNgoProgrammeForReviewApi(
  token: string | null,
  programmeId: string
): Promise<{success: boolean; message: string; programme: CommunityProgrammeDto}> {
  const res = await apiFetch(`/api/ngo/programmes/${encodeURIComponent(programmeId)}/submit`, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function uploadProgrammePermissionDocApi(
  token: string | null,
  programmeId: string,
  file: File,
  description = ''
): Promise<{success: boolean; message: string; programme: CommunityProgrammeDto}> {
  const fd = new FormData();
  fd.append('document', file);
  if (description.trim()) fd.append('description', description.trim());
  const res = await apiFetch(
    `/api/ngo/programmes/${encodeURIComponent(programmeId)}/permission-documents`,
    {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(token),
      body: fd,
    }
  );
  return parseApiResponse(res);
}

export async function decideNgoProgrammeApplicationApi(
  token: string | null,
  programmeId: string,
  applicationId: string,
  payload: {
    decision: 'approved' | 'rejected';
    decisionNote?: string;
    assignedResponsibilities?: string;
    assignedDays?: ProgrammeDayOfWeek[];
    expectedAttendanceFrequency?: string;
    assignmentNote?: string;
  }
): Promise<{success: boolean}> {
  const res = await apiFetch(
    `/api/ngo/programmes/${encodeURIComponent(programmeId)}/applications/${encodeURIComponent(applicationId)}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function updateNgoProgrammeSessionApi(
  token: string | null,
  programmeId: string,
  sessionId: string,
  payload: Record<string, unknown>
): Promise<{success: boolean; session: ProgrammeSessionDto}> {
  const res = await apiFetch(
    `/api/ngo/programmes/${encodeURIComponent(programmeId)}/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify(payload),
    }
  );
  return parseApiResponse(res);
}

export async function createNgoProgrammeQrSessionApi(
  token: string | null,
  programmeId: string,
  sessionId: string,
  purpose: 'check_in' | 'check_out'
): Promise<{
  success: boolean;
  qrSession: {
    _id: string;
    sessionNumber: number;
    sessionDateKey: string;
    purpose: string;
    expiresAt: string;
    token: string;
  };
}> {
  const res = await apiFetch(
    `/api/ngo/programmes/${encodeURIComponent(programmeId)}/sessions/${encodeURIComponent(sessionId)}/qr-sessions`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({purpose, ttlMinutes: 90}),
    }
  );
  return parseApiResponse(res);
}

export async function confirmNgoProgrammeCheckInApi(
  token: string | null,
  checkInId: string
): Promise<{success: boolean}> {
  const res = await apiFetch(
    `/api/ngo/programme-check-ins/${encodeURIComponent(checkInId)}/confirm`,
    {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  return parseApiResponse(res);
}

export async function submitNgoProgrammeReportApi(
  token: string | null,
  programmeId: string,
  payload: Record<string, unknown>
): Promise<{success: boolean; message: string; report: ProgrammeReportDto}> {
  const res = await apiFetch(`/api/ngo/programmes/${encodeURIComponent(programmeId)}/reports`, {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchAdminProgrammesOverviewApi(token: string | null): Promise<{
  success: boolean;
  statusCounts: Record<string, number>;
  programmes: CommunityProgrammeDto[];
  reports: ProgrammeReportDto[];
  incidents: SafeguardingIncidentDto[];
  flaggedCheckIns: Array<{_id: string; programmeId: string; sessionDateKey: string; flaggedIrregularity: string; calculatedHours: number}>;
}> {
  const res = await apiFetch('/api/admin/programmes', {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(token),
  });
  return parseApiResponse(res);
}

export async function reviewAdminProgrammeApi(
  token: string | null,
  programmeId: string,
  action: 'approve' | 'reject' | 'request_documents' | 'pause' | 'resume' | 'complete' | 'cancel',
  reason = ''
): Promise<{success: boolean; programme: CommunityProgrammeDto; sessionsCreated: number; notifiedCount: number}> {
  const res = await apiFetch(`/api/admin/programmes/${encodeURIComponent(programmeId)}/review`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify({action, reason}),
  });
  return parseApiResponse(res);
}

export async function reviewAdminProgrammeReportApi(
  token: string | null,
  reportId: string,
  status: string,
  note = ''
): Promise<{success: boolean}> {
  const res = await apiFetch(`/api/admin/programme-reports/${encodeURIComponent(reportId)}/review`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {'Content-Type': 'application/json', ...authHeaders(token)},
    body: JSON.stringify({status, note}),
  });
  return parseApiResponse(res);
}

export async function updateAdminSafeguardingIncidentApi(
  token: string | null,
  incidentId: string,
  status: string,
  resolutionNote = ''
): Promise<{success: boolean}> {
  const res = await apiFetch(
    `/api/admin/safeguarding-incidents/${encodeURIComponent(incidentId)}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...authHeaders(token)},
      body: JSON.stringify({status, resolutionNote}),
    }
  );
  return parseApiResponse(res);
}

export async function fetchAdminProgrammePermissionDocBlob(
  token: string | null,
  programmeId: string,
  docId: string
): Promise<Blob> {
  const res = await apiFetch(
    `/api/admin/programmes/${encodeURIComponent(programmeId)}/permission-documents/${encodeURIComponent(docId)}/preview`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(token),
    }
  );
  if (!res.ok) throw new Error('Unable to open private permission document.');
  return res.blob();
}

