import {
  Calendar,
  Clock,
  FileEdit,
  LogIn,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Upload,
  User,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {useOnlineStatus} from '../../hooks/usePWA.ts';
import {apiRequest} from '../../lib/api.ts';
import {
  cn,
  formatHours,
  formatTimeInTz,
  readAndResizeImageFile,
} from '../../lib/utils.ts';
import type {EmployeeDashboardData, EmployeeProfile} from '../../types.ts';
import {PWAInstallButton} from '../PWAInstallButton.tsx';
import {AttendanceStatusText, Avatar, BrandLogo} from '../ui/Primitives.tsx';

type EmployeeTab = 'attendance' | 'history' | 'corrections' | 'profile';

export function EmployeePortal({
  onLogout,
  notify,
  onUserUpdated,
}: {
  onLogout: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
  onUserUpdated: (user: EmployeeProfile) => void;
}) {
  const isOnline = useOnlineStatus();
  const [tab, setTab] = useState<EmployeeTab>('attendance');
  const [data, setData] = useState<EmployeeDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [punching, setPunching] = useState<'in' | 'out' | null>(null);
  const [confirmation, setConfirmation] = useState<{type: 'success' | 'error'; text: string} | null>(null);

  // Authoritative server clock offset (serverTimeMs - localClientMs)
  const clockOffsetRef = useRef(0);
  const [clockText, setClockText] = useState('--:--:--');
  const [dateText, setDateText] = useState('');

  // Profile form state
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileAddress, setProfileAddress] = useState('');
  const [profileEmergency, setProfileEmergency] = useState('');
  const [profileAvatar, setProfileAvatar] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Correction request state
  const [corrDate, setCorrDate] = useState('');
  const [corrIn, setCorrIn] = useState('');
  const [corrOut, setCorrOut] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [submittingCorr, setSubmittingCorr] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest<EmployeeDashboardData>('/api/employee/dashboard');
      clockOffsetRef.current = new Date(res.serverTimeUtc).getTime() - Date.now();
      setData(res);
      setProfileName(res.employee.fullName);
      setProfilePhone(res.employee.phone);
      setProfileAddress(res.employee.address);
      setProfileEmergency(res.employee.emergencyContact);
      setProfileAvatar(res.employee.avatar);
      setCorrDate((prev) => prev || res.workDate);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Live digital clock driven by server time offset + company timezone
  useEffect(() => {
    const tz = data?.company?.timezone || 'UTC';
    const updateClock = () => {
      const serverNow = new Date(Date.now() + clockOffsetRef.current);
      try {
        setClockText(
          new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
          }).format(serverNow),
        );
        setDateText(
          new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            weekday: 'long',
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          }).format(serverNow),
        );
      } catch {
        setClockText(serverNow.toLocaleTimeString());
        setDateText(serverNow.toDateString());
      }
    };
    updateClock();
    const id = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(id);
  }, [data?.company?.timezone]);

  const handlePunch = async (kind: 'in' | 'out') => {
    if (!isOnline) {
      setConfirmation({
        type: 'error',
        text: 'You are offline. Attendance check-in and check-out require a live server connection.',
      });
      return;
    }
    setPunching(kind);
    setConfirmation(null);
    try {
      const endpoint = kind === 'in' ? '/api/employee/check-in' : '/api/employee/check-out';
      const res = await apiRequest<{message: string}>(endpoint, {method: 'POST'});
      setConfirmation({type: 'success', text: res.message});
      notify('success', res.message);
      await loadDashboard();
    } catch (err) {
      const msg = (err as Error).message;
      setConfirmation({type: 'error', text: msg});
      notify('error', msg);
    } finally {
      setPunching(null);
    }
  };

  const handleAvatarUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await readAndResizeImageFile(file, 260);
      setProfileAvatar(dataUrl);
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiRequest<{employee: EmployeeProfile}>('/api/employee/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: profileName.trim(),
          phone: profilePhone.trim(),
          address: profileAddress.trim(),
          emergencyContact: profileEmergency.trim(),
          avatar: profileAvatar,
        }),
      });
      onUserUpdated(res.employee);
      notify('success', 'Your profile has been updated.');
      await loadDashboard();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    try {
      const res = await apiRequest<{message: string}>('/api/account/password', {
        method: 'PUT',
        body: JSON.stringify({currentPassword, newPassword}),
      });
      setCurrentPassword('');
      setNewPassword('');
      notify('success', res.message);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSubmitCorrection = async (e: FormEvent) => {
    e.preventDefault();
    setSubmittingCorr(true);
    try {
      await apiRequest('/api/employee/corrections', {
        method: 'POST',
        body: JSON.stringify({
          workDate: corrDate,
          requestedCheckIn: corrIn || null,
          requestedCheckOut: corrOut || null,
          reason: corrReason.trim(),
        }),
      });
      setCorrReason('');
      setCorrIn('');
      setCorrOut('');
      notify('success', 'Correction request submitted for admin review.');
      await loadDashboard();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSubmittingCorr(false);
    }
  };

  const navItems: Array<{id: EmployeeTab; label: string; Icon: typeof Clock}> = [
    {id: 'attendance', label: 'Attendance', Icon: Clock},
    {id: 'history', label: 'History', Icon: Calendar},
    {id: 'corrections', label: 'Requests', Icon: FileEdit},
    {id: 'profile', label: 'Profile', Icon: User},
  ];

  if (loading || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500">Loading your attendance dashboard...</div>
      </div>
    );
  }

  const tz = data.company?.timezone || 'UTC';
  const activeSession = data.today.activeSession;
  const latestToday = data.today.latestRecord;

  return (
    <div className="min-h-screen bg-slate-50 pb-20 md:pb-10">
      {/* Compact sticky top header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <BrandLogo name={data.company?.name || 'TimeMark'} logo={data.company?.logo} />

          <nav className="hidden md:flex items-center gap-6">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  'text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors',
                  tab === item.id
                    ? 'border-blue-600 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900',
                )}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton />
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-6">
        {tab === 'attendance' && (
          <div className="space-y-6">
            {/* Employee identity + live clock hero grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <section className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 flex flex-col justify-between">
                <div className="flex items-center gap-4">
                  <Avatar src={data.employee.avatar} name={data.employee.fullName} size="xl" />
                  <div className="min-w-0">
                    <h1 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">
                      {data.employee.fullName}
                    </h1>
                    <p className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono font-medium text-slate-700">{data.employee.employeeId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{data.employee.department}</span>
                      <span aria-hidden="true">·</span>
                      <span>{data.employee.designation}</span>
                    </p>
                  </div>
                </div>

                <div className="mt-8">
                  <p className="text-xs font-medium text-slate-500">{dateText}</p>
                  <p className="mt-1 font-mono text-4xl sm:text-5xl font-semibold tracking-tight text-slate-900 tabular-nums">
                    {clockText}
                  </p>
                  <p className="mt-1.5 text-xs text-slate-500">
                    Server-verified time ({tz}) · Schedule {data.officeSchedule.openingTime}–{data.officeSchedule.closingTime}
                  </p>
                </div>

                <div className="mt-6 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    {data.networkAuthorized ? (
                      <>
                        <ShieldCheck className="h-4 w-4 text-emerald-600" />
                        <span className="text-emerald-700 font-medium">
                          {data.ipRestrictionEnabled ? 'Authorized company network' : 'Network restriction disabled'}
                        </span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="h-4 w-4 text-red-600" />
                        <span className="text-red-700 font-medium">
                          Outside authorized office network
                        </span>
                      </>
                    )}
                  </div>
                  <span className="font-mono text-slate-500">IP: {data.clientIp}</span>
                </div>
              </section>

              {/* Prominent Check In / Check Out action panel */}
              <section className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900">Today&apos;s Attendance</h2>
                    {latestToday ? (
                      <AttendanceStatusText status={latestToday.status} />
                    ) : (
                      <span className="text-xs font-medium text-slate-500">Not checked in</span>
                    )}
                  </div>

                  <dl className="mt-5 grid grid-cols-3 gap-4 border-t border-b border-slate-100 py-4">
                    <div>
                      <dt className="text-xs text-slate-500">Check In</dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {latestToday?.checkInTime ? formatTimeInTz(latestToday.checkInTime, tz) : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Check Out</dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {latestToday?.checkOutTime ? formatTimeInTz(latestToday.checkOutTime, tz) : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Hours</dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {formatHours(data.today.totalHours)}
                      </dd>
                    </div>
                  </dl>
                </div>

                {confirmation && (
                  <div
                    role="status"
                    className={cn(
                      'mt-4 rounded-lg border px-3.5 py-2.5 text-xs font-medium',
                      confirmation.type === 'success'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-red-200 bg-red-50 text-red-700',
                    )}
                  >
                    {confirmation.text}
                  </div>
                )}

                <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={!data.today.canCheckIn || punching !== null || !isOnline}
                    onClick={() => void handlePunch('in')}
                    className="min-h-[56px] w-full rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold tracking-wide text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
                  >
                    <LogIn className="h-5 w-5" />
                    {punching === 'in' ? 'RECORDING...' : 'CHECK IN'}
                  </button>
                  <button
                    type="button"
                    disabled={!data.today.canCheckOut || punching !== null || !isOnline}
                    onClick={() => void handlePunch('out')}
                    className="min-h-[56px] w-full rounded-xl bg-red-600 px-5 py-3 text-sm font-bold tracking-wide text-white hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
                  >
                    <LogOut className="h-5 w-5" />
                    {punching === 'out' ? 'RECORDING...' : 'CHECK OUT'}
                  </button>
                </div>

                {activeSession && (
                  <p className="mt-3 text-xs text-slate-500 text-center">
                    Shift active since {formatTimeInTz(activeSession.checkInTime, tz)}. Tap Check Out when finished.
                  </p>
                )}
              </section>
            </div>

            {/* Summary KPI row */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">This Week Hours</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {data.summaries.weekHours.toFixed(1)}h
                </p>
                <p className="mt-1 text-xs text-slate-500">{data.summaries.weekDays} day(s) logged</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">This Month Hours</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {data.summaries.monthHours.toFixed(1)}h
                </p>
                <p className="mt-1 text-xs text-slate-500">Total recorded</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Days Present (Month)</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {data.summaries.monthDaysPresent}
                </p>
                <p className="mt-1 text-xs text-slate-500">Unique working dates</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Late Arrivals (Month)</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {data.summaries.monthLateCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">{data.officeSchedule.lateGraceMinutes}m grace rule</p>
              </div>
            </section>

            {/* Recent attendance list */}
            <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
                <h2 className="text-sm font-semibold text-slate-900">Recent Shifts</h2>
                <button
                  type="button"
                  onClick={() => setTab('history')}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                >
                  View all history
                </button>
              </div>
              {data.history.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">
                  No attendance entries recorded yet. Tap Check In above to log your first shift.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-semibold text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-6 py-3">Date</th>
                        <th className="px-4 py-3">Check In</th>
                        <th className="px-4 py-3">Check Out</th>
                        <th className="px-4 py-3 text-right">Hours</th>
                        <th className="px-6 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.history.slice(0, 7).map((rec) => (
                        <tr key={rec.id} className="hover:bg-slate-50/70">
                          <td className="px-6 py-3 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                            {rec.workDate}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                            {formatTimeInTz(rec.checkInTime, tz)}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                            {formatTimeInTz(rec.checkOutTime, tz)}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 text-right tabular-nums whitespace-nowrap">
                            {rec.workingHours.toFixed(2)}h
                          </td>
                          <td className="px-6 py-3">
                            <AttendanceStatusText status={rec.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'history' && (
          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Attendance History</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Showing your latest {data.history.length} recorded shifts ({tz})
                </p>
              </div>
            </div>
            {data.history.length === 0 ? (
              <p className="p-10 text-center text-sm text-slate-500">No attendance history yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-6 py-3">Date</th>
                      <th className="px-4 py-3">Check In</th>
                      <th className="px-4 py-3">Check Out</th>
                      <th className="px-4 py-3 text-right">Hours</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-6 py-3">IP Address</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.history.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                          {rec.workDate}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                          {formatTimeInTz(rec.checkInTime, tz)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                          {formatTimeInTz(rec.checkOutTime, tz)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-right font-medium text-slate-900 tabular-nums whitespace-nowrap">
                          {rec.workingHours.toFixed(2)}h
                        </td>
                        <td className="px-4 py-3">
                          <AttendanceStatusText status={rec.status} />
                        </td>
                        <td className="px-6 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                          {rec.checkInIp || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'corrections' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSubmitCorrection}
              className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4 h-fit"
            >
              <div>
                <h2 className="text-base font-bold text-slate-900">Request Correction</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ask an administrator to adjust a missed check-in or check-out.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Work Date *</label>
                <input
                  type="date"
                  required
                  value={corrDate}
                  onChange={(e) => setCorrDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Check-in Time</label>
                  <input
                    type="time"
                    value={corrIn}
                    onChange={(e) => setCorrIn(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Check-out Time</label>
                  <input
                    type="time"
                    value={corrOut}
                    onChange={(e) => setCorrOut(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Reason *</label>
                <textarea
                  required
                  minLength={4}
                  rows={3}
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="Describe why this adjustment is needed..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={submittingCorr}
                className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {submittingCorr ? 'Submitting...' : 'Submit Request'}
              </button>
            </form>

            <section className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100">
                <h2 className="text-base font-bold text-slate-900">Your Requests</h2>
              </div>
              {data.corrections.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">No correction requests submitted yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.corrections.map((c) => (
                    <div key={c.id} className="px-6 py-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">{c.workDate}</span>
                        <span
                          className={cn(
                            'text-xs font-semibold capitalize',
                            c.status === 'approved'
                              ? 'text-emerald-700'
                              : c.status === 'rejected'
                                ? 'text-red-700'
                                : 'text-amber-700',
                          )}
                        >
                          {c.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">{c.reason}</p>
                      <p className="mt-1.5 text-xs text-slate-400 font-mono">
                        Requested: {c.requestedCheckIn || '—'} → {c.requestedCheckOut || '—'}
                      </p>
                      {c.adminNote && (
                        <p className="mt-1.5 text-xs text-slate-700">
                          Admin note: {c.adminNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'profile' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSaveProfile}
              className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 space-y-5"
            >
              <div className="flex items-center gap-4">
                <Avatar src={profileAvatar} name={profileName || data.employee.fullName} size="xl" />
                <div>
                  <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    Change Photo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => void handleAvatarUpload(e.target.files?.[0])}
                    />
                  </label>
                  <p className="mt-1 text-xs text-slate-500">
                    {data.employee.employeeId} · {data.employee.department} · {data.employee.designation}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full Name</label>
                  <input
                    type="text"
                    required
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address</label>
                  <input
                    type="email"
                    disabled
                    value={data.employee.email}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Phone Number</label>
                  <input
                    type="tel"
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Emergency Contact</label>
                  <input
                    type="text"
                    value={profileEmergency}
                    onChange={(e) => setProfileEmergency(e.target.value)}
                    placeholder="Name & phone"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Home Address</label>
                <input
                  type="text"
                  value={profileAddress}
                  onChange={(e) => setProfileAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </form>

            <form
              onSubmit={handleChangePassword}
              className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4 h-fit"
            >
              <h2 className="text-base font-bold text-slate-900">Change Password</h2>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">New Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={savingPassword}
                className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {savingPassword ? 'Updating...' : 'Update Password'}
              </button>
              <div className="pt-2 border-t border-slate-100 sm:hidden">
                <PWAInstallButton />
              </div>
            </form>
          </div>
        )}
      </main>

      {/* Mobile bottom thumb-zone tab bar */}
      <nav
        aria-label="Employee navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md grid grid-cols-4 h-16 pb-safe"
      >
        {navItems.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors',
                active ? 'text-blue-600' : 'text-slate-500',
              )}
            >
              <item.Icon className="h-5 w-5" />
              <span className="text-[11px] font-medium leading-none">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
