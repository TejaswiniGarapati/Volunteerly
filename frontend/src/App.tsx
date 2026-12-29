import {Suspense, lazy, useCallback, useEffect, useState} from 'react';
import {Menu, User, X} from 'lucide-react';
import {NotificationBell} from './components/NotificationBell';
import {AuthProvider, useAuth} from './context/AuthContext';
import {
  fetchHealthStatus,
  type HealthResponse,
  type NgoProfileDto,
  type NotificationDto,
  type StudentProfileDto,
} from './services/api';

const AdminVerificationDashboard = lazy(() =>
  import('./components/AdminVerificationDashboard').then((m) => ({
    default: m.AdminVerificationDashboard,
  }))
);
const CertificateVerificationView = lazy(() =>
  import('./components/CertificateVerificationView').then((m) => ({
    default: m.CertificateVerificationView,
  }))
);
const DocumentResubmitView = lazy(() =>
  import('./components/AuthViews').then((m) => ({
    default: m.DocumentResubmitView,
  }))
);
const ForcedPasswordChangeView = lazy(() =>
  import('./components/AuthViews').then((m) => ({
    default: m.ForcedPasswordChangeView,
  }))
);
const HealthStatusPanel = lazy(() =>
  import('./components/HealthStatusPanel').then((m) => ({
    default: m.HealthStatusPanel,
  }))
);
const NgoPortal = lazy(() =>
  import('./components/NgoPortal').then((m) => ({
    default: m.NgoPortal,
  }))
);
const RegistrationPortal = lazy(() =>
  import('./components/AuthViews').then((m) => ({
    default: m.RegistrationPortal,
  }))
);
const SignInPanel = lazy(() =>
  import('./components/AuthViews').then((m) => ({
    default: m.SignInPanel,
  }))
);
const PublicPortfolioView = lazy(() =>
  import('./components/PublicPortfolioView').then((m) => ({
    default: m.PublicPortfolioView,
  }))
);
const StudentPortal = lazy(() =>
  import('./components/StudentPortal').then((m) => ({
    default: m.StudentPortal,
  }))
);

type PublicView = 'signin' | 'register' | 'resubmit' | 'verify' | 'portfolio' | 'health';

function PageLoadingFallback() {
  return (
    <div className="space-y-4">
      <div className="h-24 rounded-xl border border-border-subtle bg-surface animate-pulse" />
      <div className="h-56 rounded-xl border border-border-subtle bg-surface animate-pulse" />
    </div>
  );
}

function AppShell() {
  const {token, user, profile, mustChangePassword, initializing, signOut} = useAuth();
  const studentProfile = user?.role === 'student' ? (profile as StudentProfileDto | null) : null;
  const ngoProfile = user?.role === 'ngo' ? (profile as NgoProfileDto | null) : null;
  const headerAvatarUrl =
    ngoProfile?.logoImage?.thumbnailUrl ||
    ngoProfile?.logoImage?.url ||
    studentProfile?.profileImage?.thumbnailUrl ||
    studentProfile?.profileImage?.url ||
    user?.profileImage?.thumbnailUrl ||
    user?.profileImage?.url ||
    null;
  const headerDisplayName =
    ngoProfile?.organizationName ||
    studentProfile?.fullName ||
    user?.uniquePlatformId ||
    user?.email ||
    '';
  const headerRoleLabel =
    user?.role === 'student'
      ? 'Student'
      : user?.role === 'ngo'
      ? 'NGO'
      : user?.role === 'admin'
      ? 'Admin'
      : '';
  const canOpenMyProfile = Boolean(
    user && (user.role === 'student' || user.role === 'ngo') && !mustChangePassword && !initializing
  );
  const [view, setView] = useState<PublicView>('signin');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [resubmitParams, setResubmitParams] = useState({email: '', token: ''});
  const [verifyCodeParam, setVerifyCodeParam] = useState('');
  const [portfolioSlugParam, setPortfolioSlugParam] = useState('');
  const [portalVerifyOpen, setPortalVerifyOpen] = useState(false);
  const [portalPortfolioOpen, setPortalPortfolioOpen] = useState(false);
  const [portalDeepLink, setPortalDeepLink] = useState<{
    tab?: string;
    eventId?: string;
    invitationId?: string;
    reportId?: string;
    feedbackId?: string;
    userId?: string;
    logId?: string;
    taskId?: string;
    seq: number;
  } | null>(null);

  const handleNotificationNavigate = useCallback(
    (deepLink: string, _notification: NotificationDto) => {
      try {
        const parsed = new URL(deepLink, window.location.origin);
        setPortalVerifyOpen(false);
        setPortalPortfolioOpen(false);
        setPortalDeepLink((prev) => ({
          tab: parsed.searchParams.get('tab') || undefined,
          eventId: parsed.searchParams.get('eventId') || undefined,
          invitationId: parsed.searchParams.get('invitationId') || undefined,
          reportId: parsed.searchParams.get('reportId') || undefined,
          feedbackId: parsed.searchParams.get('feedbackId') || undefined,
          userId: parsed.searchParams.get('userId') || undefined,
          logId: parsed.searchParams.get('logId') || undefined,
          taskId: parsed.searchParams.get('taskId') || undefined,
          seq: (prev?.seq || 0) + 1,
        }));
      } catch {
        // Ignore malformed deep links
      }
    },
    []
  );

  const openMyProfile = useCallback(() => {
    setPortalVerifyOpen(false);
    setPortalPortfolioOpen(false);
    setPortalDeepLink((prev) => ({
      tab: 'profile',
      seq: (prev?.seq || 0) + 1,
    }));
  }, []);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rToken = params.get('resubmitToken');
    const rEmail = params.get('email');
    if (rToken && rEmail) {
      setResubmitParams({email: rEmail, token: rToken});
      setView('resubmit');
      return;
    }

    const portfolioMatch = window.location.pathname.match(/^\/portfolio\/([^/]+)\/?$/i);
    if (portfolioMatch?.[1]) {
      try {
        setPortfolioSlugParam(decodeURIComponent(portfolioMatch[1]));
      } catch {
        setPortfolioSlugParam(portfolioMatch[1]);
      }
      setView('portfolio');
      setPortalPortfolioOpen(true);
      return;
    }

    const pathMatch = window.location.pathname.match(/^\/verify\/([^/]+)\/?$/i);
    const queryVerify = params.get('verify');
    if (pathMatch?.[1]) {
      try {
        setVerifyCodeParam(decodeURIComponent(pathMatch[1]));
      } catch {
        setVerifyCodeParam(pathMatch[1]);
      }
      setView('verify');
      setPortalVerifyOpen(true);
    } else if (/^\/verify\/?$/i.test(window.location.pathname)) {
      setView('verify');
      setPortalVerifyOpen(true);
    } else if (queryVerify !== null) {
      setVerifyCodeParam(queryVerify);
      setView('verify');
      setPortalVerifyOpen(true);
    }
  }, []);

  const selectPublicView = useCallback((nextView: PublicView) => {
    setView(nextView);
    setMobileMenuOpen(false);
  }, []);

  const openVerificationView = useCallback((code = '') => {
    setVerifyCodeParam(code);
    setView('verify');
    setPortalVerifyOpen(true);
    setMobileMenuOpen(false);
  }, []);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const data = await fetchHealthStatus();
      setHealth(data);
    } catch (err) {
      setHealthError(
        err instanceof Error ? err.message : 'Failed to load backend health.'
      );
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view === 'health') {
      void loadHealth();
    }
  }, [view, loadHealth]);

  return (
    <div className="min-h-screen bg-canvas text-ink-primary flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="border-b border-border-subtle bg-surface">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => {
              setPortalVerifyOpen(false);
              selectPublicView('signin');
            }}
            className="text-lg font-bold tracking-tight text-ink-primary whitespace-nowrap shrink-0 cursor-pointer"
          >
            VOLUNTEERLY
          </button>

          {!user ? (
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-6 text-sm font-medium text-ink-secondary"
            >
              <button
                type="button"
                onClick={() => selectPublicView('signin')}
                className={`hover:text-ink-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === 'signin' ? 'text-ink-primary underline underline-offset-4' : ''
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => selectPublicView('register')}
                className={`hover:text-ink-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === 'register' ? 'text-ink-primary underline underline-offset-4' : ''
                }`}
              >
                Register
              </button>
              <button
                type="button"
                onClick={() => selectPublicView('resubmit')}
                className={`hover:text-ink-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === 'resubmit' ? 'text-ink-primary underline underline-offset-4' : ''
                }`}
              >
                Resubmit Docs
              </button>
              <button
                type="button"
                onClick={() => openVerificationView('')}
                className={`hover:text-ink-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === 'verify' ? 'text-ink-primary underline underline-offset-4' : ''
                }`}
              >
                Verify Certificate
              </button>
              <button
                type="button"
                onClick={() => selectPublicView('health')}
                className={`hover:text-ink-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === 'health' ? 'text-ink-primary underline underline-offset-4' : ''
                }`}
              >
                System Health
              </button>
            </nav>
          ) : (
            <div className="hidden md:flex items-center gap-3 text-xs text-ink-secondary min-w-0">
              {canOpenMyProfile ? (
                <button
                  type="button"
                  onClick={openMyProfile}
                  className="inline-flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg border border-transparent hover:border-border-subtle hover:bg-surface-muted transition-colors min-w-0 cursor-pointer"
                  aria-label="Open My Profile"
                >
                  <span className="h-7 w-7 rounded-full overflow-hidden border border-border-subtle bg-surface-muted flex items-center justify-center shrink-0">
                    {headerAvatarUrl ? (
                      <img
                        src={headerAvatarUrl}
                        alt={headerDisplayName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <User className="h-3.5 w-3.5 text-ink-secondary" />
                    )}
                  </span>
                  <span className="text-left min-w-0 leading-tight">
                    <span className="block text-xs font-semibold text-ink-primary truncate max-w-[200px]">
                      {headerDisplayName}
                    </span>
                    <span className="block text-[11px] text-ink-secondary">
                      {headerRoleLabel} · My Profile
                    </span>
                  </span>
                </button>
              ) : (
                <>
                  <span className="font-mono text-ink-primary truncate max-w-[240px]">
                    {user.uniquePlatformId || user.email}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{user.role}</span>
                </>
              )}
            </div>
          )}

          {!user ? (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openVerificationView('')}
                className="md:hidden px-3 py-2 text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Verify
              </button>
              <button
                type="button"
                onClick={() =>
                  selectPublicView(view === 'register' ? 'signin' : 'register')
                }
                className="px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {view === 'register' ? 'Sign In' : 'Apply Now'}
              </button>
              <button
                type="button"
                aria-expanded={mobileMenuOpen}
                aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="md:hidden p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-ink-primary bg-surface-muted border border-border-subtle rounded-lg cursor-pointer"
              >
                {mobileMenuOpen ? (
                  <X className="w-4 h-4" />
                ) : (
                  <Menu className="w-4 h-4" />
                )}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              {canOpenMyProfile && (
                <button
                  type="button"
                  onClick={openMyProfile}
                  aria-label="My Profile"
                  className="md:hidden h-10 w-10 rounded-lg border border-border-subtle bg-surface-muted overflow-hidden inline-flex items-center justify-center hover:bg-[#EAEAE5] transition-colors shrink-0 cursor-pointer"
                >
                  {headerAvatarUrl ? (
                    <img
                      src={headerAvatarUrl}
                      alt={headerDisplayName}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <User className="h-4 w-4 text-ink-primary" />
                  )}
                </button>
              )}
              {!mustChangePassword && !initializing && (
                <NotificationBell
                  token={token}
                  role={user.role}
                  onSessionExpired={() => void signOut()}
                  onNavigate={handleNotificationNavigate}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setPortalVerifyOpen(false);
                  void signOut();
                }}
                className="px-3 sm:px-4 py-2 min-h-[40px] text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          )}
        </div>

        {/* Mobile Public Navigation Drawer */}
        {!user && mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden border-t border-border-subtle bg-canvas px-4 py-3 flex flex-wrap gap-2"
          >
            {(
              [
                {id: 'signin', label: 'Sign In', onClick: () => selectPublicView('signin')},
                {id: 'register', label: 'Register', onClick: () => selectPublicView('register')},
                {
                  id: 'resubmit',
                  label: 'Resubmit Docs',
                  onClick: () => selectPublicView('resubmit'),
                },
                {
                  id: 'verify',
                  label: 'Verify Certificate',
                  onClick: () => openVerificationView(''),
                },
                {
                  id: 'health',
                  label: 'System Health',
                  onClick: () => selectPublicView('health'),
                },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  view === item.id
                    ? 'bg-sage text-white border-sage'
                    : 'bg-surface text-ink-primary border-border-subtle hover:bg-surface-muted'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <Suspense fallback={<PageLoadingFallback />}>
          {initializing ? (
            <div className="h-40 rounded-xl border border-border-subtle bg-surface animate-pulse" />
          ) : user && mustChangePassword ? (
            <ForcedPasswordChangeView />
          ) : portalPortfolioOpen && portfolioSlugParam ? (
            <PublicPortfolioView
              slug={portfolioSlugParam}
              onBack={() => {
                setPortalPortfolioOpen(false);
                selectPublicView('signin');
              }}
            />
          ) : user && portalVerifyOpen ? (
            <CertificateVerificationView
              initialCode={verifyCodeParam}
              onBack={() => setPortalVerifyOpen(false)}
              backLabel="Back to Portal"
            />
          ) : user && user.role === 'admin' ? (
            <AdminVerificationDashboard deepLinkTarget={portalDeepLink} />
          ) : user && user.role === 'student' ? (
            <StudentPortal
              onVerifyCertificate={(code) => openVerificationView(code)}
              deepLinkTarget={portalDeepLink}
            />
          ) : user && user.role === 'ngo' ? (
            <NgoPortal deepLinkTarget={portalDeepLink} />
          ) : view === 'portfolio' && portfolioSlugParam ? (
            <PublicPortfolioView
              slug={portfolioSlugParam}
              onBack={() => selectPublicView('signin')}
            />
          ) : view === 'verify' ? (
            <CertificateVerificationView
              initialCode={verifyCodeParam}
              onBack={() => selectPublicView('signin')}
              backLabel="Back to Sign In"
            />
          ) : view === 'health' ? (
            <HealthStatusPanel
              health={health}
              loading={healthLoading}
              error={healthError}
              onRefresh={() => void loadHealth()}
            />
          ) : view === 'register' ? (
            <RegistrationPortal />
          ) : view === 'resubmit' ? (
            <DocumentResubmitView
              initialEmail={resubmitParams.email}
              initialToken={resubmitParams.token}
              onDone={() => selectPublicView('signin')}
            />
          ) : (
            <SignInPanel
              onSwitchToRegister={() => selectPublicView('register')}
              onSwitchToResubmit={() => selectPublicView('resubmit')}
            />
          )}
        </Suspense>
      </main>

      <footer className="border-t border-border-subtle bg-surface">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-secondary">
          <span>VOLUNTEERLY · Verified Volunteering Platform</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => openVerificationView('')}
              className="hover:text-ink-primary underline underline-offset-4 cursor-pointer"
            >
              Verify Certificate
            </button>
            <button
              type="button"
              onClick={() => {
                if (user) {
                  setPortalVerifyOpen(false);
                  void signOut().then(() => selectPublicView('health'));
                } else {
                  selectPublicView('health');
                }
              }}
              className="hover:text-ink-primary underline underline-offset-4 cursor-pointer"
            >
              View Live Service Diagnostics
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
