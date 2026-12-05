import {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  RefreshCw,
} from 'lucide-react';
import {
  downloadStudentCertificatePdfApi,
  fetchStudentCertificatesApi,
  triggerCertificateBlobDownload,
  type CertificateDto,
  type CertificateStatus,
  type PaginationDto,
} from '../services/api';

interface StudentCertificatesSectionProps {
  token: string | null;
  onVerifyCertificate?: (code: string) => void;
  onSessionExpired?: () => void;
  initialCertificates?: CertificateDto[] | null;
}

function formatDateShort(iso?: string | null): string {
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

export function StudentCertificatesSection({
  token,
  onVerifyCertificate,
  onSessionExpired,
  initialCertificates = null,
}: StudentCertificatesSectionProps) {
  const [statusFilter, setStatusFilter] = useState<CertificateStatus | ''>('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<PaginationDto>({
    page: 1,
    limit: 15,
    total: initialCertificates ? initialCertificates.length : 0,
    totalPages: 1,
  });
  const [certificates, setCertificates] = useState<CertificateDto[]>(
    initialCertificates || []
  );
  const [loading, setLoading] = useState(initialCertificates === null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [downloadingCertId, setDownloadingCertId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleApiError = useCallback(
    (err: unknown, fallback: string): string => {
      const status = (err as {status?: number} | null)?.status;
      if (status === 401) {
        onSessionExpired?.();
      }
      return err instanceof Error ? err.message : fallback;
    },
    [onSessionExpired]
  );

  const loadCertificates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentCertificatesApi(token, statusFilter, {
        page,
        limit: 15,
      });
      setCertificates(res.certificates);
      if (res.pagination) {
        setPagination(res.pagination);
      } else {
        setPagination({
          page,
          limit: 15,
          total: res.total ?? res.certificates.length,
          totalPages: 1,
        });
      }
    } catch (err) {
      setError(handleApiError(err, 'Failed to load certificates.'));
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter, page, handleApiError]);

  useEffect(() => {
    if (initialCertificates !== null) {
      return;
    }
    void loadCertificates();
  }, [initialCertificates, loadCertificates]);

  const handleDownloadPdf = async (cert: CertificateDto) => {
    if (cert.status === 'revoked') return;
    setDownloadingCertId(cert._id);
    setActionError(null);
    try {
      const result = await downloadStudentCertificatePdfApi(
        token,
        cert._id,
        cert.certificateCode
      );
      triggerCertificateBlobDownload(result.blob, result.filename);
    } catch (err) {
      setActionError(handleApiError(err, 'Unable to download certificate PDF.'));
    } finally {
      setDownloadingCertId(null);
    }
  };

  const getVerifyHref = (code: string) => `/verify/${encodeURIComponent(code)}`;

  const handleCopyLink = async (code: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    try {
      await navigator.clipboard.writeText(`${origin}${getVerifyHref(code)}`);
      setCopiedCode(code);
      setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
      }, 2000);
    } catch {
      // Clipboard access denied silently ignored
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink-primary">
            My Certificates
          </h1>
          <p className="text-sm text-ink-secondary mt-1">
            Official verified volunteer certificates issued by NGOs after event completion.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCertificates()}
          disabled={loading}
          className="px-3.5 py-2 text-xs font-medium bg-surface border border-border-subtle rounded-lg hover:bg-surface-muted inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-muted rounded-lg w-fit">
        {(
          [
            {value: '', label: 'All Certificates'},
            {value: 'issued', label: 'Issued'},
            {value: 'revoked', label: 'Revoked'},
          ] as const
        ).map((tab) => (
          <button
            key={tab.label}
            type="button"
            onClick={() => {
              setStatusFilter(tab.value);
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              statusFilter === tab.value
                ? 'bg-surface text-ink-primary shadow-sm'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B]">
          {error}
        </div>
      )}

      {actionError && (
        <div className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm text-[#991B1B] flex items-center justify-between gap-4">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-medium underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((k) => (
            <div
              key={k}
              className="h-36 rounded-xl border border-border-subtle bg-surface animate-pulse"
            />
          ))}
        </div>
      ) : certificates.length === 0 ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-8 text-center space-y-2">
          <Award className="w-8 h-8 text-ink-secondary mx-auto opacity-70" />
          <div className="text-sm font-medium text-ink-primary">
            No certificates found
          </div>
          <p className="text-xs text-ink-secondary max-w-md mx-auto">
            {statusFilter
              ? `You have no ${statusFilter} certificates.`
              : 'Certificates will appear here once an organizing NGO issues them after event completion and attendance verification.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {certificates.map((cert) => {
            const isRevoked = cert.status === 'revoked';
            const verifyHref = getVerifyHref(cert.certificateCode);
            return (
              <div
                key={cert._id}
                className="bg-surface border border-border-subtle rounded-xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5 text-xs">
                    <span
                      className={`font-semibold inline-flex items-center gap-1 ${
                        isRevoked ? 'text-[#991B1B]' : 'text-[#166534]'
                      }`}
                    >
                      {isRevoked ? (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      ) : (
                        <FileCheck2 className="w-3.5 h-3.5" />
                      )}
                      {isRevoked ? 'Revoked' : 'Issued'}
                    </span>
                    <span aria-hidden="true" className="text-ink-secondary">
                      ·
                    </span>
                    <span className="font-mono font-semibold text-ink-primary">
                      {cert.certificateCode}
                    </span>
                    <span aria-hidden="true" className="text-ink-secondary">
                      ·
                    </span>
                    <span className="font-mono text-ink-secondary">
                      Issued {formatDateShort(cert.issuedAt)}
                    </span>
                  </div>

                  <h2 className="text-lg font-semibold text-ink-primary">
                    {cert.eventTitle}
                  </h2>

                  <div className="text-sm text-ink-secondary">
                    Issued by{' '}
                    <span className="font-medium text-ink-primary">
                      {cert.ngoName}
                    </span>{' '}
                    <span className="font-mono text-xs">({cert.ngoPlatformId})</span>
                    {cert.signatoryName && (
                      <span className="text-xs text-ink-secondary">
                        {' '}
                        · Signed by {cert.signatoryName}
                        {cert.signatoryDesignation
                          ? ` (${cert.signatoryDesignation})`
                          : ''}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-ink-secondary pt-1">
                    <span>{cert.hoursServed} verified hrs</span>
                    <span className="text-sage font-semibold">
                      {cert.creditsEarned} credits earned
                    </span>
                    <span>
                      Event dates: {formatDateShort(cert.eventStartDate)} –{' '}
                      {formatDateShort(cert.eventEndDate)}
                    </span>
                  </div>

                  {isRevoked && (
                    <div className="mt-2 p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#991B1B]">
                      <span className="font-semibold">
                        Revoked on {formatDateShort(cert.revokedAt)}
                      </span>
                      {cert.revocationReason ? `: ${cert.revocationReason}` : ''}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isRevoked || downloadingCertId === cert._id}
                    onClick={() => void handleDownloadPdf(cert)}
                    className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {isRevoked
                      ? 'PDF Disabled (Revoked)'
                      : downloadingCertId === cert._id
                        ? 'Downloading...'
                        : 'Download PDF'}
                  </button>

                  <a
                    href={verifyHref}
                    onClick={(e) => {
                      if (onVerifyCertificate) {
                        e.preventDefault();
                        onVerifyCertificate(cert.certificateCode);
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Public Verification Link
                  </a>

                  <button
                    type="button"
                    onClick={() => void handleCopyLink(cert.certificateCode)}
                    aria-label={`Copy verification link for ${cert.certificateCode}`}
                    className="px-3 py-2 text-xs font-medium text-ink-secondary bg-surface border border-border-subtle rounded-lg hover:bg-surface-muted inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    {copiedCode === cert.certificateCode ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-sage" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}

          {pagination.totalPages > 1 && (
            <div className="pt-2 flex items-center justify-between text-xs text-ink-secondary">
              <span className="font-mono tabular-nums">
                Page {pagination.page} / {pagination.totalPages} ({pagination.total})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || loading}
                  onClick={() =>
                    setPage((p) => Math.min(pagination.totalPages, p + 1))
                  }
                  className="px-3 py-1.5 border border-border-subtle rounded-lg bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
