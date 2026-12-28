import React, {useState} from 'react';
import {CheckCircle2, ShieldAlert, ShieldCheck, Info} from 'lucide-react';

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
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {badges.map((badge) => (
          <button
            key={badge.code}
            type="button"
            onClick={() => setSelected((prev) => (prev?.code === badge.code ? null : badge))}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
              badge.earned
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
            }`}
            title={badge.description}
          >
            {badge.earned ? (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-slate-400" />
            )}
            <span>{badge.label}</span>
          </button>
        ))}

        {!compact && workflowState && (
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-slate-600">
            State: {workflowState.replace(/_/g, ' ')}
          </span>
        )}
        {!compact && expiresAt && (
          <span className="text-[11px] text-slate-500">
            Valid until {new Date(expiresAt).toLocaleDateString()}
          </span>
        )}
      </div>

      {selected && (
        <div className="rounded-lg border border-sky-200 bg-sky-50/80 p-3 text-xs text-slate-700">
          <div className="flex items-start gap-2">
            {selected.earned ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
            )}
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">
                {selected.label} — {selected.earned ? 'Active' : 'Not yet earned'}
              </p>
              <p>{selected.description}</p>
              {selected.verifiedAt && (
                <p className="text-[11px] text-slate-500">
                  Reviewed on {new Date(selected.verifiedAt).toLocaleDateString()}
                </p>
              )}
              <p className="text-[11px] font-medium text-sky-800">
                Platform review only — does not imply government endorsement.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
