import React, {useEffect, useState} from 'react';
import {AlertCircle, Award, MapPin, ShieldCheck} from 'lucide-react';
import {
  fetchStudentEffectivenessApi,
  fetchStudentNearbyEventsApi,
  fetchStudentVerificationStatusApi,
  removeStudentAvatarApi,
  submitEffectivenessDisputeApi,
  submitStudentIdentityConsentApi,
  uploadStudentAvatarApi,
} from '../services/api';
import {NotificationCenterPanel} from './NotificationCenterPanel';
import {ProfileAvatarUploader} from './ProfileAvatarUploader';
import {VerificationBadges, type VerificationBadgeDTO} from './VerificationBadges';

interface StudentProfileEnhancementsProps {
  token: string | null;
  initialAvatarUrl?: string | null;
  onAvatarChanged?: (url: string | null) => void;
}

export const StudentProfileEnhancements: React.FC<StudentProfileEnhancementsProps> = ({
  token,
  initialAvatarUrl = null,
  onAvatarChanged,
}) => {
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);
  const [badges, setBadges] = useState<VerificationBadgeDTO[]>([]);
  const [workflowState, setWorkflowState] = useState<string>('pending');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);

  const [consentChecked, setConsentChecked] = useState(false);
  const [verifyMethod, setVerifyMethod] = useState<
    'masked_document' | 'authorized_provider' | 'alternative_review'
  >('masked_document');
  const [last4, setLast4] = useState('');
  const [providerRef, setProviderRef] = useState('');
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentMsg, setConsentMsg] = useState<{type: 'success' | 'error'; text: string} | null>(
    null
  );

  useEffect(() => {
    setAvatarUrl(initialAvatarUrl ?? null);
  }, [initialAvatarUrl]);

  useEffect(() => {
    fetchStudentVerificationStatusApi(token)
      .then((res: any) => {
        setBadges(res.badges || []);
        setWorkflowState(res.workflowState || 'pending');
        setExpiresAt(res.verificationExpiresAt || null);
      })
      .catch(() => undefined);
  }, [token]);

  const handleAvatarUpdated = (url: string | null) => {
    setAvatarUrl(url);
    onAvatarChanged?.(url);
  };

  const handleSubmitConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    setConsentMsg(null);
    if (!consentChecked) {
      setConsentMsg({type: 'error', text: 'Please confirm explicit consent before submitting.'});
      return;
    }
    setConsentBusy(true);
    try {
      await submitStudentIdentityConsentApi(token, {
        method: verifyMethod,
        consentGiven: consentChecked,
        maskedLast4: last4.trim() || undefined,
        providerReference: providerRef.trim() || undefined,
      });
      setConsentMsg({
        type: 'success',
        text: 'Identity verification request submitted securely for admin review.',
      });
      setLast4('');
      setProviderRef('');
      setConsentChecked(false);
    } catch (err) {
      setConsentMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Submission failed.',
      });
    } finally {
      setConsentBusy(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2 min-w-0">
      <ProfileAvatarUploader
        label="Student Profile Photo"
        subtitle="JPG, PNG, or WebP (max 3 MB). Stored separately from private verification documents."
        currentImageUrl={avatarUrl}
        placeholderVariant="person"
        onUpload={(file) => uploadStudentAvatarApi(token, file)}
        onRemove={() => removeStudentAvatarApi(token)}
        onUpdated={handleAvatarUpdated}
      />

      <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3 min-w-0">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-sage shrink-0" />
          <h4 className="text-sm font-semibold text-ink-primary">
            Verification Badges &amp; Identity
          </h4>
        </div>
        <VerificationBadges
          badges={badges}
          workflowState={workflowState}
          expiresAt={expiresAt}
        />
        <form
          onSubmit={(e) => void handleSubmitConsent(e)}
          className="space-y-2.5 border-t border-border-subtle pt-3 text-xs"
        >
          <p className="text-[11px] text-ink-secondary">
            Optional privacy-preserving identity check. Never enter a full 12-digit Aadhaar number.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <select
              value={verifyMethod}
              onChange={(e) => setVerifyMethod(e.target.value as any)}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
            >
              <option value="masked_document">Masked document</option>
              <option value="authorized_provider">Authorized provider ref</option>
              <option value="alternative_review">Alternative review</option>
            </select>
            <input
              type="text"
              maxLength={4}
              placeholder="Last 4 digits"
              value={last4}
              onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
            />
            <input
              type="text"
              placeholder="Reference ID (optional)"
              value={providerRef}
              onChange={(e) => setProviderRef(e.target.value)}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
            />
          </div>
          <label className="flex items-start gap-2 text-[11px] text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 accent-sage shrink-0"
            />
            <span>
              I explicitly consent to privacy-preserving identity verification (platform review only).
            </span>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`text-[11px] ${
                consentMsg?.type === 'error'
                  ? 'text-[#991B1B]'
                  : consentMsg?.type === 'success'
                  ? 'text-[#166534]'
                  : 'text-ink-secondary'
              }`}
            >
              {consentMsg?.text || ''}
            </span>
            <button
              type="submit"
              disabled={consentBusy}
              className="rounded-lg bg-sage px-3.5 py-1.5 font-medium text-white hover:bg-sage-hover transition-colors disabled:opacity-50 cursor-pointer"
            >
              {consentBusy ? 'Submitting...' : 'Submit Check'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const StudentEffectivenessCard: React.FC<{token: string | null}> = ({token}) => {
  const [effectiveness, setEffectiveness] = useState<any>(null);
  const [disputeDim, setDisputeDim] = useState<'reliability' | 'performance' | 'experience'>(
    'reliability'
  );
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeBusy, setDisputeBusy] = useState(false);
  const [disputeMsg, setDisputeMsg] = useState<{type: 'success' | 'error'; text: string} | null>(
    null
  );

  useEffect(() => {
    fetchStudentEffectivenessApi(token)
      .then((res: any) => setEffectiveness(res.effectiveness || null))
      .catch(() => undefined);
  }, [token]);

  if (!effectiveness) return null;

  const handleSubmitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    setDisputeMsg(null);
    if (!disputeReason.trim()) {
      setDisputeMsg({type: 'error', text: 'Please briefly describe the record issue.'});
      return;
    }
    setDisputeBusy(true);
    try {
      await submitEffectivenessDisputeApi(token, {
        dimension: disputeDim,
        reason: disputeReason.trim(),
      });
      setDisputeMsg({type: 'success', text: 'Dispute logged for administrator review.'});
      setDisputeReason('');
    } catch (err) {
      setDisputeMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not submit dispute.',
      });
    } finally {
      setDisputeBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Award className="h-5 w-5 text-sage shrink-0" />
          <h3 className="text-base font-semibold text-ink-primary">
            Volunteer Effectiveness Profile
          </h3>
        </div>
        <span className="text-[11px] text-ink-secondary">
          {effectiveness.dataProvenance?.verifiedRecordsCount || 0} verified records ·{' '}
          {effectiveness.dataProvenance?.selfReportedSkillsCount || 0} self-reported skills · Never
          used to auto-exclude
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {(['reliability', 'performance', 'experience'] as const).map((key) => {
          const s = effectiveness.scores?.[key];
          if (!s) return null;
          return (
            <div
              key={key}
              className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold capitalize text-ink-primary">{key}</span>
                <span className="text-lg font-bold font-mono tabular-nums text-sage">
                  {s.score}
                </span>
              </div>
              <p className="text-[11px] uppercase tracking-wide text-ink-secondary">
                Tier: {s.tier}
              </p>
              <p className="text-xs text-ink-secondary">{s.explanation}</p>
            </div>
          );
        })}
      </div>

      <form
        onSubmit={(e) => void handleSubmitDispute(e)}
        className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3 text-xs"
      >
        <AlertCircle className="h-4 w-4 text-ink-secondary shrink-0" />
        <select
          value={disputeDim}
          onChange={(e) => setDisputeDim(e.target.value as any)}
          className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
        >
          <option value="reliability">Reliability</option>
          <option value="performance">Performance</option>
          <option value="experience">Experience</option>
        </select>
        <input
          type="text"
          placeholder="Flag a record error or request review..."
          value={disputeReason}
          onChange={(e) => setDisputeReason(e.target.value)}
          className="min-w-[180px] flex-1 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-ink-primary focus:outline-none focus:border-sage"
        />
        <button
          type="submit"
          disabled={disputeBusy}
          className="rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 font-medium text-ink-primary hover:bg-surface-muted transition-colors disabled:opacity-50 cursor-pointer"
        >
          {disputeBusy ? 'Sending...' : 'Request Review'}
        </button>
        {disputeMsg && (
          <span
            className={`w-full text-[11px] ${
              disputeMsg.type === 'error' ? 'text-[#991B1B]' : 'text-[#166534]'
            }`}
          >
            {disputeMsg.text}
          </span>
        )}
      </form>
    </div>
  );
};

export const StudentNearbyOpportunitiesCard: React.FC<{
  token: string | null;
  onOpenEventDetail?: (eventId: string) => void;
}> = ({token, onOpenEventDetail}) => {
  const [nearby, setNearby] = useState<any[]>([]);

  useEffect(() => {
    fetchStudentNearbyEventsApi(token)
      .then((res: any) => setNearby(res.events || []))
      .catch(() => undefined);
  }, [token]);

  if (nearby.length === 0) return null;

  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3 min-w-0">
      <div className="flex items-center gap-2">
        <MapPin className="h-5 w-5 text-sage shrink-0" />
        <h3 className="text-base font-semibold text-ink-primary">
          Nearby Opportunities (Privacy-Preserving)
        </h3>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {nearby.slice(0, 6).map((ev) => (
          <div
            key={ev.eventId}
            className="rounded-xl border border-border-subtle bg-canvas p-3.5 text-xs space-y-1.5"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="font-semibold text-ink-primary min-w-0">{ev.title}</span>
              <span className="shrink-0 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
                {ev.score}% match
              </span>
            </div>
            <p className="text-ink-secondary">
              {ev.category} · {ev.proximityLabel}
            </p>
            <p className="text-[11px] text-ink-secondary">
              {(ev.matchReasons || []).join(' · ')}
            </p>
            {onOpenEventDetail && ev.eventId && (
              <button
                type="button"
                onClick={() => onOpenEventDetail(ev.eventId)}
                className="text-[11px] font-medium text-sage underline underline-offset-2 hover:text-sage-hover cursor-pointer"
              >
                View Event
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

interface StudentEnhancementsPanelProps {
  token: string | null;
  initialAvatarUrl?: string | null;
  onAvatarChanged?: (url: string | null) => void;
}

export const StudentEnhancementsPanel: React.FC<StudentEnhancementsPanelProps> = ({
  token,
  initialAvatarUrl = null,
  onAvatarChanged,
}) => (
  <div className="space-y-5">
    <StudentProfileEnhancements
      token={token}
      initialAvatarUrl={initialAvatarUrl}
      onAvatarChanged={onAvatarChanged}
    />
    <StudentEffectivenessCard token={token} />
    <StudentNearbyOpportunitiesCard token={token} />
    <NotificationCenterPanel token={token} showNearbyControls />
  </div>
);
