import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Compass,
  FileCheck2,
  History,
  LayoutDashboard,
  Mail,
  MapPin,
  Menu,
  QrCode,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Star,
  UserCog,
  X,
  XCircle,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext';
import {RegistrationNoticeCard} from './RegistrationNoticeCard';
import {
  buildClientRegistrationNotice,
  type RegistrationNotice,
} from '../utils/registrationMessages';
import {
  MONTH_NAMES,
  buildGraduationYearOptions,
  formatEventSectorDisplay,
  getEducationClassificationMeta,
} from '../utils/volunteeringSectors';
import {StudentCertificatesSection} from './StudentCertificatesSection';
import {NotificationCenterPanel} from './NotificationCenterPanel';
import {
  ComplianceBanner,
  ComplianceCompletionPage,
} from './ComplianceBannerAndPage';
import {
  StudentEffectivenessCard,
  StudentNearbyOpportunitiesCard,
  StudentProfileEnhancements,
} from './StudentEnhancementsPanel';
import {
  StudentAnalyticsSection,
  StudentFeedbackModal,
  StudentPortfolioSection,
  StudentQrCheckInSection,
} from './StudentAnalyticsPortfolioPanel';
import {
  EngagementHistorySection,
  InterestManagementSection,
  NotificationPreferencesSection,
  RecommendedEventsSection,
  StudentInvitationsSection,
} from './StudentEngagementPanels';
import {StudentEventRecruitmentCard} from './RecruitmentSafetyPanels';
import {
  StudentTaskProofPanel,
  TaskProofStatusBadge,
} from './TaskProofComponents';
import {StudentProgrammesPanel} from './StudentProgrammesPanel';
import {ProfileCompletionModal} from './ProfileCompletionModal';
import type {ProfileCompletionDto} from '../utils/volunteerAvailability';
import {
  acceptStudentWaitlistOfferApi,
  cancelStudentRegistrationApi,
  downloadStudentEventIcsApi,
  fetchEventDetailApi,
  fetchEventsApi,
  fetchStudentAttendanceApi,
  fetchStudentCreditsApi,
  fetchStudentEventCalendarLinksApi,
  fetchStudentPreferencesApi,
  fetchStudentProfileApi,
  fetchStudentRegistrationsApi,
  fetchStudentTasksApi,
  registerForEventApi,
  triggerCertificateBlobDownload,
  updateStudentProfileApi,
  updateStudentTaskStatusApi,
  type DiscoveredEventDto,
  type PaginationDto,
  type StudentAttendanceItemDto,
  type StudentCreditsResponse,
  type StudentDashboardStatsDto,
  type StudentProfileDto,
  type StudentRegistrationItemDto,
  type StudentTaskItemDto,
  type TaskStatus,
} from '../services/api';

type StudentSection =
  | 'overview'
  | 'analytics'
  | 'portfolio'
  | 'qr'
  | 'recommended'
  | 'invitations'
  | 'discover'
  | 'programmes'
  | 'registrations'
  | 'tasks'
  | 'attendance'
  | 'credits'
  | 'certificates'
  | 'history'
  | 'interests'
  | 'notifications'
  | 'compliance'
  | 'profile';

const NAV_ITEMS: Array<{
  id: StudentSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  {id: 'overview', label: 'Overview', icon: LayoutDashboard},
  {id: 'analytics', label: 'My Analytics', icon: BarChart3},
  {id: 'portfolio', label: 'My Portfolio', icon: Share2},
  {id: 'qr', label: 'QR Check-In', icon: QrCode},
  {id: 'recommended', label: 'Recommended', icon: Sparkles},
  {id: 'invitations', label: 'Invitations', icon: Mail},
  {id: 'discover', label: 'Discover Events', icon: Compass},
  {id: 'programmes', label: 'Ongoing Programmes', icon: Calendar},
  {id: 'registrations', label: 'My Registrations', icon: CalendarCheck},
  {id: 'tasks', label: 'My Tasks', icon: ClipboardList},
  {id: 'attendance', label: 'Attendance', icon: CheckCircle2},
  {id: 'credits', label: 'Credits & Ledger', icon: Award},
  {id: 'certificates', label: 'My Certificates', icon: FileCheck2},
  {id: 'history', label: 'Engagement History', icon: History},
  {id: 'interests', label: 'Interests', icon: SlidersHorizontal},
  {id: 'notifications', label: 'Notifications', icon: Bell},
  {id: 'compliance', label: 'Requirements', icon: CheckCircle2},
  {id: 'profile', label: 'My Profile', icon: UserCog},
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

function statusTextTone(status: string): string {
  switch (status) {
    case 'approved':
    case 'completed':
    case 'verified':
    case 'present':
    case 'published':
    case 'earned':
    case 'bonus':
      return 'text-[#166534]';
    case 'pending':
    case 'waitlisted':
    case 'in_progress':
    case 'ongoing':
    case 'marked':
    case 'adjustment':
      return 'text-[#92400E]';
    case 'rejected':
    case 'cancelled':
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

export function StudentPortal({
  onVerifyCertificate,
  deepLinkTarget,
}: {
  onVerifyCertificate?: (code: string) => void;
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
  const {token, user, refreshSession} = useAuth();
  const [complianceRefreshKey, setComplianceRefreshKey] = useState(0);
  const [section, setSection] = useState<StudentSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [highlightInvitationId, setHighlightInvitationId] = useState<string | undefined>(
    undefined
  );
  const [highlightTaskId, setHighlightTaskId] = useState<string | undefined>(undefined);
  const [acceptingOfferId, setAcceptingOfferId] = useState<string | null>(null);
  const [feedbackTarget, setFeedbackTarget] = useState<{eventId: string; title: string} | null>(null);
  const [initialQrCode] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('qr')?.trim() || '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    if (initialQrCode) {
      setSection('qr');
    }
  }, [initialQrCode]);

  const [banner, setBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Overview & Profile state
  const [profile, setProfile] = useState<StudentProfileDto | null>(null);
  const [stats, setStats] = useState<StudentDashboardStatsDto | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileCompletion, setProfileCompletion] = useState<ProfileCompletionDto | null>(null);
  const [completionModalOpen, setCompletionModalOpen] = useState(false);
  const [completionPromptedOnce, setCompletionPromptedOnce] = useState(false);

  // Profile Edit state
  const [editPhone, setEditPhone] = useState('');
  const [editDepartment, setEditDepartment] = useState('');
  const [editYear, setEditYear] = useState('');
  const [editGradMonth, setEditGradMonth] = useState('');
  const [editGradYear, setEditGradYear] = useState('');
  const [editSkills, setEditSkills] = useState('');
  const [editBio, setEditBio] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);

  // Event Discovery state
  const [searchQ, setSearchQ] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterLocation, setFilterLocation] = useState('');
  const [filterSkill, setFilterSkill] = useState('');
  const [filterRemote, setFilterRemote] = useState<'' | 'true' | 'false'>('');
  const [filterSort, setFilterSort] = useState<'startDate' | 'credits' | 'newest'>('startDate');
  const [filterOpenOnly, setFilterOpenOnly] = useState(false);
  const [eventsPage, setEventsPage] = useState(1);
  const [events, setEvents] = useState<DiscoveredEventDto[]>([]);
  const [eventsPagination, setEventsPagination] = useState<PaginationDto | null>(null);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);

  // Event Detail & Registration modal
  const [detailEvent, setDetailEvent] = useState<DiscoveredEventDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [motivationNote, setMotivationNote] = useState('');
  const [registering, setRegistering] = useState(false);
  const [modalNotice, setModalNotice] = useState<RegistrationNotice | null>(null);

  // Registrations state
  const [regStatusFilter, setRegStatusFilter] = useState('');
  const [regPage, setRegPage] = useState(1);
  const [registrations, setRegistrations] = useState<StudentRegistrationItemDto[]>([]);
  const [regPagination, setRegPagination] = useState<PaginationDto | null>(null);
  const [regLoading, setRegLoading] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<StudentRegistrationItemDto | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // Tasks state
  const [taskStatusFilter, setTaskStatusFilter] = useState('');
  const [taskPage, setTaskPage] = useState(1);
  const [tasks, setTasks] = useState<StudentTaskItemDto[]>([]);
  const [taskPagination, setTaskPagination] = useState<PaginationDto | null>(null);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [taskCompleteTarget, setTaskCompleteTarget] = useState<StudentTaskItemDto | null>(null);
  const [completionNote, setCompletionNote] = useState('');
  const [taskUpdatingId, setTaskUpdatingId] = useState<string | null>(null);

  // Attendance state
  const [attPage, setAttPage] = useState(1);
  const [attendance, setAttendance] = useState<StudentAttendanceItemDto[]>([]);
  const [attPagination, setAttPagination] = useState<PaginationDto | null>(null);
  const [attLoading, setAttLoading] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);

  // Credits state
  const [creditsPage, setCreditsPage] = useState(1);
  const [creditsData, setCreditsData] = useState<StudentCreditsResponse | null>(null);
  const [creditsLoading, setCreditsLoading] = useState(false);
  const [creditsError, setCreditsError] = useState<string | null>(null);

  const loadProfileSummary = useCallback(async () => {
    setProfileLoading(true);
    setProfileError(null);
    try {
      const res = await fetchStudentProfileApi(token);
      setProfile(res.profile);
      setStats(res.stats);
      setEditPhone(res.profile.phone || '');
      setEditDepartment(res.profile.department || '');
      setEditYear(res.profile.yearOfStudy || '');
      setEditGradMonth(
        res.profile.graduationMonth ? String(res.profile.graduationMonth) : ''
      );
      setEditGradYear(
        res.profile.graduationYear ? String(res.profile.graduationYear) : ''
      );
      setEditSkills((res.profile.skills || []).join(', '));
      setEditBio(res.profile.bio || '');
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Unable to load student profile.'
      );
    } finally {
      setProfileLoading(false);
    }
  }, [token]);

  const loadDiscoverEvents = useCallback(async () => {
    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await fetchEventsApi(token, {
        q: searchQ,
        category: filterCategory,
        location: filterLocation,
        skill: filterSkill,
        isRemote: filterRemote,
        sort: filterSort,
        openOnly: filterOpenOnly,
        page: eventsPage,
        limit: 10,
      });
      setEvents(res.events);
      setEventsPagination(res.pagination);
    } catch (err) {
      setEventsError(err instanceof Error ? err.message : 'Failed to load events.');
    } finally {
      setEventsLoading(false);
    }
  }, [
    token,
    searchQ,
    filterCategory,
    filterLocation,
    filterSkill,
    filterRemote,
    filterSort,
    filterOpenOnly,
    eventsPage,
  ]);

  const loadRegistrations = useCallback(async () => {
    setRegLoading(true);
    setRegError(null);
    try {
      const res = await fetchStudentRegistrationsApi(token, {
        status: regStatusFilter,
        page: regPage,
        limit: 10,
      });
      setRegistrations(res.registrations);
      setRegPagination(res.pagination);
    } catch (err) {
      setRegError(
        err instanceof Error ? err.message : 'Failed to load registrations.'
      );
    } finally {
      setRegLoading(false);
    }
  }, [token, regStatusFilter, regPage]);

  const loadTasks = useCallback(async () => {
    setTasksLoading(true);
    setTasksError(null);
    try {
      const res = await fetchStudentTasksApi(token, {
        status: taskStatusFilter,
        page: taskPage,
        limit: 10,
      });
      setTasks(res.tasks);
      setTaskPagination(res.pagination);
    } catch (err) {
      setTasksError(err instanceof Error ? err.message : 'Failed to load tasks.');
    } finally {
      setTasksLoading(false);
    }
  }, [token, taskStatusFilter, taskPage]);

  const loadAttendance = useCallback(async () => {
    setAttLoading(true);
    setAttError(null);
    try {
      const res = await fetchStudentAttendanceApi(token, {page: attPage, limit: 15});
      setAttendance(res.attendance);
      setAttPagination(res.pagination);
    } catch (err) {
      setAttError(err instanceof Error ? err.message : 'Failed to load attendance.');
    } finally {
      setAttLoading(false);
    }
  }, [token, attPage]);

  const loadCredits = useCallback(async () => {
    setCreditsLoading(true);
    setCreditsError(null);
    try {
      const res = await fetchStudentCreditsApi(token, {page: creditsPage, limit: 15});
      setCreditsData(res);
    } catch (err) {
      setCreditsError(err instanceof Error ? err.message : 'Failed to load credit ledger.');
    } finally {
      setCreditsLoading(false);
    }
  }, [token, creditsPage]);

  const loadProfileCompletion = useCallback(async () => {
    try {
      const res = await fetchStudentPreferencesApi(token);
      const pc = res.profileCompletion || {
        missingSectorSelection: Boolean(res.missingSectorSelection),
        missingTeachingPreferences: Boolean(res.missingTeachingPreferences),
        missingAvailability: Boolean(res.missingAvailability),
        isComplete:
          !res.missingSectorSelection &&
          !res.missingTeachingPreferences &&
          !res.missingAvailability,
        canApplyToEvents:
          !res.missingSectorSelection && !res.missingTeachingPreferences,
        canApplyToRecurringProgrammes:
          !res.missingSectorSelection &&
          !res.missingTeachingPreferences &&
          !res.missingAvailability,
        missingReasons: [],
      };
      setProfileCompletion(pc);
      if (!pc.isComplete && !completionPromptedOnce) {
        setCompletionModalOpen(true);
        setCompletionPromptedOnce(true);
      }
    } catch {
      // Non-blocking: do not break account/profile loading if preferences check transiently fails
    }
  }, [token, completionPromptedOnce]);

  useEffect(() => {
    if (user?.role === 'student') {
      void loadProfileSummary();
      void loadProfileCompletion();
    }
  }, [user?.role, loadProfileSummary, loadProfileCompletion]);

  useEffect(() => {
    if (user?.role !== 'student') return;
    if (section === 'overview') {
      void loadRegistrations();
      void loadTasks();
    } else if (section === 'discover') {
      void loadDiscoverEvents();
    } else if (section === 'registrations') {
      void loadRegistrations();
    } else if (section === 'tasks') {
      void loadTasks();
    } else if (section === 'attendance') {
      void loadAttendance();
    } else if (section === 'credits') {
      void loadCredits();
    }
  }, [
    user?.role,
    section,
    loadDiscoverEvents,
    loadRegistrations,
    loadTasks,
    loadAttendance,
    loadCredits,
  ]);

  const openEventDetail = useCallback(async (eventId: string) => {
    setDetailLoading(true);
    setMotivationNote('');
    try {
      const res = await fetchEventDetailApi(token, eventId);
      setModalNotice(null);
      setDetailEvent(res.event);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not load event details.',
      });
    } finally {
      setDetailLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!deepLinkTarget || user?.role !== 'student') return;
    const validTabs: StudentSection[] = [
      'overview',
      'recommended',
      'invitations',
      'discover',
      'registrations',
      'tasks',
      'attendance',
      'credits',
      'certificates',
      'history',
      'interests',
      'notifications',
      'compliance',
      'profile',
    ];
    if (deepLinkTarget.tab === 'feedback') {
      setSection('history');
    } else if (
      deepLinkTarget.tab &&
      validTabs.includes(deepLinkTarget.tab as StudentSection)
    ) {
      setSection(deepLinkTarget.tab as StudentSection);
    }
    if (deepLinkTarget.invitationId) {
      setHighlightInvitationId(deepLinkTarget.invitationId);
    } else if (deepLinkTarget.tab !== 'invitations') {
      setHighlightInvitationId(undefined);
    }
    if (deepLinkTarget.taskId) {
      setHighlightTaskId(deepLinkTarget.taskId);
      setTaskStatusFilter('');
      setTaskPage(1);
      setTimeout(() => {
        document
          .getElementById(`student-task-${deepLinkTarget.taskId}`)
          ?.scrollIntoView({behavior: 'smooth', block: 'center'});
      }, 150);
    } else if (deepLinkTarget.tab !== 'tasks') {
      setHighlightTaskId(undefined);
    }
    if (
      deepLinkTarget.eventId &&
      (!deepLinkTarget.tab ||
        deepLinkTarget.tab === 'discover' ||
        deepLinkTarget.tab === 'registrations')
    ) {
      void openEventDetail(deepLinkTarget.eventId);
    }
  }, [deepLinkTarget?.seq, deepLinkTarget, user?.role, openEventDetail]);

  if (!user || user.role !== 'student') {
    return (
      <div className="bg-surface border border-border-subtle rounded-xl p-6 text-sm text-[#991B1B]">
        Access restricted: Student volunteer account required.
      </div>
    );
  }

  const handleAcceptWaitlistOffer = async (registrationId: string) => {
    setAcceptingOfferId(registrationId);
    setBanner(null);
    try {
      const res = await acceptStudentWaitlistOfferApi(token, registrationId);
      setBanner({type: 'success', text: res.message});
      await Promise.all([loadRegistrations(), loadProfileSummary()]);
    } catch (err) {
      setBanner({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Unable to accept waitlist seat offer.',
      });
    } finally {
      setAcceptingOfferId(null);
    }
  };

  const handleRegisterForEvent = async (
    e?: FormEvent,
    options?: {joinWaitlist?: boolean}
  ) => {
    e?.preventDefault();
    if (!detailEvent) return;
    setRegistering(true);
    setBanner(null);
    setModalNotice(null);
    try {
      const res = await registerForEventApi(
        token,
        detailEvent._id,
        motivationNote.trim(),
        options
      );
      if (res.registrationNotice) {
        setModalNotice(res.registrationNotice);
      }
      setBanner({type: 'success', text: res.message});
      await Promise.all([loadDiscoverEvents(), loadProfileSummary(), loadRegistrations()]);
      setDetailEvent((prev) =>
        prev
          ? {
              ...prev,
              registrationNotice: res.registrationNotice || prev.registrationNotice,
              myRegistration: {
                _id: prev.myRegistration?._id || 'pending',
                status: res.waitlisted ? 'waitlisted' : 'pending',
                registeredAt: new Date().toISOString(),
              },
            }
          : null
      );
    } catch (err) {
      const typedErr = err as Error & {
        code?: string;
        registrationNotice?: RegistrationNotice;
      };
      const notice =
        typedErr.registrationNotice ||
        buildClientRegistrationNotice({
          code:
            typedErr.code === 'EVENT_FULL'
              ? 'EVENT_FULL'
              : typedErr.code === 'OVERFLOW_BUFFER_FULL'
                ? 'WAITLIST_FULL'
                : typedErr.code === 'APPLICATIONS_CLOSED'
                  ? 'APPLICATIONS_CLOSED'
                  : typedErr.code === 'APPLICATIONS_NOT_OPEN'
                    ? 'APPLICATIONS_NOT_OPEN'
                    : typedErr.code === 'NOT_ELIGIBLE'
                      ? 'NOT_ELIGIBLE'
                      : 'DUPLICATE',
          eventTitle: detailEvent.title,
          ngoName: detailEvent.ngo?.organizationName,
          customMessage: typedErr.message,
        });
      setModalNotice(notice);
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Registration submission failed.',
      });
    } finally {
      setRegistering(false);
    }
  };

  const handleCancelRegistration = async (e: FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelling(true);
    setBanner(null);
    try {
      const res = await cancelStudentRegistrationApi(
        token,
        cancelTarget._id,
        cancelReason.trim()
      );
      setBanner({type: 'success', text: res.message});
      setCancelTarget(null);
      setCancelReason('');
      await Promise.all([loadRegistrations(), loadProfileSummary()]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to cancel registration.',
      });
    } finally {
      setCancelling(false);
    }
  };

  const handleTaskStatusChange = async (
    task: StudentTaskItemDto,
    nextStatus: TaskStatus,
    note?: string
  ) => {
    setTaskUpdatingId(task._id);
    setBanner(null);
    try {
      const res = await updateStudentTaskStatusApi(token, task._id, {
        status: nextStatus,
        ...(note !== undefined ? {completionNote: note} : {}),
      });
      setBanner({type: 'success', text: res.message});
      setTaskCompleteTarget(null);
      setCompletionNote('');
      await Promise.all([loadTasks(), loadProfileSummary()]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update task.',
      });
    } finally {
      setTaskUpdatingId(null);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    setBanner(null);
    try {
      const skillsArray = editSkills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload: Parameters<typeof updateStudentProfileApi>[1] = {
        phone: editPhone.trim(),
        department: editDepartment.trim(),
        yearOfStudy: editYear.trim(),
        skills: skillsArray,
        bio: editBio.trim(),
      };
      if (editGradMonth && editGradYear) {
        payload.graduationMonth = Number(editGradMonth);
        payload.graduationYear = Number(editGradYear);
      }
      const res = await updateStudentProfileApi(token, payload);
      setProfile(res.profile);
      setEditGradMonth(
        res.profile.graduationMonth ? String(res.profile.graduationMonth) : ''
      );
      setEditGradYear(
        res.profile.graduationYear ? String(res.profile.graduationYear) : ''
      );
      setEditSkills((res.profile.skills || []).join(', '));
      setBanner({type: 'success', text: res.message});
      await refreshSession();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save profile.',
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const handleCancelProfileEdit = () => {
    if (!profile) return;
    setEditPhone(profile.phone || '');
    setEditDepartment(profile.department || '');
    setEditYear(profile.yearOfStudy || '');
    setEditGradMonth(profile.graduationMonth ? String(profile.graduationMonth) : '');
    setEditGradYear(profile.graduationYear ? String(profile.graduationYear) : '');
    setEditSkills((profile.skills || []).join(', '));
    setEditBio(profile.bio || '');
    setBanner(null);
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === section);
  const studentAvatarUrl =
    profile?.profileImage?.thumbnailUrl ||
    profile?.profileImage?.url ||
    user.profileImage?.thumbnailUrl ||
    user.profileImage?.url ||
    null;
  const studentInitials = (profile?.fullName || user.email || 'S')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start overflow-x-hidden">
      {/* Mobile Workspace Bar */}
      <div className="w-full lg:hidden bg-surface border border-border-subtle rounded-xl px-4 py-3 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs text-ink-secondary">Student Portal</div>
          <div className="text-sm font-semibold text-ink-primary truncate">
            {activeNav?.label}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen((prev) => !prev)}
          aria-expanded={mobileNavOpen}
          aria-label="Toggle student navigation"
          className="px-3 py-2 min-h-[44px] text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg text-ink-primary inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          Menu
        </button>
      </div>

      {/* Responsive Sidebar */}
      <aside
        className={`${
          mobileNavOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 shrink-0 bg-surface border border-border-subtle rounded-xl p-4 space-y-5`}
      >
        <div className="pb-4 border-b border-border-subtle flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-full border border-border-subtle bg-surface-muted overflow-hidden flex items-center justify-center shrink-0">
            {studentAvatarUrl ? (
              <img
                src={studentAvatarUrl}
                alt={profile?.fullName || 'Student avatar'}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="text-xs font-semibold text-ink-secondary">
                {studentInitials}
              </span>
            )}
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs text-ink-secondary">Student Volunteer</div>
            <div className="text-sm font-semibold text-ink-primary truncate">
              {profile?.fullName || user.email}
            </div>
            <div className="text-xs font-mono text-ink-secondary tabular-nums truncate">
              {user.uniquePlatformId || user.email}
            </div>
          </div>
        </div>

        <nav className="space-y-1" aria-label="Student portal navigation">
          {NAV_ITEMS.map((item) => {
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

        <div className="pt-4 border-t border-border-subtle flex items-baseline justify-between">
          <span className="text-xs text-ink-secondary">Verified Balance</span>
          <span className="text-base font-semibold font-mono tabular-nums text-sage">
            {stats?.totalCredits ?? profile?.totalCredits ?? 0} pts
          </span>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 w-full space-y-6">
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

        {section !== 'compliance' && (
          <ComplianceBanner
            token={token}
            role="student"
            refreshKey={complianceRefreshKey}
            onOpenCompletePage={() => setSection('compliance')}
          />
        )}

        {profileCompletion && !profileCompletion.isComplete && (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-amber-950 uppercase tracking-wide">
                Action Required: Complete Your Volunteering Interests &amp; Availability
              </p>
              <p className="text-xs text-amber-900">
                {profileCompletion.missingSectorSelection
                  ? 'Select 1 to 4 volunteering sectors to receive matched opportunities and apply to events or programmes.'
                  : profileCompletion.missingTeachingPreferences
                    ? 'Complete your Education teaching preferences (subjects, class groups, experience, and languages) to finish setup.'
                    : 'Declare your weekly volunteering availability before applying to ongoing programmes.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCompletionModalOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800 cursor-pointer whitespace-nowrap"
              >
                Complete Now
              </button>
              <button
                type="button"
                onClick={() => setSection('interests')}
                className="px-3 py-2 rounded-lg border border-amber-400 text-amber-950 text-xs font-medium hover:bg-amber-100 cursor-pointer whitespace-nowrap"
              >
                Open Preferences
              </button>
            </div>
          </div>
        )}

        {section === 'compliance' && (
          <ComplianceCompletionPage
            token={token}
            role="student"
            onUpdated={() => setComplianceRefreshKey((k) => k + 1)}
          />
        )}

        {/* OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-ink-primary">
                  Welcome back, {profile?.fullName || 'Volunteer'}
                </h1>
                <p className="text-sm text-ink-secondary mt-1">
                  {profile
                    ? `${profile.institution} · ${profile.department} · ${profile.yearOfStudy}`
                    : 'Verified volunteer workspace'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSection('discover')}
                className="px-4 py-2.5 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Browse Events
              </button>
            </div>

            {profileError && (
              <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
                {profileError}
              </div>
            )}

            {profileLoading ? (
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
                  <div className="text-xs text-ink-secondary">Credit Balance</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-sage mt-1">
                    {stats?.totalCredits ?? 0}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Verified Hours</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-ink-primary mt-1">
                    {stats?.totalHoursServed ?? 0}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Approved Events</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-ink-primary mt-1">
                    {stats?.approvedRegistrations ?? 0}
                  </div>
                </div>
                <div className="bg-surface border border-border-subtle rounded-xl p-5">
                  <div className="text-xs text-ink-secondary">Completed Tasks</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums text-ink-primary mt-1">
                    {stats?.completedTasks ?? 0}
                  </div>
                </div>
              </div>
            )}

            {profile && (
              <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-border-subtle">
                  <div>
                    <h2 className="text-base font-semibold text-ink-primary">
                      Volunteer Profile Summary
                    </h2>
                    <div className="text-xs text-ink-secondary mt-1">
                      Roll No. {profile.studentRollNumber} · Contact {profile.phone}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('profile')}
                    className="text-xs font-medium text-sage hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                  >
                    Edit Profile
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="text-xs text-ink-secondary">Skills</div>
                    <div className="text-ink-primary mt-1">
                      {profile.skills?.length
                        ? profile.skills.join(' · ')
                        : 'No skills added yet'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-ink-secondary">Bio</div>
                    <div className="text-ink-primary mt-1">
                      {profile.bio || 'No bio provided yet.'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="grid lg:grid-cols-2 gap-6">
              <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink-primary">
                    Recent Registrations
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('registrations')}
                    className="text-xs font-medium text-sage hover:underline cursor-pointer"
                  >
                    View all
                  </button>
                </div>
                {registrations.length === 0 ? (
                  <p className="text-sm text-ink-secondary">
                    You have not applied to any volunteer events yet.
                  </p>
                ) : (
                  <div className="divide-y divide-border-subtle">
                    {registrations.slice(0, 4).map((reg) => (
                      <div key={reg._id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-ink-primary truncate">
                            {reg.event?.title || 'Event'}
                          </div>
                          <div className="text-xs text-ink-secondary">
                            {reg.event?.ngo?.organizationName || 'NGO'} ·{' '}
                            {formatDateShort(reg.event?.startDate)}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-medium whitespace-nowrap ${statusTextTone(
                            reg.status
                          )}`}
                        >
                          {formatLabel(reg.status)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink-primary">
                    Assigned Tasks
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('tasks')}
                    className="text-xs font-medium text-sage hover:underline cursor-pointer"
                  >
                    Manage tasks
                  </button>
                </div>
                {tasks.length === 0 ? (
                  <p className="text-sm text-ink-secondary">
                    Tasks appear here once an NGO approves your registration and allocates work.
                  </p>
                ) : (
                  <div className="divide-y divide-border-subtle">
                    {tasks.slice(0, 4).map((t) => (
                      <div key={t._id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-ink-primary truncate">
                            {t.title}
                          </div>
                          <div className="text-xs text-ink-secondary">
                            {t.event?.title || 'Event'} · {formatLabel(t.priority)} priority
                          </div>
                        </div>
                        <span
                          className={`text-xs font-medium whitespace-nowrap ${statusTextTone(
                            t.status
                          )}`}
                        >
                          {formatLabel(t.status)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* DISCOVER EVENTS */}
        {section === 'discover' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">Discover Events</h1>
              <p className="text-sm text-ink-secondary mt-1">
                Search published volunteering opportunities and submit applications to verified NGOs.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setEventsPage(1);
                void loadDiscoverEvents();
              }}
              className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4"
            >
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="ev-q" className="block text-xs text-ink-secondary mb-1">
                    Keyword
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-2.5" />
                    <input
                      id="ev-q"
                      type="text"
                      value={searchQ}
                      onChange={(e) => {
                        setSearchQ(e.target.value);
                        setEventsPage(1);
                      }}
                      placeholder="Title, cause, city..."
                      className="w-full pl-9 pr-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="ev-cat" className="block text-xs text-ink-secondary mb-1">
                    Category
                  </label>
                  <input
                    id="ev-cat"
                    type="text"
                    value={filterCategory}
                    onChange={(e) => {
                      setFilterCategory(e.target.value);
                      setEventsPage(1);
                    }}
                    placeholder="e.g. Environment, Education"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>

                <div>
                  <label htmlFor="ev-loc" className="block text-xs text-ink-secondary mb-1">
                    Location
                  </label>
                  <input
                    id="ev-loc"
                    type="text"
                    value={filterLocation}
                    onChange={(e) => {
                      setFilterLocation(e.target.value);
                      setEventsPage(1);
                    }}
                    placeholder="City or district"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>

                <div>
                  <label htmlFor="ev-skill" className="block text-xs text-ink-secondary mb-1">
                    Required Skill
                  </label>
                  <input
                    id="ev-skill"
                    type="text"
                    value={filterSkill}
                    onChange={(e) => {
                      setFilterSkill(e.target.value);
                      setEventsPage(1);
                    }}
                    placeholder="e.g. First Aid, Teaching"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-border-subtle">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-lg">
                    {(
                      [
                        {value: '', label: 'All Modes'},
                        {value: 'false', label: 'On-Site'},
                        {value: 'true', label: 'Remote'},
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => {
                          setFilterRemote(opt.value);
                          setEventsPage(1);
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          filterRemote === opt.value
                            ? 'bg-surface text-ink-primary shadow-sm'
                            : 'text-ink-secondary hover:text-ink-primary'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-ink-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={filterOpenOnly}
                      onChange={(e) => {
                        setFilterOpenOnly(e.target.checked);
                        setEventsPage(1);
                      }}
                      className="rounded border-border-subtle text-sage focus:ring-sage"
                    />
                    Open spots only
                  </label>

                  <div className="flex items-center gap-2">
                    <label htmlFor="ev-sort" className="text-xs text-ink-secondary">
                      Sort
                    </label>
                    <select
                      id="ev-sort"
                      value={filterSort}
                      onChange={(e) => {
                        setFilterSort(e.target.value as 'startDate' | 'credits' | 'newest');
                        setEventsPage(1);
                      }}
                      className="px-2.5 py-1.5 text-xs bg-canvas border border-border-subtle rounded-lg"
                    >
                      <option value="startDate">Soonest Start Date</option>
                      <option value="credits">Highest Credits</option>
                      <option value="newest">Newly Posted</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQ('');
                      setFilterCategory('');
                      setFilterLocation('');
                      setFilterSkill('');
                      setFilterRemote('');
                      setFilterOpenOnly(false);
                      setFilterSort('startDate');
                      setEventsPage(1);
                    }}
                    className="px-3 py-2 text-xs font-medium text-ink-secondary hover:text-ink-primary cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Reset Filters
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Search
                  </button>
                </div>
              </div>
            </form>

            {eventsError && (
              <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
                {eventsError}
              </div>
            )}

            {eventsLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((k) => (
                  <div
                    key={k}
                    className="h-32 rounded-xl border border-border-subtle bg-surface animate-pulse"
                  />
                ))}
              </div>
            ) : events.length === 0 ? (
              <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center space-y-3">
                <p className="text-sm text-ink-secondary">
                  No volunteering events match your current filters.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQ('');
                    setFilterCategory('');
                    setFilterLocation('');
                    setFilterSkill('');
                    setFilterRemote('');
                    setFilterOpenOnly(false);
                    setEventsPage(1);
                  }}
                  className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer"
                >
                  Show All Published Events
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {events.map((ev) => (
                  <article
                    key={ev._id}
                    className="bg-surface border border-border-subtle rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5"
                  >
                    <div className="space-y-2 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                        <span>{ev.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.ngo?.organizationName || 'Verified NGO'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" />
                          {ev.location} ({ev.isRemote ? 'Remote' : 'On-site'})
                        </span>
                        {ev.applicantCategoryLabel && (
                          <span
                            className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                              ev.applicantCategory === 'students_only'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : ev.applicantCategory === 'non_students_only'
                                  ? 'bg-violet-50 text-violet-800 border-violet-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {ev.applicantCategoryLabel}
                          </span>
                        )}
                      </div>

                      {ev.myEligibility && !ev.myEligibility.eligible && (
                        <div className="text-[11px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1 inline-block">
                          Ineligible: {ev.myEligibility.reason}
                        </div>
                      )}

                      <h3 className="text-lg font-semibold text-ink-primary">
                        {ev.title}
                      </h3>

                      <p className="text-sm text-ink-secondary line-clamp-2 max-w-3xl">
                        {ev.description}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-secondary pt-1 font-mono tabular-nums">
                        <span>Opens {formatDateShort(ev.applicationOpenAt || ev.publishedAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Closes{' '}
                          {formatDateShort(
                            ev.extendedApplicationCloseAt ||
                              ev.originalApplicationCloseAt ||
                              ev.applicationCloseAt ||
                              ev.registrationDeadline
                          )}
                          {ev.extendedApplicationCloseAt ? ' (ext.)' : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Event {formatDateShort(ev.startDate)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {ev.spotsRemaining} of {ev.maxVolunteers} spots open
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-sage font-medium">
                          {ev.creditAwardMode === 'per_hour'
                            ? `${ev.creditsOffered} pts/hr (cap ${ev.maxCreditsPerEvent})`
                            : `${ev.creditsOffered} pts/event`}
                        </span>
                      </div>

                      {ev.requiredSkills.length > 0 && (
                        <div className="text-xs text-ink-secondary">
                          Skills: {ev.requiredSkills.join(' · ')}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2 shrink-0">
                      {ev.myRegistration && (
                        <span
                          className={`text-xs font-medium ${statusTextTone(
                            ev.myRegistration.status
                          )}`}
                        >
                          Application: {formatLabel(ev.myRegistration.status)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void openEventDetail(ev._id)}
                        className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          ev.myEligibility && !ev.myEligibility.eligible && !ev.myRegistration
                            ? 'bg-surface-muted text-ink-secondary border border-border-subtle hover:bg-canvas'
                            : 'text-white bg-sage hover:bg-sage-hover'
                        }`}
                      >
                        {ev.myRegistration
                          ? 'View Details'
                          : ev.myEligibility && !ev.myEligibility.eligible
                            ? 'View Details (Not Eligible)'
                            : 'View & Apply'}
                      </button>
                    </div>
                  </article>
                ))}

                {eventsPagination && eventsPagination.totalPages > 1 && (
                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-ink-secondary font-mono tabular-nums">
                      Page {eventsPagination.page} of {eventsPagination.totalPages} ·{' '}
                      {eventsPagination.total} total events
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={eventsPage <= 1}
                        onClick={() => setEventsPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 text-xs border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={eventsPage >= eventsPagination.totalPages}
                        onClick={() => setEventsPage((p) => p + 1)}
                        className="px-3 py-1.5 text-xs border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* MY REGISTRATIONS */}
        {section === 'registrations' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-ink-primary">
                  My Registrations
                </h1>
                <p className="text-sm text-ink-secondary mt-1">
                  Track pending approvals, accepted spots, NGO feedback, and cancellations.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-muted rounded-lg">
                {(
                  [
                    {value: '', label: 'All'},
                    {value: 'pending', label: 'Pending'},
                    {value: 'waitlisted', label: 'Waitlisted'},
                    {value: 'approved', label: 'Approved'},
                    {value: 'rejected', label: 'Rejected'},
                    {value: 'cancelled', label: 'Cancelled'},
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.label}
                    type="button"
                    onClick={() => {
                      setRegStatusFilter(tab.value);
                      setRegPage(1);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      regStatusFilter === tab.value
                        ? 'bg-surface text-ink-primary shadow-sm'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {regError && (
              <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
                {regError}
              </div>
            )}

            {regLoading ? (
              <div className="h-44 rounded-xl border border-border-subtle bg-surface animate-pulse" />
            ) : registrations.length === 0 ? (
              <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center space-y-3">
                <p className="text-sm text-ink-secondary">
                  No registrations found for this filter.
                </p>
                <button
                  type="button"
                  onClick={() => setSection('discover')}
                  className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer"
                >
                  Discover Events
                </button>
              </div>
            ) : (
              <div className="bg-surface border border-border-subtle rounded-xl divide-y divide-border-subtle">
                {registrations.map((reg) => {
                  const canCancel =
                    (reg.status === 'pending' ||
                      reg.status === 'waitlisted' ||
                      reg.status === 'approved') &&
                    reg.event?.status !== 'completed' &&
                    reg.event?.status !== 'cancelled' &&
                    reg.attendance?.status !== 'present';
                  const hasActiveOffer =
                    reg.status === 'waitlisted' &&
                    Boolean(reg.seatOfferExpiresAt) &&
                    new Date(reg.seatOfferExpiresAt as string).getTime() >= Date.now();
                  const offerExpired =
                    reg.status === 'waitlisted' &&
                    Boolean(reg.seatOfferExpiresAt) &&
                    new Date(reg.seatOfferExpiresAt as string).getTime() < Date.now();

                  return (
                    <div key={reg._id} className="p-5 space-y-2">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                          <span className={`font-semibold ${statusTextTone(reg.status)}`}>
                            {formatLabel(reg.status)}
                          </span>
                          {reg.status === 'waitlisted' && reg.waitlistPosition != null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[#92400E]">
                                Position #{reg.waitlistPosition}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{reg.event?.ngo?.organizationName || 'NGO'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Applied {formatDateShort(reg.registeredAt)}
                          </span>
                        </div>
                        <div className="text-base font-semibold text-ink-primary">
                          {reg.event?.title || 'Event'}
                        </div>
                        <div className="text-xs text-ink-secondary font-mono tabular-nums">
                          {reg.event
                            ? `${formatDateTime(reg.event.startDate)} · ${reg.event.location} · Event ${formatLabel(reg.event.status)}`
                            : 'Event details unavailable'}
                        </div>
                        {hasActiveOffer && reg.seatOfferExpiresAt && (
                          <div className="text-xs text-[#166534] font-medium">
                            Seat offer available — respond before{' '}
                            {formatDateTime(reg.seatOfferExpiresAt)}.
                          </div>
                        )}
                        {offerExpired && (
                          <div className="text-xs text-[#92400E]">
                            Previous seat offer expired. Wait for the next available opening.
                          </div>
                        )}
                        {reg.rejectionReason && (
                          <div className="text-xs text-[#991B1B]">
                            NGO Rejection Reason: {reg.rejectionReason}
                          </div>
                        )}
                        {reg.cancellationReason && (
                          <div className="text-xs text-ink-secondary">
                            Cancellation Note: {reg.cancellationReason}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        {reg.attendance && (
                          <div className="text-right text-xs font-mono tabular-nums">
                            <div className={statusTextTone(reg.attendance.status)}>
                              Attendance: {formatLabel(reg.attendance.status)} (
                              {reg.attendance.verificationStatus === 'verified'
                                ? 'Verified'
                                : 'Marked · Unverified'}
                              )
                            </div>
                            <div className="text-ink-secondary">
                              {reg.attendance.hoursServed}{' '}
                              {reg.attendance.verificationStatus === 'verified'
                                ? 'verified hrs'
                                : 'unverified hrs'}{' '}
                              · {reg.netCreditsEarned} pts
                            </div>
                          </div>
                        )}
                        {hasActiveOffer && (
                          <button
                            type="button"
                            disabled={acceptingOfferId === reg._id}
                            onClick={() => void handleAcceptWaitlistOffer(reg._id)}
                            className="px-3 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {acceptingOfferId === reg._id
                              ? 'Accepting...'
                              : 'Accept Seat Offer'}
                          </button>
                        )}
                        {(reg.status === 'approved' || reg.status === 'cancelled') &&
                          reg.event?._id && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const eid = reg.event!._id;
                                  void downloadStudentEventIcsApi(token, eid)
                                    .then((res) =>
                                      triggerCertificateBlobDownload(res.blob, res.filename)
                                    )
                                    .catch((err) =>
                                      setBanner({
                                        type: 'error',
                                        text:
                                          err instanceof Error
                                            ? err.message
                                            : 'ICS download failed.',
                                      })
                                    );
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-border-subtle bg-canvas hover:bg-surface-muted whitespace-nowrap cursor-pointer"
                              >
                                <Calendar className="w-3 h-3" />
                                .ics
                              </button>
                              {reg.event.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const eid = reg.event!._id;
                                    void fetchStudentEventCalendarLinksApi(token, eid)
                                      .then((res) => {
                                        if (
                                          res.googleCalendarUrl &&
                                          /^https:\/\//i.test(res.googleCalendarUrl)
                                        ) {
                                          window.open(
                                            res.googleCalendarUrl,
                                            '_blank',
                                            'noopener,noreferrer'
                                          );
                                        }
                                      })
                                      .catch((err) =>
                                        setBanner({
                                          type: 'error',
                                          text:
                                            err instanceof Error
                                              ? err.message
                                              : 'Calendar link unavailable.',
                                        })
                                      );
                                  }}
                                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] hover:bg-[#DCFCE7] whitespace-nowrap cursor-pointer"
                                >
                                  Google Cal
                                </button>
                              )}
                            </div>
                          )}
                        {reg.status === 'approved' &&
                          reg.event?.status === 'completed' &&
                          reg.event?._id && (
                            <button
                              type="button"
                              onClick={() =>
                                setFeedbackTarget({
                                  eventId: reg.event!._id,
                                  title: reg.event!.title,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#FDE68A] bg-[#FEFCE8] text-[#854D0E] hover:bg-[#FEF9C3] whitespace-nowrap cursor-pointer"
                            >
                              <Star className="w-3 h-3" />
                              Feedback
                            </button>
                          )}
                        {canCancel && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelTarget(reg);
                              setCancelReason('');
                            }}
                            className="px-3 py-2 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Cancel Application
                          </button>
                        )}
                      </div>
                    </div>
                    {reg.event?._id && (
                      <StudentEventRecruitmentCard
                        token={token}
                        eventId={reg.event._id}
                        onBanner={setBanner}
                      />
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

        {/* MY TASKS */}
        {section === 'tasks' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-ink-primary">My Tasks</h1>
                <p className="text-sm text-ink-secondary mt-1">
                  Update task execution progress and notify event coordinators upon completion.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-lg">
                {(
                  [
                    {value: '', label: 'All'},
                    {value: 'assigned', label: 'Assigned'},
                    {value: 'in_progress', label: 'In Progress'},
                    {value: 'completed', label: 'Completed'},
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.label}
                    type="button"
                    onClick={() => {
                      setTaskStatusFilter(tab.value);
                      setTaskPage(1);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      taskStatusFilter === tab.value
                        ? 'bg-surface text-ink-primary shadow-sm'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {tasksError && (
              <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
                {tasksError}
              </div>
            )}

            {tasksLoading ? (
              <div className="h-44 rounded-xl border border-border-subtle bg-surface animate-pulse" />
            ) : tasks.length === 0 ? (
              <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
                No tasks found for this filter.
              </div>
            ) : (
              <div className="bg-surface border border-border-subtle rounded-xl divide-y divide-border-subtle">
                {tasks.map((task) => {
                  const eventCancelled = task.event?.status === 'cancelled';
                  const busy = taskUpdatingId === task._id;
                  const proofRequired = Boolean(task.proofConfig?.required);
                  const isHighlighted = highlightTaskId === task._id;
                  return (
                    <div
                      key={task._id}
                      id={`student-task-${task._id}`}
                      className={`p-5 transition-colors ${
                        isHighlighted ? 'bg-[#F0F7F2] ring-1 ring-inset ring-sage/40' : ''
                      }`}
                    >
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                            <span className={`font-semibold ${statusTextTone(task.status)}`}>
                              {formatLabel(task.status)}
                            </span>
                            <TaskProofStatusBadge
                              status={task.proofStatus}
                              required={proofRequired}
                            />
                            <span aria-hidden="true">·</span>
                            <span>{formatLabel(task.priority)} Priority</span>
                            <span aria-hidden="true">·</span>
                            <span>{task.event?.title || 'Event'}</span>
                            {task.dueDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  Due {formatDateShort(task.dueDate)}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="text-base font-semibold text-ink-primary">
                            {task.title}
                          </div>
                          {task.description && (
                            <p className="text-sm text-ink-secondary">{task.description}</p>
                          )}
                          {task.completionNote && (
                            <p className="text-xs text-ink-secondary">
                              Completion note: {task.completionNote}
                            </p>
                          )}
                        </div>

                        {!eventCancelled && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {task.status === 'assigned' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleTaskStatusChange(task, 'in_progress')}
                                className="px-3 py-2 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                Start Task
                              </button>
                            )}
                            {!proofRequired &&
                              (task.status !== 'completed' ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setTaskCompleteTarget(task);
                                    setCompletionNote(task.completionNote || '');
                                  }}
                                  className="px-3 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                                >
                                  Mark Completed
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleTaskStatusChange(task, 'in_progress')}
                                  className="px-3 py-2 text-xs font-medium text-ink-secondary bg-surface-muted border border-border-subtle rounded-lg hover:text-ink-primary whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                                >
                                  Reopen
                                </button>
                              ))}
                          </div>
                        )}
                      </div>

                      {proofRequired && (
                        <StudentTaskProofPanel
                          token={token}
                          task={task}
                          eventCancelled={eventCancelled}
                          onSubmitted={(updatedTask, message) => {
                            setTasks((prev) =>
                              prev.map((item) =>
                                item._id === updatedTask._id
                                  ? {...updatedTask, event: item.event}
                                  : item
                              )
                            );
                            setBanner({type: 'success', text: message});
                            void loadProfileSummary();
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {taskPagination && taskPagination.totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                <span>
                  Page {taskPagination.page} of {taskPagination.totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={taskPage <= 1}
                    onClick={() => setTaskPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={taskPage >= taskPagination.totalPages}
                    onClick={() => setTaskPage((p) => p + 1)}
                    className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ATTENDANCE HISTORY */}
        {section === 'attendance' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">
                Attendance & Verified Hours
              </h1>
              <p className="text-sm text-ink-secondary mt-1">
                Credits are awarded once an NGO coordinator verifies your attendance record.
              </p>
            </div>

            {attError && (
              <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
                {attError}
              </div>
            )}

            {attLoading ? (
              <div className="h-44 rounded-xl border border-border-subtle bg-surface animate-pulse" />
            ) : attendance.length === 0 ? (
              <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
                No attendance records have been logged yet.
              </div>
            ) : (
              <div className="bg-surface border border-border-subtle rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border-subtle text-xs text-ink-secondary bg-surface-muted/60">
                      <th className="py-3 px-4 font-medium">Event</th>
                      <th className="py-3 px-4 font-medium">Status</th>
                      <th className="py-3 px-4 font-medium">Verification</th>
                      <th className="py-3 px-4 font-medium text-right">Hours</th>
                      <th className="py-3 px-4 font-medium text-right">Net Credits</th>
                      <th className="py-3 px-4 font-medium">Marked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {attendance.map((row) => (
                      <tr key={row._id} className="hover:bg-surface-muted/40">
                        <td className="py-3 px-4">
                          <div className="font-medium text-ink-primary">
                            {row.event?.title || 'Event'}
                          </div>
                          {row.verificationNotes && (
                            <div className="text-xs text-ink-secondary">
                              {row.verificationNotes}
                            </div>
                          )}
                        </td>
                        <td className={`py-3 px-4 font-medium ${statusTextTone(row.status)}`}>
                          {formatLabel(row.status)}
                        </td>
                        <td
                          className={`py-3 px-4 font-medium ${statusTextTone(
                            row.verificationStatus
                          )}`}
                        >
                          {formatLabel(row.verificationStatus)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          <span>{row.hoursServed}</span>
                          {row.status === 'present' &&
                            row.verificationStatus !== 'verified' && (
                              <span className="block text-[10px] font-sans text-[#92400E]">
                                Unverified
                              </span>
                            )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-sage font-medium">
                          {row.netCreditsEarned}
                        </td>
                        <td className="py-3 px-4 text-xs text-ink-secondary font-mono tabular-nums whitespace-nowrap">
                          {formatDateShort(row.markedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {attPagination && attPagination.totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                <span>
                  Page {attPagination.page} of {attPagination.totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={attPage <= 1}
                    onClick={() => setAttPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={attPage >= attPagination.totalPages}
                    onClick={() => setAttPage((p) => p + 1)}
                    className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* CREDITS & LEDGER */}
        {section === 'credits' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">
                Credits & Transaction Ledger
              </h1>
              <p className="text-sm text-ink-secondary mt-1">
                Append-only volunteer credit ledger reconciled directly with verified event attendance.
              </p>
            </div>

            {creditsError && (
              <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
                {creditsError}
              </div>
            )}

            {creditsLoading ? (
              <div className="h-44 rounded-xl border border-border-subtle bg-surface animate-pulse" />
            ) : creditsData ? (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-surface border border-border-subtle rounded-xl p-5">
                    <div className="text-xs text-ink-secondary">Current Balance</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-sage mt-1">
                      {creditsData.summary.totalCredits}
                    </div>
                  </div>
                  <div className="bg-surface border border-border-subtle rounded-xl p-5">
                    <div className="text-xs text-ink-secondary">Total Earned</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-ink-primary mt-1">
                      {creditsData.summary.totalEarned +
                        creditsData.summary.totalBonus +
                        creditsData.summary.totalAdjustment}
                    </div>
                  </div>
                  <div className="bg-surface border border-border-subtle rounded-xl p-5">
                    <div className="text-xs text-ink-secondary">Reversed Credits</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-[#991B1B] mt-1">
                      {creditsData.summary.totalReversed}
                    </div>
                  </div>
                  <div className="bg-surface border border-border-subtle rounded-xl p-5">
                    <div className="text-xs text-ink-secondary">Ledger Entries</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-ink-primary mt-1">
                      {creditsData.summary.transactionCount}
                    </div>
                  </div>
                </div>

                {creditsData.transactions.length === 0 ? (
                  <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center text-sm text-ink-secondary">
                    No credit transactions recorded yet. Complete verified volunteer hours to earn credits.
                  </div>
                ) : (
                  <div className="bg-surface border border-border-subtle rounded-xl overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border-subtle text-xs text-ink-secondary bg-surface-muted/60">
                          <th className="py-3 px-4 font-medium">Date</th>
                          <th className="py-3 px-4 font-medium">Event</th>
                          <th className="py-3 px-4 font-medium">Type</th>
                          <th className="py-3 px-4 font-medium">Rule & Reason</th>
                          <th className="py-3 px-4 font-medium text-right">Credits</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {creditsData.transactions.map((tx) => (
                          <tr key={tx._id} className="hover:bg-surface-muted/40">
                            <td className="py-3 px-4 text-xs text-ink-secondary font-mono tabular-nums whitespace-nowrap">
                              {formatDateShort(tx.createdAt)}
                            </td>
                            <td className="py-3 px-4 font-medium text-ink-primary">
                              {tx.event?.title || 'Event'}
                            </td>
                            <td
                              className={`py-3 px-4 font-medium ${statusTextTone(tx.type)}`}
                            >
                              {formatLabel(tx.type)}
                            </td>
                            <td className="py-3 px-4 text-xs text-ink-secondary">
                              <div className="text-ink-primary">{tx.reason}</div>
                              <div className="font-mono mt-0.5">{tx.ruleApplied}</div>
                            </td>
                            <td
                              className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                                tx.credits >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'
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

                {creditsData.pagination.totalPages > 1 && (
                  <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                    <span>
                      Page {creditsData.pagination.page} of{' '}
                      {creditsData.pagination.totalPages}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={creditsPage <= 1}
                        onClick={() => setCreditsPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={creditsPage >= creditsData.pagination.totalPages}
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

        {/* RECOMMENDED EVENTS */}
        {section === 'recommended' && (
          <div className="space-y-6 min-w-0">
            <RecommendedEventsSection
              token={token}
              onOpenEventDetail={(eventId) => void openEventDetail(eventId)}
              onBanner={setBanner}
              onSessionExpired={() => void refreshSession()}
            />
            <StudentNearbyOpportunitiesCard
              token={token}
              onOpenEventDetail={(eventId) => void openEventDetail(eventId)}
            />
          </div>
        )}

        {/* EVENT INVITATIONS */}
        {section === 'invitations' && (
          <StudentInvitationsSection
            token={token}
            highlightInvitationId={highlightInvitationId}
            onOpenEventDetail={(eventId) => void openEventDetail(eventId)}
            onBanner={setBanner}
            onSessionExpired={() => void refreshSession()}
          />
        )}

        {/* INTEREST MANAGEMENT */}
        {section === 'interests' && (
          <InterestManagementSection
            token={token}
            onBanner={setBanner}
            onSessionExpired={() => void refreshSession()}
          />
        )}

        {/* NOTIFICATIONS & PREFERENCES */}
        {section === 'notifications' && (
          <div className="space-y-6 min-w-0">
            <NotificationCenterPanel
              token={token}
              role="student"
              showNearbyControls
              onNavigate={(deepLink) => {
                try {
                  const parsed = new URL(deepLink, window.location.origin);
                  const tab = parsed.searchParams.get('tab');
                  const evId = parsed.searchParams.get('eventId');
                  if (tab === 'feedback') {
                    setSection('history');
                  } else if (tab) {
                    setSection(tab as StudentSection);
                  }
                  if (evId && (!tab || tab === 'discover' || tab === 'registrations')) {
                    void openEventDetail(evId);
                  }
                } catch {
                  // Ignore malformed links
                }
              }}
            />
            <NotificationPreferencesSection
              token={token}
              onBanner={setBanner}
              onSessionExpired={() => void refreshSession()}
            />
          </div>
        )}

        {/* ENGAGEMENT HISTORY */}
        {section === 'history' && (
          <EngagementHistorySection
            token={token}
            onNavigateTab={(tab) => setSection(tab)}
            onSessionExpired={() => void refreshSession()}
          />
        )}

        {/* MY ANALYTICS */}
        {section === 'analytics' && (
          <div className="space-y-6 min-w-0">
            <StudentAnalyticsSection token={token} />
            <StudentEffectivenessCard token={token} />
          </div>
        )}

        {/* MY PORTFOLIO */}
        {section === 'portfolio' && <StudentPortfolioSection token={token} />}

        {/* ONGOING COMMUNITY DEVELOPMENT PROGRAMMES */}
        {section === 'programmes' && (
          <StudentProgrammesPanel
            token={token}
            onOpenInterests={() => setSection('interests')}
          />
        )}

        {/* QR ATTENDANCE CHECK-IN */}
        {section === 'qr' && (
          <StudentQrCheckInSection token={token} initialQrCode={initialQrCode || undefined} />
        )}

        {/* MY CERTIFICATES */}
        {section === 'certificates' && (
          <StudentCertificatesSection
            token={token}
            onVerifyCertificate={onVerifyCertificate}
            onSessionExpired={() => void refreshSession()}
          />
        )}

        {/* MY PROFILE */}
        {section === 'profile' && (
          <div className="space-y-6 max-w-4xl min-w-0">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">My Profile</h1>
              <p className="text-sm text-ink-secondary mt-1">
                Manage your profile photo, contact details, academic information, and volunteer
                skills. Verified identity records remain locked and protected.
              </p>
            </div>

            {profile && (
              <div className="rounded-xl border border-border-subtle bg-surface p-5 flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
                <div className="h-16 w-16 rounded-full border border-border-subtle bg-surface-muted overflow-hidden flex items-center justify-center shrink-0">
                  {studentAvatarUrl ? (
                    <img
                      src={studentAvatarUrl}
                      alt={profile.fullName}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-lg font-semibold text-ink-secondary">
                      {studentInitials}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-ink-primary truncate">
                      {profile.fullName}
                    </h2>
                    <span className="rounded-md border border-border-subtle bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-primary">
                      Student Volunteer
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
                    {profile.institution} · Roll No. {profile.studentRollNumber}
                  </p>
                </div>
              </div>
            )}

            <StudentProfileEnhancements
              token={token}
              initialAvatarUrl={studentAvatarUrl}
              onAvatarChanged={() => {
                void loadProfileSummary();
                void refreshSession();
              }}
            />

            {profile && (
              <form
                onSubmit={(e) => void handleSaveProfile(e)}
                className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5"
              >
                <div className="pb-4 border-b border-border-subtle grid sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <div className="text-ink-secondary">Verified Full Name (Read-only)</div>
                    <div className="text-sm font-medium text-ink-primary mt-0.5">
                      {profile.fullName}
                    </div>
                  </div>
                  <div>
                    <div className="text-ink-secondary">
                      Institution &amp; Roll No. (Read-only)
                    </div>
                    <div className="text-sm font-medium text-ink-primary mt-0.5">
                      {profile.institution} ({profile.studentRollNumber})
                    </div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="sp-phone"
                      className="block text-xs font-medium text-ink-primary mb-1"
                    >
                      Phone Number
                    </label>
                    <input
                      id="sp-phone"
                      type="text"
                      required
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="sp-year"
                      className="block text-xs font-medium text-ink-primary mb-1"
                    >
                      Year of Study
                    </label>
                    <input
                      id="sp-year"
                      type="text"
                      required
                      value={editYear}
                      onChange={(e) => setEditYear(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-canvas/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-ink-primary">
                        Graduation Timeline &amp; Education Classification
                      </div>
                      <p className="text-[11px] text-ink-secondary">
                        Classification is computed automatically by the platform: you remain a student through your full graduation month.
                      </p>
                    </div>
                    {(() => {
                      const meta = getEducationClassificationMeta(profile.educationClassification);
                      return (
                        <span className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${meta.className}`}>
                          {meta.label}
                        </span>
                      );
                    })()}
                  </div>
                  {profile.missingGraduationInfo && (
                    <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Please add your Graduation Month and Year below to complete your profile. Your Platform ID and volunteering history remain preserved.
                    </div>
                  )}
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="sp-grad-month" className="block text-xs font-medium text-ink-primary mb-1">
                        Graduation Month
                      </label>
                      <select
                        id="sp-grad-month"
                        value={editGradMonth}
                        onChange={(e) => setEditGradMonth(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                      >
                        <option value="">Select month</option>
                        {MONTH_NAMES.map((m, idx) => (
                          <option key={m} value={String(idx + 1)}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sp-grad-year" className="block text-xs font-medium text-ink-primary mb-1">
                        Graduation Year
                      </label>
                      <select
                        id="sp-grad-year"
                        value={editGradYear}
                        onChange={(e) => setEditGradYear(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-surface border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                      >
                        <option value="">Select year</option>
                        {buildGraduationYearOptions().map((y) => (
                          <option key={y} value={String(y)}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="sp-dept"
                    className="block text-xs font-medium text-ink-primary mb-1"
                  >
                    Department / Program
                  </label>
                  <input
                    id="sp-dept"
                    type="text"
                    required
                    value={editDepartment}
                    onChange={(e) => setEditDepartment(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>

                <div>
                  <label
                    htmlFor="sp-skills"
                    className="block text-xs font-medium text-ink-primary mb-1"
                  >
                    Skills (comma-separated, up to 20)
                  </label>
                  <input
                    id="sp-skills"
                    type="text"
                    value={editSkills}
                    onChange={(e) => setEditSkills(e.target.value)}
                    placeholder="First Aid, Teaching, Data Entry, Logistics"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>

                <div>
                  <label
                    htmlFor="sp-bio"
                    className="block text-xs font-medium text-ink-primary mb-1"
                  >
                    Volunteer Bio (max 600 characters)
                  </label>
                  <textarea
                    id="sp-bio"
                    rows={4}
                    maxLength={600}
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                  <button
                    type="button"
                    disabled={profileSaving}
                    onClick={handleCancelProfileEdit}
                    className="px-4 py-2.5 text-sm font-medium text-ink-primary bg-canvas border border-border-subtle rounded-lg hover:bg-surface-muted transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={profileSaving}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {profileSaving ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {/* EVENT DETAIL & REGISTRATION MODAL */}
      {(detailEvent || detailLoading) && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Event details"
        >
          <div className="bg-surface border border-border-subtle rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            {detailLoading || !detailEvent ? (
              <div className="h-40 animate-pulse bg-surface-muted rounded-lg" />
            ) : (
              <>
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-border-subtle">
                  <div>
                    <div className="text-xs text-ink-secondary">
                      {detailEvent.category} ·{' '}
                      {detailEvent.ngo?.organizationName || 'Verified NGO'}
                    </div>
                    <h2 className="text-xl font-semibold text-ink-primary mt-1">
                      {detailEvent.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailEvent(null)}
                    aria-label="Close modal"
                    className="p-1.5 text-ink-secondary hover:text-ink-primary cursor-pointer"
                  >
                    <XCircle className="w-5 h-5" />
                  </button>
                </div>

                <p className="text-sm text-ink-primary whitespace-pre-line">
                  {detailEvent.description}
                </p>

                {detailEvent.ngo?.missionStatement && (
                  <div className="p-4 bg-surface-muted rounded-lg text-xs text-ink-secondary space-y-1">
                    <div className="font-medium text-ink-primary">
                      About {detailEvent.ngo.organizationName}
                    </div>
                    <p>{detailEvent.ngo.missionStatement}</p>
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3 text-xs font-mono tabular-nums bg-canvas border border-border-subtle rounded-lg p-4">
                  <div>
                    <span className="text-ink-secondary">Apps Open: </span>
                    <span className="text-ink-primary">
                      {formatDateTime(detailEvent.applicationOpenAt || detailEvent.publishedAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Original Close: </span>
                    <span className="text-ink-primary">
                      {formatDateTime(
                        detailEvent.originalApplicationCloseAt ||
                          detailEvent.applicationCloseAt ||
                          detailEvent.registrationDeadline
                      )}
                    </span>
                  </div>
                  {detailEvent.extendedApplicationCloseAt && (
                    <div>
                      <span className="text-ink-secondary">Extended Close: </span>
                      <span className="text-amber-800 font-medium">
                        {formatDateTime(detailEvent.extendedApplicationCloseAt)}
                      </span>
                    </div>
                  )}
                  <div>
                    <span className="text-ink-secondary">
                      Event Starts ({detailEvent.eventTimezone || 'Asia/Kolkata'}):{' '}
                    </span>
                    <span className="text-ink-primary">
                      {formatDateTime(detailEvent.startDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Event Ends: </span>
                    <span className="text-ink-primary">
                      {formatDateTime(detailEvent.endDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Capacity: </span>
                    <span className="text-ink-primary">
                      {detailEvent.registeredCount}/{detailEvent.maxVolunteers} approved (
                      {detailEvent.spotsRemaining} left)
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Location: </span>
                    <span className="text-ink-primary">
                      {detailEvent.location} ({detailEvent.isRemote ? 'Remote' : 'On-site'})
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-secondary">Credits: </span>
                    <span className="text-sage font-medium">
                      {detailEvent.creditAwardMode === 'per_hour'
                        ? `${detailEvent.creditsOffered}/hr (max ${detailEvent.maxCreditsPerEvent})`
                        : `${detailEvent.creditsOffered} flat`}
                    </span>
                  </div>
                </div>

                {detailEvent.requiredSkills.length > 0 && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-medium text-ink-primary">Required skills: </span>
                    {detailEvent.requiredSkills.join(' · ')}
                  </div>
                )}

                {detailEvent.sector && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-medium text-ink-primary">Volunteering Sector: </span>
                    {formatEventSectorDisplay(detailEvent.sector, detailEvent.sectorOtherDescription)}
                  </div>
                )}

                {detailEvent.applicantCategoryLabel && (
                  <div className="text-xs text-ink-secondary flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink-primary">Who can apply:</span>
                    <span
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                        detailEvent.applicantCategory === 'students_only'
                          ? 'bg-sky-50 text-sky-800 border-sky-200'
                          : detailEvent.applicantCategory === 'non_students_only'
                            ? 'bg-violet-50 text-violet-800 border-violet-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {detailEvent.applicantCategoryLabel}
                    </span>
                    {detailEvent.myEligibility && (
                      <span
                        className={`text-[11px] font-medium ${
                          detailEvent.myEligibility.eligible
                            ? 'text-emerald-800'
                            : 'text-amber-900'
                        }`}
                      >
                        {detailEvent.myEligibility.eligible
                          ? 'You are eligible to apply.'
                          : detailEvent.myEligibility.reason}
                      </span>
                    )}
                  </div>
                )}

                {modalNotice ? (
                  <div className="space-y-3">
                    <RegistrationNoticeCard
                      notice={modalNotice}
                      joiningWaitlist={registering}
                      onJoinWaitlist={
                        modalNotice.code === 'WAITLIST_AVAILABLE'
                          ? () => void handleRegisterForEvent(undefined, {joinWaitlist: true})
                          : undefined
                      }
                      onExplore={() => {
                        setModalNotice(null);
                        setDetailEvent(null);
                        setSection(
                          modalNotice.exploreLink.includes('my-events')
                            ? 'registrations'
                            : modalNotice.exploreLink.includes('profile')
                              ? 'profile'
                              : 'discover'
                        );
                      }}
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setModalNotice(null);
                          setDetailEvent(null);
                        }}
                        className="px-4 py-2 text-xs font-medium text-ink-secondary border border-border-subtle rounded-lg cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                ) : detailEvent.myRegistration && detailEvent.myRegistration.status !== 'cancelled' ? (
                  <div className="space-y-3">
                    <RegistrationNoticeCard
                      notice={
                        detailEvent.registrationNotice ||
                        buildClientRegistrationNotice({
                          code:
                            detailEvent.myRegistration.status === 'waitlisted'
                              ? 'WAITLISTED'
                              : 'DUPLICATE',
                          eventTitle: detailEvent.title,
                          ngoName: detailEvent.ngo?.organizationName,
                        })
                      }
                      compact
                    />
                    {detailEvent.myRegistration.rejectionReason && (
                      <div className="text-xs text-[#991B1B] px-1">
                        Reason: {detailEvent.myRegistration.rejectionReason}
                      </div>
                    )}
                  </div>
                ) : detailEvent.myEligibility && !detailEvent.myEligibility.eligible ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-2">
                    <div className="text-xs font-semibold text-amber-900">
                      Not Eligible to Apply
                    </div>
                    <p className="text-xs text-amber-900/90 leading-relaxed">
                      {detailEvent.myEligibility.reason}
                    </p>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setModalNotice(null);
                          setDetailEvent(null);
                        }}
                        className="px-4 py-2 text-xs font-medium text-ink-secondary bg-surface border border-border-subtle rounded-lg cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                ) : detailEvent.status !== 'published' ||
                  detailEvent.spotsRemaining <= 0 ||
                  new Date(
                    detailEvent.extendedApplicationCloseAt ||
                      detailEvent.applicationCloseAt ||
                      detailEvent.registrationDeadline
                  ).getTime() < Date.now() ? (
                  (() => {
                    const isClosedByDeadline =
                      detailEvent.status !== 'published' ||
                      new Date(
                        detailEvent.extendedApplicationCloseAt ||
                          detailEvent.applicationCloseAt ||
                          detailEvent.registrationDeadline
                      ).getTime() < Date.now();
                    const notice =
                      detailEvent.registrationNotice ||
                      buildClientRegistrationNotice({
                        code:
                          detailEvent.status === 'cancelled'
                            ? 'EVENT_CANCELLED'
                            : isClosedByDeadline
                              ? 'APPLICATIONS_CLOSED'
                              : detailEvent.waitlistAvailable
                                ? 'WAITLIST_AVAILABLE'
                                : 'EVENT_FULL',
                        eventTitle: detailEvent.title,
                        ngoName: detailEvent.ngo?.organizationName,
                      });
                    return (
                      <RegistrationNoticeCard
                        notice={notice}
                        joiningWaitlist={registering}
                        onJoinWaitlist={
                          notice.code === 'WAITLIST_AVAILABLE'
                            ? () => void handleRegisterForEvent(undefined, {joinWaitlist: true})
                            : undefined
                        }
                        onExplore={() => {
                          setDetailEvent(null);
                          setSection('discover');
                        }}
                      />
                    );
                  })()
                ) : (
                  <form onSubmit={(e) => void handleRegisterForEvent(e)} className="space-y-3">
                    <div>
                      <label
                        htmlFor="reg-note"
                        className="block text-xs font-medium text-ink-primary mb-1"
                      >
                        Motivation / Relevant Experience (optional)
                      </label>
                      <textarea
                        id="reg-note"
                        rows={3}
                        maxLength={500}
                        value={motivationNote}
                        onChange={(e) => setMotivationNote(e.target.value)}
                        placeholder="Briefly share why you want to join and any relevant experience."
                        className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setModalNotice(null);
                          setDetailEvent(null);
                        }}
                        className="px-4 py-2 text-xs font-medium text-ink-secondary border border-border-subtle rounded-lg cursor-pointer"
                      >
                        Close
                      </button>
                      <button
                        type="submit"
                        disabled={registering}
                        className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                      >
                        {registering ? 'Submitting...' : 'Submit Application'}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* CANCEL REGISTRATION CONFIRMATION DIALOG */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm registration cancellation"
        >
          <form
            onSubmit={(e) => void handleCancelRegistration(e)}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">
              Cancel Registration
            </h2>
            <p className="text-sm text-ink-secondary">
              Withdraw your application for{' '}
              <span className="font-medium text-ink-primary">
                {cancelTarget.event?.title || 'this event'}
              </span>
              ?{' '}
              {cancelTarget.status === 'approved'
                ? 'Your approved volunteer seat will be released immediately.'
                : ''}
            </p>
            <div>
              <label
                htmlFor="stu-cancel-reason"
                className="block text-xs font-medium text-ink-primary mb-1"
              >
                Cancellation Reason (optional)
              </label>
              <textarea
                id="stu-cancel-reason"
                rows={3}
                maxLength={500}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Schedule conflict or personal reason..."
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Keep Registration
              </button>
              <button
                type="submit"
                disabled={cancelling}
                className="px-4 py-2 text-xs font-medium text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] disabled:opacity-50 cursor-pointer"
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* COMPLETE TASK DIALOG */}
      {taskCompleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Complete task"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleTaskStatusChange(
                taskCompleteTarget,
                'completed',
                completionNote.trim()
              );
            }}
            className="bg-surface border border-border-subtle rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-lg font-semibold text-ink-primary">
              Complete Task
            </h2>
            <p className="text-sm text-ink-secondary">
              Mark <span className="font-medium text-ink-primary">{taskCompleteTarget.title}</span> as completed and notify the organizing NGO.
            </p>
            <div>
              <label
                htmlFor="task-complete-note"
                className="block text-xs font-medium text-ink-primary mb-1"
              >
                Completion Note (optional)
              </label>
              <textarea
                id="task-complete-note"
                rows={3}
                maxLength={500}
                value={completionNote}
                onChange={(e) => setCompletionNote(e.target.value)}
                placeholder="Summary of work completed..."
                className="w-full px-3 py-2 text-sm bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTaskCompleteTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-border-subtle rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={taskUpdatingId === taskCompleteTarget._id}
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
              >
                {taskUpdatingId === taskCompleteTarget._id ? 'Saving...' : 'Mark Completed'}
              </button>
            </div>
          </form>
        </div>
      )}

      {feedbackTarget && (
        <StudentFeedbackModal
          token={token}
          eventId={feedbackTarget.eventId}
          eventTitle={feedbackTarget.title}
          onClose={() => setFeedbackTarget(null)}
          onSubmitted={(text) => setBanner({type: 'success', text})}
        />
      )}

      <ProfileCompletionModal
        token={token}
        isOpen={completionModalOpen}
        initialCompletion={profileCompletion}
        educationClassificationLabel={
          profile?.educationClassification
            ? getEducationClassificationMeta(profile.educationClassification).label
            : null
        }
        onClose={() => setCompletionModalOpen(false)}
        onCompleted={(nextCompletion) => {
          setProfileCompletion(nextCompletion);
          setCompletionModalOpen(false);
          setBanner({
            type: 'success',
            text: 'Your volunteering interests and weekly availability have been saved! Recommendations are updated.',
          });
          void loadProfileSummary();
          if (section === 'discover') void loadDiscoverEvents();
        }}
      />
    </div>
  );
}
