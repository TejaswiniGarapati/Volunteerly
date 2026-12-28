import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {AlertTriangle, CheckCircle2, RefreshCw, Sparkles} from 'lucide-react';
import {useAutoRefresh} from '../hooks/useAutoRefresh';
import {
  autoAssignNgoEventTasksApi,
  fetchNgoEventAutomationSummaryApi,
  type NgoEventAutomationSummaryDto,
} from '../services/api';

interface NgoAutomationPanelProps {
  token: string | null;
  eventId: string;
  eventImmutable: boolean;
  onTasksChanged?: () => void;
}

export function NgoAutomationSummaryCard({
  token,
  eventId,
  eventImmutable,
  onTasksChanged,
}: NgoAutomationPanelProps) {
  const [summary, setSummary] = useState<NgoEventAutomationSummaryDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [showAutoForm, setShowAutoForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskSkills, setTaskSkills] = useState('');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [feedback, setFeedback] = useState<{type: 'success' | 'error'; text: string} | null>(null);

  const load = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    try {
      const res = await fetchNgoEventAutomationSummaryApi(token, eventId);
      setSummary(res.summary);
    } catch {
      // Non-blocking summary card
    } finally {
      setLoading(false);
    }
  }, [token, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  useAutoRefresh(load, {enabled: Boolean(eventId), intervalMs: 30_000});

  const handleAutoAssign = async (e: FormEvent) => {
    e.preventDefault();
    const lines = taskTitle
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    setAssigning(true);
    setFeedback(null);
    try {
      const skills = taskSkills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await autoAssignNgoEventTasksApi(
        token,
        eventId,
        lines.map((title) => ({
          title,
          priority: taskPriority,
          dueDate: taskDueDate || null,
          requiredSkills: skills,
        }))
      );
      setFeedback({type: 'success', text: res.message});
      setTaskTitle('');
      setTaskSkills('');
      setTaskDueDate('');
      setShowAutoForm(false);
      await load();
      onTasksChanged?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Auto-assignment failed.',
      });
    } finally {
      setAssigning(false);
    }
  };

  if (!summary) return null;

  const stageLabel = summary.lifecycleStage.replace(/_/g, ' ');

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink-primary">
            Workflow Automation Overview
          </h3>
          <p className="text-xs text-ink-secondary mt-0.5 capitalize">
            Stage: <span className="font-medium text-ink-primary">{stageLabel}</span> ·{' '}
            {summary.openSlots} open slot(s) · {summary.waitlistedCount} waitlisted · Impact report:{' '}
            <span className="font-medium text-ink-primary">{summary.impactReportStatus}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-canvas border border-border-subtle rounded-lg hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Sync
          </button>
          {!eventImmutable && summary.approvedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAutoForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Assign Tasks
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
        <div className="bg-canvas border border-border-subtle rounded-lg p-2.5">
          <div className="text-ink-secondary">Tasks</div>
          <div className="font-semibold text-ink-primary mt-0.5">
            {summary.tasksCompleted}/{summary.tasksTotal} done ({summary.tasksAutoAssigned} auto)
          </div>
        </div>
        <div className="bg-canvas border border-border-subtle rounded-lg p-2.5">
          <div className="text-ink-secondary">Verified Attendance</div>
          <div className="font-semibold text-ink-primary mt-0.5">
            {summary.verifiedAttendanceCount}
          </div>
        </div>
        <div className="bg-canvas border border-border-subtle rounded-lg p-2.5">
          <div className="text-ink-secondary">Credits Issued</div>
          <div className="font-semibold text-ink-primary mt-0.5">
            {summary.creditsIssuedCount}
          </div>
        </div>
        <div className="bg-canvas border border-border-subtle rounded-lg p-2.5">
          <div className="text-ink-secondary">Certificates</div>
          <div className="font-semibold text-ink-primary mt-0.5">
            {summary.certificatesIssuedCount}
          </div>
        </div>
        <div className="bg-canvas border border-border-subtle rounded-lg p-2.5">
          <div className="text-ink-secondary">Feedback</div>
          <div className="font-semibold text-ink-primary mt-0.5">
            {summary.feedbackSubmittedCount}
          </div>
        </div>
      </div>

      {summary.anomalies.length > 0 && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-3.5 py-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#92400E]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {summary.anomalies.length} item(s) flagged for review
          </div>
          {summary.anomalies.slice(0, 3).map((a, idx) => (
            <p key={`${a.code}-${idx}`} className="text-xs text-[#92400E]">
              {a.message}
            </p>
          ))}
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${
            feedback.type === 'success'
              ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
              : 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]'
          }`}
        >
          {feedback.type === 'success' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {showAutoForm && (
        <form onSubmit={(e) => void handleAutoAssign(e)} className="bg-canvas border border-border-subtle rounded-lg p-4 space-y-3">
          <div className="text-xs font-semibold text-ink-primary">
            Batch Auto-Assign Tasks (matched by skills, workload &amp; reliability)
          </div>
          <textarea
            rows={3}
            required
            placeholder="Enter one task title per line (e.g. Check-in desk setup&#10;Water station support)"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-surface border border-border-subtle rounded-lg"
          />
          <div className="grid sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              placeholder="Required skills (comma-separated)"
              value={taskSkills}
              onChange={(e) => setTaskSkills(e.target.value)}
              className="px-3 py-1.5 text-xs bg-surface border border-border-subtle rounded-lg"
            />
            <select
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as 'low' | 'medium' | 'high')}
              className="px-3 py-1.5 text-xs bg-surface border border-border-subtle rounded-lg"
            >
              <option value="low">Low priority</option>
              <option value="medium">Medium priority</option>
              <option value="high">High priority</option>
            </select>
            <input
              type="date"
              value={taskDueDate}
              onChange={(e) => setTaskDueDate(e.target.value)}
              className="px-3 py-1.5 text-xs bg-surface border border-border-subtle rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAutoForm(false)}
              className="px-3 py-1.5 text-xs font-medium bg-surface border border-border-subtle rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={assigning}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] disabled:opacity-60 cursor-pointer"
            >
              {assigning ? 'Assigning…' : 'Assign Automatically'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
