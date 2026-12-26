import {useCallback, useEffect, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  Mail,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
} from 'lucide-react';
import {
  fetchAdminEngagementOverviewApi,
  fetchAdminNotificationLogsApi,
  fetchAdminNotificationMetricsApi,
  processAdminNotificationQueueApi,
  retryAdminNotificationLogApi,
  triggerAdminDigestRunApi,
  type AdminEngagementOverviewDto,
  type AdminNotificationLogItemDto,
  type AdminNotificationMetricsDto,
  type PaginationDto,
} from '../services/api';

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

function BarRow({
  label,
  value,
  max,
  colorClass,
}: {
  label: string;
  value: number;
  max: number;
  colorClass: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink-primary">{label}</span>
        <span className="font-mono tabular-nums text-ink-secondary">{value}</span>
      </div>
      <div className="h-2 rounded-full bg-surface-muted overflow-hidden">
        <div className={`h-full rounded-full ${colorClass}`} style={{width: `${pct}%`}} />
      </div>
    </div>
  );
}

function logStatusTone(status: string): string {
  switch (status) {
    case 'sent':
      return 'text-[#166534]';
    case 'failed':
      return 'text-[#991B1B]';
    case 'pending':
    case 'processing':
    case 'deferred_digest':
      return 'text-[#92400E]';
    default:
      return 'text-ink-secondary';
  }
}

export function AdminEngagementMonitoringPanel({token}: {token: string | null}) {
  const [overview, setOverview] = useState<AdminEngagementOverviewDto | null>(null);
  const [metrics, setMetrics] = useState<AdminNotificationMetricsDto | null>(null);
  const [logs, setLogs] = useState<AdminNotificationLogItemDto[]>([]);
  const [logsPagination, setLogsPagination] = useState<PaginationDto>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const [statusFilter, setStatusFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [logsLoading, setLogsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [confirmAction, setConfirmAction] = useState<
    | {kind: 'queue'}
    | {kind: 'digest'; frequency: 'daily' | 'weekly' | 'both'}
    | {kind: 'retry'; logId: string; subject: string}
    | null
  >(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, mRes] = await Promise.all([
        fetchAdminEngagementOverviewApi(token),
        fetchAdminNotificationMetricsApi(token),
      ]);
      setOverview(ovRes.overview);
      setMetrics(mRes.metrics);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load platform engagement and notification metrics.'
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await fetchAdminNotificationLogsApi(token, {
        status: statusFilter || undefined,
        channel: channelFilter || undefined,
        page,
        limit: 10,
      });
      setLogs(res.logs);
      setLogsPagination(res.pagination);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load sanitized notification logs.'
      );
    } finally {
      setLogsLoading(false);
    }
  }, [token, statusFilter, channelFilter, page]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const runConfirmedAction = async () => {
    if (!confirmAction) return;
    setActionBusy(true);
    setNotice(null);
    try {
      if (confirmAction.kind === 'queue') {
        const res = await processAdminNotificationQueueApi(token, 15);
        setNotice({
          type: 'success',
          text: `${res.message} (Claimed: ${res.claimed}, Sent: ${res.sent}, Retried: ${res.retried}, Failed: ${res.failed}).`,
        });
      } else if (confirmAction.kind === 'digest') {
        const res = await triggerAdminDigestRunApi(token, confirmAction.frequency);
        setNotice({type: 'success', text: res.message});
      } else if (confirmAction.kind === 'retry') {
        const res = await retryAdminNotificationLogApi(token, confirmAction.logId);
        setNotice({type: 'success', text: res.message});
      }
      setConfirmAction(null);
      await Promise.all([loadSummary(), loadLogs()]);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Administrative action failed.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const maxEventBar = Math.max(
    1,
    overview?.events.published ?? 0,
    overview?.events.ongoing ?? 0,
    overview?.events.completed ?? 0,
    overview?.events.draft ?? 0,
    overview?.events.cancelled ?? 0
  );
  const maxInvBar = Math.max(
    1,
    overview?.invitations.yes ?? 0,
    overview?.invitations.maybe ?? 0,
    overview?.invitations.no ?? 0,
    overview?.invitations.unanswered ?? 0,
    overview?.invitations.expired ?? 0
  );

  return (
    <section
      aria-label="Platform engagement and notification monitoring"
      className="bg-surface border border-border-subtle rounded-xl p-6 space-y-6"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-border-subtle pb-4">
        <div>
          <h3 className="text-base font-semibold text-ink-primary flex items-center gap-2">
            <Activity className="w-4 h-4 text-sage" aria-hidden="true" />
            Platform Engagement &amp; Notification Monitoring
          </h3>
          <p className="text-xs text-ink-secondary mt-1">
            Aggregated invitation activity, event health, and sanitized email/in-app delivery telemetry. Individual student preferences and email bodies are never exposed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void loadSummary();
              void loadLogs();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-border-subtle rounded-lg bg-canvas hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction({kind: 'queue'})}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            Process Queue Batch
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction({kind: 'digest', frequency: 'both'})}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink-primary border border-border-subtle rounded-lg bg-surface hover:bg-surface-muted cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            Run Digests
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#991B1B]">
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            notice.type === 'success'
              ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
              : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading && !overview && !metrics ? (
        <div className="h-44 rounded-xl border border-border-subtle bg-canvas animate-pulse" />
      ) : (
        <>
          {/* Platform Engagement KPI Grid */}
          {overview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                {[
                  {label: 'Invitations', value: overview.invitations.total},
                  {label: 'Responses', value: overview.responses.total},
                  {label: 'YES', value: overview.invitations.yes, tone: 'text-[#166534]'},
                  {label: 'NO', value: overview.invitations.no, tone: 'text-[#991B1B]'},
                  {label: 'MAYBE', value: overview.invitations.maybe, tone: 'text-[#92400E]'},
                  {label: 'Events', value: overview.events.total},
                  {label: 'Waitlisted', value: overview.participation.waitlistedRegistrations},
                  {label: 'Completed', value: overview.participation.completedParticipants, tone: 'text-sage'},
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-0.5"
                  >
                    <div className="text-[11px] text-ink-secondary">{item.label}</div>
                    <div
                      className={`text-lg font-semibold font-mono tabular-nums ${
                        item.tone || 'text-ink-primary'
                      }`}
                    >
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid lg:grid-cols-2 gap-4">
                <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
                  <h4 className="text-xs font-semibold text-ink-primary">
                    Invitation Response Distribution
                  </h4>
                  <BarRow label="YES" value={overview.invitations.yes} max={maxInvBar} colorClass="bg-sage" />
                  <BarRow label="MAYBE" value={overview.invitations.maybe} max={maxInvBar} colorClass="bg-[#D97706]" />
                  <BarRow label="NO" value={overview.invitations.no} max={maxInvBar} colorClass="bg-[#DC2626]" />
                  <BarRow label="Unanswered" value={overview.invitations.unanswered} max={maxInvBar} colorClass="bg-[#9CA3AF]" />
                  <BarRow label="Expired" value={overview.invitations.expired} max={maxInvBar} colorClass="bg-[#D1D5DB]" />
                </div>

                <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
                  <h4 className="text-xs font-semibold text-ink-primary">
                    Event Lifecycle Statistics
                  </h4>
                  <BarRow label="Published" value={overview.events.published} max={maxEventBar} colorClass="bg-sage" />
                  <BarRow label="Ongoing" value={overview.events.ongoing} max={maxEventBar} colorClass="bg-[#2563EB]" />
                  <BarRow label="Completed" value={overview.events.completed} max={maxEventBar} colorClass="bg-[#166534]" />
                  <BarRow label="Draft" value={overview.events.draft} max={maxEventBar} colorClass="bg-[#9CA3AF]" />
                  <BarRow label="Cancelled" value={overview.events.cancelled} max={maxEventBar} colorClass="bg-[#DC2626]" />
                </div>
              </div>
            </div>
          )}

          {/* Notification Delivery Health */}
          {metrics && (
            <div className="space-y-3 pt-2 border-t border-border-subtle">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
                  <Mail className="w-4 h-4 text-sage" aria-hidden="true" />
                  Notification Delivery &amp; Queue Status
                </h4>
                <div className="text-[11px] font-mono tabular-nums text-ink-secondary flex flex-wrap gap-3">
                  <span>
                    Provider: <strong className="text-ink-primary">{metrics.mailer.provider}</strong>
                  </span>
                  <span>
                    Gmail Configured:{' '}
                    <strong className="text-ink-primary">
                      {metrics.mailer.gmailConfigured ? 'Yes' : 'No'}
                    </strong>
                  </span>
                  <span>
                    Worker:{' '}
                    <strong className="text-ink-primary">
                      {metrics.worker.running ? 'Running' : 'Idle'}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                {[
                  {label: 'In-App Total', value: metrics.totalNotifications},
                  {label: 'In-App Unread', value: metrics.inAppUnreadCount},
                  {label: 'Emails Sent', value: metrics.emails.sent, tone: 'text-[#166534]'},
                  {label: 'Pending', value: metrics.emails.pending, tone: 'text-[#92400E]'},
                  {label: 'Processing', value: metrics.emails.processing, tone: 'text-[#92400E]'},
                  {label: 'Failed', value: metrics.emails.failed, tone: metrics.emails.failed > 0 ? 'text-[#991B1B]' : 'text-ink-primary'},
                  {label: 'Total Retries', value: metrics.emails.totalRetryAttempts},
                  {label: 'Deferred Digest', value: metrics.emails.deferredDigest},
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-0.5"
                  >
                    <div className="text-[11px] text-ink-secondary">{stat.label}</div>
                    <div
                      className={`text-lg font-semibold font-mono tabular-nums ${
                        stat.tone || 'text-ink-primary'
                      }`}
                    >
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-ink-secondary font-mono tabular-nums">
                <span>Skipped (Pref/Promo): {metrics.emails.skippedPromotionalOrPref}</span>
                <span>Skipped (Quiet Hours): {metrics.emails.skippedQuietHours}</span>
                <span>Daily Digests: {metrics.digests.dailySent} sent / {metrics.digests.dailyQueued} queued</span>
                <span>Weekly Digests: {metrics.digests.weeklySent} sent / {metrics.digests.weeklyQueued} queued</span>
                {metrics.worker.lastTickAt && (
                  <span>Last Worker Tick: {formatDateTime(metrics.worker.lastTickAt)}</span>
                )}
              </div>

              {metrics.recentFailures.length > 0 && (
                <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#991B1B]">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    Recent Failed Deliveries ({metrics.recentFailures.length})
                  </div>
                  <div className="space-y-1.5">
                    {metrics.recentFailures.slice(0, 5).map((fail) => (
                      <div
                        key={fail.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7F1D1D] border-t border-[#FECACA]/70 pt-1.5 first:border-t-0 first:pt-0"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold">
                            {formatLabel(fail.notificationType)}
                          </span>{' '}
                          <span className="font-mono tabular-nums">
                            ({fail.attempts}/{fail.maxAttempts} attempts)
                          </span>
                          {fail.lastError && (
                            <span className="ml-2 text-[#991B1B]/90">
                              — {fail.lastError}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              kind: 'retry',
                              logId: fail.id,
                              subject: formatLabel(fail.notificationType),
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface border border-[#FECACA] text-[#991B1B] font-medium hover:bg-[#FEE2E2] cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          Retry
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Sanitized Notification Delivery Logs */}
      <div className="space-y-3 pt-2 border-t border-border-subtle">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h4 className="text-sm font-semibold text-ink-primary">
            Sanitized Notification Logs ({logsPagination.total})
          </h4>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter notification logs by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="sent">Sent</option>
              <option value="pending">Pending</option>
              <option value="processing">Processing</option>
              <option value="failed">Failed</option>
              <option value="deferred_digest">Deferred Digest</option>
              <option value="skipped_pref">Skipped (Preference)</option>
              <option value="skipped_quiet_hours">Skipped (Quiet Hours)</option>
            </select>
            <select
              aria-label="Filter notification logs by channel"
              value={channelFilter}
              onChange={(e) => {
                setChannelFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
            >
              <option value="">All Channels</option>
              <option value="email">Email</option>
              <option value="in_app">In-App</option>
            </select>
          </div>
        </div>

        {logsLoading ? (
          <div className="h-28 rounded-lg border border-border-subtle bg-canvas animate-pulse" />
        ) : logs.length === 0 ? (
          <div className="rounded-lg border border-border-subtle bg-canvas p-6 text-center text-xs text-ink-secondary">
            No notification logs found for this filter.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border-subtle">
            <table className="w-full text-left text-xs">
              <thead className="bg-canvas text-ink-secondary border-b border-border-subtle">
                <tr>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Channel</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Attempts</th>
                  <th className="px-3 py-2 font-medium">Subject / Error</th>
                  <th className="px-3 py-2 font-medium">Updated</th>
                  <th className="px-3 py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-canvas/50">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-medium text-ink-primary">
                        {formatLabel(log.notificationType)}
                      </div>
                      <div className="text-[11px] text-ink-secondary">
                        {log.priority === 'important' ? 'Important' : 'Standard'} ·{' '}
                        {formatLabel(log.category)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 uppercase font-mono text-[11px] text-ink-secondary">
                      {log.channel}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`font-semibold ${logStatusTone(log.status)}`}>
                        {formatLabel(log.status)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-ink-secondary">
                      {log.attempts}/{log.maxAttempts}
                    </td>
                    <td className="px-3 py-2.5 max-w-xs">
                      <div className="truncate text-ink-primary" title={log.subject}>
                        {log.subject || '—'}
                      </div>
                      {log.lastError && (
                        <div
                          className="truncate text-[11px] text-[#991B1B]"
                          title={log.lastError}
                        >
                          {log.lastError}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                      {formatDateTime(log.updatedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {log.channel === 'email' && log.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              kind: 'retry',
                              logId: log.id,
                              subject: log.subject || formatLabel(log.notificationType),
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md hover:bg-[#FEE2E2] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          Retry
                        </button>
                      ) : (
                        <span className="text-ink-secondary">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {logsPagination.totalPages > 1 && (
          <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
            <span>
              Page {logsPagination.page} of {logsPagination.totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= logsPagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm notification monitoring action"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4">
            <h4 className="text-base font-semibold text-ink-primary">
              {confirmAction.kind === 'queue'
                ? 'Process Notification Queue Batch?'
                : confirmAction.kind === 'digest'
                  ? 'Run Pending Notification Digests?'
                  : 'Re-Queue Failed Email Delivery?'}
            </h4>
            <p className="text-xs text-ink-secondary">
              {confirmAction.kind === 'queue'
                ? 'Claims and dispatches up to 15 eligible pending email notifications through the Gmail API transport.'
                : confirmAction.kind === 'digest'
                  ? 'Compiles and queues pending daily and weekly promotional digest emails for opted-in students.'
                  : `Resets delivery status to pending for "${confirmAction.subject}" and logs an administrative audit event.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-3.5 py-2 text-xs border border-border-subtle rounded-lg bg-surface hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void runConfirmedAction()}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                {actionBusy ? 'Working...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
