import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  FileText,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
} from 'lucide-react';
import {
  confirmNgoProgrammeCheckInApi,
  createNgoProgrammeApi,
  createNgoProgrammeQrSessionApi,
  decideNgoProgrammeApplicationApi,
  fetchNgoProgrammeDetailApi,
  fetchNgoProgrammesApi,
  reportProgrammeIncidentApi,
  submitNgoProgrammeForReviewApi,
  submitNgoProgrammeReportApi,
  updateNgoProgrammeSessionApi,
  uploadProgrammePermissionDocApi,
  type CommunityProgrammeDto,
  type ProgrammeApplicationItemDto,
  type ProgrammeReportDto,
  type ProgrammeSessionDto,
} from '../services/api';
import {
  INSTITUTION_TYPE_OPTIONS,
  TEACHING_CLASS_GROUPS,
  TEACHING_EXPERIENCE_LEVELS,
  TEACHING_LANGUAGES,
  TEACHING_SUBJECTS,
  VOLUNTEERING_SECTORS,
  getEducationClassificationMeta,
  getTeachingExperienceLabel,
} from '../utils/volunteeringSectors';
import {getApplicantCategoryMeta} from '../utils/applicantEligibility';
import {
  DAY_FULL_LABELS,
  DAY_SHORT_LABELS,
  WEEKLY_DAY_ORDER,
  formatAvailabilityShort,
  getAssignmentStatusBadge,
  getScheduleMatchBadge,
  type ProgrammeDayOfWeek,
  type ProgrammeWeeklyScheduleSlotDto,
} from '../utils/volunteerAvailability';

type DetailTab = 'overview' | 'applicants' | 'sessions' | 'qr' | 'reports';

function formatLabel(value?: string | null): string {
  if (!value) return '—';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function statusTone(status: string): string {
  switch (status) {
    case 'active':
    case 'approved':
    case 'completed':
    case 'admin_verified':
    case 'confirmed':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'pending_admin_review':
    case 'pending':
    case 'scheduled':
    case 'open':
    case 'ongoing':
    case 'ngo_reported':
    case 'rescheduled':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'rejected':
    case 'cancelled':
    case 'changes_requested':
    case 'paused':
      return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

export function NgoProgrammesPanel({token}: {token: string | null}) {
  const [loading, setLoading] = useState(true);
  const [programmes, setProgrammes] = useState<CommunityProgrammeDto[]>([]);
  const [banner, setBanner] = useState<{type: 'success' | 'error'; text: string} | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Selected programme detail
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedProg, setSelectedProg] = useState<CommunityProgrammeDto | null>(null);
  const [applications, setApplications] = useState<ProgrammeApplicationItemDto[]>([]);
  const [sessions, setSessions] = useState<ProgrammeSessionDto[]>([]);
  const [reports, setReports] = useState<ProgrammeReportDto[]>([]);
  const [qrCheckIns, setQrCheckIns] = useState<
    Array<{
      _id: string;
      programmeSessionId: string;
      studentUserId: string;
      studentPlatformId?: string | null;
      sessionDateKey: string;
      checkInAt: string;
      checkOutAt?: string | null;
      calculatedHours: number;
      status: string;
    }>
  >([]);

  // Create Programme form
  const [cName, setCName] = useState('');
  const [cDescription, setCDescription] = useState('');
  const [cSector, setCSector] = useState<string>('Education');
  const [cSectorOther, setCSectorOther] = useState('');
  const [cApplicantCategory, setCApplicantCategory] = useState<'students_only' | 'non_students_only' | 'both'>('both');
  const [appClassFilter, setAppClassFilter] = useState('');
  const [appClassCounts, setAppClassCounts] = useState<{
    student: number;
    graduate: number;
    pending_graduation_info: number;
  } | null>(null);
  const [cObjectives, setCObjectives] = useState('');
  const [cInstitutionType, setCInstitutionType] = useState('government_school');
  const [cInstitutionName, setCInstitutionName] = useState('');
  const [cVillage, setCVillage] = useState('');
  const [cMandal, setCMandal] = useState('');
  const [cDistrict, setCDistrict] = useState('');
  const [cState, setCState] = useState('');
  const [cPincode, setCPincode] = useState('');
  const [cCoordinatorName, setCCoordinatorName] = useState('');
  const [cCoordinatorContact, setCCoordinatorContact] = useState('');
  const [cInvolvesChildren, setCInvolvesChildren] = useState(true);
  const [cVolunteersReq, setCVolunteersReq] = useState(5);
  const [cSkills, setCSkills] = useState('');
  const [cResponsibilities, setCResponsibilities] = useState('');
  const [cStartDate, setCStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [cEndDate, setCEndDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [cWeeklySchedule, setCWeeklySchedule] = useState<ProgrammeWeeklyScheduleSlotDto[]>([
    {dayOfWeek: 'saturday', startTime: '09:30', endTime: '12:30', volunteersRequired: 5},
  ]);
  const [cMustAttendAll, setCMustAttendAll] = useState(false);
  const [cAllowDaySelection, setCAllowDaySelection] = useState(true);
  const [cMinWeeklyDays, setCMinWeeklyDays] = useState(1);
  const [cAcceptFlexible, setCAcceptFlexible] = useState(true);
  const [cSubjects, setCSubjects] = useState<string[]>(['English', 'Mathematics']);
  const [cClassGroups, setCClassGroups] = useState<string[]>(['Primary classes (1–5)']);
  const [cLanguages, setCLanguages] = useState<string[]>(['English']);
  const [cPrefExp, setCPrefExp] = useState('beginner');
  const [cAggBeneficiaries, setCAggBeneficiaries] = useState(30);
  // 6-point child-protection declaration
  const [dPerm, setDPerm] = useState(false);
  const [dSup, setDSup] = useState(false);
  const [dProt, setDProt] = useState(false);
  const [dNoContact, setDNoContact] = useState(false);
  const [dNoChildData, setDNoChildData] = useState(false);
  const [dMedia, setDMedia] = useState(false);
  const [creating, setCreating] = useState(false);

  // Evidence upload
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docDesc, setDocDesc] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // QR issued token display
  const [issuedQr, setIssuedQr] = useState<{
    sessionNumber: number;
    sessionDateKey: string;
    purpose: string;
    expiresAt: string;
    token: string;
  } | null>(null);

  // Report form
  const [rLabel, setRLabel] = useState('');
  const [rStart, setRStart] = useState('');
  const [rEnd, setREnd] = useState('');
  const [rActivities, setRActivities] = useState('');
  const [rBeneficiaries, setRBeneficiaries] = useState(0);
  const [rChallenges, setRChallenges] = useState('');
  const [rAchievements, setRAchievements] = useState('');
  const [rEduObs, setREduObs] = useState('');

  // Session action modal
  const [sessionModal, setSessionModal] = useState<{
    session: ProgrammeSessionDto;
    action: 'complete' | 'cancel' | 'reschedule' | 'report_absence';
  } | null>(null);
  const [sNote, setSNote] = useState('');
  const [sProgressObs, setSProgressObs] = useState('');
  const [sNewDate, setSNewDate] = useState('');
  const [sNewStart, setSNewStart] = useState('');
  const [sNewEnd, setSNewEnd] = useState('');

  // Per-applicant day assignment state
  const [assignAppId, setAssignAppId] = useState<string | null>(null);
  const [assignDays, setAssignDays] = useState<ProgrammeDayOfWeek[]>([]);
  const [assignNote, setAssignNote] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);

  // Incident modal
  const [showIncidentModal, setShowIncidentModal] = useState(false);
  const [incSummary, setIncSummary] = useState('');
  const [incDetails, setIncDetails] = useState('');
  const [incSeverity, setIncSeverity] = useState('medium');

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchNgoProgrammesApi(token);
      setProgrammes(res.programmes || []);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load programmes.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadDetail = useCallback(
    async (programmeId: string, classification?: string) => {
      setDetailLoading(true);
      try {
        const res = await fetchNgoProgrammeDetailApi(token, programmeId, classification);
        setSelectedProg(res.programme);
        setApplications(res.applications || []);
        setAppClassCounts(res.classificationCounts || null);
        setSessions(res.sessions || []);
        setReports(res.reports || []);
        setQrCheckIns(res.qrCheckIns || []);
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to load programme details.',
        });
      } finally {
        setDetailLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId, appClassFilter);
    }
  }, [selectedId, appClassFilter, loadDetail]);

  function toggleArrayValue(list: string[], setList: (next: string[]) => void, value: string) {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  }

  function toggleWeeklyDay(day: ProgrammeDayOfWeek) {
    setCWeeklySchedule((prev) => {
      const exists = prev.some((slot) => slot.dayOfWeek === day);
      if (exists) {
        return prev.filter((slot) => slot.dayOfWeek !== day);
      }
      const next = [
        ...prev,
        {
          dayOfWeek: day,
          startTime: prev[0]?.startTime || '09:30',
          endTime: prev[0]?.endTime || '12:30',
          volunteersRequired: Math.max(1, Number(cVolunteersReq) || 1),
        },
      ];
      return next.sort(
        (a, b) => WEEKLY_DAY_ORDER.indexOf(a.dayOfWeek) - WEEKLY_DAY_ORDER.indexOf(b.dayOfWeek)
      );
    });
  }

  function updateWeeklySlot(
    day: ProgrammeDayOfWeek,
    patch: Partial<ProgrammeWeeklyScheduleSlotDto>
  ) {
    setCWeeklySchedule((prev) =>
      prev.map((slot) => (slot.dayOfWeek === day ? {...slot, ...patch} : slot))
    );
  }

  async function handleCreateProgramme(e: FormEvent) {
    e.preventDefault();
    if (cWeeklySchedule.length === 0) {
      setBanner({type: 'error', text: 'Select at least one recurring day in the Weekly Schedule Builder.'});
      return;
    }
    for (const slot of cWeeklySchedule) {
      if (!slot.startTime || !slot.endTime || slot.endTime <= slot.startTime) {
        setBanner({
          type: 'error',
          text: `End time must be after start time for ${DAY_FULL_LABELS[slot.dayOfWeek]}.`,
        });
        return;
      }
    }
    setCreating(true);
    setBanner(null);
    try {
      const primarySlot = cWeeklySchedule[0];
      const maxVol = Math.max(
        Number(cVolunteersReq) || 1,
        ...cWeeklySchedule.map((s) => Number(s.volunteersRequired) || 1)
      );
      const res = await createNgoProgrammeApi(token, {
        name: cName.trim(),
        description: cDescription.trim(),
        sector: cSector,
        sectorOtherDescription: cSector === 'Other' ? cSectorOther.trim() : undefined,
        applicantCategory: cApplicantCategory,
        objectives: cObjectives.trim() || undefined,
        institutionType: cInstitutionType,
        institutionName: cInstitutionName.trim() || undefined,
        location: {
          village: cVillage.trim(),
          mandal: cMandal.trim(),
          district: cDistrict.trim(),
          state: cState.trim(),
          pincode: cPincode.trim(),
        },
        coordinatorName: cCoordinatorName.trim(),
        coordinatorContact: cCoordinatorContact.trim() || undefined,
        involvesChildren: cInvolvesChildren,
        educationDetails:
          cSector === 'Education'
            ? {
                subjects: cSubjects,
                classGroups: cClassGroups,
                languagesRequired: cLanguages,
                preferredExperienceLevel: cPrefExp,
                aggregateBeneficiaries: Number(cAggBeneficiaries) || 0,
              }
            : undefined,
        requirements: {
          volunteersRequired: maxVol,
          skillsRequired: cSkills
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          responsibilities: cResponsibilities.trim() || undefined,
        },
        schedule: {
          startDate: cStartDate,
          endDate: cEndDate,
          recurringDays: cWeeklySchedule.map((s) => s.dayOfWeek),
          startTime: primarySlot.startTime,
          endTime: primarySlot.endTime,
          timezone: 'Asia/Kolkata',
          weeklySchedule: cWeeklySchedule.map((s) => ({
            dayOfWeek: s.dayOfWeek,
            startTime: s.startTime,
            endTime: s.endTime,
            volunteersRequired: Math.max(1, Number(s.volunteersRequired) || 1),
          })),
        },
        commitmentPolicy: {
          mustAttendAllDays: cMustAttendAll,
          allowDaySelection: cMustAttendAll ? false : cAllowDaySelection,
          minWeeklyDays: cMustAttendAll
            ? cWeeklySchedule.length
            : Math.min(cWeeklySchedule.length, Math.max(1, Number(cMinWeeklyDays) || 1)),
          requiredDaysPerWeek: cMustAttendAll ? cWeeklySchedule.length : 1,
          acceptFlexibleVolunteers: cMustAttendAll ? false : cAcceptFlexible,
        },
        safeguarding: {
          permissionObtained: dPerm,
          supervisionArranged: dSup,
          childProtectionFollowed: dProt,
          noUnauthorisedContact: dNoContact,
          noUnnecessaryChildData: dNoChildData,
          mediaConsentFollowed: dMedia,
        },
      });
      setBanner({
        type: 'success',
        text: res.message || 'Programme draft created. Upload permission proof and submit for Admin review.',
      });
      setShowCreate(false);
      await loadList();
      if (res.programme?._id) {
        setSelectedId(res.programme._id);
        setDetailTab('overview');
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to create programme.',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleUploadEvidence(e: FormEvent) {
    e.preventDefault();
    if (!selectedProg || !docFile) return;
    setUploadingDoc(true);
    setBanner(null);
    try {
      const res = await uploadProgrammePermissionDocApi(token, selectedProg._id, docFile, docDesc);
      setBanner({
        type: 'success',
        text: res.message || 'Permission document uploaded securely for Admin verification (does not auto-approve).',
      });
      setDocFile(null);
      setDocDesc('');
      await loadDetail(selectedProg._id);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Document upload failed.',
      });
    } finally {
      setUploadingDoc(false);
    }
  }

  async function handleSubmitForReview() {
    if (!selectedProg) return;
    setBanner(null);
    try {
      const res = await submitNgoProgrammeForReviewApi(token, selectedProg._id);
      setBanner({type: 'success', text: res.message || 'Submitted for Administrator review.'});
      await loadDetail(selectedProg._id);
      await loadList();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit for review.',
      });
    }
  }

  async function handleApplicationDecision(
    appId: string,
    decision: 'approved' | 'rejected',
    responsibilities = '',
    assignedDays?: ProgrammeDayOfWeek[],
    assignmentNoteText = ''
  ) {
    if (!selectedProg) return;
    if (decision === 'approved' && (!assignedDays || assignedDays.length === 0)) {
      setBanner({type: 'error', text: 'Select at least one programme day to assign.'});
      return;
    }
    setAssignBusy(true);
    setBanner(null);
    try {
      await decideNgoProgrammeApplicationApi(token, selectedProg._id, appId, {
        decision,
        assignedResponsibilities: responsibilities.trim() || undefined,
        assignedDays: decision === 'approved' ? assignedDays : undefined,
        expectedAttendanceFrequency:
          decision === 'approved' && assignedDays ? `${assignedDays.length} day(s) per week` : undefined,
        assignmentNote: decision === 'approved' ? assignmentNoteText.trim() || undefined : undefined,
      });
      setBanner({
        type: 'success',
        text:
          decision === 'approved'
            ? `Schedule assigned (${assignedDays?.map((d) => DAY_SHORT_LABELS[d]).join(', ')}). Awaiting volunteer confirmation before activating sessions.`
            : 'Volunteer application rejected.',
      });
      setAssignAppId(null);
      setAssignDays([]);
      setAssignNote('');
      await loadDetail(selectedProg._id, appClassFilter);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update application.',
      });
    } finally {
      setAssignBusy(false);
    }
  }

  async function handleSessionModalSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedProg || !sessionModal) return;
    const {session, action} = sessionModal;
    setBanner(null);
    try {
      await updateNgoProgrammeSessionApi(token, selectedProg._id, session._id, {
        action,
        activityReport: action === 'complete' ? sNote.trim() : undefined,
        progressObservations: action === 'complete' ? sProgressObs.trim() : undefined,
        reason: action === 'cancel' || action === 'reschedule' ? sNote.trim() : undefined,
        newDateKey: action === 'reschedule' ? sNewDate : undefined,
        newStartTime: action === 'reschedule' ? sNewStart : undefined,
        newEndTime: action === 'reschedule' ? sNewEnd : undefined,
        replacementNote: action === 'report_absence' ? sNote.trim() : undefined,
      });
      setBanner({type: 'success', text: `Session action (${formatLabel(action)}) saved.`});
      setSessionModal(null);
      setSNote('');
      setSProgressObs('');
      await loadDetail(selectedProg._id, appClassFilter);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update session.',
      });
    }
  }

  async function handleIssueQr(sessionId: string, purpose: 'check_in' | 'check_out') {
    if (!selectedProg) return;
    setBanner(null);
    try {
      const res = await createNgoProgrammeQrSessionApi(token, selectedProg._id, sessionId, purpose);
      setIssuedQr(res.qrSession);
      setBanner({type: 'success', text: `Session ${formatLabel(purpose)} QR token generated.`});
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to issue session QR.',
      });
    }
  }

  async function handleConfirmCheckIn(checkInId: string) {
    if (!selectedProg) return;
    setBanner(null);
    try {
      await confirmNgoProgrammeCheckInApi(token, checkInId);
      setBanner({type: 'success', text: 'Attendance confirmed and verified hours applied once.'});
      await loadDetail(selectedProg._id);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to confirm attendance.',
      });
    }
  }

  async function handleSubmitReport(e: FormEvent) {
    e.preventDefault();
    if (!selectedProg) return;
    setBanner(null);
    try {
      const res = await submitNgoProgrammeReportApi(token, selectedProg._id, {
        periodLabel: rLabel.trim(),
        periodStart: rStart,
        periodEnd: rEnd,
        activitiesCovered: rActivities.trim(),
        aggregateBeneficiaries: Number(rBeneficiaries) || 0,
        challengesFaced: rChallenges.trim() || undefined,
        achievements: rAchievements.trim() || undefined,
        educationObservations: rEduObs.trim() || undefined,
      });
      setBanner({type: 'success', text: res.message || 'Progress report submitted (marked NGO Reported).'});
      setRLabel('');
      setRActivities('');
      setRChallenges('');
      setRAchievements('');
      setREduObs('');
      await loadDetail(selectedProg._id);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit progress report.',
      });
    }
  }

  async function handleReportIncident(e: FormEvent) {
    e.preventDefault();
    if (!selectedProg) return;
    setBanner(null);
    try {
      await reportProgrammeIncidentApi(token, 'ngo', selectedProg._id, {
        category: 'safeguarding_concern',
        severity: incSeverity,
        summary: incSummary.trim(),
        details: incDetails.trim(),
      });
      setBanner({type: 'success', text: 'Safeguarding incident reported to Platform Administrators.'});
      setShowIncidentModal(false);
      setIncSummary('');
      setIncDetails('');
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to report incident.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink-primary">
            Community Development Programmes
          </h2>
          <p className="text-sm text-ink-secondary mt-0.5">
            Create recurring school/community programmes (no separate School login role needed), upload permission proof for Admin review, manage sessions, QR attendance, and periodic reports.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadList()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-ink-primary text-surface cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            {showCreate ? 'Close Form' : 'New Programme'}
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="text-xs underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateProgramme}
          className="rounded-xl border border-border-subtle bg-surface p-5 space-y-5"
        >
          <h3 className="text-base font-semibold text-ink-primary">
            Create Ongoing Community Development Programme
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-ink-primary mb-1">Programme Name *</label>
              <input
                type="text"
                required
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="e.g., Weekend Literacy Support – ZPHS Rampur"
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Primary Sector *</label>
              <select
                value={cSector}
                onChange={(e) => setCSector(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              >
                {VOLUNTEERING_SECTORS.map((sec) => (
                  <option key={sec} value={sec}>{sec}</option>
                ))}
              </select>
            </div>
            {cSector === 'Other' && (
              <div>
                <label className="block text-xs font-medium text-ink-primary mb-1">Other Sector Description *</label>
                <input
                  type="text"
                  required
                  value={cSectorOther}
                  onChange={(e) => setCSectorOther(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
                />
              </div>
            )}
            <div className="md:col-span-2">
              <label htmlFor="cp-applicant-category" className="block text-xs font-medium text-ink-primary mb-1">
                Who can apply for this programme? *
              </label>
              <select
                id="cp-applicant-category"
                required
                value={cApplicantCategory}
                onChange={(e) =>
                  setCApplicantCategory(
                    e.target.value as 'students_only' | 'non_students_only' | 'both'
                  )
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              >
                <option value="both">Both students and non-students — Open to current students and graduates</option>
                <option value="students_only">Students only — Currently studying student volunteers only</option>
                <option value="non_students_only">Non-students / Graduates only — Eligible graduate or non-student volunteers only</option>
              </select>
              <p className="text-[11px] text-ink-secondary mt-1">
                Enforced strictly on the server using each volunteer&apos;s verified graduation classification.
              </p>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-ink-primary mb-1">Description *</label>
              <textarea
                rows={3}
                required
                value={cDescription}
                onChange={(e) => setCDescription(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">
                Institution Type (Info only — no school login)
              </label>
              <select
                value={cInstitutionType}
                onChange={(e) => setCInstitutionType(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              >
                {INSTITUTION_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">School / Institution Name</label>
              <input
                type="text"
                value={cInstitutionName}
                onChange={(e) => setCInstitutionName(e.target.value)}
                placeholder="e.g., Zilla Parishad High School"
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Village / Area</label>
              <input
                type="text"
                value={cVillage}
                onChange={(e) => setCVillage(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Mandal / Block</label>
              <input
                type="text"
                value={cMandal}
                onChange={(e) => setCMandal(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">District *</label>
              <input
                type="text"
                required
                value={cDistrict}
                onChange={(e) => setCDistrict(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">State *</label>
              <input
                type="text"
                required
                value={cState}
                onChange={(e) => setCState(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Pincode</label>
              <input
                type="text"
                value={cPincode}
                onChange={(e) => setCPincode(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">NGO Coordinator Name *</label>
              <input
                type="text"
                required
                value={cCoordinatorName}
                onChange={(e) => setCCoordinatorName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Coordinator Contact (Internal)</label>
              <input
                type="text"
                value={cCoordinatorContact}
                onChange={(e) => setCCoordinatorContact(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Volunteers Required *</label>
              <input
                type="number"
                min={1}
                max={200}
                required
                value={cVolunteersReq}
                onChange={(e) => setCVolunteersReq(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Skills (comma-separated)</label>
              <input
                type="text"
                value={cSkills}
                onChange={(e) => setCSkills(e.target.value)}
                placeholder="Teaching, Communication, First Aid"
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-primary mb-1">Objectives</label>
              <input
                type="text"
                value={cObjectives}
                onChange={(e) => setCObjectives(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-ink-primary mb-1">Volunteer Responsibilities</label>
              <input
                type="text"
                value={cResponsibilities}
                onChange={(e) => setCResponsibilities(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-subtle bg-surface-muted"
              />
            </div>
          </div>

          {cSector === 'Education' && (
            <div className="rounded-lg border border-border-subtle bg-surface-muted p-4 space-y-3">
              <div className="text-xs font-semibold text-ink-primary">Education Teaching Details</div>
              <div className="flex flex-wrap gap-1.5">
                {TEACHING_SUBJECTS.map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => toggleArrayValue(cSubjects, setCSubjects, subj)}
                    className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                      cSubjects.includes(subj)
                        ? 'bg-ink-primary text-surface border-ink-primary'
                        : 'bg-surface text-ink-secondary border-border-subtle'
                    }`}
                  >
                    {subj}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TEACHING_CLASS_GROUPS.map((cg) => (
                  <button
                    key={cg}
                    type="button"
                    onClick={() => toggleArrayValue(cClassGroups, setCClassGroups, cg)}
                    className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                      cClassGroups.includes(cg)
                        ? 'bg-ink-primary text-surface border-ink-primary'
                        : 'bg-surface text-ink-secondary border-border-subtle'
                    }`}
                  >
                    {cg}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-ink-secondary mb-1">Languages</label>
                  <div className="flex flex-wrap gap-1">
                    {TEACHING_LANGUAGES.map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => toggleArrayValue(cLanguages, setCLanguages, lang)}
                        className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                          cLanguages.includes(lang)
                            ? 'bg-ink-primary text-surface border-ink-primary'
                            : 'bg-surface text-ink-secondary border-border-subtle'
                        }`}
                      >
                        {lang}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-ink-secondary mb-1">Preferred Experience</label>
                  <select
                    value={cPrefExp}
                    onChange={(e) => setCPrefExp(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                  >
                    {TEACHING_EXPERIENCE_LEVELS.map((lvl) => (
                      <option key={lvl.value} value={lvl.value}>{lvl.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-ink-secondary mb-1">Aggregate Beneficiaries (No child PII)</label>
                  <input
                    type="number"
                    min={0}
                    value={cAggBeneficiaries}
                    onChange={(e) => setCAggBeneficiaries(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="rounded-lg border border-border-subtle bg-surface-muted p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-ink-primary">
                Weekly Schedule Builder (Asia/Kolkata)
              </div>
              <span className="text-[11px] text-ink-secondary">
                Configure independent hours &amp; volunteer counts for each active day
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-ink-secondary mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={cStartDate}
                  onChange={(e) => setCStartDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                />
              </div>
              <div>
                <label className="block text-[11px] text-ink-secondary mb-1">End Date</label>
                <input
                  type="date"
                  required
                  value={cEndDate}
                  onChange={(e) => setCEndDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                />
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-ink-secondary">Active Programme Days</div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKLY_DAY_ORDER.map((day) => {
                  const active = cWeeklySchedule.some((s) => s.dayOfWeek === day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleWeeklyDay(day)}
                      className={`px-2.5 py-1 text-xs rounded border cursor-pointer ${
                        active
                          ? 'bg-ink-primary text-surface border-ink-primary'
                          : 'bg-surface text-ink-secondary border-border-subtle'
                      }`}
                    >
                      {DAY_SHORT_LABELS[day]}
                    </button>
                  );
                })}
              </div>
            </div>
            {cWeeklySchedule.length > 0 && (
              <div className="space-y-2">
                {cWeeklySchedule.map((slot) => (
                  <div
                    key={slot.dayOfWeek}
                    className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center rounded-lg border border-border-subtle bg-surface p-2.5"
                  >
                    <div className="text-xs font-semibold text-ink-primary">
                      {DAY_FULL_LABELS[slot.dayOfWeek]}
                    </div>
                    <div>
                      <label className="block text-[10px] text-ink-secondary mb-0.5">Start Time</label>
                      <input
                        type="time"
                        required
                        value={slot.startTime}
                        onChange={(e) => updateWeeklySlot(slot.dayOfWeek, {startTime: e.target.value})}
                        className="w-full px-2 py-1 text-xs rounded border border-border-subtle bg-surface-muted"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-ink-secondary mb-0.5">End Time</label>
                      <input
                        type="time"
                        required
                        value={slot.endTime}
                        onChange={(e) => updateWeeklySlot(slot.dayOfWeek, {endTime: e.target.value})}
                        className="w-full px-2 py-1 text-xs rounded border border-border-subtle bg-surface-muted"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-ink-secondary mb-0.5">Volunteers Needed</label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        required
                        value={slot.volunteersRequired}
                        onChange={(e) =>
                          updateWeeklySlot(slot.dayOfWeek, {
                            volunteersRequired: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full px-2 py-1 text-xs rounded border border-border-subtle bg-surface-muted"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="rounded-lg border border-border-subtle bg-surface p-3 space-y-2.5">
              <div className="text-[11px] font-semibold text-ink-primary">
                Volunteer Commitment Policy
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cMustAttendAll}
                    onChange={(e) => setCMustAttendAll(e.target.checked)}
                  />
                  <span>Must attend all days</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!cMustAttendAll && cAllowDaySelection}
                    disabled={cMustAttendAll}
                    onChange={(e) => setCAllowDaySelection(e.target.checked)}
                  />
                  <span>Allow volunteers to pick days</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!cMustAttendAll && cAcceptFlexible}
                    disabled={cMustAttendAll}
                    onChange={(e) => setCAcceptFlexible(e.target.checked)}
                  />
                  <span>Accept flexible volunteers</span>
                </label>
              </div>
              {!cMustAttendAll && (
                <div className="flex items-center gap-2 text-xs">
                  <label htmlFor="cp-min-days" className="text-ink-secondary">
                    Minimum days per week:
                  </label>
                  <input
                    id="cp-min-days"
                    type="number"
                    min={1}
                    max={Math.max(1, cWeeklySchedule.length)}
                    value={Math.min(cMinWeeklyDays, Math.max(1, cWeeklySchedule.length))}
                    onChange={(e) => setCMinWeeklyDays(Math.max(1, Number(e.target.value) || 1))}
                    className="w-20 px-2 py-1 text-xs rounded border border-border-subtle bg-surface-muted"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-4 space-y-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1D4ED8]">
              <input
                type="checkbox"
                checked={cInvolvesChildren}
                onChange={(e) => setCInvolvesChildren(e.target.checked)}
              />
              Programme involves children, schools, or minor beneficiaries
            </label>
            <p className="text-[11px] text-[#1E40AF]">
              All 6 child-protection & permission declarations must be accepted before submitting for Administrator review. Permission proof uploads never auto-approve programmes.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-xs text-[#1E3A8A] pt-1">
              {[
                ['Official institutional permission obtained', dPerm, setDPerm],
                ['Continuous responsible supervision arranged', dSup, setDSup],
                ['Child protection policy followed', dProt, setDProt],
                ['No unauthorised private contact with children', dNoContact, setDNoContact],
                ['No unnecessary child personal data collected', dNoChildData, setDNoChildData],
                ['Strict media/photography consent followed', dMedia, setDMedia],
              ].map(([label, val, setter]) => (
                <label key={label as string} className="inline-flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={val as boolean}
                    onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>{label as string}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-1.5 text-xs rounded-lg border border-border-subtle bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-1.5 text-xs font-medium rounded-lg bg-ink-primary text-surface disabled:opacity-50 cursor-pointer"
            >
              {creating ? 'Creating…' : 'Create Programme Draft'}
            </button>
          </div>
        </form>
      )}

      {/* Programme List */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {loading ? (
          <div className="col-span-full rounded-xl border border-border-subtle bg-surface p-6 text-center text-sm text-ink-secondary">
            Loading programmes…
          </div>
        ) : programmes.length === 0 ? (
          <div className="col-span-full rounded-xl border border-border-subtle bg-surface p-6 text-center text-sm text-ink-secondary">
            No programmes created yet. Click <strong>New Programme</strong> to start.
          </div>
        ) : (
          programmes.map((prog) => {
            const isSelected = selectedId === prog._id;
            return (
              <button
                key={prog._id}
                type="button"
                onClick={() => {
                  setSelectedId(prog._id);
                  setDetailTab('overview');
                  setIssuedQr(null);
                }}
                className={`text-left rounded-xl border p-4 space-y-2 transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-ink-primary bg-surface'
                    : 'border-border-subtle bg-surface hover:bg-surface-muted'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-ink-secondary">{prog.programmeCode}</span>
                  <span className={`px-2 py-0.5 text-[11px] font-medium rounded border ${statusTone(prog.status)}`}>
                    {formatLabel(prog.status)}
                  </span>
                </div>
                <div className="text-sm font-semibold text-ink-primary">{prog.name}</div>
                <div className="text-xs text-ink-secondary">
                  {prog.sectorDisplay || prog.sector} · {prog.location.district}
                </div>
                <div className="text-[11px] text-ink-secondary">
                  {prog.approvedVolunteerCount} / {prog.requirements.volunteersRequired} volunteers · {prog.totalVerifiedHours.toFixed(1)} hrs
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Selected Programme Detail Workspace */}
      {selectedId && (
        <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-5">
          {detailLoading || !selectedProg ? (
            <div className="text-sm text-ink-secondary">Loading programme workspace…</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-ink-secondary">{selectedProg.programmeCode}</span>
                    <span className={`px-2 py-0.5 text-[11px] font-medium rounded border ${statusTone(selectedProg.status)}`}>
                      {formatLabel(selectedProg.status)}
                    </span>
                  </div>
                  <h3 className="text-lg font-semibold text-ink-primary mt-1">{selectedProg.name}</h3>
                  <p className="text-xs text-ink-secondary mt-0.5">
                    {selectedProg.scheduleSummary} · {selectedProg.institutionName || 'Community Site'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {['draft', 'changes_requested', 'documents_requested'].includes(selectedProg.status) && (
                    <button
                      type="button"
                      onClick={() => void handleSubmitForReview()}
                      className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-ink-primary text-surface cursor-pointer"
                    >
                      Submit for Admin Review
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowIncidentModal(true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted text-[#991B1B] cursor-pointer"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Report Incident
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    {id: 'overview', label: 'Overview & Proof Docs', icon: ShieldCheck},
                    {id: 'applicants', label: `Applicants (${applications.length})`, icon: Users},
                    {id: 'sessions', label: `Sessions (${sessions.length})`, icon: Calendar},
                    {id: 'qr', label: `QR & Check-Ins (${qrCheckIns.length})`, icon: QrCode},
                    {id: 'reports', label: `Progress Reports (${reports.length})`, icon: FileText},
                  ] as Array<{id: DetailTab; label: string; icon: typeof Users}>
                ).map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDetailTab(t.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                        detailTab === t.id
                          ? 'bg-ink-primary text-surface border-ink-primary'
                          : 'bg-surface-muted text-ink-secondary border-border-subtle'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {detailTab === 'overview' && (
                <div className="space-y-4">
                  <p className="text-sm text-ink-secondary">{selectedProg.description}</p>
                  {selectedProg.reviewNote && (
                    <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                      <strong>Admin review note:</strong> {selectedProg.reviewNote}
                    </div>
                  )}

                  <div className="rounded-lg border border-border-subtle bg-surface-muted p-4 space-y-3">
                    <div className="text-xs font-semibold text-ink-primary">
                      Private Permission Evidence (Restricted to Platform Admins)
                    </div>
                    <p className="text-[11px] text-ink-secondary">
                      Uploading a permission document does <strong>not</strong> auto-approve the programme. Administrators review documents securely.
                    </p>
                    <form onSubmit={handleUploadEvidence} className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[200px]">
                        <input
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.webp"
                          onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                          className="w-full text-xs"
                        />
                      </div>
                      <input
                        type="text"
                        value={docDesc}
                        onChange={(e) => setDocDesc(e.target.value)}
                        placeholder="Document description (e.g., Principal Permission Letter)"
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                      <button
                        type="submit"
                        disabled={!docFile || uploadingDoc}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-ink-primary text-surface disabled:opacity-50 cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {uploadingDoc ? 'Uploading…' : 'Upload Proof'}
                      </button>
                    </form>
                    {selectedProg.safeguarding.permissionDocuments?.length > 0 && (
                      <div className="space-y-1.5 pt-2">
                        {selectedProg.safeguarding.permissionDocuments.map((doc) => (
                          <div
                            key={doc._id}
                            className="flex flex-wrap items-center justify-between gap-2 text-xs bg-surface border border-border-subtle rounded px-3 py-2"
                          >
                            <span className="font-medium text-ink-primary">{doc.originalName}</span>
                            <span className="text-ink-secondary">{formatLabel(doc.verificationStatus)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detailTab === 'applicants' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-ink-secondary">
                      Ranked by advisory match score. Teaching details are <strong>self-declared</strong> (not verified credentials). Private ID docs, phone, and email are withheld.
                    </div>
                    <select
                      aria-label="Filter programme applicants by classification"
                      value={appClassFilter}
                      onChange={(e) => setAppClassFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-surface border border-border-subtle rounded-lg"
                    >
                      <option value="">All Applicants</option>
                      <option value="student">
                        Students{appClassCounts ? ` (${appClassCounts.student})` : ''}
                      </option>
                      <option value="graduate">
                        Graduates / Non-students{appClassCounts ? ` (${appClassCounts.graduate})` : ''}
                      </option>
                      <option value="pending_graduation_info">
                        Graduation Info Pending{appClassCounts ? ` (${appClassCounts.pending_graduation_info})` : ''}
                      </option>
                    </select>
                  </div>
                  {selectedProg && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${getApplicantCategoryMeta(selectedProg.applicantCategory).badgeClass}`}>
                        Eligible: {selectedProg.applicantCategoryLabel || getApplicantCategoryMeta(selectedProg.applicantCategory).label}
                      </span>
                      {selectedProg.isLegacyApplicantCategory && (
                        <span className="text-[11px] text-amber-800">
                          Legacy default (&quot;Both&quot;) — please review eligibility category.
                        </span>
                      )}
                    </div>
                  )}
                  {applications.length === 0 ? (
                    <p className="text-sm text-ink-secondary">No volunteer applications match this filter.</p>
                  ) : (
                    applications.map((app) => {
                      const progDays = (
                        selectedProg?.weeklySchedule && selectedProg.weeklySchedule.length > 0
                          ? selectedProg.weeklySchedule.map((s) => s.dayOfWeek)
                          : (selectedProg?.schedule?.recurringDays || [])
                      ) as ProgrammeDayOfWeek[];
                      const matchBadge = app.scheduleMatchStatus
                        ? getScheduleMatchBadge(app.scheduleMatchStatus)
                        : null;
                      const assignBadge =
                        app.assignmentStatus && app.assignmentStatus !== 'none'
                          ? getAssignmentStatusBadge(app.assignmentStatus)
                          : null;
                      const isAssigning = assignAppId === app._id;
                      return (
                        <div
                          key={app._id}
                          className="rounded-lg border border-border-subtle p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="space-y-1.5 max-w-2xl">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-ink-primary">
                                  {app.volunteer?.fullName || 'Volunteer'}
                                </span>
                                {app.volunteer?.educationClassification && (() => {
                                  const meta = getEducationClassificationMeta(
                                    app.volunteer.educationClassification as
                                      | 'student'
                                      | 'graduate'
                                      | 'pending_graduation_info'
                                  );
                                  return (
                                    <span
                                      className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${meta.className}`}
                                    >
                                      {meta.label}
                                    </span>
                                  );
                                })()}
                                {app.studentPlatformId && (
                                  <span className="text-[11px] font-mono text-ink-secondary">
                                    {app.studentPlatformId}
                                  </span>
                                )}
                                <span className="px-2 py-0.5 text-[11px] rounded border border-[#DDD6FE] bg-[#F5F3FF] text-[#5B21B6] font-medium">
                                  {app.matchScore}% match
                                </span>
                                {matchBadge && (
                                  <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${matchBadge.className}`}>
                                    {matchBadge.label}
                                  </span>
                                )}
                                <span className={`px-2 py-0.5 text-[11px] font-medium rounded border ${statusTone(app.status)}`}>
                                  {formatLabel(app.status)}
                                </span>
                                {assignBadge && (
                                  <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${assignBadge.className}`}>
                                    {assignBadge.label}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-secondary">
                                {app.volunteer?.interestedSectors && app.volunteer.interestedSectors.length > 0 && (
                                  <span>
                                    <strong className="text-ink-primary">Sectors:</strong>{' '}
                                    {app.volunteer.interestedSectors.join(', ')}
                                  </span>
                                )}
                                <span>
                                  <strong className="text-ink-primary">Weekly availability:</strong>{' '}
                                  {app.volunteer?.weeklyAvailability?.summary ||
                                    formatAvailabilityShort(app.volunteer?.weeklyAvailability)}
                                </span>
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
                                </div>
                              ) : null}
                              {app.volunteer?.teachingPreferences && (
                                <div className="text-xs text-ink-secondary bg-surface-muted border border-border-subtle rounded px-3 py-2">
                                  <strong className="text-ink-primary">Self-declared teaching info:</strong>{' '}
                                  Subjects: {app.volunteer.teachingPreferences.subjects?.join(', ') || '—'} · Classes:{' '}
                                  {app.volunteer.teachingPreferences.classGroups?.join(', ') || '—'} · Experience:{' '}
                                  {getTeachingExperienceLabel(app.volunteer.teachingPreferences.experienceLevel)} · Languages:{' '}
                                  {app.volunteer.teachingPreferences.preferredLanguages?.join(', ') || '—'}
                                </div>
                              )}
                              {app.motivationNote && (
                                <div className="text-xs text-ink-secondary">Note: {app.motivationNote}</div>
                              )}
                            </div>
                            {(app.status === 'pending' || app.status === 'approved') && !isAssigning && (
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const prefill =
                                      app.assignedDays && app.assignedDays.length > 0
                                        ? app.assignedDays
                                        : app.requestedDays && app.requestedDays.length > 0
                                          ? app.requestedDays
                                          : progDays;
                                    setAssignAppId(app._id);
                                    setAssignDays(prefill);
                                    setAssignNote(app.assignmentNote || '');
                                  }}
                                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#166534] text-white cursor-pointer"
                                >
                                  {app.status === 'approved' ? 'Reassign Days' : 'Approve & Assign Days'}
                                </button>
                                {app.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleApplicationDecision(app._id, 'rejected')}
                                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted text-[#991B1B] cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {isAssigning && (
                            <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3 space-y-2.5">
                              <div className="text-xs font-semibold text-[#166534]">
                                Assign Specific Day(s) — volunteer will receive a notification and must confirm before sessions activate.
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {progDays.map((day) => {
                                  const checked = assignDays.includes(day);
                                  const isReq = app.requestedDays?.includes(day);
                                  return (
                                    <label
                                      key={day}
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded border cursor-pointer ${
                                        checked
                                          ? 'bg-[#166534] text-white border-[#166534]'
                                          : 'bg-white text-ink-primary border-border-subtle'
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                          setAssignDays((prev) =>
                                            prev.includes(day)
                                              ? prev.filter((x) => x !== day)
                                              : [...prev, day]
                                          )
                                        }
                                      />
                                      <span>{DAY_SHORT_LABELS[day] || day}</span>
                                      {isReq && (
                                        <span className="text-[10px] opacity-80">(req)</span>
                                      )}
                                    </label>
                                  );
                                })}
                              </div>
                              <input
                                type="text"
                                value={assignNote}
                                onChange={(e) => setAssignNote(e.target.value)}
                                placeholder="Optional note about reporting point or responsibilities…"
                                className="w-full px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-white"
                              />
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={assignBusy || assignDays.length === 0}
                                  onClick={() =>
                                    void handleApplicationDecision(
                                      app._id,
                                      'approved',
                                      selectedProg?.requirements.responsibilities || 'Assigned session volunteer',
                                      assignDays,
                                      assignNote
                                    )
                                  }
                                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#166534] text-white disabled:opacity-50 cursor-pointer"
                                >
                                  {assignBusy ? 'Saving…' : 'Send Assignment for Confirmation'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAssignAppId(null);
                                    setAssignDays([]);
                                    setAssignNote('');
                                  }}
                                  className="px-2.5 py-1.5 text-xs rounded-lg border border-border-subtle bg-white cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {detailTab === 'sessions' && (
                <div className="overflow-x-auto">
                  {sessions.length === 0 ? (
                    <p className="text-sm text-ink-secondary">
                      Recurring sessions are generated automatically once an Administrator approves the programme.
                    </p>
                  ) : (
                    <table className="w-full text-xs text-left">
                      <thead className="border-b border-border-subtle text-ink-secondary">
                        <tr>
                          <th className="py-2 pr-3">#</th>
                          <th className="py-2 pr-3">Date & Time</th>
                          <th className="py-2 pr-3">Assigned</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {sessions.map((s) => (
                          <tr key={s._id}>
                            <td className="py-2.5 pr-3 font-mono">{s.sessionNumber}</td>
                            <td className="py-2.5 pr-3 tabular-nums">
                              {s.sessionDateKey} · {s.startTime}–{s.endTime}
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums">
                              {s.assignedVolunteerIds.length} / {(s as ProgrammeSessionDto & {volunteersRequired?: number}).volunteersRequired || selectedProg.requirements.volunteersRequired}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className={`px-2 py-0.5 text-[11px] font-medium rounded border ${statusTone(s.status)}`}>
                                {formatLabel(s.status)}
                              </span>
                            </td>
                            <td className="py-2.5 flex flex-wrap gap-1.5">
                              {!['completed', 'cancelled'].includes(s.status) && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSessionModal({session: s, action: 'complete'});
                                      setSNote('');
                                      setSProgressObs('');
                                    }}
                                    className="px-2 py-1 rounded border border-border-subtle bg-surface-muted text-[#166534] cursor-pointer"
                                  >
                                    Complete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSessionModal({session: s, action: 'reschedule'});
                                      setSNewDate(s.sessionDateKey);
                                      setSNewStart(s.startTime);
                                      setSNewEnd(s.endTime);
                                      setSNote('');
                                    }}
                                    className="px-2 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer"
                                  >
                                    Reschedule
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSessionModal({session: s, action: 'report_absence'});
                                      setSNote('');
                                    }}
                                    className="px-2 py-1 rounded border border-border-subtle bg-surface-muted cursor-pointer"
                                  >
                                    Absence
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSessionModal({session: s, action: 'cancel'});
                                      setSNote('');
                                    }}
                                    className="px-2 py-1 rounded border border-border-subtle bg-surface-muted text-[#991B1B] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void handleIssueQr(s._id, 'check_in');
                                      setDetailTab('qr');
                                    }}
                                    className="px-2 py-1 rounded border border-border-subtle bg-ink-primary text-surface cursor-pointer"
                                  >
                                    Check-In QR
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {detailTab === 'qr' && (
                <div className="space-y-4">
                  {issuedQr && (
                    <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-4 space-y-2">
                      <div className="text-xs font-semibold text-[#166534]">
                        Active Session QR Token — Session #{issuedQr.sessionNumber} ({issuedQr.sessionDateKey}) · {formatLabel(issuedQr.purpose)}
                      </div>
                      <code className="block text-xs font-mono break-all bg-white border border-[#BBF7D0] rounded p-2 text-ink-primary">
                        {issuedQr.token}
                      </code>
                      <div className="text-[11px] text-[#166534]">
                        Expires at: {new Date(issuedQr.expiresAt).toLocaleString()}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {sessions
                      .filter((s) => !['completed', 'cancelled'].includes(s.status))
                      .slice(0, 6)
                      .map((s) => (
                        <div key={s._id} className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface-muted px-2 py-1 text-xs">
                          <span>#{s.sessionNumber} ({s.sessionDateKey})</span>
                          <button
                            type="button"
                            onClick={() => void handleIssueQr(s._id, 'check_in')}
                            className="px-1.5 py-0.5 rounded bg-ink-primary text-surface cursor-pointer"
                          >
                            In
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleIssueQr(s._id, 'check_out')}
                            className="px-1.5 py-0.5 rounded border border-border-subtle bg-surface cursor-pointer"
                          >
                            Out
                          </button>
                        </div>
                      ))}
                  </div>

                  {qrCheckIns.length === 0 ? (
                    <p className="text-sm text-ink-secondary">No QR check-ins recorded yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="border-b border-border-subtle text-ink-secondary">
                          <tr>
                            <th className="py-2 pr-3">Volunteer ID</th>
                            <th className="py-2 pr-3">Session Date</th>
                            <th className="py-2 pr-3">Hours</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {qrCheckIns.map((ci) => (
                            <tr key={ci._id}>
                              <td className="py-2 pr-3 font-mono">{ci.studentPlatformId || ci.studentUserId}</td>
                              <td className="py-2 pr-3 font-mono">{ci.sessionDateKey}</td>
                              <td className="py-2 pr-3 tabular-nums">{(ci.calculatedHours || 0).toFixed(2)} hrs</td>
                              <td className="py-2 pr-3">
                                <span className={`px-2 py-0.5 text-[11px] rounded border ${statusTone(ci.status)}`}>
                                  {formatLabel(ci.status)}
                                </span>
                              </td>
                              <td className="py-2">
                                {ci.status !== 'confirmed' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleConfirmCheckIn(ci._id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#166534] text-white cursor-pointer"
                                  >
                                    <CheckCircle2 className="h-3 w-3" />
                                    Confirm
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
              )}

              {detailTab === 'reports' && (
                <div className="space-y-4">
                  <form onSubmit={handleSubmitReport} className="rounded-lg border border-border-subtle bg-surface-muted p-4 space-y-3">
                    <div className="text-xs font-semibold text-ink-primary">
                      Submit Periodic Progress Report (marked as NGO Reported until Admin reviews)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <input
                        type="text"
                        required
                        value={rLabel}
                        onChange={(e) => setRLabel(e.target.value)}
                        placeholder="Period (e.g., January 2027)"
                        className="px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                      <input
                        type="date"
                        required
                        value={rStart}
                        onChange={(e) => setRStart(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                      <input
                        type="date"
                        required
                        value={rEnd}
                        onChange={(e) => setREnd(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                      <input
                        type="number"
                        min={0}
                        value={rBeneficiaries}
                        onChange={(e) => setRBeneficiaries(Number(e.target.value))}
                        placeholder="Aggregate beneficiaries"
                        className="px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                    </div>
                    <textarea
                      rows={2}
                      required
                      value={rActivities}
                      onChange={(e) => setRActivities(e.target.value)}
                      placeholder="Activities covered during this period…"
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={rChallenges}
                        onChange={(e) => setRChallenges(e.target.value)}
                        placeholder="Challenges faced (optional)"
                        className="px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                      <input
                        type="text"
                        value={rAchievements}
                        onChange={(e) => setRAchievements(e.target.value)}
                        placeholder="Achievements (optional)"
                        className="px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                    </div>
                    {selectedProg.sector === 'Education' && (
                      <input
                        type="text"
                        value={rEduObs}
                        onChange={(e) => setREduObs(e.target.value)}
                        placeholder="Optional classroom observations (avoid unverified learning outcome claims)"
                        className="w-full px-2.5 py-1.5 text-xs rounded border border-border-subtle bg-surface"
                      />
                    )}
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-ink-primary text-surface cursor-pointer"
                    >
                      Submit Progress Report
                    </button>
                  </form>

                  <div className="space-y-2">
                    {reports.map((rep) => (
                      <div key={rep._id} className="rounded-lg border border-border-subtle p-3 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-ink-primary">
                            {rep.periodLabel} (v{rep.version})
                          </span>
                          <span className={`px-2 py-0.5 rounded border font-medium ${statusTone(rep.verificationStatus)}`}>
                            {formatLabel(rep.verificationStatus)}
                          </span>
                        </div>
                        <div className="text-ink-secondary">{rep.activitiesCovered}</div>
                        <div className="text-ink-secondary">
                          Sessions: {rep.sessionsCompleted}/{rep.sessionsScheduled} · Consistency: {rep.attendanceConsistencyPercent}% · Hours: {rep.verifiedVolunteerHours}
                        </div>
                        {rep.verificationNote && (
                          <div className="text-[#92400E]">Admin note: {rep.verificationNote}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Session Action Modal */}
      {sessionModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSessionModalSubmit} className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-semibold text-ink-primary">
              {formatLabel(sessionModal.action)} — Session #{sessionModal.session.sessionNumber}
            </h3>
            {sessionModal.action === 'reschedule' ? (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <input type="date" required value={sNewDate} onChange={(e) => setSNewDate(e.target.value)} className="px-2 py-1.5 text-xs border border-border-subtle rounded" />
                  <input type="time" required value={sNewStart} onChange={(e) => setSNewStart(e.target.value)} className="px-2 py-1.5 text-xs border border-border-subtle rounded" />
                  <input type="time" required value={sNewEnd} onChange={(e) => setSNewEnd(e.target.value)} className="px-2 py-1.5 text-xs border border-border-subtle rounded" />
                </div>
                <textarea
                  rows={2}
                  required
                  value={sNote}
                  onChange={(e) => setSNote(e.target.value)}
                  placeholder="Reason for rescheduling (preserved in schedule history)…"
                  className="w-full px-3 py-2 text-xs rounded border border-border-subtle bg-surface-muted"
                />
              </div>
            ) : (
              <textarea
                rows={3}
                required
                value={sNote}
                onChange={(e) => setSNote(e.target.value)}
                placeholder={
                  sessionModal.action === 'complete'
                    ? 'Activity report for this session…'
                    : sessionModal.action === 'cancel'
                      ? 'Reason for cancellation (assigned volunteers will be notified)…'
                      : 'Absence / replacement note…'
                }
                className="w-full px-3 py-2 text-xs rounded border border-border-subtle bg-surface-muted"
              />
            )}
            {sessionModal.action === 'complete' && (
              <input
                type="text"
                value={sProgressObs}
                onChange={(e) => setSProgressObs(e.target.value)}
                placeholder="Optional progress observations"
                className="w-full px-3 py-2 text-xs rounded border border-border-subtle bg-surface-muted"
              />
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSessionModal(null)} className="px-3 py-1.5 text-xs rounded border border-border-subtle bg-surface-muted cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="px-3 py-1.5 text-xs font-medium rounded bg-ink-primary text-surface cursor-pointer">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Incident Modal */}
      {showIncidentModal && selectedProg && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleReportIncident} className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-base font-semibold text-ink-primary">Report Safeguarding Incident</h3>
            <select value={incSeverity} onChange={(e) => setIncSeverity(e.target.value)} className="w-full px-3 py-2 text-xs rounded border border-border-subtle bg-surface-muted">
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
            <input type="text" required value={incSummary} onChange={(e) => setIncSummary(e.target.value)} placeholder="Incident summary" className="w-full px-3 py-2 text-xs rounded border border-border-subtle bg-surface-muted" />
            <textarea rows={3} required value={incDetails} onChange={(e) => setIncDetails(e.target.value)} placeholder="Incident details (avoid unnecessary child personal data)" className="w-full px-3 py-2 text-xs rounded border border-border-subtle bg-surface-muted" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowIncidentModal(false)} className="px-3 py-1.5 text-xs rounded border border-border-subtle bg-surface-muted cursor-pointer">Cancel</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-medium rounded bg-[#991B1B] text-white cursor-pointer">Submit</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
