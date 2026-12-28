import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  History,
  ListOrdered,
  RefreshCw,
  Send,
  Users,
} from 'lucide-react';
import {
  adjustNgoEventCapacityApi,
  extendNgoEventDeadlineApi,
  fetchNgoEventInvitationsApi,
  fetchNgoEventShortageApi,
  fetchNgoEventUpdatesApi,
  fetchNgoEventWaitlistApi,
  promoteNgoEventWaitlistApi,
  sendNgoTargetedInvitationsApi,
  type EventDto,
  type InvitationStatus,
  type NgoEventInvitationsSummaryDto,
  type NgoEventShortageDto,
  type NgoEventUpdateItemDto,
  type NgoWaitlistItemDto,
  type PaginationDto,
} from '../services/api';

type SubTab = 'analytics' | 'shortage' | 'waitlist' | 'updates';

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

function toLocalDatetimeInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60000);
  return local.toISOString().slice(0, 16);
}

function formatLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatAuditValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (/\d{4}-\d{2}-\d{2}T/.test(val) && !Number.isNaN(parsed)) {
      return formatDateTime(val);
    }
    return val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function HorizontalBarRow({
  label,
  value,
  max,
  barColor,
  sublabel,
}: {
  label: string;
  value: number;
  max: number;
  barColor: string;
  sublabel?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs gap-2">
        <span className="text-ink-primary font-medium truncate">{label}</span>
        <span className="font-mono tabular-nums text-ink-secondary shrink-0">
          {value}
          {sublabel ? ` (${sublabel})` : ''}
        </span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-surface-muted overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${barColor}`}
          style={{width: `${pct}%`}}
        />
      </div>
    </div>
  );
}

export function NgoEngagementPanel({
  token,
  event,
  initialSubTab = 'analytics',
  onEventChanged,
  onBanner,
  onSessionExpired,
}: {
  token: string | null;
  event: EventDto;
  initialSubTab?: SubTab;
  onEventChanged?: () => void;
  onBanner?: (banner: {type: 'success' | 'error'; text: string}) => void;
  onSessionExpired?: () => void;
}) {
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab);

  // Analytics & invitations
  const [invSummary, setInvSummary] = useState<NgoEventInvitationsSummaryDto | null>(null);
  const [invItems, setInvItems] = useState<
    Array<{
      _id: string;
      matchScore: number;
      status: InvitationStatus;
      round: number;
      source: string;
      invitedAt: string;
      respondedAt: string | null;
      responseSummary: {
        response: 'yes' | 'no' | 'maybe';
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
    }>
  >([]);
  const [invStatusFilter, setInvStatusFilter] = useState<InvitationStatus | ''>('');
  const [invPage, setInvPage] = useState(1);
  const [invPagination, setInvPagination] = useState<PaginationDto | null>(null);
  const [shortage, setShortage] = useState<NgoEventShortageDto | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Shortage recruitment actions
  const [targetedLimit, setTargetedLimit] = useState('25');
  const [confirmTargetedOpen, setConfirmTargetedOpen] = useState(false);
  const [sendingTargeted, setSendingTargeted] = useState(false);
  const [newDeadline, setNewDeadline] = useState(
    toLocalDatetimeInput(event.registrationDeadline)
  );
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [newMaxVol, setNewMaxVol] = useState(String(event.maxVolunteers));
  const [newMinVol, setNewMinVol] = useState(
    event.minVolunteers != null ? String(event.minVolunteers) : ''
  );
  const [savingCapacity, setSavingCapacity] = useState(false);

  // Waitlist
  const [waitlist, setWaitlist] = useState<NgoWaitlistItemDto[]>([]);
  const [waitlistCapacity, setWaitlistCapacity] = useState<{
    maxVolunteers: number;
    registeredCount: number;
    spotsRemaining: number;
  } | null>(null);
  const [waitlistPage, setWaitlistPage] = useState(1);
  const [waitlistPagination, setWaitlistPagination] = useState<PaginationDto | null>(null);
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);
  const [promoteCount, setPromoteCount] = useState('1');
  const [confirmPromoteOpen, setConfirmPromoteOpen] = useState(false);
  const [promoting, setPromoting] = useState(false);

  // Update History
  const [updates, setUpdates] = useState<NgoEventUpdateItemDto[]>([]);
  const [updatesPage, setUpdatesPage] = useState(1);
  const [updatesPagination, setUpdatesPagination] = useState<PaginationDto | null>(null);
  const [updatesLoading, setUpdatesLoading] = useState(false);
  const [updatesError, setUpdatesError] = useState<string | null>(null);

  // Local feedback
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const notify = useCallback(
    (msg: {type: 'success' | 'error'; text: string}) => {
      setFeedback(msg);
      onBanner?.(msg);
    },
    [onBanner]
  );

  const handleAuthErr = useCallback(
    (err: unknown, fallback: string) => {
      const msg = err instanceof Error ? err.message : fallback;
      if (/\b401\b|unauthorized|session expired/i.test(msg)) {
        onSessionExpired?.();
      }
      return msg;
    },
    [onSessionExpired]
  );

  useEffect(() => {
    setNewDeadline(toLocalDatetimeInput(event.registrationDeadline));
    setNewMaxVol(String(event.maxVolunteers));
    setNewMinVol(event.minVolunteers != null ? String(event.minVolunteers) : '');
  }, [event._id, event.registrationDeadline, event.maxVolunteers, event.minVolunteers]);

  const loadAnalytics = useCallback(async () => {
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const [invRes, shortageRes] = await Promise.all([
        fetchNgoEventInvitationsApi(token, event._id, {
          status: invStatusFilter,
          page: invPage,
          limit: 10,
        }),
        fetchNgoEventShortageApi(token, event._id),
      ]);
      setInvSummary(invRes.summary);
      setInvItems(invRes.invitations);
      setInvPagination(invRes.pagination);
      setShortage(shortageRes.shortage);
    } catch (err) {
      setAnalyticsError(handleAuthErr(err, 'Failed to load engagement analytics.'));
    } finally {
      setAnalyticsLoading(false);
    }
  }, [token, event._id, invStatusFilter, invPage, handleAuthErr]);

  const loadWaitlist = useCallback(async () => {
    setWaitlistLoading(true);
    setWaitlistError(null);
    try {
      const res = await fetchNgoEventWaitlistApi(token, event._id, {
        page: waitlistPage,
        limit: 10,
      });
      setWaitlist(res.waitlist);
      setWaitlistCapacity(res.capacity);
      setWaitlistPagination(res.pagination);
    } catch (err) {
      setWaitlistError(handleAuthErr(err, 'Failed to load event waitlist.'));
    } finally {
      setWaitlistLoading(false);
    }
  }, [token, event._id, waitlistPage, handleAuthErr]);

  const loadUpdates = useCallback(async () => {
    setUpdatesLoading(true);
    setUpdatesError(null);
    try {
      const res = await fetchNgoEventUpdatesApi(token, event._id, {
        page: updatesPage,
        limit: 10,
      });
      setUpdates(res.updates);
      setUpdatesPagination(res.pagination);
    } catch (err) {
      setUpdatesError(handleAuthErr(err, 'Failed to load event update history.'));
    } finally {
      setUpdatesLoading(false);
    }
  }, [token, event._id, updatesPage, handleAuthErr]);

  useEffect(() => {
    if (subTab === 'analytics' || subTab === 'shortage') {
      void loadAnalytics();
    } else if (subTab === 'waitlist') {
      void loadWaitlist();
    } else if (subTab === 'updates') {
      void loadUpdates();
    }
  }, [subTab, loadAnalytics, loadWaitlist, loadUpdates]);

  const handleSendTargeted = async () => {
    const parsedLimit = Number.parseInt(targetedLimit, 10);
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : undefined;
    setSendingTargeted(true);
    setFeedback(null);
    try {
      const res = await sendNgoTargetedInvitationsApi(token, event._id, limit);
      notify({
        type: 'success',
        text: `${res.message} (Round ${res.round} · ${res.invitedCount} invited, ${res.skippedDuplicateCount} duplicates skipped).`,
      });
      setConfirmTargetedOpen(false);
      await loadAnalytics();
      onEventChanged?.();
    } catch (err) {
      notify({
        type: 'error',
        text: handleAuthErr(err, 'Failed to send targeted invitations.'),
      });
    } finally {
      setSendingTargeted(false);
    }
  };

  const handleExtendDeadline = async (e: FormEvent) => {
    e.preventDefault();
    if (!newDeadline) return;
    const iso = new Date(newDeadline).toISOString();
    setSavingDeadline(true);
    setFeedback(null);
    try {
      const res = await extendNgoEventDeadlineApi(token, event._id, iso);
      notify({type: 'success', text: res.message});
      await Promise.all([loadAnalytics(), loadUpdates()]);
      onEventChanged?.();
    } catch (err) {
      notify({
        type: 'error',
        text: handleAuthErr(err, 'Failed to extend registration deadline.'),
      });
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleAdjustCapacity = async (e: FormEvent) => {
    e.preventDefault();
    const maxVolunteers = Number.parseInt(newMaxVol, 10);
    const minVolunteers =
      newMinVol.trim() === '' ? null : Number.parseInt(newMinVol, 10);
    if (!Number.isFinite(maxVolunteers) || maxVolunteers < 1) {
      notify({type: 'error', text: 'Max volunteers must be a positive integer.'});
      return;
    }
    if (
      minVolunteers !== null &&
      (!Number.isFinite(minVolunteers) || minVolunteers < 0 || minVolunteers > maxVolunteers)
    ) {
      notify({
        type: 'error',
        text: 'Min volunteers must be between 0 and max volunteers.',
      });
      return;
    }
    setSavingCapacity(true);
    setFeedback(null);
    try {
      const res = await adjustNgoEventCapacityApi(token, event._id, {
        maxVolunteers,
        minVolunteers,
      });
      notify({type: 'success', text: res.message});
      await Promise.all([loadAnalytics(), loadUpdates()]);
      onEventChanged?.();
    } catch (err) {
      notify({
        type: 'error',
        text: handleAuthErr(err, 'Failed to adjust event capacity.'),
      });
    } finally {
      setSavingCapacity(false);
    }
  };

  const handlePromoteWaitlist = async () => {
    const count = Math.max(1, Math.min(20, Number.parseInt(promoteCount, 10) || 1));
    setPromoting(true);
    setFeedback(null);
    try {
      const res = await promoteNgoEventWaitlistApi(token, event._id, count);
      notify({
        type: 'success',
        text: `${res.message} (${res.offeredCount} offered, ${res.expiredClearedCount} expired cleared).`,
      });
      setConfirmPromoteOpen(false);
      await Promise.all([loadWaitlist(), loadAnalytics()]);
      onEventChanged?.();
    } catch (err) {
      notify({
        type: 'error',
        text: handleAuthErr(err, 'Failed to promote waitlisted volunteers.'),
      });
    } finally {
      setPromoting(false);
    }
  };

  const eventImmutable = event.status === 'completed' || event.status === 'cancelled';
  const statusCounts = invSummary?.statusCounts;
  const totalInv = statusCounts?.total ?? 0;
  const maxStatusBar = Math.max(
    1,
    statusCounts?.yes ?? 0,
    statusCounts?.no ?? 0,
    statusCounts?.maybe ?? 0,
    statusCounts?.unanswered ?? 0,
    statusCounts?.expired ?? 0
  );
  const declineEntries = Object.entries(invSummary?.declineReasonCounts || {}).sort(
    (a, b) => b[1] - a[1]
  );
  const maxDeclineBar = Math.max(1, ...declineEntries.map(([, count]) => count));

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink-primary">
            Engagement, Shortage &amp; Waitlist Console
          </h2>
          <p className="text-xs text-ink-secondary mt-0.5">
            Track live invitation reach, aggregated decline reasons, shortage recruitment, waitlist offers, and event update history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-muted rounded-lg w-fit">
          {(
            [
              {id: 'analytics', label: 'Analytics & Declines', icon: BarChart3},
              {id: 'shortage', label: 'Shortage Recruitment', icon: Send},
              {id: 'waitlist', label: 'Waitlist Queue', icon: ListOrdered},
              {id: 'updates', label: 'Update History', icon: History},
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === tab.id
                    ? 'bg-surface text-ink-primary shadow-sm'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ANALYTICS & DECLINE ANALYSIS */}
      {subTab === 'analytics' && (
        <div className="space-y-5">
          {analyticsError && (
            <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
              {analyticsError}
            </div>
          )}

          {analyticsLoading && !invSummary ? (
            <div className="h-44 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {[
                  {label: 'Total Notified', value: statusCounts?.total ?? 0, tone: 'text-ink-primary'},
                  {label: 'YES Responses', value: statusCounts?.yes ?? 0, tone: 'text-[#166534]'},
                  {label: 'NO Responses', value: statusCounts?.no ?? 0, tone: 'text-[#991B1B]'},
                  {label: 'MAYBE Responses', value: statusCounts?.maybe ?? 0, tone: 'text-[#92400E]'},
                  {label: 'Unanswered', value: statusCounts?.unanswered ?? 0, tone: 'text-ink-secondary'},
                  {label: 'Applications', value: shortage?.totalApplications ?? 0, tone: 'text-ink-primary'},
                  {label: 'Approved', value: shortage?.approvedCount ?? 0, tone: 'text-[#166534]'},
                  {label: 'Waitlisted', value: shortage?.waitlistedCount ?? 0, tone: 'text-[#92400E]'},
                  {label: 'Completed', value: shortage?.completedCount ?? 0, tone: 'text-sage'},
                  {label: 'Vacancies Left', value: shortage?.vacancies ?? 0, tone: shortage?.isShortage ? 'text-[#991B1B]' : 'text-ink-primary'},
                ].map((card) => (
                  <div
                    key={card.label}
                    className="bg-surface border border-border-subtle rounded-xl p-4 space-y-1"
                  >
                    <div className="text-[11px] font-medium text-ink-secondary">
                      {card.label}
                    </div>
                    <div className={`text-xl font-semibold font-mono tabular-nums ${card.tone}`}>
                      {card.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid lg:grid-cols-2 gap-4">
                <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink-primary">
                      Invitation Response Breakdown
                    </h3>
                    <button
                      type="button"
                      onClick={() => void loadAnalytics()}
                      className="inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-ink-primary cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Refresh
                    </button>
                  </div>
                  <div className="space-y-3">
                    <HorizontalBarRow
                      label="Interested (YES)"
                      value={statusCounts?.yes ?? 0}
                      max={maxStatusBar}
                      barColor="bg-sage"
                      sublabel={totalInv ? `${Math.round(((statusCounts?.yes ?? 0) / totalInv) * 100)}%` : undefined}
                    />
                    <HorizontalBarRow
                      label="Considering (MAYBE)"
                      value={statusCounts?.maybe ?? 0}
                      max={maxStatusBar}
                      barColor="bg-[#D97706]"
                      sublabel={totalInv ? `${Math.round(((statusCounts?.maybe ?? 0) / totalInv) * 100)}%` : undefined}
                    />
                    <HorizontalBarRow
                      label="Declined (NO)"
                      value={statusCounts?.no ?? 0}
                      max={maxStatusBar}
                      barColor="bg-[#DC2626]"
                      sublabel={totalInv ? `${Math.round(((statusCounts?.no ?? 0) / totalInv) * 100)}%` : undefined}
                    />
                    <HorizontalBarRow
                      label="Unanswered"
                      value={statusCounts?.unanswered ?? 0}
                      max={maxStatusBar}
                      barColor="bg-[#9CA3AF]"
                      sublabel={totalInv ? `${Math.round(((statusCounts?.unanswered ?? 0) / totalInv) * 100)}%` : undefined}
                    />
                    <HorizontalBarRow
                      label="Expired"
                      value={statusCounts?.expired ?? 0}
                      max={maxStatusBar}
                      barColor="bg-[#D1D5DB]"
                    />
                  </div>
                </div>

                <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-ink-primary">
                      Aggregated Decline Analysis
                    </h3>
                    <p className="text-[11px] text-ink-secondary mt-0.5">
                      Privacy-preserving totals only. Individual student interest profiles and preference histories are never exposed.
                    </p>
                  </div>
                  {declineEntries.length === 0 || declineEntries.every(([, c]) => c === 0) ? (
                    <div className="py-6 text-center text-xs text-ink-secondary border border-dashed border-border-subtle rounded-lg">
                      No decline reasons have been recorded for this event yet.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {declineEntries.map(([reasonKey, count]) => (
                        <HorizontalBarRow
                          key={reasonKey}
                          label={
                            invSummary?.declineReasonLabels?.[reasonKey] ||
                            formatLabel(reasonKey)
                          }
                          value={count}
                          max={maxDeclineBar}
                          barColor="bg-[#B45309]"
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Invitation Responses Table */}
              <div className="bg-surface border border-border-subtle rounded-xl overflow-hidden">
                <div className="p-4 border-b border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink-primary">
                    Invited Volunteers ({invPagination?.total ?? invItems.length})
                  </h3>
                  <div className="flex flex-wrap gap-1 p-1 bg-surface-muted rounded-lg">
                    {(
                      [
                        {value: '', label: 'All'},
                        {value: 'yes', label: 'YES'},
                        {value: 'maybe', label: 'MAYBE'},
                        {value: 'no', label: 'NO'},
                        {value: 'unanswered', label: 'Unanswered'},
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => {
                          setInvStatusFilter(opt.value);
                          setInvPage(1);
                        }}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                          invStatusFilter === opt.value
                            ? 'bg-surface text-ink-primary shadow-sm'
                            : 'text-ink-secondary hover:text-ink-primary'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {invItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-ink-secondary">
                    No invitations match the selected filter.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-canvas text-ink-secondary border-b border-border-subtle">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Volunteer</th>
                          <th className="px-4 py-2.5 font-medium">Round</th>
                          <th className="px-4 py-2.5 font-medium">Match</th>
                          <th className="px-4 py-2.5 font-medium">Status</th>
                          <th className="px-4 py-2.5 font-medium">Invited</th>
                          <th className="px-4 py-2.5 font-medium">Responded</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {invItems.map((inv) => (
                          <tr key={inv._id} className="hover:bg-canvas/50">
                            <td className="px-4 py-3">
                              <div className="font-medium text-ink-primary">
                                {inv.volunteer?.fullName || 'Student Volunteer'}
                              </div>
                              <div className="text-[11px] text-ink-secondary">
                                {inv.volunteer?.institution || '—'}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                              R{inv.round}
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-ink-primary">
                              {Math.round(inv.matchScore)}%
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`font-semibold ${
                                  inv.status === 'yes'
                                    ? 'text-[#166534]'
                                    : inv.status === 'no'
                                      ? 'text-[#991B1B]'
                                      : inv.status === 'maybe'
                                        ? 'text-[#92400E]'
                                        : 'text-ink-secondary'
                                }`}
                              >
                                {inv.status.toUpperCase()}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                              {formatDateTime(inv.invitedAt)}
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                              {inv.respondedAt ? formatDateTime(inv.respondedAt) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {invPagination && invPagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-border-subtle flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                    <span>
                      Page {invPagination.page} of {invPagination.totalPages}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={invPage <= 1}
                        onClick={() => setInvPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1 border border-border-subtle rounded-md bg-surface disabled:opacity-40 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={invPage >= invPagination.totalPages}
                        onClick={() => setInvPage((p) => p + 1)}
                        className="px-3 py-1 border border-border-subtle rounded-md bg-surface disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* SHORTAGE RECRUITMENT */}
      {subTab === 'shortage' && (
        <div className="space-y-5">
          {analyticsError && (
            <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
              {analyticsError}
            </div>
          )}

          {shortage && (
            <div
              className={`rounded-xl border p-5 space-y-3 ${
                shortage.isShortage
                  ? 'bg-[#FFFBEB] border-[#FDE68A]'
                  : 'bg-surface border-border-subtle'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className={`w-5 h-5 mt-0.5 shrink-0 ${
                      shortage.isShortage ? 'text-[#92400E]' : 'text-sage'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <h3 className="text-sm font-semibold text-ink-primary">
                      {shortage.isShortage
                        ? 'Volunteer Shortage Detected'
                        : 'Recruitment Status Healthy'}
                    </h3>
                    <p className="text-xs text-ink-secondary mt-0.5">
                      {shortage.vacancies} seat(s) vacant out of {shortage.maxVolunteers}{' '}
                      capacity · {shortage.uninvitedEligibleCount} uninvited eligible student(s) matched.
                      {shortage.belowMinVolunteers
                        ? ` Below minimum goal by ${shortage.minShortfall}.`
                        : ''}
                    </p>
                  </div>
                </div>
                <span className="font-mono tabular-nums text-xs px-2.5 py-1 rounded-md bg-surface border border-border-subtle text-ink-primary">
                  Already invited: {shortage.alreadyInvitedCount}
                </span>
              </div>

              {shortage.recommendedActions.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-ink-secondary space-y-1">
                  {shortage.recommendedActions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="grid lg:grid-cols-3 gap-4">
            {/* Targeted Recruitment Card */}
            <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-sage" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-ink-primary">
                  Targeted Recruitment Round
                </h3>
              </div>
              <p className="text-xs text-ink-secondary">
                Send a new round of invitations to eligible, uninvited students matching this event. Duplicates are automatically skipped.
              </p>
              <div>
                <label
                  htmlFor="ngo-targeted-limit"
                  className="block text-xs font-medium text-ink-primary mb-1"
                >
                  Max Students to Invite (1–100)
                </label>
                <input
                  id="ngo-targeted-limit"
                  type="number"
                  min={1}
                  max={100}
                  value={targetedLimit}
                  disabled={eventImmutable}
                  onChange={(e) => setTargetedLimit(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <button
                type="button"
                disabled={
                  eventImmutable ||
                  sendingTargeted ||
                  (shortage ? shortage.uninvitedEligibleCount === 0 : false)
                }
                onClick={() => setConfirmTargetedOpen(true)}
                className="w-full px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                {sendingTargeted ? 'Sending...' : 'Send Targeted Invitations'}
              </button>
            </div>

            {/* Extend Registration Deadline */}
            <form
              onSubmit={(e) => void handleExtendDeadline(e)}
              className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-sage" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-ink-primary">
                  Extend Registration Deadline
                </h3>
              </div>
              <p className="text-xs text-ink-secondary">
                Current deadline: <span className="font-mono tabular-nums">{formatDateTime(event.extendedApplicationCloseAt || event.applicationCloseAt || event.registrationDeadline)}</span>
              </p>
              {event.applicationScheduleMode !== 'legacy' && (
                <p className="text-[11px] text-ink-secondary">
                  {(event.extensionCount || 0) >= 1
                    ? 'The single allowed 2-calendar-day extension has already been used.'
                    : 'Permitted once: up to 2 calendar days beyond the current closing date (never past event start date).'}
                </p>
              )}
              <div>
                <label
                  htmlFor="ngo-new-deadline"
                  className="block text-xs font-medium text-ink-primary mb-1"
                >
                  New Registration Deadline
                </label>
                <input
                  id="ngo-new-deadline"
                  type="datetime-local"
                  required
                  value={newDeadline}
                  disabled={
                    eventImmutable ||
                    (event.applicationScheduleMode !== 'legacy' &&
                      (event.extensionCount || 0) >= 1)
                  }
                  onChange={(e) => setNewDeadline(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={
                  eventImmutable ||
                  savingDeadline ||
                  (event.applicationScheduleMode !== 'legacy' &&
                    (event.extensionCount || 0) >= 1)
                }
                className="w-full px-4 py-2 text-xs font-medium text-ink-primary border border-border-subtle bg-canvas rounded-lg hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
              >
                {savingDeadline ? 'Updating...' : 'Update Deadline'}
              </button>
            </form>

            {/* Safe Capacity Adjustment */}
            <form
              onSubmit={(e) => void handleAdjustCapacity(e)}
              className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-sage" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-ink-primary">
                  Safe Capacity Adjustment
                </h3>
              </div>
              <p className="text-xs text-ink-secondary">
                Adjust volunteer limits without displacing already approved participants.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="ngo-cap-max"
                    className="block text-xs font-medium text-ink-primary mb-1"
                  >
                    Max Seats
                  </label>
                  <input
                    id="ngo-cap-max"
                    type="number"
                    min={1}
                    required
                    value={newMaxVol}
                    disabled={eventImmutable}
                    onChange={(e) => setNewMaxVol(e.target.value)}
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="ngo-cap-min"
                    className="block text-xs font-medium text-ink-primary mb-1"
                  >
                    Min Goal
                  </label>
                  <input
                    id="ngo-cap-min"
                    type="number"
                    min={0}
                    value={newMinVol}
                    disabled={eventImmutable}
                    onChange={(e) => setNewMinVol(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={eventImmutable || savingCapacity}
                className="w-full px-4 py-2 text-xs font-medium text-ink-primary border border-border-subtle bg-canvas rounded-lg hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
              >
                {savingCapacity ? 'Saving...' : 'Save Capacity Limits'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* WAITLIST MANAGEMENT */}
      {subTab === 'waitlist' && (
        <div className="space-y-4">
          {waitlistError && (
            <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
              {waitlistError}
            </div>
          )}

          <div className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-ink-primary">
                Waitlist Capacity &amp; Seat Promotion
              </h3>
              <p className="text-xs text-ink-secondary font-mono tabular-nums">
                {waitlistCapacity
                  ? `Approved/Occupied: ${waitlistCapacity.registeredCount} / ${waitlistCapacity.maxVolunteers} · Spots Remaining: ${waitlistCapacity.spotsRemaining}`
                  : 'Loading capacity...'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="ngo-promote-count" className="text-xs text-ink-secondary">
                Promote:
              </label>
              <input
                id="ngo-promote-count"
                type="number"
                min={1}
                max={20}
                value={promoteCount}
                onChange={(e) => setPromoteCount(e.target.value)}
                className="w-16 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs font-mono tabular-nums"
              />
              <button
                type="button"
                disabled={eventImmutable || promoting || waitlist.length === 0}
                onClick={() => setConfirmPromoteOpen(true)}
                className="px-3.5 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                Promote Next Seat(s)
              </button>
            </div>
          </div>

          {waitlistLoading ? (
            <div className="h-36 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ) : waitlist.length === 0 ? (
            <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-xs text-ink-secondary">
              No students are currently on the waitlist for this event.
            </div>
          ) : (
            <div className="bg-surface border border-border-subtle rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-canvas text-ink-secondary border-b border-border-subtle">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Pos</th>
                    <th className="px-4 py-2.5 font-medium">Volunteer</th>
                    <th className="px-4 py-2.5 font-medium">Joined Waitlist</th>
                    <th className="px-4 py-2.5 font-medium">Offer Status</th>
                    <th className="px-4 py-2.5 font-medium">Offer Expires</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {waitlist.map((row) => (
                    <tr key={row._id}>
                      <td className="px-4 py-3 font-mono tabular-nums font-semibold text-ink-primary">
                        #{row.waitlistPosition ?? '—'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink-primary">
                          {row.volunteer?.fullName || 'Student Volunteer'}
                        </div>
                        <div className="text-[11px] text-ink-secondary">
                          {row.volunteer?.institution || '—'} ·{' '}
                          {row.volunteer?.totalCredits ?? 0} pts
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                        {formatDateTime(row.waitlistedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold ${
                            row.offerStatus === 'active'
                              ? 'text-[#166534]'
                              : row.offerStatus === 'expired'
                                ? 'text-[#991B1B]'
                                : 'text-ink-secondary'
                          }`}
                        >
                          {formatLabel(row.offerStatus)}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                        {row.seatOfferExpiresAt ? formatDateTime(row.seatOfferExpiresAt) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {waitlistPagination && waitlistPagination.totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
              <span>
                Page {waitlistPagination.page} of {waitlistPagination.totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={waitlistPage <= 1}
                  onClick={() => setWaitlistPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={waitlistPage >= waitlistPagination.totalPages}
                  onClick={() => setWaitlistPage((p) => p + 1)}
                  className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* EVENT UPDATE HISTORY */}
      {subTab === 'updates' && (
        <div className="space-y-4">
          {updatesError && (
            <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
              {updatesError}
            </div>
          )}

          {updatesLoading ? (
            <div className="h-36 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ) : updates.length === 0 ? (
            <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-xs text-ink-secondary">
              No event changes, reschedules, or cancellations have been logged yet.
            </div>
          ) : (
            <div className="space-y-3">
              {updates.map((upd) => {
                const keys = Array.from(
                  new Set([
                    ...Object.keys(upd.previousValues || {}),
                    ...Object.keys(upd.newValues || {}),
                  ])
                );
                return (
                  <div
                    key={upd._id}
                    className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="font-semibold text-sage uppercase tracking-wide">
                            {formatLabel(upd.changeType)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-ink-secondary">
                            {formatDateTime(upd.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-ink-primary mt-1">
                          {upd.summary}
                        </p>
                      </div>
                      <div className="text-right text-[11px] font-mono tabular-nums text-ink-secondary shrink-0">
                        <div>Affected: {upd.affectedCount}</div>
                        <div>Notified: {upd.notifiedCount}</div>
                      </div>
                    </div>

                    {keys.length > 0 && (
                      <div className="overflow-x-auto border border-border-subtle rounded-lg">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-canvas text-ink-secondary border-b border-border-subtle">
                            <tr>
                              <th className="px-3 py-2 font-medium">Field</th>
                              <th className="px-3 py-2 font-medium">Previous Value</th>
                              <th className="px-3 py-2 font-medium">Updated Value</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-subtle">
                            {keys.map((field) => (
                              <tr key={field}>
                                <td className="px-3 py-2 font-medium text-ink-primary">
                                  {formatLabel(field)}
                                </td>
                                <td className="px-3 py-2 text-ink-secondary font-mono tabular-nums">
                                  {formatAuditValue(upd.previousValues?.[field])}
                                </td>
                                <td className="px-3 py-2 text-ink-primary font-mono tabular-nums">
                                  {formatAuditValue(upd.newValues?.[field])}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {updatesPagination && updatesPagination.totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
              <span>
                Page {updatesPagination.page} of {updatesPagination.totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={updatesPage <= 1}
                  onClick={() => setUpdatesPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={updatesPage >= updatesPagination.totalPages}
                  onClick={() => setUpdatesPage((p) => p + 1)}
                  className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Confirm Targeted Invitations Dialog */}
      {confirmTargetedOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm targeted invitations"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-ink-primary">
              Send Targeted Invitations?
            </h3>
            <p className="text-xs text-ink-secondary">
              This will invite up to{' '}
              <span className="font-mono font-semibold text-ink-primary">
                {Math.min(100, Math.max(1, Number.parseInt(targetedLimit, 10) || 25))}
              </span>{' '}
              eligible uninvited student(s) for <span className="font-medium text-ink-primary">{event.title}</span>.
              Students who already received an invitation or registered will be skipped.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmTargetedOpen(false)}
                className="px-3.5 py-2 text-xs border border-border-subtle rounded-lg bg-surface hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingTargeted}
                onClick={() => void handleSendTargeted()}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                {sendingTargeted ? 'Sending...' : 'Confirm & Send'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Waitlist Promote Dialog */}
      {confirmPromoteOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm waitlist promotion"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-ink-primary">
              Promote Next Waitlist Seat(s)?
            </h3>
            <p className="text-xs text-ink-secondary">
              Offer up to{' '}
              <span className="font-mono font-semibold text-ink-primary">
                {Math.max(1, Math.min(20, Number.parseInt(promoteCount, 10) || 1))}
              </span>{' '}
              waitlisted volunteer(s) a time-limited seat offer for{' '}
              <span className="font-medium text-ink-primary">{event.title}</span>. Any expired offers will be cleared automatically.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmPromoteOpen(false)}
                className="px-3.5 py-2 text-xs border border-border-subtle rounded-lg bg-surface hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={promoting}
                onClick={() => void handlePromoteWaitlist()}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                {promoting ? 'Promoting...' : 'Confirm Promotion'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
