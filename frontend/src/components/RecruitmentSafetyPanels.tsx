import {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  acknowledgeStudentEventSafetyApi,
  authorizeAdminExtraExtensionApi,
  decideAdminScheduleExceptionApi,
  extendNgoEventTwoDaysApi,
  fetchAdminRecruitmentOversightApi,
  fetchNgoSafetyDeclarationApi,
  fetchNgoSelectionBoardApi,
  fetchStudentEventRecruitmentApi,
  recalculateNgoSelectionScoresApi,
  requestNgoScheduleExceptionApi,
  reviewAdminSafetyDeclarationApi,
  submitNgoSafetyDeclarationApi,
  waitlistNgoRegistrationApi,
  type AdminRecruitmentOversightDto,
  type NgoSelectionBoardDto,
  type StudentEventRecruitmentDto,
} from '../services/api';

function formatCountdown(ms: number): string {
  if (ms <= 0) return 'Ended';
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  if (days > 0) return `${days}d ${hours}h`;
  return `${Math.max(1, hours)}h`;
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

// ============================================================================
// STUDENT: Event Recruitment Window, Distance & Safety Acknowledgement
// ============================================================================

export function StudentEventRecruitmentCard({
  token,
  eventId,
  onBanner,
}: {
  token: string | null;
  eventId: string;
  onBanner?: (b: {type: 'success' | 'error'; text: string}) => void;
}) {
  const [data, setData] = useState<StudentEventRecruitmentDto | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchStudentEventRecruitmentApi(token, eventId);
      setData(res.recruitment);
      setChecked(res.recruitment.safetyAcknowledged);
    } catch {
      setData(null);
    }
  }, [token, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return null;

  const handleAck = async () => {
    if (!checked || saving) return;
    setSaving(true);
    try {
      await acknowledgeStudentEventSafetyApi(token, eventId, true);
      onBanner?.({type: 'success', text: 'Event safety instructions acknowledged.'});
      await load();
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save acknowledgement.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 p-3.5 rounded-lg border border-border-subtle bg-canvas space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-3 text-ink-secondary">
        <span className="inline-flex items-center gap-1 font-medium text-ink-primary">
          <CalendarClock className="w-3.5 h-3.5 text-sage" />
          Status: <span className="capitalize">{data.recruitmentStatus}</span>
        </span>
        {data.msUntilOpen > 0 && (
          <span>Opens in {formatCountdown(data.msUntilOpen)}</span>
        )}
        {data.msUntilOpen <= 0 && data.msUntilClose > 0 && (
          <span>Closes in {formatCountdown(data.msUntilClose)}</span>
        )}
        <span className="inline-flex items-center gap-1">
          <MapPin className="w-3.5 h-3.5 text-sage" />
          {data.distance.proximityLabel}
        </span>
        {data.myRegistration?.waitlistPosition && (
          <span className="font-medium text-amber-800">
            Waitlist #{data.myRegistration.waitlistPosition}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1.5 border-t border-border-subtle/70 font-mono tabular-nums text-[11px]">
        <div>
          <div className="font-sans text-ink-secondary">Apps Open</div>
          <div className="text-ink-primary">{fmtDate(data.applicationOpenAt)}</div>
        </div>
        <div>
          <div className="font-sans text-ink-secondary">Original Close</div>
          <div className="text-ink-primary">
            {fmtDate(data.originalApplicationCloseAt || data.applicationCloseAt)}
          </div>
        </div>
        <div>
          <div className="font-sans text-ink-secondary">Extended Close</div>
          <div className="text-ink-primary">
            {data.extendedApplicationCloseAt ? fmtDate(data.extendedApplicationCloseAt) : '—'}
          </div>
        </div>
        <div>
          <div className="font-sans text-ink-secondary">
            Event Date ({data.eventTimezone})
          </div>
          <div className="text-ink-primary">{fmtDate(data.startDate)}</div>
        </div>
      </div>

      {data.isOutdoor && (
        <div className="p-2.5 rounded-md border border-amber-200 bg-amber-50/70 space-y-2">
          <div className="flex items-center gap-1.5 font-semibold text-amber-900">
            <ShieldAlert className="w-3.5 h-3.5" />
            Outdoor Event Safety Instructions ({data.safetyPolicyVersion})
          </div>
          <p className="text-amber-950 whitespace-pre-wrap">
            {data.safetyInstructions ||
              'Follow organizer supervision, carry hydration, wear suitable footwear, and check out via QR before leaving.'}
          </p>
          {data.safetyAcknowledged ? (
            <div className="inline-flex items-center gap-1 text-emerald-800 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Acknowledged on {fmtDate(data.safetyAcknowledgedAt)}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <label className="inline-flex items-center gap-1.5 text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />
                I have read and understood these safety instructions
              </label>
              <button
                type="button"
                disabled={!checked || saving}
                onClick={() => void handleAck()}
                className="px-2.5 py-1 rounded bg-sage text-white font-medium disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Acknowledge'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// NGO: Selection Board, 2-Day Extension & Outdoor Safety Declaration
// ============================================================================

export function NgoRecruitmentSafetyPanel({
  token,
  eventId,
  onEventChanged,
  onBanner,
}: {
  token: string | null;
  eventId: string;
  onEventChanged?: () => void;
  onBanner: (b: {type: 'success' | 'error'; text: string}) => void;
}) {
  const [board, setBoard] = useState<NgoSelectionBoardDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [extensionReason, setExtensionReason] = useState('');
  const [exceptionReason, setExceptionReason] = useState('');

  // Outdoor safety state
  const [disclaimerText, setDisclaimerText] = useState('');
  const [ackCount, setAckCount] = useState(0);
  const [disclaimerChecked, setDisclaimerChecked] = useState(false);
  const [safetyInstructions, setSafetyInstructions] = useState('');
  const [docUrlsText, setDocUrlsText] = useState('');
  const [history, setHistory] = useState<Array<{policyVersion: string; acceptedAt: string; summary: string}>>([]);
  const [resp, setResp] = useState({
    safeVenueAndPermissions: false,
    safeVenueNotes: '',
    riskAssessmentAndWeather: false,
    riskAssessmentNotes: '',
    volunteerSupervision: false,
    supervisionNotes: '',
    firstAidAndEmergency: false,
    firstAidNotes: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    emergencyContactRole: 'Site Coordinator',
    transportationProvided: false,
    transportationSafety: false,
    transportationNotes: '',
    attendanceAndSafeDeparture: false,
    departureNotes: '',
    incidentReportingAndEscalation: false,
    incidentNotes: '',
    volunteerReleaseProcedures: false,
    releaseNotes: '',
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, sRes] = await Promise.all([
        fetchNgoSelectionBoardApi(token, eventId),
        fetchNgoSafetyDeclarationApi(token, eventId),
      ]);
      setBoard(bRes);
      setDisclaimerText(sRes.disclaimerText);
      setAckCount(sRes.studentAcknowledgementsCount || 0);
      if (sRes.declaration) {
        setDisclaimerChecked(Boolean(sRes.declaration.disclaimerAcknowledged));
        setSafetyInstructions(sRes.declaration.safetyInstructions || '');
        setDocUrlsText((sRes.declaration.supportingDocumentUrls || []).join('\n'));
        setHistory(sRes.declaration.history || []);
        setResp((prev) => ({
          ...prev,
          ...sRes.declaration!.declarationResponses,
        }));
      }
    } catch (err) {
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load recruitment & safety panel.',
      });
    } finally {
      setLoading(false);
    }
  }, [token, eventId, onBanner]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleScore = async () => {
    setBusy(true);
    try {
      const res = await recalculateNgoSelectionScoresApi(token, eventId);
      onBanner({type: 'success', text: res.message});
      await loadAll();
    } catch (err) {
      onBanner({type: 'error', text: err instanceof Error ? err.message : 'Scoring failed.'});
    } finally {
      setBusy(false);
    }
  };

  const handleWaitlist = async (regId: string) => {
    setBusy(true);
    try {
      const res = await waitlistNgoRegistrationApi(token, regId, 'Placed on overflow waitlist.');
      onBanner({type: 'success', text: res.message});
      await loadAll();
      onEventChanged?.();
    } catch (err) {
      onBanner({type: 'error', text: err instanceof Error ? err.message : 'Waitlist update failed.'});
    } finally {
      setBusy(false);
    }
  };

  const handleExtend = async () => {
    setBusy(true);
    try {
      const res = await extendNgoEventTwoDaysApi(token, eventId, extensionReason);
      onBanner({type: 'success', text: res.message});
      setExtensionReason('');
      await loadAll();
      onEventChanged?.();
    } catch (err) {
      onBanner({type: 'error', text: err instanceof Error ? err.message : 'Extension failed.'});
    } finally {
      setBusy(false);
    }
  };

  const handleRequestException = async () => {
    setBusy(true);
    try {
      const res = await requestNgoScheduleExceptionApi(token, eventId, exceptionReason);
      onBanner({type: 'success', text: res.message});
      setExceptionReason('');
      await loadAll();
      onEventChanged?.();
    } catch (err) {
      onBanner({type: 'error', text: err instanceof Error ? err.message : 'Exception request failed.'});
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSafety = async () => {
    setBusy(true);
    try {
      const urls = docUrlsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await submitNgoSafetyDeclarationApi(token, eventId, {
        disclaimerAcknowledged: disclaimerChecked,
        safetyInstructions,
        supportingDocumentUrls: urls,
        declarationResponses: resp,
      });
      onBanner({type: 'success', text: res.message});
      await loadAll();
      onEventChanged?.();
    } catch (err) {
      onBanner({type: 'error', text: err instanceof Error ? err.message : 'Safety submission failed.'});
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-ink-secondary">Loading recruitment controls &amp; safety agreement...</div>;
  }

  return (
    <div className="space-y-6">
      {board && (
        <section className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-ink-primary flex items-center gap-2">
                <Users className="w-4 h-4 text-sage" />
                Recruitment Timeline, Underflow &amp; Selection Scoring
              </h3>
              <p className="text-xs text-ink-secondary">
                Timezone: {board.event.eventTimezone} · Opens: {fmtDate(board.event.applicationOpenAt)} · Closes: {fmtDate(board.event.applicationCloseAt)}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleScore()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-canvas hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Recalculate Scores
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">Status</div>
              <div className="text-sm font-semibold capitalize text-ink-primary">{board.shortage.recruitmentStatus}</div>
            </div>
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">Capacity (Min / Max)</div>
              <div className="text-sm font-semibold text-ink-primary tabular-nums">
                {board.event.minVolunteers ?? '—'} / {board.event.maxVolunteers}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">Approved / Pending</div>
              <div className="text-sm font-semibold text-ink-primary tabular-nums">
                {board.shortage.approvedCount} / {board.shortage.pendingCount}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">Extensions Used</div>
              <div className="text-sm font-semibold text-ink-primary tabular-nums">
                {board.shortage.extensionCount} / 1
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">Applications Open</div>
              <div className="font-mono tabular-nums text-ink-primary">
                {fmtDate(board.event.applicationOpenAt)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">Original Closing</div>
              <div className="font-mono tabular-nums text-ink-primary">
                {fmtDate(board.event.originalApplicationCloseAt || board.event.applicationCloseAt)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">Extended Closing</div>
              <div className="font-mono tabular-nums text-ink-primary">
                {board.event.extendedApplicationCloseAt
                  ? fmtDate(board.event.extendedApplicationCloseAt)
                  : '—'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-canvas border border-border-subtle">
              <div className="text-ink-secondary">
                Event Date ({board.event.eventTimezone})
              </div>
              <div className="font-mono tabular-nums text-ink-primary">
                {fmtDate(board.event.startDate)}
              </div>
            </div>
          </div>

          {board.shortage.hasShortage && (
            <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Shortage detected: {board.shortage.shortageCount} below minimum ({board.shortage.minVolunteers}).
                  {board.shortage.canSelfExtendTwoDays
                    ? ' You may extend the application deadline exactly once by 2 calendar days.'
                    : ' The single 2-calendar-day extension has already been used. No further extensions are permitted.'}
                </span>
              </div>
              {board.shortage.canSelfExtendTwoDays && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Reason (optional)"
                    value={extensionReason}
                    onChange={(e) => setExtensionReason(e.target.value)}
                    className="px-2.5 py-1.5 rounded border border-amber-300 bg-white text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleExtend()}
                    className="px-3 py-1.5 rounded-lg bg-amber-700 text-white font-medium whitespace-nowrap cursor-pointer"
                  >
                    Extend +2 Days
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-ink-secondary">
                  <th className="py-2 pr-3">Applicant</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Score (25/20/20/20/15)</th>
                  <th className="py-2 pr-3">Reasons (no sensitive attrs)</th>
                  <th className="py-2 pr-3">Safety Ack</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {board.candidates.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-ink-secondary">No candidates yet.</td>
                  </tr>
                ) : (
                  board.candidates.map((c) => (
                    <tr key={c.registrationId} className="border-b border-border-subtle/60 align-top">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-ink-primary">{c.studentName}</div>
                        <div className="text-ink-secondary">{c.department} {c.yearOfStudy ? `· Y${c.yearOfStudy}` : ''}</div>
                      </td>
                      <td className="py-2.5 pr-3 capitalize">
                        {c.status}{c.waitlistPosition ? ` (#${c.waitlistPosition})` : ''}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {c.selectionScore !== null ? (
                          <div>
                            <div className="font-semibold text-ink-primary">{c.selectionScore} / 100</div>
                            {c.selectionBreakdown && (
                              <div className="text-[11px] text-ink-secondary">
                                S:{c.selectionBreakdown.skillsQualifications} E:{c.selectionBreakdown.volunteeringExperience} D:{c.selectionBreakdown.distance} A:{c.selectionBreakdown.availability} R:{c.selectionBreakdown.reliability}
                              </div>
                            )}
                          </div>
                        ) : (
                          'Not scored'
                        )}
                      </td>
                      <td className="py-2.5 pr-3 max-w-xs text-[11px] text-ink-secondary">
                        {(c.selectionReasons || []).slice(0, 3).join(' · ') || '—'}
                      </td>
                      <td className="py-2.5 pr-3">{c.safetyAcknowledged ? 'Yes' : 'Pending'}</td>
                      <td className="py-2.5">
                        {c.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleWaitlist(c.registrationId)}
                            className="px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-900 font-medium cursor-pointer"
                          >
                            Waitlist
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Mandatory NGO Outdoor-Event Responsibility Agreement */}
      <section className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-ink-primary flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sage" />
            Outdoor-Event Responsibility &amp; Safety Agreement
          </h3>
          <span className="text-xs text-ink-secondary">
            Volunteer Acknowledgements: {ackCount}
          </span>
        </div>

        <p className="text-xs text-ink-secondary bg-canvas border border-border-subtle rounded-lg p-3">
          {disclaimerText ||
            'This agreement documents safety responsibilities without claiming to eliminate or transfer legal liability automatically.'}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {(
            [
              ['safeVenueAndPermissions', 'Safe venue & required permissions verified'],
              ['riskAssessmentAndWeather', 'Risk assessment & weather precautions prepared'],
              ['volunteerSupervision', 'Adequate volunteer supervision assigned'],
              ['firstAidAndEmergency', 'First aid kit & emergency response plan ready'],
              ['attendanceAndSafeDeparture', 'Attendance check-out & safe departure arranged'],
              ['incidentReportingAndEscalation', 'Incident reporting & escalation path defined'],
              ['volunteerReleaseProcedures', 'Volunteer release procedures documented'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-start gap-2 p-2.5 rounded-lg bg-canvas border border-border-subtle cursor-pointer">
              <input
                type="checkbox"
                checked={resp[key]}
                onChange={(e) => setResp((p) => ({...p, [key]: e.target.checked}))}
                className="mt-0.5"
              />
              <span className="text-ink-primary">{label}</span>
            </label>
          ))}
          <div className="p-2.5 rounded-lg bg-canvas border border-border-subtle space-y-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={resp.transportationProvided}
                onChange={(e) => setResp((p) => ({...p, transportationProvided: e.target.checked}))}
              />
              <span>Transportation provided by NGO</span>
            </label>
            {resp.transportationProvided && (
              <label className="flex items-center gap-2 text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resp.transportationSafety}
                  onChange={(e) => setResp((p) => ({...p, transportationSafety: e.target.checked}))}
                />
                <span>Transportation safety protocols confirmed</span>
              </label>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input
            type="text"
            placeholder="Emergency Contact Name *"
            value={resp.emergencyContactName}
            onChange={(e) => setResp((p) => ({...p, emergencyContactName: e.target.value}))}
            className="px-3 py-2 rounded-lg bg-canvas border border-border-subtle"
          />
          <input
            type="text"
            placeholder="Emergency Contact Phone *"
            value={resp.emergencyContactPhone}
            onChange={(e) => setResp((p) => ({...p, emergencyContactPhone: e.target.value}))}
            className="px-3 py-2 rounded-lg bg-canvas border border-border-subtle"
          />
          <input
            type="text"
            placeholder="Contact Role (e.g. Site Lead)"
            value={resp.emergencyContactRole}
            onChange={(e) => setResp((p) => ({...p, emergencyContactRole: e.target.value}))}
            className="px-3 py-2 rounded-lg bg-canvas border border-border-subtle"
          />
        </div>

        <textarea
          rows={3}
          placeholder="Safety instructions shown to volunteers (hydration, meeting point, emergency contacts, checkout protocol)..."
          value={safetyInstructions}
          onChange={(e) => setSafetyInstructions(e.target.value)}
          className="w-full px-3 py-2 text-xs rounded-lg bg-canvas border border-border-subtle"
        />

        <textarea
          rows={2}
          placeholder="Supporting document URLs (one HTTPS URL per line, e.g., municipal permit / risk sheet)"
          value={docUrlsText}
          onChange={(e) => setDocUrlsText(e.target.value)}
          className="w-full px-3 py-2 text-xs rounded-lg bg-canvas border border-border-subtle"
        />

        <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer">
          <input
            type="checkbox"
            checked={disclaimerChecked}
            onChange={(e) => setDisclaimerChecked(e.target.checked)}
            className="mt-0.5"
          />
          <span>I accept this event-specific Outdoor-Event Responsibility Agreement on behalf of the organizing NGO.</span>
        </label>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSaveSafety()}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-sage text-white hover:opacity-95 disabled:opacity-50 cursor-pointer"
        >
          {busy ? 'Saving...' : 'Accept & Save Safety Declaration'}
        </button>

        {history.length > 0 && (
          <div className="pt-2 border-t border-border-subtle text-[11px] text-ink-secondary space-y-1">
            <div className="font-semibold text-ink-primary">Acceptance History</div>
            {history.map((h, i) => (
              <div key={`${h.acceptedAt}-${i}`}>
                {fmtDate(h.acceptedAt)} · {h.policyVersion} — {h.summary}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ============================================================================
// ADMIN: Recruitment Oversight, Exceptions, Extensions & Safety Review
// ============================================================================

export function AdminRecruitmentOversightPanel({token}: {token: string | null}) {
  const [data, setData] = useState<AdminRecruitmentOversightDto | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchAdminRecruitmentOversightApi(token);
      setData(res.oversight);
    } catch {
      setData(null);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return null;

  const act = async (fn: () => Promise<{message: string}>) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg(res.message);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-ink-primary flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-sage" />
            Recruitment Deadlines, Exceptions, Shortages &amp; Safety Reviews
          </h3>
          <p className="text-xs text-ink-secondary">
            Pending Exceptions: {data.pendingExceptions.length} · Active Shortages: {data.shortages.length} · Extended Events: {data.extendedEvents.length} · Safety Declarations: {data.safetyDeclarations.length}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-1.5 text-xs rounded-lg border border-border-subtle bg-canvas cursor-pointer"
        >
          Refresh
        </button>
      </div>

      {msg && (
        <div className="text-xs px-3 py-2 rounded-lg bg-canvas border border-border-subtle text-ink-primary">
          {msg}
        </div>
      )}

      <input
        type="text"
        placeholder="Optional reviewer note applied to exception/extension/safety actions..."
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="w-full px-3 py-2 text-xs rounded-lg bg-canvas border border-border-subtle"
      />

      {data.pendingExceptions.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">Pending Short-Notice Exceptions</h4>
          {data.pendingExceptions.map((ex) => (
            <div key={ex.id} className="p-3 rounded-lg bg-canvas border border-border-subtle flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold text-ink-primary">{ex.title} ({ex.ngoName})</div>
                <div className="text-ink-secondary">{ex.adminExceptionReason || 'No reason provided'}</div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(() => decideAdminScheduleExceptionApi(token, ex.id, 'rejected', note))}
                  className="px-2.5 py-1 rounded bg-red-700 text-white font-medium cursor-pointer"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {data.shortages.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">Unresolved Recruitment Shortages</h4>
          {data.shortages.map((sh) => (
            <div key={sh.id} className="p-3 rounded-lg bg-canvas border border-border-subtle flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold text-ink-primary">{sh.title} ({sh.ngoName})</div>
                <div className="text-ink-secondary tabular-nums">
                  {sh.registeredCount} / min {sh.minVolunteers ?? '—'} (max {sh.maxVolunteers}) · Extensions: {sh.extensionCount} / 1
                </div>
              </div>
              {sh.extensionCount < 1 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(() => authorizeAdminExtraExtensionApi(token, sh.id, true, note))}
                  className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-amber-900 font-medium cursor-pointer"
                >
                  Apply +2 Days (Once)
                </button>
              ) : (
                <span className="text-[11px] font-medium text-ink-secondary">Extension limit reached</span>
              )}
            </div>
          ))}
        </div>
      )}

      {data.monitoredEvents.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">Event Scheduling Overview</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-ink-secondary">
                  <th className="py-1.5 pr-2">Event</th>
                  <th className="py-1.5 pr-2">Mode</th>
                  <th className="py-1.5 pr-2">Apps Open</th>
                  <th className="py-1.5 pr-2">Original Close</th>
                  <th className="py-1.5 pr-2">Extended Close</th>
                  <th className="py-1.5">Event Date</th>
                </tr>
              </thead>
              <tbody>
                {data.monitoredEvents.slice(0, 12).map((ev) => (
                  <tr key={ev.id} className="border-b border-border-subtle/50 font-mono tabular-nums">
                    <td className="py-1.5 pr-2 font-sans font-medium text-ink-primary">{ev.title}</td>
                    <td className="py-1.5 pr-2 font-sans">{ev.isRemote ? 'Online' : 'Offline'}</td>
                    <td className="py-1.5 pr-2">{fmtDate(ev.applicationOpenAt)}</td>
                    <td className="py-1.5 pr-2">{fmtDate(ev.originalApplicationCloseAt || ev.applicationCloseAt)}</td>
                    <td className="py-1.5 pr-2">{ev.extendedApplicationCloseAt ? fmtDate(ev.extendedApplicationCloseAt) : '—'}</td>
                    <td className="py-1.5">{fmtDate(ev.startDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data.safetyDeclarations.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">Outdoor Safety Declarations</h4>
          {data.safetyDeclarations.map((sd) => (
            <div key={sd.id} className="p-3 rounded-lg bg-canvas border border-border-subtle flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold text-ink-primary">{sd.eventTitle} ({sd.ngoName}) — {sd.adminReviewStatus}</div>
                <div className="text-ink-secondary">
                  Emergency: {sd.emergencyContactName} ({sd.emergencyContactPhone}) · Policy {sd.policyVersion}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(() => reviewAdminSafetyDeclarationApi(token, sd.id, 'approved', note))}
                  className="px-2.5 py-1 rounded bg-sage text-white font-medium cursor-pointer"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(() => reviewAdminSafetyDeclarationApi(token, sd.id, 'flagged', note))}
                  className="px-2.5 py-1 rounded bg-amber-700 text-white font-medium cursor-pointer"
                >
                  Flag
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {data.selectionAudits.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">Recent Selection &amp; Safety Audit Records</h4>
          <div className="max-h-40 overflow-y-auto divide-y divide-border-subtle/60 text-[11px] text-ink-secondary">
            {data.selectionAudits.slice(0, 12).map((a) => (
              <div key={a.id} className="py-1.5 flex items-center justify-between gap-2">
                <span className="font-mono text-ink-primary">{a.action}</span>
                <span>{fmtDate(a.createdAt)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
