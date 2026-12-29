import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileUp,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  fetchMyComplianceApi,
  submitMyComplianceApi,
  type ComplianceEvaluationDto,
  type ComplianceHistoryEntryDto,
} from '../services/api';

interface ComplianceBannerProps {
  token: string | null;
  role: 'student' | 'ngo';
  onOpenCompletePage: () => void;
  refreshKey?: number;
}

export const ComplianceBanner: React.FC<ComplianceBannerProps> = ({
  token,
  role,
  onOpenCompletePage,
  refreshKey = 0,
}) => {
  const [compliance, setCompliance] = useState<ComplianceEvaluationDto | null>(null);

  useEffect(() => {
    let active = true;
    fetchMyComplianceApi(token)
      .then((res) => {
        if (active) setCompliance(res.compliance);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [token, refreshKey]);

  if (!compliance || compliance.status === 'compliant') {
    return null;
  }

  const isRestricted = compliance.status === 'restricted';
  const isPending = compliance.status === 'pending_review';
  const missingCount = compliance.missingRequirements.length;

  return (
    <div
      role={isRestricted ? 'alert' : 'status'}
      className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        isRestricted
          ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
          : isPending
            ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A]'
            : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
      }`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {isRestricted ? (
          <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
        ) : isPending ? (
          <Clock className="h-5 w-5 shrink-0 mt-0.5" />
        ) : (
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
        )}
        <div className="min-w-0 space-y-0.5 text-xs">
          <div className="font-semibold">
            {isRestricted
              ? 'Compliance deadline passed — selected actions are temporarily restricted'
              : isPending
                ? 'Compliance documents submitted — awaiting administrator review'
                : `Action required: Complete ${missingCount} mandatory ${
                    role === 'ngo' ? 'organization' : 'student'
                  } requirement${missingCount === 1 ? '' : 's'}`}
          </div>
          <p className="opacity-90 leading-relaxed">
            {isPending
              ? 'Your existing Platform ID, password, and history remain intact while an administrator verifies your uploaded documents (uploads are never auto-approved).'
              : compliance.deadlineAt
                ? `Grace period deadline: ${new Date(
                    compliance.deadlineAt
                  ).toLocaleDateString()}${
                    compliance.daysRemaining !== null && compliance.daysRemaining >= 0
                      ? ` (${compliance.daysRemaining} day${
                          compliance.daysRemaining === 1 ? '' : 's'
                        } left)`
                      : ''
                  }. Your existing records and history remain safe.`
                : 'Your existing account, Platform ID, and records remain safe.'}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenCompletePage}
        className={`shrink-0 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
          isRestricted
            ? 'bg-[#991B1B] text-white hover:bg-[#7F1D1D]'
            : isPending
              ? 'bg-white border border-[#93C5FD] text-[#1E3A8A] hover:bg-[#DBEAFE]'
              : 'bg-[#B45309] text-white hover:bg-[#92400E]'
        }`}
      >
        {isPending ? 'View Status' : 'Complete Requirements'}
      </button>
    </div>
  );
};

interface ComplianceCompletionPageProps {
  token: string | null;
  role: 'student' | 'ngo';
  onUpdated?: () => void;
}

export const ComplianceCompletionPage: React.FC<ComplianceCompletionPageProps> = ({
  token,
  role,
  onUpdated,
}) => {
  const [platformId, setPlatformId] = useState<string | null>(null);
  const [compliance, setCompliance] = useState<ComplianceEvaluationDto | null>(null);
  const [history, setHistory] = useState<ComplianceHistoryEntryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{type: 'success' | 'error'; text: string} | null>(null);

  // Student / NGO shared fields
  const [academicDocType, setAcademicDocType] = useState('college_id_card');
  const [academicFile, setAcademicFile] = useState<File | null>(null);

  const [registrationDocType, setRegistrationDocType] = useState('registration_certificate');
  const [registrationFile, setRegistrationFile] = useState<File | null>(null);

  const [identityDocType, setIdentityDocType] = useState<'masked_aadhaar' | 'alternative_identity_proof'>('masked_aadhaar');
  const [identityFile, setIdentityFile] = useState<File | null>(null);
  const [maskedAadhaarConfirmed, setMaskedAadhaarConfirmed] = useState(false);
  const [maskedLast4, setMaskedLast4] = useState('');
  const [alternativeReason, setAlternativeReason] = useState('');
  const [identityConsent, setIdentityConsent] = useState(false);

  const [signingFile, setSigningFile] = useState<File | null>(null);
  const [declarationAccepted, setDeclarationAccepted] = useState(false);

  // Optional missing NGO organization fields
  const [contactPersonName, setContactPersonName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [authorizedSignatoryName, setAuthorizedSignatoryName] = useState('');
  const [authorizedSignatoryDesignation, setAuthorizedSignatoryDesignation] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchMyComplianceApi(token);
      setPlatformId(res.uniquePlatformId);
      setCompliance(res.compliance);
      setHistory(res.history || []);
      setIdentityConsent(Boolean(res.compliance.identityConsentGiven));
      setDeclarationAccepted(Boolean(res.compliance.declarationAccepted));
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not load compliance status.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (identityFile && !identityConsent) {
      setFeedback({
        type: 'error',
        text: 'Please provide explicit consent before uploading an identity verification document.',
      });
      return;
    }
    if (identityFile && identityDocType === 'masked_aadhaar' && !maskedAadhaarConfirmed) {
      setFeedback({
        type: 'error',
        text: 'Please confirm that the uploaded Aadhaar document is masked (first 8 digits hidden).',
      });
      return;
    }

    const fd = new FormData();
    fd.append('declarationAccepted', String(declarationAccepted));
    fd.append('identityConsent', String(identityConsent));
    fd.append('identityDocType', identityDocType);
    fd.append('maskedAadhaarConfirmed', String(maskedAadhaarConfirmed));
    if (maskedLast4.trim()) fd.append('maskedLast4', maskedLast4.trim());
    if (alternativeReason.trim()) fd.append('alternativeIdentityReason', alternativeReason.trim());

    if (role === 'student') {
      fd.append('academicDocType', academicDocType);
      if (academicFile) fd.append('academicProof', academicFile);
    } else {
      fd.append('registrationDocType', registrationDocType);
      if (registrationFile) fd.append('registrationProof', registrationFile);
      if (signingFile) fd.append('signingAuthorityProof', signingFile);
      if (contactPersonName.trim()) fd.append('contactPersonName', contactPersonName.trim());
      if (contactPhone.trim()) fd.append('contactPhone', contactPhone.trim());
      if (city.trim()) fd.append('city', city.trim());
      if (address.trim()) fd.append('address', address.trim());
      if (authorizedSignatoryName.trim()) {
        fd.append('authorizedSignatoryName', authorizedSignatoryName.trim());
      }
      if (authorizedSignatoryDesignation.trim()) {
        fd.append('authorizedSignatoryDesignation', authorizedSignatoryDesignation.trim());
      }
    }
    if (identityFile) fd.append('identityProof', identityFile);

    setSubmitting(true);
    try {
      const res = await submitMyComplianceApi(token, fd);
      setCompliance(res.compliance);
      setAcademicFile(null);
      setRegistrationFile(null);
      setIdentityFile(null);
      setSigningFile(null);
      setFeedback({type: 'success', text: res.message});
      await load();
      onUpdated?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit compliance update.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !compliance) {
    return (
      <div className="rounded-xl border border-border-subtle bg-surface p-6 text-sm text-ink-secondary">
        Loading compliance checklist...
      </div>
    );
  }

  if (!compliance) {
    return (
      <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 text-xs text-[#991B1B]">
        {feedback?.text || 'Unable to load account compliance details.'}
      </div>
    );
  }

  const missingLower = compliance.missingRequirements.map((m) => m.toLowerCase());
  const needsAcademic = missingLower.some((m) => m.includes('college') || m.includes('bonafide'));
  const needsReg = missingLower.some((m) => m.includes('registration'));
  const needsSigning = missingLower.some((m) => m.includes('signing'));
  const needsIdentity = missingLower.some((m) => m.includes('aadhaar') || m.includes('identity'));
  const pendingSlots = (compliance.checklist?.slots || []).filter((s) => s.status === 'pending');

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border-subtle bg-surface p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-ink-primary flex items-center gap-2">
              {compliance.status === 'compliant' ? (
                <ShieldCheck className="h-5 w-5 text-sage" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-[#B45309]" />
              )}
              Complete Account Requirements
            </h2>
            <p className="text-xs text-ink-secondary">
              Platform ID:{' '}
              <span className="font-mono text-ink-primary">
                {platformId || 'Pending assignment'}
              </span>{' '}
              · Your existing password, past participation, and certificates are always preserved.
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold border capitalize ${
              compliance.status === 'compliant'
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                : compliance.status === 'restricted'
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                  : compliance.status === 'pending_review'
                    ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A]'
                    : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
            }`}
          >
            {compliance.status.replace(/_/g, ' ')}
          </span>
        </div>

        {/* Missing / Pending Summary */}
        <div className="grid gap-3 md:grid-cols-2 text-xs">
          <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-2">
            <div className="font-semibold text-ink-primary flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-sage" />
              Allowed Features
            </div>
            <ul className="space-y-1 text-ink-secondary list-disc pl-4">
              {compliance.allowedFeatures.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-2">
            <div className="font-semibold text-ink-primary flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-[#92400E]" />
              Gated After Deadline ({compliance.deadlineAt ? new Date(compliance.deadlineAt).toLocaleDateString() : 'Not set'})
            </div>
            {compliance.restrictedFeatures.length === 0 ? (
              <p className="text-[#166534]">No actions are currently restricted.</p>
            ) : (
              <ul className="space-y-1 text-ink-secondary list-disc pl-4">
                {compliance.restrictedFeatures.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {compliance.missingRequirements.length > 0 && (
          <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#92400E] space-y-1">
            <div className="font-semibold">Missing Mandatory Requirements:</div>
            <ul className="list-disc pl-4 space-y-0.5">
              {compliance.missingRequirements.map((label) => (
                <li key={label}>{label}</li>
              ))}
            </ul>
          </div>
        )}

        {pendingSlots.length > 0 && (
          <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-xs text-[#1E3A8A] space-y-1">
            <div className="font-semibold">Pending Administrator Verification (never auto-approved):</div>
            <ul className="list-disc pl-4 space-y-0.5">
              {pendingSlots.map((slot) => (
                <li key={slot.key}>{slot.label}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="rounded-xl border border-border-subtle bg-surface p-6 space-y-5 text-xs"
      >
        <div className="flex items-center gap-2">
          <FileUp className="h-4 w-4 text-sage" />
          <h3 className="text-sm font-semibold text-ink-primary">
            Upload Missing Documents &amp; Confirm Declarations
          </h3>
        </div>

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            className={`rounded-lg border p-3 ${
              feedback.type === 'success'
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {role === 'student' ? (
          <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
            <div className="font-semibold text-ink-primary">
              1. Student Academic Proof
              {needsAcademic && (
                <span className="ml-2 text-[#991B1B] font-normal">(Required)</span>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-ink-secondary">Document Type</span>
                <select
                  value={academicDocType}
                  onChange={(e) => setAcademicDocType(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                >
                  <option value="college_id_card">Official College ID Card</option>
                  <option value="bonafide_certificate">Bonafide Certificate</option>
                  <option value="letter_of_conduct">Letter of Conduct (LOC)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-ink-secondary">Upload PDF / JPG / PNG</span>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => setAcademicFile(e.target.files?.[0] || null)}
                  className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5"
                />
              </label>
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
              <div className="font-semibold text-ink-primary">
                1. Official NGO Registration Proof
                {needsReg && (
                  <span className="ml-2 text-[#991B1B] font-normal">(Required)</span>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-ink-secondary">Document Type</span>
                  <select
                    value={registrationDocType}
                    onChange={(e) => setRegistrationDocType(e.target.value)}
                    className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                  >
                    <option value="registration_certificate">Registration Certificate</option>
                    <option value="trust_deed">Trust Deed / MOA</option>
                    <option value="government_approval">Government Approval Letter</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-ink-secondary">Upload PDF / JPG / PNG</span>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    onChange={(e) => setRegistrationFile(e.target.files?.[0] || null)}
                    className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5"
                  />
                </label>
              </div>
            </div>

            <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
              <div className="font-semibold text-ink-primary">
                2. Separate Signing-Authority Proof (Mandatory for NGOs)
                {needsSigning && (
                  <span className="ml-2 text-[#991B1B] font-normal">(Required)</span>
                )}
              </div>
              <p className="text-[11px] text-ink-secondary">
                Upload a board resolution, authorization letter, or trustee minutes showing the authorized representative can act and issue certificates. Uploading resets certificate issuance authorization until an admin approves it.
              </p>
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                onChange={(e) => setSigningFile(e.target.files?.[0] || null)}
                className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5"
              />
            </div>

            <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
              <div className="font-semibold text-ink-primary">
                Complete Missing Organization Details (optional if already filled)
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Contact Person Name"
                  value={contactPersonName}
                  onChange={(e) => setContactPersonName(e.target.value)}
                  className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                />
                <input
                  type="text"
                  placeholder="Contact Phone"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                />
                <input
                  type="text"
                  placeholder="City"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                />
                <input
                  type="text"
                  placeholder="Address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                />
                <input
                  type="text"
                  placeholder="Authorized Signatory Name"
                  value={authorizedSignatoryName}
                  onChange={(e) => setAuthorizedSignatoryName(e.target.value)}
                  className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                />
                <input
                  type="text"
                  placeholder="Authorized Signatory Designation"
                  value={authorizedSignatoryDesignation}
                  onChange={(e) => setAuthorizedSignatoryDesignation(e.target.value)}
                  className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                />
              </div>
            </div>
          </>
        )}

        <div className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3">
          <div className="font-semibold text-ink-primary">
            {role === 'student' ? '2.' : '3.'} Masked Aadhaar or Authorized Identity Proof
            {needsIdentity && (
              <span className="ml-2 text-[#991B1B] font-normal">(Required)</span>
            )}
          </div>
          <p className="text-[11px] text-ink-secondary">
            Unmasked Aadhaar images and full 12-digit numbers are strictly rejected. Never enter your full Aadhaar number.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              value={identityDocType}
              onChange={(e) =>
                setIdentityDocType(
                  e.target.value === 'alternative_identity_proof'
                    ? 'alternative_identity_proof'
                    : 'masked_aadhaar'
                )
              }
              className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
            >
              <option value="masked_aadhaar">Masked Aadhaar (preferred)</option>
              <option value="alternative_identity_proof">Alternative ID Proof</option>
            </select>
            <input
              type="text"
              maxLength={4}
              placeholder="Last 4 digits only (optional)"
              value={maskedLast4}
              onChange={(e) => setMaskedLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 font-mono"
            />
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setIdentityFile(e.target.files?.[0] || null)}
              className="rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5"
            />
          </div>

          {identityDocType === 'alternative_identity_proof' && (
            <input
              type="text"
              placeholder="Brief reason for using alternative authorized identity proof..."
              value={alternativeReason}
              onChange={(e) => setAlternativeReason(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
            />
          )}

          {identityDocType === 'masked_aadhaar' && (
            <label className="flex items-start gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={maskedAadhaarConfirmed}
                onChange={(e) => setMaskedAadhaarConfirmed(e.target.checked)}
                className="mt-0.5 accent-sage shrink-0"
              />
              <span>
                I confirm that the Aadhaar document I am uploading is masked (first 8 digits obscured) and contains no unmasked full Aadhaar number.
              </span>
            </label>
          )}

          <label className="flex items-start gap-2 cursor-pointer text-[11px]">
            <input
              type="checkbox"
              checked={identityConsent}
              onChange={(e) => setIdentityConsent(e.target.checked)}
              className="mt-0.5 accent-sage shrink-0"
            />
            <span>
              I explicitly consent to Volunteerly storing this restricted document securely for administrator verification only.
            </span>
          </label>
        </div>

        <label className="flex items-start gap-2 cursor-pointer text-[11px] bg-canvas border border-border-subtle rounded-lg p-3.5">
          <input
            type="checkbox"
            checked={declarationAccepted}
            onChange={(e) => setDeclarationAccepted(e.target.checked)}
            className="mt-0.5 accent-sage shrink-0"
          />
          <span>
            I declare that all submitted details and documents are accurate, authentic, and belong to me or my authorized organization.
          </span>
        </label>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-lg bg-sage text-white font-medium hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Submitting...' : 'Submit Compliance Update'}
          </button>
        </div>
      </form>

      {history.length > 0 && (
        <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-2.5 text-xs">
          <h3 className="text-sm font-semibold text-ink-primary">Submission History</h3>
          <div className="divide-y divide-border-subtle">
            {history.map((item, idx) => (
              <div key={`${item.at}-${idx}`} className="py-2 flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-semibold text-ink-primary">
                    {item.action.replace(/_/g, ' ')}
                  </span>
                  {item.note && <span className="text-ink-secondary"> — {item.note}</span>}
                </div>
                <span className="text-[11px] text-ink-secondary">
                  {new Date(item.at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
