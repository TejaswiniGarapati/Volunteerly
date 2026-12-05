import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  verifyPublicCertificateApi,
  type PublicCertificateVerificationResponse,
} from '../services/api';

interface CertificateVerificationViewProps {
  initialCode?: string;
  initialResult?: PublicCertificateVerificationResponse | null;
  onBack?: () => void;
  backLabel?: string;
}

function formatUtcDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatDateRange(startIso?: string | null, endIso?: string | null): string {
  const start = formatUtcDate(startIso);
  const end = formatUtcDate(endIso);
  if (start === '—' && end === '—') return '—';
  if (start === end || end === '—') return start;
  return `${start} – ${end}`;
}

export function CertificateVerificationView({
  initialCode = '',
  initialResult = null,
  onBack,
  backLabel = 'Back',
}: CertificateVerificationViewProps) {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublicCertificateVerificationResponse | null>(
    initialResult
  );

  const runVerification = useCallback(async (rawCode: string) => {
    const trimmed = rawCode.trim().toUpperCase();
    if (!trimmed) {
      setError('Enter a certificate ID (for example VOL-CERT-2026-000001).');
      setResult(null);
      return;
    }

    setCodeInput(trimmed);
    setLoading(true);
    setError(null);
    try {
      const response = await verifyPublicCertificateApi(trimmed);
      setResult(response);
    } catch (err) {
      setResult(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to verify certificate right now.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode && !initialResult) {
      setCodeInput(initialCode.trim().toUpperCase());
      void runVerification(initialCode);
    }
  }, [initialCode, initialResult, runVerification]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runVerification(codeInput);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {onBack && (
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-xs font-medium text-ink-secondary hover:text-ink-primary cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {backLabel}
          </button>
        </div>
      )}

      <div className="bg-surface border border-border-subtle rounded-xl p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-sage">
            <Award className="w-4 h-4" />
            Public Credential Verification
          </div>
          <h1 className="text-2xl font-semibold text-ink-primary">
            Verify Volunteer Certificate
          </h1>
          <p className="text-sm text-ink-secondary">
            Enter a VOLUNTEERLY certificate code to confirm authenticity, cryptographic integrity, verified volunteer hours, and current status.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 min-w-0">
            <label htmlFor="verify-cert-code" className="sr-only">
              Certificate Code
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-ink-secondary absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="verify-cert-code"
                type="text"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder="VOL-CERT-2026-000001"
                autoComplete="off"
                spellCheck={false}
                className="w-full pl-10 pr-3 py-2.5 text-sm font-mono uppercase bg-canvas border border-border-subtle rounded-lg focus:outline-none focus:border-sage"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? 'Verifying...' : 'Verify Certificate'}
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]"
          >
            {error}
          </div>
        )}

        {loading && (
          <div className="space-y-3" aria-label="Verifying certificate">
            <div className="h-20 rounded-xl border border-border-subtle bg-surface-muted animate-pulse" />
            <div className="h-36 rounded-xl border border-border-subtle bg-surface-muted animate-pulse" />
          </div>
        )}

        {!loading && result && result.status === 'valid' && result.certificate && (
          <div className="space-y-5" data-testid="verification-state-valid">
            <div className="p-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#166534] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-[#166534]">
                  Verified Authentic Certificate
                </div>
                <p className="text-xs text-[#166534]">
                  {result.message}
                </p>
              </div>
            </div>

            <div className="bg-canvas border border-border-subtle rounded-xl p-5 grid sm:grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-xs text-ink-secondary">Certificate Code</div>
                <div className="font-mono font-semibold text-ink-primary mt-0.5">
                  {result.certificate.certificateCode}
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Credential Status</div>
                <div className="font-semibold text-[#166534] mt-0.5">
                  Issued · Integrity Verified
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Volunteer Name</div>
                <div className="font-medium text-ink-primary mt-0.5">
                  {result.certificate.studentName}
                </div>
                <div className="text-xs font-mono text-ink-secondary">
                  {result.certificate.studentPlatformId}
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Issuing Organization</div>
                <div className="font-medium text-ink-primary mt-0.5">
                  {result.certificate.ngoName}
                </div>
                <div className="text-xs font-mono text-ink-secondary">
                  {result.certificate.ngoPlatformId}
                </div>
                {result.certificate.signatoryName && (
                  <div className="text-xs text-ink-secondary mt-1">
                    Signed by {result.certificate.signatoryName}
                    {result.certificate.signatoryDesignation
                      ? ` (${result.certificate.signatoryDesignation})`
                      : ''}
                  </div>
                )}
              </div>
              <div className="sm:col-span-2">
                <div className="text-xs text-ink-secondary">Volunteering Event</div>
                <div className="font-medium text-ink-primary mt-0.5">
                  {result.certificate.eventTitle}
                </div>
                <div className="text-xs font-mono text-ink-secondary mt-0.5">
                  Event Dates:{' '}
                  {formatDateRange(
                    result.certificate.eventStartDate,
                    result.certificate.eventEndDate
                  )}
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Verified Service</div>
                <div className="font-mono font-semibold text-ink-primary tabular-nums mt-0.5">
                  {result.certificate.hoursServed} hours ·{' '}
                  <span className="text-sage">
                    {result.certificate.creditsEarned} credits
                  </span>
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Issued Date (UTC)</div>
                <div className="font-mono text-ink-primary tabular-nums mt-0.5">
                  {formatUtcDate(result.certificate.issuedAt)}
                </div>
              </div>
            </div>
          </div>
        )}

        {!loading && result && result.status === 'revoked' && result.certificate && (
          <div className="space-y-5" data-testid="verification-state-revoked">
            <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-[#991B1B]">
                  Certificate Revoked — No Longer Valid
                </div>
                <p className="text-xs text-[#991B1B]">{result.message}</p>
                {result.certificate.revocationReason && (
                  <p className="text-xs text-[#7F1D1D] pt-1">
                    <span className="font-semibold">Revocation Reason:</span>{' '}
                    {result.certificate.revocationReason}
                  </p>
                )}
              </div>
            </div>

            <div className="bg-canvas border border-border-subtle rounded-xl p-5 grid sm:grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-xs text-ink-secondary">Certificate Code</div>
                <div className="font-mono font-semibold text-ink-primary mt-0.5">
                  {result.certificate.certificateCode}
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Credential Status</div>
                <div className="font-semibold text-[#991B1B] mt-0.5">
                  Revoked ({formatUtcDate(result.certificate.revokedAt)})
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Volunteer</div>
                <div className="font-medium text-ink-primary mt-0.5">
                  {result.certificate.studentName} (
                  <span className="font-mono text-xs">
                    {result.certificate.studentPlatformId}
                  </span>
                  )
                </div>
              </div>
              <div>
                <div className="text-xs text-ink-secondary">Issuing NGO</div>
                <div className="font-medium text-ink-primary mt-0.5">
                  {result.certificate.ngoName} (
                  <span className="font-mono text-xs">
                    {result.certificate.ngoPlatformId}
                  </span>
                  )
                </div>
              </div>
              <div className="sm:col-span-2">
                <div className="text-xs text-ink-secondary">Event</div>
                <div className="font-medium text-ink-primary mt-0.5">
                  {result.certificate.eventTitle}
                </div>
              </div>
            </div>
          </div>
        )}

        {!loading && result && result.status === 'not_found' && (
          <div
            data-testid="verification-state-not-found"
            className="p-5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] flex items-start gap-3"
          >
            <XCircle className="w-5 h-5 text-[#92400E] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-[#92400E]">
                Certificate Not Found
              </div>
              <p className="text-xs text-[#92400E]">
                {result.message ||
                  'No certificate matches this code. Double-check the certificate ID format (for example VOL-CERT-2026-000001).'}
              </p>
            </div>
          </div>
        )}

        {!loading && result && result.status === 'tampered' && (
          <div
            data-testid="verification-state-tampered"
            className="p-5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] flex items-start gap-3"
          >
            <ShieldAlert className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-[#991B1B]">
                Integrity Verification Failed
              </div>
              <p className="text-xs text-[#991B1B]">
                {result.message ||
                  'Cryptographic integrity validation failed for this certificate record. Do not accept this credential as authentic.'}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
