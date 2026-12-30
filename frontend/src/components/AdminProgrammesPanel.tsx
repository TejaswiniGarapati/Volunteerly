import {useCallback, useEffect, useState} from 'react';
import {AlertTriangle, Eye, RefreshCw, ShieldCheck, X} from 'lucide-react';
import {
  fetchAdminProgrammePermissionDocBlob,
  fetchAdminProgrammesOverviewApi,
  reviewAdminProgrammeApi,
  reviewAdminProgrammeReportApi,
  updateAdminSafeguardingIncidentApi,
  type CommunityProgrammeDto,
  type ProgrammeReportDto,
  type SafeguardingIncidentDto,
} from '../services/api';

function formatLabel(value?: string | null): string {
  if (!value) return '—';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function statusTone(status: string): string {
  switch (status) {
    case 'active':
    case 'admin_verified':
    case 'completed':
    case 'resolved':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'pending_admin_review':
    case 'ngo_reported':
    case 'under_review':
    case 'admin_reviewed':
    case 'open':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'rejected':
    case 'cancelled':
    case 'paused':
    case 'escalated':
    case 'critical':
    case 'high':
      return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

export function AdminProgrammesPanel({token}: {token: string | null}) {
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{type: 'success' | 'error'; text: string} | null>(null);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [programmes, setProgrammes] = useState<CommunityProgrammeDto[]>([]);
  const [reports, setReports] = useState<ProgrammeReportDto[]>([]);
  const [incidents, setIncidents] = useState<SafeguardingIncidentDto[]>([]);
  const [flaggedCheckIns, setFlaggedCheckIns] = useState<
    Array<{_id: string; programmeId: string; sessionDateKey: string; flaggedIrregularity: string; calculatedHours: number}>
  >([]);
  const [activeTab, setActiveTab] = useState<'programmes' | 'reports' | 'incidents' | 'irregularities'>('programmes');
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [previewDoc, setPreviewDoc] = useState<{url: string; name: string; mimeType: string} | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminProgrammesOverviewApi(token);
      setStatusCounts(res.statusCounts || {});
      setProgrammes(res.programmes || []);
      setReports(res.reports || []);
      setIncidents(res.incidents || []);
      setFlaggedCheckIns(res.flaggedCheckIns || []);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load community programme monitoring data.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleReviewProgramme(
    programmeId: string,
    action: 'approve' | 'reject' | 'request_documents' | 'pause' | 'resume' | 'complete' | 'cancel'
  ) {
    setBanner(null);
    try {
      const res = await reviewAdminProgrammeApi(token, programmeId, action, reasonById[programmeId] || '');
      setBanner({
        type: 'success',
        text: `Programme ${formatLabel(action)} completed. Sessions generated: ${res.sessionsCreated}, volunteers notified: ${res.notifiedCount}.`,
      });
      await load();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to review programme.',
      });
    }
  }

  async function handleOpenDoc(programmeId: string, docId: string, name: string, mimeType: string) {
    setBanner(null);
    try {
      const blob = await fetchAdminProgrammePermissionDocBlob(token, programmeId, docId);
      const url = URL.createObjectURL(blob);
      setPreviewDoc({url, name, mimeType});
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to open private permission document.',
      });
    }
  }

  async function handleReviewReport(reportId: string, status: string) {
    setBanner(null);
    try {
      await reviewAdminProgrammeReportApi(token, reportId, status, reasonById[reportId] || '');
      setBanner({type: 'success', text: `Report updated to ${formatLabel(status)}.`});
      await load();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to review report.',
      });
    }
  }

  async function handleUpdateIncident(incidentId: string, status: string) {
    setBanner(null);
    try {
      await updateAdminSafeguardingIncidentApi(token, incidentId, status, reasonById[incidentId] || '');
      setBanner({type: 'success', text: `Incident status updated to ${formatLabel(status)}.`});
      await load();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update incident.',
      });
    }
  }

  return (
    <section className="rounded-xl border border-border-subtle bg-surface p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink-primary flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" />
            Community Development Programme Monitoring
          </h2>
          <p className="text-xs text-ink-secondary mt-0.5">
            Review NGO ongoing programmes, inspect private permission proofs, verify periodic reports (NGO Reported vs Admin Verified), manage safeguarding incidents, and audit flagged attendance irregularities.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted hover:bg-canvas cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {banner && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between ${
            banner.type === 'success'
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline cursor-pointer">Dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        {['pending_admin_review', 'active', 'paused', 'completed', 'rejected'].map((st) => (
          <div key={st} className="rounded-lg border border-border-subtle bg-surface-muted p-3">
            <div className="text-ink-secondary">{formatLabel(st)}</div>
            <div className="text-lg font-semibold text-ink-primary tabular-nums">{statusCounts[st] || 0}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border-subtle pb-2">
        {(
          [
            ['programmes', `Programmes (${programmes.length})`],
            ['reports', `Reports (${reports.length})`],
            ['incidents', `Safeguarding Incidents (${incidents.length})`],
            ['irregularities', `Flagged Check-Ins (${flaggedCheckIns.length})`],
          ] as Array<[typeof activeTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
              activeTab === id
                ? 'bg-ink-primary text-surface border-ink-primary'
                : 'bg-surface-muted text-ink-secondary border-border-subtle'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-xs text-ink-secondary py-6 text-center">Loading monitoring data…</div>
      ) : activeTab === 'programmes' ? (
        programmes.length === 0 ? (
          <div className="text-xs text-ink-secondary py-6 text-center">No community development programmes submitted yet.</div>
        ) : (
          <div className="space-y-3">
            {programmes.map((p) => (
              <div key={p._id} className="rounded-lg border border-border-subtle p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-ink-secondary">{p.programmeCode}</span>
                      <span className="font-semibold text-sm text-ink-primary">{p.name}</span>
                      <span className={`px-2 py-0.5 rounded border font-medium ${statusTone(p.status)}`}>
                        {formatLabel(p.status)}
                      </span>
                    </div>
                    <div className="text-ink-secondary mt-0.5">
                      {p.ngoName || 'NGO'} ({p.ngoPlatformId || '—'}) · {p.sectorDisplay} · {p.institutionName || '—'} · {p.location.district}, {p.location.state}
                    </div>
                  </div>
                  <div className="text-right text-ink-secondary">
                    <div>Volunteers: {p.approvedVolunteerCount}/{p.requirements.volunteersRequired}</div>
                    <div>6-point safeguarding: {p.safeguarding.declarationAccepted ? 'Accepted' : 'Incomplete'}</div>
                  </div>
                </div>

                {p.safeguarding.permissionDocuments?.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {p.safeguarding.permissionDocuments.map((doc) => (
                      <button
                        key={doc._id}
                        type="button"
                        onClick={() => void handleOpenDoc(p._id, doc._id, doc.originalName, doc.mimeType)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] cursor-pointer"
                      >
                        <Eye className="h-3 w-3" />
                        Preview: {doc.originalName}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={reasonById[p._id] || ''}
                    onChange={(e) => setReasonById((prev) => ({...prev, [p._id]: e.target.value}))}
                    placeholder="Admin review note / reason"
                    className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border border-border-subtle bg-surface-muted"
                  />
                  {['pending_admin_review', 'documents_requested', 'changes_requested'].includes(p.status) && (
                    <>
                      <button type="button" onClick={() => void handleReviewProgramme(p._id, 'approve')} className="px-2.5 py-1 rounded bg-[#166534] text-white cursor-pointer">Approve</button>
                      <button type="button" onClick={() => void handleReviewProgramme(p._id, 'request_documents')} className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer">Request Docs</button>
                      <button type="button" onClick={() => void handleReviewProgramme(p._id, 'reject')} className="px-2.5 py-1 rounded bg-[#991B1B] text-white cursor-pointer">Reject</button>
                    </>
                  )}
                  {p.status === 'active' && (
                    <>
                      <button type="button" onClick={() => void handleReviewProgramme(p._id, 'pause')} className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer">Pause</button>
                      <button type="button" onClick={() => void handleReviewProgramme(p._id, 'complete')} className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer">Complete</button>
                      <button type="button" onClick={() => void handleReviewProgramme(p._id, 'cancel')} className="px-2.5 py-1 rounded bg-[#991B1B] text-white cursor-pointer">Cancel</button>
                    </>
                  )}
                  {p.status === 'paused' && (
                    <button type="button" onClick={() => void handleReviewProgramme(p._id, 'resume')} className="px-2.5 py-1 rounded bg-[#166534] text-white cursor-pointer">Resume</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeTab === 'reports' ? (
        reports.length === 0 ? (
          <div className="text-xs text-ink-secondary py-6 text-center">No progress reports submitted yet.</div>
        ) : (
          <div className="space-y-2.5">
            {reports.map((rep) => (
              <div key={rep._id} className="rounded-lg border border-border-subtle p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{rep.periodLabel} (v{rep.version})</span>
                  <span className={`px-2 py-0.5 rounded border font-medium ${statusTone(rep.verificationStatus)}`}>
                    {formatLabel(rep.verificationStatus)}
                  </span>
                </div>
                <div className="text-ink-secondary">{rep.activitiesCovered}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={reasonById[rep._id] || ''}
                    onChange={(e) => setReasonById((prev) => ({...prev, [rep._id]: e.target.value}))}
                    placeholder="Verification note"
                    className="flex-1 min-w-[180px] px-2.5 py-1 rounded border border-border-subtle bg-surface-muted"
                  />
                  <button type="button" onClick={() => void handleReviewReport(rep._id, 'admin_verified')} className="px-2.5 py-1 rounded bg-[#166534] text-white cursor-pointer">Verify</button>
                  <button type="button" onClick={() => void handleReviewReport(rep._id, 'admin_reviewed')} className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer">Mark Reviewed</button>
                  <button type="button" onClick={() => void handleReviewReport(rep._id, 'changes_requested')} className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer">Request Changes</button>
                  <button type="button" onClick={() => void handleReviewReport(rep._id, 'rejected')} className="px-2.5 py-1 rounded bg-[#991B1B] text-white cursor-pointer">Reject</button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeTab === 'incidents' ? (
        incidents.length === 0 ? (
          <div className="text-xs text-ink-secondary py-6 text-center">No safeguarding incidents reported.</div>
        ) : (
          <div className="space-y-2.5">
            {incidents.map((inc) => (
              <div key={inc._id} className="rounded-lg border border-border-subtle p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary inline-flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-[#991B1B]" />
                    {inc.summary}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className={`px-2 py-0.5 rounded border font-medium ${statusTone(inc.severity)}`}>
                      {formatLabel(inc.severity)}
                    </span>
                    <span className={`px-2 py-0.5 rounded border font-medium ${statusTone(inc.status)}`}>
                      {formatLabel(inc.status)}
                    </span>
                  </div>
                </div>
                <div className="text-ink-secondary">{inc.details}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={reasonById[inc._id] || ''}
                    onChange={(e) => setReasonById((prev) => ({...prev, [inc._id]: e.target.value}))}
                    placeholder="Resolution / escalation note"
                    className="flex-1 min-w-[180px] px-2.5 py-1 rounded border border-border-subtle bg-surface-muted"
                  />
                  <button type="button" onClick={() => void handleUpdateIncident(inc._id, 'under_review')} className="px-2.5 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer">Under Review</button>
                  <button type="button" onClick={() => void handleUpdateIncident(inc._id, 'escalated')} className="px-2.5 py-1 rounded bg-[#991B1B] text-white cursor-pointer">Escalate</button>
                  <button type="button" onClick={() => void handleUpdateIncident(inc._id, 'resolved')} className="px-2.5 py-1 rounded bg-[#166534] text-white cursor-pointer">Resolve</button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : flaggedCheckIns.length === 0 ? (
        <div className="text-xs text-ink-secondary py-6 text-center">No flagged attendance irregularities detected.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-border-subtle text-ink-secondary">
              <tr>
                <th className="py-2 pr-3">Session Date</th>
                <th className="py-2 pr-3">Hours Calculated</th>
                <th className="py-2">Irregularity Flag</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {flaggedCheckIns.map((ci) => (
                <tr key={ci._id}>
                  <td className="py-2 pr-3 font-mono">{ci.sessionDateKey}</td>
                  <td className="py-2 pr-3 tabular-nums">{ci.calculatedHours.toFixed(2)} hrs</td>
                  <td className="py-2 text-[#991B1B]">{ci.flaggedIrregularity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {previewDoc && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-surface border border-border-subtle rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-border-subtle flex items-center justify-between">
              <div className="text-sm font-semibold text-ink-primary truncate">
                Private Permission Evidence · {previewDoc.name}
              </div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewDoc.url);
                  setPreviewDoc(null);
                }}
                className="p-1 rounded hover:bg-surface-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 p-4 bg-canvas overflow-auto flex items-center justify-center min-h-[60vh]">
              {previewDoc.mimeType.includes('pdf') ? (
                <iframe src={previewDoc.url} title={previewDoc.name} className="w-full h-[70vh] rounded border border-border-subtle bg-white" />
              ) : (
                <img src={previewDoc.url} alt={previewDoc.name} className="max-h-[70vh] object-contain rounded border border-border-subtle" />
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
