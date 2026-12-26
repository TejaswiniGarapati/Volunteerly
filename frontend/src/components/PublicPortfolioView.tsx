import React, {useEffect, useState} from 'react';
import {Award, CheckCircle2, ShieldCheck} from 'lucide-react';
import {fetchPublicPortfolioApi, type PublicPortfolioDto} from '../services/api';

export function PublicPortfolioView({
  slug,
  onBack,
}: {
  slug: string;
  onBack: () => void;
}) {
  const [portfolio, setPortfolio] = useState<PublicPortfolioDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchPublicPortfolioApi(slug)
      .then((res) => {
        if (active) setPortfolio(res.portfolio);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'This portfolio is private or does not exist.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface hover:bg-surface-muted cursor-pointer"
        >
          ← Back to VOLUNTEERLY
        </button>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#2F5C3D]">
          <ShieldCheck className="w-3.5 h-3.5" />
          Verified Activity Only
        </span>
      </div>

      {loading ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-10 text-center text-sm text-ink-secondary">
          Loading volunteer portfolio...
        </div>
      ) : error || !portfolio ? (
        <div className="bg-surface border border-border-subtle rounded-xl p-10 text-center space-y-2">
          <h2 className="text-lg font-semibold text-ink-primary">Portfolio Unavailable</h2>
          <p className="text-xs text-ink-secondary">{error || 'This volunteer portfolio is private.'}</p>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="bg-surface border border-border-subtle rounded-xl p-6 sm:p-8 space-y-4">
            <div>
              <h1 className="text-2xl font-semibold text-ink-primary">{portfolio.fullName}</h1>
              {portfolio.headline && (
                <p className="text-sm text-sage font-medium mt-1">{portfolio.headline}</p>
              )}
              <p className="text-xs text-ink-secondary mt-1">
                {portfolio.institution}
                {portfolio.department ? ` · ${portfolio.department}` : ''}
                {portfolio.yearOfStudy ? ` · ${portfolio.yearOfStudy}` : ''}
              </p>
            </div>
            {portfolio.bio && (
              <p className="text-sm text-ink-secondary leading-relaxed">{portfolio.bio}</p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-[10px] uppercase text-ink-secondary">Verified Hours</div>
                <div className="text-xl font-semibold tabular-nums text-[#2F5C3D]">{portfolio.metrics.verifiedHours}h</div>
              </div>
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-[10px] uppercase text-ink-secondary">Verified Events</div>
                <div className="text-xl font-semibold tabular-nums text-ink-primary">{portfolio.metrics.verifiedEvents}</div>
              </div>
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-[10px] uppercase text-ink-secondary">Certificates</div>
                <div className="text-xl font-semibold tabular-nums text-ink-primary">{portfolio.metrics.issuedCertificates}</div>
              </div>
              <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                <div className="text-[10px] uppercase text-ink-secondary">Credits</div>
                <div className="text-xl font-semibold tabular-nums text-ink-primary">{portfolio.metrics.netCredits}</div>
              </div>
            </div>
          </div>

          {portfolio.skills.length > 0 && (
            <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-3">
              <h2 className="text-sm font-semibold text-ink-primary">Skills</h2>
              <div className="flex flex-wrap gap-2">
                {portfolio.skills.map((skill) => (
                  <span
                    key={skill}
                    className="px-2.5 py-1 text-xs rounded-md border border-border-subtle bg-canvas text-ink-primary"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            </div>
          )}

          {portfolio.badges.length > 0 && (
            <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-3">
              <h2 className="text-sm font-semibold text-ink-primary flex items-center gap-1.5">
                <Award className="w-4 h-4 text-sage" />
                Verified Milestone Badges
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {portfolio.badges.map((b) => (
                  <div key={b.code} className="rounded-lg border border-border-subtle bg-canvas p-3 flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-sage shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-semibold text-ink-primary">{b.label}</div>
                      <div className="text-[11px] text-ink-secondary">{b.description}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {portfolio.completedEvents.length > 0 && (
            <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-3">
              <h2 className="text-sm font-semibold text-ink-primary">Completed Verified Volunteering</h2>
              <div className="space-y-2">
                {portfolio.completedEvents.map((ev, idx) => (
                  <div key={`${ev.title}-${idx}`} className="flex items-center justify-between gap-2 border-b border-border-subtle/60 pb-2 text-xs">
                    <div>
                      <div className="font-medium text-ink-primary">{ev.title}</div>
                      <div className="text-[11px] text-ink-secondary">{ev.category}</div>
                    </div>
                    <div className="tabular-nums font-medium text-ink-primary">{ev.hoursServed}h</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {portfolio.certificates.length > 0 && (
            <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-3">
              <h2 className="text-sm font-semibold text-ink-primary">Issued Certificates</h2>
              <div className="space-y-2">
                {portfolio.certificates.map((cert) => (
                  <div key={cert.certificateCode} className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/60 pb-2 text-xs">
                    <div>
                      <div className="font-medium text-ink-primary">{cert.eventTitle}</div>
                      <div className="text-[11px] text-ink-secondary">
                        {cert.ngoName} · {cert.hoursServed}h
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-sage">{cert.certificateCode}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
