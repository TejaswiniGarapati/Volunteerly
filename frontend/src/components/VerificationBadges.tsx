import React, {useState} from 'react';
import {CheckCircle2, Info, ShieldAlert, ShieldCheck} from 'lucide-react';

export interface VerificationBadgeDTO {
  code: string;
  label: string;
  description: string;
  earned: boolean;
  verifiedAt?: string | null;
  impliesGovernmentEndorsement: false;
  scope: 'platform_review';
}

interface VerificationBadgesProps {
  badges: VerificationBadgeDTO[];
  workflowState?: string;
  expiresAt?: string | null;
  compact?: boolean;
}

export const VerificationBadges: React.FC<VerificationBadgesProps> = ({
  badges,
  workflowState,
  expiresAt,
  compact = false,
}) => {
  const [selected, setSelected] = useState<VerificationBadgeDTO | null>(null);

  if (!badges || badges.length === 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {badges.map((badge) => (
          <button
            key={badge.code}
            type="button"
            onClick={() => setSelected((prev) => (prev?.code === badge.code ? null : badge))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              badge.earned
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] hover:bg-[#DCFCE7]'
                : 'border-border-subtle bg-surface-muted text-ink-secondary hover:bg-[#EAEAE5]'
            }`}
            title={badge.description}
          >
            {badge.earned ? (
              <ShieldCheck className="h-3.5 w-3.5 text-[#166534] shrink-0" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-ink-secondary shrink-0" />
            )}
            <span>{badge.label}</span>
          </button>
        ))}

        {!compact && workflowState && (
          <span className="rounded-lg border border-border-subtle bg-surface-muted px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-secondary">
            Status: {workflowState.replace(/_/g, ' ')}
          </span>
        )}
        {!compact && expiresAt && (
          <span className="text-[11px] text-ink-secondary">
            Valid until {new Date(expiresAt).toLocaleDateString()}
          </span>
        )}
      </div>

      {selected && (
        <div className="rounded-lg border border-border-subtle bg-canvas p-3 text-xs text-ink-secondary">
          <div className="flex items-start gap-2">
            {selected.earned ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#166534]" />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sage" />
            )}
            <div className="space-y-1 min-w-0">
              <p className="font-semibold text-ink-primary">
                {selected.label} — {selected.earned ? 'Active' : 'Not yet earned'}
              </p>
              <p>{selected.description}</p>
              {selected.verifiedAt && (
                <p className="text-[11px] text-ink-secondary">
                  Reviewed on {new Date(selected.verifiedAt).toLocaleDateString()}
                </p>
              )}
              <p className="text-[11px] font-medium text-ink-primary">
                Platform review only — does not imply government endorsement.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
