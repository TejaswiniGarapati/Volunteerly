import React, {useEffect, useState} from 'react';
import {Award, MapPin, ShieldCheck, AlertCircle} from 'lucide-react';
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

interface StudentEnhancementsPanelProps {
  token: string | null;
  initialAvatarUrl?: string | null;
}

export const StudentEnhancementsPanel: React.FC<StudentEnhancementsPanelProps> = ({
  token,
  initialAvatarUrl = null,
}) => {
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);
  const [badges, setBadges] = useState<VerificationBadgeDTO[]>([]);
  const [workflowState, setWorkflowState] = useState<string>('pending');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [effectiveness, setEffectiveness] = useState<any>(null);
  const [nearby, setNearby] = useState<any[]>([]);

  const [consentChecked, setConsentChecked] = useState(false);
  const [verifyMethod, setVerifyMethod] = useState<'masked_document' | 'authorized_provider' | 'alternative_review'>('masked_document');
  const [last4, setLast4] = useState('');
  const [providerRef, setProviderRef] = useState('');
  const [consentMsg, setConsentMsg] = useState<string | null>(null);

  const [disputeDim, setDisputeDim] = useState<'reliability' | 'performance' | 'experience'>('reliability');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeMsg, setDisputeMsg] = useState<string | null>(null);

  useEffect(() => {
    fetchStudentVerificationStatusApi(token)
      .then((res: any) => {
        setBadges(res.badges || []);
        setWorkflowState(res.workflowState || 'pending');
        setExpiresAt(res.verificationExpiresAt || null);
      })
      .catch(() => undefined);

    fetchStudentEffectivenessApi(token)
      .then((res: any) => setEffectiveness(res.effectiveness || null))
      .catch(() => undefined);

    fetchStudentNearbyEventsApi(token)
      .then((res: any) => setNearby(res.events || []))
      .catch(() => undefined);
  }, [token]);

  const handleSubmitConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    setConsentMsg(null);
    try {
      await submitStudentIdentityConsentApi(token, {
        method: verifyMethod,
        consentGiven: consentChecked,
        maskedLast4: last4.trim() || undefined,
        providerReference: providerRef.trim() || undefined,
      });
      setConsentMsg('Identity verification request submitted securely for admin review.');
      setLast4('');
      setProviderRef('');
    } catch (err) {
      setConsentMsg(err instanceof Error ? err.message : 'Submission failed.');
    }
  };

  const handleSubmitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    setDisputeMsg(null);
    try {
      await submitEffectivenessDisputeApi(token, {
        dimension: disputeDim,
        reason: disputeReason,
      });
      setDisputeMsg('Dispute logged for administrator review.');
      setDisputeReason('');
    } catch (err) {
      setDisputeMsg(err instanceof Error ? err.message : 'Could not submit dispute.');
    }
  };

  return (
    <div className="space-y-5 mt-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfileAvatarUploader
          label="Student Profile Photo"
          subtitle="JPG, PNG, or WebP (max 3 MB). Stored separately from private verification documents."
          currentImageUrl={avatarUrl}
          placeholderVariant="person"
          onUpload={(file) => uploadStudentAvatarApi(token, file)}
          onRemove={() => removeStudentAvatarApi(token)}
          onUpdated={setAvatarUrl}
        />

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <h4 className="text-sm font-semibold text-slate-900">Verification Badges & Identity</h4>
          </div>
          <VerificationBadges
            badges={badges}
            workflowState={workflowState}
            expiresAt={expiresAt}
          />
          <form onSubmit={handleSubmitConsent} className="space-y-2 border-t border-slate-100 pt-3 text-xs">
            <p className="text-[11px] text-slate-500">
              Optional privacy-preserving identity check. Never enter a full 12-digit Aadhaar number.
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <select
                value={verifyMethod}
                onChange={(e) => setVerifyMethod(e.target.value as any)}
                className="rounded border border-slate-300 px-2 py-1"
              >
                <option value="masked_document">Masked document</option>
                <option value="authorized_provider">Authorized provider ref</option>
                <option value="alternative_review">Alternative review</option>
              </select>
              <input
                type="text"
                maxLength={4}
                placeholder="Last 4 digits only"
                value={last4}
                onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="rounded border border-slate-300 px-2 py-1"
              />
              <input
                type="text"
                placeholder="Reference ID (optional)"
                value={providerRef}
                onChange={(e) => setProviderRef(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1"
              />
            </div>
            <label className="flex items-center gap-2 text-[11px] text-slate-700">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              I explicitly consent to privacy-preserving identity verification (platform review only).
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-600">{consentMsg}</span>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700"
              >
                Submit Check
              </button>
            </div>
          </form>
        </div>
      </div>

      {effectiveness && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-indigo-600" />
              <h3 className="text-base font-semibold text-slate-900">Volunteer Effectiveness Profile</h3>
            </div>
            <span className="text-[11px] text-slate-500">
              {effectiveness.dataProvenance?.verifiedRecordsCount || 0} verified records •{' '}
              {effectiveness.dataProvenance?.selfReportedSkillsCount || 0} self-reported skills • Never used to auto-exclude
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {(['reliability', 'performance', 'experience'] as const).map((key) => {
              const s = effectiveness.scores?.[key];
              if (!s) return null;
              return (
                <div key={key} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold capitalize text-slate-800">{key}</span>
                    <span className="text-lg font-bold text-indigo-700">{s.score}</span>
                  </div>
                  <p className="text-[11px] uppercase tracking-wide text-slate-500">Tier: {s.tier}</p>
                  <p className="text-xs text-slate-600">{s.explanation}</p>
                </div>
              );
            })}
          </div>

          <form onSubmit={handleSubmitDispute} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
            <AlertCircle className="h-4 w-4 text-slate-400" />
            <select
              value={disputeDim}
              onChange={(e) => setDisputeDim(e.target.value as any)}
              className="rounded border border-slate-300 px-2 py-1"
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
              className="min-w-[200px] flex-1 rounded border border-slate-300 px-2.5 py-1"
            />
            <button
              type="submit"
              className="rounded-lg border border-slate-300 bg-white px-3 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Request Review
            </button>
            {disputeMsg && <span className="w-full text-[11px] text-emerald-700">{disputeMsg}</span>}
          </form>
        </div>
      )}

      {nearby.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <MapPin className="h-5 w-5 text-indigo-600" />
            <h3 className="text-base font-semibold text-slate-900">Nearby Opportunities (Privacy-Preserving)</h3>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {nearby.slice(0, 6).map((ev) => (
              <div key={ev.eventId} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{ev.title}</span>
                  <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                    {ev.score}% match
                  </span>
                </div>
                <p className="text-slate-600">
                  {ev.category} • {ev.proximityLabel}
                </p>
                <p className="text-[11px] text-slate-500">
                  {(ev.matchReasons || []).join(' • ')}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <NotificationCenterPanel token={token} showNearbyControls />
    </div>
  );
};
