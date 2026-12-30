import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Eye, FileText, RefreshCw, Search, ShieldCheck, X} from 'lucide-react';
import {useAuth} from '../context/AuthContext';
import {
  AdminAnalyticsModerationPanel,
  AdminQrOversightPanel,
} from './AdminAnalyticsModerationPanel';
import {AdminEngagementMonitoringPanel} from './AdminEngagementMonitoringPanel';
import {AdminRecruitmentOversightPanel} from './RecruitmentSafetyPanels';
import {AdminAutomationPanel} from './AdminAutomationPanel';
import {AdminExceptionQueuePanel} from './AdminExceptionQueuePanel';
import {AdminTaskProofOversightPanel} from './TaskProofComponents';
import {AdminSmartRecruitmentPanel} from './AdminSmartRecruitmentPanel';
import {AdminProgrammesPanel} from './AdminProgrammesPanel';
import {McaDatasetImportPanel} from './McaDatasetImportPanel';
import {VerificationBadges} from './VerificationBadges';
import {useAutoRefresh} from '../hooks/useAutoRefresh';
import {
  adminUpdateNgoSignatoryApi,
  approveApplication,
  fetchAdminAuditLogs,
  fetchAdminDocumentBlob,
  fetchAdminVerifications,
  recordNgoVerificationLog,
  reissueTempPassword,
  rejectApplication,
  requestAdditionalDocuments,
  reviewAdminDocumentApi,
  triggerOfficialNgoVerification,
  type NgoProfileDto,
  type PaginationDto,
  type StandardVerificationStatus,
  type StudentProfileDto,
  type VerificationLogDto,
  type VerificationOrigin,
  type VerificationQueueItem,
} from '../services/api';

function resolveStandardStatus(
  log: VerificationLogDto
): StandardVerificationStatus | 'PENDING_REVIEW' {
  if (log.standardStatus) return log.standardStatus;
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

function isDemoLog(log: VerificationLogDto): boolean {
  if (log.isDemoData === true || log.verificationOrigin === 'demo_sample') {
    return true;
  }
  const text = `${log.sourceLabel || ''} ${log.adminRemarks || ''}`;
  return /DEMO\s*\/\s*SAMPLE\s*DATA|\(Demo\)|Synthetic demo/i.test(text);
}

function formatPolicyStatusLabel(status?: string | null): string {
  switch (status) {
    case 'evidence_reviewed':
      return 'Evidence reviewed';
    case 'check_completed':
      return 'Check completed';
    case 'source_unavailable':
      return 'Source unavailable';
    case 'manual_verification_required':
      return 'Manual verification required';
    case 'not_checked':
    default:
      return 'Not checked';
  }
}

function getPolicyStatusBadgeClass(status?: string | null): string {
  switch (status) {
    case 'evidence_reviewed':
    case 'check_completed':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'source_unavailable':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'manual_verification_required':
      return 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]';
    case 'not_checked':
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

function derivePolicyStatusFromLogDto(log: VerificationLogDto): string {
  if (isDemoLog(log)) return 'not_checked';
  const std = resolveStandardStatus(log);
  if (std === 'VERIFIED_MATCH') {
    return log.verificationOrigin === 'manual_admin_review' ||
      log.verificationMode === 'manual_fallback'
      ? 'evidence_reviewed'
      : 'check_completed';
  }
  if (std === 'SOURCE_UNAVAILABLE') return 'source_unavailable';
  if (std === 'MANUAL_VERIFICATION_REQUIRED' || std === 'MISMATCH') {
    return 'manual_verification_required';
  }
  return 'not_checked';
}

function getOriginBadge(log: VerificationLogDto): {label: string; tone: string} {
  if (isDemoLog(log)) {
    return {
      label: 'DEMO / SAMPLE DATA · Not Authentic Government Verification',
      tone: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
    };
  }
  const origin: VerificationOrigin | undefined = log.verificationOrigin;
  if (origin === 'live_api' && log.isLiveVerification) {
    return {
      label: 'Legacy API Record (Disabled)',
      tone: 'bg-surface-muted text-ink-secondary border-border-subtle',
    };
  }
  if (
    origin === 'periodically_updated_dataset' ||
    log.sourceType === 'periodically_updated_dataset'
  ) {
    return {
      label: 'Periodically Updated Official Dataset (Not Live)',
      tone: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    };
  }
  if (
    origin === 'imported_dataset_snapshot' ||
    log.sourceType === 'imported_dataset_snapshot'
  ) {
    return {
      label: 'Imported Official Dataset Snapshot (Not Live)',
      tone: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
    };
  }
  if (
    origin === 'manual_admin_review' ||
    log.sourceType === 'manual_fallback' ||
    log.verificationMode === 'manual_fallback'
  ) {
    return {
      label: 'Manual Document / Evidence Review',
      tone: 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]',
    };
  }
  return {
    label: 'Optional Check · External Access Not Configured',
    tone: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  };
}

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case 'VERIFIED_MATCH':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'MISMATCH':
      return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
    case 'SOURCE_UNAVAILABLE':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'MANUAL_VERIFICATION_REQUIRED':
      return 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]';
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

function getWorkflowToneClass(state?: string | null): string {
  switch (state) {
    case 'verified':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'under_review':
      return 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]';
    case 're_verification_required':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'rejected':
    case 'suspended':
    case 'revoked':
      return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

export interface AdminDeepLinkTarget {
  tab?: string;
  eventId?: string;
  invitationId?: string;
  reportId?: string;
  feedbackId?: string;
  userId?: string;
  logId?: string;
  taskId?: string;
  seq: number;
}

export function AdminVerificationDashboard({
  deepLinkTarget,
}: {
  deepLinkTarget?: AdminDeepLinkTarget | null;
} = {}) {
  const {token} = useAuth();
  const [roleFilter, setRoleFilter] = useState<'all' | 'student' | 'ngo'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('pending');
  const [verificationStateFilter, setVerificationStateFilter] = useState<string>('all');
  const [searchQ, setSearchQ] = useState<string>('');
  const [items, setItems] = useState<VerificationQueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [exceptionTargetUserId, setExceptionTargetUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Private document preview modal state
  const [previewDoc, setPreviewDoc] = useState<{
    name: string;
    mimeType: string;
    blobUrl: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [docReviewNotes, setDocReviewNotes] = useState<Record<string, string>>({});
  const [docReviewSubmitting, setDocReviewSubmitting] = useState<string | null>(null);

  // NGO verification log form (Manual review with mandatory remarks & supporting evidence)
  const [verificationSource, setVerificationSource] = useState('MCA');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [referenceDetails, setReferenceDetails] = useState('');
  const [supportingEvidence, setSupportingEvidence] = useState('');
  const [verificationResult, setVerificationResult] = useState('verified');
  const [adminRemarks, setAdminRemarks] = useState('');
  const [dateChecked, setDateChecked] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [logSubmitting, setLogSubmitting] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);

  // Official government API verification state
  const [officialCheckRunning, setOfficialCheckRunning] = useState(false);
  const [identifierOverrideInput, setIdentifierOverrideInput] = useState('');

  // Reject / Request docs remarks
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionSubmitting, setDecisionSubmitting] = useState(false);

  // Admin NGO signatory governance state
  const [adminSigName, setAdminSigName] = useState('');
  const [adminSigDesig, setAdminSigDesig] = useState('');
  const [adminCertAuthorized, setAdminCertAuthorized] = useState(true);
  const [adminSigReason, setAdminSigReason] = useState('');
  const [adminSigSaving, setAdminSigSaving] = useState(false);

  const [queuePage, setQueuePage] = useState(1);
  const [queuePagination, setQueuePagination] = useState<PaginationDto>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      _id: string;
      actorRole: string;
      action: string;
      details: Record<string, unknown>;
      createdAt: string;
    }>
  >([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditRoleFilter, setAuditRoleFilter] = useState<
    '' | 'admin' | 'ngo' | 'student' | 'system'
  >('');
  const [auditPagination, setAuditPagination] = useState<PaginationDto>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  });

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [queueRes, auditRes] = await Promise.all([
        fetchAdminVerifications(token, roleFilter, statusFilter, {
          page: queuePage,
          limit: 20,
          q: searchQ.trim() || undefined,
          verificationState:
            verificationStateFilter !== 'all' ? verificationStateFilter : undefined,
        }),
        fetchAdminAuditLogs(token, {
          page: auditPage,
          limit: 15,
          action: auditActionFilter.trim() || undefined,
          actorRole: auditRoleFilter || undefined,
        }),
      ]);
      setItems(queueRes.items);
      if (queueRes.pagination) {
        setQueuePagination(queueRes.pagination);
      } else {
        setQueuePagination({
          page: queuePage,
          limit: 20,
          total: queueRes.items.length,
          totalPages: 1,
        });
      }
      setAuditLogs(auditRes.logs);
      if (auditRes.pagination) {
        setAuditPagination(auditRes.pagination);
      } else {
        setAuditPagination({
          page: auditPage,
          limit: 15,
          total: auditRes.logs.length,
          totalPages: 1,
        });
      }
      if (
        queueRes.items.length > 0 &&
        (!selectedId || !queueRes.items.some((i) => i.user.id === selectedId))
      ) {
        setSelectedId(queueRes.items[0].user.id);
      } else if (queueRes.items.length === 0) {
        setSelectedId(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load verification queue.'
      );
    } finally {
      setLoading(false);
    }
  }, [
    token,
    roleFilter,
    statusFilter,
    verificationStateFilter,
    searchQ,
    queuePage,
    auditPage,
    auditActionFilter,
    auditRoleFilter,
    selectedId,
  ]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (!deepLinkTarget) return;
    if (deepLinkTarget.userId) {
      setExceptionTargetUserId(deepLinkTarget.userId);
    }
    const targetId = deepLinkTarget.taskId
      ? 'admin-section-task-proofs'
      : deepLinkTarget.tab === 'analytics'
        ? 'admin-section-analytics'
        : deepLinkTarget.tab === 'recruitment'
          ? 'admin-section-recruitment'
          : deepLinkTarget.tab === 'automation'
            ? 'admin-section-automation'
            : deepLinkTarget.tab === 'exceptions'
              ? 'admin-section-exceptions'
              : null;
    if (targetId) {
      setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({behavior: 'smooth', block: 'start'});
      }, 80);
    }
  }, [deepLinkTarget?.seq, deepLinkTarget]);

  useAutoRefresh(loadQueue, {intervalMs: 45_000});

  useEffect(() => {
    return () => {
      if (previewDoc?.blobUrl) {
        URL.revokeObjectURL(previewDoc.blobUrl);
      }
    };
  }, [previewDoc]);

  const selected = items.find((i) => i.user.id === selectedId) || null;

  useEffect(() => {
    setIdentifierOverrideInput('');
    setSupportingEvidence('');
    setReferenceDetails('');
    setAdminRemarks('');

    if (selected?.user.role === 'ngo') {
      const profile = selected.profile as NgoProfileDto | null;
      setReferenceNumber(profile?.registrationNumber || '');
      if (profile?.organizationType === 'Section 8 Company') {
        setVerificationSource('MCA');
      } else if (profile?.organizationType === 'Registered Society' || profile?.organizationType === 'Society') {
        setVerificationSource(
          profile.state?.toLowerCase() === 'andhra pradesh'
            ? 'Andhra Pradesh IGRS Registry'
            : 'State Registrar of Societies'
        );
      } else if (profile?.organizationType === 'Registered Trust' || profile?.organizationType === 'Trust') {
        setVerificationSource('Trust Registry / Sub-Registrar');
      } else if (profile?.organizationType === 'FCRA Registered Association') {
        setVerificationSource('MHA FCRA Online');
      } else {
        setVerificationSource('NGO Darpan');
      }

      const primaryStatus = selected.approvalEligibility?.primaryStatus;
      setShowManualForm(
        selected.user.status !== 'approved' &&
          (primaryStatus === 'MANUAL_VERIFICATION_REQUIRED' ||
            primaryStatus === 'SOURCE_UNAVAILABLE')
      );
      setAdminSigName(profile?.authorizedSignatoryName || profile?.contactPersonName || '');
      setAdminSigDesig(
        profile?.authorizedSignatoryDesignation || 'Authorized Signatory'
      );
      setAdminCertAuthorized(profile?.certificateIssuanceAuthorized !== false);
      setAdminSigReason('');
    } else {
      setReferenceNumber('');
      setShowManualForm(false);
    }
  }, [selectedId, selected?.user.role, selected?.user.status, selected?.approvalEligibility?.primaryStatus, selected?.profile]);

  async function handlePreviewDocument(
    userId: string,
    docId: string,
    originalName: string
  ) {
    setPreviewLoading(true);
    setActionBanner(null);
    try {
      if (previewDoc?.blobUrl) URL.revokeObjectURL(previewDoc.blobUrl);
      const {blobUrl, contentType} = await fetchAdminDocumentBlob(
        token,
        userId,
        docId
      );
      setPreviewDoc({name: originalName, mimeType: contentType, blobUrl});
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to preview private document.',
      });
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleReviewDocument(
    userId: string,
    docId: string,
    decision: 'approved' | 'rejected' | 'replacement_requested'
  ) {
    const note = (docReviewNotes[docId] || '').trim();
    if (decision !== 'approved' && note.length < 5) {
      setActionBanner({
        type: 'error',
        text: 'Enter a clear review note (at least 5 characters) before rejecting or requesting a replacement.',
      });
      return;
    }
    setDocReviewSubmitting(docId);
    setActionBanner(null);
    try {
      const res = await reviewAdminDocumentApi(token, userId, docId, {
        decision,
        note: note || undefined,
      });
      setActionBanner({type: 'success', text: res.message});
      setDocReviewNotes((prev) => ({...prev, [docId]: ''}));
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Document review failed.',
      });
    } finally {
      setDocReviewSubmitting(null);
    }
  }

  async function handleRecordNgoLog(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const trimmedRefNumber = referenceNumber.trim();
    if (!trimmedRefNumber || !adminRemarks.trim() || !supportingEvidence.trim()) {
      setActionBanner({
        type: 'error',
        text: 'Manual verification requires Official Reference Number, Supporting Evidence, and Administrator Remarks.',
      });
      return;
    }
    setLogSubmitting(true);
    setActionBanner(null);
    try {
      await recordNgoVerificationLog(token, selected.user.id, {
        verificationSource,
        referenceNumber: trimmedRefNumber,
        referenceDetails:
          referenceDetails.trim() || `Official Reference No: ${trimmedRefNumber}`,
        supportingEvidence,
        searchedIdentifier: trimmedRefNumber || identifierOverrideInput.trim() || undefined,
        dateChecked,
        verificationResult,
        adminRemarks,
      });
      setActionBanner({
        type: 'success',
        text: 'Manual verification decision, supporting evidence, and audit log recorded.',
      });
      setReferenceDetails('');
      setSupportingEvidence('');
      setAdminRemarks('');
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save verification log.',
      });
    } finally {
      setLogSubmitting(false);
    }
  }

  async function handleApprove() {
    if (!selected) return;
    setDecisionSubmitting(true);
    setActionBanner(null);
    try {
      const res = await approveApplication(token, selected.user.id);
      setActionBanner({
        type: res.emailDelivery.sent ? 'success' : 'warning',
        text: res.message,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Approval failed.',
      });
    } finally {
      setDecisionSubmitting(false);
    }
  }

  async function handleReject() {
    if (!selected) return;
    if (!decisionNote.trim()) {
      setActionBanner({
        type: 'error',
        text: 'Enter a rejection reason in Decision Remarks first.',
      });
      return;
    }
    setDecisionSubmitting(true);
    setActionBanner(null);
    try {
      const res = await rejectApplication(token, selected.user.id, decisionNote);
      setActionBanner({
        type: res.emailDelivery.sent ? 'success' : 'warning',
        text: `${res.message}${
          res.emailDelivery.sent
            ? ' Notification email sent.'
            : ` (Email not sent: ${res.emailDelivery.error})`
        }`,
      });
      setDecisionNote('');
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Rejection failed.',
      });
    } finally {
      setDecisionSubmitting(false);
    }
  }

  async function handleRequestDocs() {
    if (!selected) return;
    if (!decisionNote.trim()) {
      setActionBanner({
        type: 'error',
        text: 'Specify which additional documents are needed in Decision Remarks.',
      });
      return;
    }
    setDecisionSubmitting(true);
    setActionBanner(null);
    try {
      const res = await requestAdditionalDocuments(
        token,
        selected.user.id,
        decisionNote
      );
      setActionBanner({
        type: res.emailDelivery.sent ? 'success' : 'warning',
        text: `${res.message}${
          res.emailDelivery.sent
            ? ' Resubmission link emailed to applicant.'
            : ` (Email not sent: ${res.emailDelivery.error})`
        }`,
      });
      setDecisionNote('');
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setDecisionSubmitting(false);
    }
  }

  async function handleReissueTempPassword() {
    if (!selected) return;
    setDecisionSubmitting(true);
    setActionBanner(null);
    try {
      const res = await reissueTempPassword(token, selected.user.id);
      setActionBanner({
        type: res.emailDelivery.sent ? 'success' : 'warning',
        text: res.message,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reissue temporary password.',
      });
    } finally {
      setDecisionSubmitting(false);
    }
  }

  async function handleRunOfficialVerification(
    source:
      | 'all'
      | 'mca_datagovin'
      | 'state_society'
      | 'trust_registry'
      | 'ngo_darpan'
      | 'fcra_registry'
  ) {
    if (!selected) return;
    setOfficialCheckRunning(true);
    setActionBanner(null);
    try {
      const override = identifierOverrideInput.trim();
      const res = await triggerOfficialNgoVerification(token, selected.user.id, {
        source,
        identifierOverride: override || undefined,
        cin: source === 'mca_datagovin' && override ? override : undefined,
      });
      const stdStatus = resolveStandardStatus(res.verificationLog);
      setActionBanner({
        type: stdStatus === 'VERIFIED_MATCH' ? 'success' : 'warning',
        text: res.approvalEligibility?.hasConflict
          ? `${res.message} — ${res.approvalEligibility.reason}`
          : res.message,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Official verification request failed.',
      });
    } finally {
      setOfficialCheckRunning(false);
    }
  }

  async function handleAdminUpdateSignatory(e: FormEvent) {
    e.preventDefault();
    if (!selected || selected.user.role !== 'ngo') return;
    if (!adminCertAuthorized && adminSigReason.trim().length < 5) {
      setActionBanner({
        type: 'error',
        text: 'Enter a mandatory reason (minimum 5 characters) when suspending NGO certificate issuance authorization.',
      });
      return;
    }
    setAdminSigSaving(true);
    setActionBanner(null);
    try {
      const res = await adminUpdateNgoSignatoryApi(token, selected.user.id, {
        authorizedSignatoryName: adminSigName.trim(),
        authorizedSignatoryDesignation: adminSigDesig.trim(),
        certificateIssuanceAuthorized: adminCertAuthorized,
        reason: adminSigReason.trim() || undefined,
      });
      setActionBanner({
        type: res.profile.certificateIssuanceAuthorized ? 'success' : 'warning',
        text: res.message,
      });
      setAdminSigReason('');
      await loadQueue();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to update NGO signatory authorization.',
      });
    } finally {
      setAdminSigSaving(false);
    }
  }

  const selectedNgoProfile =
    selected?.user.role === 'ngo'
      ? (selected.profile as NgoProfileDto | null)
      : null;

  const ngoLogs =
    selected?.user.role === 'ngo'
      ? selected.verificationLogs.filter(
          (l) => l.verificationSource !== 'Automated Pre-Check'
        )
      : [];

  const hasSecondaryDarpan = Boolean(
    selectedNgoProfile &&
      selectedNgoProfile.organizationType !== 'NGO with NGO Darpan ID' &&
      selectedNgoProfile.additionalRegistrations?.darpanId?.trim()
  );
  const hasSecondaryFcra = Boolean(
    selectedNgoProfile &&
      selectedNgoProfile.organizationType !== 'FCRA Registered Association' &&
      selectedNgoProfile.additionalRegistrations?.fcraRegistrationNumber?.trim()
  );

  // Latest log per verification channel (logs are sorted newest-first from backend)
  let latestPrimaryLog: VerificationLogDto | null = null;
  let latestDarpanSecondaryLog: VerificationLogDto | null = null;
  let latestFcraSecondaryLog: VerificationLogDto | null = null;
  for (const log of ngoLogs) {
    if (hasSecondaryDarpan && log.verificationSource === 'NGO Darpan') {
      if (!latestDarpanSecondaryLog) latestDarpanSecondaryLog = log;
      continue;
    }
    if (hasSecondaryFcra && log.verificationSource === 'MHA FCRA Online') {
      if (!latestFcraSecondaryLog) latestFcraSecondaryLog = log;
      continue;
    }
    if (!latestPrimaryLog) latestPrimaryLog = log;
  }

  const latestChannelLogs = [
    latestPrimaryLog ? {channel: 'Primary Registration', log: latestPrimaryLog} : null,
    latestDarpanSecondaryLog
      ? {channel: 'Optional Secondary · NGO Darpan', log: latestDarpanSecondaryLog}
      : null,
    latestFcraSecondaryLog
      ? {channel: 'Optional Secondary · FCRA', log: latestFcraSecondaryLog}
      : null,
  ].filter((entry): entry is {channel: string; log: VerificationLogDto} => Boolean(entry));

  const approvalEligibility =
    selected?.user.role === 'ngo' ? selected.approvalEligibility || null : null;

  const ngoConfirmedForApproval =
    selected?.user.role === 'ngo'
      ? approvalEligibility
        ? approvalEligibility.eligible
        : true
      : true;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border-subtle pb-5">
        <div>
          <h1 className="text-2xl font-semibold text-ink-primary">
            Administrator Verification Console
          </h1>
          <p className="text-sm text-ink-secondary mt-1">
            Inspect private proof documents, verify NGO registrations across primary and optional secondary registries, and issue Unique IDs with 48-hour single-use temporary passwords.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadQueue()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-border-subtle bg-surface hover:bg-surface-muted transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Queue</span>
        </button>
      </div>

      {actionBanner && (
        <div
          role="status"
          className={`rounded-lg border p-3.5 text-sm ${
            actionBanner.type === 'success'
              ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
              : actionBanner.type === 'warning'
                ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
          }`}
        >
          {actionBanner.text}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]">
          {error}
        </div>
      )}

      {/* Filters */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-surface-muted border border-border-subtle rounded-lg">
            {(['all', 'student', 'ngo'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRoleFilter(r);
                  setQueuePage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize cursor-pointer ${
                  roleFilter === r
                    ? 'bg-surface text-ink-primary shadow-sm'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {r === 'all' ? 'All Roles' : r === 'ngo' ? 'NGOs' : 'Students'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-muted border border-border-subtle rounded-lg">
            {[
              {id: 'pending', label: 'Pending'},
              {id: 'more_docs_needed', label: 'Docs Requested'},
              {id: 'approved', label: 'Approved'},
              {id: 'rejected', label: 'Rejected'},
              {id: 'all', label: 'All'},
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setStatusFilter(s.id);
                  setQueuePage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  statusFilter === s.id
                    ? 'bg-surface text-ink-primary shadow-sm'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="h-3.5 w-3.5 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => {
                setSearchQ(e.target.value);
                setQueuePage(1);
              }}
              placeholder="Search by Volunteerly ID (VOL-STU-... / VOL-NGO-...), name, email, roll no., or reg. no."
              aria-label="Search verification queue"
              className="w-full rounded-lg border border-border-subtle bg-surface pl-9 pr-3 py-2 text-xs text-ink-primary placeholder:text-ink-secondary"
            />
          </div>
          <select
            aria-label="Filter by verification workflow state"
            value={verificationStateFilter}
            onChange={(e) => {
              setVerificationStateFilter(e.target.value);
              setQueuePage(1);
            }}
            className="rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs text-ink-primary"
          >
            <option value="all">All Workflow States</option>
            <option value="pending">Pending</option>
            <option value="under_review">Under Review</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
            <option value="re_verification_required">Re-verification Required</option>
            <option value="suspended">Suspended</option>
            <option value="revoked">Revoked</option>
          </select>
        </div>
      </div>

      {/* Queue + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List */}
        <div className="lg:col-span-5 bg-surface border border-border-subtle rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-border-subtle bg-surface-muted text-xs font-medium text-ink-secondary flex items-center justify-between">
            <span>Applicants</span>
            <span className="font-mono tabular-nums">
              {queuePagination.total > items.length
                ? `${items.length} of ${queuePagination.total}`
                : queuePagination.total}
            </span>
          </div>

          {loading ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-16 rounded-lg bg-surface-muted animate-pulse" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center text-sm text-ink-secondary">
              No applications match the selected filters.
            </div>
          ) : (
            <div className="divide-y divide-border-subtle">
              {items.map((item) => {
                const isSelected = item.user.id === selectedId;
                const displayName =
                  item.user.role === 'student'
                    ? (item.profile as StudentProfileDto | null)?.fullName
                    : (item.profile as NgoProfileDto | null)?.organizationName;
                const identifier =
                  item.user.role === 'student'
                    ? (item.profile as StudentProfileDto | null)?.studentRollNumber
                    : (item.profile as NgoProfileDto | null)?.registrationNumber;

                return (
                  <button
                    key={item.user.id}
                    type="button"
                    onClick={() => setSelectedId(item.user.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-sage-tint' : 'hover:bg-surface-muted'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-ink-primary truncate">
                        {displayName || item.user.email}
                      </span>
                      <span className="text-xs font-mono text-ink-secondary shrink-0 uppercase">
                        {item.user.role}
                      </span>
                    </div>
                    <div className="text-xs text-ink-secondary mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      {item.user.uniquePlatformId && (
                        <>
                          <span className="font-mono font-medium text-ink-primary">
                            {item.user.uniquePlatformId}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="truncate">{item.user.email}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{identifier || 'N/A'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">
                        {item.user.status.replace(/_/g, ' ')}
                      </span>
                      {item.user.verificationState && (
                        <span
                          className={`ml-auto px-1.5 py-0.5 rounded border text-[10px] font-medium capitalize ${getWorkflowToneClass(
                            item.user.verificationState
                          )}`}
                        >
                          {item.user.verificationState.replace(/_/g, ' ')}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {queuePagination.totalPages > 1 && (
            <div className="px-4 py-3 border-t border-border-subtle bg-surface-muted/50 flex items-center justify-between text-xs text-ink-secondary">
              <span className="font-mono tabular-nums">
                Page {queuePagination.page} / {queuePagination.totalPages}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={queuePagination.page <= 1 || loading}
                  onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 border border-border-subtle rounded bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={
                    queuePagination.page >= queuePagination.totalPages || loading
                  }
                  onClick={() =>
                    setQueuePage((p) =>
                      Math.min(queuePagination.totalPages, p + 1)
                    )
                  }
                  className="px-2.5 py-1 border border-border-subtle rounded bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-7 bg-surface border border-border-subtle rounded-xl p-6 space-y-6">
          {!selected ? (
            <div className="py-12 text-center text-sm text-ink-secondary">
              Select an applicant from the queue to inspect documents and record verification decisions.
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-border-subtle pb-4">
                <div>
                  <h2 className="text-lg font-semibold text-ink-primary">
                    {selected.user.role === 'student'
                      ? (selected.profile as StudentProfileDto | null)?.fullName
                      : (selected.profile as NgoProfileDto | null)?.organizationName}
                  </h2>
                  <div className="text-xs text-ink-secondary mt-1 flex flex-wrap items-center gap-2">
                    <span>{selected.user.email}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">
                      Account: {selected.user.status.replace(/_/g, ' ')}
                    </span>
                    {selected.user.verificationState && (
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-medium capitalize ${getWorkflowToneClass(
                          selected.user.verificationState
                        )}`}
                      >
                        Workflow: {selected.user.verificationState.replace(/_/g, ' ')}
                      </span>
                    )}
                    {selected.user.uniquePlatformId && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-medium text-ink-primary">
                          ID: {selected.user.uniquePlatformId}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {selected.user.status === 'approved' && (
                  <div className="flex flex-col items-start sm:items-end gap-1.5">
                    <span className="text-[11px] font-mono text-ink-secondary">
                      {!selected.user.mustChangePassword
                        ? 'Permanent password active'
                        : selected.user.tempPasswordUsed
                          ? 'Temp password consumed · Awaiting reset'
                          : selected.user.tempPasswordExpiresAt &&
                              new Date(selected.user.tempPasswordExpiresAt).getTime() <
                                Date.now()
                            ? 'Temp password expired'
                            : 'Temp password active (48h single-use)'}
                    </span>
                    <button
                      type="button"
                      disabled={decisionSubmitting}
                      onClick={() => void handleReissueTempPassword()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted text-ink-primary hover:bg-[#EAEAE5] whitespace-nowrap cursor-pointer"
                    >
                      Reissue 48h Temp Password
                    </button>
                  </div>
                )}
              </div>

              {/* Verification Badges & Status Summary */}
              <div className="rounded-lg border border-border-subtle bg-canvas p-3.5 space-y-2.5">
                <VerificationBadges
                  badges={selected.verificationBadges || []}
                  workflowState={selected.user.verificationState || 'pending'}
                  expiresAt={selected.user.verificationExpiresAt || null}
                />
                {selected.user.role === 'student' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-border-subtle text-xs">
                    <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface px-3 py-2">
                      <span className="text-ink-secondary">College ID / Bonafide</span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-medium capitalize ${getWorkflowToneClass(
                          (selected.profile as StudentProfileDto | null)?.collegeVerificationStatus || 'pending'
                        )}`}
                      >
                        {(
                          (selected.profile as StudentProfileDto | null)?.collegeVerificationStatus || 'pending'
                        ).replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface px-3 py-2">
                      <span className="text-ink-secondary">Privacy-Safe Identity</span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-medium capitalize ${getWorkflowToneClass(
                          selected.user.identityVerification?.status || 'pending'
                        )}`}
                      >
                        {(selected.user.identityVerification?.status || 'not_started').replace(/_/g, ' ')}
                      </span>
                    </div>
                    {selected.user.identityVerification && (
                      <div className="sm:col-span-2 text-[11px] text-ink-secondary flex flex-wrap gap-x-3 gap-y-1 px-1">
                        <span>
                          Method:{' '}
                          <strong className="text-ink-primary capitalize">
                            {selected.user.identityVerification.method.replace(/_/g, ' ')}
                          </strong>
                        </span>
                        <span>
                          Consent:{' '}
                          <strong className="text-ink-primary">
                            {selected.user.identityVerification.consentGiven ? 'Granted' : 'Not given'}
                          </strong>
                        </span>
                        {selected.user.identityVerification.maskedLast4 && (
                          <span className="font-mono">
                            Masked: XXXX-XXXX-{selected.user.identityVerification.maskedLast4}
                          </span>
                        )}
                        {selected.user.identityVerification.providerReference && (
                          <span className="font-mono">
                            Ref: {selected.user.identityVerification.providerReference}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {selected.user.role === 'ngo' && selectedNgoProfile && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-border-subtle text-xs">
                    {[
                      {
                        label: '1. Registration Documents',
                        status: selectedNgoProfile.registrationVerificationStatus || 'pending',
                      },
                      {
                        label: '2. Identity & Org Details',
                        status: selectedNgoProfile.identityDetailsVerificationStatus || 'pending',
                      },
                      {
                        label: '3. Authorized Representative',
                        status: selectedNgoProfile.representativeVerificationStatus || 'pending',
                      },
                      {
                        label: '4. Signing Authority Proof',
                        status: selectedNgoProfile.signingAuthorityVerificationStatus || 'pending',
                      },
                    ].map((req) => (
                      <div
                        key={req.label}
                        className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface px-3 py-2"
                      >
                        <span className="text-ink-secondary">{req.label}</span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium capitalize shrink-0 ${getWorkflowToneClass(
                            req.status
                          )}`}
                        >
                          {req.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    ))}
                    {selectedNgoProfile.signingAuthorityProofNote && (
                      <div className="sm:col-span-2 text-[11px] text-ink-secondary px-1">
                        Signing authority note:{' '}
                        <span className="text-ink-primary">
                          {selectedNgoProfile.signingAuthorityProofNote}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Profile Details */}
              {selected.user.role === 'student' && selected.profile && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-ink-secondary">College Roll Number: </span>
                    <span className="font-mono font-medium text-ink-primary">
                      {(selected.profile as StudentProfileDto).studentRollNumber}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Institution: </span>
                    <span className="font-medium text-ink-primary">
                      {(selected.profile as StudentProfileDto).institution}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Department / Year: </span>
                    <span className="font-medium text-ink-primary">
                      {(selected.profile as StudentProfileDto).department} ·{' '}
                      {(selected.profile as StudentProfileDto).yearOfStudy}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Phone: </span>
                    <span className="font-mono text-ink-primary">
                      {(selected.profile as StudentProfileDto).phone}
                    </span>
                  </div>
                </div>
              )}

              {selected.user.role === 'ngo' && selectedNgoProfile && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-ink-secondary">Primary Legal Type: </span>
                    <span className="font-medium text-ink-primary">
                      {selectedNgoProfile.organizationType}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Primary Registration ID / CIN: </span>
                    <span className="font-mono font-medium text-ink-primary">
                      {selectedNgoProfile.registrationNumber}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Location: </span>
                    <span className="font-medium text-ink-primary">
                      {selectedNgoProfile.district ? `${selectedNgoProfile.district}, ` : ''}
                      {selectedNgoProfile.city}
                      {selectedNgoProfile.state ? `, ${selectedNgoProfile.state}` : ''}
                    </span>
                  </div>
                  {selectedNgoProfile.incorporationDate && (
                    <div>
                      <span className="text-ink-secondary">Incorporation / Reg. Date: </span>
                      <span className="font-mono text-ink-primary">
                        {selectedNgoProfile.incorporationDate}
                      </span>
                    </div>
                  )}
                  {selectedNgoProfile.registrationYear && (
                    <div>
                      <span className="text-ink-secondary">Registration Year: </span>
                      <span className="font-mono text-ink-primary">
                        {selectedNgoProfile.registrationYear}
                      </span>
                    </div>
                  )}
                  {selectedNgoProfile.registeringAuthority && (
                    <div>
                      <span className="text-ink-secondary">Registering Authority: </span>
                      <span className="text-ink-primary">
                        {selectedNgoProfile.registeringAuthority}
                      </span>
                    </div>
                  )}
                  {selectedNgoProfile.additionalRegistrations?.darpanId && (
                    <div>
                      <span className="text-ink-secondary">Secondary NGO Darpan ID: </span>
                      <span className="font-mono text-ink-primary">
                        {selectedNgoProfile.additionalRegistrations.darpanId}
                      </span>
                    </div>
                  )}
                  {selectedNgoProfile.additionalRegistrations?.fcraRegistrationNumber && (
                    <div>
                      <span className="text-ink-secondary">Secondary FCRA No.: </span>
                      <span className="font-mono text-ink-primary">
                        {selectedNgoProfile.additionalRegistrations.fcraRegistrationNumber}
                        {selectedNgoProfile.additionalRegistrations.fcraCategory
                          ? ` (${selectedNgoProfile.additionalRegistrations.fcraCategory})`
                          : ''}
                        {selectedNgoProfile.additionalRegistrations.fcraValidUntil
                          ? ` · Valid until ${selectedNgoProfile.additionalRegistrations.fcraValidUntil}`
                          : ''}
                      </span>
                    </div>
                  )}
                  <div>
                    <span className="text-ink-secondary">Contact Person: </span>
                    <span className="font-medium text-ink-primary">
                      {selectedNgoProfile.contactPersonName} ({selectedNgoProfile.contactPhone})
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Authorized Signatory: </span>
                    <span className="font-medium text-ink-primary">
                      {selectedNgoProfile.authorizedSignatoryName || selectedNgoProfile.contactPersonName} (
                      {selectedNgoProfile.authorizedSignatoryDesignation || 'Authorized Signatory'})
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Certificate Issuance: </span>
                    <span
                      className={`font-semibold ${
                        selectedNgoProfile.certificateIssuanceAuthorized === false
                          ? 'text-[#991B1B]'
                          : 'text-[#166534]'
                      }`}
                    >
                      {selectedNgoProfile.certificateIssuanceAuthorized === false
                        ? 'Suspended'
                        : 'Authorized'}
                    </span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-ink-secondary">Address: </span>
                    <span className="text-ink-primary">{selectedNgoProfile.address}</span>
                  </div>
                </div>
              )}

                {selected.user.role === 'ngo' && selected.user.identityVerification && (
                  <div className="pt-2 border-t border-border-subtle text-[11px] text-ink-secondary flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
                    <span>
                      Representative Identity:{' '}
                      <strong className="text-ink-primary capitalize">
                        {selected.user.identityVerification.status.replace(/_/g, ' ')}
                      </strong>
                    </span>
                    <span>
                      Method:{' '}
                      <strong className="text-ink-primary capitalize">
                        {selected.user.identityVerification.method.replace(/_/g, ' ')}
                      </strong>
                    </span>
                    <span>
                      Consent:{' '}
                      <strong className="text-ink-primary">
                        {selected.user.identityVerification.consentGiven ? 'Granted' : 'Not given'}
                      </strong>
                    </span>
                    {selected.user.identityVerification.maskedLast4 && (
                      <span className="font-mono">
                        Masked: XXXX-XXXX-{selected.user.identityVerification.maskedLast4}
                      </span>
                    )}
                  </div>
                )}

              {/* Private Documents & Mandatory Checklist */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink-primary">
                    Mandatory Document Checklist &amp; Private Review
                  </h3>
                  {selected.documentChecklist && (
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                        selected.documentChecklist.allApproved
                          ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                          : selected.documentChecklist.complete
                            ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                            : 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                      }`}
                    >
                      {selected.documentChecklist.allApproved
                        ? 'All mandatory docs approved'
                        : selected.documentChecklist.complete
                          ? 'All uploaded · Pending review'
                          : `${selected.documentChecklist.missing.length} missing`}
                    </span>
                  )}
                </div>

                {selected.documentChecklist && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {selected.documentChecklist.slots.map((slot) => {
                      const slotTone =
                        slot.status === 'approved'
                          ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                          : slot.status === 'missing' || slot.status === 'rejected'
                            ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                            : slot.status === 'replacement_requested'
                              ? 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                              : 'bg-surface-muted text-ink-secondary border-border-subtle';
                      return (
                        <div
                          key={slot.key}
                          className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="text-ink-primary font-medium truncate">
                            {slot.label}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-medium capitalize shrink-0 ${slotTone}`}
                          >
                            {slot.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg">
                  {(selected.profile?.documents || []).length === 0 ? (
                    <div className="p-4 text-xs text-ink-secondary">
                      No documents uploaded yet.
                    </div>
                  ) : (
                    (selected.profile?.documents || []).map((doc) => {
                      const docStatus = doc.verificationStatus || 'pending';
                      const docTone =
                        docStatus === 'approved'
                          ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                          : docStatus === 'rejected'
                            ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                            : docStatus === 'replacement_requested'
                              ? 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                              : 'bg-surface-muted text-ink-secondary border-border-subtle';
                      const isBusy = docReviewSubmitting === doc._id;
                      return (
                        <div key={doc._id} className="p-3.5 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileText className="h-4 w-4 text-sage shrink-0" />
                              <div className="min-w-0">
                                <div className="font-medium text-ink-primary truncate">
                                  {doc.originalName}
                                </div>
                                <div className="text-[11px] text-ink-secondary">
                                  {doc.docType.replace(/_/g, ' ')} ·{' '}
                                  {(doc.bytes / 1024).toFixed(1)} KB · Restricted
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded border text-[10px] font-medium capitalize ${docTone}`}
                              >
                                {docStatus.replace(/_/g, ' ')}
                              </span>
                              <button
                                type="button"
                                disabled={previewLoading}
                                onClick={() =>
                                  void handlePreviewDocument(
                                    selected.user.id,
                                    doc._id,
                                    doc.originalName
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-border-subtle bg-surface-muted text-ink-primary hover:bg-[#EAEAE5] cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>Inspect</span>
                              </button>
                            </div>
                          </div>

                          {doc.reviewNote && (
                            <p className="text-[11px] text-ink-secondary bg-canvas rounded border border-border-subtle px-2.5 py-1.5">
                              Last review note:{' '}
                              <span className="text-ink-primary">{doc.reviewNote}</span>
                            </p>
                          )}

                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={docReviewNotes[doc._id] || ''}
                              onChange={(e) =>
                                setDocReviewNotes((prev) => ({
                                  ...prev,
                                  [doc._id]: e.target.value,
                                }))
                              }
                              placeholder="Review note (required for reject / replacement, min 5 chars)"
                              className="flex-1 rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-[11px]"
                            />
                            <div className="flex flex-wrap gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleReviewDocument(selected.user.id, doc._id, 'approved')
                                }
                                className="px-2.5 py-1.5 rounded-md bg-sage text-white text-[11px] font-medium hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleReviewDocument(
                                    selected.user.id,
                                    doc._id,
                                    'replacement_requested'
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                              >
                                Request Replacement
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleReviewDocument(selected.user.id, doc._id, 'rejected')
                                }
                                className="px-2.5 py-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Verification History */}
              {selected.user.verificationHistory && selected.user.verificationHistory.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-ink-primary">
                    Verification History ({selected.user.verificationHistory.length})
                  </h3>
                  <div className="max-h-48 overflow-y-auto divide-y divide-border-subtle border border-border-subtle rounded-lg bg-canvas">
                    {selected.user.verificationHistory.slice(0, 10).map((entry, idx) => (
                      <div key={`${entry.changedAt}-${idx}`} className="px-3.5 py-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-ink-primary capitalize">
                            {entry.fromState.replace(/_/g, ' ')} &rarr; {entry.toState.replace(/_/g, ' ')}
                          </span>
                          <span className="text-[11px] font-mono text-ink-secondary">
                            {entry.actorRole} · {new Date(entry.changedAt).toLocaleString()}
                          </span>
                        </div>
                        {entry.reason && (
                          <p className="text-[11px] text-ink-secondary mt-0.5">{entry.reason}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Multi-Source Official Government Verification & Comparison */}
              {selected.user.role === 'ngo' && (
                <div className="border-t border-border-subtle pt-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-sage" />
                      <h3 className="text-sm font-semibold text-ink-primary">
                        Optional Government Registry Cross-Check – External Access Not Configured
                      </h3>
                    </div>
                    <span className="text-[11px] font-mono text-ink-secondary">
                      Supplementary Tool · Optional Only
                    </span>
                  </div>

                  {/* External Access Unavailable Notice */}
                  <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] space-y-1">
                    <div className="font-semibold">
                      Official source access is currently unavailable. Please proceed with manual document verification.
                    </div>
                    <p>
                      MCA, State Society, Trust Registry, NGO Darpan, and FCRA checks are{' '}
                      <strong>optional</strong> and never required for NGO registration, document
                      submission, verification, or approval. FCRA verification is optional and
                      applicable only where relevant — domestic NGOs are never blocked without FCRA
                      registration.
                    </p>
                  </div>

                  {/* Approval Policy Status Banner */}
                  {approvalEligibility && (
                    <div
                      className={`rounded-lg border p-3 text-xs space-y-2 ${
                        !approvalEligibility.eligible
                          ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                          : approvalEligibility.hasDemoDataOnly
                            ? 'border-[#DDD6FE] bg-[#F5F3FF] text-[#5B21B6]'
                            : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                        <span>
                          {!approvalEligibility.eligible
                            ? 'Approval Blocked: Unresolved Discrepancy (Mismatch)'
                            : approvalEligibility.hasDemoDataOnly
                              ? 'DEMO / SAMPLE DATA Present · Proceed with Manual Document Verification'
                              : 'Manual Document Verification Ready (Registry Checks Optional)'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getPolicyStatusBadgeClass(
                            approvalEligibility.primaryPolicyStatus
                          )}`}
                        >
                          Primary: {formatPolicyStatusLabel(approvalEligibility.primaryPolicyStatus)}
                        </span>
                      </div>
                      <p>{approvalEligibility.reason}</p>
                      <div className="flex flex-wrap gap-1.5 pt-1 text-[10px]">
                        {[
                          'not_checked',
                          'source_unavailable',
                          'manual_verification_required',
                          'check_completed',
                          'evidence_reviewed',
                        ].map((statusKey) => {
                          const isCurrent =
                            (approvalEligibility.primaryPolicyStatus || 'not_checked') === statusKey;
                          return (
                            <span
                              key={statusKey}
                              className={`px-2 py-0.5 rounded border ${
                                isCurrent
                                  ? `${getPolicyStatusBadgeClass(statusKey)} font-semibold ring-1 ring-current/30`
                                  : 'bg-surface/60 text-ink-secondary border-border-subtle opacity-70'
                              }`}
                            >
                              {formatPolicyStatusLabel(statusKey)}
                            </span>
                          );
                        })}
                      </div>
                      {approvalEligibility.secondaryStatuses.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                          {approvalEligibility.secondaryStatuses.map((s) => (
                            <span
                              key={s.channel}
                              className="px-2 py-0.5 rounded border border-border-subtle bg-surface text-ink-secondary"
                            >
                              Optional {s.source}:{' '}
                              <strong className="text-ink-primary">
                                {formatPolicyStatusLabel(s.policyStatus)}
                              </strong>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Optional Registry Cross-Check Controls */}
                  <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
                    <div className="text-xs text-ink-secondary leading-relaxed">
                      <strong className="text-ink-primary">
                        Optional Supplementary Tool:
                      </strong>{' '}
                      These buttons validate identifier format, check an admin-imported MCA snapshot
                      (if uploaded), and link official portals for reference. Dummy or sample records
                      are clearly marked <span className="font-mono">DEMO / SAMPLE DATA</span> and
                      are never treated as authentic government verification or used to auto-approve
                      NGOs.
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={identifierOverrideInput}
                        onChange={(e) => setIdentifierOverrideInput(e.target.value)}
                        placeholder={
                          selectedNgoProfile?.registrationNumber ||
                          'Optional identifier override (CIN / Reg No / Darpan / FCRA)'
                        }
                        className="flex-1 rounded-md border border-border-subtle bg-surface px-3 py-1.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={officialCheckRunning}
                        onClick={() => void handleRunOfficialVerification('all')}
                        className="px-4 py-1.5 text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-md hover:bg-canvas disabled:opacity-60 whitespace-nowrap cursor-pointer"
                      >
                        {officialCheckRunning
                          ? 'Running Optional Cross-Checks...'
                          : 'Run Optional Cross-Checks'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        disabled={officialCheckRunning}
                        onClick={() => void handleRunOfficialVerification('mca_datagovin')}
                        className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted text-ink-secondary hover:text-ink-primary cursor-pointer"
                      >
                        Optional: MCA Format &amp; Snapshot Check
                      </button>
                      <button
                        type="button"
                        disabled={officialCheckRunning}
                        onClick={() => void handleRunOfficialVerification('state_society')}
                        className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted text-ink-secondary hover:text-ink-primary cursor-pointer"
                      >
                        Optional: State Society Check
                      </button>
                      <button
                        type="button"
                        disabled={officialCheckRunning}
                        onClick={() => void handleRunOfficialVerification('trust_registry')}
                        className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted text-ink-secondary hover:text-ink-primary cursor-pointer"
                      >
                        Optional: Trust Registry Check
                      </button>
                      <button
                        type="button"
                        disabled={officialCheckRunning}
                        onClick={() => void handleRunOfficialVerification('ngo_darpan')}
                        className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted text-ink-secondary hover:text-ink-primary cursor-pointer"
                      >
                        Optional: NGO Darpan Check
                      </button>
                      <button
                        type="button"
                        disabled={officialCheckRunning}
                        onClick={() => void handleRunOfficialVerification('fcra_registry')}
                        className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted text-ink-secondary hover:text-ink-primary cursor-pointer"
                      >
                        Optional: FCRA Check (If Applicable)
                      </button>
                    </div>
                  </div>

                  {/* Primary & Secondary Latest Results */}
                  {latestChannelLogs.map(({channel, log}) => {
                    const stdStatus = resolveStandardStatus(log);
                    const originBadge = getOriginBadge(log);
                    const retrievedAtLabel = new Date(
                      log.retrievedAt || log.dateChecked
                    ).toLocaleString();
                    const updatedDate =
                      log.sourceLastUpdatedAt || log.officialQuery?.datasetUpdatedAt;

                    return (
                      <div
                        key={`${channel}-${log._id}`}
                        className="rounded-lg border border-border-subtle bg-canvas p-4 text-xs space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle pb-2.5">
                          <div className="space-y-1">
                            <div className="text-[11px] font-mono uppercase tracking-wide text-ink-secondary">
                              {channel}
                            </div>
                            <div className="font-semibold text-ink-primary">
                              {log.sourceLabel || log.verificationSource}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-secondary font-mono">
                              <span>Last Checked: {retrievedAtLabel}</span>
                              {log.searchedIdentifier && (
                                <span>· ID: {log.searchedIdentifier}</span>
                              )}
                              {log.officialQuery?.httpStatus !== null &&
                              log.officialQuery?.httpStatus !== undefined ? (
                                <span>· HTTP {log.officialQuery.httpStatus}</span>
                              ) : null}
                              {updatedDate ? <span>· Source Updated: {updatedDate}</span> : null}
                              {log.officialQuery?.datasetCoverage ? (
                                <span>· Coverage: {log.officialQuery.datasetCoverage}</span>
                              ) : null}
                              {typeof log.officialQuery?.snapshotAgeDays === 'number' ? (
                                <span>
                                  · Snapshot Age: {log.officialQuery.snapshotAgeDays}d
                                </span>
                              ) : null}
                            </div>
                            {log.officialSourceUrl && (
                              <div className="text-[11px]">
                                <span className="text-ink-secondary">Official Source URL: </span>
                                {/^https?:\/\//i.test(log.officialSourceUrl) ? (
                                  <a
                                    href={log.officialSourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-mono text-sage underline underline-offset-2"
                                  >
                                    {log.officialSourceUrl}
                                  </a>
                                ) : (
                                  <span className="font-mono text-ink-secondary">
                                    {log.officialSourceUrl}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getPolicyStatusBadgeClass(
                                derivePolicyStatusFromLogDto(log)
                              )}`}
                            >
                              {isDemoLog(log)
                                ? 'DEMO / SAMPLE DATA'
                                : formatPolicyStatusLabel(derivePolicyStatusFromLogDto(log))}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-medium ${originBadge.tone}`}
                            >
                              {originBadge.label}
                            </span>
                          </div>
                        </div>

                        {(log.officialQuery?.message || log.adminRemarks) && (
                          <div
                            className={`rounded-md p-2.5 border ${getStatusBadgeClass(stdStatus)}`}
                          >
                            <div>{log.officialQuery?.message || log.adminRemarks}</div>
                            {log.errorDetailsSafe && (
                              <div className="mt-1 font-mono text-[11px] opacity-90">
                                Detail: {log.errorDetailsSafe}
                              </div>
                            )}
                          </div>
                        )}

                        {log.supportingEvidence && (
                          <div className="rounded-md border border-border-subtle bg-surface p-2.5 text-[11px]">
                            <span className="font-semibold text-ink-primary">
                              Supporting Evidence:{' '}
                            </span>
                            <span className="text-ink-secondary">{log.supportingEvidence}</span>
                          </div>
                        )}

                        {/* Retrieved Official Government Record */}
                        {log.officialQuery?.retrievedRecord && (
                          <div className="space-y-2">
                            <div className="font-semibold text-ink-primary">
                              Retrieved Official Record ({log.sourceLabel || log.verificationSource})
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-md border border-border-subtle bg-surface p-3">
                              <div>
                                <span className="text-ink-secondary">CIN / Reg ID: </span>
                                <span className="font-mono text-ink-primary">
                                  {log.officialQuery.retrievedRecord.cin || 'N/A'}
                                </span>
                              </div>
                              <div>
                                <span className="text-ink-secondary">Status: </span>
                                <span className="font-medium text-ink-primary">
                                  {log.officialQuery.retrievedRecord.companyStatus || 'N/A'}
                                </span>
                              </div>
                              <div className="sm:col-span-2">
                                <span className="text-ink-secondary">Registered Name: </span>
                                <span className="font-medium text-ink-primary">
                                  {log.officialQuery.retrievedRecord.companyName || 'N/A'}
                                </span>
                              </div>
                              <div>
                                <span className="text-ink-secondary">Category: </span>
                                <span className="text-ink-primary">
                                  {log.officialQuery.retrievedRecord.companyCategory || 'N/A'}
                                </span>
                              </div>
                              <div>
                                <span className="text-ink-secondary">Sub-Category: </span>
                                <span className="text-ink-primary">
                                  {log.officialQuery.retrievedRecord.companySubCategory || 'N/A'}
                                </span>
                              </div>
                              <div>
                                <span className="text-ink-secondary">Incorporation / Reg. Date: </span>
                                <span className="font-mono text-ink-primary">
                                  {log.officialQuery.retrievedRecord.incorporationDate || 'N/A'}
                                </span>
                              </div>
                              <div>
                                <span className="text-ink-secondary">Registered State / RoC: </span>
                                <span className="text-ink-primary">
                                  {log.officialQuery.retrievedRecord.registeredState || 'N/A'}
                                  {log.officialQuery.retrievedRecord.rocCode
                                    ? ` (${log.officialQuery.retrievedRecord.rocCode})`
                                    : ''}
                                </span>
                              </div>
                              <div className="sm:col-span-2">
                                <span className="text-ink-secondary">
                                  Registered Office Address:{' '}
                                </span>
                                <span className="text-ink-primary">
                                  {log.officialQuery.retrievedRecord.registeredOfficeAddress ||
                                    'Not returned by source'}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Field-by-Field Comparison Table */}
                        {log.officialQuery?.comparisons &&
                          log.officialQuery.comparisons.length > 0 && (
                            <div className="space-y-2">
                              <div className="font-semibold text-ink-primary">
                                Field-by-Field Comparison (NGO Submitted vs Official Record)
                              </div>
                              <div className="overflow-x-auto border border-border-subtle rounded-md bg-surface">
                                <table className="w-full text-left text-[11px]">
                                  <thead>
                                    <tr className="border-b border-border-subtle bg-surface-muted text-ink-secondary">
                                      <th className="py-2 px-2.5 font-medium">Field</th>
                                      <th className="py-2 px-2.5 font-medium">NGO Submitted</th>
                                      <th className="py-2 px-2.5 font-medium">Official Record</th>
                                      <th className="py-2 px-2.5 font-medium">Result</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-border-subtle">
                                    {log.officialQuery.comparisons.map((cmp) => (
                                      <tr key={cmp.field}>
                                        <td className="py-2 px-2.5 font-medium text-ink-primary align-top">
                                          {cmp.label}
                                        </td>
                                        <td className="py-2 px-2.5 text-ink-secondary align-top">
                                          {cmp.submittedValue}
                                        </td>
                                        <td className="py-2 px-2.5 text-ink-primary align-top">
                                          {cmp.retrievedValue}
                                        </td>
                                        <td className="py-2 px-2.5 align-top">
                                          <span
                                            className={`inline-block px-1.5 py-0.5 rounded font-mono capitalize ${
                                              cmp.status === 'match'
                                                ? 'bg-[#F0FDF4] text-[#166534]'
                                                : cmp.status === 'mismatch'
                                                  ? 'bg-[#FEF2F2] text-[#991B1B]'
                                                  : cmp.status === 'partial_match'
                                                    ? 'bg-[#FFFBEB] text-[#92400E]'
                                                    : 'bg-surface-muted text-ink-secondary'
                                            }`}
                                          >
                                            {cmp.status.replace(/_/g, ' ')}
                                          </span>
                                          <div className="text-[10px] text-ink-secondary mt-0.5">
                                            {cmp.notes}
                                          </div>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

                        <div className="text-ink-secondary">
                          Pre-Check:{' '}
                          {log.automatedChecks.regFormatValid
                            ? 'Format Valid'
                            : 'Format Invalid'}{' '}
                          ·{' '}
                          {log.automatedChecks.duplicateRegFound
                            ? 'Duplicate Found'
                            : 'No Duplicate'}{' '}
                          ·{' '}
                          {log.automatedChecks.docsUploadedValid
                            ? 'Docs Present'
                            : 'Docs Missing'}
                        </div>
                      </div>
                    );
                  })}

                  {/* Verification History Across All Checks */}
                  {selected.verificationLogs.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-ink-primary">
                        Verification History ({selected.verificationLogs.length})
                      </div>
                      <div className="overflow-x-auto border border-border-subtle rounded-lg bg-surface">
                        <table className="w-full text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-border-subtle bg-surface-muted text-ink-secondary">
                              <th className="py-2 px-2.5 font-medium">Checked At</th>
                              <th className="py-2 px-2.5 font-medium">Source &amp; Origin</th>
                              <th className="py-2 px-2.5 font-medium">Status</th>
                              <th className="py-2 px-2.5 font-medium">Remarks &amp; Evidence</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-subtle">
                            {selected.verificationLogs.map((hist) => {
                              const histStatus = resolveStandardStatus(hist);
                              const origin = getOriginBadge(hist);
                              return (
                                <tr key={hist._id}>
                                  <td className="py-2 px-2.5 font-mono text-ink-secondary whitespace-nowrap align-top">
                                    {new Date(
                                      hist.retrievedAt || hist.dateChecked || hist.createdAt
                                    ).toLocaleString()}
                                  </td>
                                  <td className="py-2 px-2.5 align-top">
                                    <div className="font-medium text-ink-primary">
                                      {hist.sourceLabel || hist.verificationSource}
                                    </div>
                                    <div className="text-[10px] text-ink-secondary">
                                      {origin.label}
                                      {hist.searchedIdentifier ? ` · ${hist.searchedIdentifier}` : ''}
                                    </div>
                                  </td>
                                  <td className="py-2 px-2.5 align-top whitespace-nowrap">
                                    <span
                                      className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                                        isDemoLog(hist)
                                          ? 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]'
                                          : getPolicyStatusBadgeClass(
                                              derivePolicyStatusFromLogDto(hist)
                                            )
                                      }`}
                                    >
                                      {isDemoLog(hist)
                                        ? 'DEMO / SAMPLE DATA'
                                        : formatPolicyStatusLabel(
                                            derivePolicyStatusFromLogDto(hist)
                                          )}
                                    </span>
                                  </td>
                                  <td className="py-2 px-2.5 text-ink-secondary align-top">
                                    <div>{hist.adminRemarks || hist.referenceDetails}</div>
                                    {hist.supportingEvidence && (
                                      <div className="text-[10px] text-ink-primary mt-0.5">
                                        Evidence: {hist.supportingEvidence}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Manual Verification Decision (Requires Remarks & Supporting Evidence) */}
                  {selected.user.status !== 'approved' && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowManualForm((v) => !v)}
                        className="text-xs font-medium text-ink-secondary hover:text-ink-primary underline underline-offset-4 cursor-pointer"
                      >
                        {showManualForm
                          ? 'Hide Manual Verification Form'
                          : 'Record Manual Verification Decision (For manual-required, unavailable, or conflict resolution)'}
                      </button>

                      {showManualForm && (
                        <form
                          onSubmit={handleRecordNgoLog}
                          className="rounded-lg border border-border-subtle bg-surface-muted p-4 space-y-3"
                        >
                          <div className="text-xs font-semibold text-ink-primary">
                            Manual Verification Decision (Mandatory Remarks &amp; Supporting Evidence)
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1">
                              <label className="block text-xs text-ink-secondary">
                                Official Source
                              </label>
                              <select
                                value={verificationSource}
                                onChange={(e) => setVerificationSource(e.target.value)}
                                className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
                              >
                                <option value="MCA">MCA</option>
                                <option value="MCA (data.gov.in Dataset)">
                                  MCA (data.gov.in Dataset)
                                </option>
                                <option value="State Registrar of Societies">
                                  State Registrar of Societies
                                </option>
                                <option value="Andhra Pradesh IGRS Registry">
                                  Andhra Pradesh IGRS Registry
                                </option>
                                <option value="Trust Registry / Sub-Registrar">
                                  Trust Registry / Sub-Registrar
                                </option>
                                <option value="Charity Commissioner">
                                  Charity Commissioner
                                </option>
                                <option value="NGO Darpan">NGO Darpan</option>
                                <option value="MHA FCRA Online">MHA FCRA Online</option>
                                <option value="Other">Other</option>
                              </select>
                            </div>
                            <div className="space-y-1">
                              <label className="block text-xs text-ink-secondary">
                                Verification Decision
                              </label>
                              <select
                                value={verificationResult}
                                onChange={(e) => setVerificationResult(e.target.value)}
                                className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
                              >
                                <option value="verified">Verified Match</option>
                                <option value="discrepancy_found">
                                  Mismatch / Discrepancy Found
                                </option>
                                <option value="additional_docs_requested">
                                  Additional Docs Requested
                                </option>
                                <option value="rejected">Rejected</option>
                              </select>
                            </div>
                            <div className="space-y-1">
                              <label className="block text-xs text-ink-secondary">
                                Date Checked
                              </label>
                              <input
                                type="date"
                                required
                                value={dateChecked}
                                onChange={(e) => setDateChecked(e.target.value)}
                                className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="block text-xs text-ink-secondary">
                                Official Reference Number (CIN / Registration ID) *
                              </label>
                              <input
                                type="text"
                                required
                                value={referenceNumber}
                                onChange={(e) => setReferenceNumber(e.target.value)}
                                placeholder="e.g. U85300DL2021NPL381234 or MCA SRN"
                                className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-xs text-ink-secondary">
                                Official Reference Details / Notes *
                              </label>
                              <input
                                type="text"
                                required
                                value={referenceDetails}
                                onChange={(e) => setReferenceDetails(e.target.value)}
                                placeholder="e.g. Verified Certificate of Incorporation & MCA master portal details"
                                className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="block text-xs text-ink-secondary">
                              Supporting Evidence (Document Ref / Portal Snapshot / Receipt) *
                            </label>
                            <input
                              type="text"
                              required
                              value={supportingEvidence}
                              onChange={(e) => setSupportingEvidence(e.target.value)}
                              placeholder="e.g. Uploaded registration_certificate.pdf + AP IGRS certificate lookup ref #8821"
                              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-xs text-ink-secondary">
                              Administrator Remarks *
                            </label>
                            <input
                              type="text"
                              required
                              value={adminRemarks}
                              onChange={(e) => setAdminRemarks(e.target.value)}
                              placeholder="Confirmed legal registration document and authority details match applicant submission."
                              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={logSubmitting}
                            className="px-3.5 py-1.5 text-xs font-medium text-white bg-sage rounded-md hover:bg-sage-hover cursor-pointer"
                          >
                            {logSubmitting
                              ? 'Saving Verification Decision...'
                              : 'Save Manual Verification Decision'}
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Three-Way Verification Decision Controls */}
              {selected.user.status !== 'approved' && (
                <div className="border-t border-border-subtle pt-5 space-y-3">
                  <label className="block text-xs font-medium text-ink-primary">
                    Decision Remarks (Required for Reject or Request Additional Documents)
                  </label>
                  <textarea
                    rows={2}
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Enter reason for rejection or specific documents requested..."
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
                  />

                  {selected.user.role === 'ngo' && !ngoConfirmedForApproval && (
                    <p className="text-xs text-[#DC2626]">
                      {approvalEligibility?.reason ||
                        'Approval is paused due to an unresolved verification discrepancy.'}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={decisionSubmitting || !ngoConfirmedForApproval}
                      onClick={() => void handleApprove()}
                      className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                    >
                      Approve &amp; Issue Credentials
                    </button>
                    <button
                      type="button"
                      disabled={decisionSubmitting}
                      onClick={() => void handleRequestDocs()}
                      className="px-4 py-2 text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] disabled:opacity-50 cursor-pointer"
                    >
                      Request Additional Documents
                    </button>
                    <button
                      type="button"
                      disabled={decisionSubmitting}
                      onClick={() => void handleReject()}
                      className="px-4 py-2 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] disabled:opacity-50 cursor-pointer"
                    >
                      Reject Application
                    </button>
                  </div>
                </div>
              )}

              {selected.user.role === 'ngo' && selectedNgoProfile && (
                <form
                  onSubmit={(e) => void handleAdminUpdateSignatory(e)}
                  className="border-t border-border-subtle pt-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink-primary">
                      NGO Certificate Signatory &amp; Issuance Governance
                    </h3>
                    <span
                      className={`text-xs font-semibold ${
                        selectedNgoProfile.certificateIssuanceAuthorized === false
                          ? 'text-[#991B1B]'
                          : 'text-[#166534]'
                      }`}
                    >
                      {selectedNgoProfile.certificateIssuanceAuthorized === false
                        ? 'Issuance Suspended'
                        : 'Issuance Authorized'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1">
                      <label className="block text-ink-secondary">
                        Authorized Signatory Name
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={adminSigName}
                        onChange={(e) => setAdminSigName(e.target.value)}
                        className="w-full rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-ink-secondary">
                        Signatory Designation
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={adminSigDesig}
                        onChange={(e) => setAdminSigDesig(e.target.value)}
                        className="w-full rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <label className="inline-flex items-center gap-2 text-ink-primary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={adminCertAuthorized}
                        onChange={(e) => setAdminCertAuthorized(e.target.checked)}
                        className="rounded border-border-subtle text-sage"
                      />
                      Allow NGO to issue volunteer certificates
                    </label>
                    <button
                      type="submit"
                      disabled={adminSigSaving}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-sage rounded-md hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                    >
                      {adminSigSaving ? 'Saving Governance...' : 'Save Signatory Settings'}
                    </button>
                  </div>
                  {!adminCertAuthorized && (
                    <div className="space-y-1 text-xs">
                      <label className="block text-[#991B1B] font-medium">
                        Mandatory Suspension Reason *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={5}
                        value={adminSigReason}
                        onChange={(e) => setAdminSigReason(e.target.value)}
                        placeholder="Reason for suspending NGO certificate issuance..."
                        className="w-full rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  )}
                </form>
              )}
            </>
          )}
        </div>
      </div>

      {/* Admin-only Official MCA Dataset Import Console */}
      <McaDatasetImportPanel token={token} onDatasetChanged={loadQueue} />

      {/* Admin-only Platform Engagement & Notification Monitoring */}
      <AdminEngagementMonitoringPanel token={token} />

      {/* Admin-only Platform Analytics, Impact Verification & Feedback Moderation */}
      <div id="admin-section-analytics">
        <AdminAnalyticsModerationPanel token={token} />
      </div>

      {/* Admin-only Recruitment Timeline, Extension & Outdoor Safety Oversight */}
      <div id="admin-section-recruitment">
        <AdminRecruitmentOversightPanel token={token} />
      </div>

      {/* Admin-only Workflow Automation Engine & Exception Review Queue */}
      <div id="admin-section-automation">
        <AdminAutomationPanel token={token} />
      </div>

      {/* Admin-only Task Image Proof Oversight & Dispute Inspection */}
      <AdminTaskProofOversightPanel
        token={token}
        focusTaskId={deepLinkTarget?.taskId}
      />

      {/* Smart Recruitment, Sectors & Graduation Classifications */}
      <div id="admin-section-smart-recruitment" className="bg-surface border border-border-subtle rounded-xl p-6">
        <AdminSmartRecruitmentPanel token={token} />
      </div>

      {/* Community Development Programme Monitoring */}
      <div id="admin-section-programmes">
        <AdminProgrammesPanel token={token} />
      </div>

      {/* Admin-only Unified Exception Queue & Verification Workflow Controls */}
      <div id="admin-section-exceptions">
        <AdminExceptionQueuePanel
          token={token}
          selectedApplicantId={
            exceptionTargetUserId || selected?.user.uniquePlatformId || selected?.user.id || null
          }
          onVerificationChanged={() => void loadQueue()}
          onNavigateDeepLink={(deepLink) => {
            try {
              const parsed = new URL(deepLink, window.location.origin);
              const tab = parsed.searchParams.get('tab');
              const uid = parsed.searchParams.get('userId');
              if (uid) setExceptionTargetUserId(uid);
              const targetId =
                tab === 'analytics'
                  ? 'admin-section-analytics'
                  : tab === 'recruitment'
                    ? 'admin-section-recruitment'
                    : tab === 'automation'
                      ? 'admin-section-automation'
                      : 'admin-section-exceptions';
              document.getElementById(targetId)?.scrollIntoView({behavior: 'smooth', block: 'start'});
            } catch {
              // Ignore malformed link
            }
          }}
        />
      </div>

      {/* Admin-only Event-Day QR Attendance Oversight */}
      <AdminQrOversightPanel token={token} />

      {/* Audit Log Section */}
      <section className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-ink-primary">
            Security &amp; Verification Audit Logs ({auditPagination.total})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter audit logs by actor role"
              value={auditRoleFilter}
              onChange={(e) => {
                setAuditRoleFilter(
                  e.target.value as '' | 'admin' | 'ngo' | 'student' | 'system'
                );
                setAuditPage(1);
              }}
              className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
            >
              <option value="">All Roles</option>
              <option value="admin">Admin</option>
              <option value="ngo">NGO</option>
              <option value="student">Student</option>
              <option value="system">System</option>
            </select>
            <input
              type="text"
              aria-label="Filter audit logs by exact action"
              value={auditActionFilter}
              onChange={(e) => {
                setAuditActionFilter(e.target.value);
                setAuditPage(1);
              }}
              placeholder="Filter action (e.g. CERTIFICATE_REVOKED)"
              className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs font-mono w-56"
            />
          </div>
        </div>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-ink-secondary">No audit events match the selected filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle text-ink-secondary">
                  <th className="py-2 pr-4 font-medium">Timestamp</th>
                  <th className="py-2 pr-4 font-medium">Actor Role</th>
                  <th className="py-2 pr-4 font-medium">Action</th>
                  <th className="py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {auditLogs.map((log) => (
                  <tr key={log._id}>
                    <td className="py-2 pr-4 font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2 pr-4 capitalize text-ink-primary">
                      {log.actorRole}
                    </td>
                    <td className="py-2 pr-4 font-mono text-ink-primary">
                      {log.action}
                    </td>
                    <td className="py-2 font-mono text-ink-secondary truncate max-w-md">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {auditPagination.totalPages > 1 && (
          <div className="pt-2 border-t border-border-subtle flex items-center justify-between text-xs text-ink-secondary">
            <span className="font-mono tabular-nums">
              Page {auditPagination.page} / {auditPagination.totalPages} ({auditPagination.total} records)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={auditPagination.page <= 1 || loading}
                onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 border border-border-subtle rounded bg-surface-muted disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={
                  auditPagination.page >= auditPagination.totalPages || loading
                }
                onClick={() =>
                  setAuditPage((p) => Math.min(auditPagination.totalPages, p + 1))
                }
                className="px-2.5 py-1 border border-border-subtle rounded bg-surface-muted disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Private Document Viewer Modal */}
      {previewDoc && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-4">
              <div className="text-sm font-semibold text-ink-primary truncate">
                Private Document Preview · {previewDoc.name}
              </div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewDoc.blobUrl);
                  setPreviewDoc(null);
                }}
                className="p-1.5 rounded-lg hover:bg-surface-muted cursor-pointer"
                aria-label="Close document preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 bg-canvas p-4 overflow-auto flex items-center justify-center min-h-[60vh]">
              {previewDoc.mimeType.includes('pdf') ? (
                <iframe
                  src={previewDoc.blobUrl}
                  title={previewDoc.name}
                  className="w-full h-[70vh] rounded-lg border border-border-subtle bg-white"
                />
              ) : (
                <img
                  src={previewDoc.blobUrl}
                  alt={previewDoc.name}
                  className="max-h-[70vh] object-contain rounded-lg border border-border-subtle"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
