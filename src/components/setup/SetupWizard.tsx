import {ArrowLeft, ArrowRight, Check, Upload} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {apiRequest, setAuthToken} from '../../lib/api.ts';
import {COMMON_TIMEZONES, readAndResizeImageFile, WEEKDAYS, cn} from '../../lib/utils.ts';
import type {AdminProfile, CompanySummary} from '../../types.ts';
import {BrandLogo} from '../ui/Primitives.tsx';

export function SetupWizard({
  onComplete,
  notify,
}: {
  onComplete: (user: AdminProfile, company: CompanySummary) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const detectedTz = (() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return tz && COMMON_TIMEZONES.includes(tz) ? tz : 'UTC';
    } catch {
      return 'UTC';
    }
  })();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Company
  const [companyName, setCompanyName] = useState('');
  const [companyLogo, setCompanyLogo] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');
  const [companyAddress, setCompanyAddress] = useState('');
  const [timezone, setTimezone] = useState(detectedTz);

  // Admin
  const [adminFullName, setAdminFullName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');

  // Rules
  const [workingDays, setWorkingDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [officeOpeningTime, setOfficeOpeningTime] = useState('09:00');
  const [officeClosingTime, setOfficeClosingTime] = useState('17:00');
  const [allowedCheckInStart, setAllowedCheckInStart] = useState('06:00');
  const [lateGraceMinutes, setLateGraceMinutes] = useState(15);
  const [earlyCheckoutGraceMinutes, setEarlyCheckoutGraceMinutes] = useState(15);
  const [allowMultipleSessions, setAllowMultipleSessions] = useState(false);
  const [allowMidnightShift, setAllowMidnightShift] = useState(false);
  const [allowSelfRegistration, setAllowSelfRegistration] = useState(false);

  const toggleDay = (day: number) => {
    setWorkingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    );
  };

  const handleLogoUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await readAndResizeImageFile(file, 240);
      setCompanyLogo(dataUrl);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const validateStep1 = () => {
    if (companyName.trim().length < 2) return 'Enter your company name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(companyEmail.trim()))
      return 'Enter a valid company email address.';
    return '';
  };

  const validateStep2 = () => {
    if (adminFullName.trim().length < 2) return 'Enter the administrator full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim()))
      return 'Enter a valid administrator email address.';
    if (adminPassword.length < 8) return 'Password must be at least 8 characters.';
    if (adminPassword !== adminConfirmPassword) return 'Passwords do not match.';
    return '';
  };

  const goNext = () => {
    const err = step === 1 ? validateStep1() : validateStep2();
    if (err) {
      setError(err);
      return;
    }
    setError('');
    setStep((s) => (s === 1 ? 2 : 3));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (step < 3) {
      goNext();
      return;
    }
    if (workingDays.length === 0) {
      setError('Select at least one working day.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        token: string;
        user: AdminProfile;
        company: CompanySummary;
      }>('/api/setup', {
        method: 'POST',
        body: JSON.stringify({
          companyName: companyName.trim(),
          companyLogo,
          companyEmail: companyEmail.trim(),
          companyPhone: companyPhone.trim(),
          companyAddress: companyAddress.trim(),
          adminFullName: adminFullName.trim(),
          adminEmail: adminEmail.trim(),
          adminPassword,
          timezone,
          workingDays,
          officeOpeningTime,
          officeClosingTime,
          allowedCheckInStart,
          lateGraceMinutes: Number(lateGraceMinutes) || 0,
          earlyCheckoutGraceMinutes: Number(earlyCheckoutGraceMinutes) || 0,
          allowMultipleSessions,
          allowMidnightShift,
          allowSelfRegistration,
        }),
      });
      setAuthToken(res.token);
      notify('success', `Workspace created for ${res.company.name}.`);
      onComplete(res.user, res.company);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const steps = [
    {num: 1, label: 'Company Details'},
    {num: 2, label: 'Admin Account'},
    {num: 3, label: 'Attendance Rules'},
  ];

  return (
    <div className="min-h-screen bg-slate-50 lg:grid lg:grid-cols-[400px_1fr]">
      {/* Left navy branding panel */}
      <aside className="bg-slate-900 text-white p-8 lg:p-12 flex flex-col justify-between">
        <div>
          <BrandLogo name="TimeMark" dark />
          <h1 className="mt-10 text-2xl lg:text-3xl font-bold tracking-tight text-balance">
            Set up your company attendance workspace
          </h1>
          <p className="mt-3 text-sm text-slate-300 leading-relaxed">
            Configure your organization details, create the initial administrator
            account, and define working hours and check-in policies. No default
            credentials are created.
          </p>

          <ol className="mt-10 space-y-5">
            {steps.map((s) => {
              const active = step === s.num;
              const done = step > s.num;
              return (
                <li key={s.num} className="flex items-center gap-3.5">
                  <div
                    className={cn(
                      'h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 transition-colors',
                      done
                        ? 'bg-emerald-600 text-white'
                        : active
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-800 text-slate-400',
                    )}
                  >
                    {done ? <Check className="h-4 w-4" /> : s.num}
                  </div>
                  <span
                    className={cn(
                      'text-sm font-medium',
                      active ? 'text-white' : done ? 'text-slate-200' : 'text-slate-400',
                    )}
                  >
                    {s.label}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>

        <p className="mt-10 text-xs text-slate-400">
          You can adjust network restrictions, storage providers (TXT/JSON or
          Google Sheets), and schedules anytime from the admin dashboard.
        </p>
      </aside>

      {/* Right wizard form */}
      <main className="p-6 sm:p-10 lg:p-16 flex items-center justify-center">
        <form
          onSubmit={handleSubmit}
          className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
        >
          <div className="mb-6">
            <p className="text-xs font-medium text-slate-500">Step {step} of 3</p>
            <h2 className="mt-1 text-xl font-bold text-slate-900">
              {step === 1 && 'Company Information'}
              {step === 2 && 'Administrator Account'}
              {step === 3 && 'Schedule & Attendance Rules'}
            </h2>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
            >
              {error}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-4 pb-2">
                {companyLogo ? (
                  <img
                    src={companyLogo}
                    alt="Company logo preview"
                    className="h-16 w-16 rounded-xl object-cover border border-slate-200"
                  />
                ) : (
                  <div className="h-16 w-16 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-400">
                    Logo
                  </div>
                )}
                <div>
                  <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => void handleLogoUpload(e.target.files?.[0])}
                    />
                  </label>
                  <p className="mt-1.5 text-xs text-slate-500">
                    Optional · PNG, JPG, or WebP
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Company Name *
                </label>
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Acme Logistics Ltd."
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Company Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={companyEmail}
                    onChange={(e) => setCompanyEmail(e.target.value)}
                    placeholder="hr@company.com"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Company Phone
                  </label>
                  <input
                    type="tel"
                    value={companyPhone}
                    onChange={(e) => setCompanyPhone(e.target.value)}
                    placeholder="+1 555 010 2030"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Company Address
                </label>
                <input
                  type="text"
                  value={companyAddress}
                  onChange={(e) => setCompanyAddress(e.target.value)}
                  placeholder="240 Market Street, Suite 400"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Company Timezone *
                </label>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
                >
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Admin Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={adminFullName}
                  onChange={(e) => setAdminFullName(e.target.value)}
                  placeholder="Nadia Hussain"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Admin Email *
                </label>
                <input
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@company.com"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Password * (min 8 chars)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Confirm Password *
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={adminConfirmPassword}
                    onChange={(e) => setAdminConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed pt-1">
                Passwords are salted and hashed with bcrypt before being saved.
                Once setup completes, this setup wizard locks automatically.
              </p>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  Working Days *
                </label>
                <div className="grid grid-cols-7 gap-1.5">
                  {WEEKDAYS.map((day) => {
                    const active = workingDays.includes(day.value);
                    return (
                      <button
                        key={day.value}
                        type="button"
                        onClick={() => toggleDay(day.value)}
                        className={cn(
                          'rounded-lg py-2 text-xs font-semibold border transition-colors',
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                        )}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Office Opening
                  </label>
                  <input
                    type="time"
                    value={officeOpeningTime}
                    onChange={(e) => setOfficeOpeningTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Office Closing
                  </label>
                  <input
                    type="time"
                    value={officeClosingTime}
                    onChange={(e) => setOfficeClosingTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Earliest Check-in
                  </label>
                  <input
                    type="time"
                    value={allowedCheckInStart}
                    onChange={(e) => setAllowedCheckInStart(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Late Arrival Grace (minutes)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    value={lateGraceMinutes}
                    onChange={(e) => setLateGraceMinutes(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Early Checkout Grace (minutes)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    value={earlyCheckoutGraceMinutes}
                    onChange={(e) => setEarlyCheckoutGraceMinutes(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowMultipleSessions}
                    onChange={(e) => setAllowMultipleSessions(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Allow multiple check-in sessions per day</span>
                </label>
                <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowMidnightShift}
                    onChange={(e) => setAllowMidnightShift(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Support overnight / midnight-crossing shifts</span>
                </label>
                <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowSelfRegistration}
                    onChange={(e) => setAllowSelfRegistration(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Allow employees to self-register accounts</span>
                </label>
              </div>
            </div>
          )}

          <div className="mt-8 flex items-center justify-between gap-3 pt-5 border-t border-slate-100">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep((s) => (s === 3 ? 2 : 1));
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            ) : (
              <span />
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors"
            >
              {step < 3 ? (
                <>
                  Continue
                  <ArrowRight className="h-4 w-4" />
                </>
              ) : submitting ? (
                'Creating workspace...'
              ) : (
                'Complete Setup'
              )}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
