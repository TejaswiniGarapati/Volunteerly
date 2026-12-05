import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  fetchMe,
  logout as apiLogout,
  type AuthUser,
  type NgoProfileDto,
  type StudentProfileDto,
} from '../services/api';

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  profile: StudentProfileDto | NgoProfileDto | null;
  mustChangePassword: boolean;
  initializing: boolean;
  setSession: (params: {
    token: string;
    user: AuthUser;
    mustChangePassword: boolean;
  }) => Promise<void>;
  refreshSession: (overrideToken?: string | null) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({children}: {children: ReactNode}) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<StudentProfileDto | NgoProfileDto | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [initializing, setInitializing] = useState(true);

  const refreshSession = useCallback(
    async (overrideToken?: string | null) => {
      const activeToken = overrideToken !== undefined ? overrideToken : token;
      try {
        const res = await fetchMe(activeToken);
        setUser(res.user);
        setProfile(res.profile);
        setMustChangePassword(res.mustChangePassword);
      } catch {
        setUser(null);
        setProfile(null);
        setMustChangePassword(false);
        setToken(null);
      } finally {
        setInitializing(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void refreshSession(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setSession = useCallback(
    async (params: {
      token: string;
      user: AuthUser;
      mustChangePassword: boolean;
    }) => {
      setToken(params.token);
      setUser(params.user);
      setMustChangePassword(params.mustChangePassword);
      if (!params.mustChangePassword) {
        try {
          const me = await fetchMe(params.token);
          setProfile(me.profile);
        } catch {
          setProfile(null);
        }
      } else {
        setProfile(null);
      }
    },
    []
  );

  const signOut = useCallback(async () => {
    try {
      await apiLogout(token);
    } finally {
      setToken(null);
      setUser(null);
      setProfile(null);
      setMustChangePassword(false);
    }
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        profile,
        mustChangePassword,
        initializing,
        setSession,
        refreshSession,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
