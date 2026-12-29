import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Download, QrCode, RefreshCw, ShieldAlert, ShieldCheck} from 'lucide-react';
import {
  downloadAdminPlatformImpactReportApi,
  fetchAdminFeedbackApi,
  fetchAdminImpactReportsApi,
  fetchAdminPlatformAnalyticsApi,
  fetchAdminQrOversightApi,
  moderateAdminFeedbackApi,
  triggerCertificateBlobDownload,
  verifyAdminImpactReportApi,
  type AdminFeedbackItemDto,
  type AdminImpactReportItemDto,
  type AdminPlatformAnalyticsDto,
  type AdminQrOversightResponse,
  type FeedbackModerationStatusDto,
  type ImpactVerificationStatusDto,
} from '../services/api';
import {HorizontalBarChart, KpiCard, MiniColumnTrendChart} from './AnalyticsCharts';

export function AdminAnalyticsModerationPanel({token}: {token: string | null}) {
  const [analytics, setAnalytics] = useState<AdminPlatformAnalyticsDto | null>(null);
  const [impactReports, setImpactReports] = useState<AdminImpactReportItemDto[]>([]);
  const [impactCounts, setImpactCounts] = useState<{
    all: number;
    reported: number;
    changes_requested: number;
    verified: number;
    rejected: number;
  } | null>(null);
  const [impactNoteDrafts, setImpactNoteDrafts] = useState<Record<string, string>>({});
  const [impactBusyId, setImpactBusyId] = useState<string | null>(null);
  const [openImpactHistoryId, setOpenImpactHistoryId] = useState<string | null>(null);
  const impactReqSeqRef = useRef(0);
  const [feedbackList, setFeedbackList] = useState<AdminFeedbackItemDto[]>([]);
  const [feedbackCounts, setFeedbackCounts] = useState<{
    all: number;
    pending_moderation: number;
    published: number;
    flagged: number;
    hidden: number;
    rejected: number;
  } | null>(null);
  const [feedbackNoteDrafts, setFeedbackNoteDrafts] = useState<Record<string, string>>({});
  const [feedbackBusyId, setFeedbackBusyId] = useState<string | null>(null);
  const [openFeedbackHistoryId, setOpenFeedbackHistoryId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [eventId, setEventId] = useState('');
  const [impactFilter, setImpactFilter] = useState<ImpactVerificationStatusDto | ''>('');
  const [feedbackFilter, setFeedbackFilter] = useState<FeedbackModerationStatusDto | ''>('');

  const load = useCallback(async () => {
    const seq = ++impactReqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [aRes, rRes, fRes] = await Promise.all([
        fetchAdminPlatformAnalyticsApi(token, {
          from: from || undefined,
          to: to || undefined,
          category: category || undefined,
          status: status || undefined,
          eventId: eventId || undefined,
        }),
        fetchAdminImpactReportsApi(token, impactFilter),
        fetchAdminFeedbackApi(token, feedbackFilter),
      ]);
      if (seq !== impactReqSeqRef.current) return;
      setAnalytics(aRes.analytics);
      const strictFiltered = impactFilter
        ? rRes.reports.filter((item) => item.verificationStatus === impactFilter)
        : rRes.reports;
      setImpactReports(strictFiltered);
      if (rRes.counts) setImpactCounts(rRes.counts);
      setFeedbackList(fRes.feedback);
      if (fRes.counts) setFeedbackCounts(fRes.counts);
    } catch (err) {
      if (seq !== impactReqSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not load platform analytics.');
    } finally {
      if (seq === impactReqSeqRef.current) setLoading(false);
    }
  }, [token, from, to, category, status, eventId, impactFilter, feedbackFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleExport(format: 'csv' | 'pdf') {
    setError(null);
    try {
      const res = await downloadAdminPlatformImpactReportApi(token, format, {
        from: from || undefined,
        to: to || undefined,
        category: category || undefined,
        status: status || undefined,
      });
      triggerCertificateBlobDownload(res.blob, res.filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Platform report download failed.');
    }
  }

  async function handleVerifyImpact(
    reportId: string,
    nextStatus: ImpactVerificationStatusDto
  ) {
    const note = (impactNoteDrafts[reportId] || '').trim();
    if ((nextStatus === 'rejected' || nextStatus === 'changes_requested') && note.length < 5) {
      setError(
        'Provide a clear reviewer reason (at least 5 characters) before rejecting or requesting changes.'
      );
      return;
    }
    setError(null);
    setActionMsg(null);
    setImpactBusyId(reportId);
    try {
      const res = await verifyAdminImpactReportApi(token, reportId, {
        verificationStatus: nextStatus,
        verificationNote: note || undefined,
      });
      setActionMsg(res.message);
      setImpactNoteDrafts((prev) => {
        const next = {...prev};
        delete next[reportId];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impact verification update failed.');
    } finally {
      setImpactBusyId(null);
    }
  }

  async function handleModerate(
    feedbackId: string,
    moderationStatus: FeedbackModerationStatusDto
  ) {
    const note = (feedbackNoteDrafts[feedbackId] || '').trim();
    if (
      (moderationStatus === 'flagged' ||
        moderationStatus === 'hidden' ||
        moderationStatus === 'rejected') &&
      note.length < 5
    ) {
      setError(
        'Provide a moderation reason (at least 5 characters) before flagging, hiding, or rejecting feedback.'
      );
      return;
    }
    setError(null);
    setActionMsg(null);
    setFeedbackBusyId(feedbackId);
    try {
      const res = await moderateAdminFeedbackApi(token, feedbackId, {
        moderationStatus,
        moderationNote: note || undefined,
      });
      setActionMsg(res.message);
      setFeedbackNoteDrafts((prev) => {
        const next = {...prev};
        delete next[feedbackId];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Feedback moderation failed.');
    } finally {
      setFeedbackBusyId(null);
    }
  }

  const categoryOptions = analytics ? Object.keys(analytics.events.byCategory) : [];

  return (
    <section className="space-y-6 pt-4 border-t border-border-subtle">
      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ink-primary">
              Platform Analytics, Impact Verification & Feedback Moderation
            </h2>
            <p className="text-xs text-ink-secondary mt-0.5">
              Comprehensive view across verified users, NGOs, events, attendance, hours, certificates, credits, reported vs verified impact, and volunteer feedback moderation.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void handleExport('csv')} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-canvas cursor-pointer">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button type="button" onClick={() => void handleExport('pdf')} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] cursor-pointer">
              <Download className="w-3.5 h-3.5" /> PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">From</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">To</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">Category</label>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs">
              <option value="">All</option>
              {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">Event Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs">
              <option value="">All</option>
              {['draft', 'published', 'ongoing', 'completed', 'cancelled'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">Event</label>
            <select value={eventId} onChange={(e) => setEventId(e.target.value)} className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs max-w-[180px]">
              <option value="">All Events</option>
              {(analytics?.events.options || []).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {error && <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">{error}</div>}
      {actionMsg && <div role="status" className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs text-[#166534]">{actionMsg}</div>}

      {loading && !analytics ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
          Loading platform analytics...
        </div>
      ) : analytics ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <KpiCard label="Total Students" value={analytics.users.totalStudents} hint={`${analytics.users.activeUsers} active accounts`} />
            <KpiCard label="NGO Verification" value={analytics.users.ngoApproved} hint={`${analytics.users.ngoPending} pending · ${analytics.users.ngoRejected} rejected`} tone="sage" />
            <KpiCard label="Verified Hours" value={`${analytics.attendance.verifiedHours}h`} hint={`${analytics.attendance.verifiedAttendance} attended · ${analytics.attendance.noShows} no-shows`} tone="slate" />
            <KpiCard label="Certs & Credits" value={analytics.impact.issuedCertificates} hint={`${analytics.impact.netCredits} net credits issued`} />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <KpiCard label="Events Tracked" value={analytics.events.total} hint={`${analytics.applications.total} total registrations`} />
            <KpiCard label="Attendance Rate" value={`${analytics.attendance.attendancePercentage}%`} />
            <KpiCard label="Reported Beneficiaries" value={analytics.impact.reportedBeneficiaries} hint={`${analytics.impact.pendingImpactReports} pending review`} tone="amber" />
            <KpiCard label="Verified Beneficiaries" value={analytics.impact.verifiedBeneficiaries} hint={`${analytics.impact.verifiedImpactReports} admin verified`} tone="sage" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <MiniColumnTrendChart
              title="Monthly Platform Growth (Verified Hours)"
              items={analytics.monthlyGrowth.map((m) => ({
                label: m.month.slice(2),
                value: m.verifiedHours,
                secondary: `${m.users} users, ${m.events} events`,
              }))}
              unit="h"
            />
            <HorizontalBarChart
              title="Events by Category"
              items={Object.entries(analytics.events.byCategory).map(([label, value]) => ({label, value}))}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <HorizontalBarChart
              title="Events by Status"
              items={Object.entries(analytics.events.byStatus).map(([label, value]) => ({label, value}))}
              barColor="#334155"
            />
            <HorizontalBarChart
              title="Applications Breakdown"
              items={[
                {label: 'Accepted', value: analytics.applications.accepted},
                {label: 'Pending', value: analytics.applications.pending},
                {label: 'Waitlisted', value: analytics.applications.waitlisted},
                {label: 'Withdrawn', value: analytics.applications.withdrawn},
                {label: 'Rejected', value: analytics.applications.rejected},
              ]}
              barColor="#2F5C3D"
            />
          </div>
        </>
      ) : null}

      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-sage" />
              Social Impact Report Verification Queue
            </h3>
            <p className="text-[11px] text-ink-secondary mt-0.5">
              Distinguishes organizer-reported submissions from independent admin verification and rejected records.
            </p>
          </div>
          <select
            aria-label="Filter impact reports by status"
            value={impactFilter}
            onChange={(e) => setImpactFilter(e.target.value as ImpactVerificationStatusDto | '')}
            className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-ink-primary"
          >
            <option value="">All Statuses{impactCounts ? ` (${impactCounts.all})` : ''}</option>
            <option value="reported">Organizer Reported — Pending Review{impactCounts ? ` (${impactCounts.reported})` : ''}</option>
            <option value="changes_requested">Changes Requested{impactCounts ? ` (${impactCounts.changes_requested})` : ''}</option>
            <option value="verified">Independently Admin Verified{impactCounts ? ` (${impactCounts.verified})` : ''}</option>
            <option value="rejected">Rejected{impactCounts ? ` (${impactCounts.rejected})` : ''}</option>
          </select>
        </div>
        {impactReports.length === 0 ? (
          <p className="text-xs text-ink-secondary">No impact reports match this status filter.</p>
        ) : (
          <div className="space-y-3">
            {impactReports.map((r) => {
              const isReported = r.verificationStatus === 'reported';
              const isChangesRequested = r.verificationStatus === 'changes_requested';
              const isVerified = r.verificationStatus === 'verified';
              const isRejected = r.verificationStatus === 'rejected';
              const isBusy = impactBusyId === r.id;
              const historyOpen = openImpactHistoryId === r.id;
              const hasHistory =
                (r.revisionHistory && r.revisionHistory.length > 0) ||
                (r.reviewHistory && r.reviewHistory.length > 0);
              return (
                <div key={r.id} className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink-primary">{r.eventTitle}</span>
                        <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] font-mono text-ink-secondary">
                          v{r.version || 1}
                        </span>
                      </div>
                      <div className="text-[11px] text-ink-secondary mt-0.5">
                        {r.ngoName}
                        {r.ngoPlatformId ? (
                          <span className="font-mono text-ink-primary"> ({r.ngoPlatformId})</span>
                        ) : null}{' '}
                        · {r.category} · Verified attendance: {r.verifiedVolunteers} volunteers ({r.verifiedHours}h) · Claimed beneficiaries:{' '}
                        <strong className="tabular-nums text-ink-primary">{r.beneficiariesReached}</strong>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded-full border whitespace-nowrap shrink-0 ${
                        isVerified
                          ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                          : isRejected
                            ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                            : isChangesRequested
                              ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'border-[#FDE68A] bg-[#FEFCE8] text-[#854D0E]'
                      }`}
                    >
                      {isVerified
                        ? 'Admin Verified'
                        : isRejected
                          ? 'Rejected'
                          : isChangesRequested
                            ? 'Changes Requested'
                            : 'Organizer Reported · Pending'}
                    </span>
                  </div>
                  <p className="text-ink-secondary leading-relaxed">{r.activitiesSummary}</p>
                  {r.evidenceNotes && (
                    <p className="text-[11px] text-ink-secondary">
                      <strong className="text-ink-primary">Evidence notes:</strong> {r.evidenceNotes}
                    </p>
                  )}
                  {r.evidenceUrls && r.evidenceUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      {r.evidenceUrls.map((url, idx) => (
                        <a
                          key={`${r.id}-ev-${idx}`}
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sage underline"
                        >
                          Evidence link {idx + 1}
                        </a>
                      ))}
                    </div>
                  )}
                  {r.verificationNote && (
                    <p className="text-[11px] text-ink-secondary bg-surface border border-border-subtle rounded-md px-2.5 py-1.5">
                      <strong className="text-ink-primary">Reviewer note:</strong> {r.verificationNote}
                      {r.verifiedAt ? ` · ${new Date(r.verifiedAt).toLocaleString()}` : ''}
                    </p>
                  )}

                  {hasHistory && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setOpenImpactHistoryId(historyOpen ? null : r.id)}
                        className="text-[11px] font-medium text-sage hover:underline cursor-pointer"
                      >
                        {historyOpen ? 'Hide revision & review history' : 'View revision & review history'}
                      </button>
                      {historyOpen && (
                        <div className="mt-2 space-y-2 rounded-lg border border-border-subtle bg-surface p-3 text-[11px]">
                          {r.reviewHistory && r.reviewHistory.length > 0 && (
                            <div className="space-y-1">
                              <div className="font-semibold text-ink-primary">Review Decisions</div>
                              {r.reviewHistory.map((h, i) => (
                                <div key={`rv-${i}`} className="text-ink-secondary">
                                  <span className="font-medium text-ink-primary">{h.fromStatus} → {h.toStatus}</span>
                                  {h.actorPlatformId ? ` (${h.actorPlatformId})` : ''}
                                  {h.note ? `: ${h.note}` : ''} · {new Date(h.at).toLocaleString()}
                                </div>
                              ))}
                            </div>
                          )}
                          {r.revisionHistory && r.revisionHistory.length > 0 && (
                            <div className="space-y-1 pt-1 border-t border-border-subtle">
                              <div className="font-semibold text-ink-primary">Previous Submissions</div>
                              {r.revisionHistory.map((rev, i) => (
                                <div key={`rev-${i}`} className="text-ink-secondary">
                                  v{rev.version} · Claimed {rev.beneficiariesReached} beneficiaries · {new Date(rev.savedAt).toLocaleString()}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {(isReported || isChangesRequested) && (
                    <div className="space-y-2 pt-2 border-t border-border-subtle">
                      <input
                        type="text"
                        maxLength={500}
                        placeholder="Reviewer note (required, min 5 chars, for Reject or Request Changes)..."
                        value={impactNoteDrafts[r.id] || ''}
                        onChange={(e) =>
                          setImpactNoteDrafts((prev) => ({...prev, [r.id]: e.target.value}))
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-surface border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVerifyImpact(r.id, 'verified')}
                          className="px-3 py-1.5 text-[11px] font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? 'Saving...' : 'Mark Independently Verified'}
                        </button>
                        {!isChangesRequested && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleVerifyImpact(r.id, 'changes_requested')}
                            className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 cursor-pointer"
                          >
                            Request Changes
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVerifyImpact(r.id, 'rejected')}
                          className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2] disabled:opacity-50 cursor-pointer"
                        >
                          Reject Report
                        </button>
                      </div>
                    </div>
                  )}

                  {isVerified && (
                    <div className="pt-1 border-t border-border-subtle text-[11px] text-[#166534] font-medium">
                      Independently verified{r.verifiedAt ? ` on ${new Date(r.verifiedAt).toLocaleDateString()}` : ''} — locked against contradictory changes.
                    </div>
                  )}

                  {isRejected && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border-subtle">
                      <span className="text-[11px] text-[#991B1B] font-medium">
                        Rejected{r.verifiedAt ? ` on ${new Date(r.verifiedAt).toLocaleDateString()}` : ''} — cannot be verified directly without reopening.
                      </span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleVerifyImpact(r.id, 'reported')}
                        className="px-3 py-1 text-[11px] font-medium rounded-lg border border-border-subtle bg-surface text-ink-primary hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
                      >
                        Reopen for Review
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-[#92400E]" />
              Volunteer Feedback Moderation
            </h3>
            <p className="text-[11px] text-ink-secondary mt-0.5">
              Volunteer identity stays hidden from NGOs. Original feedback is preserved with full moderation history.
            </p>
          </div>
          <select
            aria-label="Filter volunteer feedback by moderation status"
            value={feedbackFilter}
            onChange={(e) => setFeedbackFilter(e.target.value as FeedbackModerationStatusDto | '')}
            className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
          >
            <option value="">All Statuses{feedbackCounts ? ` (${feedbackCounts.all})` : ''}</option>
            <option value="pending_moderation">Pending Moderation{feedbackCounts ? ` (${feedbackCounts.pending_moderation})` : ''}</option>
            <option value="published">Published{feedbackCounts ? ` (${feedbackCounts.published})` : ''}</option>
            <option value="flagged">Flagged{feedbackCounts ? ` (${feedbackCounts.flagged})` : ''}</option>
            <option value="hidden">Hidden{feedbackCounts ? ` (${feedbackCounts.hidden})` : ''}</option>
            <option value="rejected">Rejected{feedbackCounts ? ` (${feedbackCounts.rejected})` : ''}</option>
          </select>
        </div>
        {feedbackList.length === 0 ? (
          <p className="text-xs text-ink-secondary">No feedback entries match this filter.</p>
        ) : (
          <div className="space-y-2.5">
            {feedbackList.map((fb) => {
              const fbBusy = feedbackBusyId === fb.id;
              const fbHistOpen = openFeedbackHistoryId === fb.id;
              const hasHist = Boolean(fb.moderationHistory && fb.moderationHistory.length > 0);
              return (
                <div key={fb.id} className="rounded-lg border border-border-subtle bg-canvas p-3.5 text-xs space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink-primary">{fb.eventTitle}</span>
                        <span className="tabular-nums text-[#92400E]">{fb.overallRating}/5</span>
                        <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 uppercase text-[10px] font-semibold text-ink-secondary">
                          {fb.moderationStatus.replace(/_/g, ' ')}
                        </span>
                      </div>
                      {(fb.ngoName || fb.ngoPlatformId) && (
                        <div className="text-[11px] text-ink-secondary">
                          {fb.ngoName || 'NGO'}
                          {fb.ngoPlatformId ? (
                            <span className="font-mono text-ink-primary"> ({fb.ngoPlatformId})</span>
                          ) : null}
                        </div>
                      )}
                    </div>
                    <span className="text-[10px] text-ink-secondary">
                      {new Date(fb.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {fb.comment && <p className="text-ink-secondary">{fb.comment}</p>}
                  {fb.moderationNote && (
                    <p className="text-[11px] text-ink-secondary bg-surface border border-border-subtle rounded px-2.5 py-1">
                      <strong className="text-ink-primary">Moderation note:</strong> {fb.moderationNote}
                    </p>
                  )}

                  {hasHist && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setOpenFeedbackHistoryId(fbHistOpen ? null : fb.id)}
                        className="text-[11px] font-medium text-sage hover:underline cursor-pointer"
                      >
                        {fbHistOpen ? 'Hide moderation history' : 'View moderation history'}
                      </button>
                      {fbHistOpen && (
                        <div className="mt-1.5 space-y-1 rounded border border-border-subtle bg-surface p-2.5 text-[11px]">
                          {(fb.moderationHistory || []).map((h, i) => (
                            <div key={`fh-${i}`} className="text-ink-secondary">
                              <span className="font-medium text-ink-primary">
                                {h.fromStatus.replace(/_/g, ' ')} → {h.toStatus.replace(/_/g, ' ')}
                              </span>
                              {h.actorPlatformId ? ` (${h.actorPlatformId})` : ''}
                              {h.note ? `: ${h.note}` : ''} · {new Date(h.at).toLocaleString()}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border-subtle">
                    <input
                      type="text"
                      maxLength={400}
                      placeholder="Moderation reason (required, min 5 chars, for Flag / Hide / Reject)..."
                      value={feedbackNoteDrafts[fb.id] || ''}
                      onChange={(e) =>
                        setFeedbackNoteDrafts((prev) => ({...prev, [fb.id]: e.target.value}))
                      }
                      className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-surface border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {fb.moderationStatus !== 'published' && (
                        <button
                          type="button"
                          disabled={fbBusy}
                          onClick={() => void handleModerate(fb.id, 'published')}
                          className="px-2.5 py-1 text-[11px] rounded border border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] cursor-pointer disabled:opacity-50"
                        >
                          {fb.moderationStatus === 'hidden' ? 'Restore' : 'Publish'}
                        </button>
                      )}
                      {fb.moderationStatus !== 'flagged' && (
                        <button
                          type="button"
                          disabled={fbBusy}
                          onClick={() => void handleModerate(fb.id, 'flagged')}
                          className="px-2.5 py-1 text-[11px] rounded border border-[#FDE68A] bg-[#FEFCE8] text-[#854D0E] cursor-pointer disabled:opacity-50"
                        >
                          Flag
                        </button>
                      )}
                      {fb.moderationStatus !== 'hidden' && (
                        <button
                          type="button"
                          disabled={fbBusy}
                          onClick={() => void handleModerate(fb.id, 'hidden')}
                          className="px-2.5 py-1 text-[11px] rounded border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] cursor-pointer disabled:opacity-50"
                        >
                          Hide
                        </button>
                      )}
                      {fb.moderationStatus !== 'rejected' && (
                        <button
                          type="button"
                          disabled={fbBusy}
                          onClick={() => void handleModerate(fb.id, 'rejected')}
                          className="px-2.5 py-1 text-[11px] rounded border border-border-subtle bg-surface text-ink-primary cursor-pointer disabled:opacity-50"
                        >
                          Reject
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export function AdminQrOversightPanel({token}: {token: string | null}) {
  const [data, setData] = useState<AdminQrOversightResponse | null>(null);
  const [dayKey, setDayKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminQrOversightApi(token, {
        dayKey: dayKey.trim() || undefined,
        limit: 50,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load QR oversight records.');
    } finally {
      setLoading(false);
    }
  }, [token, dayKey]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-ink-primary flex items-center gap-2">
            <QrCode className="w-4 h-4 text-sage" />
            Event-Day QR Attendance Oversight
          </h3>
          <p className="text-xs text-ink-secondary">
            Read-only audit of NGO-issued QR sessions, revocations, daily volunteer scans, and immutable QR logs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={dayKey}
            onChange={(e) => setDayKey(e.target.value)}
            aria-label="Filter QR oversight by event day"
            className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
          />
          {dayKey && (
            <button
              type="button"
              onClick={() => setDayKey('')}
              className="text-xs text-sage hover:underline cursor-pointer"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-border-subtle bg-canvas hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-ink-secondary">QR Sessions</div>
              <div className="text-lg font-semibold text-ink-primary tabular-nums">{data.summary.totalSessions}</div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-ink-secondary">Active</div>
              <div className="text-lg font-semibold text-[#166534] tabular-nums">{data.summary.activeSessions}</div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-ink-secondary">Revoked</div>
              <div className="text-lg font-semibold text-[#991B1B] tabular-nums">{data.summary.revokedSessions}</div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-ink-secondary">Daily Scans</div>
              <div className="text-lg font-semibold text-ink-primary tabular-nums">{data.summary.totalCheckIns}</div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-ink-secondary">Confirmed</div>
              <div className="text-lg font-semibold text-sage tabular-nums">{data.summary.confirmedCheckIns}</div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-ink-secondary">Audit Entries</div>
              <div className="text-lg font-semibold text-ink-primary tabular-nums">{data.summary.totalAuditEntries}</div>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase text-ink-secondary">
              Recent QR Sessions ({data.sessions.length})
            </h4>
            {data.sessions.length === 0 ? (
              <p className="text-xs text-ink-secondary">No QR sessions recorded for this filter.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-border-subtle text-ink-secondary">
                      <th className="py-2 pr-3">Event / NGO</th>
                      <th className="py-2 pr-3">Event Day</th>
                      <th className="py-2 pr-3">Purpose</th>
                      <th className="py-2 pr-3">Issued By</th>
                      <th className="py-2 pr-3">Scans</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sessions.map((s) => (
                      <tr key={s.id} className="border-b border-border-subtle/60">
                        <td className="py-2 pr-3">
                          <div className="font-medium text-ink-primary">{s.eventTitle}</div>
                          <div className="text-[10px] text-ink-secondary">{s.organizationName}</div>
                        </td>
                        <td className="py-2 pr-3 tabular-nums whitespace-nowrap">
                          Day {s.eventDayNumber} · {s.eventDayKey}
                        </td>
                        <td className="py-2 pr-3 uppercase text-[10px] font-semibold">
                          {s.purpose.replace('_', ' ')}
                        </td>
                        <td className="py-2 pr-3 text-ink-secondary">
                          {s.issuedByEmail || '—'}
                          {s.revocationReason ? (
                            <div className="text-[10px] text-[#991B1B]">
                              Revoked: {s.revocationReason}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 tabular-nums">{s.usedCount}</td>
                        <td className="py-2 uppercase text-[10px] font-semibold">{s.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase text-ink-secondary">
              Daily Volunteer Attendance ({data.checkIns.length})
            </h4>
            {data.checkIns.length === 0 ? (
              <p className="text-xs text-ink-secondary">No QR check-ins recorded for this filter.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-border-subtle text-ink-secondary">
                      <th className="py-2 pr-3">Volunteer</th>
                      <th className="py-2 pr-3">Event</th>
                      <th className="py-2 pr-3">Event Day</th>
                      <th className="py-2 pr-3">Hours</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.checkIns.map((c) => (
                      <tr key={c.id} className="border-b border-border-subtle/60">
                        <td className="py-2 pr-3">
                          <div className="font-medium text-ink-primary">{c.studentName}</div>
                          <div className="text-[10px] text-ink-secondary">{c.studentEmail}</div>
                        </td>
                        <td className="py-2 pr-3">{c.eventTitle}</td>
                        <td className="py-2 pr-3 tabular-nums whitespace-nowrap">
                          Day {c.eventDayNumber} · {c.eventDayKey}
                        </td>
                        <td className="py-2 pr-3 tabular-nums">{c.calculatedHours}h</td>
                        <td className="py-2 uppercase text-[10px] font-semibold">{c.status.replace('_', ' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
