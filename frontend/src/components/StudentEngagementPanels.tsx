import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  History,
  Mail,
  MapPin,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  acceptStudentWaitlistOfferApi,
  fetchStudentCertificatesApi,
  fetchStudentCreditsApi,
  fetchStudentEngagementHistoryApi,
  fetchStudentInvitationsApi,
  fetchStudentPreferencesApi,
  fetchStudentRecommendationsApi,
  fetchStudentRegistrationsApi,
  resetStudentPreferencesApi,
  respondToInvitationApi,
  updateStudentPreferencesApi,
  type DeclineReason,
  type InvitationResponseOption,
  type InvitationStatus,
  type NotificationFrequency,
  type PaginationDto,
  type RecommendedEventItemDto,
  type StudentEngagementHistoryResponse,
  type StudentInvitationItemDto,
  type StudentPreferencesDto,
  type VolunteeringMode,
} from '../services/api';
import {SectorInterestPicker} from './SectorInterestPicker';
import {
  EMPTY_TEACHING_PREFERENCES,
  TeachingPreferencesFields,
} from './TeachingPreferencesFields';
import {WeeklyAvailabilityEditor} from './WeeklyAvailabilityEditor';
import {
  EMPTY_WEEKLY_AVAILABILITY,
  validateWeeklyAvailabilityClient,
  type WeeklyAvailabilityDto,
} from '../utils/volunteerAvailability';
import {type TeachingPreferencesDto} from '../utils/volunteeringSectors';
import type {VolunteeringSector} from '../utils/volunteeringSectors';

const DECLINE_REASON_OPTIONS: Array<{value: DeclineReason; label: string}> = [
  {value: 'date_timing_conflict', label: 'Date / timing conflict'},
  {value: 'location_too_far', label: 'Location too far'},
  {value: 'not_interested_activity', label: 'Not interested in this activity'},
  {value: 'skills_mismatch', label: 'Skills mismatch'},
  {value: 'other', label: 'Other'},
];

const FREQUENCY_OPTIONS: Array<{
  value: NotificationFrequency;
  label: string;
  desc: string;
}> = [
  {value: 'immediate', label: 'Immediate', desc: 'Send eligible updates right away.'},
  {value: 'daily', label: 'Daily Digest', desc: 'Bundle promotional updates once per day.'},
  {value: 'weekly', label: 'Weekly Digest', desc: 'Bundle promotional updates once per week.'},
  {
    value: 'important_only',
    label: 'Important Only',
    desc: 'Only critical changes, decisions, and seat offers.',
  },
];

const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Singapore',
  'Australia/Sydney',
];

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

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function splitTags(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function statusBadgeTone(status: string): string {
  switch (status) {
    case 'yes':
    case 'approved':
    case 'completed':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'maybe':
    case 'waitlisted':
    case 'unanswered':
    case 'pending':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'no':
    case 'rejected':
    case 'expired':
    case 'cancelled':
      return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

// ============================================================================
// A. Recommended Events Section
// ============================================================================

export function RecommendedEventsSection({
  token,
  onOpenEventDetail,
  onBanner,
  onSessionExpired,
}: {
  token: string | null;
  onOpenEventDetail: (eventId: string) => void;
  onBanner: (banner: {type: 'success' | 'error'; text: string}) => void;
  onSessionExpired?: () => void;
}) {
  const [items, setItems] = useState<RecommendedEventItemDto[]>([]);
  const [pagination, setPagination] = useState<PaginationDto>({
    page: 1,
    limit: 6,
    total: 0,
    totalPages: 1,
  });
  const [page, setPage] = useState(1);
  const [minScore, setMinScore] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (opts?: {refresh?: boolean}) => {
      if (opts?.refresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchStudentRecommendationsApi(token, {
          page,
          limit: 6,
          minScore: minScore > 0 ? minScore : undefined,
          refresh: opts?.refresh,
        });
        setItems(res.recommendations);
        setPagination(res.pagination);
        if (opts?.refresh) {
          onBanner({type: 'success', text: 'Recommendations refreshed from your latest preferences.'});
        }
      } catch (err) {
        if ((err as {status?: number})?.status === 401) onSessionExpired?.();
        setError(err instanceof Error ? err.message : 'Unable to load recommended events.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, page, minScore, onBanner, onSessionExpired]
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-4">
      <div className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-ink-primary inline-flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-sage" />
            <span>Recommended Events</span>
          </h2>
          <p className="text-sm text-ink-secondary mt-0.5">
            Matched against your volunteering categories, skills, location, mode, and schedule.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-ink-secondary inline-flex items-center gap-1.5">
            <span>Min score</span>
            <select
              aria-label="Minimum match score"
              value={minScore}
              onChange={(e) => {
                setMinScore(Number(e.target.value));
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs bg-canvas border border-border-subtle rounded-lg text-ink-primary"
            >
              <option value={0}>Any</option>
              <option value={40}>40%+</option>
              <option value={60}>60%+</option>
              <option value={80}>80%+</option>
            </select>
          </label>
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void load({refresh: true})}
            className="px-3 py-2 text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Matches'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B] flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="underline text-xs font-medium cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-52 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-10 text-center space-y-2">
          <Sparkles className="w-8 h-8 text-ink-secondary mx-auto opacity-60" />
          <div className="text-base font-medium text-ink-primary">No matching events yet</div>
          <p className="text-sm text-ink-secondary max-w-md mx-auto">
            Update your volunteering categories, skills, or availability under Interests to improve event matching, or lower the minimum score filter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => {
            const ev = item.event;
            const scorePct = Math.max(0, Math.min(100, Math.round(item.score)));
            return (
              <article
                key={item._id}
                className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-mono uppercase tracking-wide text-sage font-semibold">
                        {ev.category}
                      </div>
                      <h3 className="text-base font-semibold text-ink-primary mt-0.5 leading-snug">
                        {ev.title}
                      </h3>
                      <div className="text-xs text-ink-secondary mt-0.5">
                        {ev.ngo?.organizationName || 'Verified NGO'}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-lg font-mono font-bold text-sage tabular-nums">
                        {scorePct}%
                      </div>
                      <div className="text-[10px] font-mono uppercase text-ink-secondary">
                        match
                      </div>
                    </div>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-surface-muted overflow-hidden" aria-hidden="true">
                    <div
                      className="h-full bg-sage rounded-full transition-all"
                      style={{width: `${scorePct}%`}}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs text-ink-secondary">
                    <div className="inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 shrink-0" />
                      <span>{formatDateShort(ev.startDate)}</span>
                    </div>
                    <div className="inline-flex items-center gap-1.5 truncate">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{ev.isRemote ? 'Remote / Online' : ev.location}</span>
                    </div>
                    <div>
                      <span className="font-mono text-ink-primary tabular-nums">{ev.spotsRemaining}</span>{' '}
                      seat{ev.spotsRemaining === 1 ? '' : 's'} left
                    </div>
                    <div className="truncate">
                      {ev.creditsOffered} cr ({ev.creditAwardMode === 'per_hour' ? 'per hr' : 'per event'})
                    </div>
                  </div>

                  {ev.requiredSkills && ev.requiredSkills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {ev.requiredSkills.slice(0, 5).map((skill) => (
                        <span
                          key={skill}
                          className="px-2 py-0.5 text-[11px] rounded bg-surface-muted border border-border-subtle text-ink-primary"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  )}

                  {item.matchReasons.length > 0 && (
                    <div className="p-3 rounded-lg bg-sage-tint/70 border border-[#CFE0D4] space-y-1">
                      <div className="text-[10px] font-mono uppercase tracking-wide font-semibold text-sage">
                        Why recommended
                      </div>
                      <ul className="text-xs text-ink-primary space-y-0.5 list-disc list-inside">
                        {item.matchReasons.slice(0, 3).map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onOpenEventDetail(ev._id)}
                  className="w-full px-4 py-2.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors cursor-pointer"
                >
                  View Full Event Details
                </button>
              </article>
            );
          })}
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-ink-secondary bg-surface border border-border-subtle rounded-xl px-4 py-3">
          <span className="font-mono tabular-nums">
            Page {pagination.page} / {pagination.totalPages} ({pagination.total} matched)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-canvas disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages || loading}
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-canvas disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ============================================================================
// B. Event Invitations Section
// ============================================================================

export function StudentInvitationsSection({
  token,
  highlightInvitationId,
  onOpenEventDetail,
  onBanner,
  onSessionExpired,
}: {
  token: string | null;
  highlightInvitationId?: string;
  onOpenEventDetail: (eventId: string) => void;
  onBanner: (banner: {type: 'success' | 'error'; text: string}) => void;
  onSessionExpired?: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState<InvitationStatus | ''>('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<StudentInvitationItemDto[]>([]);
  const [pagination, setPagination] = useState<PaginationDto>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // NO / MAYBE response modals
  const [noTarget, setNoTarget] = useState<StudentInvitationItemDto | null>(null);
  const [declineReason, setDeclineReason] = useState<DeclineReason | ''>('');
  const [declineNote, setDeclineNote] = useState('');
  const [maybeTarget, setMaybeTarget] = useState<StudentInvitationItemDto | null>(null);
  const [reminderRequested, setReminderRequested] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentInvitationsApi(token, {
        status: statusFilter,
        page,
        limit: 10,
      });
      setItems(res.invitations);
      setPagination(res.pagination);
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      setError(err instanceof Error ? err.message : 'Unable to load event invitations.');
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter, page, onSessionExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitResponse = async (
    invitation: StudentInvitationItemDto,
    response: InvitationResponseOption,
    extra?: {declineReason?: DeclineReason | ''; declineNote?: string; reminderRequested?: boolean}
  ) => {
    if (busyId) return;
    setBusyId(invitation._id);
    try {
      const res = await respondToInvitationApi(token, invitation._id, {
        response,
        declineReason: extra?.declineReason,
        declineNote: extra?.declineNote,
        reminderRequested: extra?.reminderRequested,
      });
      onBanner({
        type: 'success',
        text:
          response === 'yes'
            ? "Marked YES! You can now continue to registration to request a confirmed seat."
            : res.message,
      });
      setNoTarget(null);
      setMaybeTarget(null);
      setDeclineReason('');
      setDeclineNote('');
      await load();
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to record your response.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptWaitlistOffer = async (registrationId: string) => {
    if (busyId) return;
    setBusyId(registrationId);
    try {
      const res = await acceptStudentWaitlistOfferApi(token, registrationId);
      onBanner({type: 'success', text: res.message});
      await load();
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to accept waitlist seat offer.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-ink-primary inline-flex items-center gap-2">
            <Mail className="w-5 h-5 text-sage" />
            <span>Event Invitations</span>
          </h2>
          <p className="text-sm text-ink-secondary mt-0.5">
            Replying YES adds interest only — continue to registration to formally apply for a volunteer seat.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter invitations by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as InvitationStatus | '');
              setPage(1);
            }}
            className="px-3 py-2 text-xs bg-canvas border border-border-subtle rounded-lg text-ink-primary"
          >
            <option value="">All statuses</option>
            <option value="unanswered">Unanswered</option>
            <option value="yes">YES</option>
            <option value="maybe">MAYBE</option>
            <option value="no">NO</option>
            <option value="expired">Expired</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Refresh invitations"
            className="p-2 border border-border-subtle rounded-lg bg-surface-muted hover:bg-[#EAEAE5] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B] flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="underline text-xs font-medium cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-36 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-10 text-center space-y-2">
          <Mail className="w-8 h-8 text-ink-secondary mx-auto opacity-60" />
          <div className="text-base font-medium text-ink-primary">No invitations found</div>
          <p className="text-sm text-ink-secondary">
            When NGOs publish events matching your profile and preferences, invitations will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((inv) => {
            const ev = inv.event;
            const highlighted = highlightInvitationId === inv._id;
            const hasActiveWaitlistOffer =
              inv.registration?.status === 'waitlisted' &&
              Boolean(inv.registration.seatOfferExpiresAt) &&
              new Date(inv.registration.seatOfferExpiresAt!).getTime() >= Date.now();
            return (
              <article
                key={inv._id}
                className={`bg-surface border rounded-xl p-5 space-y-3 ${
                  highlighted ? 'border-sage ring-2 ring-sage/20' : 'border-border-subtle'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 text-[10px] font-mono uppercase tracking-wide font-semibold border rounded ${statusBadgeTone(
                          inv.status
                        )}`}
                      >
                        {inv.status}
                      </span>
                      <span className="text-[11px] font-mono text-sage font-semibold">
                        {Math.round(inv.matchScore)}% match
                      </span>
                      <span className="text-[11px] font-mono text-ink-secondary">
                        · Round {inv.round} · Invited {formatDateShort(inv.invitedAt)}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-ink-primary">
                      {ev?.title || 'Event unavailable'}
                    </h3>
                    <div className="text-xs text-ink-secondary">
                      {inv.ngo?.organizationName || 'Verified NGO'}
                      {ev && (
                        <>
                          {' · '}
                          {ev.category}
                          {' · '}
                          {formatDateShort(ev.startDate)}
                          {' · '}
                          {ev.isRemote ? 'Remote' : ev.location}
                        </>
                      )}
                    </div>
                  </div>

                  {inv.myResponse && (
                    <div className="text-xs text-ink-secondary sm:text-right shrink-0">
                      <div>
                        Response:{' '}
                        <span className="font-semibold text-ink-primary uppercase">
                          {inv.myResponse.response}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono">
                        {inv.myResponse.historyCount} history update
                        {inv.myResponse.historyCount === 1 ? '' : 's'}
                      </div>
                      {inv.myResponse.declineReason && (
                        <div className="text-[11px] text-ink-secondary">
                          Reason: {formatLabel(inv.myResponse.declineReason)}
                        </div>
                      )}
                      {inv.myResponse.reminderRequested && (
                        <div className="text-[11px] text-[#92400E]">Reminder requested</div>
                      )}
                    </div>
                  )}
                </div>

                {inv.matchReasons && inv.matchReasons.length > 0 && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-medium text-ink-primary">Matched because:</span>{' '}
                    {inv.matchReasons.slice(0, 3).join(' · ')}
                  </div>
                )}

                {hasActiveWaitlistOffer && inv.registration && (
                  <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs text-[#92400E]">
                      <strong>Seat offered!</strong> Accept before{' '}
                      {formatDateTime(inv.registration.seatOfferExpiresAt)}.
                    </div>
                    <button
                      type="button"
                      disabled={busyId === inv.registration._id}
                      onClick={() => void handleAcceptWaitlistOffer(inv.registration!._id)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer disabled:opacity-50"
                    >
                      {busyId === inv.registration._id ? 'Accepting...' : 'Accept Seat Offer'}
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                  <div className="flex flex-wrap items-center gap-2">
                    {inv.status !== 'expired' && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === inv._id}
                          onClick={() => void submitResponse(inv, 'yes')}
                          className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer disabled:opacity-50 ${
                            inv.status === 'yes'
                              ? 'bg-sage text-white border-sage'
                              : 'bg-surface text-ink-primary border-border-subtle hover:bg-sage-tint'
                          }`}
                        >
                          YES
                        </button>
                        <button
                          type="button"
                          disabled={busyId === inv._id}
                          onClick={() => {
                            setMaybeTarget(inv);
                            setReminderRequested(inv.myResponse?.reminderRequested ?? true);
                          }}
                          className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer disabled:opacity-50 ${
                            inv.status === 'maybe'
                              ? 'bg-[#92400E] text-white border-[#92400E]'
                              : 'bg-surface text-ink-primary border-border-subtle hover:bg-[#FFFBEB]'
                          }`}
                        >
                          MAYBE
                        </button>
                        <button
                          type="button"
                          disabled={busyId === inv._id}
                          onClick={() => {
                            setNoTarget(inv);
                            setDeclineReason((inv.myResponse?.declineReason as DeclineReason) || '');
                            setDeclineNote(inv.myResponse?.declineNote || '');
                          }}
                          className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer disabled:opacity-50 ${
                            inv.status === 'no'
                              ? 'bg-[#991B1B] text-white border-[#991B1B]'
                              : 'bg-surface text-ink-primary border-border-subtle hover:bg-[#FEF2F2]'
                          }`}
                        >
                          NO
                        </button>
                      </>
                    )}
                  </div>

                  {ev && (
                    <div className="flex items-center gap-2">
                      {inv.registration ? (
                        <span
                          className={`px-2.5 py-1 text-[11px] font-mono border rounded ${statusBadgeTone(
                            inv.registration.status
                          )}`}
                        >
                          Registration: {formatLabel(inv.registration.status)}
                          {inv.registration.waitlistPosition
                            ? ` (#${inv.registration.waitlistPosition})`
                            : ''}
                        </span>
                      ) : inv.status === 'yes' && ev.status === 'published' ? (
                        <button
                          type="button"
                          onClick={() => onOpenEventDetail(ev._id)}
                          className="px-3.5 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer"
                        >
                          Continue to Registration
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenEventDetail(ev._id)}
                          className="px-3 py-2 text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer"
                        >
                          View Event
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-ink-secondary bg-surface border border-border-subtle rounded-xl px-4 py-3">
          <span className="font-mono tabular-nums">
            Page {pagination.page} / {pagination.totalPages} ({pagination.total})
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-canvas disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages || loading}
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-canvas disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* NO Decline Reason Modal */}
      {noTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Decline invitation"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-ink-primary">Decline Invitation (Optional Reason)</h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setNoTarget(null)}
                className="p-1 text-ink-secondary hover:text-ink-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-ink-secondary">
              Declining a single invitation will never permanently reduce your future opportunities in this category.
            </p>
            <label className="block space-y-1 text-xs font-medium text-ink-primary">
              <span>Reason (optional)</span>
              <select
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value as DeclineReason | '')}
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
              >
                <option value="">Prefer not to say</option>
                {DECLINE_REASON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-xs font-medium text-ink-primary">
              <span>Note (optional)</span>
              <textarea
                rows={2}
                value={declineNote}
                onChange={(e) => setDeclineNote(e.target.value)}
                maxLength={300}
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                placeholder="Share optional feedback..."
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === noTarget._id}
                onClick={() =>
                  void submitResponse(noTarget, 'no', {
                    declineReason,
                    declineNote: declineNote.trim(),
                  })
                }
                className="px-4 py-2 text-xs font-medium text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] cursor-pointer disabled:opacity-50"
              >
                {busyId === noTarget._id ? 'Saving...' : 'Confirm NO'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MAYBE Reminder Modal */}
      {maybeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Maybe response"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-ink-primary">Reply MAYBE</h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setMaybeTarget(null)}
                className="p-1 text-ink-secondary hover:text-ink-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="flex items-start gap-2.5 text-sm text-ink-primary cursor-pointer">
              <input
                type="checkbox"
                checked={reminderRequested}
                onChange={(e) => setReminderRequested(e.target.checked)}
                className="mt-0.5 accent-sage"
              />
              <span>Remind me before the registration deadline so I can decide.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMaybeTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === maybeTarget._id}
                onClick={() =>
                  void submitResponse(maybeTarget, 'maybe', {reminderRequested})
                }
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer disabled:opacity-50"
              >
                {busyId === maybeTarget._id ? 'Saving...' : 'Confirm MAYBE'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ============================================================================
// C. Interest Management Section
// ============================================================================

export function InterestManagementSection({
  token,
  onBanner,
  onSessionExpired,
}: {
  token: string | null;
  onBanner: (banner: {type: 'success' | 'error'; text: string}) => void;
  onSessionExpired?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [categoryOptions, setCategoryOptions] = useState<string[]>([]);
  const [dayOptions, setDayOptions] = useState<string[]>([]);
  const [timingOptions, setTimingOptions] = useState<string[]>([]);
  const [learnedAffinities, setLearnedAffinities] = useState<Record<string, number>>({});
  const [currentPrefs, setCurrentPrefs] = useState<StudentPreferencesDto | null>(null);

  const [categories, setCategories] = useState<string[]>([]);
  const [interestedSectors, setInterestedSectors] = useState<VolunteeringSector[]>([]);
  const [sectorOtherDescription, setSectorOtherDescription] = useState('');
  const [teachingPreferences, setTeachingPreferences] = useState<TeachingPreferencesDto>({
    ...EMPTY_TEACHING_PREFERENCES,
  });
  const [missingSectorsPrompt, setMissingSectorsPrompt] = useState(false);
  const [skillsInput, setSkillsInput] = useState('');
  const [qualificationsInput, setQualificationsInput] = useState('');
  const [locationsInput, setLocationsInput] = useState('');
  const [homeCity, setHomeCity] = useState('');
  const [homeArea, setHomeArea] = useState('');
  const [homePincode, setHomePincode] = useState('');
  const [maxTravelDistanceKm, setMaxTravelDistanceKm] = useState('25');
  const [days, setDays] = useState<string[]>([]);
  const [timings, setTimings] = useState<string[]>([]);
  const [weeklyAvailability, setWeeklyAvailability] = useState<WeeklyAvailabilityDto>({
    ...EMPTY_WEEKLY_AVAILABILITY,
    days: [],
  });
  const [mode, setMode] = useState<VolunteeringMode>('both');

  const hydrate = (prefs: StudentPreferencesDto) => {
    setCurrentPrefs(prefs);
    setCategories(prefs.preferredCategories || []);
    const nextSectors = (prefs.interestedSectors || []) as VolunteeringSector[];
    setInterestedSectors(nextSectors);
    setSectorOtherDescription(prefs.sectorOtherDescription || '');
    setMissingSectorsPrompt(nextSectors.length === 0);
    setTeachingPreferences(
      prefs.teachingPreferences
        ? {
            subjects: prefs.teachingPreferences.subjects || [],
            otherSubjectDescription: prefs.teachingPreferences.otherSubjectDescription || '',
            classGroups: prefs.teachingPreferences.classGroups || [],
            experienceLevel: prefs.teachingPreferences.experienceLevel || null,
            preferredLanguages: prefs.teachingPreferences.preferredLanguages || [],
            otherLanguageDescription: prefs.teachingPreferences.otherLanguageDescription || '',
            additionalDetails: prefs.teachingPreferences.additionalDetails || '',
            selfDeclared: true,
          }
        : {...EMPTY_TEACHING_PREFERENCES}
    );
    setSkillsInput((prefs.skills || []).join(', '));
    setQualificationsInput((prefs.qualifications || []).join(', '));
    setLocationsInput((prefs.preferredLocations || []).join(', '));
    setHomeCity(prefs.homeCity || '');
    setHomeArea(prefs.homeArea || '');
    setHomePincode(prefs.homePincode || '');
    setMaxTravelDistanceKm(
      prefs.maxTravelDistanceKm != null ? String(prefs.maxTravelDistanceKm) : ''
    );
    setDays(prefs.preferredDays || []);
    setTimings(prefs.preferredTimings || []);
    setWeeklyAvailability(
      prefs.weeklyAvailability
        ? {
            configured: Boolean(prefs.weeklyAvailability.configured),
            days: prefs.weeklyAvailability.days || [],
            preferredFrequency: prefs.weeklyAvailability.preferredFrequency || null,
            preferredCommitment: prefs.weeklyAvailability.preferredCommitment || null,
            validityType: prefs.weeklyAvailability.validityType || 'current',
            availableUntilDate: prefs.weeklyAvailability.availableUntilDate || null,
            routineNote: prefs.weeklyAvailability.routineNote || '',
            updatedAt: prefs.weeklyAvailability.updatedAt || null,
          }
        : {...EMPTY_WEEKLY_AVAILABILITY, days: []}
    );
    setMode(prefs.volunteeringMode || 'both');
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentPreferencesApi(token);
      setCategoryOptions(res.options.categories);
      setDayOptions(res.options.daysOfWeek);
      setTimingOptions(res.options.timingSlots);
      setLearnedAffinities(res.learnedAffinities || {});
      hydrate(res.preferences);
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      setError(err instanceof Error ? err.message : 'Unable to load preferences.');
    } finally {
      setLoading(false);
    }
  }, [token, onSessionExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleItem = (list: string[], value: string, setter: (v: string[]) => void) => {
    setter(list.includes(value) ? list.filter((i) => i !== value) : [...list, value]);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      if (interestedSectors.length < 1 || interestedSectors.length > 4) {
        onBanner({type: 'error', text: 'Please select between 1 and 4 volunteering sectors.'});
        setSaving(false);
        return;
      }
      if (interestedSectors.includes('Other') && sectorOtherDescription.trim().length < 3) {
        onBanner({type: 'error', text: 'Please describe the "Other" volunteering sector (at least 3 characters).'});
        setSaving(false);
        return;
      }
      if (weeklyAvailability.days.length > 0) {
        const availErr = validateWeeklyAvailabilityClient(weeklyAvailability, true);
        if (availErr) {
          onBanner({type: 'error', text: availErr});
          setSaving(false);
          return;
        }
      }
      const parsedMaxDist = maxTravelDistanceKm.trim()
        ? Number(maxTravelDistanceKm.trim())
        : null;
      const res = await updateStudentPreferencesApi(token, {
        preferredCategories: categories,
        interestedSectors,
        sectorOtherDescription: interestedSectors.includes('Other')
          ? sectorOtherDescription.trim()
          : null,
        ...(interestedSectors.includes('Education')
          ? {teachingPreferences}
          : {}),
        skills: splitTags(skillsInput),
        qualifications: splitTags(qualificationsInput),
        preferredLocations: splitTags(locationsInput),
        homeCity: homeCity.trim(),
        homeArea: homeArea.trim(),
        homePincode: homePincode.trim(),
        maxTravelDistanceKm:
          parsedMaxDist !== null && Number.isFinite(parsedMaxDist) ? parsedMaxDist : null,
        preferredDays: days,
        preferredTimings: timings,
        weeklyAvailability:
          weeklyAvailability.days.length > 0
            ? {...weeklyAvailability, configured: true}
            : weeklyAvailability,
        volunteeringMode: mode,
      });
      hydrate(res.preferences);
      setLearnedAffinities(res.learnedAffinities || {});
      onBanner({type: 'success', text: 'Interest preferences saved. Recommendations updated.'});
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save preferences.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      const res = await resetStudentPreferencesApi(token, true);
      hydrate(res.preferences);
      setLearnedAffinities(res.learnedAffinities || {});
      setConfirmResetOpen(false);
      onBanner({type: 'success', text: 'Preferences reset to defaults.'});
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to reset preferences.',
      });
    } finally {
      setResetting(false);
    }
  };

  if (loading) {
    return <div className="h-72 rounded-xl border border-border-subtle bg-surface animate-pulse" />;
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B] flex items-center justify-between">
        <span>{error}</span>
        <button type="button" onClick={() => void load()} className="underline text-xs font-medium cursor-pointer">
          Retry
        </button>
      </div>
    );
  }

  const affinityEntries = Object.entries(learnedAffinities);

  return (
    <section className="space-y-4">
      <form
        onSubmit={handleSave}
        className="bg-surface border border-border-subtle rounded-xl p-6 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ink-primary">Interest Management</h2>
            <p className="text-sm text-ink-secondary mt-0.5">
              Choose the causes, skills, locations, and schedule that fit you best.
            </p>
          </div>
          {currentPrefs?.updatedAt && (
            <div className="text-[11px] font-mono text-ink-secondary">
              Updated {formatDateShort(currentPrefs.updatedAt)}
            </div>
          )}
        </div>

        {/* Predefined 11 Volunteering Sectors (mandatory 1–4, single source of truth for events & programmes) */}
        <div className="rounded-xl border border-border-subtle bg-canvas/70 p-4 space-y-3">
          <SectorInterestPicker
            selected={interestedSectors}
            onChange={setInterestedSectors}
            label="My Volunteering Sectors"
            helperText="Select 1 to 4 sectors to receive matching event and ongoing programme alerts."
            minSelected={1}
            maxSelected={4}
            required
            otherDescription={sectorOtherDescription}
            onOtherDescriptionChange={setSectorOtherDescription}
          />
          {(missingSectorsPrompt || interestedSectors.length === 0) && (
            <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Profile completion required: please select 1 to 4 volunteering sectors above so we can match you with relevant events and ongoing programmes. We never assume your interests.
            </p>
          )}
          {interestedSectors.includes('Education') && (
            <TeachingPreferencesFields
              value={teachingPreferences}
              onChange={setTeachingPreferences}
              required
            />
          )}
        </div>

        {/* Categories */}
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
            Volunteering Categories
          </legend>
          <div className="flex flex-wrap gap-2">
            {categoryOptions.map((cat) => {
              const active = categories.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleItem(categories, cat, setCategories)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'bg-sage text-white border-sage'
                      : 'bg-canvas text-ink-primary border-border-subtle hover:bg-sage-tint'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Skills, Qualifications, Locations */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block space-y-1 text-xs font-medium text-ink-primary">
            <span>Skills (comma separated)</span>
            <input
              type="text"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
              placeholder="Teaching, First Aid, Coding"
              className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-ink-primary">
            <span>Qualifications (comma separated)</span>
            <input
              type="text"
              value={qualificationsInput}
              onChange={(e) => setQualificationsInput(e.target.value)}
              placeholder="B.Tech, CPR Certified"
              className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-ink-primary">
            <span>Preferred Locations (comma separated)</span>
            <input
              type="text"
              value={locationsInput}
              onChange={(e) => setLocationsInput(e.target.value)}
              placeholder="Hyderabad, Bengaluru"
              className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
            />
          </label>
        </div>

        {/* Privacy-preserving Approximate Location Matching */}
        <fieldset className="space-y-2 rounded-lg border border-border-subtle bg-canvas/50 p-4">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
            Approximate Home Location (Optional · Privacy-Preserving)
          </legend>
          <p className="text-[11px] text-ink-secondary">
            Used only to estimate approximate distance to in-person events. Never share a street
            address; you can update or clear this anytime.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <label className="block space-y-1 text-xs font-medium text-ink-primary">
              <span>City</span>
              <input
                type="text"
                value={homeCity}
                onChange={(e) => setHomeCity(e.target.value)}
                placeholder="Hyderabad"
                className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-ink-primary">
              <span>Area / Locality</span>
              <input
                type="text"
                value={homeArea}
                onChange={(e) => setHomeArea(e.target.value)}
                placeholder="Madhapur"
                className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-ink-primary">
              <span>Pincode (6 digits)</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={homePincode}
                onChange={(e) => setHomePincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="500081"
                className="w-full px-3 py-2 text-sm font-mono bg-surface border border-border-subtle rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-ink-primary">
              <span>Max Travel Distance (km)</span>
              <input
                type="number"
                min={1}
                max={500}
                value={maxTravelDistanceKm}
                onChange={(e) => setMaxTravelDistanceKm(e.target.value)}
                placeholder="25"
                className="w-full px-3 py-2 text-sm font-mono bg-surface border border-border-subtle rounded-lg"
              />
            </label>
          </div>
        </fieldset>

        {/* Structured Weekly Volunteering Availability */}
        <div className="rounded-xl border border-border-subtle bg-canvas/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink-primary">
                My Volunteering Availability
              </h3>
              <p className="text-xs text-ink-secondary mt-0.5">
                Required before applying to ongoing weekly programmes. Choose your days, time windows, frequency, and commitment style.
              </p>
            </div>
            {!weeklyAvailability.configured && (
              <span className="text-[11px] font-medium px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 text-amber-900">
                Not declared yet
              </span>
            )}
          </div>
          <WeeklyAvailabilityEditor
            value={weeklyAvailability}
            onChange={setWeeklyAvailability}
          />
        </div>

        {/* Volunteering Mode */}
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
            Volunteering Mode
          </legend>
          <div className="flex flex-wrap gap-2">
            {(['online', 'offline', 'both'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                onClick={() => setMode(option)}
                className={`px-4 py-2 text-xs font-medium rounded-lg border cursor-pointer ${
                  mode === option
                    ? 'bg-sage text-white border-sage'
                    : 'bg-canvas text-ink-primary border-border-subtle hover:bg-surface-muted'
                }`}
              >
                {option === 'online'
                  ? 'Online / Remote'
                  : option === 'offline'
                    ? 'Offline / In-person'
                    : 'Both Online & Offline'}
              </button>
            ))}
          </div>
        </fieldset>

        {/* Preferred Days & Timings */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              Preferred Days
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {dayOptions.map((day) => {
                const active = days.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleItem(days, day, setDays)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                      active
                        ? 'bg-sage text-white border-sage'
                        : 'bg-canvas text-ink-primary border-border-subtle hover:bg-sage-tint'
                    }`}
                  >
                    {formatLabel(day).slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              Preferred Timings
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {timingOptions.map((slot) => {
                const active = timings.includes(slot);
                return (
                  <button
                    key={slot}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleItem(timings, slot, setTimings)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                      active
                        ? 'bg-sage text-white border-sage'
                        : 'bg-canvas text-ink-primary border-border-subtle hover:bg-sage-tint'
                    }`}
                  >
                    {formatLabel(slot)}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border-subtle">
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="px-4 py-2 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Preferences</span>
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Interest Preferences'}
          </button>
        </div>
      </form>

      {/* Current learned affinities (strictly separated, read-only) */}
      <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
          Automatic Interest Signals (Read-only)
        </div>
        <p className="text-xs text-ink-secondary">
          Soft signals derived from past participation stay completely separate from your explicit selections above.
        </p>
        {affinityEntries.length === 0 ? (
          <div className="text-xs text-ink-secondary italic">No learned signals recorded yet.</div>
        ) : (
          <div className="flex flex-wrap gap-2 pt-1">
            {affinityEntries.map(([cat, score]) => (
              <span
                key={cat}
                className="px-2.5 py-1 text-xs font-mono rounded bg-surface-muted border border-border-subtle text-ink-primary"
              >
                {cat}: {score >= 0 ? `+${score}` : score}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Confirmation Dialog for Reset */}
      {confirmResetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm reset preferences"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-semibold text-ink-primary">Reset all preferences?</h3>
                <p className="text-xs text-ink-secondary mt-1">
                  This clears your selected categories, skills, qualifications, locations, availability, and notification settings back to defaults.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => void handleReset()}
                className="px-4 py-2 text-xs font-medium text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] cursor-pointer disabled:opacity-50"
              >
                {resetting ? 'Resetting...' : 'Yes, Reset Preferences'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ============================================================================
// D. Notification Preferences Section
// ============================================================================

export function NotificationPreferencesSection({
  token,
  onBanner,
  onSessionExpired,
}: {
  token: string | null;
  onBanner: (banner: {type: 'success' | 'error'; text: string}) => void;
  onSessionExpired?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [frequency, setFrequency] = useState<NotificationFrequency>('immediate');
  const [pausePromotional, setPausePromotional] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState(true);
  const [opportunityNotificationsEnabled, setOpportunityNotificationsEnabled] = useState(true);
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [startHour, setStartHour] = useState(22);
  const [endHour, setEndHour] = useState(7);
  const [timezone, setTimezone] = useState('UTC');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentPreferencesApi(token);
      const np = res.preferences.notificationPreferences;
      setFrequency(np.frequency);
      setPausePromotional(np.pausePromotional);
      setEmailEnabled(np.emailEnabled);
      setOpportunityNotificationsEnabled(np.opportunityNotificationsEnabled !== false);
      setQuietEnabled(np.quietHours.enabled);
      setStartHour(np.quietHours.startHour);
      setEndHour(np.quietHours.endHour);
      setTimezone(np.quietHours.timezone || 'UTC');
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      setError(err instanceof Error ? err.message : 'Unable to load notification settings.');
    } finally {
      setLoading(false);
    }
  }, [token, onSessionExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await updateStudentPreferencesApi(token, {
        notificationPreferences: {
          frequency,
          pausePromotional,
          emailEnabled,
          opportunityNotificationsEnabled,
          quietHours: {
            enabled: quietEnabled,
            startHour,
            endHour,
            timezone: timezone.trim() || 'UTC',
          },
        },
      });
      onBanner({type: 'success', text: 'Notification preferences saved.'});
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save notification settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="h-64 rounded-xl border border-border-subtle bg-surface animate-pulse" />;
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B] flex items-center justify-between">
        <span>{error}</span>
        <button type="button" onClick={() => void load()} className="underline text-xs font-medium cursor-pointer">
          Retry
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSave}
      className="bg-surface border border-border-subtle rounded-xl p-6 space-y-6"
    >
      <div>
        <h2 className="text-lg font-semibold text-ink-primary inline-flex items-center gap-2">
          <Bell className="w-5 h-5 text-sage" />
          <span>Notification Preferences</span>
        </h2>
        <p className="text-sm text-ink-secondary mt-0.5">
          Critical updates like cancellations, schedule changes, decisions, and seat offers always bypass quiet hours and promotional pauses.
        </p>
      </div>

      {/* Frequency */}
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
          Delivery Frequency
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {FREQUENCY_OPTIONS.map((opt) => (
            <label
              key={opt.value}
              className={`p-3.5 rounded-xl border cursor-pointer flex items-start gap-2.5 ${
                frequency === opt.value
                  ? 'border-sage bg-sage-tint/50'
                  : 'border-border-subtle bg-canvas'
              }`}
            >
              <input
                type="radio"
                name="notificationFrequency"
                checked={frequency === opt.value}
                onChange={() => setFrequency(opt.value)}
                className="mt-1 accent-sage"
              />
              <div>
                <div className="text-sm font-medium text-ink-primary">{opt.label}</div>
                <div className="text-xs text-ink-secondary">{opt.desc}</div>
              </div>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Toggles */}
      <div className="space-y-3">
        <label className="flex items-start gap-3 p-3.5 rounded-xl border border-border-subtle bg-canvas cursor-pointer">
          <input
            type="checkbox"
            checked={emailEnabled}
            onChange={(e) => setEmailEnabled(e.target.checked)}
            className="mt-1 accent-sage"
          />
          <div>
            <div className="text-sm font-medium text-ink-primary">Email notifications</div>
            <div className="text-xs text-ink-secondary">
              Receive eligible invitations, digests, and reminders by email.
            </div>
          </div>
        </label>

        <label className="flex items-start gap-3 p-3.5 rounded-xl border border-border-subtle bg-canvas cursor-pointer">
          <input
            type="checkbox"
            checked={opportunityNotificationsEnabled}
            onChange={(e) => setOpportunityNotificationsEnabled(e.target.checked)}
            className="mt-1 accent-sage"
          />
          <div>
            <div className="text-sm font-medium text-ink-primary">
              Volunteering opportunity notifications
            </div>
            <div className="text-xs text-ink-secondary">
              Receive announcements when NGOs publish events matching your selected Volunteering Interests. Mandatory updates (security, registration decisions, waitlist, verification, tasks, attendance, certificates, and cancellations) always remain enabled.
            </div>
          </div>
        </label>

        <label className="flex items-start gap-3 p-3.5 rounded-xl border border-border-subtle bg-canvas cursor-pointer">
          <input
            type="checkbox"
            checked={pausePromotional}
            onChange={(e) => setPausePromotional(e.target.checked)}
            className="mt-1 accent-sage"
          />
          <div>
            <div className="text-sm font-medium text-ink-primary">Pause promotional notifications</div>
            <div className="text-xs text-ink-secondary">
              Temporarily pause new event invitation emails without affecting registered event updates.
            </div>
          </div>
        </label>
      </div>

      {/* Quiet Hours */}
      <div className="p-4 rounded-xl border border-border-subtle bg-canvas space-y-4">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={quietEnabled}
            onChange={(e) => setQuietEnabled(e.target.checked)}
            className="mt-1 accent-sage"
          />
          <div>
            <div className="text-sm font-medium text-ink-primary inline-flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-sage" />
              <span>Quiet hours</span>
            </div>
            <div className="text-xs text-ink-secondary">
              Defer non-urgent emails during your rest hours in your selected timezone.
            </div>
          </div>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1 text-xs font-medium text-ink-primary">
            <span>Start hour (0–23)</span>
            <input
              type="number"
              min={0}
              max={23}
              disabled={!quietEnabled}
              value={startHour}
              onChange={(e) => setStartHour(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg disabled:opacity-50"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-ink-primary">
            <span>End hour (0–23)</span>
            <input
              type="number"
              min={0}
              max={23}
              disabled={!quietEnabled}
              value={endHour}
              onChange={(e) => setEndHour(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg disabled:opacity-50"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-ink-primary">
            <span>Timezone</span>
            <select
              disabled={!quietEnabled}
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg disabled:opacity-50"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="flex justify-end pt-2 border-t border-border-subtle">
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Notification Preferences'}
        </button>
      </div>
    </form>
  );
}

// ============================================================================
// E. Engagement History Section
// ============================================================================

export function EngagementHistorySection({
  token,
  onNavigateTab,
  onSessionExpired,
}: {
  token: string | null;
  onNavigateTab: (tab: 'registrations' | 'credits' | 'certificates' | 'invitations') => void;
  onSessionExpired?: () => void;
}) {
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<StudentEngagementHistoryResponse | null>(null);
  const [invCount, setInvCount] = useState(0);
  const [regCount, setRegCount] = useState(0);
  const [totalCredits, setTotalCredits] = useState(0);
  const [certCount, setCertCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [histRes, invRes, regRes, credRes, certRes] = await Promise.all([
        fetchStudentEngagementHistoryApi(token, {page, limit: 10}),
        fetchStudentInvitationsApi(token, {page: 1, limit: 1}),
        fetchStudentRegistrationsApi(token, {page: 1, limit: 1}),
        fetchStudentCreditsApi(token, {page: 1, limit: 1}),
        fetchStudentCertificatesApi(token, '', {page: 1, limit: 1}),
      ]);
      setHistory(histRes);
      setInvCount(invRes.pagination.total);
      setRegCount(regRes.pagination.total);
      setTotalCredits(credRes.summary.totalCredits);
      setCertCount(certRes.total);
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      setError(err instanceof Error ? err.message : 'Unable to load engagement history.');
    } finally {
      setLoading(false);
    }
  }, [token, page, onSessionExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return <div className="h-72 rounded-xl border border-border-subtle bg-surface animate-pulse" />;
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B] flex items-center justify-between">
        <span>{error}</span>
        <button type="button" onClick={() => void load()} className="underline text-xs font-medium cursor-pointer">
          Retry
        </button>
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="bg-surface border border-border-subtle rounded-xl p-5">
        <h2 className="text-lg font-semibold text-ink-primary inline-flex items-center gap-2">
          <History className="w-5 h-5 text-sage" />
          <span>Engagement History</span>
        </h2>
        <p className="text-sm text-ink-secondary mt-0.5">
          Your invitations, YES/NO/MAYBE responses, registered events, completed activities, credits, and certificates.
        </p>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-4">
          <button
            type="button"
            onClick={() => onNavigateTab('invitations')}
            className="p-3.5 rounded-xl border border-border-subtle bg-canvas text-left hover:border-sage transition-colors cursor-pointer"
          >
            <div className="text-xs text-ink-secondary">Invitations</div>
            <div className="text-xl font-mono font-bold text-ink-primary mt-1 tabular-nums">{invCount}</div>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('registrations')}
            className="p-3.5 rounded-xl border border-border-subtle bg-canvas text-left hover:border-sage transition-colors cursor-pointer"
          >
            <div className="text-xs text-ink-secondary">Registered Events</div>
            <div className="text-xl font-mono font-bold text-ink-primary mt-1 tabular-nums">{regCount}</div>
          </button>
          <div className="p-3.5 rounded-xl border border-border-subtle bg-canvas">
            <div className="text-xs text-ink-secondary">Completed</div>
            <div className="text-xl font-mono font-bold text-ink-primary mt-1 tabular-nums">
              {history?.completedVolunteering.length || 0}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('credits')}
            className="p-3.5 rounded-xl border border-border-subtle bg-canvas text-left hover:border-sage transition-colors cursor-pointer"
          >
            <div className="text-xs text-ink-secondary inline-flex items-center gap-1">
              <Award className="w-3.5 h-3.5 text-sage" />
              <span>Credits</span>
            </div>
            <div className="text-xl font-mono font-bold text-sage mt-1 tabular-nums">{totalCredits}</div>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('certificates')}
            className="p-3.5 rounded-xl border border-border-subtle bg-canvas text-left hover:border-sage transition-colors cursor-pointer"
          >
            <div className="text-xs text-ink-secondary inline-flex items-center gap-1">
              <FileCheck2 className="w-3.5 h-3.5 text-sage" />
              <span>Certificates</span>
            </div>
            <div className="text-xl font-mono font-bold text-ink-primary mt-1 tabular-nums">{certCount}</div>
          </button>
        </div>
      </div>

      {/* Response History */}
      <div className="bg-surface border border-border-subtle rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle bg-surface-muted/50">
          <h3 className="text-sm font-semibold text-ink-primary">Invitation Responses</h3>
        </div>
        {!history || history.responses.length === 0 ? (
          <div className="p-6 text-sm text-ink-secondary text-center">No invitation responses recorded yet.</div>
        ) : (
          <div className="divide-y divide-border-subtle">
            {history.responses.map((resp) => (
              <div key={resp._id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink-primary">
                    {resp.event?.title || 'Event'}
                  </div>
                  <div className="text-xs text-ink-secondary">
                    {resp.event ? `${resp.event.category} · ${formatDateShort(resp.event.startDate)}` : '—'}
                    {resp.declineReason ? ` · Decline reason: ${formatLabel(resp.declineReason)}` : ''}
                    {resp.reminderRequested ? ' · Reminder requested' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`px-2 py-0.5 text-[10px] font-mono uppercase font-semibold border rounded ${statusBadgeTone(resp.response)}`}>
                    {resp.response}
                  </span>
                  <span className="text-[11px] font-mono text-ink-secondary">
                    {formatDateShort(resp.respondedAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Completed Activities */}
      <div className="bg-surface border border-border-subtle rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle bg-surface-muted/50">
          <h3 className="text-sm font-semibold text-ink-primary inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-sage" />
            <span>Completed Volunteering Activities</span>
          </h3>
        </div>
        {!history || history.completedVolunteering.length === 0 ? (
          <div className="p-6 text-sm text-ink-secondary text-center">No completed activities yet.</div>
        ) : (
          <div className="divide-y divide-border-subtle">
            {history.completedVolunteering.map((item) => (
              <div key={item.registrationId} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-ink-primary">{item.event?.title || 'Event'}</div>
                  <div className="text-xs text-ink-secondary">
                    {item.event ? `${item.event.category} · ${item.event.isRemote ? 'Remote' : item.event.location}` : '—'}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-ink-secondary">
                  {formatDateShort(item.event?.endDate || item.registeredAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {history && history.pagination.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-ink-secondary bg-surface border border-border-subtle rounded-xl px-4 py-3">
          <span className="font-mono tabular-nums">
            Page {history.pagination.page} / {history.pagination.totalPages} ({history.pagination.total})
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={history.pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-canvas disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={history.pagination.page >= history.pagination.totalPages}
              onClick={() => setPage((p) => Math.min(history.pagination.totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-canvas disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
