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

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  uniquePlatformId: string | null;
  status: AccountStatus;
  mustChangePassword: boolean;
  approvedAt?: string | null;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export interface DocumentMetadata {
  _id: string;
  docType: string;
  originalName: string;
  mimeType: string;
  bytes: number;
  accessMode: 'authenticated';
  uploadedAt: string;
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

export interface ApprovalEligibilityDto {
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

export interface VerificationQueueItem {
  user: AuthUser & {
    tempPasswordUsed: boolean;
    tempPasswordExpiresAt: string | null;
    rejectionReason: string | null;
    additionalDocsRequestedNote: string | null;
  };
  profile: StudentProfileDto | NgoProfileDto | null;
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
  options?: {page?: number; limit?: number}
): Promise<{
  success: boolean;
  count: number;
  items: VerificationQueueItem[];
  pagination?: PaginationDto;
}> {
  const params = new URLSearchParams({role, status});
  if (options?.page) params.set('page', String(options.page));
  if (options?.limit) params.set('limit', String(options.limit));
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
export type RegistrationStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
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
  location: string;
  isRemote: boolean;
  startDate: string;
  endDate: string;
  registrationDeadline: string;
  maxVolunteers: number;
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
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveredEventDto extends EventDto {
  spotsRemaining: number;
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
  createdAt: string;
  assignee: {
    userId: string;
    fullName: string;
    institution: string;
    department: string;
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
  motivationNote: string
): Promise<{success: boolean; message: string}> {
  const res = await apiFetch(`/api/events/${encodeURIComponent(eventId)}/register`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
    },
    body: JSON.stringify({motivationNote}),
  });
  return parseApiResponse(res);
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
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
  requiredSkills: string[];
  status?: 'draft' | 'published';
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
  query: {status?: string; page?: number; limit?: number} = {}
): Promise<{
  success: boolean;
  registrations: NgoEventRegistrationDto[];
  pagination: PaginationDto;
}> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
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
  | 'event'
  | 'task'
  | 'attendance'
  | 'credit'
  | 'certificate';

export interface NotificationDto {
  _id: string;
  recipientUserId: string;
  title: string;
  message: string;
  type: NotificationType;
  isRead: boolean;
  emailSent: boolean;
  relatedEntityId?: string | null;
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



