import {useEffect, useState, type FormEvent} from 'react';
import {useAuth} from '../context/AuthContext';
import {
  bootstrapAdmin,
  changePassword,
  fetchBootstrapStatus,
  login,
  registerNgo,
  registerStudent,
  resubmitDocuments,
  type BootstrapStatusResponse,
} from '../services/api';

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

  const [bootstrapStatus, setBootstrapStatus] =
    useState<BootstrapStatusResponse | null>(null);
  const [showBootstrap, setShowBootstrap] = useState(false);
  const [bootstrapKey, setBootstrapKey] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState(false);

  useEffect(() => {
    fetchBootstrapStatus()
      .then((res) => setBootstrapStatus(res))
      .catch(() => setBootstrapStatus(null));
  }, []);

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

  async function handleBootstrap(e: FormEvent) {
    e.preventDefault();
    setBootstrapLoading(true);
    setBootstrapError(null);
    try {
      const res = await bootstrapAdmin({
        bootstrapKey,
        email: adminEmail,
        password: adminPassword,
      });
      await setSession({
        token: res.token,
        user: res.user,
        mustChangePassword: false,
      });
    } catch (err) {
      setBootstrapError(
        err instanceof Error ? err.message : 'Admin initialization failed.'
      );
    } finally {
      setBootstrapLoading(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <div className="lg:col-span-7 bg-surface border border-border-subtle rounded-xl p-6 sm:p-8 space-y-6">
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

      <div className="lg:col-span-5 bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
        <h3 className="text-base font-semibold text-ink-primary">
          Administrator Initialization
        </h3>
        <p className="text-xs text-ink-secondary leading-relaxed">
          Public administrator registration is strictly disabled. Initial administrator setup occurs once via the server-side{' '}
          <span className="font-mono text-ink-primary">ADMIN_BOOTSTRAP_KEY</span>.
        </p>

        {bootstrapStatus === null ? (
          <p className="text-xs text-[#D97706]">
            Unable to verify administrator initialization state until MongoDB Atlas is connected.
          </p>
        ) : bootstrapStatus.adminInitialized ? (
          <div className="rounded-lg border border-border-subtle bg-surface-muted p-3 text-xs text-ink-secondary">
            Initial Administrator is already configured. One-time bootstrap is locked.
          </div>
        ) : (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setShowBootstrap((v) => !v)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted text-ink-primary hover:bg-[#EAEAE5] transition-colors cursor-pointer"
            >
              {showBootstrap ? 'Hide Admin Bootstrap' : 'Initialize First Administrator'}
            </button>

            {showBootstrap && (
              <form onSubmit={handleBootstrap} className="space-y-3 pt-2 border-t border-border-subtle">
                {bootstrapError && (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#991B1B]">
                    {bootstrapError}
                  </div>
                )}
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-primary">
                    ADMIN_BOOTSTRAP_KEY
                  </label>
                  <input
                    type="password"
                    required
                    value={bootstrapKey}
                    onChange={(e) => setBootstrapKey(e.target.value)}
                    placeholder="Server bootstrap secret"
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-mono text-ink-primary focus:outline-none focus:border-sage"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-primary">
                    Administrator Email
                  </label>
                  <input
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@volunteerly.org"
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-ink-primary focus:outline-none focus:border-sage"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-primary">
                    Strong Password (min 8 chars, upper/lower/digit/symbol)
                  </label>
                  <input
                    type="password"
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Set administrator password"
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-ink-primary focus:outline-none focus:border-sage"
                  />
                </div>
                <button
                  type="submit"
                  disabled={bootstrapLoading}
                  className="w-full py-2 px-3 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {bootstrapLoading ? 'Initializing...' : 'Complete One-Time Admin Setup'}
                </button>
              </form>
            )}
          </div>
        )}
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
  const [studentDocType, setStudentDocType] = useState<'college_id_card' | 'bonafide_certificate'>('college_id_card');
  const [skills, setSkills] = useState('');
  const [bio, setBio] = useState('');
  const [studentFiles, setStudentFiles] = useState<FileList | null>(null);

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
  const [ngoFiles, setNgoFiles] = useState<FileList | null>(null);

  function validateSelectedFiles(files: FileList | null): string | null {
    if (!files || files.length === 0) {
      return 'Please select a proof document to upload.';
    }
    if (files.length > 5) {
      return 'You can upload at most 5 documents at once.';
    }
    for (const file of Array.from(files)) {
      if (file.size === 0) {
        return `File "${file.name}" is empty (0 bytes).`;
      }
      if (file.size > 5 * 1024 * 1024) {
        return `File "${file.name}" exceeds the 5 MB limit (${(
          file.size /
          (1024 * 1024)
        ).toFixed(1)} MB).`;
      }
      const lower = file.name.toLowerCase();
      if (
        !lower.endsWith('.pdf') &&
        !lower.endsWith('.jpg') &&
        !lower.endsWith('.jpeg') &&
        !lower.endsWith('.png')
      ) {
        return `File "${file.name}" must be a PDF, JPG, or PNG document.`;
      }
    }
    return null;
  }

  async function handleStudentSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    const fileError = validateSelectedFiles(studentFiles);
    if (fileError || !studentFiles) {
      setError(fileError || 'Upload your College ID Card or Bonafide Certificate.');
      return;
    }

    const fd = new FormData();
    fd.append('fullName', fullName);
    fd.append('email', studentEmail);
    fd.append('phone', phone);
    fd.append('institution', institution);
    fd.append('department', department);
    fd.append('yearOfStudy', yearOfStudy);
    fd.append('studentRollNumber', studentRollNumber);
    fd.append('docType', studentDocType);
    fd.append('skills', skills);
    fd.append('bio', bio);
    Array.from(studentFiles).forEach((f) => fd.append('documents', f));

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
    const fileError = validateSelectedFiles(ngoFiles);
    if (fileError || !ngoFiles) {
      setError(
        fileError || 'Upload at least one supporting legal registration document.'
      );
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
    Array.from(ngoFiles).forEach((f) => fd.append('documents', f));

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
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Upload College ID Card or Bonafide Certificate (PDF, JPG, PNG · max 5MB)
            </label>
            <input
              type="file"
              required
              multiple
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setStudentFiles(e.target.files)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm"
            />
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
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-ink-primary">
              Upload Supporting Legal Documents (PDF, JPG, PNG · max 5MB)
            </label>
            <input
              type="file"
              required
              multiple
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setNgoFiles(e.target.files)}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3.5 py-2 text-sm"
            />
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
            Additional Supporting Documents (PDF, JPG, PNG · max 5MB)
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
