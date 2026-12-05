import {AlertTriangle, CheckCircle2, Database, HardDrive, Mail, RefreshCw, XCircle} from 'lucide-react';
import type {HealthResponse} from '../services/api';

interface HealthStatusPanelProps {
  health: HealthResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

function getStatusDisplay(status: string): {
  label: string;
  textColor: string;
  icon: 'ok' | 'warn' | 'err';
} {
  switch (status) {
    case 'ready':
      return {label: 'Ready', textColor: 'text-[#16A34A]', icon: 'ok'};
    case 'degraded':
      return {label: 'Degraded', textColor: 'text-[#D97706]', icon: 'warn'};
    default:
      return {label: 'Unavailable', textColor: 'text-[#DC2626]', icon: 'err'};
  }
}

function StatusIndicator({status}: {status: string}) {
  const info = getStatusDisplay(status);

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${info.textColor}`}>
      {info.icon === 'ok' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
      {info.icon === 'warn' && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
      {info.icon === 'err' && <XCircle className="h-3.5 w-3.5 shrink-0" />}
      <span>{info.label}</span>
    </span>
  );
}

export function HealthStatusPanel({
  health,
  loading,
  error,
  onRefresh,
}: HealthStatusPanelProps) {
  return (
    <section
      id="services"
      className="bg-surface border border-border-subtle rounded-xl p-6 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border-subtle pb-5">
        <div>
          <h2 className="text-lg font-semibold text-ink-primary">
            Platform Service Availability
          </h2>
          <p className="text-sm text-ink-secondary mt-1">
            Public availability indicators from <span className="font-mono text-xs">GET /api/health</span>. Detailed diagnostics are restricted to authenticated administrators.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-border-subtle bg-surface-muted text-ink-primary hover:bg-[#EAEAE5] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Checking...' : 'Re-check Services'}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]"
        >
          <p className="font-medium">Unable to reach backend health endpoint</p>
          <p className="mt-1 font-mono text-xs">{error}</p>
        </div>
      )}

      {loading && !health && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-24 rounded-lg border border-border-subtle bg-surface-muted animate-pulse"
            />
          ))}
        </div>
      )}

      {health && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-secondary">
            <span>
              Overall Status: <StatusIndicator status={health.overallStatus} />
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Checked:{' '}
              <span className="font-mono tabular-nums text-ink-primary">
                {new Date(health.timestamp).toLocaleTimeString()}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                  <Database className="h-4 w-4 text-sage shrink-0" />
                  <span>Database Service</span>
                </div>
                <StatusIndicator status={health.services.mongodb.status} />
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Primary data store availability status.
              </p>
            </div>

            <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                  <HardDrive className="h-4 w-4 text-sage shrink-0" />
                  <span>Document Storage</span>
                </div>
                <StatusIndicator status={health.services.cloudinary.status} />
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Private encrypted document upload &amp; retrieval availability.
              </p>
            </div>

            <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                  <Mail className="h-4 w-4 text-sage shrink-0" />
                  <span>Email Dispatch</span>
                </div>
                <StatusIndicator status={health.services.mailer.status} />
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Verification &amp; onboarding notification transport status.
              </p>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
