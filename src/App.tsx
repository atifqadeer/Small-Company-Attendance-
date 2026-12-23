import {useCallback, useEffect, useRef, useState} from 'react';
import {AdminDashboard} from './components/admin/AdminDashboard.tsx';
import {LoginScreen} from './components/auth/LoginScreen.tsx';
import {EmployeePortal} from './components/employee/EmployeePortal.tsx';
import {OfflineBanner} from './components/PWAInstallButton.tsx';
import {SetupWizard} from './components/setup/SetupWizard.tsx';
import {ToastViewport, type ToastMessage} from './components/ui/Toast.tsx';
import {apiRequest, setAuthToken} from './lib/api.ts';
import type {
  AdminProfile,
  AuthUser,
  BootstrapPayload,
  CompanySummary,
} from './types.ts';

export default function App() {
  const [loading, setLoading] = useState(true);
  const [setupCompleted, setSetupCompleted] = useState(false);
  const [allowSelfRegistration, setAllowSelfRegistration] = useState(false);
  const [company, setCompany] = useState<CompanySummary | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toastIdRef = useRef(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, {id, type, text}]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const bootstrap = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<BootstrapPayload>('/api/bootstrap');
      setSetupCompleted(res.setupCompleted);
      setAllowSelfRegistration(res.allowSelfRegistration);
      setCompany(res.company);
      setUser(res.user);
    } catch (err) {
      setError((err as Error).message || 'Unable to connect to the server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', {method: 'POST'});
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setUser(null);
    void bootstrap();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-500">Loading TimeMark...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-slate-900">Connection error</h1>
          <p className="text-sm text-slate-600">{error}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void bootstrap();
            }}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {!setupCompleted ? (
        <SetupWizard
          onComplete={(adminUser, comp) => {
            setUser(adminUser);
            setCompany(comp);
            setSetupCompleted(true);
          }}
          notify={notify}
        />
      ) : !user ? (
        <LoginScreen
          company={company}
          allowSelfRegistration={allowSelfRegistration}
          onSuccess={(authedUser) => {
            setUser(authedUser);
            void bootstrap();
          }}
          notify={notify}
        />
      ) : user.role === 'admin' ? (
        <AdminDashboard
          user={user as AdminProfile}
          company={company}
          onCompanyUpdated={(c) => setCompany(c)}
          onUserUpdated={(u) => setUser(u)}
          onLogout={handleLogout}
          notify={notify}
        />
      ) : (
        <EmployeePortal
          onLogout={handleLogout}
          notify={notify}
          onUserUpdated={(u) => setUser(u)}
        />
      )}

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      <OfflineBanner />
    </>
  );
}
