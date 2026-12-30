import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Building2,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  FolderKanban,
  LayoutDashboard,
  Menu,
  QrCode,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext';
import {useAutoRefresh} from '../hooks/useAutoRefresh';
import {
  NgoAnalyticsSection,
  NgoImpactFeedbackSection,
  NgoQrAttendanceSection,
} from './NgoAnalyticsImpactPanel';
import {NgoCertificateManagement} from './NgoCertificateManagement';
import {NgoEngagementPanel} from './NgoEngagementPanel';
import {NgoRecruitmentSafetyPanel} from './RecruitmentSafetyPanels';
import {NgoAutomationSummaryCard} from './NgoAutomationSummaryCard';
import {
  NgoTaskProofReviewPanel,
  TaskProofStatusBadge,
} from './TaskProofComponents';
import {NgoProfileEnhancements, NgoReliabilityCard} from './NgoEnhancementsPanel';
import {NgoProgrammesPanel} from './NgoProgrammesPanel';
import {
  VOLUNTEERING_SECTORS,
  getEducationClassificationMeta,
} from '../utils/volunteeringSectors';
import {NotificationCenterPanel} from './NotificationCenterPanel';
import {
  ComplianceBanner,
  ComplianceCompletionPage,
} from './ComplianceBannerAndPage';
import {
  approveNgoRegistrationApi,
  createNgoEventApi,
  createNgoEventTaskApi,
  deleteNgoTaskApi,
  fetchNgoEventAttendanceApi,
  fetchNgoEventCreditsApi,
  fetchNgoEventDetailApi,
  fetchNgoEventRegistrationsApi,
  fetchNgoEventsApi,
  fetchNgoEventTasksApi,
  markNgoEventAttendanceApi,
  rejectNgoRegistrationApi,
  transitionNgoEventApi,
  updateNgoEventApi,
  updateNgoProfileApi,
  updateNgoTaskApi,
  verifyNgoAttendanceApi,
  type AttendanceStatus,
  type CreditAwardMode,
  type CreditTransactionItemDto,
  type EventDto,
  type NgoAttendanceRosterItemDto,
  type NgoEventCreditSummaryDto,
  type NgoEventListItemDto,
  type NgoEventRegistrationDto,
  type NgoProfileDto,
  type NgoTaskItemDto,
  type PaginationDto,
  type TaskPriority,
  type TaskStatus,
} from '../services/api';

type NgoTopSection =
  | 'dashboard'
  | 'analytics'
  | 'events'
  | 'programmes'
  | 'create'
  | 'certificates'
  | 'notifications'
  | 'compliance'
  | 'profile'
  | 'manage';
type EventManageTab =
  | 'overview'
  | 'engagement'
  | 'recruitment'
  | 'applicants'
  | 'tasks'
  | 'attendance'
  | 'qr'
  | 'impact'
  | 'credits'
  | 'certificates';

const MAIN_NAV: Array<{
  id: Exclude<NgoTopSection, 'manage'>;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  {id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard},
  {id: 'analytics', label: 'Analytics & Reports', icon: BarChart3},
  {id: 'events', label: 'Manage Events', icon: FolderKanban},
  {id: 'programmes', label: 'Ongoing Programmes', icon: Users},
  {id: 'create', label: 'Create Event', icon: CalendarPlus},
  {id: 'certificates', label: 'Certificates', icon: FileCheck2},
  {id: 'notifications', label: 'Notifications', icon: Bell},
  {id: 'compliance', label: 'Requirements', icon: ShieldCheck},
  {id: 'profile', label: 'My Profile', icon: Building2},
];

const MANAGE_TABS: Array<{
  id: EventManageTab;
  label: string;
  icon: typeof Users;
}> = [
  {id: 'overview', label: 'Details & Edit', icon: FolderKanban},
  {id: 'engagement', label: 'Engagement & Waitlist', icon: BarChart3},
  {id: 'recruitment', label: 'Recruitment & Safety', icon: ShieldCheck},
  {id: 'applicants', label: 'Applicants', icon: Users},
  {id: 'tasks', label: 'Tasks', icon: ClipboardList},
  {id: 'attendance', label: 'Attendance', icon: CheckCircle2},
  {id: 'qr', label: 'QR Attendance', icon: QrCode},
  {id: 'impact', label: 'Impact & Feedback', icon: ShieldCheck},
  {id: 'credits', label: 'Credits', icon: Award},
  {id: 'certificates', label: 'Certificates', icon: FileCheck2},
];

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

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function defaultEventDates() {
  const now = Date.now();
  return {
    deadline: toDatetimeLocalValue(new Date(now + 20 * 24 * 3600 * 1000).toISOString()),
    start: toDatetimeLocalValue(new Date(now + 26 * 24 * 3600 * 1000).toISOString()),
    end: toDatetimeLocalValue(new Date(now + 26 * 24 * 3600 * 1000 + 4 * 3600 * 1000).toISOString()),
  };
}

function statusTextTone(status: string): string {
  switch (status) {
    case 'published':
    case 'approved':
    case 'completed':
    case 'present':
    case 'verified':
    case 'earned':
    case 'bonus':
      return 'text-[#166534]';
    case 'pending':
    case 'ongoing':
    case 'in_progress':
    case 'marked':
    case 'adjustment':
      return 'text-[#92400E]';
    case 'cancelled':
    case 'rejected':
    case 'absent':
    case 'reversal':
      return 'text-[#991B1B]';
    default:
      return 'text-ink-secondary';
  }
}

function formatLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function NgoPortal({
  deepLinkTarget,
}: {
  deepLinkTarget?: {
    tab?: string;
    eventId?: string;
    invitationId?: string;
    reportId?: string;
    feedbackId?: string;
    userId?: string;
    logId?: string;
    taskId?: string;
    seq: number;
  } | null;
} = {}) {
  const {token, user, profile, refreshSession} = useAuth();
  const [complianceRefreshKey, setComplianceRefreshKey] = useState(0);
  const ngoProfile = profile as NgoProfileDto | null;

  const [section, setSection] = useState<NgoTopSection>('dashboard');
  const [manageTab, setManageTab] = useState<EventManageTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [banner, setBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Event list state
  const [eventStatusFilter, setEventStatusFilter] = useState('');
  const [eventsPage, setEventsPage] = useState(1);
  const [events, setEvents] = useState<NgoEventListItemDto[]>([]);
  const [eventsPagination, setEventsPagination] = useState<PaginationDto | null>(null);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [eventsError, setEventsError] = useState<string | null>(null);

  // Selected event workspace
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<EventDto | null>(null);
  const [eventStats, setEventStats] = useState<{
    pendingCount: number;
    approvedCount: number;
    taskCount: number;
    attendanceCount: number;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Create Event form state
  const defaults = defaultEventDates();
  const [cTitle, setCTitle] = useState('');
  const [cDescription, setCDescription] = useState('');
  const [cCategory, setCCategory] = useState('Education');
  const [cSector, setCSector] = useState('Education');
  const [cSectorOther, setCSectorOther] = useState('');
  const [cApplicantCategory, setCApplicantCategory] = useState<'students_only' | 'non_students_only' | 'both'>('both');
  const [cLocation, setCLocation] = useState(ngoProfile?.city || '');
  const [cIsRemote, setCIsRemote] = useState(false);
  const [cDeadline, setCDeadline] = useState(defaults.deadline);
  const [cStartDate, setCStartDate] = useState(defaults.start);
  const [cEndDate, setCEndDate] = useState(defaults.end);
  const [cMaxVolunteers, setCMaxVolunteers] = useState('25');
  const [cMinVolunteers, setCMinVolunteers] = useState('5');
  const [cIsOutdoor, setCIsOutdoor] = useState(false);
  const [cEventTimezone, setCEventTimezone] = useState('Asia/Kolkata');
  const [cEventCity, setCEventCity] = useState(ngoProfile?.city || '');
  const [cEventArea, setCEventArea] = useState('');
  const [cEventPincode, setCEventPincode] = useState('');
  const [cScheduleMode] = useState<'enforced'>('enforced');
  const [cCreditMode, setCCreditMode] = useState<CreditAwardMode>('per_event');
  const [cCreditsOffered, setCCreditsOffered] = useState('15');
  const [cMaxCredits, setCMaxCredits] = useState('15');
  const [cSkills, setCSkills] = useState('');
  const [cStatus, setCStatus] = useState<'published' | 'draft'>('published');
  const [creatingEvent, setCreatingEvent] = useState(false);

  // Edit Event form state
  const [eTitle, setETitle] = useState('');
  const [eDescription, setEDescription] = useState('');
  const [eCategory, setECategory] = useState('');
  const [eSector, setESector] = useState('');
  const [eSectorOther, setESectorOther] = useState('');
  const [eApplicantCategory, setEApplicantCategory] = useState<'students_only' | 'non_students_only' | 'both'>('both');
  const [eLocation, setELocation] = useState('');
  const [eIsRemote, setEIsRemote] = useState(false);
  const [eDeadline, setEDeadline] = useState('');
  const [eStartDate, setEStartDate] = useState('');
  const [eEndDate, setEEndDate] = useState('');
  const [eMaxVolunteers, setEMaxVolunteers] = useState('');
  const [eCreditMode, setECreditMode] = useState<CreditAwardMode>('per_event');
  const [eCreditsOffered, setECreditsOffered] = useState('');
  const [eMaxCredits, setEMaxCredits] = useState('');
  const [eSkills, setESkills] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Cancel event modal
  const [cancelEventOpen, setCancelEventOpen] = useState(false);
  const [cancelEventReason, setCancelEventReason] = useState('');
  const [transitionBusy, setTransitionBusy] = useState(false);

  // Applicants state
  const [regFilter, setRegFilter] = useState('');
  const [regClassFilter, setRegClassFilter] = useState('');
  const [regPage, setRegPage] = useState(1);
  const [regClassCounts, setRegClassCounts] = useState<{
    student: number;
    graduate: number;
    pending_graduation_info: number;
  } | null>(null);
  const [registrations, setRegistrations] = useState<NgoEventRegistrationDto[]>([]);
  const [regPagination, setRegPagination] = useState<PaginationDto | null>(null);
  const [regLoading, setRegLoading] = useState(false);
  const [regActionBusyId, setRegActionBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<NgoEventRegistrationDto | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Tasks state
  const [approvedPool, setApprovedPool] = useState<NgoEventRegistrationDto[]>([]);
  const [tasks, setTasks] = useState<NgoTaskItemDto[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [taskAssigneeId, setTaskAssigneeId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [taskProofRequired, setTaskProofRequired] = useState(false);
  const [taskProofInstructions, setTaskProofInstructions] = useState('');
  const [taskProofMinImages, setTaskProofMinImages] = useState(1);
  const [taskProofMaxImages, setTaskProofMaxImages] = useState(3);
  const [highlightTaskId, setHighlightTaskId] = useState<string | null>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskEditTarget, setTaskEditTarget] = useState<NgoTaskItemDto | null>(null);
  const [taskDeleteTarget, setTaskDeleteTarget] = useState<NgoTaskItemDto | null>(null);
  const [taskActionBusy, setTaskActionBusy] = useState(false);

  // Attendance state
  const [attRoster, setAttRoster] = useState<NgoAttendanceRosterItemDto[]>([]);
  const [attLoading, setAttLoading] = useState(false);
  const [markTarget, setMarkTarget] = useState<NgoAttendanceRosterItemDto | null>(null);
  const [markStatus, setMarkStatus] = useState<AttendanceStatus>('present');
  const [markHours, setMarkHours] = useState('2');
  const [markNotes, setMarkNotes] = useState('');
  const [verifyTarget, setVerifyTarget] = useState<NgoAttendanceRosterItemDto | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<AttendanceStatus>('present');
  const [verifyHours, setVerifyHours] = useState('2');
  const [verifyNotes, setVerifyNotes] = useState('');
  const [reversalReason, setReversalReason] = useState('');
  const [attBusy, setAttBusy] = useState(false);

  // Credits state
  const [creditsPage, setCreditsPage] = useState(1);
  const [creditSummary, setCreditSummary] = useState<NgoEventCreditSummaryDto | null>(null);
  const [creditTxs, setCreditTxs] = useState<CreditTransactionItemDto[]>([]);
  const [creditPagination, setCreditPagination] = useState<PaginationDto | null>(null);
  const [creditsLoading, setCreditsLoading] = useState(false);

  // Organization & Signatory profile state
  const [pSignatoryName, setPSignatoryName] = useState(
    ngoProfile?.authorizedSignatoryName || ngoProfile?.contactPersonName || ''
  );
  const [pSignatoryDesignation, setPSignatoryDesignation] = useState(
    ngoProfile?.authorizedSignatoryDesignation || 'Authorized Signatory'
  );
  const [pContactName, setPContactName] = useState(ngoProfile?.contactPersonName || '');
  const [pContactPhone, setPContactPhone] = useState(ngoProfile?.contactPhone || '');
  const [pWebsite, setPWebsite] = useState(ngoProfile?.website || '');
  const [pAddress, setPAddress] = useState(ngoProfile?.address || '');
  const [pCity, setPCity] = useState(ngoProfile?.city || '');
  const [pState, setPState] = useState(ngoProfile?.state || '');
  const [pDistrict, setPDistrict] = useState(ngoProfile?.district || '');
  const [pMission, setPMission] = useState(ngoProfile?.missionStatement || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await fetchNgoEventsApi(token, {
        status: eventStatusFilter,
        page: eventsPage,
        limit: 20,
      });
      setEvents(res.events);
      setEventsPagination(res.pagination);
    } catch (err) {
      setEventsError(err instanceof Error ? err.message : 'Failed to load NGO events.');
    } finally {
      setEventsLoading(false);
    }
  }, [token, eventStatusFilter, eventsPage]);

  const syncEditFormFromEvent = (ev: EventDto) => {
    setETitle(ev.title);
    setEDescription(ev.description);
    setECategory(ev.category);
    setESector(ev.sector || '');
    setESectorOther(ev.sectorOtherDescription || '');
    setEApplicantCategory(ev.applicantCategory || 'both');
    setELocation(ev.location);
    setEIsRemote(ev.isRemote);
    setEDeadline(toDatetimeLocalValue(ev.registrationDeadline));
    setEStartDate(toDatetimeLocalValue(ev.startDate));
    setEEndDate(toDatetimeLocalValue(ev.endDate));
    setEMaxVolunteers(String(ev.maxVolunteers));
    setECreditMode(ev.creditAwardMode);
    setECreditsOffered(String(ev.creditsOffered));
    setEMaxCredits(String(ev.maxCreditsPerEvent));
    setESkills((ev.requiredSkills || []).join(', '));
  };

  const loadSelectedEventDetail = useCallback(
    async (evId: string) => {
      setDetailLoading(true);
      try {
        const res = await fetchNgoEventDetailApi(token, evId);
        setSelectedEvent(res.event);
        setEventStats(res.stats);
        syncEditFormFromEvent(res.event);
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load event details.',
        });
      } finally {
        setDetailLoading(false);
      }
    },
    [token]
  );

  const loadApplicants = useCallback(
    async (evId: string) => {
      setRegLoading(true);
      try {
        const res = await fetchNgoEventRegistrationsApi(token, evId, {
          status: regFilter,
          classification: regClassFilter,
          page: regPage,
          limit: 20,
        });
        setRegistrations(res.registrations);
        setRegClassCounts(res.classificationCounts || null);
        setRegPagination(res.pagination);
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load applicants.',
        });
      } finally {
        setRegLoading(false);
      }
    },
    [token, regFilter, regClassFilter, regPage]
  );

  const loadTasksAndPool = useCallback(
    async (evId: string) => {
      setTasksLoading(true);
      try {
        const [tasksRes, approvedRes] = await Promise.all([
          fetchNgoEventTasksApi(token, evId, {limit: 50}),
          fetchNgoEventRegistrationsApi(token, evId, {status: 'approved', limit: 50}),
        ]);
        setTasks(tasksRes.tasks);
        setApprovedPool(approvedRes.registrations);
        if (
          approvedRes.registrations.length > 0 &&
          !approvedRes.registrations.some((r) => r.studentUserId === taskAssigneeId)
        ) {
          setTaskAssigneeId(approvedRes.registrations[0].studentUserId);
        }
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load event tasks.',
        });
      } finally {
        setTasksLoading(false);
      }
    },
    [token, taskAssigneeId]
  );

  const loadAttendance = useCallback(
    async (evId: string) => {
      setAttLoading(true);
      try {
        const res = await fetchNgoEventAttendanceApi(token, evId, {limit: 50});
        setAttRoster(res.roster);
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load attendance roster.',
        });
      } finally {
        setAttLoading(false);
      }
    },
    [token]
  );

  const loadEventCredits = useCallback(
    async (evId: string) => {
      setCreditsLoading(true);
      try {
        const res = await fetchNgoEventCreditsApi(token, evId, {
          page: creditsPage,
          limit: 20,
        });
        setCreditSummary(res.summary);
        setCreditTxs(res.transactions);
        setCreditPagination(res.pagination);
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load event credits.',
        });
      } finally {
        setCreditsLoading(false);
      }
    },
    [token, creditsPage]
  );

  useEffect(() => {
    if (user?.role === 'ngo') {
      void loadEvents();
    }
  }, [user?.role, loadEvents]);

  useEffect(() => {
    if (!ngoProfile) return;
    setPSignatoryName(ngoProfile.authorizedSignatoryName || ngoProfile.contactPersonName || '');
    setPSignatoryDesignation(
      ngoProfile.authorizedSignatoryDesignation || 'Authorized Signatory'
    );
    setPContactName(ngoProfile.contactPersonName || '');
    setPContactPhone(ngoProfile.contactPhone || '');
    setPWebsite(ngoProfile.website || '');
    setPAddress(ngoProfile.address || '');
    setPCity(ngoProfile.city || '');
    setPState(ngoProfile.state || '');
    setPDistrict(ngoProfile.district || '');
    setPMission(ngoProfile.missionStatement || '');
  }, [ngoProfile]);

  useEffect(() => {
    if (!deepLinkTarget || user?.role !== 'ngo') return;
    const validTabs: Array<Exclude<NgoTopSection, 'manage'>> = [
      'dashboard',
      'analytics',
      'events',
      'create',
      'certificates',
      'notifications',
      'compliance',
      'profile',
    ];
    if (deepLinkTarget.eventId && (deepLinkTarget.tab === 'events' || !deepLinkTarget.tab)) {
      setSelectedEventId(deepLinkTarget.eventId);
      if (deepLinkTarget.taskId) {
        setManageTab('tasks');
        setHighlightTaskId(deepLinkTarget.taskId);
        setTimeout(() => {
          document
            .getElementById(`ngo-task-${deepLinkTarget.taskId}`)
            ?.scrollIntoView({behavior: 'smooth', block: 'center'});
        }, 200);
      } else {
        setManageTab('overview');
        setHighlightTaskId(null);
      }
      setSection('manage');
      setMobileNavOpen(false);
      return;
    }
    if (
      deepLinkTarget.tab === 'analytics' &&
      deepLinkTarget.eventId &&
      deepLinkTarget.reportId
    ) {
      setSelectedEventId(deepLinkTarget.eventId);
      setManageTab('impact');
      setSection('manage');
      setMobileNavOpen(false);
      return;
    }
    if (
      deepLinkTarget.tab &&
      validTabs.includes(deepLinkTarget.tab as Exclude<NgoTopSection, 'manage'>)
    ) {
      setSection(deepLinkTarget.tab as NgoTopSection);
      setMobileNavOpen(false);
    }
  }, [deepLinkTarget?.seq, deepLinkTarget, user?.role]);

  useEffect(() => {
    if (user?.role !== 'ngo' || section !== 'manage' || !selectedEventId) return;
    void loadSelectedEventDetail(selectedEventId);
    void loadEventCredits(selectedEventId);
    if (manageTab === 'applicants') {
      void loadApplicants(selectedEventId);
    } else if (manageTab === 'tasks') {
      void loadTasksAndPool(selectedEventId);
    } else if (manageTab === 'attendance') {
      void loadAttendance(selectedEventId);
    }
  }, [
    user?.role,
    section,
    selectedEventId,
    manageTab,
    loadSelectedEventDetail,
    loadApplicants,
    loadTasksAndPool,
    loadAttendance,
    loadEventCredits,
  ]);

  const refreshActiveNgoView = useCallback(() => {
    if (user?.role !== 'ngo') return;
    void loadEvents();
    if (section === 'manage' && selectedEventId) {
      void loadSelectedEventDetail(selectedEventId);
      void loadEventCredits(selectedEventId);
      if (manageTab === 'applicants') {
        void loadApplicants(selectedEventId);
      } else if (manageTab === 'tasks') {
        void loadTasksAndPool(selectedEventId);
      } else if (manageTab === 'attendance') {
        void loadAttendance(selectedEventId);
      }
    }
  }, [
    user?.role,
    section,
    selectedEventId,
    manageTab,
    loadEvents,
    loadSelectedEventDetail,
    loadEventCredits,
    loadApplicants,
    loadTasksAndPool,
    loadAttendance,
  ]);

  useAutoRefresh(refreshActiveNgoView, {
    enabled: user?.role === 'ngo',
    intervalMs: 30_000,
  });

  if (!user || user.role !== 'ngo') {
    return (
      <div className="bg-surface border border-border-subtle rounded-xl p-6 text-sm text-[#991B1B]">
        Access restricted: Verified NGO coordinator account required.
      </div>
    );
  }

  const openManageEvent = (eventId: string, initialTab: EventManageTab = 'overview') => {
    setSelectedEventId(eventId);
    setManageTab(initialTab);
    setSection('manage');
    setRegPage(1);
    setCreditsPage(1);
  };

  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingEvent(true);
    setBanner(null);
    try {
      const skillsArray = cSkills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await createNgoEventApi(token, {
        title: cTitle.trim(),
        description: cDescription.trim(),
        category: cCategory.trim(),
        sector: cSector || null,
        sectorOtherDescription: cSector === 'Other' ? cSectorOther.trim() : null,
        applicantCategory: cApplicantCategory,
        location: cLocation.trim(),
        isRemote: cIsRemote,
        startDate: new Date(cStartDate).toISOString(),
        endDate: new Date(cEndDate).toISOString(),
        registrationDeadline: new Date(cDeadline).toISOString(),
        maxVolunteers: Number(cMaxVolunteers),
        minVolunteers: Math.max(1, Math.min(Number(cMaxVolunteers) || 1, Number(cMinVolunteers) || 1)),
        creditAwardMode: cCreditMode,
        creditsOffered: Number(cCreditsOffered),
        maxCreditsPerEvent: Number(cMaxCredits),
        requiredSkills: skillsArray,
        status: cStatus,
        isOutdoor: cIsOutdoor,
        eventTimezone: cEventTimezone.trim() || 'Asia/Kolkata',
        eventCity: cEventCity.trim(),
        eventArea: cEventArea.trim(),
        eventPincode: cEventPincode.trim(),
        applicationScheduleMode: cScheduleMode,
      });
      setBanner({type: 'success', text: res.message});
      setCTitle('');
      setCDescription('');
      setCSkills('');
      setCEventArea('');
      setCEventPincode('');
      setCIsOutdoor(false);
      await loadEvents();
      openManageEvent(res.event._id, cIsOutdoor ? 'recruitment' : 'overview');
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to create event.',
      });
    } finally {
      setCreatingEvent(false);
    }
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    setSavingEdit(true);
    setBanner(null);
    try {
      const skillsArray = eSkills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const payload: Parameters<typeof updateNgoEventApi>[2] = {
        title: eTitle.trim(),
        description: eDescription.trim(),
        category: eCategory.trim(),
        sector: eSector || null,
        sectorOtherDescription: eSector === 'Other' ? eSectorOther.trim() : null,
        applicantCategory: eApplicantCategory,
        location: eLocation.trim(),
        isRemote: eIsRemote,
        startDate: new Date(eStartDate).toISOString(),
        endDate: new Date(eEndDate).toISOString(),
        registrationDeadline: new Date(eDeadline).toISOString(),
        maxVolunteers: Number(eMaxVolunteers),
        requiredSkills: skillsArray,
      };

      // Only send credit rule fields when actually modified (respects backend lock once credits issue)
      if (eCreditMode !== selectedEvent.creditAwardMode) {
        payload.creditAwardMode = eCreditMode;
      }
      if (Number(eCreditsOffered) !== selectedEvent.creditsOffered) {
        payload.creditsOffered = Number(eCreditsOffered);
      }
      if (Number(eMaxCredits) !== selectedEvent.maxCreditsPerEvent) {
        payload.maxCreditsPerEvent = Number(eMaxCredits);
      }

      const res = await updateNgoEventApi(token, selectedEvent._id, payload);
      setSelectedEvent(res.event);
      syncEditFormFromEvent(res.event);
      setBanner({type: 'success', text: res.message});
      await loadEvents();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update event.',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleTransitionEvent = async (
    action: 'publish' | 'start' | 'complete' | 'cancel',
    reason?: string
  ) => {
    if (!selectedEvent) return;
    setTransitionBusy(true);
    setBanner(null);
    try {
      const res = await transitionNgoEventApi(
        token,
        selectedEvent._id,
        action,
        reason
      );
      setSelectedEvent(res.event);
      setCancelEventOpen(false);
      setCancelEventReason('');
      setBanner({type: 'success', text: res.message});
      await Promise.all([
        loadEvents(),
        loadSelectedEventDetail(selectedEvent._id),
        loadApplicants(selectedEvent._id),
      ]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to ${action} event.`,
      });
    } finally {
      setTransitionBusy(false);
    }
  };

  const handleApproveApplicant = async (reg: NgoEventRegistrationDto) => {
    if (!selectedEventId) return;
    setRegActionBusyId(reg._id);
    setBanner(null);
    try {
      const res = await approveNgoRegistrationApi(token, reg._id);
      setBanner({type: 'success', text: res.message});
      await Promise.all([
        loadApplicants(selectedEventId),
        loadSelectedEventDetail(selectedEventId),
        loadEvents(),
      ]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Approval failed.',
      });
    } finally {
      setRegActionBusyId(null);
    }
  };

  const handleRejectApplicant = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || !selectedEventId) return;
    setRegActionBusyId(rejectTarget._id);
    setBanner(null);
    try {
      const res = await rejectNgoRegistrationApi(
        token,
        rejectTarget._id,
        rejectReason.trim()
      );
      setBanner({type: 'success', text: res.message});
      setRejectTarget(null);
      setRejectReason('');
      await Promise.all([
        loadApplicants(selectedEventId),
        loadSelectedEventDetail(selectedEventId),
        loadEvents(),
      ]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Rejection failed.',
      });
    } finally {
      setRegActionBusyId(null);
    }
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedEventId) return;
    if (taskProofRequired) {
      if (taskProofInstructions.trim().length < 5) {
        setBanner({
          type: 'error',
          text: 'Describe the required image proof evidence (at least 5 characters).',
        });
        return;
      }
      if (taskProofMaxImages < taskProofMinImages) {
        setBanner({
          type: 'error',
          text: 'Maximum proof image count cannot be less than minimum image count.',
        });
        return;
      }
    }
    setCreatingTask(true);
    setBanner(null);
    try {
      const res = await createNgoEventTaskApi(token, selectedEventId, {
        assignedToStudentId: taskAssigneeId,
        title: taskTitle.trim(),
        description: taskDesc.trim(),
        priority: taskPriority,
        dueDate: taskDueDate ? new Date(taskDueDate).toISOString() : null,
        proofConfig: taskProofRequired
          ? {
              required: true,
              instructions: taskProofInstructions.trim(),
              minImages: taskProofMinImages,
              maxImages: taskProofMaxImages,
              maxFileSizeBytes: 5 * 1024 * 1024,
            }
          : {required: false},
      });
      setBanner({type: 'success', text: res.message});
      setTaskTitle('');
      setTaskDesc('');
      setTaskDueDate('');
      setTaskProofRequired(false);
      setTaskProofInstructions('');
      setTaskProofMinImages(1);
      setTaskProofMaxImages(3);
      await Promise.all([
        loadTasksAndPool(selectedEventId),
        loadSelectedEventDetail(selectedEventId),
      ]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Task creation failed.',
      });
    } finally {
      setCreatingTask(false);
    }
  };

  const handleSaveTaskEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!taskEditTarget || !selectedEventId) return;
    setTaskActionBusy(true);
    setBanner(null);
    try {
      const res = await updateNgoTaskApi(token, taskEditTarget._id, {
        title: taskEditTarget.title.trim(),
        description: taskEditTarget.description.trim(),
        priority: taskEditTarget.priority,
        status: taskEditTarget.status,
        assignedToStudentId: taskEditTarget.assignedToStudentId,
      });
      setBanner({type: 'success', text: res.message});
      setTaskEditTarget(null);
      await loadTasksAndPool(selectedEventId);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Task update failed.',
      });
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!taskDeleteTarget || !selectedEventId) return;
    setTaskActionBusy(true);
    setBanner(null);
    try {
      const res = await deleteNgoTaskApi(token, taskDeleteTarget._id);
      setBanner({type: 'success', text: res.message});
      setTaskDeleteTarget(null);
      await Promise.all([
        loadTasksAndPool(selectedEventId),
        loadSelectedEventDetail(selectedEventId),
      ]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Task deletion failed.',
      });
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleMarkAttendance = async (e: FormEvent) => {
    e.preventDefault();
    if (!markTarget || !selectedEventId) return;
    setAttBusy(true);
    setBanner(null);
    try {
      const res = await markNgoEventAttendanceApi(token, selectedEventId, {
        studentUserId: markTarget.studentUserId,
        status: markStatus,
        hoursServed: markStatus === 'present' ? Number(markHours) : 0,
        notes: markNotes.trim(),
      });
      setBanner({type: 'success', text: res.message});
      setMarkTarget(null);
      await Promise.all([
        loadAttendance(selectedEventId),
        loadSelectedEventDetail(selectedEventId),
      ]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to mark attendance.',
      });
    } finally {
      setAttBusy(false);
    }
  };

  const handleVerifyAttendance = async (e: FormEvent) => {
    e.preventDefault();
    if (!verifyTarget?.attendance || !selectedEventId) return;
    setAttBusy(true);
    setBanner(null);
    try {
      const payload: Parameters<typeof verifyNgoAttendanceApi>[2] = {
        status: verifyStatus,
        verificationNotes: verifyNotes.trim(),
      };
      if (verifyStatus !== 'present') {
        payload.hoursServed = 0;
        if (verifyTarget.netCreditsIssued > 0) {
          payload.reversalReason = reversalReason.trim();
        }
      } else if (verifyTarget.netCreditsIssued === 0) {
        payload.hoursServed = Number(verifyHours);
      }

      const res = await verifyNgoAttendanceApi(
        token,
        verifyTarget.attendance._id,
        payload
      );
      setBanner({type: 'success', text: res.message});
      setVerifyTarget(null);
      setReversalReason('');
      await Promise.all([
        loadAttendance(selectedEventId),
        loadEventCredits(selectedEventId),
        loadSelectedEventDetail(selectedEventId),
      ]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to verify attendance.',
      });
    } finally {
      setAttBusy(false);
    }
  };

  const handleSaveNgoProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setBanner(null);
    try {
      const res = await updateNgoProfileApi(token, {
        authorizedSignatoryName: pSignatoryName.trim(),
        authorizedSignatoryDesignation: pSignatoryDesignation.trim(),
        contactPersonName: pContactName.trim(),
        contactPhone: pContactPhone.trim(),
        website: pWebsite.trim(),
        address: pAddress.trim(),
        city: pCity.trim(),
        state: pState.trim(),
        district: pDistrict.trim(),
        missionStatement: pMission.trim(),
      });
      setBanner({type: 'success', text: res.message});
      await refreshSession();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update NGO profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCancelNgoProfile = () => {
    if (!ngoProfile) return;
    setPSignatoryName(ngoProfile.authorizedSignatoryName || ngoProfile.contactPersonName || '');
    setPSignatoryDesignation(
      ngoProfile.authorizedSignatoryDesignation || 'Authorized Signatory'
    );
    setPContactName(ngoProfile.contactPersonName || '');
    setPContactPhone(ngoProfile.contactPhone || '');
    setPWebsite(ngoProfile.website || '');
    setPAddress(ngoProfile.address || '');
    setPCity(ngoProfile.city || '');
    setPState(ngoProfile.state || '');
    setPDistrict(ngoProfile.district || '');
    setPMission(ngoProfile.missionStatement || '');
    setBanner(null);
  };

  const ngoLogoUrl =
    ngoProfile?.logoImage?.thumbnailUrl || ngoProfile?.logoImage?.url || null;
  const ngoHeadUrl =
    ngoProfile?.headProfileImage?.thumbnailUrl || ngoProfile?.headProfileImage?.url || null;

  const totalEventsCount = eventsPagination?.total ?? events.length;
  const activeEventsCount = events.filter(
    (e) => e.status === 'published' || e.status === 'ongoing'
  ).length;
  const totalApprovedSeats = events.reduce((s, e) => s + (e.approvedCount || 0), 0);
  const totalPendingApplicants = events.reduce((s, e) => s + (e.pendingCount || 0), 0);

  const creditsLocked = Boolean(creditSummary && creditSummary.transactionCount > 0);
  const eventImmutable =
    selectedEvent?.status === 'completed' || selectedEvent?.status === 'cancelled';

  return (
    <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start overflow-x-hidden">
      {/* Mobile Header Bar */}
      <div className="w-full lg:hidden bg-surface border border-border-subtle rounded-xl px-4 py-3 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs text-ink-secondary">NGO Coordinator Portal</div>
          <div className="text-sm font-semibold text-ink-primary truncate">
            {section === 'manage' && selectedEvent
              ? selectedEvent.title
              : MAIN_NAV.find((n) => n.id === section)?.label || 'Workspace'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen((prev) => !prev)}
          aria-expanded={mobileNavOpen}
          aria-label="Toggle NGO navigation"
          className="px-3 py-2 min-h-[44px] text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg text-ink-primary inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          Menu
        </button>
      </div>

      {/* Desktop / Mobile Sidebar */}
      <aside
        className={`${
          mobileNavOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 shrink-0 bg-surface border border-border-subtle rounded-xl p-4 space-y-5`}
      >
        <div className="pb-4 border-b border-border-subtle flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-xl border border-border-subtle bg-surface-muted overflow-hidden flex items-center justify-center shrink-0">
            {ngoLogoUrl ? (
              <img
                src={ngoLogoUrl}
                alt={ngoProfile?.organizationName || 'Organization logo'}
                className="h-full w-full object-cover"
              />
            ) : (
              <Building2 className="h-5 w-5 text-ink-secondary" />
            )}
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs text-ink-secondary">Verified NGO</div>
            <div className="text-sm font-semibold text-ink-primary truncate">
              {ngoProfile?.organizationName || user.email}
            </div>
            <div className="text-xs font-mono text-ink-secondary tabular-nums truncate">
              {user.uniquePlatformId || user.email}
            </div>
          </div>
        </div>

        <nav className="space-y-1" aria-label="NGO portal navigation">
          {MAIN_NAV.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 min-h-[40px] rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-sage-tint text-sage font-semibold'
                    : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {selectedEvent && (
          <div className="pt-4 border-t border-border-subtle space-y-2">
            <div className="text-xs text-ink-secondary">Selected Event</div>
            <div className="text-xs font-semibold text-ink-primary truncate">
              {selectedEvent.title}
            </div>
            <div className="space-y-1">
              {MANAGE_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = section === 'manage' && manageTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setSection('manage');
                      setManageTab(tab.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-sage-tint text-sage font-semibold'
                        : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 w-full space-y-6">
        {section !== 'compliance' && (
          <ComplianceBanner
            token={token}
            role="ngo"
            refreshKey={complianceRefreshKey}
            onOpenCompletePage={() => setSection('compliance')}
          />
        )}

        {section === 'compliance' && (
          <ComplianceCompletionPage
            token={token}
            role="ngo"
            onUpdated={() => setComplianceRefreshKey((k) => k + 1)}
          />
        )}

        {banner && (
          <div
            role="status"
            className={`px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-4 ${
              banner.type === 'success'
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="text-xs font-medium underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* DASHBOARD OVERVIEW */}
        {section === 'dashboard' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-ink-primary">
                  NGO Operations Dashboard
                </h1>
                <p className="text-sm text-ink-secondary mt-1">
                  Coordinate volunteering drives, review student applicants, verify attendance, and issue credits.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSection('create')}
                className="px-4 py-2.5 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Create Event
              </button>
            </div>

            {eventsError && (
              <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
                {eventsError}
              </div>
            )}

            {eventsLoading ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((k) => (
                  <div
                    key={k}
                    className="h-24 rounded-xl border border-border-subtle bg-surface animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Total Events</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-ink-primary mt-1">
                    {totalEventsCount}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Active / Published</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-sage mt-1">
                    {activeEventsCount}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Approved Volunteers</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-ink-primary mt-1">
                    {totalApprovedSeats}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Pending Reviews</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-[#92400E] mt-1">
                    {totalPendingApplicants}
                  </div>
                </div>
              </div>
            )}

            <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink-primary">
                  Your Volunteering Events
                </h2>
                <button
                  type="button"
                  onClick={() => setSection('events')}
                  className="text-xs font-medium text-sage hover:underline cursor-pointer"
                >
                  View all events
                </button>
              </div>

              {events.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-sm text-ink-secondary">
                    No events created yet. Publish your first volunteering opportunity to begin accepting student volunteers.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSection('create')}
                    className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer"
                  >
                    Create First Event
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-border-subtle">
                  {events.slice(0, 6).map((ev) => (
                    <div
                      key={ev._id}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs text-ink-secondary">
                          <span className={`font-semibold ${statusTextTone(ev.status)}`}>
                            {formatLabel(ev.status)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{ev.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatDateShort(ev.startDate)}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-ink-primary truncate">
                          {ev.title}
                        </div>
                        <div className="text-xs text-ink-secondary font-mono tabular-nums">
                          {ev.approvedCount}/{ev.maxVolunteers} seats filled ·{' '}
                          {ev.pendingCount} pending review
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {ev.pendingCount > 0 && (
                          <button
                            type="button"
                            onClick={() => openManageEvent(ev._id, 'applicants')}
                            className="px-3 py-1.5 text-xs font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Review ({ev.pendingCount})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openManageEvent(ev._id, 'overview')}
                          className="px-3 py-1.5 text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Manage
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* MANAGE EVENTS LIST */}
        {section === 'events' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-ink-primary">Manage Events</h1>
                <p className="text-sm text-ink-secondary mt-1">
                  Filter events by status or open an event workspace to manage applicants, tasks, and attendance.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSection('create')}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover whitespace-nowrap shrink-0 cursor-pointer"
              >
                New Event
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-muted rounded-lg w-fit">
              {(
                [
                  {value: '', label: 'All'},
                  {value: 'draft', label: 'Drafts'},
                  {value: 'published', label: 'Published'},
                  {value: 'ongoing', label: 'Ongoing'},
                  {value: 'completed', label: 'Completed'},
                  {value: 'cancelled', label: 'Cancelled'},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.label}
                  type="button"
                  onClick={() => {
                    setEventStatusFilter(tab.value);
                    setEventsPage(1);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    eventStatusFilter === tab.value
                      ? 'bg-surface text-ink-primary shadow-sm'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {eventsLoading ? (
              <div className="h-44 rounded-xl border border-border-subtle bg-surface animate-pulse" />
            ) : events.length === 0 ? (
              <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
                No events found for this status filter.
              </div>
            ) : (
              <div className="bg-surface border border-border-subtle rounded-xl divide-y divide-border-subtle">
                {events.map((ev) => (
                  <div
                    key={ev._id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                        <span className={`font-semibold ${statusTextTone(ev.status)}`}>
                          {formatLabel(ev.status)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {ev.location} ({ev.isRemote ? 'Remote' : 'On-site'})
                        </span>
                      </div>
                      <div className="text-base font-semibold text-ink-primary">
                        {ev.title}
                      </div>
                      <div className="text-xs text-ink-secondary font-mono tabular-nums">
                        {formatDateTime(ev.startDate)} · {ev.approvedCount}/
                        {ev.maxVolunteers} approved · {ev.pendingCount} pending ·{' '}
                        {ev.creditAwardMode === 'per_hour'
                          ? `${ev.creditsOffered} pts/hr (cap ${ev.maxCreditsPerEvent})`
                          : `${ev.creditsOffered} pts/event`}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openManageEvent(ev._id, 'applicants')}
                        className="px-3 py-2 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Applicants ({ev.pendingCount} pending)
                      </button>
                      <button
                        type="button"
                        onClick={() => openManageEvent(ev._id, 'attendance')}
                        className="px-3 py-2 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Attendance
                      </button>
                      {ev.status === 'completed' && (
                        <button
                          type="button"
                          onClick={() => openManageEvent(ev._id, 'certificates')}
                          className="px-3 py-2 text-xs font-medium bg-sage-tint text-sage border border-[#BBF7D0] rounded-lg hover:bg-[#DCECE1] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Certificates
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openManageEvent(ev._id, 'overview')}
                        className="px-3 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Open Workspace
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TOP-LEVEL ANALYTICS & REPORTS */}
        {section === 'analytics' && (
          <div className="space-y-6 min-w-0">
            <NgoAnalyticsSection token={token} events={events} />
            <NgoReliabilityCard token={token} />
          </div>
        )}

        {/* TOP-LEVEL ONGOING COMMUNITY DEVELOPMENT PROGRAMMES */}
        {section === 'programmes' && <NgoProgrammesPanel token={token} />}

        {/* TOP-LEVEL CERTIFICATE MANAGEMENT */}
        {section === 'certificates' && (
          <NgoCertificateManagement
            token={token}
            onSessionExpired={() => void refreshSession()}
          />
        )}

        {/* TOP-LEVEL NOTIFICATIONS */}
        {section === 'notifications' && (
          <div className="space-y-6 min-w-0">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">Notifications</h1>
              <p className="text-sm text-ink-secondary mt-1">
                Monitor recruitment alerts, verification updates, attendance notices, and email
                delivery preferences.
              </p>
            </div>
            <NotificationCenterPanel
              token={token}
              role="ngo"
              onNavigate={(deepLink) => {
                try {
                  const parsed = new URL(deepLink, window.location.origin);
                  const tab = parsed.searchParams.get('tab');
                  const evId = parsed.searchParams.get('eventId');
                  const repId = parsed.searchParams.get('reportId');
                  if (tab === 'analytics' && evId && repId) {
                    openManageEvent(evId, 'impact');
                  } else if ((tab === 'events' || !tab) && evId) {
                    openManageEvent(evId, 'overview');
                  } else if (tab) {
                    setSection(tab as NgoTopSection);
                  }
                } catch {
                  // Ignore malformed links
                }
              }}
            />
          </div>
        )}

        {/* MY PROFILE: ORGANIZATION & AUTHORIZED SIGNATORY */}
        {section === 'profile' && (
          <div className="space-y-6 max-w-4xl min-w-0">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">My Profile</h1>
              <p className="text-sm text-ink-secondary mt-1">
                Manage your organization logo, head photo, contact details, location, and
                authorized signatory information. Legal registration records remain locked.
              </p>
            </div>

            <div className="rounded-xl border border-border-subtle bg-surface p-5 flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
              <div className="flex items-center gap-2 shrink-0">
                <div className="h-16 w-16 rounded-xl border border-border-subtle bg-surface-muted overflow-hidden flex items-center justify-center">
                  {ngoLogoUrl ? (
                    <img
                      src={ngoLogoUrl}
                      alt={ngoProfile?.organizationName || 'Organization logo'}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Building2 className="h-7 w-7 text-ink-secondary" />
                  )}
                </div>
                {ngoHeadUrl && (
                  <div className="h-12 w-12 rounded-full border border-border-subtle bg-surface-muted overflow-hidden">
                    <img
                      src={ngoHeadUrl}
                      alt={ngoProfile?.authorizedSignatoryName || 'NGO head photo'}
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-ink-primary truncate">
                    {ngoProfile?.organizationName || user.email}
                  </h2>
                  <span className="rounded-md border border-border-subtle bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-primary">
                    NGO Partner
                  </span>
                  <span className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-0.5 text-[11px] font-medium text-[#166534] capitalize">
                    {formatLabel(user.status || 'approved')}
                  </span>
                </div>
                <p className="text-xs text-ink-secondary break-all">
                  {user.email}
                  {user.uniquePlatformId ? ` · ID: ${user.uniquePlatformId}` : ''}
                </p>
                <p className="text-xs text-ink-secondary">
                  Reg. No. <span className="font-mono">{ngoProfile?.registrationNumber || '—'}</span>
                  {ngoProfile?.city
                    ? ` · ${ngoProfile.city}${ngoProfile.state ? `, ${ngoProfile.state}` : ''}`
                    : ''}
                </p>
              </div>
            </div>

            <NgoProfileEnhancements
              token={token}
              initialLogoUrl={ngoLogoUrl}
              initialHeadPhotoUrl={ngoHeadUrl}
              onImagesChanged={() => void refreshSession()}
            />

            <div
              className={`rounded-xl border p-4 text-xs ${
                ngoProfile?.certificateIssuanceAuthorized === false
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                  : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
              }`}
            >
              <div className="font-semibold">
                {ngoProfile?.certificateIssuanceAuthorized === false
                  ? 'Certificate Issuance Suspended by Administrator'
                  : 'Certificate Issuance Authorized'}
              </div>
              <p className="mt-1">
                {ngoProfile?.certificateIssuanceAuthorized === false
                  ? 'An administrator has suspended certificate issuance for your organization. Existing certificates remain verifiable unless revoked; contact a platform administrator to restore authorization.'
                  : 'Your NGO is authorized to issue cryptographically signed volunteer certificates for completed events under the configured signatory.'}
              </p>
            </div>

            <form
              onSubmit={(e) => void handleSaveNgoProfile(e)}
              className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5"
            >
              <div className="grid sm:grid-cols-2 gap-4 text-xs bg-surface-muted/60 rounded-lg p-4 border border-border-subtle">
                <div>
                  <span className="text-ink-secondary">Legal Organization Name (Read-only): </span>
                  <span className="font-semibold text-ink-primary">
                    {ngoProfile?.organizationName || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-ink-secondary">Registration ID (Read-only): </span>
                  <span className="font-mono font-medium text-ink-primary">
                    {ngoProfile?.registrationNumber || '—'}
                  </span>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ngo-sig-name" className="block text-xs font-medium mb-1">
                    Authorized Signatory Name *
                  </label>
                  <input
                    id="ngo-sig-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={pSignatoryName}
                    onChange={(e) => setPSignatoryName(e.target.value)}
                    placeholder="e.g. Dr. Ananya Deshmukh"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
                <div>
                  <label htmlFor="ngo-sig-desig" className="block text-xs font-medium mb-1">
                    Authorized Signatory Designation *
                  </label>
                  <input
                    id="ngo-sig-desig"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={pSignatoryDesignation}
                    onChange={(e) => setPSignatoryDesignation(e.target.value)}
                    placeholder="e.g. Managing Trustee / Program Director"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ngo-contact-name" className="block text-xs font-medium mb-1">
                    Contact Person Name *
                  </label>
                  <input
                    id="ngo-contact-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={pContactName}
                    onChange={(e) => setPContactName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ngo-contact-phone" className="block text-xs font-medium mb-1">
                    Contact Phone *
                  </label>
                  <input
                    id="ngo-contact-phone"
                    type="text"
                    required
                    value={pContactPhone}
                    onChange={(e) => setPContactPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ngo-website" className="block text-xs font-medium mb-1">
                  Official Website (optional)
                </label>
                <input
                  id="ngo-website"
                  type="url"
                  value={pWebsite}
                  onChange={(e) => setPWebsite(e.target.value)}
                  placeholder="https://organization.org"
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="ngo-address" className="block text-xs font-medium mb-1">
                  Registered Address *
                </label>
                <input
                  id="ngo-address"
                  type="text"
                  required
                  maxLength={300}
                  value={pAddress}
                  onChange={(e) => setPAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                />
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="ngo-city" className="block text-xs font-medium mb-1">
                    City
                  </label>
                  <input
                    id="ngo-city"
                    type="text"
                    maxLength={80}
                    value={pCity}
                    onChange={(e) => setPCity(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
                <div>
                  <label htmlFor="ngo-district" className="block text-xs font-medium mb-1">
                    District
                  </label>
                  <input
                    id="ngo-district"
                    type="text"
                    maxLength={80}
                    value={pDistrict}
                    onChange={(e) => setPDistrict(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
                <div>
                  <label htmlFor="ngo-state" className="block text-xs font-medium mb-1">
                    State
                  </label>
                  <input
                    id="ngo-state"
                    type="text"
                    maxLength={80}
                    value={pState}
                    onChange={(e) => setPState(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ngo-mission" className="block text-xs font-medium mb-1">
                  Mission Statement *
                </label>
                <textarea
                  id="ngo-mission"
                  rows={3}
                  required
                  minLength={10}
                  maxLength={1000}
                  value={pMission}
                  onChange={(e) => setPMission(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
                <span className="text-xs text-ink-secondary">
                  Changes apply to future issued certificates; previously issued certificates
                  preserve their historical signatory snapshot.
                </span>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={handleCancelNgoProfile}
                    className="px-4 py-2 text-sm font-medium text-ink-primary bg-canvas border border-border-subtle rounded-lg hover:bg-surface-muted disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-5 py-2 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {savingProfile ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* CREATE EVENT */}
        {section === 'create' && (
          <div className="space-y-6 max-w-3xl">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">
                Create Volunteering Event
              </h1>
              <p className="text-sm text-ink-secondary mt-1">
                Configure capacity, registration cutoffs, required skills, and volunteer credit rules.
              </p>
            </div>

            <form
              onSubmit={(e) => void handleCreateEvent(e)}
              className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5"
            >
              <div>
                <label htmlFor="ce-title" className="block text-xs font-medium mb-1">
                  Event Title
                </label>
                <input
                  id="ce-title"
                  type="text"
                  required
                  value={cTitle}
                  onChange={(e) => setCTitle(e.target.value)}
                  placeholder="e.g. Weekend STEM Literacy Workshop"
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                />
              </div>

              <div>
                <label htmlFor="ce-desc" className="block text-xs font-medium mb-1">
                  Description & Volunteer Expectations
                </label>
                <textarea
                  id="ce-desc"
                  rows={4}
                  required
                  value={cDescription}
                  onChange={(e) => setCDescription(e.target.value)}
                  placeholder="Describe mission objectives, tasks, and reporting instructions..."
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ce-cat" className="block text-xs font-medium mb-1">
                    Category
                  </label>
                  <input
                    id="ce-cat"
                    type="text"
                    required
                    value={cCategory}
                    onChange={(e) => setCCategory(e.target.value)}
                    placeholder="Education, Environment, Health..."
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
                <div>
                  <label htmlFor="ce-sector" className="block text-xs font-medium mb-1">
                    Volunteering Sector {cStatus === 'published' ? '*' : '(required to publish)'}
                  </label>
                  <select
                    id="ce-sector"
                    required={cStatus === 'published'}
                    value={cSector}
                    onChange={(e) => {
                      setCSector(e.target.value);
                      if (e.target.value !== 'Other') setCSectorOther('');
                    }}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  >
                    <option value="">Select Volunteering Sector</option>
                    {VOLUNTEERING_SECTORS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                {cSector === 'Other' && (
                  <div className="sm:col-span-2">
                    <label htmlFor="ce-sector-other" className="block text-xs font-medium mb-1">
                      Describe &quot;Other&quot; Sector *
                    </label>
                    <input
                      id="ce-sector-other"
                      type="text"
                      required
                      minLength={3}
                      maxLength={160}
                      value={cSectorOther}
                      onChange={(e) => setCSectorOther(e.target.value)}
                      placeholder="Briefly specify the volunteering sector..."
                      className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label htmlFor="ce-applicant-category" className="block text-xs font-medium mb-1">
                    Who can apply for this event? *
                  </label>
                  <select
                    id="ce-applicant-category"
                    required
                    value={cApplicantCategory}
                    onChange={(e) =>
                      setCApplicantCategory(
                        e.target.value as 'students_only' | 'non_students_only' | 'both'
                      )
                    }
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  >
                    <option value="both">Both students and non-students — Open to current students and graduates</option>
                    <option value="students_only">Students only — Currently studying student volunteers only</option>
                    <option value="non_students_only">Non-students / Graduates only — Eligible graduate or non-student volunteers only</option>
                  </select>
                  <p className="text-[11px] text-ink-secondary mt-1">
                    Enforced strictly on the server using each volunteer&apos;s verified graduation classification.
                  </p>
                </div>
                <div>
                  <label htmlFor="ce-loc" className="block text-xs font-medium mb-1">
                    Location / Venue
                  </label>
                  <input
                    id="ce-loc"
                    type="text"
                    required
                    value={cLocation}
                    onChange={(e) => setCLocation(e.target.value)}
                    placeholder="City or full venue address"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="ce-deadline" className="block text-xs font-medium mb-1">
                    Registration Deadline
                  </label>
                  <input
                    id="ce-deadline"
                    type="datetime-local"
                    required
                    value={cDeadline}
                    onChange={(e) => setCDeadline(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ce-start" className="block text-xs font-medium mb-1">
                    Start Date & Time
                  </label>
                  <input
                    id="ce-start"
                    type="datetime-local"
                    required
                    value={cStartDate}
                    onChange={(e) => setCStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ce-end" className="block text-xs font-medium mb-1">
                    End Date & Time
                  </label>
                  <input
                    id="ce-end"
                    type="datetime-local"
                    required
                    value={cEndDate}
                    onChange={(e) => setCEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="ce-maxvol" className="block text-xs font-medium mb-1">
                    Max Volunteers
                  </label>
                  <input
                    id="ce-maxvol"
                    type="number"
                    min={1}
                    required
                    value={cMaxVolunteers}
                    onChange={(e) => setCMaxVolunteers(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ce-mode" className="block text-xs font-medium mb-1">
                    Credit Award Mode
                  </label>
                  <select
                    id="ce-mode"
                    value={cCreditMode}
                    onChange={(e) => setCCreditMode(e.target.value as CreditAwardMode)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                  >
                    <option value="per_event">Per Event (Flat)</option>
                    <option value="per_hour">Per Hour Served</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="ce-credits" className="block text-xs font-medium mb-1">
                    Credits Offered
                  </label>
                  <input
                    id="ce-credits"
                    type="number"
                    min={0.5}
                    step={0.5}
                    required
                    value={cCreditsOffered}
                    onChange={(e) => {
                      setCCreditsOffered(e.target.value);
                      if (cCreditMode === 'per_event') setCMaxCredits(e.target.value);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ce-maxcredits" className="block text-xs font-medium mb-1">
                    Max Credits Cap
                  </label>
                  <input
                    id="ce-maxcredits"
                    type="number"
                    min={0.5}
                    step={0.5}
                    required
                    value={cMaxCredits}
                    onChange={(e) => setCMaxCredits(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4 items-center">
                <div>
                  <label htmlFor="ce-skills" className="block text-xs font-medium mb-1">
                    Required Skills (comma-separated)
                  </label>
                  <input
                    id="ce-skills"
                    type="text"
                    value={cSkills}
                    onChange={(e) => setCSkills(e.target.value)}
                    placeholder="First Aid, Mentoring, Photography"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-6 pt-4">
                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cIsRemote}
                      onChange={(e) => setCIsRemote(e.target.checked)}
                      className="rounded border-border-subtle text-sage"
                    />
                    Remote volunteering event
                  </label>

                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cIsOutdoor}
                      onChange={(e) => {
                        setCIsOutdoor(e.target.checked);
                        if (e.target.checked) setCStatus('draft');
                      }}
                      className="rounded border-border-subtle text-sage"
                    />
                    Outdoor event (safety agreement required)
                  </label>

                  <div className="flex items-center gap-2">
                    <label htmlFor="ce-status" className="text-xs text-ink-secondary">
                      Initial status
                    </label>
                    <select
                      id="ce-status"
                      value={cStatus}
                      onChange={(e) => setCStatus(e.target.value as 'published' | 'draft')}
                      className="px-2.5 py-1.5 text-xs bg-canvas border border-border-subtle rounded-lg"
                    >
                      <option value="published">Publish Immediately</option>
                      <option value="draft">Save as Draft</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-border-subtle bg-canvas/50 p-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                  Recruitment Schedule &amp; Coarse Location (Optional)
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <label className="block text-xs font-medium space-y-1">
                    <span>Min Volunteers</span>
                    <input
                      type="number"
                      min={1}
                      value={cMinVolunteers}
                      onChange={(e) => setCMinVolunteers(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono bg-surface border border-border-subtle rounded-lg"
                    />
                  </label>
                  <label className="block text-xs font-medium space-y-1">
                    <span>Event Timezone</span>
                    <input
                      type="text"
                      value={cEventTimezone}
                      onChange={(e) => setCEventTimezone(e.target.value)}
                      placeholder="Asia/Kolkata"
                      className="w-full px-3 py-1.5 text-sm bg-surface border border-border-subtle rounded-lg"
                    />
                  </label>
                  <label className="block text-xs font-medium space-y-1">
                    <span>Schedule Policy (Enforced)</span>
                    <div className="w-full px-2.5 py-1.5 text-[11px] bg-surface border border-border-subtle rounded-lg text-ink-secondary">
                      {cIsRemote
                        ? 'Online: ≥10 cal days advance'
                        : 'Offline: ≥25 cal days · 20d open'}
                    </div>
                  </label>
                  <label className="block text-xs font-medium space-y-1">
                    <span>City</span>
                    <input
                      type="text"
                      value={cEventCity}
                      onChange={(e) => setCEventCity(e.target.value)}
                      placeholder="Hyderabad"
                      className="w-full px-3 py-1.5 text-sm bg-surface border border-border-subtle rounded-lg"
                    />
                  </label>
                  <label className="block text-xs font-medium space-y-1">
                    <span>Area / Pincode</span>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={cEventArea}
                        onChange={(e) => setCEventArea(e.target.value)}
                        placeholder="Area"
                        className="w-1/2 px-2 py-1.5 text-xs bg-surface border border-border-subtle rounded-lg"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={cEventPincode}
                        onChange={(e) => setCEventPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="500081"
                        className="w-1/2 px-2 py-1.5 text-xs font-mono bg-surface border border-border-subtle rounded-lg"
                      />
                    </div>
                  </label>
                </div>
                {cIsOutdoor && (
                  <p className="text-[11px] text-amber-800">
                    Outdoor events save as draft until you accept the Mandatory Outdoor-Event
                    Responsibility Agreement under the event&apos;s Recruitment &amp; Safety tab.
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSection('events')}
                  className="px-4 py-2 text-sm font-medium border border-border-subtle rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingEvent}
                  className="px-5 py-2 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                >
                  {creatingEvent ? 'Creating...' : 'Create Event'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* SELECTED EVENT WORKSPACE */}
        {section === 'manage' && selectedEventId && (
          <div className="space-y-6">
            {detailLoading && !selectedEvent ? (
              <div className="h-44 rounded-xl border border-border-subtle bg-surface animate-pulse" />
            ) : selectedEvent ? (
              <>
                {/* Workspace Header & Lifecycle Actions */}
                <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                        <span
                          className={`font-semibold ${statusTextTone(
                            selectedEvent.status
                          )}`}
                        >
                          {formatLabel(selectedEvent.status)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{selectedEvent.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {selectedEvent.registeredCount}/{selectedEvent.maxVolunteers}{' '}
                          approved
                        </span>
                      </div>
                      <h1 className="text-2xl font-semibold text-ink-primary">
                        {selectedEvent.title}
                      </h1>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {selectedEvent.status === 'draft' && (
                        <button
                          type="button"
                          disabled={transitionBusy}
                          onClick={() => void handleTransitionEvent('publish')}
                          className="px-3 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Publish Event
                        </button>
                      )}
                      {selectedEvent.status === 'published' && (
                        <button
                          type="button"
                          disabled={transitionBusy}
                          onClick={() => void handleTransitionEvent('start')}
                          className="px-3 py-2 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Mark Ongoing
                        </button>
                      )}
                      {(selectedEvent.status === 'published' ||
                        selectedEvent.status === 'ongoing') && (
                        <button
                          type="button"
                          disabled={transitionBusy}
                          onClick={() => void handleTransitionEvent('complete')}
                          className="px-3 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Mark Completed
                        </button>
                      )}
                      {!eventImmutable && (
                        <button
                          type="button"
                          disabled={transitionBusy}
                          onClick={() => {
                            setCancelEventReason('');
                            setCancelEventOpen(true);
                          }}
                          className="px-3 py-2 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Cancel Event
                        </button>
                      )}
                    </div>
                  </div>

                  {selectedEvent.cancellationReason && (
                    <div className="text-xs text-[#991B1B]">
                      Cancellation reason: {selectedEvent.cancellationReason}
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-border-subtle text-xs">
                    <div>
                      <div className="text-ink-secondary">Applications Open</div>
                      <div className="font-mono tabular-nums text-ink-primary">
                        {formatDateShort(selectedEvent.applicationOpenAt || selectedEvent.publishedAt)}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-secondary">Original Closing</div>
                      <div className="font-mono tabular-nums text-ink-primary">
                        {formatDateShort(
                          selectedEvent.originalApplicationCloseAt ||
                            selectedEvent.applicationCloseAt ||
                            selectedEvent.registrationDeadline
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-secondary">Extended Closing</div>
                      <div className="font-mono tabular-nums text-ink-primary">
                        {selectedEvent.extendedApplicationCloseAt
                          ? formatDateShort(selectedEvent.extendedApplicationCloseAt)
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-secondary">
                        Event Date ({selectedEvent.eventTimezone || 'Asia/Kolkata'})
                      </div>
                      <div className="font-mono tabular-nums text-ink-primary">
                        {formatDateShort(selectedEvent.startDate)}
                      </div>
                    </div>
                  </div>

                  {eventStats && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-border-subtle text-xs">
                      <div>
                        <div className="text-ink-secondary">Pending Applicants</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-[#92400E]">
                          {eventStats.pendingCount}
                        </div>
                      </div>
                      <div>
                        <div className="text-ink-secondary">Approved Volunteers</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-ink-primary">
                          {eventStats.approvedCount}
                        </div>
                      </div>
                      <div>
                        <div className="text-ink-secondary">Allocated Tasks</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-ink-primary">
                          {eventStats.taskCount}
                        </div>
                      </div>
                      <div>
                        <div className="text-ink-secondary">Attendance Logged</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-ink-primary">
                          {eventStats.attendanceCount}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Sub-Tab Bar */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-muted rounded-lg w-fit">
                  {MANAGE_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setManageTab(tab.id)}
                      className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        manageTab === tab.id
                          ? 'bg-surface text-ink-primary shadow-sm'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* TAB 1: DETAILS & EDIT */}
                {manageTab === 'overview' && (
                  <form
                    onSubmit={(e) => void handleSaveEdit(e)}
                    className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5"
                  >
                    <div className="flex items-center justify-between border-b border-border-subtle pb-3">
                      <h2 className="text-base font-semibold text-ink-primary">
                        Event Details & Settings
                      </h2>
                      {creditsLocked && (
                        <span className="text-xs text-[#92400E]">
                          Credit rules locked (credits already issued for this event)
                        </span>
                      )}
                    </div>

                    <fieldset disabled={eventImmutable} className="space-y-4">
                      <div>
                        <label htmlFor="ee-title" className="block text-xs font-medium mb-1">
                          Title
                        </label>
                        <input
                          id="ee-title"
                          type="text"
                          required
                          value={eTitle}
                          onChange={(e) => setETitle(e.target.value)}
                          className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                        />
                      </div>

                      <div>
                        <label htmlFor="ee-desc" className="block text-xs font-medium mb-1">
                          Description
                        </label>
                        <textarea
                          id="ee-desc"
                          rows={4}
                          required
                          value={eDescription}
                          onChange={(e) => setEDescription(e.target.value)}
                          className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                        />
                      </div>

                      <div className="grid sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="ee-cat" className="block text-xs font-medium mb-1">
                            Category
                          </label>
                          <input
                            id="ee-cat"
                            type="text"
                            required
                            value={eCategory}
                            onChange={(e) => setECategory(e.target.value)}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          />
                        </div>
                        <div>
                          <label htmlFor="ee-sector" className="block text-xs font-medium mb-1">
                            Volunteering Sector *
                          </label>
                          <select
                            id="ee-sector"
                            required={selectedEvent.status !== 'draft'}
                            value={eSector}
                            onChange={(e) => {
                              setESector(e.target.value);
                              if (e.target.value !== 'Other') setESectorOther('');
                            }}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          >
                            <option value="">Select Volunteering Sector</option>
                            {VOLUNTEERING_SECTORS.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                          {!selectedEvent.sector && (
                            <p className="text-[11px] text-amber-800 mt-1">
                              This event requires sector classification for interest-based student notifications.
                            </p>
                          )}
                        </div>
                        {eSector === 'Other' && (
                          <div className="sm:col-span-2">
                            <label htmlFor="ee-sector-other" className="block text-xs font-medium mb-1">
                              Describe &quot;Other&quot; Sector *
                            </label>
                            <input
                              id="ee-sector-other"
                              type="text"
                              required
                              minLength={3}
                              maxLength={160}
                              value={eSectorOther}
                              onChange={(e) => setESectorOther(e.target.value)}
                              className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                            />
                          </div>
                        )}
                        <div className="sm:col-span-2">
                          <label htmlFor="ee-applicant-category" className="block text-xs font-medium mb-1">
                            Who can apply for this event? *
                          </label>
                          <select
                            id="ee-applicant-category"
                            required
                            value={eApplicantCategory}
                            onChange={(e) =>
                              setEApplicantCategory(
                                e.target.value as 'students_only' | 'non_students_only' | 'both'
                              )
                            }
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          >
                            <option value="both">Both students and non-students — Open to current students and graduates</option>
                            <option value="students_only">Students only — Currently studying student volunteers only</option>
                            <option value="non_students_only">Non-students / Graduates only — Eligible graduate or non-student volunteers only</option>
                          </select>
                          {selectedEvent.isLegacyApplicantCategory && (
                            <p className="text-[11px] text-amber-800 mt-1">
                              Legacy event defaulted to &quot;Both students and non-students&quot;. Confirm and save to clear this review flag. Existing applications are preserved.
                            </p>
                          )}
                        </div>
                        <div>
                          <label htmlFor="ee-loc" className="block text-xs font-medium mb-1">
                            Location
                          </label>
                          <input
                            id="ee-loc"
                            type="text"
                            required
                            value={eLocation}
                            onChange={(e) => setELocation(e.target.value)}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          />
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-3 gap-4">
                        <div>
                          <label htmlFor="ee-deadline" className="block text-xs font-medium mb-1">
                            Registration Deadline
                          </label>
                          <input
                            id="ee-deadline"
                            type="datetime-local"
                            required
                            value={eDeadline}
                            onChange={(e) => setEDeadline(e.target.value)}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          />
                        </div>
                        <div>
                          <label htmlFor="ee-start" className="block text-xs font-medium mb-1">
                            Start Date
                          </label>
                          <input
                            id="ee-start"
                            type="datetime-local"
                            required
                            value={eStartDate}
                            onChange={(e) => setEStartDate(e.target.value)}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          />
                        </div>
                        <div>
                          <label htmlFor="ee-end" className="block text-xs font-medium mb-1">
                            End Date
                          </label>
                          <input
                            id="ee-end"
                            type="datetime-local"
                            required
                            value={eEndDate}
                            onChange={(e) => setEEndDate(e.target.value)}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          />
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div>
                          <label htmlFor="ee-maxvol" className="block text-xs font-medium mb-1">
                            Max Volunteers
                          </label>
                          <input
                            id="ee-maxvol"
                            type="number"
                            min={Math.max(1, selectedEvent.registeredCount)}
                            required
                            value={eMaxVolunteers}
                            onChange={(e) => setEMaxVolunteers(e.target.value)}
                            className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg"
                          />
                        </div>
                        <div>
                          <label htmlFor="ee-mode" className="block text-xs font-medium mb-1">
                            Credit Mode
                          </label>
                          <select
                            id="ee-mode"
                            disabled={creditsLocked}
                            value={eCreditMode}
                            onChange={(e) => setECreditMode(e.target.value as CreditAwardMode)}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg disabled:opacity-50"
                          >
                            <option value="per_event">Per Event</option>
                            <option value="per_hour">Per Hour</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="ee-credits" className="block text-xs font-medium mb-1">
                            Credits Offered
                          </label>
                          <input
                            id="ee-credits"
                            type="number"
                            min={0.5}
                            step={0.5}
                            disabled={creditsLocked}
                            value={eCreditsOffered}
                            onChange={(e) => setECreditsOffered(e.target.value)}
                            className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg disabled:opacity-50"
                          />
                        </div>
                        <div>
                          <label htmlFor="ee-maxcredits" className="block text-xs font-medium mb-1">
                            Max Credits Cap
                          </label>
                          <input
                            id="ee-maxcredits"
                            type="number"
                            min={0.5}
                            step={0.5}
                            disabled={creditsLocked}
                            value={eMaxCredits}
                            onChange={(e) => setEMaxCredits(e.target.value)}
                            className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg disabled:opacity-50"
                          />
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-4 items-center">
                        <div>
                          <label htmlFor="ee-skills" className="block text-xs font-medium mb-1">
                            Required Skills (comma-separated)
                          </label>
                          <input
                            id="ee-skills"
                            type="text"
                            value={eSkills}
                            onChange={(e) => setESkills(e.target.value)}
                            className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                          />
                        </div>
                        <label className="inline-flex items-center gap-2 text-sm pt-4 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={eIsRemote}
                            onChange={(e) => setEIsRemote(e.target.checked)}
                            className="rounded border-border-subtle text-sage"
                          />
                          Remote event
                        </label>
                      </div>
                    </fieldset>

                    {!eventImmutable && (
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={savingEdit}
                          className="px-5 py-2 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                        >
                          {savingEdit ? 'Saving...' : 'Save Changes'}
                        </button>
                      </div>
                    )}
                  </form>
                )}

                {/* TAB 2: APPLICANTS */}
                {manageTab === 'applicants' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h2 className="text-base font-semibold text-ink-primary">
                        Volunteer Applicants
                      </h2>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Filter applicants by education classification"
                          value={regClassFilter}
                          onChange={(e) => {
                            setRegClassFilter(e.target.value);
                            setRegPage(1);
                          }}
                          className="px-3 py-1.5 text-xs bg-surface border border-border-subtle rounded-lg"
                        >
                          <option value="">All Applicants</option>
                          <option value="student">
                            Students{regClassCounts ? ` (${regClassCounts.student})` : ''}
                          </option>
                          <option value="graduate">
                            Graduates / Non-students{regClassCounts ? ` (${regClassCounts.graduate})` : ''}
                          </option>
                          <option value="pending_graduation_info">
                            Graduation Info Pending{regClassCounts ? ` (${regClassCounts.pending_graduation_info})` : ''}
                          </option>
                        </select>
                        <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-lg">
                        {(
                          [
                            {value: '', label: 'All'},
                            {value: 'pending', label: 'Pending'},
                            {value: 'approved', label: 'Approved'},
                            {value: 'rejected', label: 'Rejected'},
                            {value: 'cancelled', label: 'Cancelled'},
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.label}
                            type="button"
                            onClick={() => {
                              setRegFilter(tab.value);
                              setRegPage(1);
                            }}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              regFilter === tab.value
                                ? 'bg-surface text-ink-primary shadow-sm'
                                : 'text-ink-secondary hover:text-ink-primary'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                        </div>
                      </div>
                    </div>

                    {regLoading ? (
                      <div className="h-36 rounded-xl border border-border-subtle bg-surface animate-pulse" />
                    ) : registrations.length === 0 ? (
                      <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
                        No volunteer registrations match this filter.
                      </div>
                    ) : (
                      <div className="bg-surface border border-border-subtle rounded-xl divide-y divide-border-subtle">
                        {registrations.map((reg) => {
                          const busy = regActionBusyId === reg._id;
                          return (
                            <div
                              key={reg._id}
                              className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                            >
                              <div className="space-y-1.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                                  <span
                                    className={`font-semibold ${statusTextTone(
                                      reg.status
                                    )}`}
                                  >
                                    {formatLabel(reg.status)}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">
                                    {reg.volunteer?.uniquePlatformId || 'Student'}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {reg.volunteer?.totalCredits ?? 0} total credits
                                  </span>
                                </div>
                                <div className="text-base font-semibold text-ink-primary flex flex-wrap items-center gap-2">
                                  <span>{reg.volunteer?.fullName || 'Student Volunteer'}</span>
                                  {reg.volunteer?.educationClassification && (() => {
                                    const meta = getEducationClassificationMeta(
                                      reg.volunteer.educationClassification
                                    );
                                    return (
                                      <span
                                        className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${meta.className}`}
                                      >
                                        {meta.label}
                                      </span>
                                    );
                                  })()}
                                </div>
                                <div className="text-xs text-ink-secondary">
                                  {reg.volunteer
                                    ? `${reg.volunteer.institution} · ${reg.volunteer.department} · ${reg.volunteer.yearOfStudy}${
                                        reg.volunteer.graduationLabel && reg.volunteer.graduationLabel !== 'Not provided'
                                          ? ` · Grad: ${reg.volunteer.graduationLabel}`
                                          : ''
                                      }`
                                    : 'Profile details'}
                                </div>
                                {reg.volunteer?.skills?.length ? (
                                  <div className="text-xs text-ink-secondary">
                                    Skills: {reg.volunteer.skills.join(' · ')}
                                  </div>
                                ) : null}
                                {reg.volunteer?.teachingPreferences?.subjects?.length ? (
                                  <div className="text-[11px] text-ink-secondary bg-surface-muted border border-border-subtle rounded px-2.5 py-1">
                                    <span className="font-medium text-ink-primary">Self-declared teaching prefs:</span>{' '}
                                    {reg.volunteer.teachingPreferences.subjects.join(', ')}
                                    {reg.volunteer.teachingPreferences.classGroups?.length
                                      ? ` · ${reg.volunteer.teachingPreferences.classGroups.join(', ')}`
                                      : ''}
                                  </div>
                                ) : null}
                                {reg.motivationNote && (
                                  <div className="text-xs text-ink-primary bg-canvas border border-border-subtle rounded-lg px-3 py-2 mt-1">
                                    “{reg.motivationNote}”
                                  </div>
                                )}
                                {reg.rejectionReason && (
                                  <div className="text-xs text-[#991B1B]">
                                    Rejection reason: {reg.rejectionReason}
                                  </div>
                                )}
                              </div>

                              {reg.status === 'pending' &&
                                (selectedEvent.status === 'published' ||
                                  selectedEvent.status === 'ongoing') && (
                                  <div className="flex items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleApproveApplicant(reg)}
                                      className="px-3 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        setRejectTarget(reg);
                                        setRejectReason('');
                                      }}
                                      className="px-3 py-2 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Reject
                                    </button>
                                  </div>
                                )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {regPagination && regPagination.totalPages > 1 && (
                      <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                        <span>
                          Page {regPagination.page} of {regPagination.totalPages}
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={regPage <= 1}
                            onClick={() => setRegPage((p) => Math.max(1, p - 1))}
                            className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                          >
                            Previous
                          </button>
                          <button
                            type="button"
                            disabled={regPage >= regPagination.totalPages}
                            onClick={() => setRegPage((p) => p + 1)}
                            className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: TASKS */}
                {manageTab === 'tasks' && (
                  <div className="space-y-6">
                    <NgoAutomationSummaryCard
                      token={token}
                      eventId={selectedEventId}
                      eventImmutable={eventImmutable}
                      onTasksChanged={() => {
                        void loadTasksAndPool(selectedEventId);
                        void loadSelectedEventDetail(selectedEventId);
                      }}
                    />
                    {!eventImmutable && (
                      <form
                        onSubmit={(e) => void handleCreateTask(e)}
                        className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4"
                      >
                        <h2 className="text-base font-semibold text-ink-primary">
                          Allocate Volunteer Task
                        </h2>
                        {approvedPool.length === 0 ? (
                          <p className="text-sm text-ink-secondary">
                            Approve at least one student registration before allocating tasks.
                          </p>
                        ) : (
                          <>
                            <div className="grid sm:grid-cols-3 gap-4">
                              <div>
                                <label
                                  htmlFor="nt-vol"
                                  className="block text-xs font-medium mb-1"
                                >
                                  Approved Volunteer
                                </label>
                                <select
                                  id="nt-vol"
                                  required
                                  value={taskAssigneeId}
                                  onChange={(e) => setTaskAssigneeId(e.target.value)}
                                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                                >
                                  {approvedPool.map((r) => (
                                    <option
                                      key={r.studentUserId}
                                      value={r.studentUserId}
                                    >
                                      {r.volunteer?.fullName || r.studentUserId} (
                                      {r.volunteer?.uniquePlatformId || 'Student'})
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label
                                  htmlFor="nt-prio"
                                  className="block text-xs font-medium mb-1"
                                >
                                  Priority
                                </label>
                                <select
                                  id="nt-prio"
                                  value={taskPriority}
                                  onChange={(e) =>
                                    setTaskPriority(e.target.value as TaskPriority)
                                  }
                                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                                >
                                  <option value="low">Low</option>
                                  <option value="medium">Medium</option>
                                  <option value="high">High</option>
                                </select>
                              </div>
                              <div>
                                <label
                                  htmlFor="nt-due"
                                  className="block text-xs font-medium mb-1"
                                >
                                  Due Date (optional)
                                </label>
                                <input
                                  id="nt-due"
                                  type="datetime-local"
                                  value={taskDueDate}
                                  onChange={(e) => setTaskDueDate(e.target.value)}
                                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                                />
                              </div>
                            </div>

                            <div>
                              <label
                                htmlFor="nt-title"
                                className="block text-xs font-medium mb-1"
                              >
                                Task Title
                              </label>
                              <input
                                id="nt-title"
                                type="text"
                                required
                                value={taskTitle}
                                onChange={(e) => setTaskTitle(e.target.value)}
                                placeholder="e.g. Manage check-in desk for morning session"
                                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                              />
                            </div>

                            <div>
                              <label
                                htmlFor="nt-desc"
                                className="block text-xs font-medium mb-1"
                              >
                                Instructions (optional)
                              </label>
                              <textarea
                                id="nt-desc"
                                rows={2}
                                value={taskDesc}
                                onChange={(e) => setTaskDesc(e.target.value)}
                                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                              />
                            </div>

                            <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
                              <label className="flex items-center gap-2.5 text-sm font-medium text-ink-primary cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={taskProofRequired}
                                  onChange={(e) => setTaskProofRequired(e.target.checked)}
                                />
                                Image Proof Required
                              </label>
                              <p className="text-xs text-ink-secondary">
                                When enabled, the assigned volunteer must upload photo evidence (JPG, JPEG, PNG, or WebP) and receive your approval before the task is marked completed.
                              </p>

                              {taskProofRequired && (
                                <div className="space-y-3 pt-2 border-t border-border-subtle">
                                  <div>
                                    <label
                                      htmlFor="nt-proof-inst"
                                      className="block text-xs font-medium mb-1"
                                    >
                                      Required Evidence Description *
                                    </label>
                                    <textarea
                                      id="nt-proof-inst"
                                      rows={2}
                                      required={taskProofRequired}
                                      maxLength={1000}
                                      value={taskProofInstructions}
                                      onChange={(e) => setTaskProofInstructions(e.target.value)}
                                      placeholder="e.g. Upload a clear photo of the completed registration desk and signed volunteer sheet."
                                      className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg"
                                    />
                                  </div>
                                  <div className="grid grid-cols-2 gap-3 max-w-sm">
                                    <div>
                                      <label
                                        htmlFor="nt-proof-min"
                                        className="block text-xs font-medium mb-1"
                                      >
                                        Min Images (1–10)
                                      </label>
                                      <input
                                        id="nt-proof-min"
                                        type="number"
                                        min={1}
                                        max={10}
                                        value={taskProofMinImages}
                                        onChange={(e) => {
                                          const nextMin = Math.max(
                                            1,
                                            Math.min(10, Number(e.target.value) || 1)
                                          );
                                          setTaskProofMinImages(nextMin);
                                          if (taskProofMaxImages < nextMin) {
                                            setTaskProofMaxImages(nextMin);
                                          }
                                        }}
                                        className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg font-mono tabular-nums"
                                      />
                                    </div>
                                    <div>
                                      <label
                                        htmlFor="nt-proof-max"
                                        className="block text-xs font-medium mb-1"
                                      >
                                        Max Images (1–10)
                                      </label>
                                      <input
                                        id="nt-proof-max"
                                        type="number"
                                        min={taskProofMinImages}
                                        max={10}
                                        value={taskProofMaxImages}
                                        onChange={(e) => {
                                          const nextMax = Math.max(
                                            taskProofMinImages,
                                            Math.min(10, Number(e.target.value) || taskProofMinImages)
                                          );
                                          setTaskProofMaxImages(nextMax);
                                        }}
                                        className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg font-mono tabular-nums"
                                      />
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="flex justify-end">
                              <button
                                type="submit"
                                disabled={creatingTask}
                                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                              >
                                {creatingTask ? 'Assigning...' : 'Assign Task'}
                              </button>
                            </div>
                          </>
                        )}
                      </form>
                    )}

                    <div className="bg-surface border border-border-subtle rounded-xl divide-y divide-border-subtle">
                      <div className="px-5 py-4 border-b border-border-subtle">
                        <h3 className="text-sm font-semibold text-ink-primary">
                          Event Tasks ({tasks.length})
                        </h3>
                      </div>

                      {tasksLoading ? (
                        <div className="p-6 h-24 animate-pulse" />
                      ) : tasks.length === 0 ? (
                        <div className="p-6 text-sm text-ink-secondary text-center">
                          No tasks allocated for this event yet.
                        </div>
                      ) : (
                        tasks.map((task) => {
                          const isHighlighted = highlightTaskId === task._id;
                          return (
                            <div
                              key={task._id}
                              id={`ngo-task-${task._id}`}
                              className={`p-5 transition-colors ${
                                isHighlighted
                                  ? 'bg-[#F0F7F2] ring-1 ring-inset ring-sage/40'
                                  : ''
                              }`}
                            >
                              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                                    <span
                                      className={`font-semibold ${statusTextTone(task.status)}`}
                                    >
                                      {formatLabel(task.status)}
                                    </span>
                                    <TaskProofStatusBadge
                                      status={task.proofStatus}
                                      required={Boolean(task.proofConfig?.required)}
                                    />
                                    <span aria-hidden="true">·</span>
                                    <span>{formatLabel(task.priority)} Priority</span>
                                    <span aria-hidden="true">·</span>
                                    <span>
                                      Assigned to {task.assignee?.fullName || 'Volunteer'}
                                      {task.assignee?.uniquePlatformId
                                        ? ` (${task.assignee.uniquePlatformId})`
                                        : ''}
                                    </span>
                                    {task.dueDate && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono tabular-nums">
                                          Due {formatDateShort(task.dueDate)}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                  <div className="text-sm font-semibold text-ink-primary">
                                    {task.title}
                                  </div>
                                  {task.description && (
                                    <div className="text-xs text-ink-secondary">
                                      {task.description}
                                    </div>
                                  )}
                                  {task.completionNote && (
                                    <div className="text-xs text-sage">
                                      Volunteer note: {task.completionNote}
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setTaskEditTarget({...task})}
                                    className="px-3 py-1.5 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setTaskDeleteTarget(task)}
                                    aria-label={`Delete task ${task.title}`}
                                    className="p-2 text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {task.proofConfig?.required && (
                                <NgoTaskProofReviewPanel
                                  token={token}
                                  task={task}
                                  onReviewed={(updatedTask, message) => {
                                    setTasks((prev) =>
                                      prev.map((item) =>
                                        item._id === updatedTask._id
                                          ? {...updatedTask, assignee: item.assignee}
                                          : item
                                      )
                                    );
                                    setBanner({type: 'success', text: message});
                                    void loadSelectedEventDetail(selectedEventId!);
                                  }}
                                />
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 4: ATTENDANCE ROSTER, MARKING & VERIFICATION */}
                {manageTab === 'attendance' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-base font-semibold text-ink-primary">
                          Attendance Roster & Credit Verification
                        </h2>
                        <p className="text-xs text-ink-secondary mt-0.5">
                          Mark participation first, then verify attendance to trigger immutable credit calculation.
                        </p>
                      </div>
                    </div>

                    {attLoading ? (
                      <div className="h-40 rounded-xl border border-border-subtle bg-surface animate-pulse" />
                    ) : attRoster.length === 0 ? (
                      <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
                        No approved volunteers on this event roster yet.
                      </div>
                    ) : (
                      <div className="bg-surface border border-border-subtle rounded-xl overflow-x-auto">
                        <table className="w-full text-left border-collapse text-sm">
                          <thead>
                            <tr className="border-b border-border-subtle text-xs text-ink-secondary bg-surface-muted/60">
                              <th className="py-3 px-4 font-medium">Volunteer</th>
                              <th className="py-3 px-4 font-medium">Attendance</th>
                              <th className="py-3 px-4 font-medium text-right">Hours</th>
                              <th className="py-3 px-4 font-medium">Verification</th>
                              <th className="py-3 px-4 font-medium text-right">
                                Net Credits
                              </th>
                              <th className="py-3 px-4 font-medium text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-subtle">
                            {attRoster.map((row) => {
                              const att = row.attendance;
                              const isVerified = att?.verificationStatus === 'verified';
                              return (
                                <tr
                                  key={row.studentUserId}
                                  className="hover:bg-surface-muted/40"
                                >
                                  <td className="py-3 px-4">
                                    <div className="font-medium text-ink-primary">
                                      {row.fullName}
                                    </div>
                                    <div className="text-xs text-ink-secondary">
                                      <span className="font-mono">
                                        {row.uniquePlatformId || 'Student'}
                                      </span>{' '}
                                      · {row.institution}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4">
                                    {att ? (
                                      <span
                                        className={`font-medium ${statusTextTone(
                                          att.status
                                        )}`}
                                      >
                                        {formatLabel(att.status)}
                                      </span>
                                    ) : (
                                      <span className="text-xs text-ink-secondary">
                                        Not marked
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                                    {att ? att.hoursServed : '—'}
                                  </td>
                                  <td className="py-3 px-4">
                                    {att ? (
                                      <span
                                        className={`font-medium ${statusTextTone(
                                          att.verificationStatus
                                        )}`}
                                      >
                                        {formatLabel(att.verificationStatus)}
                                      </span>
                                    ) : (
                                      <span className="text-xs text-ink-secondary">—</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-sage">
                                    {row.netCreditsIssued}
                                  </td>
                                  <td className="py-3 px-4 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-2">
                                      {(!att || !isVerified) &&
                                        selectedEvent.status !== 'draft' &&
                                        selectedEvent.status !== 'cancelled' && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setMarkTarget(row);
                                              setMarkStatus(att?.status || 'present');
                                              setMarkHours(
                                                att ? String(att.hoursServed) : '2'
                                              );
                                              setMarkNotes(att?.notes || '');
                                            }}
                                            className="px-3 py-1.5 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer"
                                          >
                                            {att ? 'Edit Mark' : 'Mark'}
                                          </button>
                                        )}
                                      {att &&
                                        selectedEvent.status !== 'draft' &&
                                        selectedEvent.status !== 'cancelled' && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setVerifyTarget(row);
                                              setVerifyStatus(att.status);
                                              setVerifyHours(String(att.hoursServed));
                                              setVerifyNotes(att.verificationNotes || '');
                                              setReversalReason('');
                                            }}
                                            className="px-3 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer"
                                          >
                                            {isVerified ? 'Audit / Reverse' : 'Verify & Credit'}
                                          </button>
                                        )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 5: EVENT CREDIT SUMMARY & LEDGER */}
                {manageTab === 'credits' && (
                  <div className="space-y-6">
                    {creditsLoading ? (
                      <div className="h-40 rounded-xl border border-border-subtle bg-surface animate-pulse" />
                    ) : creditSummary ? (
                      <>
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                          <div className="bg-surface border border-border-subtle rounded-xl p-5">
                            <div className="text-xs text-ink-secondary">Credit Rule</div>
                            <div className="text-sm font-semibold text-ink-primary mt-1 font-mono tabular-nums">
                              {creditSummary.creditAwardMode === 'per_hour'
                                ? `${creditSummary.creditsOffered} pts/hr (max ${creditSummary.maxCreditsPerEvent})`
                                : `${creditSummary.creditsOffered} pts flat`}
                            </div>
                          </div>
                          <div className="bg-surface border border-border-subtle rounded-xl p-5">
                            <div className="text-xs text-ink-secondary">Total Issued</div>
                            <div className="text-2xl font-semibold font-mono tabular-nums text-[#166534] mt-1">
                              {creditSummary.totalIssued}
                            </div>
                          </div>
                          <div className="bg-surface border border-border-subtle rounded-xl p-5">
                            <div className="text-xs text-ink-secondary">Total Reversed</div>
                            <div className="text-2xl font-semibold font-mono tabular-nums text-[#991B1B] mt-1">
                              {creditSummary.totalReversed}
                            </div>
                          </div>
                          <div className="bg-surface border border-border-subtle rounded-xl p-5">
                            <div className="text-xs text-ink-secondary">Net Credits</div>
                            <div className="text-2xl font-semibold font-mono tabular-nums text-sage mt-1">
                              {creditSummary.netCredits}
                            </div>
                          </div>
                        </div>

                        {creditTxs.length === 0 ? (
                          <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
                            No credit transactions issued for this event yet. Verify present volunteer attendance to issue credits.
                          </div>
                        ) : (
                          <div className="bg-surface border border-border-subtle rounded-xl overflow-x-auto">
                            <table className="w-full text-left border-collapse text-sm">
                              <thead>
                                <tr className="border-b border-border-subtle text-xs text-ink-secondary bg-surface-muted/60">
                                  <th className="py-3 px-4 font-medium">Date</th>
                                  <th className="py-3 px-4 font-medium">Volunteer</th>
                                  <th className="py-3 px-4 font-medium">Type</th>
                                  <th className="py-3 px-4 font-medium">Rule & Reason</th>
                                  <th className="py-3 px-4 font-medium text-right">
                                    Credits
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border-subtle">
                                {creditTxs.map((tx) => (
                                  <tr key={tx._id} className="hover:bg-surface-muted/40">
                                    <td className="py-3 px-4 text-xs text-ink-secondary font-mono tabular-nums whitespace-nowrap">
                                      {formatDateShort(tx.createdAt)}
                                    </td>
                                    <td className="py-3 px-4">
                                      <div className="font-medium text-ink-primary">
                                        {tx.student?.fullName || 'Student'}
                                      </div>
                                      <div className="text-xs font-mono text-ink-secondary">
                                        {tx.student?.uniquePlatformId || ''}
                                      </div>
                                    </td>
                                    <td
                                      className={`py-3 px-4 font-medium ${statusTextTone(
                                        tx.type
                                      )}`}
                                    >
                                      {formatLabel(tx.type)}
                                    </td>
                                    <td className="py-3 px-4 text-xs text-ink-secondary">
                                      <div className="text-ink-primary">{tx.reason}</div>
                                      <div className="font-mono mt-0.5">
                                        {tx.ruleApplied}
                                      </div>
                                    </td>
                                    <td
                                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                                        tx.credits >= 0
                                          ? 'text-[#166534]'
                                          : 'text-[#991B1B]'
                                      }`}
                                    >
                                      {tx.credits > 0 ? `+${tx.credits}` : tx.credits}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {creditPagination && creditPagination.totalPages > 1 && (
                          <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                            <span>
                              Page {creditPagination.page} of{' '}
                              {creditPagination.totalPages}
                            </span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={creditsPage <= 1}
                                onClick={() =>
                                  setCreditsPage((p) => Math.max(1, p - 1))
                                }
                                className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                              >
                                Previous
                              </button>
                              <button
                                type="button"
                                disabled={creditsPage >= creditPagination.totalPages}
                                onClick={() => setCreditsPage((p) => p + 1)}
                                className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                              >
                                Next
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>
                )}

                {/* SUB-TAB: ENGAGEMENT, DECLINE ANALYSIS, SHORTAGE, WAITLIST & UPDATES */}
                {manageTab === 'engagement' && (
                  <NgoEngagementPanel
                    token={token}
                    event={selectedEvent}
                    onEventChanged={() => {
                      void loadSelectedEventDetail(selectedEvent._id);
                      void loadEvents();
                    }}
                    onBanner={setBanner}
                    onSessionExpired={() => void refreshSession()}
                  />
                )}

                {/* SUB-TAB: RECRUITMENT & SAFETY */}
                {manageTab === 'recruitment' && (
                  <NgoRecruitmentSafetyPanel
                    token={token}
                    eventId={selectedEvent._id}
                    onEventChanged={() => {
                      void loadSelectedEventDetail(selectedEvent._id);
                      void loadEvents();
                    }}
                    onBanner={setBanner}
                  />
                )}

                {/* SUB-TAB: QR ATTENDANCE */}
                {manageTab === 'qr' && (
                  <NgoQrAttendanceSection token={token} eventId={selectedEvent._id} />
                )}

                {/* SUB-TAB: SOCIAL IMPACT & FEEDBACK */}
                {manageTab === 'impact' && (
                  <NgoImpactFeedbackSection token={token} eventId={selectedEvent._id} />
                )}

                {/* SUB-TAB: EVENT CERTIFICATES */}
                {manageTab === 'certificates' && (
                  <NgoCertificateManagement
                    token={token}
                    lockedEventId={selectedEvent._id}
                    onSessionExpired={() => void refreshSession()}
                  />
                )}
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* REJECT APPLICANT DIALOG */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reject volunteer application"
        >
          <form
            onSubmit={(e) => void handleRejectApplicant(e)}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">
              Reject Registration
            </h2>
            <p className="text-sm text-ink-secondary">
              Provide a clear rejection reason for{' '}
              <span className="font-medium text-ink-primary">
                {rejectTarget.volunteer?.fullName || 'this volunteer'}
              </span>
              . This reason is logged and shared with the applicant.
            </p>
            <div>
              <label htmlFor="ngo-rej-reason" className="block text-xs font-medium mb-1">
                Mandatory Rejection Reason
              </label>
              <textarea
                id="ngo-rej-reason"
                rows={3}
                required
                maxLength={500}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Required First Aid certification or event seat quota filled."
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={regActionBusyId === rejectTarget._id}
                className="px-4 py-2 text-xs font-medium text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] disabled:opacity-50 cursor-pointer"
              >
                Confirm Reject
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CANCEL EVENT DIALOG */}
      {cancelEventOpen && selectedEvent && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Cancel event"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleTransitionEvent('cancel', cancelEventReason.trim());
            }}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">Cancel Event</h2>
            <p className="text-sm text-ink-secondary">
              Cancelling{' '}
              <span className="font-medium text-ink-primary">
                {selectedEvent.title}
              </span>{' '}
              automatically cancels all active student registrations and notifies every registered volunteer.
            </p>
            <div>
              <label htmlFor="ngo-cancel-ev" className="block text-xs font-medium mb-1">
                Mandatory Cancellation Reason
              </label>
              <textarea
                id="ngo-cancel-ev"
                rows={3}
                required
                maxLength={500}
                value={cancelEventReason}
                onChange={(e) => setCancelEventReason(e.target.value)}
                placeholder="e.g. Weather advisory or venue unavailability."
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelEventOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Keep Event
              </button>
              <button
                type="submit"
                disabled={transitionBusy}
                className="px-4 py-2 text-xs font-medium text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] disabled:opacity-50 cursor-pointer"
              >
                {transitionBusy ? 'Cancelling...' : 'Confirm Event Cancellation'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT TASK DIALOG */}
      {taskEditTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit volunteer task"
        >
          <form
            onSubmit={(e) => void handleSaveTaskEdit(e)}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">Edit Task</h2>
            <div>
              <label htmlFor="et-title" className="block text-xs font-medium mb-1">
                Title
              </label>
              <input
                id="et-title"
                type="text"
                required
                value={taskEditTarget.title}
                onChange={(e) =>
                  setTaskEditTarget({...taskEditTarget, title: e.target.value})
                }
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="et-desc" className="block text-xs font-medium mb-1">
                Description
              </label>
              <textarea
                id="et-desc"
                rows={3}
                value={taskEditTarget.description}
                onChange={(e) =>
                  setTaskEditTarget({...taskEditTarget, description: e.target.value})
                }
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="et-prio" className="block text-xs font-medium mb-1">
                  Priority
                </label>
                <select
                  id="et-prio"
                  value={taskEditTarget.priority}
                  onChange={(e) =>
                    setTaskEditTarget({
                      ...taskEditTarget,
                      priority: e.target.value as TaskPriority,
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div>
                <label htmlFor="et-status" className="block text-xs font-medium mb-1">
                  Status
                </label>
                <select
                  id="et-status"
                  value={taskEditTarget.status}
                  onChange={(e) =>
                    setTaskEditTarget({
                      ...taskEditTarget,
                      status: e.target.value as TaskStatus,
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                >
                  <option value="assigned">Assigned</option>
                  <option value="in_progress">In Progress</option>
                  <option
                    value="completed"
                    disabled={
                      Boolean(taskEditTarget.proofConfig?.required) &&
                      taskEditTarget.proofStatus !== 'approved'
                    }
                  >
                    Completed
                  </option>
                </select>
                {taskEditTarget.proofConfig?.required &&
                  taskEditTarget.proofStatus !== 'approved' && (
                    <p className="text-[11px] text-ink-secondary mt-1">
                      Approve submitted image proof in the task list to mark completed.
                    </p>
                  )}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTaskEditTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={taskActionBusy}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                Save Task
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DELETE TASK CONFIRMATION */}
      {taskDeleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Delete task confirmation"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-sm w-full p-6 space-y-4">
            <h2 className="text-lg font-semibold text-ink-primary">Delete Task</h2>
            <p className="text-sm text-ink-secondary">
              Remove task{' '}
              <span className="font-medium text-ink-primary">
                {taskDeleteTarget.title}
              </span>
              ?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTaskDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={taskActionBusy}
                onClick={() => void handleDeleteTask()}
                className="px-4 py-2 text-xs font-medium text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MARK ATTENDANCE MODAL */}
      {markTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Mark volunteer attendance"
        >
          <form
            onSubmit={(e) => void handleMarkAttendance(e)}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">Mark Attendance</h2>
            <div className="text-sm text-ink-secondary">
              Volunteer:{' '}
              <span className="font-medium text-ink-primary">{markTarget.fullName}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ma-status" className="block text-xs font-medium mb-1">
                  Status
                </label>
                <select
                  id="ma-status"
                  value={markStatus}
                  onChange={(e) => {
                    const next = e.target.value as AttendanceStatus;
                    setMarkStatus(next);
                    if (next !== 'present') setMarkHours('0');
                  }}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                >
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="excused">Excused</option>
                </select>
              </div>
              <div>
                <label htmlFor="ma-hours" className="block text-xs font-medium mb-1">
                  Hours Served
                </label>
                <input
                  id="ma-hours"
                  type="number"
                  min={markStatus === 'present' ? 0.25 : 0}
                  step={0.25}
                  disabled={markStatus !== 'present'}
                  required
                  value={markStatus === 'present' ? markHours : '0'}
                  onChange={(e) => setMarkHours(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg disabled:opacity-50"
                />
              </div>
            </div>
            <div>
              <label htmlFor="ma-notes" className="block text-xs font-medium mb-1">
                Coordinator Notes (optional)
              </label>
              <textarea
                id="ma-notes"
                rows={2}
                value={markNotes}
                onChange={(e) => setMarkNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMarkTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={attBusy}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                Save Attendance
              </button>
            </div>
          </form>
        </div>
      )}

      {/* VERIFY ATTENDANCE / CREDIT REVERSAL MODAL */}
      {verifyTarget && verifyTarget.attendance && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Verify attendance and calculate credits"
        >
          <form
            onSubmit={(e) => void handleVerifyAttendance(e)}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">
              {verifyTarget.netCreditsIssued > 0
                ? 'Audit Credited Attendance'
                : 'Verify Attendance & Issue Credits'}
            </h2>
            <div className="text-sm text-ink-secondary">
              Volunteer:{' '}
              <span className="font-medium text-ink-primary">
                {verifyTarget.fullName}
              </span>{' '}
              · Current Net Credits:{' '}
              <span className="font-mono text-sage font-medium">
                {verifyTarget.netCreditsIssued}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="va-status" className="block text-xs font-medium mb-1">
                  Verified Status
                </label>
                <select
                  id="va-status"
                  value={verifyStatus}
                  onChange={(e) => {
                    const next = e.target.value as AttendanceStatus;
                    setVerifyStatus(next);
                    if (next !== 'present') setVerifyHours('0');
                  }}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                >
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="excused">Excused</option>
                </select>
              </div>
              <div>
                <label htmlFor="va-hours" className="block text-xs font-medium mb-1">
                  Hours Served
                </label>
                <input
                  id="va-hours"
                  type="number"
                  min={verifyStatus === 'present' ? 0.25 : 0}
                  step={0.25}
                  disabled={
                    verifyStatus !== 'present' || verifyTarget.netCreditsIssued > 0
                  }
                  required
                  value={verifyStatus === 'present' ? verifyHours : '0'}
                  onChange={(e) => setVerifyHours(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-border-subtle rounded-lg disabled:opacity-50"
                />
              </div>
            </div>

            {verifyTarget.netCreditsIssued > 0 && verifyStatus === 'present' && (
              <p className="text-xs text-ink-secondary">
                Credits are already issued. To adjust hours, first reverse issued credits by verifying status as Absent or Excused with a reversal reason.
              </p>
            )}

            {verifyTarget.netCreditsIssued > 0 && verifyStatus !== 'present' && (
              <div>
                <label htmlFor="va-reversal" className="block text-xs font-medium mb-1">
                  Mandatory Credit Reversal Reason
                </label>
                <textarea
                  id="va-reversal"
                  rows={2}
                  required
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  placeholder="Explain why previously issued credits are being reversed..."
                  className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
                />
              </div>
            )}

            <div>
              <label htmlFor="va-notes" className="block text-xs font-medium mb-1">
                Verification Notes (optional)
              </label>
              <textarea
                id="va-notes"
                rows={2}
                value={verifyNotes}
                onChange={(e) => setVerifyNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={attBusy}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                {attBusy ? 'Processing...' : 'Confirm Verification'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
