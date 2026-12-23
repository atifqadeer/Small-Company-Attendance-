import {Clock, ShieldCheck} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {apiRequest, setAuthToken} from '../../lib/api.ts';
import type {AuthUser, CompanySummary} from '../../types.ts';
import {PWAInstallButton} from '../PWAInstallButton.tsx';
import {BrandLogo} from '../ui/Primitives.tsx';

export function LoginScreen({
  company,
  allowSelfRegistration,
  onSuccess,
  notify,
}: {
  company: CompanySummary | null;
  allowSelfRegistration: boolean;
  onSuccess: (user: AuthUser) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [department, setDepartment] = useState('');
  const [designation, setDesignation] = useState('');
  const [departments, setDepartments] = useState<Array<{id: string; name: string}>>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (allowSelfRegistration) {
      apiRequest<{departments: Array<{id: string; name: string}>}>('/api/departments/public')
        .then((res) => {
          setDepartments(res.departments);
          if (res.departments.length > 0 && !department) {
            setDepartment(res.departments[0].name);
          }
        })
        .catch(() => undefined);
    }
  }, [allowSelfRegistration, department]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await apiRequest<{token: string; user: AuthUser}>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({email: email.trim(), password}),
        });
        setAuthToken(res.token);
        notify('success', `Welcome back, ${res.user.fullName}.`);
        onSuccess(res.user);
      } else {
        const res = await apiRequest<{token: string; user: AuthUser}>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim(),
            password,
            phone: phone.trim(),
            department: department || 'General',
            designation: designation.trim() || 'Employee',
          }),
        });
        setAuthToken(res.token);
        notify('success', 'Your employee account has been created.');
        onSuccess(res.user);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const brandName = company?.name || 'TimeMark';

  return (
    <div className="min-h-screen bg-slate-50 lg:grid lg:grid-cols-2">
      <section className="hidden lg:flex flex-col justify-between bg-slate-900 text-white p-14">
        <BrandLogo name={brandName} logo={company?.logo} dark />

        <div className="max-w-md">
          <h1 className="text-4xl font-bold tracking-tight leading-tight text-balance">
            Accurate attendance for every shift and team.
          </h1>
          <p className="mt-4 text-base text-slate-300 leading-relaxed">
            Record server-verified check-in and check-out times, enforce office
            network policies, and keep live workforce reports ready for review.
          </p>

          <div className="mt-10 grid grid-cols-1 gap-5 text-sm text-slate-300">
            <div className="flex items-start gap-3">
              <Clock className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <span>Authoritative server timestamps across company timezones and overnight shifts.</span>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              <span>Role-separated admin and employee portals with full audit logging.</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400">
          {company?.timezone ? `Company timezone: ${company.timezone}` : 'TimeMark Attendance Management'}
        </p>
      </section>

      <main className="flex flex-col justify-center items-center p-6 sm:p-10 min-h-screen">
        <div className="w-full max-w-md">
          <div className="flex items-center justify-between mb-8 lg:justify-end">
            <div className="lg:hidden">
              <BrandLogo name={brandName} logo={company?.logo} />
            </div>
            <PWAInstallButton />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-7 sm:p-8">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              {mode === 'login' ? 'Sign in' : 'Create employee account'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-500">
              {mode === 'login'
                ? 'Use your administrator or employee email to continue.'
                : 'Register your personal employee account to start tracking attendance.'}
            </p>

            {allowSelfRegistration && (
              <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                    mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError('');
                  }}
                  className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                    mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register
                </button>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full name"
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Department
                      </label>
                      <select
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                      >
                        {departments.map((d) => (
                          <option key={d.id} value={d.name}>
                            {d.name}
                          </option>
                        ))}
                        {departments.length === 0 && <option value="General">General</option>}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Designation
                      </label>
                      <input
                        type="text"
                        value={designation}
                        onChange={(e) => setDesignation(e.target.value)}
                        placeholder="Role title"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 555 010 2030"
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                {submitting
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Account'}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
