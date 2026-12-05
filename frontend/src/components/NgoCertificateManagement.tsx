import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  Award,
  Ban,
  CheckCircle2,
  Download,
  FileCheck2,
  RefreshCw,
} from 'lucide-react';
import {
  bulkIssueNgoEventCertificatesApi,
  downloadNgoCertificatePdfApi,
  fetchNgoEventCertificateEligibilityApi,
  fetchNgoEventCertificatesApi,
  fetchNgoEventsApi,
  issueNgoCertificateApi,
  revokeNgoCertificateApi,
  triggerCertificateBlobDownload,
  type CertificateDto,
  type NgoCertificateEligibilityParticipantDto,
  type NgoCertificateEligibilityResponse,
  type NgoEventCertificateListResponse,
  type NgoEventListItemDto,
} from '../services/api';

interface NgoCertificateManagementProps {
  token: string | null;
  lockedEventId?: string | null;
  onSessionExpired?: () => void;
}

type ParticipantFilter = 'all' | 'eligible' | 'ineligible' | 'issued';

function formatDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatLabel(value?: string | null): string {
  if (!value) return 'Not marked';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function NgoCertificateManagement({
  token,
  lockedEventId = null,
  onSessionExpired,
}: NgoCertificateManagementProps) {
  const [completedEvents, setCompletedEvents] = useState<NgoEventListItemDto[]>([]);
  const [eventsLoading, setEventsLoading] = useState(!lockedEventId);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>(lockedEventId || '');

  const [eligibilityData, setEligibilityData] =
    useState<NgoCertificateEligibilityResponse | null>(null);
  const [certListData, setCertListData] =
    useState<NgoEventCertificateListResponse | null>(null);
  const [certPage, setCertPage] = useState(1);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const [participantFilter, setParticipantFilter] =
    useState<ParticipantFilter>('all');

  const [banner, setBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [issuingStudentId, setIssuingStudentId] = useState<string | null>(null);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkIssuing, setBulkIssuing] = useState(false);
  const [downloadingCertId, setDownloadingCertId] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<CertificateDto | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeFormError, setRevokeFormError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);

  const handleApiError = useCallback(
    (err: unknown, fallback: string): string => {
      const status = (err as {status?: number} | null)?.status;
      if (status === 401) {
        onSessionExpired?.();
      }
      return err instanceof Error ? err.message : fallback;
    },
    [onSessionExpired]
  );

  const loadCompletedEvents = useCallback(async () => {
    if (lockedEventId) {
      setSelectedEventId(lockedEventId);
      setEventsLoading(false);
      return;
    }

    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await fetchNgoEventsApi(token, {
        status: 'completed',
        page: 1,
        limit: 50,
      });
      setCompletedEvents(res.events);
      setSelectedEventId((prev) => {
        if (prev && res.events.some((ev) => ev._id === prev)) {
          return prev;
        }
        return res.events[0]?._id || '';
      });
    } catch (err) {
      setEventsError(handleApiError(err, 'Failed to load completed events.'));
    } finally {
      setEventsLoading(false);
    }
  }, [lockedEventId, token, handleApiError]);

  const loadEventCertificatesAndEligibility = useCallback(
    async (eventId: string) => {
      if (!eventId) {
        setEligibilityData(null);
        setCertListData(null);
        return;
      }

      setDetailsLoading(true);
      setDetailsError(null);
      try {
        const [eligRes, listRes] = await Promise.all([
          fetchNgoEventCertificateEligibilityApi(token, eventId),
          fetchNgoEventCertificatesApi(token, eventId, {
            page: certPage,
            limit: 20,
          }),
        ]);
        setEligibilityData(eligRes);
        setCertListData(listRes);
      } catch (err) {
        setDetailsError(
          handleApiError(err, 'Failed to load certificate eligibility and records.')
        );
      } finally {
        setDetailsLoading(false);
      }
    },
    [token, certPage, handleApiError]
  );

  useEffect(() => {
    void loadCompletedEvents();
  }, [loadCompletedEvents]);

  useEffect(() => {
    if (lockedEventId) {
      setSelectedEventId(lockedEventId);
      setCertPage(1);
    }
  }, [lockedEventId]);

  useEffect(() => {
    if (selectedEventId) {
      void loadEventCertificatesAndEligibility(selectedEventId);
    } else {
      setEligibilityData(null);
      setCertListData(null);
    }
  }, [selectedEventId, loadEventCertificatesAndEligibility]);

  const handleIssueIndividual = async (
    participant: NgoCertificateEligibilityParticipantDto
  ) => {
    if (!selectedEventId) return;
    setIssuingStudentId(participant.studentUserId);
    setBanner(null);
    try {
      const res = await issueNgoCertificateApi(
        token,
        selectedEventId,
        participant.studentUserId
      );
      setBanner({
        type: 'success',
        text: `${res.message} (${res.certificate.certificateCode})`,
      });
      await loadEventCertificatesAndEligibility(selectedEventId);
    } catch (err) {
      setBanner({
        type: 'error',
        text: handleApiError(err, 'Failed to issue certificate.'),
      });
    } finally {
      setIssuingStudentId(null);
    }
  };

  const handleBulkIssue = async () => {
    if (!selectedEventId) return;
    setBulkIssuing(true);
    setBanner(null);
    try {
      const res = await bulkIssueNgoEventCertificatesApi(token, selectedEventId);
      setBulkConfirmOpen(false);
      setBanner({
        type: 'success',
        text: `Bulk issuance finished: ${res.summary.issuedCount} issued, ${res.summary.alreadyIssuedCount} already issued, ${res.summary.ineligibleCount} ineligible, ${res.summary.skippedCount} skipped.`,
      });
      await loadEventCertificatesAndEligibility(selectedEventId);
    } catch (err) {
      setBulkConfirmOpen(false);
      setBanner({
        type: 'error',
        text: handleApiError(err, 'Bulk certificate issuance failed.'),
      });
    } finally {
      setBulkIssuing(false);
    }
  };

  const handleDownloadPdf = async (cert: CertificateDto) => {
    if (cert.status === 'revoked') return;
    setDownloadingCertId(cert._id);
    setBanner(null);
    try {
      const result = await downloadNgoCertificatePdfApi(
        token,
        cert._id,
        cert.certificateCode
      );
      triggerCertificateBlobDownload(result.blob, result.filename);
    } catch (err) {
      setBanner({
        type: 'error',
        text: handleApiError(err, 'Unable to download certificate PDF.'),
      });
    } finally {
      setDownloadingCertId(null);
    }
  };

  const handleRevokeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!revokeTarget) return;
    const trimmedReason = revokeReason.trim();
    if (trimmedReason.length < 5) {
      setRevokeFormError(
        'Please provide a revocation reason of at least 5 characters.'
      );
      return;
    }

    setRevoking(true);
    setRevokeFormError(null);
    setBanner(null);
    try {
      const res = await revokeNgoCertificateApi(
        token,
        revokeTarget._id,
        trimmedReason
      );
      setRevokeTarget(null);
      setRevokeReason('');
      setBanner({
        type: 'success',
        text: `${res.message} (${res.certificate.certificateCode})`,
      });
      if (selectedEventId) {
        await loadEventCertificatesAndEligibility(selectedEventId);
      }
    } catch (err) {
      setRevokeFormError(
        handleApiError(err, 'Failed to revoke certificate.')
      );
    } finally {
      setRevoking(false);
    }
  };

  const activeEvent = eligibilityData?.event || certListData?.event || null;
  const eventIsCompleted = activeEvent?.status === 'completed';
  const ngoAuth = eligibilityData?.ngoAuthorization;
  const ngoCanIssue =
    ngoAuth === undefined
      ? true
      : ngoAuth.certificateIssuanceAuthorized && ngoAuth.signatoryConfigured;
  const participants = eligibilityData?.participants || [];
  const certificates = certListData?.certificates || [];

  const filteredParticipants = participants.filter((p) => {
    if (participantFilter === 'eligible') return p.eligible;
    if (participantFilter === 'ineligible') {
      return !p.eligible && !p.alreadyIssued && !p.revoked;
    }
    if (participantFilter === 'issued') return p.alreadyIssued || p.revoked;
    return true;
  });

  return (
    <div className="space-y-6">
      {!lockedEventId && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-ink-primary">
              Certificate Management
            </h1>
            <p className="text-sm text-ink-secondary mt-1">
              Review verified volunteer eligibility for completed events, issue tamper-evident certificates, download PDFs, or revoke credentials.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadCompletedEvents()}
            disabled={eventsLoading}
            className="px-3.5 py-2 text-xs font-medium bg-surface border border-border-subtle rounded-lg hover:bg-surface-muted inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${eventsLoading ? 'animate-spin' : ''}`} />
            Refresh Events
          </button>
        </div>
      )}

      {banner && (
        <div
          role="status"
          className={`px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-4 ${
            banner.type === 'success'
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-medium underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {!lockedEventId && (
        <>
          {eventsError && (
            <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
              {eventsError}
            </div>
          )}

          {eventsLoading ? (
            <div className="h-28 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ) : completedEvents.length === 0 ? (
            <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center space-y-2">
              <Award className="w-8 h-8 text-ink-secondary mx-auto opacity-70" />
              <div className="text-sm font-medium text-ink-primary">
                No completed events available yet
              </div>
              <p className="text-xs text-ink-secondary max-w-md mx-auto">
                Certificates can only be issued after an event is marked Completed and volunteer attendance is verified.
              </p>
            </div>
          ) : (
            <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label
                  htmlFor="ngo-cert-event-select"
                  className="text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                >
                  Select Completed Event ({completedEvents.length})
                </label>
              </div>
              <select
                id="ngo-cert-event-select"
                value={selectedEventId}
                onChange={(e) => {
                  setSelectedEventId(e.target.value);
                  setCertPage(1);
                  setBanner(null);
                  setParticipantFilter('all');
                }}
                className="w-full px-3.5 py-2.5 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
              >
                {completedEvents.map((ev) => (
                  <option key={ev._id} value={ev._id}>
                    {ev.title} · {formatDateShort(ev.startDate)} · {ev.approvedCount}{' '}
                    approved
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}

      {selectedEventId && (
        <>
          {detailsError && (
            <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
              {detailsError}
            </div>
          )}

          {detailsLoading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((k) => (
                  <div
                    key={k}
                    className="h-24 rounded-xl border border-border-subtle bg-surface animate-pulse"
                  />
                ))}
              </div>
              <div className="h-48 rounded-xl border border-border-subtle bg-surface animate-pulse" />
            </div>
          ) : eligibilityData && certListData ? (
            <div className="space-y-6">
              {!eventIsCompleted && (
                <div className="p-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] text-xs text-[#92400E]">
                  This event currently has status{' '}
                  <span className="font-semibold">
                    {formatLabel(activeEvent?.status)}
                  </span>
                  . Mark the event as Completed before issuing certificates.
                </div>
              )}

              {ngoAuth && !ngoAuth.certificateIssuanceAuthorized && (
                <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#991B1B]">
                  Certificate issuance authorization is currently suspended for your organization. Contact a platform administrator before issuing new certificates.
                </div>
              )}

              {ngoAuth &&
                ngoAuth.certificateIssuanceAuthorized &&
                !ngoAuth.signatoryConfigured && (
                  <div className="p-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] text-xs text-[#92400E]">
                    Configure your authorized signatory name and designation under{' '}
                    <span className="font-semibold">Organization &amp; Signatory</span>{' '}
                    before issuing volunteer certificates.
                  </div>
                )}

              {ngoAuth &&
                ngoAuth.certificateIssuanceAuthorized &&
                ngoAuth.signatoryConfigured && (
                  <div className="px-4 py-2.5 rounded-xl border border-border-subtle bg-canvas text-xs text-ink-secondary">
                    Issuance Signatory:{' '}
                    <span className="font-medium text-ink-primary">
                      {ngoAuth.authorizedSignatoryName}
                    </span>{' '}
                    ({ngoAuth.authorizedSignatoryDesignation})
                  </div>
                )}

              {/* Summary Metric Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Eligible to Issue</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-sage mt-1">
                    {eligibilityData.summary.eligibleCount}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Ineligible</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-[#92400E] mt-1">
                    {eligibilityData.summary.ineligibleCount}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Issued Certificates</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-[#166534] mt-1">
                    {certListData.summary.issuedCount}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Revoked</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-[#991B1B] mt-1">
                    {certListData.summary.revokedCount}
                  </div>
                </div>
              </div>

              {/* Participant Eligibility Section */}
              <div className="bg-surface border border-border-subtle rounded-xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-ink-primary">
                      Volunteer Eligibility ({participants.length})
                    </h2>
                    <p className="text-xs text-ink-secondary mt-0.5">
                      Eligibility requires verified present attendance and positive net credits.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void loadEventCertificatesAndEligibility(selectedEventId)
                      }
                      className="px-3 py-2 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer"
                    >
                      Refresh
                    </button>
                    <button
                      type="button"
                      disabled={
                        !eventIsCompleted ||
                        !ngoCanIssue ||
                        eligibilityData.summary.eligibleCount === 0 ||
                        bulkIssuing ||
                        Boolean(issuingStudentId)
                      }
                      onClick={() => setBulkConfirmOpen(true)}
                      className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      Bulk Issue All Eligible ({eligibilityData.summary.eligibleCount})
                    </button>
                  </div>
                </div>

                {/* Filter bar */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-muted rounded-lg w-fit">
                  {(
                    [
                      {id: 'all', label: `All (${participants.length})`},
                      {
                        id: 'eligible',
                        label: `Eligible (${eligibilityData.summary.eligibleCount})`,
                      },
                      {
                        id: 'ineligible',
                        label: `Ineligible (${eligibilityData.summary.ineligibleCount})`,
                      },
                      {
                        id: 'issued',
                        label: `Issued/Revoked (${
                          eligibilityData.summary.alreadyIssuedCount +
                          eligibilityData.summary.revokedCount
                        })`,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setParticipantFilter(tab.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        participantFilter === tab.id
                          ? 'bg-surface text-ink-primary shadow-sm'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {filteredParticipants.length === 0 ? (
                  <div className="py-8 text-center text-sm text-ink-secondary border border-dashed border-border-subtle rounded-lg">
                    No participants match this eligibility filter.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border-subtle text-xs text-ink-secondary bg-surface-muted/60">
                          <th className="py-3 px-4 font-medium">Volunteer</th>
                          <th className="py-3 px-4 font-medium">Attendance</th>
                          <th className="py-3 px-4 font-medium text-right">Hours</th>
                          <th className="py-3 px-4 font-medium text-right">Credits</th>
                          <th className="py-3 px-4 font-medium">Eligibility</th>
                          <th className="py-3 px-4 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {filteredParticipants.map((p) => (
                          <tr
                            key={p.studentUserId}
                            className="hover:bg-surface-muted/40"
                          >
                            <td className="py-3 px-4">
                              <div className="font-medium text-ink-primary">
                                {p.studentName || 'Approved Volunteer'}
                              </div>
                              <div className="text-xs font-mono text-ink-secondary">
                                {p.studentPlatformId || '—'}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-ink-secondary">
                              <div>{formatLabel(p.attendanceStatus)}</div>
                              <div className="text-[11px]">
                                Verification:{' '}
                                {formatLabel(p.attendanceVerificationStatus)}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {p.hoursServed}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-sage font-medium">
                              {p.netCredits}
                            </td>
                            <td className="py-3 px-4 text-xs max-w-xs">
                              {p.eligible ? (
                                <span className="font-semibold text-[#166534] inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Eligible
                                </span>
                              ) : p.alreadyIssued ? (
                                <span className="font-semibold text-sage">
                                  Already Issued
                                </span>
                              ) : p.revoked ? (
                                <span className="font-semibold text-[#991B1B]">
                                  Revoked
                                </span>
                              ) : (
                                <span className="font-semibold text-[#92400E]">
                                  Ineligible
                                </span>
                              )}
                              <div className="text-ink-secondary mt-0.5">
                                {p.reason}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {p.eligible ? (
                                <button
                                  type="button"
                                  disabled={
                                    !eventIsCompleted ||
                                    !ngoCanIssue ||
                                    issuingStudentId === p.studentUserId ||
                                    bulkIssuing
                                  }
                                  onClick={() => void handleIssueIndividual(p)}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                                >
                                  {issuingStudentId === p.studentUserId
                                    ? 'Issuing...'
                                    : 'Issue Certificate'}
                                </button>
                              ) : p.certificate ? (
                                <span className="text-xs font-mono text-ink-secondary">
                                  {p.certificate.certificateCode}
                                </span>
                              ) : (
                                <span className="text-xs text-ink-secondary">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Issued & Revoked Certificates List */}
              <div className="bg-surface border border-border-subtle rounded-xl p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-ink-primary">
                    Issued &amp; Revoked Certificates ({certListData.summary.total})
                  </h2>
                  <p className="text-xs text-ink-secondary mt-0.5">
                    Download official PDF credentials or revoke an issued certificate with an audited reason.
                  </p>
                </div>

                {certificates.length === 0 ? (
                  <div className="py-8 text-center text-sm text-ink-secondary border border-dashed border-border-subtle rounded-lg">
                    No certificates have been issued for this event yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border-subtle text-xs text-ink-secondary bg-surface-muted/60">
                          <th className="py-3 px-4 font-medium">Certificate ID</th>
                          <th className="py-3 px-4 font-medium">Volunteer</th>
                          <th className="py-3 px-4 font-medium text-right">
                            Hours / Credits
                          </th>
                          <th className="py-3 px-4 font-medium">Issued Date</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {certificates.map((cert) => (
                          <tr
                            key={cert._id}
                            className="hover:bg-surface-muted/40"
                          >
                            <td className="py-3 px-4 font-mono text-xs font-semibold text-ink-primary whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <FileCheck2 className="w-3.5 h-3.5 text-sage" />
                                {cert.certificateCode}
                              </span>
                              {cert.signatoryName && (
                                <div className="text-[11px] font-sans font-normal text-ink-secondary mt-0.5">
                                  Signed: {cert.signatoryName}
                                  {cert.signatoryDesignation
                                    ? ` (${cert.signatoryDesignation})`
                                    : ''}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-ink-primary">
                                {cert.studentName}
                              </div>
                              <div className="text-xs font-mono text-ink-secondary">
                                {cert.studentPlatformId}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                              {cert.hoursServed} hrs ·{' '}
                              <span className="text-sage font-semibold">
                                {cert.creditsEarned} pts
                              </span>
                            </td>
                            <td className="py-3 px-4 text-xs font-mono text-ink-secondary whitespace-nowrap">
                              {formatDateShort(cert.issuedAt)}
                            </td>
                            <td className="py-3 px-4 text-xs">
                              {cert.status === 'issued' ? (
                                <span className="font-semibold text-[#166534]">
                                  Issued
                                </span>
                              ) : (
                                <div className="space-y-0.5">
                                  <span className="font-semibold text-[#991B1B]">
                                    Revoked ({formatDateShort(cert.revokedAt)})
                                  </span>
                                  {cert.revocationReason && (
                                    <div className="text-[11px] text-ink-secondary max-w-xs">
                                      {cert.revocationReason}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={
                                    cert.status === 'revoked' ||
                                    downloadingCertId === cert._id
                                  }
                                  onClick={() => void handleDownloadPdf(cert)}
                                  className="px-3 py-1.5 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  {downloadingCertId === cert._id
                                    ? 'Downloading...'
                                    : 'Download PDF'}
                                </button>
                                {cert.status === 'issued' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRevokeTarget(cert);
                                      setRevokeReason('');
                                      setRevokeFormError(null);
                                    }}
                                    className="px-3 py-1.5 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    Revoke
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {certListData.pagination && certListData.pagination.totalPages > 1 && (
                  <div className="pt-3 border-t border-border-subtle flex items-center justify-between text-xs text-ink-secondary">
                    <span className="font-mono tabular-nums">
                      Page {certListData.pagination.page} /{' '}
                      {certListData.pagination.totalPages} ({certListData.pagination.total})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={certListData.pagination.page <= 1 || detailsLoading}
                        onClick={() => setCertPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 border border-border-subtle rounded bg-surface-muted disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={
                          certListData.pagination.page >=
                            certListData.pagination.totalPages || detailsLoading
                        }
                        onClick={() =>
                          setCertPage((p) =>
                            Math.min(certListData.pagination!.totalPages, p + 1)
                          )
                        }
                        className="px-2.5 py-1 border border-border-subtle rounded bg-surface-muted disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* BULK ISSUE CONFIRMATION DIALOG */}
      {bulkConfirmOpen && eligibilityData && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm bulk certificate issuance"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4">
            <h2 className="text-lg font-semibold text-ink-primary">
              Confirm Bulk Certificate Issuance
            </h2>
            <p className="text-sm text-ink-secondary">
              Issue official volunteer certificates to{' '}
              <span className="font-semibold text-ink-primary">
                {eligibilityData.summary.eligibleCount}
              </span>{' '}
              eligible volunteer
              {eligibilityData.summary.eligibleCount === 1 ? '' : 's'} for{' '}
              <span className="font-medium text-ink-primary">
                {eligibilityData.event.title}
              </span>
              ?
            </p>
            <p className="text-xs text-ink-secondary">
              Issued certificate records capture an immutable cryptographic snapshot of verified hours and credits.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={bulkIssuing}
                onClick={() => setBulkConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkIssuing}
                onClick={() => void handleBulkIssue()}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                {bulkIssuing ? 'Issuing Certificates...' : 'Confirm & Issue All'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REVOKE CERTIFICATE CONFIRMATION DIALOG */}
      {revokeTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm certificate revocation"
        >
          <form
            onSubmit={(e) => void handleRevokeSubmit(e)}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">
              Revoke Certificate
            </h2>
            <p className="text-sm text-ink-secondary">
              Revoke certificate{' '}
              <span className="font-mono font-semibold text-ink-primary">
                {revokeTarget.certificateCode}
              </span>{' '}
              issued to{' '}
              <span className="font-medium text-ink-primary">
                {revokeTarget.studentName}
              </span>
              ? Revoked certificates cannot be downloaded as PDFs and will fail public validity checks.
            </p>

            <div>
              <label
                htmlFor="ngo-revoke-reason"
                className="block text-xs font-medium text-ink-primary mb-1"
              >
                Mandatory Revocation Reason (minimum 5 characters)
              </label>
              <textarea
                id="ngo-revoke-reason"
                rows={3}
                required
                minLength={5}
                maxLength={500}
                value={revokeReason}
                onChange={(e) => {
                  setRevokeReason(e.target.value);
                  if (revokeFormError) setRevokeFormError(null);
                }}
                placeholder="Explain why this credential is being revoked (e.g. attendance correction)..."
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
              />
              {revokeFormError && (
                <p className="text-xs text-[#991B1B] mt-1">{revokeFormError}</p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={revoking}
                onClick={() => {
                  setRevokeTarget(null);
                  setRevokeReason('');
                  setRevokeFormError(null);
                }}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Keep Certificate
              </button>
              <button
                type="submit"
                disabled={revoking}
                className="px-4 py-2 text-xs font-medium text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] disabled:opacity-50 cursor-pointer"
              >
                {revoking ? 'Revoking...' : 'Confirm Revoke'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
