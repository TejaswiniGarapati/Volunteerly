import {useCallback, useEffect, useState} from 'react';
import {AlertTriangle, CheckCircle2, Play, RefreshCw} from 'lucide-react';
import {useAutoRefresh} from '../hooks/useAutoRefresh';
import {
  fetchAdminAutomationStatusApi,
  resolveAdminEventAnomalyApi,
  retryAdminAutomationJobApi,
  runAdminAutomationTickApi,
  type AdminAutomationStatusDto,
} from '../services/api';

interface AdminAutomationPanelProps {
  token: string | null;
}

export function AdminAutomationPanel({token}: AdminAutomationPanelProps) {
  const [data, setData] = useState<AdminAutomationStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [anomalyNotes, setAnomalyNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{type: 'success' | 'error'; text: string} | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminAutomationStatusApi(token);
      setData(res.automation);
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load workflow automation status.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useAutoRefresh(load, {intervalMs: 45_000});

  const handleRunNow = async () => {
    setRunning(true);
    setMessage(null);
    try {
      const res = await runAdminAutomationTickApi(token, false);
      setMessage({
        type: 'success',
        text: res.skipped
          ? res.reason || 'Another automation run is already active.'
          : 'Lifecycle automation sweep completed successfully.',
      });
      await load();
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to execute automation sweep.',
      });
    } finally {
      setRunning(false);
    }
  };

  const handleRetryJob = async (jobKey: string) => {
    setRetrying(true);
    setMessage(null);
    try {
      const res = await retryAdminAutomationJobApi(token, jobKey);
      setMessage({type: 'success', text: res.message});
      await load();
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to retry automation job.',
      });
    } finally {
      setRetrying(false);
    }
  };

  const handleResolveAnomaly = async (
    eventId: string,
    code: string,
    entityId: string,
    action: 'resolve' | 'escalate' | 'reject'
  ) => {
    const key = `${eventId}:${code}:${entityId}`;
    const note = (anomalyNotes[key] || '').trim();
    if ((action === 'escalate' || action === 'reject') && note.length < 5) {
      setMessage({
        type: 'error',
        text: 'Enter a clear reason (at least 5 characters) before escalating or rejecting an exception.',
      });
      return;
    }
    setResolvingKey(key);
    setMessage(null);
    try {
      await resolveAdminEventAnomalyApi(token, eventId, {
        code,
        entityId,
        action,
        note: note || `Reviewed (${action}) by administrator.`,
      });
      setAnomalyNotes((prev) => {
        const next = {...prev};
        delete next[key];
        return next;
      });
      setMessage({
        type: 'success',
        text:
          action === 'escalate'
            ? `Escalated '${code}' as critical.`
            : action === 'reject'
              ? `Rejected anomaly '${code}' with audit note.`
              : `Marked '${code}' as resolved.`,
      });
      await load();
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update anomaly.',
      });
    } finally {
      setResolvingKey(null);
    }
  };

  return (
    <section className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink-primary">
            Workflow Automation & Review Queue
          </h2>
          <p className="text-xs text-ink-secondary mt-0.5">
            Monitors automated event lifecycle transitions, waitlist offers, task reminders, reward sync, and flagged exceptions requiring human review.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-canvas border border-border-subtle rounded-lg hover:bg-surface-muted disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleRetryJob('lifecycle_sweep')}
            disabled={retrying}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-canvas border border-border-subtle rounded-lg hover:bg-surface-muted disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
            {retrying ? 'Retrying…' : 'Retry Failed Jobs'}
          </button>
          <button
            type="button"
            onClick={() => void handleRunNow()}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] disabled:opacity-60 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            {running ? 'Running…' : 'Run Sweep'}
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`rounded-lg px-3.5 py-2.5 text-xs ${
            message.type === 'success'
              ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
              : 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]'
          }`}
        >
          {message.text}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-canvas border border-border-subtle rounded-lg p-3">
              <div className="text-[11px] uppercase tracking-wide text-ink-secondary">
                Last Run
              </div>
              <div className="text-sm font-semibold text-ink-primary mt-1">
                {data.lastSucceededAt
                  ? new Date(data.lastSucceededAt).toLocaleString()
                  : 'Not yet run'}
              </div>
            </div>
            <div className="bg-canvas border border-border-subtle rounded-lg p-3">
              <div className="text-[11px] uppercase tracking-wide text-ink-secondary">
                Total Runs
              </div>
              <div className="text-sm font-semibold text-ink-primary mt-1">
                {data.totalRuns}
              </div>
            </div>
            <div className="bg-canvas border border-border-subtle rounded-lg p-3">
              <div className="text-[11px] uppercase tracking-wide text-ink-secondary">
                Queued Emails
              </div>
              <div className="text-sm font-semibold text-ink-primary mt-1">
                {(data.notificationQueue.pending || 0) + (data.notificationQueue.retry || 0)}
              </div>
            </div>
            <div className="bg-canvas border border-border-subtle rounded-lg p-3">
              <div className="text-[11px] uppercase tracking-wide text-ink-secondary">
                Open Exceptions
              </div>
              <div className="text-sm font-semibold text-ink-primary mt-1">
                {data.openAnomalyCount}
              </div>
            </div>
          </div>

          {data.anomalies.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3.5 py-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              No unresolved safety, attendance, shortage, or credit anomalies detected.
            </div>
          ) : (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-ink-primary">
                Flagged Items Requiring Human Review
              </h3>
              <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg overflow-hidden">
                {data.anomalies.slice(0, 12).map((item) => {
                  const key = `${item.eventId}:${item.code}:${item.entityId}`;
                  return (
                    <div key={key} className="p-3 bg-canvas space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-ink-primary">
                            <AlertTriangle
                              className={`h-3.5 w-3.5 shrink-0 ${
                                item.severity === 'critical'
                                  ? 'text-[#B91C1C]'
                                  : 'text-[#B45309]'
                              }`}
                            />
                            <span>{item.eventTitle}</span>
                            <span className="text-[11px] text-ink-secondary">
                              ({item.code})
                            </span>
                            {item.severity === 'critical' && (
                              <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#991B1B]">
                                Critical
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-ink-secondary">{item.message}</p>
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          maxLength={400}
                          placeholder="Audit note (required, min 5 chars, for Escalate or Reject)..."
                          value={anomalyNotes[key] || ''}
                          onChange={(e) =>
                            setAnomalyNotes((prev) => ({...prev, [key]: e.target.value}))
                          }
                          className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-surface border border-border-subtle rounded-md focus:outline-none focus:border-sage"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={resolvingKey === key}
                            onClick={() =>
                              void handleResolveAnomaly(item.eventId, item.code, item.entityId, 'resolve')
                            }
                            className="px-2.5 py-1 text-xs font-medium bg-surface border border-[#BBF7D0] text-[#166534] rounded-md hover:bg-[#F0FDF4] disabled:opacity-60 cursor-pointer"
                          >
                            Resolve
                          </button>
                          <button
                            type="button"
                            disabled={resolvingKey === key}
                            onClick={() =>
                              void handleResolveAnomaly(item.eventId, item.code, item.entityId, 'escalate')
                            }
                            className="px-2.5 py-1 text-xs font-medium bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md hover:bg-[#FEF3C7] disabled:opacity-60 cursor-pointer"
                          >
                            Escalate
                          </button>
                          <button
                            type="button"
                            disabled={resolvingKey === key}
                            onClick={() =>
                              void handleResolveAnomaly(item.eventId, item.code, item.entityId, 'reject')
                            }
                            className="px-2.5 py-1 text-xs font-medium bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-md hover:bg-[#FEE2E2] disabled:opacity-60 cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
