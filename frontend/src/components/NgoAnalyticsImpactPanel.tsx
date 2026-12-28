import React, {useCallback, useEffect, useState, type FormEvent} from 'react';
import QRCode from 'qrcode';
import {CheckCircle2, Copy, Download, QrCode, RefreshCw, ShieldCheck, Star} from 'lucide-react';
import {
  confirmNgoQrCheckInApi,
  createNgoQrSessionApi,
  downloadNgoAnalyticsReportApi,
  downloadNgoImpactReportApi,
  fetchNgoAnalyticsApi,
  fetchNgoEventFeedbackApi,
  fetchNgoImpactReportApi,
  fetchNgoQrSessionsApi,
  revokeNgoQrSessionApi,
  triggerCertificateBlobDownload,
  upsertNgoImpactReportApi,
  type EventDto,
  type EventQrDaySummaryDto,
  type ImpactReportDto,
  type MeasurableOutcomeDto,
  type NgoAnalyticsDto,
  type NgoEventFeedbackResponse,
  type NgoQrCheckInItemDto,
  type NgoQrOverviewResponse,
  type QrSessionItemDto,
} from '../services/api';
import {
  FunnelChart,
  HorizontalBarChart,
  KpiCard,
  MiniColumnTrendChart,
  SplitRatioBar,
} from './AnalyticsCharts';

export function NgoAnalyticsSection({
  token,
  events,
}: {
  token: string | null;
  events: EventDto[];
}) {
  const [data, setData] = useState<NgoAnalyticsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [category, setCategory] = useState('');
  const [eventId, setEventId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchNgoAnalyticsApi(token, {
        from: from || undefined,
        to: to || undefined,
        category: category || undefined,
        eventId: eventId || undefined,
      });
      setData(res.analytics);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load NGO analytics.');
    } finally {
      setLoading(false);
    }
  }, [token, from, to, category, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleExport(format: 'csv' | 'pdf', scope: 'monthly' | 'yearly' | 'event') {
    const key = `${format}-${scope}`;
    setDownloading(key);
    setError(null);
    try {
      const res = await downloadNgoAnalyticsReportApi(token, {
        format,
        scope,
        from: from || undefined,
        to: to || undefined,
        category: category || undefined,
        eventId: eventId || undefined,
      });
      triggerCertificateBlobDownload(res.blob, res.filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report export failed.');
    } finally {
      setDownloading(null);
    }
  }

  const categories = Array.from(new Set(events.map((e) => e.category).filter(Boolean)));

  return (
    <div className="space-y-6">
      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">
              Organization Volunteer Analytics & Reports
            </h3>
            <p className="text-xs text-ink-secondary mt-0.5">
              Recruitment funnel, verified attendance, volunteer retention, aggregated feedback, decline insights, and downloadable reports.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['event', 'monthly', 'yearly'] as const).map((scope) => (
              <React.Fragment key={scope}>
                <button
                  type="button"
                  disabled={downloading !== null}
                  onClick={() => void handleExport('csv', scope)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-border-subtle bg-canvas hover:bg-surface-muted cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  {scope} CSV
                </button>
                <button
                  type="button"
                  disabled={downloading !== null}
                  onClick={() => void handleExport('pdf', scope)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] hover:bg-[#DCFCE7] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  {scope} PDF
                </button>
              </React.Fragment>
            ))}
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
              <option value="">All Categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">Event</label>
            <select value={eventId} onChange={(e) => setEventId(e.target.value)} className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs max-w-[200px]">
              <option value="">All Events</option>
              {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Apply
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
          Loading organization analytics...
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <KpiCard label="Fill Rate" value={`${data.recruitment.fillRate}%`} hint={`${data.recruitment.recruitedVolunteers} / ${data.recruitment.requiredVolunteers} seats`} tone="sage" />
            <KpiCard label="Attendance Rate" value={`${data.attendance.attendancePercentage}%`} hint={`${data.attendance.attended} attended · ${data.attendance.noShows} no-shows`} />
            <KpiCard label="Verified Hours" value={`${data.attendance.verifiedHours}h`} hint={`${data.attendance.attendedVerified} verified records`} tone="slate" />
            <KpiCard label="Avg Rating" value={data.feedback.totalReviews > 0 ? `${data.feedback.averageOverall}/5` : '—'} hint={`${data.feedback.totalReviews} anonymous reviews`} tone="amber" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <FunnelChart
              title="Volunteer Recruitment Funnel"
              stages={[
                {label: 'Required Seats', value: data.recruitment.requiredVolunteers, color: '#64748B'},
                {label: 'Applications Received', value: data.applications.total, color: '#4A7C59'},
                {label: 'Accepted / Recruited', value: data.applications.accepted, color: '#2F5C3D'},
                {label: 'Actually Attended', value: data.attendance.attended, color: '#166534'},
              ]}
            />
            <SplitRatioBar
              title="Returning vs First-Time Volunteers"
              leftLabel="Returning"
              leftValue={data.recruitment.returningVolunteers}
              rightLabel="First-Time"
              rightValue={data.recruitment.firstTimeVolunteers}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <MiniColumnTrendChart
              title="Monthly Verified Hours"
              items={data.monthlyTrends.map((m) => ({label: m.month.slice(2), value: m.hours, secondary: `${m.attended} attended`}))}
              unit="h"
            />
            <HorizontalBarChart
              title="Aggregated Invitation Decline Reasons (Privacy-Safe)"
              items={Object.entries(data.declineReasonCounts).map(([label, value]) => ({
                label: label.replace(/_/g, ' '),
                value,
              }))}
              barColor="#92400E"
              emptyText="No decline reasons recorded yet."
            />
          </div>

          <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-2">
            <h4 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-sage" />
              Social Impact Summary (Reported vs Independently Verified)
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-ink-secondary">Reports Submitted</div>
                <div className="text-lg font-semibold tabular-nums">{data.impactSummary.totalReports}</div>
              </div>
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-ink-secondary">Admin Verified</div>
                <div className="text-lg font-semibold tabular-nums text-[#2F5C3D]">{data.impactSummary.verifiedReports}</div>
              </div>
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-ink-secondary">Reported Beneficiaries</div>
                <div className="text-lg font-semibold tabular-nums text-[#92400E]">{data.impactSummary.reportedBeneficiaries}</div>
              </div>
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-ink-secondary">Verified Beneficiaries</div>
                <div className="text-lg font-semibold tabular-nums text-[#2F5C3D]">{data.impactSummary.verifiedBeneficiaries}</div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function qrStatusLabel(status: string): string {
  if (status === 'active') return 'Active';
  if (status === 'revoked') return 'Revoked';
  if (status === 'expired') return 'Expired';
  return 'Not Issued';
}

function qrStatusClass(status: string): string {
  if (status === 'active') return 'text-[#166534] bg-[#F0FDF4] border-[#BBF7D0]';
  if (status === 'revoked') return 'text-[#991B1B] bg-[#FEF2F2] border-[#FECACA]';
  if (status === 'expired') return 'text-[#92400E] bg-[#FEFCE8] border-[#FDE68A]';
  return 'text-ink-secondary bg-surface border-border-subtle';
}

export function NgoQrAttendanceSection({
  token,
  eventId,
}: {
  token: string | null;
  eventId: string;
}) {
  const [overview, setOverview] = useState<NgoQrOverviewResponse | null>(null);
  const [days, setDays] = useState<EventQrDaySummaryDto[]>([]);
  const [sessions, setSessions] = useState<QrSessionItemDto[]>([]);
  const [checkIns, setCheckIns] = useState<NgoQrCheckInItemDto[]>([]);
  const [selectedDayFilter, setSelectedDayFilter] = useState<string>('');
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const [activePurpose, setActivePurpose] = useState<'check_in' | 'check_out' | null>(null);
  const [activeDayLabel, setActiveDayLabel] = useState<string>('');
  const [activeExpiresAt, setActiveExpiresAt] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [ttlMinutes, setTtlMinutes] = useState(120);
  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const load = useCallback(
    async (dayFilter?: string) => {
      setLoading(true);
      try {
        const activeFilter = dayFilter !== undefined ? dayFilter : selectedDayFilter;
        const res = await fetchNgoQrSessionsApi(
          token,
          eventId,
          activeFilter || undefined
        );
        setOverview(res);
        setDays(res.days || []);
        setSessions(res.sessions || []);
        setCheckIns(res.checkIns || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load QR sessions.');
      } finally {
        setLoading(false);
      }
    },
    [token, eventId, selectedDayFilter]
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function handleGenerate(purpose: 'check_in' | 'check_out') {
    setError(null);
    setMessage(null);
    setGenerating(true);
    try {
      const res = await createNgoQrSessionApi(token, eventId, {purpose, ttlMinutes});
      const shareUrl = `${window.location.origin}/?qr=${encodeURIComponent(res.session.token)}`;
      setActiveToken(res.session.token);
      setActivePurpose(purpose);
      setActiveDayLabel(
        `Day ${res.session.eventDayNumber} of ${res.session.totalDays} · ${res.session.eventDayKey}`
      );
      setActiveExpiresAt(res.session.expiresAt);
      const url = await QRCode.toDataURL(shareUrl, {width: 240, margin: 2});
      setQrDataUrl(url);
      setMessage(res.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate QR code.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleRevokeSubmit(sessionId: string) {
    setError(null);
    setMessage(null);
    try {
      await revokeNgoQrSessionApi(token, sessionId, revokeReason.trim() || undefined);
      setMessage('QR session revoked and logged.');
      setRevokeTargetId(null);
      setRevokeReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke session.');
    }
  }

  async function handleConfirm(qrCheckInId: string) {
    setError(null);
    try {
      const res = await confirmNgoQrCheckInApi(token, qrCheckInId);
      setMessage(res.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm attendance.');
    }
  }

  const canGenerateToday = Boolean(overview?.eligibility?.canGenerateToday);
  const mobileScanLink = activeToken
    ? `${window.location.origin}/?qr=${encodeURIComponent(activeToken)}`
    : '';

  return (
    <div className="space-y-5">
      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-sage" />
              <h4 className="text-sm font-semibold text-ink-primary">
                Event-Day QR Check-In / Check-Out
              </h4>
            </div>
            {overview?.event && (
              <p className="text-xs text-ink-secondary">
                {overview.event.totalDays} day{overview.event.totalDays === 1 ? '' : 's'} ·{' '}
                {overview.event.eventTimezone} · Today: <strong className="text-ink-primary">{overview.event.todayKey}</strong>
                {overview.event.currentDayNumber
                  ? ` (Day ${overview.event.currentDayNumber} of ${overview.event.totalDays})`
                  : ''}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={ttlMinutes}
              onChange={(e) => setTtlMinutes(Number(e.target.value))}
              disabled={!canGenerateToday || generating}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs disabled:opacity-50"
            >
              <option value={30}>Valid 30 min</option>
              <option value={60}>Valid 1 hour</option>
              <option value={120}>Valid 2 hours</option>
              <option value={240}>Valid 4 hours</option>
              <option value={480}>Valid 8 hours (max end of day)</option>
            </select>
            <button
              type="button"
              disabled={!canGenerateToday || generating}
              onClick={() => void handleGenerate('check_in')}
              className="px-3 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              Generate Today&apos;s Attendance QR
            </button>
            <button
              type="button"
              disabled={!canGenerateToday || generating}
              onClick={() => void handleGenerate('check_out')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-canvas hover:bg-surface-muted disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              Generate Today&apos;s Check-Out QR
            </button>
          </div>
        </div>

        {overview?.eligibility && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs ${
              canGenerateToday
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                : 'border-[#FDE68A] bg-[#FEFCE8] text-[#854D0E]'
            }`}
          >
            {overview.eligibility.reason}
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        {message && (
          <div role="status" className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-2.5 text-xs text-[#166534]">
            {message}
          </div>
        )}

        {qrDataUrl && activeToken && (
          <div className="rounded-lg border border-border-subtle bg-canvas p-4 flex flex-col sm:flex-row items-center gap-5">
            <img
              src={qrDataUrl}
              alt={`Event ${activePurpose} QR code for ${activeDayLabel}`}
              className="w-44 h-44 rounded-lg border border-border-subtle bg-white p-2"
            />
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase text-sage">
                  Active {activePurpose === 'check_in' ? 'Check-In' : 'Check-Out'} Code
                </span>
                <span className="text-[11px] font-medium text-ink-secondary">
                  {activeDayLabel}
                </span>
              </div>
              {activeExpiresAt && (
                <div className="text-[11px] text-ink-secondary">
                  Expires strictly at {new Date(activeExpiresAt).toLocaleString()} (same day only).
                </div>
              )}
              <div className="font-mono text-[11px] bg-surface border border-border-subtle rounded p-2 break-all text-ink-primary">
                {activeToken}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(activeToken);
                    setCopied('code');
                    setTimeout(() => setCopied(null), 1500);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-border-subtle bg-surface hover:bg-surface-muted cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {copied === 'code' ? 'Copied Code' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(mobileScanLink);
                    setCopied('link');
                    setTimeout(() => setCopied(null), 1500);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-border-subtle bg-surface hover:bg-surface-muted cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {copied === 'link' ? 'Copied Link' : 'Copy Mobile Link'}
                </button>
              </div>
            </div>
          </div>
        )}

        {days.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-xs font-medium text-ink-secondary">
                Day-by-Day Attendance &amp; QR Status
              </div>
              {selectedDayFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDayFilter('');
                    void load('');
                  }}
                  className="text-[11px] text-sage hover:underline cursor-pointer"
                >
                  Show All Days
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {days.map((d) => {
                const isSelected = selectedDayFilter === d.dateKey;
                return (
                  <button
                    key={d.dateKey}
                    type="button"
                    onClick={() => {
                      const next = isSelected ? '' : d.dateKey;
                      setSelectedDayFilter(next);
                      void load(next);
                    }}
                    className={`text-left rounded-lg border p-3 space-y-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-sage bg-sage/5'
                        : 'border-border-subtle bg-canvas hover:border-sage/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink-primary">
                        {d.label}
                      </span>
                      {d.isToday && (
                        <span className="text-[10px] font-semibold uppercase text-sage">
                          Today
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-medium">
                      <span className={`px-1.5 py-0.5 rounded border ${qrStatusClass(d.checkInStatus)}`}>
                        In: {qrStatusLabel(d.checkInStatus)}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded border ${qrStatusClass(d.checkOutStatus)}`}>
                        Out: {qrStatusLabel(d.checkOutStatus)}
                      </span>
                    </div>
                    <div className="text-[11px] text-ink-secondary tabular-nums">
                      {d.checkInCount} checked in · {d.confirmedCount} confirmed · {d.totalHours}h
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {sessions.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-ink-secondary">
              QR Issuance &amp; Revocation History
            </div>
            <div className="space-y-1.5">
              {sessions.slice(0, 12).map((s) => (
                <div
                  key={s.id}
                  className="text-xs rounded-lg border border-border-subtle bg-canvas px-3 py-2 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-ink-primary">
                      <strong className="uppercase">{s.purpose.replace('_', ' ')}</strong> · Day {s.eventDayNumber} ({s.eventDayKey}) · {s.usedCount} scans · expires {new Date(s.expiresAt).toLocaleString()}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${qrStatusClass(s.status)}`}>
                        {qrStatusLabel(s.status)}
                      </span>
                      {s.isActive && revokeTargetId !== s.id && (
                        <button
                          type="button"
                          onClick={() => {
                            setRevokeTargetId(s.id);
                            setRevokeReason('');
                          }}
                          className="text-[11px] font-medium text-[#991B1B] hover:underline cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-ink-secondary">
                    Issued by {s.issuedByEmail || 'Organizer'}
                    {s.replacedSessionId ? ' · Reissued (replaced prior session)' : ''}
                    {s.revokedAt ? ` · Revoked ${new Date(s.revokedAt).toLocaleString()}` : ''}
                    {s.revokedByEmail ? ` by ${s.revokedByEmail}` : ''}
                    {s.revocationReason ? ` — "${s.revocationReason}"` : ''}
                  </div>
                  {revokeTargetId === s.id && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={revokeReason}
                        onChange={(e) => setRevokeReason(e.target.value)}
                        placeholder="Optional revocation reason (e.g. rotated at gate)"
                        className="flex-1 min-w-[200px] rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRevokeSubmit(s.id)}
                        className="px-2.5 py-1 text-[11px] font-medium text-white bg-[#991B1B] rounded hover:opacity-90 cursor-pointer"
                      >
                        Confirm Revoke
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRevokeTargetId(null);
                          setRevokeReason('');
                        }}
                        className="px-2 py-1 text-[11px] rounded border border-border-subtle bg-surface cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-ink-primary">
            Daily QR Attendance Records{selectedDayFilter ? ` — ${selectedDayFilter}` : ''}
          </h4>
          {selectedDayFilter && (
            <button
              type="button"
              onClick={() => {
                setSelectedDayFilter('');
                void load('');
              }}
              className="text-xs text-sage hover:underline cursor-pointer"
            >
              Clear Day Filter
            </button>
          )}
        </div>
        {loading ? (
          <p className="text-xs text-ink-secondary">Loading...</p>
        ) : checkIns.length === 0 ? (
          <p className="text-xs text-ink-secondary">
            No volunteers have scanned QR codes for {selectedDayFilter || 'this event'} yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-border-subtle text-ink-secondary">
                  <th className="py-2 pr-3">Volunteer</th>
                  <th className="py-2 pr-3">Event Day</th>
                  <th className="py-2 pr-3">Check-In</th>
                  <th className="py-2 pr-3">Check-Out</th>
                  <th className="py-2 pr-3">Hours</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {checkIns.map((row) => (
                  <tr key={row.id} className="border-b border-border-subtle/60">
                    <td className="py-2 pr-3">
                      <div className="font-medium text-ink-primary">{row.studentName}</div>
                      <div className="text-[10px] text-ink-secondary">{row.institution}</div>
                    </td>
                    <td className="py-2 pr-3 tabular-nums whitespace-nowrap text-ink-secondary">
                      Day {row.eventDayNumber} · {row.eventDayKey}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {new Date(row.checkInAt).toLocaleTimeString()}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {row.checkOutAt ? new Date(row.checkOutAt).toLocaleTimeString() : '—'}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{row.calculatedHours}h</td>
                    <td className="py-2">
                      {row.status === 'confirmed' ? (
                        <span className="inline-flex items-center gap-1 text-[#2F5C3D] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Confirmed
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleConfirm(row.id)}
                          className="px-2.5 py-1 text-[11px] font-medium text-white bg-sage rounded hover:bg-sage-hover cursor-pointer"
                        >
                          Verify &amp; Record
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function NgoImpactFeedbackSection({
  token,
  eventId,
}: {
  token: string | null;
  eventId: string;
}) {
  const [feedback, setFeedback] = useState<NgoEventFeedbackResponse | null>(null);
  const [report, setReport] = useState<ImpactReportDto | null>(null);
  const [verifiedPart, setVerifiedPart] = useState({verifiedVolunteers: 0, verifiedHours: 0});
  const [beneficiariesReached, setBeneficiariesReached] = useState(0);
  const [activitiesSummary, setActivitiesSummary] = useState('');
  const [evidenceNotes, setEvidenceNotes] = useState('');
  const [evidenceUrlsText, setEvidenceUrlsText] = useState('');
  const [outcomes, setOutcomes] = useState<MeasurableOutcomeDto[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [fbRes, impRes] = await Promise.all([
        fetchNgoEventFeedbackApi(token, eventId),
        fetchNgoImpactReportApi(token, eventId),
      ]);
      setFeedback(fbRes);
      setVerifiedPart(impRes.verifiedParticipation);
      if (impRes.report) {
        setReport(impRes.report);
        setBeneficiariesReached(impRes.report.beneficiariesReached);
        setActivitiesSummary(impRes.report.activitiesSummary);
        setEvidenceNotes(impRes.report.evidenceNotes || '');
        setEvidenceUrlsText((impRes.report.evidenceUrls || []).join('\n'));
        setOutcomes(impRes.report.measurableOutcomes || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load impact & feedback.');
    }
  }, [token, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const evidenceUrls = evidenceUrlsText
        .split('\n')
        .map((u) => u.trim())
        .filter(Boolean);
      const res = await upsertNgoImpactReportApi(token, eventId, {
        beneficiariesReached: Number(beneficiariesReached),
        activitiesSummary,
        measurableOutcomes: outcomes.filter((o) => o.metric.trim() && o.value.trim()),
        evidenceNotes,
        evidenceUrls,
      });
      setReport(res.report);
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save impact report.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDownload(format: 'pdf' | 'csv') {
    try {
      const res = await downloadNgoImpactReportApi(token, eventId, format);
      triggerCertificateBlobDownload(res.blob, res.filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-sage" />
              Event Social Impact Report
            </h4>
            <p className="text-xs text-ink-secondary mt-0.5">
              Verified participation ({verifiedPart.verifiedVolunteers} volunteers · {verifiedPart.verifiedHours}h) is pulled from verified attendance. Editing NGO outcomes resets verification to <strong>Reported</strong> for admin review.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                report?.verificationStatus === 'verified'
                  ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                  : report?.verificationStatus === 'rejected'
                    ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                    : 'border-[#FDE68A] bg-[#FEFCE8] text-[#854D0E]'
              }`}
            >
              {report ? report.verificationStatus : 'Not Submitted'}
            </span>
            <button type="button" onClick={() => void handleDownload('csv')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded border border-border-subtle bg-canvas cursor-pointer">
              <Download className="w-3 h-3" /> CSV
            </button>
            <button type="button" onClick={() => void handleDownload('pdf')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded border border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] cursor-pointer">
              <Download className="w-3 h-3" /> PDF
            </button>
          </div>
        </div>

        {error && <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#991B1B]">{error}</div>}
        {message && <div role="status" className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-2.5 text-xs text-[#166534]">{message}</div>}

        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-primary">Beneficiaries Reached</label>
              <input
                type="number"
                min={0}
                value={beneficiariesReached}
                onChange={(e) => setBeneficiariesReached(Number(e.target.value))}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-ink-primary">Activities Summary (min 10 chars)</label>
            <textarea
              required
              minLength={10}
              rows={3}
              value={activitiesSummary}
              onChange={(e) => setActivitiesSummary(e.target.value)}
              placeholder="Summarize activities conducted and measurable community impact."
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-ink-primary">Measurable Outcomes</label>
              <button
                type="button"
                onClick={() => setOutcomes((prev) => [...prev, {metric: '', value: '', unit: ''}])}
                className="text-[11px] font-medium text-sage hover:underline cursor-pointer"
              >
                + Add Metric
              </button>
            </div>
            {outcomes.map((o, idx) => (
              <div key={idx} className="grid grid-cols-3 gap-2">
                <input type="text" placeholder="Metric (e.g. Trees planted)" value={o.metric} onChange={(e) => setOutcomes((p) => p.map((item, i) => (i === idx ? {...item, metric: e.target.value} : item)))} className="rounded border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs" />
                <input type="text" placeholder="Value (e.g. 250)" value={o.value} onChange={(e) => setOutcomes((p) => p.map((item, i) => (i === idx ? {...item, value: e.target.value} : item)))} className="rounded border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs" />
                <input type="text" placeholder="Unit (e.g. saplings)" value={o.unit} onChange={(e) => setOutcomes((p) => p.map((item, i) => (i === idx ? {...item, unit: e.target.value} : item)))} className="rounded border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs" />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-primary">Supporting Evidence Notes</label>
              <textarea rows={2} value={evidenceNotes} onChange={(e) => setEvidenceNotes(e.target.value)} className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs" />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-primary">Evidence URLs (one https:// URL per line)</label>
              <textarea rows={2} value={evidenceUrlsText} onChange={(e) => setEvidenceUrlsText(e.target.value)} placeholder="https://..." className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-mono" />
            </div>
          </div>

          <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-60 cursor-pointer">
            {saving ? 'Saving...' : 'Save Impact Report'}
          </button>
        </form>
      </div>

      {feedback && (
        <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
              <Star className="w-4 h-4 text-[#D97706]" />
              Anonymized Volunteer Feedback
            </h4>
            <span className="text-xs tabular-nums text-ink-secondary">
              {feedback.summary.totalReviews} reviews · Overall {feedback.summary.averageOverall}/5
            </span>
          </div>
          {feedback.summary.totalReviews === 0 ? (
            <p className="text-xs text-ink-secondary">No published volunteer reviews yet for this event.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-center">
                {[
                  ['Organization', feedback.summary.averageOrganization],
                  ['Management', feedback.summary.averageManagement],
                  ['Communication', feedback.summary.averageCommunication],
                  ['Safety', feedback.summary.averageSafety],
                ].map(([label, val]) => (
                  <div key={String(label)} className="rounded-lg border border-border-subtle bg-canvas p-2.5">
                    <div className="text-[10px] text-ink-secondary">{label}</div>
                    <div className="font-semibold tabular-nums">{val} / 5</div>
                  </div>
                ))}
              </div>
              {feedback.comments.length > 0 && (
                <div className="space-y-2">
                  {feedback.comments.map((c) => (
                    <div key={c.id} className="rounded-lg border border-border-subtle bg-canvas p-3 text-xs space-y-1">
                      <div className="flex justify-between text-[11px] text-ink-secondary">
                        <span>Anonymous Volunteer</span>
                        <span className="tabular-nums font-medium">{c.overallRating}/5</span>
                      </div>
                      <p className="text-ink-primary">{c.comment}</p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
