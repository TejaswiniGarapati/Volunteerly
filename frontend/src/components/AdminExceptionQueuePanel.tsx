import React, {useCallback, useEffect, useState} from 'react';
import {AlertTriangle, RefreshCw, ShieldCheck} from 'lucide-react';
import {
  fetchAdminUnifiedExceptionsApi,
  updateAdminVerificationWorkflowStateApi,
} from '../services/api';

interface AdminExceptionQueuePanelProps {
  token: string | null;
}

export const AdminExceptionQueuePanel: React.FC<AdminExceptionQueuePanelProps> = ({
  token,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [targetUserId, setTargetUserId] = useState('');
  const [nextState, setNextState] = useState('verified');
  const [verifySigning, setVerifySigning] = useState(false);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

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

  useEffect(() => {
    void load();
  }, [load]);

  const handleWorkflowUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await updateAdminVerificationWorkflowStateApi(token, targetUserId.trim(), {
        nextState,
        reason: reason.trim() || undefined,
        verifySigningAuthority: verifySigning || undefined,
      });
      setMsg(`Workflow state updated to '${nextState}'.`);
      setTargetUserId('');
      setReason('');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  return (
    <div className="mt-6 space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
            <h3 className="text-base font-semibold text-slate-900">Unified Exception Queue</h3>
            {data && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {data.total} item(s)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {data?.counts && (
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
            {Object.entries(data.counts).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                <p className="truncate text-[10px] uppercase text-slate-500">
                  {k.replace(/_/g, ' ')}
                </p>
                <p className="text-base font-bold text-slate-900">{String(v)}</p>
              </div>
            ))}
          </div>
        )}

        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {(data?.exceptions || []).length === 0 ? (
            <p className="p-4 text-xs text-slate-500">No open platform exceptions detected.</p>
          ) : (
            (data?.exceptions || []).slice(0, 20).map((ex: any) => (
              <div key={ex.id} className="flex flex-wrap items-start justify-between gap-2 p-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        ex.severity === 'critical'
                          ? 'bg-rose-100 text-rose-800'
                          : ex.severity === 'warning'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {ex.severity}
                    </span>
                    <span className="font-semibold text-slate-900">{ex.title}</span>
                  </div>
                  <p className="text-slate-600">{ex.message}</p>
                </div>
                <span className="text-[10px] text-slate-400">
                  {new Date(ex.detectedAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <h3 className="text-base font-semibold text-slate-900">
            Verification Workflow State Transition
          </h3>
        </div>
        <form onSubmit={handleWorkflowUpdate} className="grid gap-2 text-xs sm:grid-cols-4">
          <input
            type="text"
            required
            placeholder="User ID"
            value={targetUserId}
            onChange={(e) => setTargetUserId(e.target.value)}
            className="rounded border border-slate-300 px-2.5 py-1.5"
          />
          <select
            value={nextState}
            onChange={(e) => setNextState(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1.5"
          >
            <option value="under_review">under_review</option>
            <option value="verified">verified</option>
            <option value="rejected">rejected</option>
            <option value="re_verification_required">re_verification_required</option>
            <option value="suspended">suspended</option>
            <option value="revoked">revoked</option>
          </select>
          <input
            type="text"
            placeholder="Audit reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded border border-slate-300 px-2.5 py-1.5"
          />
          <button
            type="submit"
            className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700"
          >
            Apply State
          </button>
          <label className="col-span-full flex items-center gap-2 text-[11px] text-slate-700">
            <input
              type="checkbox"
              checked={verifySigning}
              onChange={(e) => setVerifySigning(e.target.checked)}
            />
            For NGOs: independently confirm authorized signing authority proof
          </label>
          {msg && <p className="col-span-full text-[11px] text-emerald-700">{msg}</p>}
        </form>
      </div>
    </div>
  );
};
