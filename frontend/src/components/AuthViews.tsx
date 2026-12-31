import {useState, type FormEvent} from 'react';
import {useAuth} from '../context/AuthContext';
import {
  changePassword,
  login,
  registerNgo,
  registerStudent,
  resubmitDocuments,
} from '../services/api';
import {SectorInterestPicker} from './SectorInterestPicker';
import {
  EMPTY_TEACHING_PREFERENCES,
  TeachingPreferencesFields,
} from './TeachingPreferencesFields';
import {type TeachingPreferencesDto} from '../utils/volunteeringSectors';
import {
  MONTH_NAMES,
  buildGraduationYearOptions,
  type VolunteeringSector,
} from '../utils/volunteeringSectors';
import {WeeklyAvailabilityEditor} from './WeeklyAvailabilityEditor';
import {
  EMPTY_WEEKLY_AVAILABILITY,
  validateWeeklyAvailabilityClient,
  type WeeklyAvailabilityDto,
} from '../utils/volunteerAvailability';

export function SignInPanel({
  onSwitchToRegister,
  onSwitchToResubmit,
}: {
  onSwitchToRegister: () => void;
  onSwitchToResubmit: () => void;
}) {
  const {setSession} = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await login({identifier, password});
      await setSession({
        token: res.token,
        user: res.user,
        mustChangePassword: res.mustChangePassword,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto">
      <div className="bg-surface border border-border-subtle rounded-xl p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5">
          <h2 className="text-xl font-semibold text-ink-primary">
            Sign in to VOLUNTEERLY
          </h2>
          <p className="text-sm text-ink-secondary">
            Enter your registered email or assigned Unique Platform ID (e.g.{' '}
            <span className="font-mono text-xs text-ink-primary">
              VOL-STU-2026-0001
            </span>
            ) and password. First-time approved users must reset their 48-hour single-use temporary password.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSignIn} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="login-identifier"
              className="block text-sm font-medium text-ink-primary"
            >
              Email or Unique Platform ID
            </label>
            <input
              id="login-identifier"
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="student@college.edu or VOL-STU-2026-0001"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink-primary focus:outline-none focus:border-sage"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-ink-primary"
            >
              Password or Temporary Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink-primary focus:outline-none focus:border-sage"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="pt-4 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3 text-xs text-ink-secondary">
          <button
            type="button"
            onClick={onSwitchToRegister}
            className="font-medium text-sage hover:underline cursor-pointer"
          >
            Register as Student or NGO
          </button>
          <button
            type="button"
            onClick={onSwitchToResubmit}
            className="font-medium text-ink-primary hover:underline cursor-pointer"
          >
            Upload Requested Documents
          </button>
        </div>
      </div>
    </div>
  );
}

export function ForcedPasswordChangeView() {
  const {token, user, setSession, signOut} = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await changePassword(token, {newPassword});
      await setSession({
        token: res.token,
        user: res.user,
        mustChangePassword: res.mustChangePassword,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password update failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto bg-surface border border-border-subtle rounded-xl p-6 sm:p-8 space-y-6">
      <div className="space-y-2">
        <div className="text-xs font-medium text-[#D97706]">
          First-Login Security Gate · Password Change Required
        </div>
        <h2 className="text-xl font-semibold text-ink-primary">
          Set Your Permanent Password
        </h2>
        <p className="text-sm text-ink-secondary">
          Your single-use temporary password for{' '}
          <span className="font-mono text-xs text-ink-primary">
            {user?.uniquePlatformId || user?.email}
          </span>{' '}
          has been consumed. Create a permanent password to unlock your workspace.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="block text-sm font-medium text-ink-primary">
            New Permanent Password
          </label>
          <input
            type="password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Min 8 chars, upper, lower, digit, symbol"
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink-primary focus:outline-none focus:border-sage"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-sm font-medium text-ink-primary">
            Confirm New Password
          </label>
          <input
            type="password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter new password"
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink-primary focus:outline-none focus:border-sage"
          />
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 py-2.5 px-4 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Updating...' : 'Save Permanent Password'}
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            className="py-2.5 px-4 text-sm font-medium text-ink-secondary border border-border-subtle rounded-lg hover:bg-surface-muted transition-colors cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </form>
    </div>
  );
}

export function RegistrationPortal() {
  const [roleTab, setRoleTab] = useState<'student' | 'ngo'>('student');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Student fields
  const [fullName, setFullName] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [institution, setInstitution] = useState('');
  const [department, setDepartment] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState('2nd Year');
  const [studentRollNumber, setStudentRollNumber] = useState('');
  const [studentDocType, setStudentDocType] = useState<
    'college_id_card' | 'bonafide_certificate' | 'letter_of_conduct'
  >('college_id_card');
  const [studentAcademicFile, setStudentAcademicFile] = useState<File | null>(null);
  const [studentIdentityMethod, setStudentIdentityMethod] = useState<
    'masked_aadhaar' | 'alternative_identity_proof'
  >('masked_aadhaar');
  const [studentIdentityFile, setStudentIdentityFile] = useState<File | null>(null);
  const [studentMaskedConfirmed, setStudentMaskedConfirmed] = useState(false);
  const [studentMaskedLast4, setStudentMaskedLast4] = useState('');
  const [studentAltReason, setStudentAltReason] = useState('');
  const [studentIdentityConsent, setStudentIdentityConsent] = useState(false);
  const [skills, setSkills] = useState('');
  const [bio, setBio] = useState('');
  const [graduationMonth, setGraduationMonth] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [interestedSectors, setInterestedSectors] = useState<VolunteeringSector[]>([]);
  const [sectorOtherDescription, setSectorOtherDescription] = useState('');
  const [teachingPreferences, setTeachingPreferences] = useState<TeachingPreferencesDto>({
    ...EMPTY_TEACHING_PREFERENCES,
  });
  const [weeklyAvailability, setWeeklyAvailability] = useState<WeeklyAvailabilityDto>({
    ...EMPTY_WEEKLY_AVAILABILITY,
  });
  const [showAvailabilitySignup, setShowAvailabilitySignup] = useState(false);

  // NGO fields
  const [organizationName, setOrganizationName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [organizationType, setOrganizationType] = useState<
    | 'Section 8 Company'
    | 'Registered Society'
    | 'Registered Trust'
    | 'NGO with NGO Darpan ID'
    | 'FCRA Registered Association'
  >('Section 8 Company');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [district, setDistrict] = useState('');
  const [registrationYear, setRegistrationYear] = useState('');
  const [registeringAuthority, setRegisteringAuthority] = useState('');
  const [incorporationDate, setIncorporationDate] = useState('');
  const [optionalDarpanId, setOptionalDarpanId] = useState('');
  const [optionalFcraNumber, setOptionalFcraNumber] = useState('');
  const [fcraValidUntil, setFcraValidUntil] = useState('');
  const [fcraCategory, setFcraCategory] = useState('');
  const [address, setAddress] = useState('');
  const [contactPersonName, setContactPersonName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [authorizedSignatoryName, setAuthorizedSignatoryName] = useState('');
  const [authorizedSignatoryDesignation, setAuthorizedSignatoryDesignation] = useState('');
  const [ngoEmail, setNgoEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [missionStatement, setMissionStatement] = useState('');
  const [ngoDocType, setNgoDocType] = useState('registration_certificate');
  const [ngoRegistrationFile, setNgoRegistrationFile] = useState<File | null>(null);
  const [ngoIdentityMethod, setNgoIdentityMethod] = useState<
    'masked_aadhaar' | 'alternative_identity_proof'
  >('masked_aadhaar');
  const [ngoIdentityFile, setNgoIdentityFile] = useState<File | null>(null);
  const [ngoMaskedConfirmed, setNgoMaskedConfirmed] = useState(false);
  const [ngoMaskedLast4, setNgoMaskedLast4] = useState('');
  const [ngoAltReason, setNgoAltReason] = useState('');
  const [ngoIdentityConsent, setNgoIdentityConsent] = useState(false);
  const [ngoSigningAuthorityFile, setNgoSigningAuthorityFile] = useState<File | null>(null);

  function containsFullAadhaarClient(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return false;
    return /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(trimmed) || /\d{12}/.test(trimmed.replace(/[\s-]/g, ''));
  }

  function validateSingleFile(file: File | null, label: string): string | null {
    if (!file) return `${label} is required.`;
    if (file.size === 0) return `${label} ("${file.name}") is empty (0 bytes).`;
    if (file.size > 5 * 1024 * 1024) {
      return `${label} ("${file.name}") exceeds the 5 MB limit.`;
    }
    const lower = file.name.toLowerCase();
    if (
      !lower.endsWith('.pdf') &&
      !lower.endsWith('.jpg') &&
      !lower.endsWith('.jpeg') &&
      !lower.endsWith('.png')
    ) {
      return `${label} must be a PDF, JPG, or PNG file.`;
    }
    if (containsFullAadhaarClient(file.name)) {
      return `Filename for ${label} appears to contain a full 12-digit Aadhaar number. Rename it and upload only a masked copy.`;
    }
    return null;
  }
  async function handleStudentSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const missing: string[] = [];
    if (!studentAcademicFile) {
      missing.push('College ID Card, Bonafide Certificate, or Letter of Conduct');
    }
    if (!studentIdentityFile) {
      missing.push(
        studentIdentityMethod === 'masked_aadhaar'
          ? 'Masked Aadhaar document'
          : 'Alternative identity verification document'
      );
    }
    if (missing.length > 0) {
      setError(`Missing mandatory documents: ${missing.join(' and ')}.`);
      return;
    }

    const acadErr = validateSingleFile(studentAcademicFile, 'Academic proof document');
    if (acadErr) {
      setError(acadErr);
      return;
    }
    const idErr = validateSingleFile(
      studentIdentityFile,
      studentIdentityMethod === 'masked_aadhaar'
        ? 'Masked Aadhaar document'
        : 'Alternative identity document'
    );
    if (idErr) {
      setError(idErr);
      return;
    }
    if (!studentIdentityConsent) {
      setError('Please provide explicit consent for privacy-preserving identity verification.');
      return;
    }
    if (studentIdentityMethod === 'masked_aadhaar') {
      if (!studentMaskedConfirmed) {
        setError(
          'Confirm that your uploaded Aadhaar copy is masked (first 8 digits hidden/redacted).'
        );
        return;
      }
      if (studentMaskedLast4.trim() && !/^\d{4}$/.test(studentMaskedLast4.trim())) {
        setError('Optional Aadhaar last 4 digits must be exactly 4 digits.');
        return;
      }
    } else if (studentAltReason.trim().length < 10) {
      setError('Provide at least 10 characters explaining why you are using alternative verification.');
      return;
    }
    if (
      containsFullAadhaarClient(studentAltReason) ||
      containsFullAadhaarClient(studentMaskedLast4) ||
      containsFullAadhaarClient(bio) ||
      containsFullAadhaarClient(skills)
    ) {
      setError('Do not enter full 12-digit Aadhaar numbers in any text field.');
      return;
    }

    if (!graduationMonth || !graduationYear) {
      setError('Please select both your Graduation Month and Graduation Year.');
      return;
    }

    if (interestedSectors.length < 1 || interestedSectors.length > 4) {
      setError('Please select between 1 and 4 volunteering sectors.');
      return;
    }
    if (interestedSectors.includes('Other') && sectorOtherDescription.trim().length < 3) {
      setError('Please provide a short description (at least 3 characters) for "Other" sector.');
      return;
    }
    const hasEducation = interestedSectors.includes('Education');
    if (hasEducation) {
      if (teachingPreferences.subjects.length === 0) {
        setError('Please select at least one subject you can teach.');
        return;
      }
      if (teachingPreferences.classGroups.length === 0) {
        setError('Please select at least one class or age group you can teach.');
        return;
      }
      if (!teachingPreferences.experienceLevel) {
        setError('Please select your teaching experience level (beginners are welcome).');
        return;
      }
      if (teachingPreferences.preferredLanguages.length === 0) {
        setError('Please select at least one preferred teaching language.');
        return;
      }
    }

    const fd = new FormData();
    fd.append('fullName', fullName);
    fd.append('email', studentEmail);
    fd.append('phone', phone);
    fd.append('institution', institution);
    fd.append('department', department);
    fd.append('yearOfStudy', yearOfStudy);
    fd.append('graduationMonth', graduationMonth);
    fd.append('graduationYear', graduationYear);
    fd.append('interestedSectors', JSON.stringify(interestedSectors));
    if (interestedSectors.includes('Other')) {
      fd.append('sectorOtherDescription', sectorOtherDescription.trim());
    }
    if (hasEducation) {
      fd.append('teachingPreferences', JSON.stringify(teachingPreferences));
    }
    if (weeklyAvailability.days.length > 0) {
      const availErr = validateWeeklyAvailabilityClient(weeklyAvailability, true);
      if (availErr) {
        setError(availErr);
        return;
      }
      fd.append(
        'weeklyAvailability',
        JSON.stringify({...weeklyAvailability, configured: true})
      );
    }
    fd.append('studentRollNumber', studentRollNumber);
    fd.append('docType', studentDocType);
    fd.append('academicDocType', studentDocType);
    fd.append('identityDocType', studentIdentityMethod);
    fd.append('identityConsent', 'true');
    if (studentIdentityMethod === 'masked_aadhaar') {
      fd.append('maskedAadhaarConfirmed', 'true');
      if (studentMaskedLast4.trim()) fd.append('maskedLast4', studentMaskedLast4.trim());
    } else {
      fd.append('alternativeIdentityReason', studentAltReason.trim());
    }
    fd.append('skills', skills);
    fd.append('bio', bio);
    fd.append('academicProof', studentAcademicFile!);
    fd.append('identityProof', studentIdentityFile!);

    setSubmitting(true);
    try {
      const res = await registerStudent(fd);
      setSuccessMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Student registration failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleNgoSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const missing: string[] = [];
    if (!ngoRegistrationFile) {
      missing.push('Official NGO registration proof');
    }
    if (!ngoIdentityFile) {
      missing.push(
        ngoIdentityMethod === 'masked_aadhaar'
          ? 'Representative masked Aadhaar document'
          : 'Representative alternative identity document'
      );
    }
    if (!ngoSigningAuthorityFile) {
      missing.push('Separate signing-authority proof');
    }
    if (missing.length > 0) {
      setError(`Missing mandatory documents: ${missing.join(', ')}.`);
      return;
    }

    const regErr = validateSingleFile(ngoRegistrationFile, 'NGO registration proof');
    if (regErr) {
      setError(regErr);
      return;
    }
    const idErr = validateSingleFile(
      ngoIdentityFile,
      ngoIdentityMethod === 'masked_aadhaar'
        ? 'Representative masked Aadhaar'
        : 'Representative alternative identity proof'
    );
    if (idErr) {
      setError(idErr);
      return;
    }
    const sigErr = validateSingleFile(ngoSigningAuthorityFile, 'Signing-authority proof');
    if (sigErr) {
      setError(sigErr);
      return;
    }
    if (!ngoIdentityConsent) {
      setError(
        'Please provide explicit consent for privacy-preserving representative identity verification.'
      );
      return;
    }
    if (ngoIdentityMethod === 'masked_aadhaar') {
      if (!ngoMaskedConfirmed) {
        setError(
          'Confirm that the representative Aadhaar copy is masked (first 8 digits hidden/redacted).'
        );
        return;
      }
      if (ngoMaskedLast4.trim() && !/^\d{4}$/.test(ngoMaskedLast4.trim())) {
        setError('Optional Aadhaar last 4 digits must be exactly 4 digits.');
        return;
      }
    } else if (ngoAltReason.trim().length < 10) {
      setError('Provide at least 10 characters explaining why alternative verification is used.');
      return;
    }
    if (
      containsFullAadhaarClient(ngoAltReason) ||
      containsFullAadhaarClient(ngoMaskedLast4) ||
      containsFullAadhaarClient(missionStatement)
    ) {
      setError('Do not enter full 12-digit Aadhaar numbers in any text field.');
      return;
    }

    const fd = new FormData();
    fd.append('organizationName', organizationName);
    fd.append('registrationNumber', registrationNumber);
    fd.append('organizationType', organizationType);
    fd.append('city', city);
    if (stateName.trim()) fd.append('state', stateName.trim());
    if (district.trim()) fd.append('district', district.trim());
    if (registrationYear.trim()) fd.append('registrationYear', registrationYear.trim());
    if (registeringAuthority.trim()) {
      fd.append('registeringAuthority', registeringAuthority.trim());
    }
    if (incorporationDate.trim()) fd.append('incorporationDate', incorporationDate.trim());
    if (optionalDarpanId.trim() && organizationType !== 'NGO with NGO Darpan ID') {
      fd.append('darpanId', optionalDarpanId.trim());
    }
    if (
      optionalFcraNumber.trim() &&
      organizationType !== 'FCRA Registered Association'
    ) {
      fd.append('fcraRegistrationNumber', optionalFcraNumber.trim());
    }
    if (fcraValidUntil.trim()) fd.append('fcraValidUntil', fcraValidUntil.trim());
    if (fcraCategory.trim()) fd.append('fcraCategory', fcraCategory.trim());
    fd.append('address', address);
    fd.append('contactPersonName', contactPersonName);
    fd.append('contactPhone', contactPhone);
    if (authorizedSignatoryName.trim()) {
      fd.append('authorizedSignatoryName', authorizedSignatoryName.trim());
    }
    if (authorizedSignatoryDesignation.trim()) {
      fd.append('authorizedSignatoryDesignation', authorizedSignatoryDesignation.trim());
    }
    fd.append('email', ngoEmail);
    fd.append('website', website);
    fd.append('missionStatement', missionStatement);
    fd.append('docType', ngoDocType);
    fd.append('registrationDocType', ngoDocType);
    fd.append('identityDocType', ngoIdentityMethod);
    fd.append('identityConsent', 'true');
    if (ngoIdentityMethod === 'masked_aadhaar') {
      fd.append('maskedAadhaarConfirmed', 'true');
      if (ngoMaskedLast4.trim()) fd.append('maskedLast4', ngoMaskedLast4.trim());
    } else {
      fd.append('alternativeIdentityReason', ngoAltReason.trim());
    }
    fd.append('registrationProof', ngoRegistrationFile!);
    fd.append('identityProof', ngoIdentityFile!);
    fd.append('signingAuthorityProof', ngoSigningAuthorityFile!);

    setSubmitting(true);
    try {
      const res = await registerNgo(fd);
      setSuccessMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'NGO registration failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-6 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border-subtle pb-5">
        <div>
          <h2 className="text-xl font-semibold text-ink-primary">
            Apply for Platform Verification
          </h2>
          <p className="text-sm text-ink-secondary mt-1">
            All proof documents are uploaded privately to Cloudinary. Unique IDs and single-use temporary credentials are emailed after Administrator verification.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-lg border border-border-subtle shrink-0">
          <button
            type="button"
            onClick={() => {
              setRoleTab('student');
              setError(null);
              setSuccessMsg(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              roleTab === 'student'
                ? 'bg-surface text-ink-primary shadow-sm'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Student Volunteer
          </button>
          <button
            type="button"
            onClick={() => {
              setRoleTab('ngo');
              setError(null);
              setSuccessMsg(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              roleTab === 'ngo'
                ? 'bg-surface text-ink-primary shadow-sm'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            NGO Organizer
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]"
        >
          {error}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-4 text-sm text-[#166534]"
        >
          {successMsg}
        </div>
      )}

      {roleTab === 'student' ? (
        <form onSubmit={handleStudentSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">Academic Email</label>
            <input
              type="email"
              required
              value={studentEmail}
              onChange={(e) => setStudentEmail(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">Phone Number</label>
            <input
              type="text"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Official College Roll Number (Required)
            </label>
            <input
              type="text"
              required
              value={studentRollNumber}
              onChange={(e) => setStudentRollNumber(e.target.value)}
              placeholder="e.g. 23CSE104"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              College / Institution Name
            </label>
            <input
              type="text"
              required
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">Department</label>
            <input
              type="text"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">Year of Study</label>
            <select
              value={yearOfStudy}
              onChange={(e) => setYearOfStudy(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            >
              <option value="1st Year">1st Year</option>
              <option value="2nd Year">2nd Year</option>
              <option value="3rd Year">3rd Year</option>
              <option value="4th Year">4th Year</option>
              <option value="Postgraduate">Postgraduate</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Proof Document Type
            </label>
            <select
              value={studentDocType}
              onChange={(e) =>
                setStudentDocType(
                  e.target.value as 'college_id_card' | 'bonafide_certificate'
                )
              }
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            >
              <option value="college_id_card">College ID Card</option>
              <option value="bonafide_certificate">Bonafide Certificate</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Graduation Month *
            </label>
            <select
              required
              value={graduationMonth}
              onChange={(e) => setGraduationMonth(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            >
              <option value="">Select month</option>
              {MONTH_NAMES.map((m, idx) => (
                <option key={m} value={String(idx + 1)}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Graduation Year *
            </label>
            <select
              required
              value={graduationYear}
              onChange={(e) => setGraduationYear(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            >
              <option value="">Select year</option>
              {buildGraduationYearOptions().map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 rounded-xl border border-border-subtle bg-canvas/60 p-4 space-y-4">
            <SectorInterestPicker
              selected={interestedSectors}
              onChange={setInterestedSectors}
              label="Select Your Volunteering Sectors"
              helperText="Mandatory: select between 1 and 4 sectors. These power personalized event and ongoing programme alerts. You can update them anytime in your profile."
              minSelected={1}
              maxSelected={4}
              required
              otherDescription={sectorOtherDescription}
              onOtherDescriptionChange={setSectorOtherDescription}
            />
            {interestedSectors.includes('Education') && (
              <TeachingPreferencesFields
                value={teachingPreferences}
                onChange={setTeachingPreferences}
                required
              />
            )}
            <div className="pt-3 border-t border-border-subtle space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-ink-primary">
                    My Volunteering Availability (Optional now — required for recurring programmes)
                  </div>
                  <p className="text-[11px] text-ink-secondary">
                    Declare the days and time windows you are usually free so NGOs can match you accurately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAvailabilitySignup((v) => !v)}
                  className="px-2.5 py-1 text-xs font-medium rounded-lg border border-border-subtle bg-surface hover:bg-surface-muted cursor-pointer"
                >
                  {showAvailabilitySignup ? 'Hide' : weeklyAvailability.days.length > 0 ? 'Edit' : 'Add now'}
                </button>
              </div>
              {showAvailabilitySignup && (
                <WeeklyAvailabilityEditor
                  value={weeklyAvailability}
                  onChange={setWeeklyAvailability}
                  required={false}
                />
              )}
            </div>
          </div>
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Skills (comma-separated, optional)
            </label>
            <input
              type="text"
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
              placeholder="First Aid, Event Logistics, Teaching"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>

          {/* Student Mandatory Document Uploads */}
          <div className="md:col-span-2 rounded-xl border border-border-subtle bg-surface-muted p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink-primary">
                  Mandatory Verification Documents (Both Required)
                </h3>
                <p className="text-[11px] text-ink-secondary mt-0.5">
                  Stored privately in Cloudinary with restricted admin-only access. Uploading documents never grants verification badges automatically.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] font-medium">
                <span
                  className={`px-2 py-0.5 rounded border ${
                    studentAcademicFile
                      ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  1. Academic Proof: {studentAcademicFile ? 'Ready' : 'Missing'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded border ${
                    studentIdentityFile &&
                    studentIdentityConsent &&
                    (studentIdentityMethod === 'alternative_identity_proof'
                      ? studentAltReason.trim().length >= 10
                      : studentMaskedConfirmed)
                      ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  2. Identity Proof:{' '}
                  {studentIdentityFile ? 'File selected' : 'Missing'}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-ink-primary">
                Requirement 1 · Academic Proof (Upload at least one)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <select
                  aria-label="Academic proof document type"
                  value={studentDocType}
                  onChange={(e) =>
                    setStudentDocType(
                      e.target.value as
                        | 'college_id_card'
                        | 'bonafide_certificate'
                        | 'letter_of_conduct'
                    )
                  }
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs focus:outline-none focus:border-sage"
                >
                  <option value="college_id_card">Official College ID Card</option>
                  <option value="bonafide_certificate">Bonafide Certificate</option>
                  <option value="letter_of_conduct">Letter of Conduct (LOC)</option>
                </select>
                <input
                  type="file"
                  required
                  accept=".pdf,.jpg,.jpeg,.png"
                  aria-label="Upload academic proof document"
                  onChange={(e) => setStudentAcademicFile(e.target.files?.[0] || null)}
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
                />
              </div>
              {studentAcademicFile ? (
                <p className="text-[11px] text-[#166534]">
                  Selected: {studentAcademicFile.name} ({(studentAcademicFile.size / 1024).toFixed(1)} KB)
                </p>
              ) : (
                <p className="text-[11px] text-[#92400E]">
                  Required: Upload PDF, JPG, or PNG (max 5 MB).
                </p>
              )}
            </div>

            <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-ink-primary">
                  Requirement 2 · Identity Verification (Masked Aadhaar or Alternative)
                </div>
                <select
                  aria-label="Student identity verification method"
                  value={studentIdentityMethod}
                  onChange={(e) =>
                    setStudentIdentityMethod(
                      e.target.value as 'masked_aadhaar' | 'alternative_identity_proof'
                    )
                  }
                  className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
                >
                  <option value="masked_aadhaar">Masked Aadhaar (Recommended)</option>
                  <option value="alternative_identity_proof">
                    Alternative Verification (Cannot provide Aadhaar)
                  </option>
                </select>
              </div>

              {studentIdentityMethod === 'masked_aadhaar' ? (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-ink-secondary">
                    Upload a <strong>masked Aadhaar</strong> with the first 8 digits hidden/redacted. Unmasked Aadhaar images and full 12-digit numbers are strictly rejected and never stored.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="file"
                      required
                      accept=".pdf,.jpg,.jpeg,.png"
                      aria-label="Upload masked Aadhaar document"
                      onChange={(e) => setStudentIdentityFile(e.target.files?.[0] || null)}
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={studentMaskedLast4}
                      onChange={(e) =>
                        setStudentMaskedLast4(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="Optional last 4 digits only (e.g. 4321)"
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={studentMaskedConfirmed}
                      onChange={(e) => setStudentMaskedConfirmed(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-sage"
                    />
                    <span>
                      I confirm this Aadhaar copy is masked (first 8 digits completely hidden/redacted).
                    </span>
                  </label>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-ink-secondary">
                    If you cannot provide Aadhaar, upload an alternative official ID (e.g., Passport, Voter ID, Driving License, or signed college identity letter) for manual admin review.
                  </p>
                  <input
                    type="file"
                    required
                    accept=".pdf,.jpg,.jpeg,.png"
                    aria-label="Upload alternative identity document"
                    onChange={(e) => setStudentIdentityFile(e.target.files?.[0] || null)}
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
                  />
                  <textarea
                    rows={2}
                    required
                    value={studentAltReason}
                    onChange={(e) => setStudentAltReason(e.target.value)}
                    placeholder="Briefly explain why you are using alternative identity verification (min 10 chars, do not enter any Aadhaar number)."
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
                  />
                </div>
              )}

              <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer pt-1 border-t border-border-subtle">
                <input
                  type="checkbox"
                  checked={studentIdentityConsent}
                  onChange={(e) => setStudentIdentityConsent(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-sage"
                />
                <span>
                  I explicitly consent to authorized Volunteerly administrators reviewing this restricted identity document solely for platform verification.
                </span>
              </label>
            </div>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Uploading & Submitting...' : 'Submit Student Application'}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleNgoSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Primary Legal Registration Type (Required)
            </label>
            <select
              value={organizationType}
              onChange={(e) =>
                setOrganizationType(
                  e.target.value as
                    | 'Section 8 Company'
                    | 'Registered Society'
                    | 'Registered Trust'
                    | 'NGO with NGO Darpan ID'
                    | 'FCRA Registered Association'
                )
              }
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            >
              <option value="Section 8 Company">Section 8 Company (MCA / CIN)</option>
              <option value="Registered Society">Registered Society (State Registrar)</option>
              <option value="Registered Trust">Registered Trust (Sub-Registrar / Charity Comm.)</option>
              <option value="NGO with NGO Darpan ID">NGO with NGO Darpan ID (NITI Aayog)</option>
              <option value="FCRA Registered Association">FCRA Registered Association (MHA)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              {organizationType === 'Section 8 Company'
                ? 'Company Legal Name (Required)'
                : organizationType === 'Registered Society'
                  ? 'Registered Society Name (Required)'
                  : organizationType === 'Registered Trust'
                    ? 'Registered Trust Name (Required)'
                    : organizationType === 'FCRA Registered Association'
                      ? 'FCRA Association Name (Required)'
                      : 'Organization Legal Name (Required)'}
            </label>
            <input
              type="text"
              required
              value={organizationName}
              onChange={(e) => setOrganizationName(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              {organizationType === 'Section 8 Company'
                ? 'Corporate Identification Number (21-char CIN, Required)'
                : organizationType === 'Registered Society'
                  ? 'Society Registration Number (Required)'
                  : organizationType === 'Registered Trust'
                    ? 'Trust Registration / Deed Number (Required)'
                    : organizationType === 'NGO with NGO Darpan ID'
                      ? 'NGO Darpan Unique ID (e.g. AP/2020/0251111, Required)'
                      : 'FCRA Registration Number (Required)'}
            </label>
            <input
              type="text"
              required
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder={
                organizationType === 'Section 8 Company'
                  ? 'e.g. U85100DL2020NPL123456'
                  : organizationType === 'NGO with NGO Darpan ID'
                    ? 'e.g. AP/2020/0251111'
                    : organizationType === 'FCRA Registered Association'
                      ? 'e.g. 231661489'
                      : 'e.g. SOC/AP/2021/1042'
              }
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-sage"
            />
            {organizationType === 'Section 8 Company' && (
              <p className="text-[11px] text-ink-secondary">
                Validated for 21-char Indian CIN format and reviewed manually by an administrator against official MCA records or an imported MCA dataset snapshot.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">Official Email</label>
            <input
              type="email"
              required
              value={ngoEmail}
              onChange={(e) => setNgoEmail(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Contact Person Name
            </label>
            <input
              type="text"
              required
              value={contactPersonName}
              onChange={(e) => setContactPersonName(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">Contact Phone</label>
            <input
              type="text"
              required
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Certificate Authorized Signatory Name (Optional)
            </label>
            <input
              type="text"
              value={authorizedSignatoryName}
              onChange={(e) => setAuthorizedSignatoryName(e.target.value)}
              placeholder="Defaults to Contact Person Name"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Authorized Signatory Designation (Optional)
            </label>
            <input
              type="text"
              value={authorizedSignatoryDesignation}
              onChange={(e) => setAuthorizedSignatoryDesignation(e.target.value)}
              placeholder="e.g. Secretary / Program Director"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">City</label>
            <input
              type="text"
              required
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              {organizationType === 'Section 8 Company' ||
              organizationType === 'Registered Society' ||
              organizationType === 'Registered Trust'
                ? 'Registered State (Required)'
                : 'Registered State (Optional)'}
            </label>
            <input
              type="text"
              required={
                organizationType === 'Section 8 Company' ||
                organizationType === 'Registered Society' ||
                organizationType === 'Registered Trust'
              }
              value={stateName}
              onChange={(e) => setStateName(e.target.value)}
              placeholder="e.g. Andhra Pradesh, Delhi, Maharashtra"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>

          {organizationType === 'Registered Society' && (
            <>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-ink-primary">
                  Registration District (Required)
                </label>
                <input
                  type="text"
                  required
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="e.g. Guntur, Krishna, New Delhi"
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-ink-primary">
                  Registration Year (Required)
                </label>
                <input
                  type="text"
                  required
                  pattern="(18|19|20)\d{2}"
                  value={registrationYear}
                  onChange={(e) => setRegistrationYear(e.target.value)}
                  placeholder="e.g. 2021"
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-sage"
                />
              </div>
            </>
          )}

          {organizationType === 'Registered Trust' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-ink-primary">
                Registering Authority (Required)
              </label>
              <input
                type="text"
                required
                value={registeringAuthority}
                onChange={(e) => setRegisteringAuthority(e.target.value)}
                placeholder="e.g. Sub-Registrar Vijayawada / Charity Commissioner Pune"
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
              />
            </div>
          )}

          {(organizationType === 'Section 8 Company' ||
            organizationType === 'Registered Trust') && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-ink-primary">
                {organizationType === 'Section 8 Company'
                  ? 'Incorporation Date (Required)'
                  : 'Trust Registration Date (Required)'}
              </label>
              <input
                type="date"
                required
                value={incorporationDate}
                onChange={(e) => setIncorporationDate(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-sage"
              />
            </div>
          )}

          {organizationType === 'FCRA Registered Association' && (
            <>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-ink-primary">
                  FCRA Certificate Valid Until (Optional)
                </label>
                <input
                  type="date"
                  value={fcraValidUntil}
                  onChange={(e) => setFcraValidUntil(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-sage"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-ink-primary">
                  FCRA Nature / Certificate Details (Optional)
                </label>
                <input
                  type="text"
                  value={fcraCategory}
                  onChange={(e) => setFcraCategory(e.target.value)}
                  placeholder="e.g. Educational / Social / Prior Permission"
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
                />
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Supporting Legal Document Type
            </label>
            <select
              value={ngoDocType}
              onChange={(e) => setNgoDocType(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            >
              <option value="registration_certificate">Registration Certificate / CoI</option>
              <option value="darpan_certificate">NGO Darpan Certificate</option>
              <option value="trust_deed">Trust Deed / MoA</option>
              <option value="fcra_certificate">FCRA Registration Certificate</option>
              <option value="tax_exemption_doc">80G / 12A Certificate</option>
            </select>
          </div>

          {/* Optional Secondary Registrations (Strictly Non-Mandatory) */}
          <div className="md:col-span-2 rounded-lg border border-border-subtle bg-surface-muted p-4 space-y-3">
            <div>
              <div className="text-xs font-semibold text-ink-primary">
                Optional Additional Registrations (Not Mandatory)
              </div>
              <p className="text-[11px] text-ink-secondary mt-0.5">
                Provide secondary registrations only if your NGO holds them. FCRA details are never required for NGOs without FCRA registration.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {organizationType !== 'NGO with NGO Darpan ID' && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-primary">
                    Optional NGO Darpan Unique ID
                  </label>
                  <input
                    type="text"
                    value={optionalDarpanId}
                    onChange={(e) => setOptionalDarpanId(e.target.value)}
                    placeholder="e.g. AP/2020/0251111"
                    className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-sage"
                  />
                </div>
              )}
              {organizationType !== 'FCRA Registered Association' && (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-ink-primary">
                      Optional FCRA Registration Number
                    </label>
                    <input
                      type="text"
                      value={optionalFcraNumber}
                      onChange={(e) => setOptionalFcraNumber(e.target.value)}
                      placeholder="Leave blank if not FCRA registered"
                      className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-sage"
                    />
                  </div>
                  {optionalFcraNumber.trim() && (
                    <>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-ink-primary">
                          FCRA Valid Until (Optional)
                        </label>
                        <input
                          type="date"
                          value={fcraValidUntil}
                          onChange={(e) => setFcraValidUntil(e.target.value)}
                          className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-sage"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-ink-primary">
                          FCRA Certificate Notes (Optional)
                        </label>
                        <input
                          type="text"
                          value={fcraCategory}
                          onChange={(e) => setFcraCategory(e.target.value)}
                          placeholder="e.g. Social / Educational"
                          className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs focus:outline-none focus:border-sage"
                        />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Registered Address
            </label>
            <input
              type="text"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Mission Statement
            </label>
            <textarea
              required
              rows={2}
              value={missionStatement}
              onChange={(e) => setMissionStatement(e.target.value)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Website (optional)
            </label>
            <input
              type="url"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://organization.org"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm focus:outline-none focus:border-sage"
            />
          </div>
          {/* NGO Mandatory Document Uploads */}
          <div className="md:col-span-2 rounded-xl border border-border-subtle bg-surface-muted p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink-primary">
                  Mandatory NGO Verification Documents (All 3 Required)
                </h3>
                <p className="text-[11px] text-ink-secondary mt-0.5">
                  All documents are stored privately in Cloudinary with restricted admin-only access. Uploading documents never grants verification badges automatically.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] font-medium">
                <span
                  className={`px-2 py-0.5 rounded border ${
                    ngoRegistrationFile
                      ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  1. Registration: {ngoRegistrationFile ? 'Ready' : 'Missing'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded border ${
                    ngoIdentityFile
                      ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  2. Rep Identity: {ngoIdentityFile ? 'Ready' : 'Missing'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded border ${
                    ngoSigningAuthorityFile
                      ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  3. Signing Proof: {ngoSigningAuthorityFile ? 'Ready' : 'Missing'}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-ink-primary">
                Requirement 1 · Official NGO Registration Proof
              </div>
              <input
                type="file"
                required
                accept=".pdf,.jpg,.jpeg,.png"
                aria-label="Upload NGO registration certificate"
                onChange={(e) => setNgoRegistrationFile(e.target.files?.[0] || null)}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
              />
              {ngoRegistrationFile ? (
                <p className="text-[11px] text-[#166534]">
                  Selected: {ngoRegistrationFile.name} ({(ngoRegistrationFile.size / 1024).toFixed(1)} KB)
                </p>
              ) : (
                <p className="text-[11px] text-[#92400E]">
                  Required: Upload your selected {ngoDocType.replace(/_/g, ' ')} (PDF, JPG, or PNG · max 5 MB).
                </p>
              )}
            </div>

            <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-ink-primary">
                  Requirement 2 · NGO Head / Authorized Representative Identity
                </div>
                <select
                  aria-label="Representative identity verification method"
                  value={ngoIdentityMethod}
                  onChange={(e) =>
                    setNgoIdentityMethod(
                      e.target.value as 'masked_aadhaar' | 'alternative_identity_proof'
                    )
                  }
                  className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
                >
                  <option value="masked_aadhaar">Masked Aadhaar (Recommended)</option>
                  <option value="alternative_identity_proof">
                    Alternative Verification (Cannot provide Aadhaar)
                  </option>
                </select>
              </div>

              {ngoIdentityMethod === 'masked_aadhaar' ? (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-ink-secondary">
                    Upload a <strong>masked Aadhaar</strong> of the NGO head or authorized representative (first 8 digits hidden/redacted). Unmasked Aadhaar images and full 12-digit numbers are rejected.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="file"
                      required
                      accept=".pdf,.jpg,.jpeg,.png"
                      aria-label="Upload representative masked Aadhaar"
                      onChange={(e) => setNgoIdentityFile(e.target.files?.[0] || null)}
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={ngoMaskedLast4}
                      onChange={(e) =>
                        setNgoMaskedLast4(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="Optional last 4 digits only (e.g. 9012)"
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ngoMaskedConfirmed}
                      onChange={(e) => setNgoMaskedConfirmed(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-sage"
                    />
                    <span>
                      I confirm this representative Aadhaar copy is masked (first 8 digits completely hidden/redacted).
                    </span>
                  </label>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-ink-secondary">
                    If the representative cannot provide Aadhaar, upload an alternative official ID (Passport, Voter ID, Driving License) for manual administrator review.
                  </p>
                  <input
                    type="file"
                    required
                    accept=".pdf,.jpg,.jpeg,.png"
                    aria-label="Upload representative alternative identity document"
                    onChange={(e) => setNgoIdentityFile(e.target.files?.[0] || null)}
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
                  />
                  <textarea
                    rows={2}
                    required
                    value={ngoAltReason}
                    onChange={(e) => setNgoAltReason(e.target.value)}
                    placeholder="Explain why alternative verification is used (min 10 chars, do not enter any Aadhaar number)."
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
                  />
                </div>
              )}

              <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer pt-1 border-t border-border-subtle">
                <input
                  type="checkbox"
                  checked={ngoIdentityConsent}
                  onChange={(e) => setNgoIdentityConsent(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-sage"
                />
                <span>
                  I explicitly consent to authorized Volunteerly administrators reviewing this restricted identity document solely for platform verification.
                </span>
              </label>
            </div>

            <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-ink-primary">
                Requirement 3 · Separate Signing-Authority Proof
              </div>
              <p className="text-[11px] text-ink-secondary">
                Upload a board resolution, trustee resolution, or official authorization letter establishing that the named representative is authorized to act and sign certificates for the NGO.
              </p>
              <input
                type="file"
                required
                accept=".pdf,.jpg,.jpeg,.png"
                aria-label="Upload signing authority proof"
                onChange={(e) => setNgoSigningAuthorityFile(e.target.files?.[0] || null)}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
              />
              {ngoSigningAuthorityFile ? (
                <p className="text-[11px] text-[#166534]">
                  Selected: {ngoSigningAuthorityFile.name} ({(ngoSigningAuthorityFile.size / 1024).toFixed(1)} KB)
                </p>
              ) : (
                <p className="text-[11px] text-[#92400E]">
                  Required: Upload PDF, JPG, or PNG (max 5 MB). Certificate issuance stays disabled until an administrator approves this proof.
                </p>
              )}
            </div>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Uploading & Running Pre-Checks...' : 'Submit NGO Application'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function DocumentResubmitView({
  initialEmail,
  initialToken,
  onDone,
}: {
  initialEmail: string;
  initialToken: string;
  onDone: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [token, setToken] = useState(initialToken);
  const [docType, setDocType] = useState('additional_proof');
  const [files, setFiles] = useState<FileList | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!files || files.length === 0) {
      setError('Select at least one additional proof document to upload.');
      return;
    }

    const fd = new FormData();
    fd.append('email', email);
    fd.append('token', token);
    fd.append('docType', docType);
    Array.from(files).forEach((f) => fd.append('documents', f));

    setSubmitting(true);
    try {
      const res = await resubmitDocuments(fd);
      setSuccessMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document upload failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-xl mx-auto bg-surface border border-border-subtle rounded-xl p-6 sm:p-8 space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-ink-primary">
          Submit Requested Verification Documents
        </h2>
        <p className="text-sm text-ink-secondary mt-1">
          Use your email and secure resubmission token from the administrator notification email.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-sm text-[#991B1B]">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-sm text-[#166534]">
          {successMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-ink-primary">
            Registered Email
          </label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-ink-primary">
            Resubmission Token
          </label>
          <input
            type="text"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm font-mono"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-ink-primary">
            Document Category (Match Requested Replacement)
          </label>
          <select
            value={docType}
            onChange={(e) => setDocType(e.target.value)}
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm"
          >
            <option value="additional_proof">Additional Supporting Proof</option>
            <option value="college_id_card">Student · Official College ID Card</option>
            <option value="bonafide_certificate">Student · Bonafide Certificate</option>
            <option value="letter_of_conduct">Student · Letter of Conduct (LOC)</option>
            <option value="masked_aadhaar">Masked Aadhaar (First 8 Digits Redacted)</option>
            <option value="alternative_identity_proof">Alternative Identity Proof</option>
            <option value="registration_certificate">NGO · Registration Certificate / CoI</option>
            <option value="signing_authority_proof">NGO · Signing-Authority Proof</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-ink-primary">
            Upload Replacement / Supporting Documents (PDF, JPG, PNG · max 5MB)
          </label>
          <input
            type="file"
            required
            multiple
            accept=".pdf,.jpg,.jpeg,.png"
            onChange={(e) => setFiles(e.target.files)}
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm"
          />
        </div>
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2.5 text-sm font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors cursor-pointer"
          >
            {submitting ? 'Uploading...' : 'Submit Documents'}
          </button>
          <button
            type="button"
            onClick={onDone}
            className="px-4 py-2.5 text-sm font-medium text-ink-secondary border border-border-subtle rounded-lg hover:bg-surface-muted cursor-pointer"
          >
            Back to Sign In
          </button>
        </div>
      </form>
    </div>
  );
}
