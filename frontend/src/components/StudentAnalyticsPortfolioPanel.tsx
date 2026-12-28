import React, {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Award, CheckCircle2, Copy, ExternalLink, QrCode, RefreshCw, Share2, Star} from 'lucide-react';
import {
  fetchStudentAnalyticsApi,
  fetchStudentFeedbackApi,
  fetchStudentPortfolioSettingsApi,
  fetchStudentQrCheckInsApi,
  scanStudentQrCodeApi,
  submitStudentFeedbackApi,
  updateStudentPortfolioSettingsApi,
  type StudentAnalyticsDto,
  type StudentFeedbackItemDto,
  type StudentPortfolioSettingsDto,
  type StudentQrCheckInItemDto,
} from '../services/api';
import {HorizontalBarChart, KpiCard, MiniColumnTrendChart} from './AnalyticsCharts';

const TIER_STYLES: Record<string, string> = {
  bronze: 'border-[#E6C9A8] bg-[#FDF6EE] text-[#8A4B14]',
  silver: 'border-[#CBD5E1] bg-[#F1F5F9] text-[#334155]',
  gold: 'border-[#FDE68A] bg-[#FEFCE8] text-[#854D0E]',
  platinum: 'border-[#C7D2FE] bg-[#EEF2FF] text-[#3730A3]',
};

export function StudentAnalyticsSection({token}: {token: string | null}) {
  const [data, setData] = useState<StudentAnalyticsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [category, setCategory] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentAnalyticsApi(token, {
        from: from || undefined,
        to: to || undefined,
        category: category || undefined,
      });
      setData(res.analytics);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load volunteering analytics.');
    } finally {
      setLoading(false);
    }
  }, [token, from, to, category]);

  useEffect(() => {
    void load();
  }, [load]);

  const categories = data?.categoryBreakdown.map((c) => c.category) || [];

  return (
    <div className="space-y-6">
      <div className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-ink-primary">
            Personal Volunteering Analytics
          </h3>
          <p className="text-xs text-ink-secondary mt-0.5">
            Live breakdown of your applications, verified attendance, service hours, credits, certificates, and milestone badges.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">From</label>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">To</label>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-ink-secondary mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
            >
              <option value="">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted hover:bg-[#EAEAE5] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
          Loading your analytics...
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <KpiCard
              label="Verified Hours"
              value={`${data.attendance.verifiedHours}h`}
              hint={`${data.attendance.attendedVerified} verified events`}
              tone="sage"
            />
            <KpiCard
              label="Attendance Rate"
              value={`${data.attendance.attendancePercentage}%`}
              hint={`${data.attendance.attended} attended · ${data.attendance.missed} missed`}
            />
            <KpiCard
              label="Acceptance Rate"
              value={`${data.applications.acceptanceRate}%`}
              hint={`${data.applications.accepted} accepted of ${data.applications.submitted}`}
            />
            <KpiCard
              label="Credits & Badges"
              value={data.achievements.netCredits}
              hint={`${data.achievements.issuedCertificates} certs · ${data.achievements.badgesEarned} badges`}
              tone="slate"
            />
          </div>

          <div className="bg-surface border border-border-subtle rounded-xl p-5">
            <h4 className="text-sm font-semibold text-ink-primary mb-3">Application Status Breakdown</h4>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-center">
              {[
                ['Submitted', data.applications.submitted],
                ['Accepted', data.applications.accepted],
                ['Pending', data.applications.pending],
                ['Waitlisted', data.applications.waitlisted],
                ['Withdrawn', data.applications.withdrawn],
                ['Rejected', data.applications.rejected],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <div className="text-[11px] text-ink-secondary">{label}</div>
                  <div className="text-lg font-semibold tabular-nums text-ink-primary mt-0.5">{val}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <MiniColumnTrendChart
              title="Monthly Verified Hours"
              items={data.monthlyTrends.map((m) => ({
                label: m.month.slice(2),
                value: m.hours,
                secondary: `${m.events} events, ${m.applications} apps`,
              }))}
              unit="h"
            />
            <HorizontalBarChart
              title="Activity by Category (Verified Hours)"
              items={data.categoryBreakdown.map((c) => ({
                label: c.category,
                value: c.hours,
                subLabel: `${c.events} events · ${c.applications} apps`,
              }))}
            />
          </div>

          {data.yearlyTrends.length > 0 && (
            <MiniColumnTrendChart
              title="Yearly Verified Hours"
              items={data.yearlyTrends.map((y) => ({
                label: y.year,
                value: y.hours,
                secondary: `${y.events} events`,
              }))}
              unit="h"
              barColor="#334155"
            />
          )}

          <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-sage" />
                <h4 className="text-sm font-semibold text-ink-primary">
                  Verified Milestone Badges & Progress
                </h4>
              </div>
              <span className="text-xs text-ink-secondary tabular-nums">
                {data.achievements.badgesEarned} / {data.achievements.badgeProgress.length} earned
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.achievements.badgeProgress.map((b) => (
                <div
                  key={b.code}
                  className={`rounded-lg border p-3.5 space-y-2 ${
                    b.earned
                      ? TIER_STYLES[b.tier] || 'border-[#BBF7D0] bg-[#F0FDF4]'
                      : 'border-border-subtle bg-canvas'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold">{b.label}</div>
                      <div className="text-[11px] opacity-80 mt-0.5">{b.description}</div>
                    </div>
                    {b.earned && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-black/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-sage"
                        style={{width: `${b.percent}%`}}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] tabular-nums opacity-80">
                      <span>{b.tier.toUpperCase()}</span>
                      <span>
                        {b.current} / {b.target}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function StudentPortfolioSection({token}: {token: string | null}) {
  const [settings, setSettings] = useState<StudentPortfolioSettingsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [portfolioPublic, setPortfolioPublic] = useState(false);
  const [portfolioSlug, setPortfolioSlug] = useState('');
  const [portfolioHeadline, setPortfolioHeadline] = useState('');
  const [showSkills, setShowSkills] = useState(true);
  const [showCertificates, setShowCertificates] = useState(true);
  const [showEvents, setShowEvents] = useState(true);
  const [showBadges, setShowBadges] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentPortfolioSettingsApi(token);
      setSettings(res.portfolio);
      setPortfolioPublic(res.portfolio.portfolioPublic);
      setPortfolioSlug(res.portfolio.portfolioSlug);
      setPortfolioHeadline(res.portfolio.portfolioHeadline);
      setShowSkills(res.portfolio.portfolioShowSkills);
      setShowCertificates(res.portfolio.portfolioShowCertificates);
      setShowEvents(res.portfolio.portfolioShowEvents);
      setShowBadges(res.portfolio.portfolioShowBadges);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load portfolio settings.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await updateStudentPortfolioSettingsApi(token, {
        portfolioPublic,
        portfolioSlug,
        portfolioHeadline,
        portfolioShowSkills: showSkills,
        portfolioShowCertificates: showCertificates,
        portfolioShowEvents: showEvents,
        portfolioShowBadges: showBadges,
      });
      setMessage(res.message);
      if (res.portfolio.portfolioSlug !== undefined) {
        setPortfolioSlug(res.portfolio.portfolioSlug);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save portfolio settings.');
    } finally {
      setSaving(false);
    }
  }

  const shareUrl =
    portfolioPublic && portfolioSlug && typeof window !== 'undefined'
      ? `${window.location.origin}/portfolio/${portfolioSlug}`
      : '';

  async function handleCopy() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  if (loading && !settings) {
    return (
      <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
        Loading portfolio settings...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-ink-primary flex items-center gap-2">
              <Share2 className="w-4 h-4 text-sage" />
              Shareable Volunteer Portfolio
            </h3>
            <p className="text-xs text-ink-secondary mt-1">
              Your portfolio is <strong>private by default</strong>. When enabled, only verified volunteering metrics and sections you toggle on are shown. Email, phone number, roll number, and verification documents are never exposed.
            </p>
          </div>
          {settings && (
            <div className="text-right text-xs text-ink-secondary tabular-nums">
              <div className="font-semibold text-ink-primary">{settings.metrics.verifiedHours} verified hrs</div>
              <div>{settings.metrics.verifiedEvents} verified events · {settings.badges.length} badges</div>
            </div>
          )}
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        {message && (
          <div role="status" className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs text-[#166534]">
            {message}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <label className="flex items-center gap-3 p-3.5 rounded-lg border border-border-subtle bg-canvas cursor-pointer">
            <input
              type="checkbox"
              checked={portfolioPublic}
              onChange={(e) => setPortfolioPublic(e.target.checked)}
              className="w-4 h-4 accent-[#4A7C59]"
            />
            <div>
              <div className="text-sm font-medium text-ink-primary">
                Make my volunteer portfolio publicly viewable via link
              </div>
              <div className="text-[11px] text-ink-secondary">
                When turned off, your portfolio URL returns private (404).
              </div>
            </div>
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-primary">
                Custom URL Slug
              </label>
              <input
                type="text"
                value={portfolioSlug}
                onChange={(e) => setPortfolioSlug(e.target.value)}
                placeholder="e.g. ananya-rao-volunteer"
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-primary">
                Headline (optional, max 140 chars)
              </label>
              <input
                type="text"
                maxLength={140}
                value={portfolioHeadline}
                onChange={(e) => setPortfolioHeadline(e.target.value)}
                placeholder="Computer Science Student · Community Health Volunteer"
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            {[
              ['Show Skills', showSkills, setShowSkills],
              ['Show Badges', showBadges, setShowBadges],
              ['Show Events', showEvents, setShowEvents],
              ['Show Certificates', showCertificates, setShowCertificates],
            ].map(([label, checked, setter]) => (
              <label
                key={String(label)}
                className="flex items-center gap-2 rounded-lg border border-border-subtle bg-canvas px-3 py-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                  className="accent-[#4A7C59]"
                />
                <span>{String(label)}</span>
              </label>
            ))}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Portfolio Settings'}
          </button>
        </form>

        {shareUrl && (
          <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[#166534] break-all">
              Shareable Link: <span className="font-mono font-medium">{shareUrl}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-[#86EFAC] bg-white text-[#166534] cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                {copied ? 'Copied' : 'Copy'}
              </button>
              <a
                href={`/portfolio/${encodeURIComponent(portfolioSlug)}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-[#166534] text-white"
              >
                <ExternalLink className="w-3 h-3" />
                Open
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function StudentQrCheckInSection({
  token,
  initialQrCode,
}: {
  token: string | null;
  initialQrCode?: string;
}) {
  const [qrCode, setQrCode] = useState(() => initialQrCode || '');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkIns, setCheckIns] = useState<StudentQrCheckInItemDto[]>([]);
  const [feedbacks, setFeedbacks] = useState<StudentFeedbackItemDto[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (initialQrCode && !qrCode) {
      setQrCode(initialQrCode);
    }
  }, [initialQrCode, qrCode]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [qrRes, fbRes] = await Promise.all([
        fetchStudentQrCheckInsApi(token),
        fetchStudentFeedbackApi(token),
      ]);
      setCheckIns(qrRes.checkIns);
      setFeedbacks(fbRes.feedback);
    } catch {
      // ignore initial error inside secondary history
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleScan(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setMessage(null);
    setError(null);
    try {
      const res = await scanStudentQrCodeApi(token, qrCode.trim());
      setMessage(res.message);
      setQrCode('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'QR attendance scan failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <QrCode className="w-4 h-4 text-sage" />
          <h3 className="text-base font-semibold text-ink-primary">
            QR Check-In &amp; Check-Out
          </h3>
        </div>
        <p className="text-xs text-ink-secondary">
          Scan today&apos;s organizer-issued event QR code with your phone camera or paste the attendance code below. Each event day requires its own check-in and check-out. Hours are calculated strictly server-side and verified by the organizer.
        </p>

        {initialQrCode && qrCode === initialQrCode && (
          <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-xs text-[#1E3A8A]">
            QR attendance code pre-filled from your scanned link. Review it and click <strong>Submit QR Code</strong> to confirm attendance for today.
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        {message && (
          <div role="status" className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs text-[#166534]">
            {message}
          </div>
        )}

        <form onSubmit={handleScan} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            required
            value={qrCode}
            onChange={(e) => setQrCode(e.target.value)}
            placeholder="Paste today's QR attendance code (VQ2....)"
            className="flex-1 rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-60 cursor-pointer shrink-0"
          >
            {submitting ? 'Verifying...' : 'Submit QR Code'}
          </button>
        </form>
      </div>

      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
        <h4 className="text-sm font-semibold text-ink-primary">My Daily QR Attendance Log</h4>
        {loading ? (
          <p className="text-xs text-ink-secondary">Loading...</p>
        ) : checkIns.length === 0 ? (
          <p className="text-xs text-ink-secondary">No QR check-ins recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-border-subtle text-ink-secondary">
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Event Day</th>
                  <th className="py-2 pr-3">Check-In</th>
                  <th className="py-2 pr-3">Check-Out</th>
                  <th className="py-2 pr-3">Hours</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {checkIns.map((row) => (
                  <tr key={row.id} className="border-b border-border-subtle/60">
                    <td className="py-2 pr-3 font-medium text-ink-primary">{row.eventTitle}</td>
                    <td className="py-2 pr-3 tabular-nums whitespace-nowrap text-ink-secondary">
                      Day {row.eventDayNumber} · {row.eventDayKey}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{new Date(row.checkInAt).toLocaleString()}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {row.checkOutAt ? new Date(row.checkOutAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{row.calculatedHours}h</td>
                    <td className="py-2 uppercase text-[10px] font-semibold text-sage">
                      {row.status.replace('_', ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {feedbacks.length > 0 && (
        <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
          <h4 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
            <Star className="w-4 h-4 text-[#D97706]" />
            My Submitted Feedback
          </h4>
          <div className="space-y-2.5">
            {feedbacks.map((fb) => (
              <div key={fb.id} className="rounded-lg border border-border-subtle bg-canvas p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{fb.eventTitle}</span>
                  <span className="tabular-nums font-medium text-[#92400E]">
                    {fb.overallRating.toFixed(1)} / 5
                  </span>
                </div>
                {fb.comment && <p className="text-ink-secondary">{fb.comment}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function StudentFeedbackModal({
  token,
  eventId,
  eventTitle,
  onClose,
  onSubmitted,
}: {
  token: string | null;
  eventId: string;
  eventTitle: string;
  onClose: () => void;
  onSubmitted: (msg: string) => void;
}) {
  const [organizationRating, setOrganizationRating] = useState(5);
  const [managementRating, setManagementRating] = useState(5);
  const [communicationRating, setCommunicationRating] = useState(5);
  const [safetyRating, setSafetyRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitStudentFeedbackApi(token, eventId, {
        organizationRating,
        managementRating,
        communicationRating,
        safetyRating,
        comment: comment.trim(),
      });
      onSubmitted(res.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit feedback.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-ink-primary">Event Feedback</h3>
          <p className="text-xs text-ink-secondary mt-0.5">{eventTitle}</p>
        </div>
        {error && (
          <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-3">
          {[
            ['Organization', organizationRating, setOrganizationRating],
            ['Management', managementRating, setManagementRating],
            ['Communication', communicationRating, setCommunicationRating],
            ['Safety', safetyRating, setSafetyRating],
          ].map(([label, val, setter]) => (
            <div key={String(label)} className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink-primary">{String(label)}</span>
              <select
                value={Number(val)}
                onChange={(e) => (setter as (n: number) => void)(Number(e.target.value))}
                className="rounded border border-border-subtle bg-canvas px-2 py-1 text-xs"
              >
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} / 5
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="space-y-1">
            <label className="block text-xs font-medium text-ink-primary">
              Optional Comment
            </label>
            <textarea
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Share what went well or could improve (shared anonymously with the NGO)."
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs rounded-lg border border-border-subtle bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit Feedback'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
