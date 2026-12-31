import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  GraduationCap,
  Play,
  RefreshCw,
  Search,
  Tags,
  XCircle,
} from 'lucide-react';
import {
  fetchAdminClassificationsApi,
  fetchAdminSmartRecruitmentAnalyticsApi,
  reviewAdminClassificationApi,
  runAdminGraduationJobApi,
  updateAdminEventSectorApi,
  type AdminClassificationItemDto,
  type AdminSmartRecruitmentAnalyticsDto,
} from '../services/api';
import {
  VOLUNTEERING_SECTORS,
  getEducationClassificationMeta,
} from '../utils/volunteeringSectors';
import {
  DAY_SHORT_LABELS,
  VOLUNTEER_FREQUENCY_LABELS,
  type ProgrammeDayOfWeek,
  type VolunteerFrequency,
} from '../utils/volunteerAvailability';

interface AdminSmartRecruitmentPanelProps {
  token: string | null;
  onSessionExpired?: () => void;
}

export const AdminSmartRecruitmentPanel: React.FC<AdminSmartRecruitmentPanelProps> = ({
  token,
  onSessionExpired,
}) => {
  const [subTab, setSubTab] = useState<'analytics' | 'classifications' | 'sectors'>('analytics');
  const [analytics, setAnalytics] = useState<AdminSmartRecruitmentAnalyticsDto | null>(null);
  const [analyticsSearch, setAnalyticsSearch] = useState('');
  const [analyticsLoading, setAnalyticsLoading] = useState(true);

  const [classItems, setClassItems] = useState<AdminClassificationItemDto[]>([]);
  const [classCounts, setClassCounts] = useState({
    total: 0,
    student: 0,
    graduate: 0,
    pending_graduation_info: 0,
    pendingReview: 0,
  });
  const [classSearch, setClassSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [reviewFilter, setReviewFilter] = useState('');
  const [classLoading, setClassLoading] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [jobBusy, setJobBusy] = useState(false);
  const [sectorDrafts, setSectorDrafts] = useState<Record<string, {sector: string; other: string}>>({});
  const [notice, setNotice] = useState<{type: 'success' | 'error'; text: string} | null>(null);

  const loadAnalytics = useCallback(async () => {
    setAnalyticsLoading(true);
    try {
      const res = await fetchAdminSmartRecruitmentAnalyticsApi(token, analyticsSearch);
      setAnalytics(res);
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load smart recruitment analytics.',
      });
    } finally {
      setAnalyticsLoading(false);
    }
  }, [token, analyticsSearch, onSessionExpired]);

  const loadClassifications = useCallback(async () => {
    setClassLoading(true);
    try {
      const res = await fetchAdminClassificationsApi(token, {
        search: classSearch,
        classification: classFilter,
        reviewStatus: reviewFilter,
        limit: 40,
      });
      setClassItems(res.items);
      setClassCounts(res.counts);
    } catch (err) {
      if ((err as {status?: number})?.status === 401) onSessionExpired?.();
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load student classifications.',
      });
    } finally {
      setClassLoading(false);
    }
  }, [token, classSearch, classFilter, reviewFilter, onSessionExpired]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    if (subTab === 'classifications') {
      void loadClassifications();
    }
  }, [subTab, loadClassifications]);

  const handleRunJob = async (dryRun: boolean) => {
    setJobBusy(true);
    setNotice(null);
    try {
      const res = await runAdminGraduationJobApi(token, dryRun);
      const sum = res.summary || {};
      setNotice({
        type: 'success',
        text: dryRun
          ? `Dry run complete: ${String(sum.scannedCount ?? 0)} scanned, ${String(sum.updatedCount ?? 0)} would change.`
          : res.acquired
            ? `Graduation classification job ran: ${String(sum.scannedCount ?? 0)} scanned, ${String(sum.updatedCount ?? 0)} updated.`
            : `Skipped (${res.skippedReason || 'lease held'}).`,
      });
      await Promise.all([loadAnalytics(), loadClassifications()]);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to run graduation classification job.',
      });
    } finally {
      setJobBusy(false);
    }
  };

  const handleReviewDecision = async (userId: string, decision: 'approved' | 'rejected') => {
    setBusyId(userId);
    setNotice(null);
    try {
      const res = await reviewAdminClassificationApi(token, userId, {decision});
      setNotice({type: 'success', text: res.message});
      await Promise.all([loadClassifications(), loadAnalytics()]);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save review decision.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleAssignEventSector = async (eventId: string) => {
    const draft = sectorDrafts[eventId];
    if (!draft?.sector) {
      setNotice({type: 'error', text: 'Select a Volunteering Sector first.'});
      return;
    }
    setBusyId(eventId);
    setNotice(null);
    try {
      const res = await updateAdminEventSectorApi(token, eventId, {
        sector: draft.sector,
        sectorOtherDescription: draft.sector === 'Other' ? draft.other : undefined,
        notifyMatchingStudents: true,
      });
      setNotice({type: 'success', text: res.message});
      await loadAnalytics();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to assign event sector.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const maxInterestCount = Math.max(
    1,
    ...(analytics?.interestDistribution.map((x) => x.count) || [1])
  );
  const maxEventSectorCount = Math.max(
    1,
    ...(analytics?.eventSectorDistribution.map((x) => x.count) || [1])
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink-primary">
            Smart Recruitment, Sectors &amp; Graduation Classifications
          </h2>
          <p className="text-xs text-ink-secondary mt-0.5">
            Timezone-safe graduation transitions, volunteering sector distribution, and interest-based alert monitoring. Private documents are never exposed here.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={jobBusy}
            onClick={() => void handleRunJob(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-muted disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Dry Run Job
          </button>
          <button
            type="button"
            disabled={jobBusy}
            onClick={() => void handleRunJob(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sage px-3 py-1.5 text-xs font-semibold text-white hover:bg-sage-hover disabled:opacity-60 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            {jobBusy ? 'Running...' : 'Run Classification Job'}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-border-subtle pb-2">
        {(
          [
            {id: 'analytics', label: 'Analytics & Delivery', icon: BarChart3},
            {
              id: 'classifications',
              label: `Graduation Classifications (${analytics?.classifications.pendingReview ?? classCounts.pendingReview} review)`,
              icon: GraduationCap,
            },
            {
              id: 'sectors',
              label: `Missing Sectors (${analytics?.missingSectorEventsCount ?? 0})`,
              icon: Tags,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                subTab === tab.id
                  ? 'bg-sage text-white'
                  : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {subTab === 'analytics' && (
        <div className="space-y-5">
          {analyticsLoading && !analytics ? (
            <div className="h-48 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ) : analytics ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="rounded-xl border border-border-subtle bg-surface p-4">
                  <div className="text-[11px] font-medium text-ink-secondary">Active Students</div>
                  <div className="text-2xl font-semibold text-sky-800 mt-1 tabular-nums">
                    {analytics.classifications.student}
                  </div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-surface p-4">
                  <div className="text-[11px] font-medium text-ink-secondary">Graduated / Non-Student</div>
                  <div className="text-2xl font-semibold text-purple-800 mt-1 tabular-nums">
                    {analytics.classifications.graduate}
                  </div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-surface p-4">
                  <div className="text-[11px] font-medium text-ink-secondary">Pending Grad Info</div>
                  <div className="text-2xl font-semibold text-amber-800 mt-1 tabular-nums">
                    {analytics.classifications.pending_graduation_info}
                  </div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-surface p-4">
                  <div className="text-[11px] font-medium text-ink-secondary">Full Events</div>
                  <div className="text-2xl font-semibold text-ink-primary mt-1 tabular-nums">
                    {analytics.fullEventsCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-surface p-4">
                  <div className="text-[11px] font-medium text-ink-secondary">Closed Events</div>
                  <div className="text-2xl font-semibold text-ink-primary mt-1 tabular-nums">
                    {analytics.closedEventsCount}
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink-primary">
                      Student Interest Distribution
                    </h3>
                    <span className="text-[11px] text-ink-secondary">
                      {analytics.studentsWithInterests} selected · {analytics.studentsWithNoInterests} none
                    </span>
                  </div>
                  <div className="space-y-2">
                    {analytics.interestDistribution.map((row) => (
                      <div key={row.sector} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-ink-primary font-medium">{row.sector}</span>
                          <span className="text-ink-secondary tabular-nums">{row.count}</span>
                        </div>
                        <div className="h-2 rounded-full bg-surface-muted overflow-hidden">
                          <div
                            className="h-full bg-sage rounded-full transition-all"
                            style={{width: `${Math.round((row.count / maxInterestCount) * 100)}%`}}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink-primary">
                      Event Sector Distribution
                    </h3>
                    <span className="text-[11px] text-amber-800">
                      {analytics.missingSectorEventsCount} missing sector
                    </span>
                  </div>
                  <div className="space-y-2">
                    {analytics.eventSectorDistribution.map((row) => (
                      <div key={row.sector} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-ink-primary font-medium">{row.sector}</span>
                          <span className="text-ink-secondary tabular-nums">{row.count}</span>
                        </div>
                        <div className="h-2 rounded-full bg-surface-muted overflow-hidden">
                          <div
                            className="h-full bg-[#3A6B8C] rounded-full transition-all"
                            style={{width: `${Math.round((row.count / maxEventSectorCount) * 100)}%`}}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-2.5">
                  <h3 className="text-sm font-semibold text-ink-primary">
                    Interest-Based Notification Summary
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                      <div className="text-ink-secondary">Matched Students</div>
                      <div className="text-lg font-semibold text-ink-primary tabular-nums">
                        {analytics.interestMatchingSummary.totalMatched}
                      </div>
                    </div>
                    <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                      <div className="text-ink-secondary">Alerts Dispatched</div>
                      <div className="text-lg font-semibold text-emerald-800 tabular-nums">
                        {analytics.interestMatchingSummary.totalNotified}
                      </div>
                    </div>
                    <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                      <div className="text-ink-secondary">Opt-Outs Respected</div>
                      <div className="text-lg font-semibold text-ink-primary tabular-nums">
                        {analytics.interestMatchingSummary.totalSkippedOptOut}
                      </div>
                    </div>
                    <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                      <div className="text-ink-secondary">Duplicates Prevented</div>
                      <div className="text-lg font-semibold text-ink-primary tabular-nums">
                        {analytics.interestMatchingSummary.totalSkippedDuplicate}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-2.5">
                  <h3 className="text-sm font-semibold text-ink-primary">
                    Email Delivery Queue Health
                  </h3>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5">
                      <div className="text-emerald-900">Sent</div>
                      <div className="text-base font-semibold text-emerald-950 tabular-nums">
                        {analytics.notificationStats.sent || 0}
                      </div>
                    </div>
                    <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5">
                      <div className="text-amber-900">Pending</div>
                      <div className="text-base font-semibold text-amber-950 tabular-nums">
                        {analytics.notificationStats.pending || 0}
                      </div>
                    </div>
                    <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5">
                      <div className="text-rose-900">Failed</div>
                      <div className="text-rose-950 text-base font-semibold tabular-nums">
                        {analytics.notificationStats.failed || 0}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-ink-secondary">
                    Platform timezone: <span className="font-mono">{analytics.timezone}</span>
                    {analytics.schedulerJobState?.lastRunAt && (
                      <> · Last scheduler run: {new Date(analytics.schedulerJobState.lastRunAt).toLocaleString()}</>
                    )}
                  </div>
                </div>
              </div>

              {(analytics.educationEngagement || analytics.applicantCategoryBreakdown) && (
                <div className="grid lg:grid-cols-2 gap-4">
                  {analytics.educationEngagement && (
                    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink-primary">
                          Education-Sector Graduate Engagement
                        </h3>
                        <span className="text-[11px] text-ink-secondary">
                          Real records only
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                          <div className="text-ink-secondary">Edu Students</div>
                          <div className="text-lg font-semibold text-sky-800 tabular-nums">
                            {analytics.educationEngagement.interestedStudents}
                          </div>
                        </div>
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                          <div className="text-ink-secondary">Edu Graduates</div>
                          <div className="text-lg font-semibold text-violet-800 tabular-nums">
                            {analytics.educationEngagement.interestedGraduates}
                          </div>
                        </div>
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                          <div className="text-ink-secondary">Edu Alerts Sent</div>
                          <div className="text-lg font-semibold text-emerald-800 tabular-nums">
                            {analytics.educationEngagement.notificationsSent}
                          </div>
                          <div className="text-[10px] text-ink-secondary">
                            {analytics.educationEngagement.graduateNotificationsSent} to graduates
                          </div>
                        </div>
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                          <div className="text-ink-secondary">Delivered / Failed</div>
                          <div className="text-base font-semibold text-ink-primary tabular-nums">
                            {analytics.educationEngagement.notificationsDelivered} / {analytics.educationEngagement.notificationsFailed}
                          </div>
                        </div>
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                          <div className="text-ink-secondary">Edu Applications</div>
                          <div className="text-base font-semibold text-ink-primary tabular-nums">
                            {analytics.educationEngagement.educationStudentApplications} stu · {analytics.educationEngagement.educationGraduateApplications} grad
                          </div>
                        </div>
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3">
                          <div className="text-ink-secondary">Attended (All)</div>
                          <div className="text-base font-semibold text-ink-primary tabular-nums">
                            {analytics.educationEngagement.attendedStudentCount} stu · {analytics.educationEngagement.attendedGraduateCount} grad
                          </div>
                        </div>
                      </div>
                      <div className="text-[11px] text-ink-secondary flex flex-wrap gap-x-4 gap-y-1">
                        <span>Total applications: {analytics.educationEngagement.totalStudentApplications} students · {analytics.educationEngagement.totalGraduateApplications} graduates</span>
                        <span>Completed programmes: {analytics.educationEngagement.completedProgrammes}</span>
                        <span>Verified programme hours: {analytics.educationEngagement.totalVerifiedProgrammeHours}h</span>
                      </div>
                    </div>
                  )}

                  {analytics.applicantCategoryBreakdown && (
                    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink-primary">
                          Applicant Categories &amp; Eligibility Rejections
                        </h3>
                        <span className="text-[11px] font-semibold text-amber-900">
                          {analytics.eligibilityRejections?.total ?? 0} rejections
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3 space-y-1">
                          <div className="font-semibold text-ink-primary">Events</div>
                          <div className="flex justify-between"><span>Students only</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.events.students_only}</span></div>
                          <div className="flex justify-between"><span>Non-students / Graduates</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.events.non_students_only}</span></div>
                          <div className="flex justify-between"><span>Both</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.events.both}</span></div>
                          <div className="flex justify-between text-amber-800"><span>Legacy defaulted</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.events.legacyDefaulted}</span></div>
                          <div className="flex justify-between text-rose-800 pt-1 border-t border-border-subtle"><span>Eligibility rejections</span><span className="tabular-nums font-medium">{analytics.eligibilityRejections?.events ?? 0}</span></div>
                        </div>
                        <div className="rounded-lg bg-canvas border border-border-subtle p-3 space-y-1">
                          <div className="font-semibold text-ink-primary">Programmes</div>
                          <div className="flex justify-between"><span>Students only</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.programmes.students_only}</span></div>
                          <div className="flex justify-between"><span>Non-students / Graduates</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.programmes.non_students_only}</span></div>
                          <div className="flex justify-between"><span>Both</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.programmes.both}</span></div>
                          <div className="flex justify-between text-amber-800"><span>Legacy defaulted</span><span className="tabular-nums font-medium">{analytics.applicantCategoryBreakdown.programmes.legacyDefaulted}</span></div>
                          <div className="flex justify-between text-rose-800 pt-1 border-t border-border-subtle"><span>Eligibility rejections</span><span className="tabular-nums font-medium">{analytics.eligibilityRejections?.programmes ?? 0}</span></div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(analytics.profileCompletionGaps ||
                analytics.availabilityDistribution ||
                analytics.ngoWeeklyScheduleStats ||
                analytics.programmeMatchRates ||
                analytics.programmeAttendanceTrends ||
                analytics.sectorInterestsByClassification) && (
                <div className="space-y-4">
                  <div className="grid lg:grid-cols-2 gap-4">
                    {analytics.profileCompletionGaps && (
                      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-ink-primary">
                            Profile Completion Gaps
                          </h3>
                          <span className="text-[11px] text-ink-secondary">
                            {analytics.profileCompletionGaps.totalProfilesEvaluated} evaluated
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5">
                            <div className="text-emerald-900">Complete</div>
                            <div className="text-lg font-semibold text-emerald-950 tabular-nums">
                              {analytics.profileCompletionGaps.completeProfiles}
                            </div>
                          </div>
                          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5">
                            <div className="text-amber-900">No Sectors</div>
                            <div className="text-lg font-semibold text-amber-950 tabular-nums">
                              {analytics.profileCompletionGaps.incompleteSectors}
                            </div>
                          </div>
                          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5">
                            <div className="text-amber-900">No Edu Prefs</div>
                            <div className="text-lg font-semibold text-amber-950 tabular-nums">
                              {analytics.profileCompletionGaps.incompleteTeachingPreferences}
                            </div>
                          </div>
                          <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5">
                            <div className="text-rose-900">No Availability</div>
                            <div className="text-lg font-semibold text-rose-950 tabular-nums">
                              {analytics.profileCompletionGaps.incompleteAvailability}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {analytics.programmeMatchRates && (
                      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-ink-primary">
                            Programme Match Rates &amp; Confirmations
                          </h3>
                          <span className="text-[11px] text-ink-secondary">
                            Advisory matching
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5">
                            <div className="text-emerald-900">Full Match</div>
                            <div className="text-lg font-semibold text-emerald-950 tabular-nums">
                              {analytics.programmeMatchRates.full}
                            </div>
                          </div>
                          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5">
                            <div className="text-amber-900">Partial</div>
                            <div className="text-lg font-semibold text-amber-950 tabular-nums">
                              {analytics.programmeMatchRates.partial}
                            </div>
                          </div>
                          <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5">
                            <div className="text-rose-900">Conflict</div>
                            <div className="text-lg font-semibold text-rose-950 tabular-nums">
                              {analytics.programmeMatchRates.none}
                            </div>
                          </div>
                          <div className="rounded-lg bg-canvas border border-border-subtle p-2.5">
                            <div className="text-ink-secondary">Missing Avail.</div>
                            <div className="text-lg font-semibold text-ink-primary tabular-nums">
                              {analytics.programmeMatchRates.availability_missing}
                            </div>
                          </div>
                        </div>
                        <div className="text-[11px] text-ink-secondary flex flex-wrap gap-x-4 gap-y-1">
                          <span>Awaiting confirmation: <strong className="text-amber-900">{analytics.programmeMatchRates.assignmentPendingConfirmation}</strong></span>
                          <span>Confirmed: <strong className="text-emerald-800">{analytics.programmeMatchRates.assignmentAccepted}</strong></span>
                          <span>Declined: <strong className="text-rose-800">{analytics.programmeMatchRates.assignmentDeclined}</strong></span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid lg:grid-cols-2 gap-4">
                    {analytics.availabilityDistribution && (
                      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-ink-primary">
                            Volunteer Weekly Availability
                          </h3>
                          <span className="text-[11px] text-ink-secondary">
                            {analytics.availabilityDistribution.declaredCount} declared · {analytics.availabilityDistribution.undeclaredCount} undeclared
                          </span>
                        </div>
                        <div className="grid grid-cols-7 gap-1.5 text-center text-[11px]">
                          {analytics.availabilityDistribution.byDay.map((d) => {
                            const maxDay = Math.max(
                              1,
                              ...analytics.availabilityDistribution!.byDay.map((x) => x.count)
                            );
                            const pct = Math.round((d.count / maxDay) * 100);
                            return (
                              <div key={d.day} className="space-y-1">
                                <div className="h-14 rounded bg-surface-muted flex items-end overflow-hidden">
                                  <div
                                    className="w-full bg-sage rounded-t transition-all"
                                    style={{height: `${d.count > 0 ? Math.max(12, pct) : 0}%`}}
                                  />
                                </div>
                                <div className="font-semibold text-ink-primary tabular-nums">{d.count}</div>
                                <div className="text-[10px] text-ink-secondary">
                                  {DAY_SHORT_LABELS[d.day as ProgrammeDayOfWeek] || d.day.slice(0, 3)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        {analytics.availabilityDistribution.byFrequency.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
                            {analytics.availabilityDistribution.byFrequency.map((f) => (
                              <span
                                key={f.frequency}
                                className="px-2 py-0.5 rounded border border-border-subtle bg-canvas text-ink-secondary tabular-nums"
                              >
                                {VOLUNTEER_FREQUENCY_LABELS[f.frequency as VolunteerFrequency] || f.frequency}:{' '}
                                <strong className="text-ink-primary">{f.count}</strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {analytics.programmeAttendanceTrends && (
                      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-ink-primary">
                            Programme Session &amp; Attendance Trends
                          </h3>
                          <span className="text-[11px] text-ink-secondary">
                            {analytics.programmeAttendanceTrends.totalSessions} total sessions
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5">
                            <div className="text-emerald-900">Completed</div>
                            <div className="text-lg font-semibold text-emerald-950 tabular-nums">
                              {analytics.programmeAttendanceTrends.completedSessions}
                            </div>
                          </div>
                          <div className="rounded-lg bg-canvas border border-border-subtle p-2.5">
                            <div className="text-ink-secondary">Scheduled</div>
                            <div className="text-lg font-semibold text-ink-primary tabular-nums">
                              {analytics.programmeAttendanceTrends.scheduledSessions}
                            </div>
                          </div>
                          <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5">
                            <div className="text-rose-900">Cancelled</div>
                            <div className="text-lg font-semibold text-rose-950 tabular-nums">
                              {analytics.programmeAttendanceTrends.cancelledSessions}
                            </div>
                          </div>
                          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5">
                            <div className="text-amber-900">Absences</div>
                            <div className="text-lg font-semibold text-amber-950 tabular-nums">
                              {analytics.programmeAttendanceTrends.totalAbsencesReported}
                            </div>
                          </div>
                        </div>
                        <div className="text-[11px] text-ink-secondary flex flex-wrap gap-x-4 gap-y-1">
                          <span>QR check-ins: <strong className="text-ink-primary">{analytics.programmeAttendanceTrends.totalCheckIns}</strong></span>
                          <span>Confirmed: <strong className="text-emerald-800">{analytics.programmeAttendanceTrends.confirmedCheckIns}</strong></span>
                          <span>Verified hours: <strong className="text-ink-primary">{analytics.programmeAttendanceTrends.verifiedHoursFromCheckIns}h</strong></span>
                        </div>
                      </div>
                    )}
                  </div>

                  {analytics.ngoWeeklyScheduleStats && (
                    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink-primary">
                          NGO Weekly Programme Schedules
                        </h3>
                        <div className="text-[11px] text-ink-secondary flex flex-wrap gap-x-3 gap-y-1">
                          <span>Total: <strong>{analytics.ngoWeeklyScheduleStats.totalProgrammes}</strong></span>
                          <span>Custom per-day: <strong>{analytics.ngoWeeklyScheduleStats.customPerDaySchedules}</strong></span>
                          <span>Legacy uniform: <strong>{analytics.ngoWeeklyScheduleStats.uniformLegacySchedules}</strong></span>
                          <span>Avg days/wk: <strong>{analytics.ngoWeeklyScheduleStats.averageDaysPerWeek}</strong></span>
                          <span>Must-attend-all: <strong>{analytics.ngoWeeklyScheduleStats.mustAttendAllCount}</strong></span>
                          <span>Day choice: <strong>{analytics.ngoWeeklyScheduleStats.allowDaySelectionCount}</strong></span>
                          <span>Flexible: <strong>{analytics.ngoWeeklyScheduleStats.acceptFlexibleCount}</strong></span>
                        </div>
                      </div>
                      {analytics.ngoWeeklyScheduleStats.programmes.length > 0 && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead className="border-b border-border-subtle text-ink-secondary">
                              <tr>
                                <th className="py-1.5 pr-3 font-medium">Programme</th>
                                <th className="py-1.5 pr-3 font-medium">Sector</th>
                                <th className="py-1.5 pr-3 font-medium">Days / Week</th>
                                <th className="py-1.5 pr-3 font-medium">Policy</th>
                                <th className="py-1.5 font-medium">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border-subtle">
                              {analytics.ngoWeeklyScheduleStats.programmes.slice(0, 12).map((p) => (
                                <tr key={p.programmeId}>
                                  <td className="py-2 pr-3 font-medium text-ink-primary">{p.name}</td>
                                  <td className="py-2 pr-3 text-ink-secondary">{p.sector}</td>
                                  <td className="py-2 pr-3 tabular-nums">{p.daysPerWeek}</td>
                                  <td className="py-2 pr-3 text-ink-secondary">
                                    {p.mustAttendAllDays ? 'All days required' : 'Flexible / day choice'}
                                  </td>
                                  <td className="py-2 text-ink-secondary capitalize">{p.status.replace(/_/g, ' ')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {analytics.sectorInterestsByClassification && (
                    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                      <h3 className="text-sm font-semibold text-ink-primary">
                        Sector Interests by Volunteer Classification
                      </h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="border-b border-border-subtle text-ink-secondary">
                            <tr>
                              <th className="py-1.5 pr-3 font-medium">Sector</th>
                              <th className="py-1.5 pr-3 font-medium text-right">Students</th>
                              <th className="py-1.5 pr-3 font-medium text-right">Graduates / Non-Students</th>
                              <th className="py-1.5 font-medium text-right">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-subtle">
                            {VOLUNTEERING_SECTORS.map((sec) => {
                              const stu = analytics.sectorInterestsByClassification?.student[sec] || 0;
                              const grad = analytics.sectorInterestsByClassification?.graduate[sec] || 0;
                              return (
                                <tr key={sec}>
                                  <td className="py-1.5 pr-3 font-medium text-ink-primary">{sec}</td>
                                  <td className="py-1.5 pr-3 text-right tabular-nums text-sky-800">{stu}</td>
                                  <td className="py-1.5 pr-3 text-right tabular-nums text-violet-800">{grad}</td>
                                  <td className="py-1.5 text-right tabular-nums font-semibold">{stu + grad}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(analytics.fullEvents.length > 0 || analytics.closedEvents.length > 0) && (
                <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink-primary">
                      Capacity-Full &amp; Deadline-Closed Events
                    </h3>
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 absolute left-2.5 top-2 text-ink-secondary" />
                      <input
                        type="text"
                        value={analyticsSearch}
                        onChange={(e) => setAnalyticsSearch(e.target.value)}
                        placeholder="Search event or NGO..."
                        className="pl-8 pr-3 py-1.5 text-xs bg-canvas border border-border-subtle rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="grid md:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="font-semibold text-ink-secondary uppercase tracking-wide text-[10px]">
                        Full Capacity ({analytics.fullEvents.length})
                      </div>
                      {analytics.fullEvents.length === 0 ? (
                        <div className="text-ink-secondary italic">None currently full.</div>
                      ) : (
                        analytics.fullEvents.slice(0, 6).map((ev) => (
                          <div key={ev.eventId} className="rounded-lg border border-border-subtle bg-canvas p-2.5">
                            <div className="font-semibold text-ink-primary">{ev.title}</div>
                            <div className="text-ink-secondary">
                              {ev.ngoName} · {ev.sectorDisplay} · {ev.registeredCount}/{ev.maxVolunteers} filled
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-semibold text-ink-secondary uppercase tracking-wide text-[10px]">
                        Registration Closed ({analytics.closedEvents.length})
                      </div>
                      {analytics.closedEvents.length === 0 ? (
                        <div className="text-ink-secondary italic">None currently closed.</div>
                      ) : (
                        analytics.closedEvents.slice(0, 6).map((ev) => (
                          <div key={ev.eventId} className="rounded-lg border border-border-subtle bg-canvas p-2.5">
                            <div className="font-semibold text-ink-primary">{ev.title}</div>
                            <div className="text-ink-secondary">
                              {ev.ngoName} · {ev.sectorDisplay} · {ev.registeredCount}/{ev.maxVolunteers}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-2.5">
                <h3 className="text-sm font-semibold text-ink-primary">
                  Recent Classification &amp; Sector Audit Trail
                </h3>
                {analytics.recentAuditHistory.length === 0 ? (
                  <p className="text-xs text-ink-secondary">No recent smart recruitment audit entries yet.</p>
                ) : (
                  <div className="divide-y divide-border-subtle max-h-64 overflow-y-auto">
                    {analytics.recentAuditHistory.map((log) => (
                      <div key={log._id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-mono font-semibold text-ink-primary">{log.action}</span>
                          <span className="text-ink-secondary ml-2">by {log.actorRole}</span>
                        </div>
                        <span className="text-[11px] text-ink-secondary">
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}

      {subTab === 'classifications' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-3.5 w-3.5 absolute left-3 top-2.5 text-ink-secondary" />
              <input
                type="text"
                value={classSearch}
                onChange={(e) => setClassSearch(e.target.value)}
                placeholder="Search Platform ID, name, or email..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-surface border border-border-subtle rounded-lg"
              />
            </div>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-surface border border-border-subtle rounded-lg"
            >
              <option value="">All Classifications</option>
              <option value="student">Currently studying</option>
              <option value="graduate">Graduated / Non-student</option>
              <option value="pending_graduation_info">Pending graduation info</option>
            </select>
            <select
              value={reviewFilter}
              onChange={(e) => setReviewFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-surface border border-border-subtle rounded-lg"
            >
              <option value="">All Review States</option>
              <option value="pending_review">Needs Review</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          <div className="text-xs text-ink-secondary flex flex-wrap gap-3">
            <span>Total: <strong>{classCounts.total}</strong></span>
            <span>Students: <strong>{classCounts.student}</strong></span>
            <span>Graduates: <strong>{classCounts.graduate}</strong></span>
            <span>Pending info: <strong>{classCounts.pending_graduation_info}</strong></span>
            <span>Pending review: <strong className="text-amber-800">{classCounts.pendingReview}</strong></span>
          </div>

          {classLoading ? (
            <div className="h-40 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ) : classItems.length === 0 ? (
            <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center text-sm text-ink-secondary">
              No student records match your filters.
            </div>
          ) : (
            <div className="rounded-xl border border-border-subtle bg-surface divide-y divide-border-subtle">
              {classItems.map((item) => {
                const meta = getEducationClassificationMeta(item.educationClassification);
                return (
                  <div key={item.userId} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-ink-primary">{item.fullName}</span>
                        <span className="font-mono text-[11px] text-ink-secondary">
                          {item.uniquePlatformId || 'No ID'}
                        </span>
                        <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${meta.className}`}>
                          {meta.label}
                        </span>
                        {item.graduationReviewStatus === 'pending_review' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border border-amber-300 bg-amber-50 text-amber-900">
                            <AlertTriangle className="h-3 w-3" />
                            Change Needs Review
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-secondary">
                        {item.email} · {item.institution} · Graduation: <strong>{item.graduationLabel}</strong>
                      </div>
                      {item.graduationChangeHistory.length > 0 && (
                        <div className="text-[11px] text-ink-secondary">
                          Latest change ({item.graduationChangeHistory[0].source}):{' '}
                          {item.graduationChangeHistory[0].previousClassification} →{' '}
                          {item.graduationChangeHistory[0].newClassification}
                        </div>
                      )}
                    </div>
                    {item.graduationReviewStatus === 'pending_review' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === item.userId}
                          onClick={() => void handleReviewDecision(item.userId, 'approved')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.userId}
                          onClick={() => void handleReviewDecision(item.userId, 'rejected')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-50 border border-rose-200 text-rose-800 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'sectors' && (
        <div className="space-y-4">
          <p className="text-xs text-ink-secondary">
            Legacy events without a Volunteering Sector are never assigned random sectors automatically. Classify them here to enable accurate interest-based student notifications.
          </p>
          {!analytics || analytics.missingSectorEvents.length === 0 ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center text-sm text-emerald-900">
              All events currently have a valid Volunteering Sector assigned.
            </div>
          ) : (
            <div className="rounded-xl border border-border-subtle bg-surface divide-y divide-border-subtle">
              {analytics.missingSectorEvents.map((ev) => {
                const draft = sectorDrafts[ev.eventId] || {sector: '', other: ''};
                return (
                  <div key={ev.eventId} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-ink-primary">{ev.title}</div>
                      <div className="text-xs text-ink-secondary">
                        {ev.ngoName} · Status: {ev.status} · Starts{' '}
                        {new Date(ev.startDate).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={draft.sector}
                        onChange={(e) =>
                          setSectorDrafts((prev) => ({
                            ...prev,
                            [ev.eventId]: {sector: e.target.value, other: draft.other},
                          }))
                        }
                        className="px-3 py-1.5 text-xs bg-canvas border border-border-subtle rounded-lg"
                      >
                        <option value="">Select sector</option>
                        {VOLUNTEERING_SECTORS.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      {draft.sector === 'Other' && (
                        <input
                          type="text"
                          value={draft.other}
                          onChange={(e) =>
                            setSectorDrafts((prev) => ({
                              ...prev,
                              [ev.eventId]: {sector: draft.sector, other: e.target.value},
                            }))
                          }
                          placeholder="Short description..."
                          className="px-3 py-1.5 text-xs bg-canvas border border-border-subtle rounded-lg"
                        />
                      )}
                      <button
                        type="button"
                        disabled={busyId === ev.eventId || !draft.sector}
                        onClick={() => void handleAssignEventSector(ev.eventId)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-sage text-white hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
                      >
                        {busyId === ev.eventId ? 'Saving...' : 'Assign Sector'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
