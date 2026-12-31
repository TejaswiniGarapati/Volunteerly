import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  applyToProgrammeApi,
  fetchStudentProgrammeScheduleApi,
  fetchStudentProgrammesApi,
  reportProgrammeIncidentApi,
  respondToProgrammeAssignmentApi,
  scanStudentProgrammeQrApi,
  withdrawProgrammeApplicationApi,
  type CommunityProgrammeDto,
  type ProgrammeApplicationItemDto,
  type ProgrammeSessionDto,
} from '../services/api';
import {getTeachingExperienceLabel} from '../utils/volunteeringSectors';
import {getApplicantCategoryMeta} from '../utils/applicantEligibility';
import {
  DAY_SHORT_LABELS,
  getAssignmentStatusBadge,
  getScheduleMatchBadge,
  type ProgrammeDayOfWeek,
} from '../utils/volunteerAvailability';

type Tab = 'discover' | 'schedule' | 'attendance' | 'qr';

function formatLabel(value?: string | null): string {
  if (!value) return '—';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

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

function statusTone(status: string): string {
  switch (status) {
    case 'approved':
    case 'active':
    case 'completed':
    case 'confirmed':
    case 'checked_out':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'pending':
    case 'scheduled':
    case 'open':
    case 'ongoing':
    case 'checked_in':
    case 'rescheduled':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'rejected':
    case 'cancelled':
    case 'withdrawn':
      return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

export function StudentProgrammesPanel({
  token,
  onOpenInterests,
}: {
  token: string | null;
  onOpenInterests?: () => void;
}) {
  const [tab, setTab] = useState<Tab>('discover');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{type: 'success' | 'error'; text: string} | null>(null);

  const [programmes, setProgrammes] = useState<CommunityProgrammeDto[]>([]);
  const [missingSectorSelection, setMissingSectorSelection] = useState(false);
  const [missingAvailability, setMissingAvailability] = useState(false);

  const [applications, setApplications] = useState<ProgrammeApplicationItemDto[]>([]);
  const [sessions, setSessions] = useState<ProgrammeSessionDto[]>([]);
  const [attendance, setAttendance] = useState<
    Array<{
      _id: string;
      programmeId: string;
      programmeSessionId: string;
      sessionDateKey: string;
      checkInAt: string;
      checkOutAt?: string | null;
      calculatedHours: number;
      status: string;
    }>
  >([]);
  const [totalVerifiedHours, setTotalVerifiedHours] = useState(0);

  // Apply modal state
  const [applyTarget, setApplyTarget] = useState<CommunityProgrammeDto | null>(null);
  const [motivationNote, setMotivationNote] = useState('');
  const [availabilityNote, setAvailabilityNote] = useState('');
  const [requestedDays, setRequestedDays] = useState<ProgrammeDayOfWeek[]>([]);
  const [submittingApply, setSubmittingApply] = useState(false);

  // Assignment confirmation state
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [declineTargetId, setDeclineTargetId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  // QR scan state
  const [qrTokenInput, setQrTokenInput] = useState('');
  const [scanningQr, setScanningQr] = useState(false);

  // Incident report state
  const [incidentTarget, setIncidentTarget] = useState<{id: string; name: string} | null>(null);
  const [incidentCategory, setIncidentCategory] = useState('safeguarding_concern');
  const [incidentSeverity, setIncidentSeverity] = useState('medium');
  const [incidentSummary, setIncidentSummary] = useState('');
  const [incidentDetails, setIncidentDetails] = useState('');
  const [submittingIncident, setSubmittingIncident] = useState(false);

  // Withdraw confirm state
  const [withdrawTargetId, setWithdrawTargetId] = useState<string | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, schedRes] = await Promise.all([
        fetchStudentProgrammesApi(token),
        fetchStudentProgrammeScheduleApi(token),
      ]);
      setProgrammes(listRes.programmes || []);
      setMissingSectorSelection(Boolean(listRes.missingSectorSelection));
      setMissingAvailability(Boolean(listRes.missingAvailability));
      setApplications(schedRes.applications || []);
      setSessions(schedRes.sessions || []);
      setAttendance(schedRes.attendance || []);
      setTotalVerifiedHours(schedRes.totalVerifiedHours || 0);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load ongoing programmes.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleApplySubmit(e: FormEvent) {
    e.preventDefault();
    if (!applyTarget) return;
    const schedDays = (
      applyTarget.weeklySchedule && applyTarget.weeklySchedule.length > 0
        ? applyTarget.weeklySchedule.map((s) => s.dayOfWeek)
        : (applyTarget.schedule?.recurringDays || [])
    ) as ProgrammeDayOfWeek[];
    if (schedDays.length > 0 && requestedDays.length === 0) {
      setBanner({type: 'error', text: 'Select at least one programme day you can attend.'});
      return;
    }
    setSubmittingApply(true);
    setBanner(null);
    try {
      const res = await applyToProgrammeApi(token, applyTarget._id, {
        motivationNote: motivationNote.trim() || undefined,
        availabilityNote: availabilityNote.trim() || undefined,
        requestedDays: requestedDays.length > 0 ? requestedDays : undefined,
      });
      setBanner({type: 'success', text: res.message || 'Application submitted for NGO review.'});
      setApplyTarget(null);
      setMotivationNote('');
      setAvailabilityNote('');
      setRequestedDays([]);
      await loadAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not submit application.',
      });
    } finally {
      setSubmittingApply(false);
    }
  }

  async function handleAssignmentResponse(applicationId: string, decision: 'accept' | 'decline') {
    setRespondingId(applicationId);
    setBanner(null);
    try {
      const res = await respondToProgrammeAssignmentApi(token, applicationId, {
        decision,
        reason: decision === 'decline' ? declineReason.trim() || undefined : undefined,
      });
      setBanner({
        type: 'success',
        text:
          res.message ||
          (decision === 'accept'
            ? 'Assignment confirmed. Your assigned recurring sessions are now active.'
            : 'Assignment declined. The NGO has been notified.'),
      });
      setDeclineTargetId(null);
      setDeclineReason('');
      await loadAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save your assignment response.',
      });
    } finally {
      setRespondingId(null);
    }
  }

  async function handleWithdraw(applicationId: string) {
    setBanner(null);
    try {
      await withdrawProgrammeApplicationApi(token, applicationId, withdrawReason.trim());
      setBanner({type: 'success', text: 'Programme application withdrawn.'});
      setWithdrawTargetId(null);
      setWithdrawReason('');
      await loadAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not withdraw application.',
      });
    }
  }

  async function handleQrScan(e: FormEvent) {
    e.preventDefault();
    const cleaned = qrTokenInput.trim();
    if (!cleaned) {
      setBanner({type: 'error', text: 'Paste or enter the session QR token.'});
      return;
    }
    setScanningQr(true);
    setBanner(null);
    try {
      const res = await scanStudentProgrammeQrApi(token, cleaned);
      setBanner({
        type: 'success',
        text:
          res.purpose === 'check_out'
            ? 'Session check-out recorded. Hours await NGO confirmation if required.'
            : 'Session check-in recorded successfully.',
      });
      setQrTokenInput('');
      await loadAll();
      setTab('attendance');
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Session QR scan failed.',
      });
    } finally {
      setScanningQr(false);
    }
  }

  async function handleIncidentSubmit(e: FormEvent) {
    e.preventDefault();
    if (!incidentTarget) return;
    setSubmittingIncident(true);
    setBanner(null);
    try {
      const res = await reportProgrammeIncidentApi(token, 'student', incidentTarget.id, {
        category: incidentCategory,
        severity: incidentSeverity,
        summary: incidentSummary.trim(),
        details: incidentDetails.trim(),
      });
      setBanner({
        type: 'success',
        text: res.message || 'Safeguarding concern submitted confidentially to administrators.',
      });
      setIncidentTarget(null);
      setIncidentSummary('');
      setIncidentDetails('');
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not submit concern report.',
      });
    } finally {
      setSubmittingIncident(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink-primary">
            Ongoing Volunteering Programmes
          </h2>
          <p className="text-sm text-ink-secondary mt-0.5">
            Long-term community development programmes with recurring sessions, advisory matching, and session-specific QR attendance.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {(missingSectorSelection || missingAvailability) && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-[#92400E]">
            <strong>Action needed:</strong>{' '}
            {missingSectorSelection && missingAvailability
              ? 'Select 1–4 volunteering sectors and declare your weekly availability before applying to recurring programmes.'
              : missingSectorSelection
                ? 'Select 1–4 volunteering sectors in your Interests section to unlock accurate programme matching.'
                : 'Declare your weekly availability in My Volunteering Availability before applying to recurring programmes.'}
          </div>
          {onOpenInterests && (
            <button
              type="button"
              onClick={onOpenInterests}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#92400E] text-white cursor-pointer"
            >
              {missingSectorSelection ? 'Update Sectors & Availability' : 'Update Availability'}
            </button>
          )}
        </div>
      )}

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-border-subtle bg-surface p-4">
          <div className="text-xs text-ink-secondary">Active Programmes Available</div>
          <div className="text-2xl font-semibold text-ink-primary mt-1 tabular-nums">
            {programmes.length}
          </div>
        </div>
        <div className="rounded-xl border border-border-subtle bg-surface p-4">
          <div className="text-xs text-ink-secondary">My Applications / Assignments</div>
          <div className="text-2xl font-semibold text-ink-primary mt-1 tabular-nums">
            {applications.length}
          </div>
        </div>
        <div className="rounded-xl border border-border-subtle bg-surface p-4">
          <div className="text-xs text-ink-secondary">Verified Programme Hours</div>
          <div className="text-2xl font-semibold text-[#166534] mt-1 tabular-nums">
            {totalVerifiedHours.toFixed(1)} hrs
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border-subtle pb-2">
        {(
          [
            {id: 'discover', label: 'Discover Programmes', icon: Compass},
            {id: 'schedule', label: 'My Schedule & Assignments', icon: Calendar},
            {id: 'attendance', label: 'Session Attendance', icon: CheckCircle2},
            {id: 'qr', label: 'Programme QR Check-In', icon: QrCode},
          ] as Array<{id: Tab; label: string; icon: typeof Compass}>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                active
                  ? 'bg-ink-primary text-surface border-ink-primary'
                  : 'bg-surface text-ink-secondary border-border-subtle hover:bg-surface-muted'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center text-sm text-ink-secondary">
          Loading ongoing programmes…
        </div>
      ) : tab === 'discover' ? (
        programmes.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center text-sm text-ink-secondary">
            No active community development programmes are currently open for applications.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {programmes.map((prog) => {
              const myApp = prog.myApplication;
              return (
                <article
                  key={prog._id}
                  className="rounded-xl border border-border-subtle bg-surface p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-mono text-ink-secondary">
                            {prog.programmeCode}
                          </span>
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded border border-border-subtle bg-surface-muted text-ink-primary">
                            {prog.sectorDisplay || prog.sector}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${getApplicantCategoryMeta(prog.applicantCategory).badgeClass}`}
                          >
                            {prog.applicantCategoryLabel || getApplicantCategoryMeta(prog.applicantCategory).label}
                          </span>
                          {prog.involvesChildren && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                              <ShieldCheck className="h-3 w-3" />
                              Safeguarding Verified
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-semibold text-ink-primary mt-1.5">
                          {prog.name}
                        </h3>
                        <p className="text-xs text-ink-secondary mt-0.5">
                          {prog.ngoName || 'Verified NGO'}
                          {prog.institutionName ? ` · ${prog.institutionName}` : ''}
                        </p>
                      </div>
                      {typeof prog.matchScore === 'number' && (
                        <div className="text-right shrink-0">
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#DDD6FE] bg-[#F5F3FF] text-[#5B21B6] text-xs font-semibold tabular-nums">
                            <Sparkles className="h-3 w-3" />
                            {prog.matchScore}% match
                          </div>
                          <div className="text-[10px] text-ink-secondary mt-0.5">
                            Advisory only
                          </div>
                        </div>
                      )}
                    </div>

                    <p className="text-sm text-ink-secondary line-clamp-3">
                      {prog.description}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-ink-secondary">
                      <div className="inline-flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {[prog.location.village, prog.location.district, prog.location.state]
                            .filter(Boolean)
                            .join(', ')}
                        </span>
                      </div>
                      <div className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span>{prog.scheduleSummary || 'Schedule TBA'}</span>
                      </div>
                    </div>

                    {((prog.weeklySchedule && prog.weeklySchedule.length > 0) || prog.scheduleMatchStatus) && (
                      <div className="rounded-lg border border-border-subtle bg-surface-muted p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-ink-primary">
                            Weekly Schedule &amp; Availability Fit
                          </span>
                          {prog.scheduleMatchStatus && (() => {
                            const badge = getScheduleMatchBadge(prog.scheduleMatchStatus);
                            return (
                              <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${badge.className}`}>
                                {badge.label}
                              </span>
                            );
                          })()}
                        </div>
                        {prog.weeklySchedule && prog.weeklySchedule.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {prog.weeklySchedule.map((slot) => {
                              const isMatched = prog.matchingDays?.includes(slot.dayOfWeek);
                              return (
                                <span
                                  key={`${prog._id}-${slot.dayOfWeek}`}
                                  className={`px-2 py-0.5 text-[11px] rounded border tabular-nums ${
                                    isMatched
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                      : 'bg-surface border-border-subtle text-ink-secondary'
                                  }`}
                                >
                                  {DAY_SHORT_LABELS[slot.dayOfWeek] || slot.dayOfWeek} {slot.startTime}–{slot.endTime} ({slot.volunteersRequired} needed)
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {prog.commitmentPolicy && (
                          <div className="text-[11px] text-ink-secondary">
                            {prog.commitmentPolicy.mustAttendAllDays
                              ? 'Commitment: Must attend all scheduled days each week'
                              : `Commitment: ${prog.commitmentPolicy.allowDaySelection ? 'Choose preferred days' : 'Assigned by NGO'} · Min ${prog.commitmentPolicy.minWeeklyDays || 1} day(s)/week`}
                            {prog.commitmentPolicy.acceptFlexibleVolunteers ? ' · Flexible volunteers welcome' : ''}
                          </div>
                        )}
                      </div>
                    )}

                    {prog.educationDetails && (
                      <div className="rounded-lg border border-border-subtle bg-surface-muted p-3 text-xs space-y-1">
                        <div className="font-medium text-ink-primary">Education Focus</div>
                        {prog.educationDetails.subjects?.length > 0 && (
                          <div className="text-ink-secondary">
                            Subjects: {prog.educationDetails.subjects.join(', ')}
                          </div>
                        )}
                        {prog.educationDetails.classGroups?.length > 0 && (
                          <div className="text-ink-secondary">
                            Class groups: {prog.educationDetails.classGroups.join(', ')}
                          </div>
                        )}
                        <div className="text-ink-secondary">
                          Languages: {prog.educationDetails.languagesRequired?.join(', ') || 'Any'} · Preferred experience:{' '}
                          {getTeachingExperienceLabel(prog.educationDetails.preferredExperienceLevel)}
                        </div>
                      </div>
                    )}

                    {prog.matchReasons && prog.matchReasons.length > 0 && (
                      <div className="text-xs text-[#5B21B6] bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg px-3 py-2">
                        <span className="font-medium">Why matched: </span>
                        {prog.matchReasons.slice(0, 3).join(' • ')}
                      </div>
                    )}

                    <div className="text-xs text-ink-secondary">
                      Volunteers: <strong className="text-ink-primary">{prog.approvedVolunteerCount}</strong> / {prog.requirements.volunteersRequired} assigned
                      {prog.schedule ? (
                        <> · Runs {formatDateShort(prog.schedule.startDate)} – {formatDateShort(prog.schedule.endDate)}</>
                      ) : null}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {myApp ? (
                        <span
                          className={`px-2.5 py-1 text-xs font-medium rounded-lg border ${statusTone(
                            myApp.status
                          )}`}
                        >
                          Application: {formatLabel(myApp.status)}
                        </span>
                      ) : prog.myEligibility && !prog.myEligibility.eligible ? (
                        <div className="space-y-1">
                          <span className="inline-block px-2.5 py-1 text-xs font-medium rounded-lg border border-amber-200 bg-amber-50 text-amber-900">
                            Not Eligible to Apply
                          </span>
                          <div className="text-[11px] text-amber-900/90 max-w-md">
                            {prog.myEligibility.reason}
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            const progDays = (
                              prog.weeklySchedule && prog.weeklySchedule.length > 0
                                ? prog.weeklySchedule.map((s) => s.dayOfWeek)
                                : (prog.schedule?.recurringDays || [])
                            ) as ProgrammeDayOfWeek[];
                            const initialDays = prog.commitmentPolicy?.mustAttendAllDays
                              ? progDays
                              : prog.matchingDays && prog.matchingDays.length > 0
                                ? prog.matchingDays
                                : progDays;
                            setApplyTarget(prog);
                            setRequestedDays(initialDays);
                            setMotivationNote('');
                            setAvailabilityNote('');
                          }}
                          className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-ink-primary text-surface hover:opacity-90 cursor-pointer"
                        >
                          Apply to Programme
                        </button>
                      )}
                      {myApp && ['pending', 'approved'].includes(myApp.status) && (
                        <button
                          type="button"
                          onClick={() => setWithdrawTargetId(myApp._id)}
                          className="px-2.5 py-1 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted text-ink-secondary hover:text-[#991B1B] cursor-pointer"
                        >
                          Withdraw
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setIncidentTarget({id: prog._id, name: prog.name})}
                      className="inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-[#991B1B] cursor-pointer"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Report concern
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : tab === 'schedule' ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
            <h3 className="text-sm font-semibold text-ink-primary">
              My Programme Applications & Assignments
            </h3>
            {applications.length === 0 ? (
              <p className="text-sm text-ink-secondary">
                You have not applied to any ongoing programmes yet.
              </p>
            ) : (
              <div className="space-y-3">
                {applications.map((app) => {
                  const needsConfirmation =
                    app.status === 'approved' && app.assignmentStatus === 'pending_confirmation';
                  const assignBadge =
                    app.assignmentStatus && app.assignmentStatus !== 'none'
                      ? getAssignmentStatusBadge(app.assignmentStatus)
                      : null;
                  const matchBadge = app.scheduleMatchStatus
                    ? getScheduleMatchBadge(app.scheduleMatchStatus)
                    : null;
                  return (
                    <div
                      key={app._id}
                      className={`rounded-lg border p-4 space-y-3 ${
                        needsConfirmation
                          ? 'border-amber-300 bg-amber-50/40'
                          : 'border-border-subtle'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-sm text-ink-primary">
                              {app.programme?.name || 'Community Programme'}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[11px] font-medium rounded border ${statusTone(
                                app.status
                              )}`}
                            >
                              {formatLabel(app.status)}
                            </span>
                            {assignBadge && (
                              <span
                                className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${assignBadge.className}`}
                              >
                                {assignBadge.label}
                              </span>
                            )}
                            {matchBadge && (
                              <span
                                className={`px-2 py-0.5 text-[10px] font-medium rounded border ${matchBadge.className}`}
                              >
                                {matchBadge.label}
                              </span>
                            )}
                          </div>
                          {(app.requestedDays?.length || app.assignedDays?.length) ? (
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-secondary">
                              {app.requestedDays && app.requestedDays.length > 0 && (
                                <span>
                                  <strong className="text-ink-primary">Requested days:</strong>{' '}
                                  {app.requestedDays.map((d) => DAY_SHORT_LABELS[d] || d).join(', ')}
                                </span>
                              )}
                              {app.assignedDays && app.assignedDays.length > 0 && (
                                <span>
                                  <strong className="text-ink-primary">Assigned days:</strong>{' '}
                                  {app.assignedDays.map((d) => DAY_SHORT_LABELS[d] || d).join(', ')}
                                </span>
                              )}
                              {app.expectedAttendanceFrequency && (
                                <span>
                                  <strong className="text-ink-primary">Frequency:</strong>{' '}
                                  {app.expectedAttendanceFrequency}
                                </span>
                              )}
                            </div>
                          ) : null}
                          {app.assignedResponsibilities && (
                            <div className="text-xs text-ink-secondary">
                              <strong className="text-ink-primary">Assigned responsibilities:</strong>{' '}
                              {app.assignedResponsibilities}
                            </div>
                          )}
                          {app.assignmentNote && (
                            <div className="text-xs text-ink-secondary">
                              <strong className="text-ink-primary">NGO assignment note:</strong>{' '}
                              {app.assignmentNote}
                            </div>
                          )}
                          {app.assignmentDeclineReason && (
                            <div className="text-xs text-rose-800">
                              <strong>Decline reason:</strong> {app.assignmentDeclineReason}
                            </div>
                          )}
                          <div className="text-xs text-ink-secondary">
                            Verified hours: <strong>{(app.totalVerifiedHours || 0).toFixed(1)}</strong> · Sessions attended:{' '}
                            <strong>{app.sessionsAttendedCount || 0}</strong>
                          </div>
                        </div>
                        {['pending', 'approved'].includes(app.status) && (
                          <button
                            type="button"
                            onClick={() => setWithdrawTargetId(app._id)}
                            className="px-2.5 py-1 text-xs rounded-lg border border-border-subtle bg-surface-muted text-ink-secondary hover:text-[#991B1B] cursor-pointer"
                          >
                            Withdraw
                          </button>
                        )}
                      </div>

                      {needsConfirmation && (
                        <div className="rounded-lg border border-amber-200 bg-white p-3 space-y-2">
                          <div className="text-xs text-amber-900">
                            Please confirm whether you can commit to the assigned day(s) above. Recurring sessions are activated on your schedule only after you accept.
                          </div>
                          {declineTargetId === app._id ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={declineReason}
                                onChange={(e) => setDeclineReason(e.target.value)}
                                placeholder="Optional reason for declining this schedule…"
                                className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs rounded-lg border border-border-subtle bg-surface-muted"
                              />
                              <button
                                type="button"
                                disabled={respondingId === app._id}
                                onClick={() => void handleAssignmentResponse(app._id, 'decline')}
                                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#991B1B] text-white disabled:opacity-50 cursor-pointer"
                              >
                                {respondingId === app._id ? 'Saving…' : 'Confirm Decline'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeclineTargetId(null);
                                  setDeclineReason('');
                                }}
                                className="px-2.5 py-1.5 text-xs rounded-lg border border-border-subtle bg-surface-muted cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={respondingId === app._id}
                                onClick={() => void handleAssignmentResponse(app._id, 'accept')}
                                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#166534] text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                {respondingId === app._id ? 'Confirming…' : 'Accept Assignment'}
                              </button>
                              <button
                                type="button"
                                disabled={respondingId === app._id}
                                onClick={() => {
                                  setDeclineTargetId(app._id);
                                  setDeclineReason('');
                                }}
                                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                              >
                                Decline Assignment
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
            <h3 className="text-sm font-semibold text-ink-primary">
              Upcoming & Assigned Recurring Sessions
            </h3>
            {sessions.length === 0 ? (
              <p className="text-sm text-ink-secondary">
                No recurring sessions are assigned to you yet. Once an NGO approves your application, sessions appear here.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-border-subtle text-ink-secondary">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Session</th>
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Time</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {sessions.map((s) => (
                      <tr key={s._id}>
                        <td className="py-2.5 pr-3 font-medium text-ink-primary">
                          #{s.sessionNumber} {s.programmeName || ''}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums">{s.sessionDateKey}</td>
                        <td className="py-2.5 pr-3 tabular-nums">
                          {s.startTime} – {s.endTime} ({s.timezone})
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${statusTone(s.status)}`}>
                            {formatLabel(s.status)}
                          </span>
                        </td>
                        <td className="py-2.5 text-ink-secondary">
                          {s.cancellationReason || s.activityReport || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'attendance' ? (
        <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
          <h3 className="text-sm font-semibold text-ink-primary">
            Session Attendance & Verified Hours
          </h3>
          {attendance.length === 0 ? (
            <p className="text-sm text-ink-secondary">
              No programme session attendance records yet. Use the session QR code provided by your NGO coordinator during a session window.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-border-subtle text-ink-secondary">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Session Date</th>
                    <th className="py-2 pr-3 font-medium">Check-In</th>
                    <th className="py-2 pr-3 font-medium">Check-Out</th>
                    <th className="py-2 pr-3 font-medium">Hours</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {attendance.map((rec) => (
                    <tr key={rec._id}>
                      <td className="py-2.5 pr-3 font-mono tabular-nums">{rec.sessionDateKey}</td>
                      <td className="py-2.5 pr-3">{formatDateTime(rec.checkInAt)}</td>
                      <td className="py-2.5 pr-3">{formatDateTime(rec.checkOutAt)}</td>
                      <td className="py-2.5 pr-3 font-semibold tabular-nums">
                        {(rec.calculatedHours || 0).toFixed(2)} hrs
                      </td>
                      <td className="py-2.5">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${statusTone(rec.status)}`}>
                          {formatLabel(rec.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <form
          onSubmit={handleQrScan}
          className="rounded-xl border border-border-subtle bg-surface p-5 max-w-xl space-y-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-ink-primary">
              Programme Session QR Check-In / Check-Out
            </h3>
            <p className="text-xs text-ink-secondary mt-1">
              Enter the session-specific <code className="font-mono">VPQ1.…</code> token shared by your assigned NGO coordinator during the active session window. Hours are calculated server-side and cannot be double-counted.
            </p>
          </div>
          <div>
            <label htmlFor="prog-qr-token" className="block text-xs font-medium text-ink-primary mb-1">
              Session QR Token
            </label>
            <input
              id="prog-qr-token"
              type="text"
              value={qrTokenInput}
              onChange={(e) => setQrTokenInput(e.target.value)}
              placeholder="VPQ1...."
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
              required
            />
          </div>
          <button
            type="submit"
            disabled={scanningQr}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-ink-primary text-surface disabled:opacity-50 cursor-pointer"
          >
            <QrCode className="h-4 w-4" />
            {scanningQr ? 'Verifying…' : 'Submit Session QR'}
          </button>
        </form>
      )}

      {/* Apply Modal */}
      {applyTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleApplySubmit}
            className="bg-surface border border-border-subtle rounded-xl max-w-lg w-full p-5 space-y-4"
          >
            <div>
              <h3 className="text-base font-semibold text-ink-primary">
                Apply to {applyTarget.name}
              </h3>
              <p className="text-xs text-ink-secondary mt-1">
                Applications are reviewed by the NGO. Match scores are advisory and never auto-approve participation.
                Your verified profile details and self-declared teaching preferences (for Education programmes) are shared without private ID documents or phone/email.
              </p>
            </div>
            {(() => {
              const slots =
                applyTarget.weeklySchedule && applyTarget.weeklySchedule.length > 0
                  ? applyTarget.weeklySchedule
                  : (applyTarget.schedule?.recurringDays || []).map((d) => ({
                      dayOfWeek: d as ProgrammeDayOfWeek,
                      startTime: applyTarget.schedule?.startTime || '09:00',
                      endTime: applyTarget.schedule?.endTime || '12:00',
                      volunteersRequired: applyTarget.requirements.volunteersRequired,
                    }));
              if (slots.length === 0) return null;
              const mustAll = Boolean(applyTarget.commitmentPolicy?.mustAttendAllDays);
              const minDays = applyTarget.commitmentPolicy?.minWeeklyDays || 1;
              return (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-ink-primary">
                      Select the day(s) you can attend *
                    </label>
                    <span className="text-[11px] text-ink-secondary">
                      {mustAll
                        ? 'Must attend all days'
                        : `Min ${minDays} day(s)/week`}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {slots.map((slot) => {
                      const checked = requestedDays.includes(slot.dayOfWeek);
                      const isMatch = applyTarget.matchingDays?.includes(slot.dayOfWeek);
                      return (
                        <label
                          key={slot.dayOfWeek}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer ${
                            checked
                              ? 'border-ink-primary bg-surface-muted text-ink-primary'
                              : 'border-border-subtle bg-surface text-ink-secondary'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={mustAll}
                            onChange={() => {
                              setRequestedDays((prev) =>
                                prev.includes(slot.dayOfWeek)
                                  ? prev.filter((x) => x !== slot.dayOfWeek)
                                  : [...prev, slot.dayOfWeek]
                              );
                            }}
                          />
                          <span className="flex-1 tabular-nums">
                            <strong>{DAY_SHORT_LABELS[slot.dayOfWeek] || slot.dayOfWeek}</strong>{' '}
                            {slot.startTime}–{slot.endTime}
                          </span>
                          {isMatch && (
                            <span className="text-[10px] font-medium text-emerald-700">Matches</span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">
                Why would you like to join this programme?
              </label>
              <textarea
                rows={3}
                value={motivationNote}
                onChange={(e) => setMotivationNote(e.target.value)}
                maxLength={600}
                placeholder="Share your interest and relevant background…"
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">
                Additional availability note (optional)
              </label>
              <input
                type="text"
                value={availabilityNote}
                onChange={(e) => setAvailabilityNote(e.target.value)}
                maxLength={300}
                placeholder="e.g., Available every Saturday & Sunday morning"
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setApplyTarget(null)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingApply}
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-ink-primary text-surface disabled:opacity-50 cursor-pointer"
              >
                {submittingApply ? 'Submitting…' : 'Submit Application'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Withdraw Confirm Modal */}
      {withdrawTargetId && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-semibold text-ink-primary">Withdraw Application?</h3>
            <p className="text-xs text-ink-secondary">
              You will be removed from future assigned sessions, while your past attendance history remains preserved.
            </p>
            <input
              type="text"
              value={withdrawReason}
              onChange={(e) => setWithdrawReason(e.target.value)}
              placeholder="Optional reason for withdrawing"
              className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setWithdrawTargetId(null);
                  setWithdrawReason('');
                }}
                className="px-3 py-1.5 text-xs rounded-lg border border-border-subtle bg-surface-muted cursor-pointer"
              >
                Keep Application
              </button>
              <button
                type="button"
                onClick={() => void handleWithdraw(withdrawTargetId)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#991B1B] text-white cursor-pointer"
              >
                Confirm Withdraw
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safeguarding Incident Report Modal */}
      {incidentTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleIncidentSubmit}
            className="bg-surface border border-border-subtle rounded-xl max-w-lg w-full p-5 space-y-4"
          >
            <div>
              <h3 className="text-base font-semibold text-ink-primary">
                Report Safeguarding or Safety Concern
              </h3>
              <p className="text-xs text-ink-secondary mt-1">
                Programme: <strong>{incidentTarget.name}</strong>. Reports are routed securely to Platform Administrators.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-primary mb-1">Category</label>
                <select
                  value={incidentCategory}
                  onChange={(e) => setIncidentCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
                >
                  <option value="safeguarding_concern">Child Safeguarding</option>
                  <option value="supervision_gap">Supervision Gap</option>
                  <option value="unauthorized_contact">Unauthorized Contact</option>
                  <option value="media_consent_issue">Media Consent Issue</option>
                  <option value="attendance_irregularity">Attendance Irregularity</option>
                  <option value="complaint">Complaint / Misconduct</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-primary mb-1">Severity</label>
                <select
                  value={incidentSeverity}
                  onChange={(e) => setIncidentSeverity(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Summary</label>
              <input
                type="text"
                required
                value={incidentSummary}
                onChange={(e) => setIncidentSummary(e.target.value)}
                maxLength={200}
                placeholder="Brief summary of the concern"
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Details</label>
              <textarea
                rows={3}
                required
                value={incidentDetails}
                onChange={(e) => setIncidentDetails(e.target.value)}
                maxLength={2000}
                placeholder="Describe what happened without including unnecessary children's personal data."
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted text-ink-primary"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIncidentTarget(null)}
                className="px-3 py-1.5 text-xs rounded-lg border border-border-subtle bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingIncident}
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-[#991B1B] text-white disabled:opacity-50 cursor-pointer"
              >
                {submittingIncident ? 'Submitting…' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
