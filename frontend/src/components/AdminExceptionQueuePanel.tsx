import React, {useCallback, useEffect, useState} from 'react';
import {AlertTriangle, CheckCircle2, RefreshCw, Search, ShieldCheck, X} from 'lucide-react';
import {
  fetchAdminUnifiedExceptionsApi,
  lookupAdminVerificationUsersApi,
  runAdminComplianceScanApi,
  updateAdminVerificationWorkflowStateApi,
  type ComplianceScanSummaryDto,
  type VerificationWorkflowUserDto,
} from '../services/api';
import {VerificationBadges} from './VerificationBadges';

interface AdminExceptionQueuePanelProps {
  token: string | null;
  selectedApplicantId?: string | null;
  onVerificationChanged?: () => void;
  onNavigateDeepLink?: (deepLink: string) => void;
}

const ALL_STATES = [
  {value: 'pending', label: 'Pending'},
  {value: 'under_review', label: 'Under Review'},
  {value: 'verified', label: 'Verified'},
  {value: 'rejected', label: 'Rejected'},
  {value: 're_verification_required', label: 'Re-verification Required'},
  {value: 'suspended', label: 'Suspended'},
  {value: 'revoked', label: 'Revoked'},
] as const;

const REQ_STATUS_OPTIONS = [
  {value: 'pending', label: 'Pending'},
  {value: 'under_review', label: 'Under Review'},
  {value: 'verified', label: 'Approved / Verified'},
  {value: 're_verification_required', label: 'More Docs / Re-verify'},
  {value: 'rejected', label: 'Rejected'},
] as const;

function formatStateLabel(state: string): string {
  return ALL_STATES.find((s) => s.value === state)?.label || state.replace(/_/g, ' ');
}

function stateBadgeClass(state: string): string {
  switch (state) {
    case 'verified':
      return 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]';
    case 'rejected':
    case 'revoked':
    case 'suspended':
      return 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]';
    case 're_verification_required':
    case 'under_review':
      return 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]';
    default:
      return 'border-border-subtle bg-surface-muted text-ink-secondary';
  }
}

export const AdminExceptionQueuePanel: React.FC<AdminExceptionQueuePanelProps> = ({
  token,
  selectedApplicantId,
  onVerificationChanged,
  onNavigateDeepLink,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanSummary, setScanSummary] = useState<ComplianceScanSummaryDto | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Searchable user selector state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchRole, setSearchRole] = useState<'all' | 'student' | 'ngo'>('all');
  const [searchResults, setSearchResults] = useState<VerificationWorkflowUserDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedUser, setSelectedUser] = useState<VerificationWorkflowUserDto | null>(null);

  // Transition form state
  const [nextState, setNextState] = useState<string>('under_review');
  const [reason, setReason] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{type: 'success' | 'error'; text: string} | null>(null);

  // Student-only decisions
  const [collegeDecision, setCollegeDecision] = useState('pending');
  const [identityDecision, setIdentityDecision] = useState('pending');

  // NGO-only decisions
  const [regDecision, setRegDecision] = useState('pending');
  const [orgDetailsDecision, setOrgDetailsDecision] = useState('pending');
  const [repDecision, setRepDecision] = useState('pending');
  const [signingDecision, setSigningDecision] = useState('pending');
  const [signingConfirmed, setSigningConfirmed] = useState(false);
  const [signingProofNote, setSigningProofNote] = useState('');

  const hydrateFormFromUser = useCallback((u: VerificationWorkflowUserDto) => {
    setSelectedUser(u);
    const defaultNext =
      u.allowedNextStates && u.allowedNextStates.length > 0
        ? u.allowedNextStates[0]
        : u.verificationState;
    setNextState(defaultNext);
    setFeedback(null);
    setSearchError(null);
    if (u.role === 'student') {
      setCollegeDecision(u.profileSummary?.collegeVerificationStatus || 'pending');
      setIdentityDecision(u.profileSummary?.identityVerification?.status || 'pending');
      // Always clear NGO controls when inspecting a student
      setSigningConfirmed(false);
      setSigningProofNote('');
    } else {
      setRegDecision(u.profileSummary?.registrationVerificationStatus || 'pending');
      setOrgDetailsDecision(u.profileSummary?.identityDetailsVerificationStatus || 'pending');
      setRepDecision(u.profileSummary?.representativeVerificationStatus || 'pending');
      const sigStatus = u.profileSummary?.signingAuthorityVerificationStatus || 'pending';
      setSigningDecision(sigStatus);
      setSigningConfirmed(sigStatus === 'verified');
      setSigningProofNote(u.profileSummary?.signingAuthorityProofNote || '');
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminUnifiedExceptionsApi(token);
      setData(res);
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [token]);

  const runSearch = useCallback(
    async (qText: string, roleFilter: 'all' | 'student' | 'ngo') => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await lookupAdminVerificationUsersApi(token, qText, roleFilter);
        setSearchResults(res.users || []);
        if (qText.trim() && (res.users || []).length === 0) {
          setSearchError(`No Student or NGO account matched '${qText.trim()}'.`);
        }
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : 'Lookup failed.');
      } finally {
        setSearching(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void load();
    void runSearch('', 'all');
  }, [load, runSearch]);

  useEffect(() => {
    if (!selectedApplicantId) return;
    lookupAdminVerificationUsersApi(token, selectedApplicantId, 'all')
      .then((res) => {
        const found = (res.users || []).find(
          (u) => u.id === selectedApplicantId || u.uniquePlatformId === selectedApplicantId
        );
        if (found) hydrateFormFromUser(found);
      })
      .catch(() => undefined);
  }, [selectedApplicantId, token, hydrateFormFromUser]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runSearch(searchQuery, searchRole);
  };

  const handleWorkflowUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!selectedUser) {
      setFeedback({
        type: 'error',
        text: 'Select a Student or NGO account using the search field before applying changes.',
      });
      return;
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5) {
      setFeedback({
        type: 'error',
        text: 'Provide a meaningful audit reason (at least 5 characters).',
      });
      return;
    }

    if (selectedUser.role === 'ngo' && signingDecision === 'verified' && !signingConfirmed) {
      setFeedback({
        type: 'error',
        text: 'Explicitly check the signing-authority confirmation box after reviewing proof documents.',
      });
      return;
    }

    const payload: Parameters<typeof updateAdminVerificationWorkflowStateApi>[2] = {
      expectedRole: selectedUser.role,
      nextState,
      reason: trimmedReason,
    };

    const expNum = Number(expiresInDays);
    if (nextState === 'verified' && expiresInDays.trim() && Number.isFinite(expNum) && expNum > 0) {
      payload.expiresInDays = Math.floor(expNum);
    }

    if (selectedUser.role === 'student') {
      payload.collegeDecision = collegeDecision;
      if (identityDecision !== (selectedUser.profileSummary?.identityVerification?.status || 'pending')) {
        payload.identityDecision = identityDecision;
      }
    } else {
      payload.registrationDecision = regDecision;
      payload.identityDetailsDecision = orgDetailsDecision;
      payload.representativeDecision = repDecision;
      const currentSig = selectedUser.profileSummary?.signingAuthorityVerificationStatus || 'pending';
      if (signingDecision !== currentSig || signingProofNote.trim()) {
        payload.signingAuthorityDecision = signingDecision;
        payload.signingAuthorityProofNote = signingProofNote.trim();
      }
    }

    setSubmitting(true);
    try {
      const targetKey = selectedUser.uniquePlatformId || selectedUser.id;
      const res = await updateAdminVerificationWorkflowStateApi(token, targetKey, payload);
      const updatedUser: VerificationWorkflowUserDto = {
        ...selectedUser,
        uniquePlatformId: res.user.uniquePlatformId,
        status: res.user.status,
        verificationState: res.user.verificationState,
        allowedNextStates: res.user.allowedNextStates,
        verificationExpiresAt: res.user.verificationExpiresAt,
        verificationBadges: res.badges,
        history: res.user.history,
        profileSummary: res.profileSummary || selectedUser.profileSummary,
      };
      hydrateFormFromUser(updatedUser);
      setSearchResults((prev) =>
        prev.map((row) => (row.id === updatedUser.id ? updatedUser : row))
      );
      setReason('');
      setExpiresInDays('');
      setFeedback({type: 'success', text: res.message});
      await load();
      onVerificationChanged?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update verification state.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Exception Queue */}
      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-[#92400E] shrink-0" />
            <h3 className="text-base font-semibold text-ink-primary">Unified Exception Queue</h3>
            {data && (
              <span className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-semibold text-[#92400E]">
                {data.total} item(s)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-muted transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {data?.counts && (
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
            {Object.entries(data.counts).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-border-subtle bg-canvas p-2.5">
                <p className="truncate text-[10px] uppercase tracking-wide text-ink-secondary">
                  {k.replace(/_/g, ' ')}
                </p>
                <p className="text-base font-bold font-mono tabular-nums text-ink-primary">
                  {String(v)}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle overflow-hidden">
          {(data?.exceptions || []).length === 0 ? (
            <p className="p-4 text-xs text-ink-secondary">No open platform exceptions detected.</p>
          ) : (
            (data?.exceptions || []).slice(0, 20).map((ex: any) => (
              <div
                key={ex.id}
                className="flex flex-wrap items-start justify-between gap-3 p-3.5 text-xs bg-surface"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        ex.severity === 'critical'
                          ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                          : ex.severity === 'warning'
                            ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                            : 'border-border-subtle bg-surface-muted text-ink-secondary'
                      }`}
                    >
                      {ex.severity}
                    </span>
                    <span className="font-semibold text-ink-primary">{ex.title}</span>
                    {ex.affectedPlatformId && (
                      <span className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-primary">
                        {ex.affectedPlatformId}
                      </span>
                    )}
                  </div>
                  <p className="text-ink-secondary break-words">{ex.message}</p>
                  {ex.recommendedAction && (
                    <p className="text-[11px] text-sage font-medium">
                      Recommended: {ex.recommendedAction}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <span className="text-[10px] text-ink-secondary">
                    {new Date(ex.detectedAt).toLocaleString()}
                  </span>
                  {ex.deepLink && onNavigateDeepLink && (
                    <button
                      type="button"
                      onClick={() => onNavigateDeepLink(ex.deepLink)}
                      className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:bg-surface-muted cursor-pointer"
                    >
                      Open / Review
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Existing User Mandatory Compliance Scan (Safe Dry-Run Default) */}
      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">
              Existing User Compliance Scan (Preview)
            </h3>
            <p className="text-xs text-ink-secondary">
              Safely scans existing Student and NGO accounts for missing mandatory documents, consent, or profile fields. Defaults to dry-run mode — no bulk emails are sent.
            </p>
          </div>
          <button
            type="button"
            disabled={scanBusy}
            onClick={() => {
              setScanBusy(true);
              setScanError(null);
              runAdminComplianceScanApi(token, {dryRun: true})
                .then((res) => setScanSummary(res.summary))
                .catch((err) =>
                  setScanError(err instanceof Error ? err.message : 'Compliance scan failed.')
                )
                .finally(() => setScanBusy(false));
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sage px-3.5 py-2 text-xs font-medium text-white hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanBusy ? 'animate-spin' : ''}`} />
            {scanBusy ? 'Scanning...' : 'Run Dry-Run Preview'}
          </button>
        </div>

        {scanError && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#991B1B]">
            {scanError}
          </div>
        )}

        {scanSummary && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <div className="rounded-lg border border-border-subtle bg-canvas p-2.5">
                <div className="text-[10px] uppercase text-ink-secondary">Scanned</div>
                <div className="text-base font-bold font-mono">{scanSummary.scanned}</div>
              </div>
              <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-2.5">
                <div className="text-[10px] uppercase text-[#166534]">Compliant</div>
                <div className="text-base font-bold font-mono text-[#166534]">{scanSummary.compliant}</div>
              </div>
              <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-2.5">
                <div className="text-[10px] uppercase text-[#92400E]">Action Req.</div>
                <div className="text-base font-bold font-mono text-[#92400E]">{scanSummary.actionRequired}</div>
              </div>
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-2.5">
                <div className="text-[10px] uppercase text-[#1D4ED8]">Pending Rev.</div>
                <div className="text-base font-bold font-mono text-[#1D4ED8]">{scanSummary.pendingReview}</div>
              </div>
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5">
                <div className="text-[10px] uppercase text-[#991B1B]">Restricted</div>
                <div className="text-base font-bold font-mono text-[#991B1B]">{scanSummary.restricted}</div>
              </div>
            </div>
            <p className="text-[11px] text-ink-secondary">
              Dry run: <strong>{scanSummary.dryRun ? 'Yes (0 emails queued)' : 'No'}</strong> · Duplicate skipped: {scanSummary.skippedDuplicateEmails} · Invalid emails skipped: {scanSummary.skippedInvalidEmails}
            </p>
          </div>
        )}
      </div>

      {/* Verification Workflow State Transition */}
      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-sage shrink-0" />
            <div>
              <h3 className="text-base font-semibold text-ink-primary">
                Verification Workflow State Transition
              </h3>
              <p className="text-xs text-ink-secondary">
                Search by name, email, roll/reg number, or Volunteerly ID (e.g.{' '}
                <span className="font-mono">VOL-STU-2026-0001</span> or{' '}
                <span className="font-mono">VOL-NGO-2026-0001</span>).
              </p>
            </div>
          </div>
        </div>

        {/* Searchable User Selector */}
        <form
          onSubmit={(e) => void handleSearchSubmit(e)}
          className="flex flex-col sm:flex-row gap-2 text-xs"
        >
          <div className="relative flex-1 min-w-0">
            <Search className="h-3.5 w-3.5 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search Student or NGO by name, email, or Volunteerly ID"
              placeholder="Search name, email, roll/reg no., or VOL-STU / VOL-NGO ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas pl-8 pr-3 py-2 text-ink-primary focus:outline-none focus:border-sage"
            />
          </div>
          <select
            aria-label="Filter account type"
            value={searchRole}
            onChange={(e) => {
              const nextRole = e.target.value as 'all' | 'student' | 'ngo';
              setSearchRole(nextRole);
              void runSearch(searchQuery, nextRole);
            }}
            className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-ink-primary focus:outline-none focus:border-sage"
          >
            <option value="all">All Account Types</option>
            <option value="student">Students Only</option>
            <option value="ngo">NGOs Only</option>
          </select>
          <button
            type="submit"
            disabled={searching}
            className="rounded-lg bg-sage px-4 py-2 font-medium text-white hover:bg-sage-hover transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {searching ? 'Searching...' : 'Search'}
          </button>
        </form>

        {searchError && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
            {searchError}
          </div>
        )}

        <div className="max-h-56 overflow-y-auto divide-y divide-border-subtle rounded-xl border border-border-subtle">
          {searchResults.length === 0 ? (
            <p className="p-3.5 text-xs text-ink-secondary">
              {searching ? 'Loading accounts...' : 'No accounts found.'}
            </p>
          ) : (
            searchResults.map((row) => {
              const active = selectedUser?.id === row.id;
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => hydrateFormFromUser(row)}
                  className={`w-full text-left px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                    active ? 'bg-sage-tint' : 'bg-surface hover:bg-surface-muted'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink-primary truncate">
                        {row.displayName}
                      </span>
                      <span className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 text-[10px] font-semibold uppercase text-ink-secondary">
                        {row.role}
                      </span>
                      <span className="font-mono text-[11px] text-ink-primary">
                        {row.uniquePlatformId || 'ID Pending Approval'}
                      </span>
                    </div>
                    <p className="text-[11px] text-ink-secondary truncate">
                      {row.email}
                      {row.secondaryLabel ? ` · ${row.secondaryLabel}` : ''}
                    </p>
                  </div>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${stateBadgeClass(
                      row.verificationState
                    )}`}
                  >
                    {formatStateLabel(row.verificationState)}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Selected Account Verification Panel */}
        {selectedUser && (
          <form
            onSubmit={(e) => void handleWorkflowUpdate(e)}
            className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-semibold text-ink-primary">
                    {selectedUser.displayName}
                  </h4>
                  <span className="rounded border border-border-subtle bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-primary">
                    {selectedUser.role === 'ngo' ? 'NGO Account' : 'Student Account'}
                  </span>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${stateBadgeClass(
                      selectedUser.verificationState
                    )}`}
                  >
                    Current: {formatStateLabel(selectedUser.verificationState)}
                  </span>
                </div>
                <p className="text-ink-secondary">
                  Volunteerly ID:{' '}
                  <span className="font-mono text-ink-primary">
                    {selectedUser.uniquePlatformId || 'Not yet assigned'}
                  </span>{' '}
                  · {selectedUser.email}
                  {selectedUser.secondaryLabel ? ` · ${selectedUser.secondaryLabel}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                aria-label="Clear selected user"
                className="p-1.5 rounded-lg border border-border-subtle bg-surface text-ink-secondary hover:text-ink-primary cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <VerificationBadges
              badges={selectedUser.verificationBadges}
              workflowState={selectedUser.verificationState}
              expiresAt={selectedUser.verificationExpiresAt}
            />

            {/* Role-Specific Independent Verification Controls */}
            {selectedUser.role === 'student' ? (
              <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-3">
                <div className="font-semibold text-ink-primary">
                  Student Verification Requirements
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-ink-secondary">
                      College ID / Bonafide Proof &amp; Roll No.
                    </span>
                    <select
                      value={collegeDecision}
                      onChange={(e) => setCollegeDecision(e.target.value)}
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
                    >
                      {REQ_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-ink-secondary">
                      Identity Check (Consent:{' '}
                      {selectedUser.profileSummary?.identityVerification?.consentGiven
                        ? 'Given'
                        : 'Not Given'}
                      {selectedUser.profileSummary?.identityVerification?.maskedLast4
                        ? ` · ****${selectedUser.profileSummary.identityVerification.maskedLast4}`
                        : ''}
                      )
                    </span>
                    <select
                      value={identityDecision}
                      onChange={(e) => setIdentityDecision(e.target.value)}
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
                    >
                      {REQ_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-3">
                <div className="font-semibold text-ink-primary">
                  NGO Verification Requirements (Independent Checks)
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="block text-ink-secondary">
                      1. Registration Documents
                    </span>
                    <select
                      value={regDecision}
                      onChange={(e) => setRegDecision(e.target.value)}
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
                    >
                      {REQ_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-ink-secondary">
                      2. Identity &amp; Org Details
                    </span>
                    <select
                      value={orgDetailsDecision}
                      onChange={(e) => setOrgDetailsDecision(e.target.value)}
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
                    >
                      {REQ_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-ink-secondary">
                      3. Authorized Representative
                    </span>
                    <select
                      value={repDecision}
                      onChange={(e) => setRepDecision(e.target.value)}
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
                    >
                      {REQ_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* NGO-ONLY Signing Authority Proof Verification */}
                <div className="border-t border-border-subtle pt-3 space-y-2.5">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="block text-ink-secondary">
                        4. Signing Authority Proof (NGO Only)
                      </span>
                      <select
                        value={signingDecision}
                        onChange={(e) => {
                          setSigningDecision(e.target.value);
                          if (e.target.value !== 'verified') setSigningConfirmed(false);
                        }}
                        className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
                      >
                        {REQ_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="block text-ink-secondary">
                        Signing Authority Proof Reference / Note
                      </span>
                      <input
                        type="text"
                        placeholder="e.g. Board resolution PDF checked on date..."
                        value={signingProofNote}
                        onChange={(e) => setSigningProofNote(e.target.value)}
                        className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
                      />
                    </label>
                  </div>
                  <label className="flex items-start gap-2 text-[11px] text-ink-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={signingConfirmed}
                      onChange={(e) => {
                        setSigningConfirmed(e.target.checked);
                        if (e.target.checked && signingDecision !== 'verified') {
                          setSigningDecision('verified');
                        }
                      }}
                      className="mt-0.5 accent-sage shrink-0"
                    />
                    <span>
                      NGO Signing Authority Confirmation: I have independently reviewed proof that{' '}
                      <strong>
                        {selectedUser.profileSummary?.authorizedSignatoryName || 'the listed signatory'}
                      </strong>{' '}
                      is authorized to sign certificates for this NGO.
                    </span>
                  </label>
                </div>
              </div>
            )}

            {/* Target Workflow State & Mandatory Audit Reason */}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="block font-medium text-ink-primary">
                  Proposed New Status
                </span>
                <select
                  value={nextState}
                  onChange={(e) => setNextState(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-ink-primary focus:outline-none focus:border-sage"
                >
                  {ALL_STATES.map((st) => {
                    const isCurrent = st.value === selectedUser.verificationState;
                    const isAllowed =
                      isCurrent || selectedUser.allowedNextStates.includes(st.value);
                    return (
                      <option key={st.value} value={st.value} disabled={!isAllowed}>
                        {st.label}
                        {isCurrent ? ' (Current)' : !isAllowed ? ' (Not allowed)' : ''}
                      </option>
                    );
                  })}
                </select>
              </label>

              <label className="space-y-1 sm:col-span-2">
                <span className="block font-medium text-ink-primary">
                  Mandatory Audit Reason *
                </span>
                <input
                  type="text"
                  required
                  minLength={5}
                  placeholder="Describe documents inspected and reason for this status change..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-ink-primary focus:outline-none focus:border-sage"
                />
              </label>
            </div>

            {nextState === 'verified' && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-secondary">
                <label className="inline-flex items-center gap-2">
                  <span>Optional validity period (days):</span>
                  <input
                    type="number"
                    min={1}
                    max={1825}
                    placeholder="e.g. 365"
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(e.target.value)}
                    className="w-24 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-ink-primary"
                  />
                </label>
                <span>
                  Platform verification badges never imply government endorsement.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="min-w-0 flex-1">
                {feedback && (
                  <p
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ${
                      feedback.type === 'success'
                        ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                        : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                    }`}
                  >
                    {feedback.type === 'success' && (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{feedback.text}</span>
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-sage px-4 py-2 text-xs font-medium text-white hover:bg-sage-hover transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {submitting ? 'Applying...' : 'Apply Verification Changes'}
              </button>
            </div>

            {/* Verification History */}
            {selectedUser.history && selectedUser.history.length > 0 && (
              <div className="border-t border-border-subtle pt-3 space-y-2">
                <div className="text-[11px] font-semibold text-ink-primary">
                  Recent Verification History
                </div>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {selectedUser.history.slice(0, 6).map((h, idx) => (
                    <div
                      key={`${h.changedAt}-${idx}`}
                      className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="text-ink-primary">
                        <span className="font-medium capitalize">
                          {String(h.fromState).replace(/_/g, ' ')}
                        </span>{' '}
                        →{' '}
                        <span className="font-semibold capitalize">
                          {String(h.toState).replace(/_/g, ' ')}
                        </span>
                        {h.reason ? ` — ${h.reason}` : ''}
                      </span>
                      <span className="text-ink-secondary shrink-0">
                        {h.actorRole} · {new Date(h.changedAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
