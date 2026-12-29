import React, {useEffect, useState} from 'react';
import {Building2, ShieldCheck} from 'lucide-react';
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

interface NgoProfileEnhancementsProps {
  token: string | null;
  initialLogoUrl?: string | null;
  initialHeadPhotoUrl?: string | null;
  onImagesChanged?: () => void;
}

export const NgoProfileEnhancements: React.FC<NgoProfileEnhancementsProps> = ({
  token,
  initialLogoUrl = null,
  initialHeadPhotoUrl = null,
  onImagesChanged,
}) => {
  const [logoUrl, setLogoUrl] = useState<string | null>(initialLogoUrl);
  const [headUrl, setHeadUrl] = useState<string | null>(initialHeadPhotoUrl);
  const [badges, setBadges] = useState<VerificationBadgeDTO[]>([]);
  const [workflowState, setWorkflowState] = useState<string>('pending');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [reqStatuses, setReqStatuses] = useState<{
    registration: string;
    identityDetails: string;
    representative: string;
    signingAuthority: string;
    proofNote: string;
  }>({
    registration: 'pending',
    identityDetails: 'pending',
    representative: 'pending',
    signingAuthority: 'pending',
    proofNote: '',
  });

  useEffect(() => {
    setLogoUrl(initialLogoUrl ?? null);
  }, [initialLogoUrl]);

  useEffect(() => {
    setHeadUrl(initialHeadPhotoUrl ?? null);
  }, [initialHeadPhotoUrl]);

  useEffect(() => {
    fetchNgoVerificationStatusApi(token)
      .then((res: any) => {
        setBadges(res.badges || []);
        setWorkflowState(res.workflowState || 'pending');
        setExpiresAt(res.verificationExpiresAt || null);
        setReqStatuses({
          registration: res.registrationVerificationStatus || 'pending',
          identityDetails: res.identityDetailsVerificationStatus || 'pending',
          representative: res.representativeVerificationStatus || 'pending',
          signingAuthority: res.signingAuthorityVerificationStatus || 'pending',
          proofNote: res.signingAuthorityProofNote || '',
        });
      })
      .catch(() => undefined);
  }, [token]);

  const handleLogoUpdated = (url: string | null) => {
    setLogoUrl(url);
    onImagesChanged?.();
  };

  const handleHeadUpdated = (url: string | null) => {
    setHeadUrl(url);
    onImagesChanged?.();
  };

  return (
    <div className="space-y-4 min-w-0">
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfileAvatarUploader
          label="Organization Logo"
          subtitle="Public NGO emblem shown to volunteers (JPG/PNG/WebP, max 3 MB)."
          currentImageUrl={logoUrl}
          placeholderVariant="org"
          onUpload={(file) => uploadNgoLogoApi(token, file)}
          onRemove={() => removeNgoLogoApi(token)}
          onUpdated={handleLogoUpdated}
        />
        <ProfileAvatarUploader
          label="NGO Head Personal Photo"
          subtitle="Kept strictly separate from the organization logo."
          currentImageUrl={headUrl}
          placeholderVariant="person"
          onUpload={(file) => uploadNgoHeadImageApi(token, file)}
          onRemove={() => removeNgoHeadImageApi(token)}
          onUpdated={handleHeadUpdated}
        />
      </div>

      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3 min-w-0">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-sage shrink-0" />
          <h3 className="text-base font-semibold text-ink-primary">
            NGO Verification &amp; Signing Authority
          </h3>
        </div>
        <VerificationBadges
          badges={badges}
          workflowState={workflowState}
          expiresAt={expiresAt}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
          {[
            {label: '1. Registration Documents', status: reqStatuses.registration},
            {label: '2. Identity & Org Details', status: reqStatuses.identityDetails},
            {label: '3. Authorized Representative', status: reqStatuses.representative},
            {label: '4. Signing Authority Proof', status: reqStatuses.signingAuthority},
          ].map((item) => {
            const tone =
              item.status === 'verified'
                ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                : item.status === 'under_review'
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                  : item.status === 're_verification_required'
                    ? 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                    : item.status === 'rejected'
                      ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                      : 'bg-surface-muted text-ink-secondary border-border-subtle';
            return (
              <div
                key={item.label}
                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-3 py-2"
              >
                <span className="text-ink-secondary">{item.label}</span>
                <span className={`px-2 py-0.5 rounded border text-[11px] font-medium capitalize ${tone}`}>
                  {item.status.replace(/_/g, ' ')}
                </span>
              </div>
            );
          })}
        </div>
        {reqStatuses.proofNote && (
          <p className="text-[11px] text-ink-secondary">
            Signing authority note:{' '}
            <span className="text-ink-primary">{reqStatuses.proofNote}</span>
          </p>
        )}
        <p className="text-[11px] text-ink-secondary">
          Uploading registration documents alone does not grant verification. Badges require
          explicit admin review and never imply government endorsement.
        </p>
      </div>
    </div>
  );
};

export const NgoReliabilityCard: React.FC<{token: string | null}> = ({token}) => {
  const [reliability, setReliability] = useState<any>(null);

  useEffect(() => {
    fetchNgoReliabilityApi(token)
      .then((res: any) => setReliability(res.reliability || null))
      .catch(() => undefined);
  }, [token]);

  if (!reliability) return null;

  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-4 min-w-0">
      <div className="flex items-center gap-2">
        <Building2 className="h-5 w-5 text-sage shrink-0" />
        <h3 className="text-base font-semibold text-ink-primary">
          Transparent NGO Reliability Profile
        </h3>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="rounded-xl border border-border-subtle bg-canvas p-3.5">
          <p className="text-ink-secondary">Completed Events</p>
          <p className="text-lg font-bold font-mono tabular-nums text-ink-primary mt-0.5">
            {reliability.verifiedMetrics?.completedEventsCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-border-subtle bg-canvas p-3.5">
          <p className="text-ink-secondary">Cancellation Rate</p>
          <p className="text-lg font-bold font-mono tabular-nums text-ink-primary mt-0.5">
            {reliability.verifiedMetrics?.cancellationRatePercent ?? 0}%
          </p>
        </div>
        <div className="rounded-xl border border-border-subtle bg-canvas p-3.5">
          <p className="text-ink-secondary">Avg. Volunteer Feedback</p>
          <p className="text-lg font-bold font-mono tabular-nums text-ink-primary mt-0.5">
            {reliability.verifiedMetrics?.averageVolunteerFeedback ?? 0} / 5
          </p>
        </div>
        <div className="rounded-xl border border-border-subtle bg-canvas p-3.5">
          <p className="text-ink-secondary">Safety Compliance</p>
          <p className="text-lg font-bold font-mono tabular-nums text-[#166534] mt-0.5">
            {reliability.verifiedMetrics?.outdoorSafetyCompliancePercent ?? 100}%
          </p>
        </div>
      </div>
      <p className="text-[11px] text-ink-secondary">
        {reliability.transparencyNotice} Unresolved complaints (
        {reliability.unresolvedComplaints?.count ?? 0}) are tracked privately for admin review and
        do not publicly penalize verified scores.
      </p>
    </div>
  );
};

interface NgoEnhancementsPanelProps {
  token: string | null;
  initialLogoUrl?: string | null;
  initialHeadPhotoUrl?: string | null;
  onImagesChanged?: () => void;
}

export const NgoEnhancementsPanel: React.FC<NgoEnhancementsPanelProps> = ({
  token,
  initialLogoUrl = null,
  initialHeadPhotoUrl = null,
  onImagesChanged,
}) => (
  <div className="space-y-5">
    <NgoProfileEnhancements
      token={token}
      initialLogoUrl={initialLogoUrl}
      initialHeadPhotoUrl={initialHeadPhotoUrl}
      onImagesChanged={onImagesChanged}
    />
    <NgoReliabilityCard token={token} />
    <NotificationCenterPanel token={token} />
  </div>
);
