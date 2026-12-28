import React, {useEffect, useState} from 'react';
import {ShieldCheck, Building2} from 'lucide-react';
import {
  fetchNgoReliabilityApi,
  fetchNgoVerificationStatusApi,
  removeNgoHeadImageApi,
  removeNgoLogoApi,
  uploadNgoHeadImageApi,
  uploadNgoLogoApi,
} from '../services/api';
import {NotificationCenterPanel} from './NotificationCenterPanel';
import {ProfileAvatarUploader} from './ProfileAvatarUploader';
import {VerificationBadges, type VerificationBadgeDTO} from './VerificationBadges';

interface NgoEnhancementsPanelProps {
  token: string | null;
  initialLogoUrl?: string | null;
  initialHeadPhotoUrl?: string | null;
}

export const NgoEnhancementsPanel: React.FC<NgoEnhancementsPanelProps> = ({
  token,
  initialLogoUrl = null,
  initialHeadPhotoUrl = null,
}) => {
  const [logoUrl, setLogoUrl] = useState<string | null>(initialLogoUrl);
  const [headUrl, setHeadUrl] = useState<string | null>(initialHeadPhotoUrl);
  const [badges, setBadges] = useState<VerificationBadgeDTO[]>([]);
  const [workflowState, setWorkflowState] = useState<string>('pending');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [reliability, setReliability] = useState<any>(null);

  useEffect(() => {
    fetchNgoVerificationStatusApi(token)
      .then((res: any) => {
        setBadges(res.badges || []);
        setWorkflowState(res.workflowState || 'pending');
        setExpiresAt(res.verificationExpiresAt || null);
      })
      .catch(() => undefined);

    fetchNgoReliabilityApi(token)
      .then((res: any) => setReliability(res.reliability || null))
      .catch(() => undefined);
  }, [token]);

  return (
    <div className="space-y-5 mt-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfileAvatarUploader
          label="Organization Logo"
          subtitle="Public NGO emblem shown to volunteers (JPG/PNG/WebP, max 3 MB)."
          currentImageUrl={logoUrl}
          placeholderVariant="org"
          onUpload={(file) => uploadNgoLogoApi(token, file)}
          onRemove={() => removeNgoLogoApi(token)}
          onUpdated={setLogoUrl}
        />
        <ProfileAvatarUploader
          label="NGO Head Personal Photo"
          subtitle="Kept strictly separate from the organization logo."
          currentImageUrl={headUrl}
          placeholderVariant="person"
          onUpload={(file) => uploadNgoHeadImageApi(token, file)}
          onRemove={() => removeNgoHeadImageApi(token)}
          onUpdated={setHeadUrl}
        />
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <h3 className="text-base font-semibold text-slate-900">NGO Verification & Signing Authority</h3>
        </div>
        <VerificationBadges
          badges={badges}
          workflowState={workflowState}
          expiresAt={expiresAt}
        />
        <p className="text-[11px] text-slate-500">
          Uploading registration documents alone does not grant verification. Badges require explicit admin review and never imply government endorsement.
        </p>
      </div>

      {reliability && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-indigo-600" />
            <h3 className="text-base font-semibold text-slate-900">Transparent NGO Reliability Profile</h3>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-500">Completed Events</p>
              <p className="text-lg font-bold text-slate-900">
                {reliability.verifiedMetrics?.completedEventsCount ?? 0}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-500">Cancellation Rate</p>
              <p className="text-lg font-bold text-slate-900">
                {reliability.verifiedMetrics?.cancellationRatePercent ?? 0}%
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-500">Avg. Volunteer Feedback</p>
              <p className="text-lg font-bold text-slate-900">
                {reliability.verifiedMetrics?.averageVolunteerFeedback ?? 0} / 5
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-500">Safety Compliance</p>
              <p className="text-lg font-bold text-emerald-700">
                {reliability.verifiedMetrics?.outdoorSafetyCompliancePercent ?? 100}%
              </p>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {reliability.transparencyNotice} Unresolved complaints ({reliability.unresolvedComplaints?.count ?? 0}) are tracked privately for admin review and do not publicly penalize verified scores.
          </p>
        </div>
      )}

      <NotificationCenterPanel token={token} />
    </div>
  );
};
