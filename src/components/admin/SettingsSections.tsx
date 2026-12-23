import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {apiDownload, apiRequest} from '../../lib/api.ts';
import {
  COMMON_TIMEZONES,
  readAndResizeImageFile,
  WEEKDAYS,
  cn,
} from '../../lib/utils.ts';
import type {
  AdminProfile,
  CompanySummary,
  OfficeLocation,
  PublicSettings,
  StorageStatusInfo,
} from '../../types.ts';
import {Avatar} from '../ui/Primitives.tsx';

interface SettingsBundle {
  company: {
    name: string;
    logo: string;
    email: string;
    phone: string;
    address: string;
    timezone: string;
  };
  settings: PublicSettings;
  storageStatus: StorageStatusInfo;
  detectedClientIp: string;
}

export function useAdminSettings(notify: (type: 'success' | 'error', text: string) => void) {
  const [bundle, setBundle] = useState<SettingsBundle | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const res = await apiRequest<SettingsBundle>('/api/admin/settings');
      setBundle(res);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return {bundle, loading, reload};
}

export function CompanySettingsSection({
  onCompanyUpdated,
  notify,
}: {
  onCompanyUpdated: (company: CompanySummary) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const {bundle, loading, reload} = useAdminSettings(notify);
  const [name, setName] = useState('');
  const [logo, setLogo] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (bundle?.company) {
      setName(bundle.company.name);
      setLogo(bundle.company.logo || '');
      setEmail(bundle.company.email);
      setPhone(bundle.company.phone || '');
      setAddress(bundle.company.address || '');
      setTimezone(bundle.company.timezone);
    }
  }, [bundle]);

  const handleLogo = async (file: File | undefined) => {
    if (!file) return;
    try {
      setLogo(await readAndResizeImageFile(file, 240));
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{company: CompanySummary}>('/api/admin/company', {
        method: 'PUT',
        body: JSON.stringify({name, logo, email, phone, address, timezone}),
      });
      onCompanyUpdated(res.company);
      notify('success', 'Company settings updated.');
      await reload();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="p-8 text-sm text-slate-500">Loading settings...</p>;

  return (
    <form onSubmit={handleSave} className="max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
      <div className="flex items-center gap-4">
        {logo ? (
          <img src={logo} alt="Company logo" className="h-16 w-16 rounded-xl object-cover border border-slate-200" />
        ) : (
          <div className="h-16 w-16 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-400">
            Logo
          </div>
        )}
        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
          <Upload className="h-3.5 w-3.5" />
          Upload Company Logo
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void handleLogo(e.target.files?.[0])} />
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Company Name *</label>
          <input required type="text" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Company Email *</label>
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Phone</label>
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Timezone *</label>
          <select value={timezone} onChange={(e) => setTimezone(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>{tz}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">Address</label>
        <input type="text" value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      </div>

      <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
        {saving ? 'Saving...' : 'Save Company Settings'}
      </button>
    </form>
  );
}

export function AttendanceSettingsSection({
  notify,
}: {
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const {bundle, loading, reload} = useAdminSettings(notify);
  const [workingDays, setWorkingDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [opening, setOpening] = useState('09:00');
  const [closing, setClosing] = useState('17:00');
  const [earliest, setEarliest] = useState('06:00');
  const [lateGrace, setLateGrace] = useState(15);
  const [earlyGrace, setEarlyGrace] = useState(15);
  const [halfDay, setHalfDay] = useState(4);
  const [multiSession, setMultiSession] = useState(false);
  const [midnight, setMidnight] = useState(false);
  const [selfReg, setSelfReg] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (bundle?.settings) {
      const s = bundle.settings;
      setWorkingDays(s.workingDays);
      setOpening(s.officeOpeningTime);
      setClosing(s.officeClosingTime);
      setEarliest(s.allowedCheckInStart);
      setLateGrace(s.lateGraceMinutes);
      setEarlyGrace(s.earlyCheckoutGraceMinutes);
      setHalfDay(s.halfDayThresholdHours);
      setMultiSession(s.allowMultipleSessions);
      setMidnight(s.allowMidnightShift);
      setSelfReg(s.allowSelfRegistration);
    }
  }, [bundle]);

  const toggleDay = (d: number) =>
    setWorkingDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/admin/settings/attendance', {
        method: 'PUT',
        body: JSON.stringify({
          workingDays,
          officeOpeningTime: opening,
          officeClosingTime: closing,
          allowedCheckInStart: earliest,
          lateGraceMinutes: Number(lateGrace) || 0,
          earlyCheckoutGraceMinutes: Number(earlyGrace) || 0,
          halfDayThresholdHours: Number(halfDay) || 0,
          allowMultipleSessions: multiSession,
          allowMidnightShift: midnight,
          allowSelfRegistration: selfReg,
        }),
      });
      notify('success', 'Attendance rules updated.');
      await reload();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="p-8 text-sm text-slate-500">Loading attendance settings...</p>;

  return (
    <form onSubmit={handleSave} className="max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-2">Working Days</label>
        <div className="grid grid-cols-7 gap-2">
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
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Office Opening</label>
          <input type="time" value={opening} onChange={(e) => setOpening(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Office Closing</label>
          <input type="time" value={closing} onChange={(e) => setClosing(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Earliest Check-in</label>
          <input type="time" value={earliest} onChange={(e) => setEarliest(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums" />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Late Grace (min)</label>
          <input type="number" min={0} max={180} value={lateGrace} onChange={(e) => setLateGrace(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Early Out Grace (min)</label>
          <input type="number" min={0} max={180} value={earlyGrace} onChange={(e) => setEarlyGrace(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Half-Day Threshold (hrs)</label>
          <input type="number" min={0} max={12} step={0.5} value={halfDay} onChange={(e) => setHalfDay(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums" />
        </div>
      </div>

      <div className="space-y-3 pt-2 border-t border-slate-100">
        <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
          <input type="checkbox" checked={multiSession} onChange={(e) => setMultiSession(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
          Allow multiple check-in / check-out sessions per working day
        </label>
        <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
          <input type="checkbox" checked={midnight} onChange={(e) => setMidnight(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
          Handle overnight / midnight-crossing shifts
        </label>
        <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
          <input type="checkbox" checked={selfReg} onChange={(e) => setSelfReg(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
          Allow employees to self-register from the login screen
        </label>
      </div>

      <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
        {saving ? 'Saving...' : 'Save Attendance Rules'}
      </button>
    </form>
  );
}

export function IpRestrictionsSection({
  notify,
}: {
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const {bundle, loading, reload} = useAdminSettings(notify);
  const [enabled, setEnabled] = useState(false);
  const [allowRemote, setAllowRemote] = useState(false);
  const [allowedIpsText, setAllowedIpsText] = useState('');
  const [allowedCidrsText, setAllowedCidrsText] = useState('');
  const [locations, setLocations] = useState<OfficeLocation[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (bundle?.settings) {
      setEnabled(bundle.settings.ipRestrictionEnabled);
      setAllowRemote(bundle.settings.allowRemoteAttendance);
      setAllowedIpsText(bundle.settings.allowedIps.join('\n'));
      setAllowedCidrsText(bundle.settings.allowedCidrs.join('\n'));
      setLocations(bundle.settings.officeLocations || []);
    }
  }, [bundle]);

  const addCurrentIp = () => {
    const ip = bundle?.detectedClientIp;
    if (!ip) return;
    const current = allowedIpsText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!current.includes(ip)) {
      setAllowedIpsText([...current, ip].join('\n'));
    }
  };

  const addLocation = () => {
    setLocations((prev) => [
      ...prev,
      {id: crypto.randomUUID(), name: '', address: '', ips: []},
    ]);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/admin/settings/ip', {
        method: 'PUT',
        body: JSON.stringify({
          ipRestrictionEnabled: enabled,
          allowRemoteAttendance: allowRemote,
          allowedIps: allowedIpsText.split('\n').map((s) => s.trim()).filter(Boolean),
          allowedCidrs: allowedCidrsText.split('\n').map((s) => s.trim()).filter(Boolean),
          officeLocations: locations.filter((l) => l.name.trim()),
        }),
      });
      notify('success', 'IP restriction settings saved.');
      await reload();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="p-8 text-sm text-slate-500">Loading network rules...</p>;

  return (
    <form onSubmit={handleSave} className="max-w-3xl space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900">Office Network Restrictions</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Public IP checks verify the office internet connection on the server using trusted proxy rules.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg">
            Your IP: {bundle?.detectedClientIp}
          </div>
        </div>

        <div className="space-y-3">
          <label className="flex items-center gap-3 text-sm font-medium text-slate-800 cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Enable IP address / CIDR restriction for employee check-in and check-out
          </label>
          <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={allowRemote} onChange={(e) => setAllowRemote(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Allow remote attendance company-wide (overrides IP block when enabled)
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">Allowed Public IPs (one per line)</label>
              <button
                type="button"
                onClick={addCurrentIp}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                + Add my IP
              </button>
            </div>
            <textarea
              rows={4}
              value={allowedIpsText}
              onChange={(e) => setAllowedIpsText(e.target.value)}
              placeholder={'203.0.113.10\n198.51.100.24'}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Allowed CIDR Ranges (one per line)</label>
            <textarea
              rows={4}
              value={allowedCidrsText}
              onChange={(e) => setAllowedCidrsText(e.target.value)}
              placeholder={'203.0.113.0/24\n10.0.0.0/8'}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Office Locations</h3>
            <button
              type="button"
              onClick={addLocation}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Office
            </button>
          </div>
          {locations.map((loc, idx) => (
            <div key={loc.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
              <input
                type="text"
                placeholder="Office name"
                value={loc.name}
                onChange={(e) =>
                  setLocations((prev) => prev.map((x, i) => (i === idx ? {...x, name: e.target.value} : x)))
                }
                className="sm:col-span-3 rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="Address"
                value={loc.address}
                onChange={(e) =>
                  setLocations((prev) => prev.map((x, i) => (i === idx ? {...x, address: e.target.value} : x)))
                }
                className="sm:col-span-4 rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="IPs/CIDRs (comma-separated)"
                value={loc.ips.join(', ')}
                onChange={(e) =>
                  setLocations((prev) =>
                    prev.map((x, i) =>
                      i === idx
                        ? {...x, ips: e.target.value.split(',').map((s) => s.trim()).filter(Boolean)}
                        : x,
                    ),
                  )
                }
                className="sm:col-span-4 rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => setLocations((prev) => prev.filter((_, i) => i !== idx))}
                className="sm:col-span-1 rounded-lg p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 flex justify-center"
                aria-label="Remove location"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Saving...' : 'Save IP Restrictions'}
        </button>
      </div>
    </form>
  );
}

export function DatabaseSettingsSection({
  notify,
}: {
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const {bundle, loading, reload} = useAdminSettings(notify);
  const [provider, setProvider] = useState<'file' | 'google_sheets' | 'mysql'>('file');
  const [serviceAccountEmail, setServiceAccountEmail] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [spreadsheetId, setSpreadsheetId] = useState('');
  const [spreadsheetUrl, setSpreadsheetUrl] = useState('');
  const [mysqlHost, setMysqlHost] = useState('');
  const [mysqlPort, setMysqlPort] = useState('3306');
  const [mysqlUser, setMysqlUser] = useState('');
  const [mysqlPassword, setMysqlPassword] = useState('');
  const [mysqlDatabase, setMysqlDatabase] = useState('');
  const [mysqlSsl, setMysqlSsl] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingMysql, setTestingMysql] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{ok: boolean; text: string} | null>(null);
  const [mysqlTestResult, setMysqlTestResult] = useState<{ok: boolean; text: string} | null>(null);

  useEffect(() => {
    if (bundle?.settings) {
      setProvider(bundle.storageStatus.provider);
      setServiceAccountEmail(bundle.settings.googleSheets.serviceAccountEmail || '');
      setSpreadsheetId(bundle.settings.googleSheets.spreadsheetId || '');
      setSpreadsheetUrl(bundle.settings.googleSheets.spreadsheetUrl || '');
      setMysqlHost(bundle.settings.mysql.host || '');
      setMysqlPort(String(bundle.settings.mysql.port || 3306));
      setMysqlUser(bundle.settings.mysql.user || '');
      setMysqlDatabase(bundle.settings.mysql.database || '');
      setMysqlSsl(Boolean(bundle.settings.mysql.ssl));
    }
  }, [bundle]);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiRequest<{message: string}>('/api/admin/settings/sheets/test', {
        method: 'POST',
        body: JSON.stringify({
          serviceAccountEmail: serviceAccountEmail.trim(),
          privateKey: privateKey.trim(),
          spreadsheetId: spreadsheetId.trim(),
          spreadsheetUrl: spreadsheetUrl.trim(),
        }),
      });
      setTestResult({ok: true, text: res.message});
      notify('success', res.message);
    } catch (err) {
      const msg = (err as Error).message;
      setTestResult({ok: false, text: msg});
      notify('error', msg);
    } finally {
      setTesting(false);
    }
  };

  const handleTestMysql = async () => {
    setTestingMysql(true);
    setMysqlTestResult(null);
    try {
      const res = await apiRequest<{message: string}>('/api/admin/settings/mysql/test', {
        method: 'POST',
        body: JSON.stringify({
          mysqlHost: mysqlHost.trim(),
          mysqlPort: mysqlPort.trim(),
          mysqlUser: mysqlUser.trim(),
          mysqlPassword: mysqlPassword.trim(),
          mysqlDatabase: mysqlDatabase.trim(),
          mysqlSsl,
        }),
      });
      setMysqlTestResult({ok: true, text: res.message});
      notify('success', res.message);
    } catch (err) {
      const msg = (err as Error).message;
      setMysqlTestResult({ok: false, text: msg});
      notify('error', msg);
    } finally {
      setTestingMysql(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{migrated?: boolean}>('/api/admin/settings/database', {
        method: 'PUT',
        body: JSON.stringify({
          storageProvider: provider,
          serviceAccountEmail: serviceAccountEmail.trim(),
          privateKey: privateKey.trim(),
          spreadsheetId: spreadsheetId.trim(),
          spreadsheetUrl: spreadsheetUrl.trim(),
          mysqlHost: mysqlHost.trim(),
          mysqlPort: mysqlPort.trim(),
          mysqlUser: mysqlUser.trim(),
          mysqlPassword: mysqlPassword.trim(),
          mysqlDatabase: mysqlDatabase.trim(),
          mysqlSsl,
        }),
      });
      setPrivateKey('');
      setMysqlPassword('');
      const providerName = provider === 'google_sheets' ? 'Google Sheets' : provider === 'mysql' ? 'MySQL' : 'TXT/JSON File Storage';
      notify(
        'success',
        res.migrated
          ? `Active storage switched to ${providerName}. All existing data was migrated.`
          : `Storage settings saved (${providerName}).`,
      );
      await reload();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleBackup = async () => {
    try {
      await apiDownload('/api/admin/backup', 'timemark-backup.json');
      notify('success', 'Verified backup downloaded.');
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleRestore = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiRequest('/api/admin/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      notify('success', 'Backup checksum verified and data restored.');
      await reload();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  if (loading || !bundle) return <p className="p-8 text-sm text-slate-500">Loading database settings...</p>;

  return (
    <div className="max-w-3xl space-y-6">
      {bundle.storageStatus.serverlessWarning && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <p>{bundle.storageStatus.serverlessWarning}</p>
        </div>
      )}

      <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        <div>
          <h2 className="text-base font-bold text-slate-900">Storage Provider</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Active: <strong className="text-slate-800">{bundle.storageStatus.provider === 'google_sheets' ? 'Google Sheets API' : bundle.storageStatus.provider === 'mysql' ? `MySQL${bundle.storageStatus.mysqlDatabase ? ` (${bundle.storageStatus.mysqlDatabase})` : ''}` : 'TXT/JSON Local Files'}</strong> · {bundle.storageStatus.message}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => setProvider('file')}
            className={cn(
              'rounded-xl border p-4 text-left transition-colors',
              provider === 'file' ? 'border-blue-600 bg-blue-50/50' : 'border-slate-200 hover:bg-slate-50',
            )}
          >
            <p className="text-sm font-semibold text-slate-900">TXT/JSON File Storage</p>
            <p className="mt-1 text-xs text-slate-500">Atomic writes to ./storage/*.txt files (local dev / persistent disk).</p>
          </button>
          <button
            type="button"
            onClick={() => setProvider('google_sheets')}
            className={cn(
              'rounded-xl border p-4 text-left transition-colors',
              provider === 'google_sheets' ? 'border-blue-600 bg-blue-50/50' : 'border-slate-200 hover:bg-slate-50',
            )}
          >
            <p className="text-sm font-semibold text-slate-900">Google Sheets API</p>
            <p className="mt-1 text-xs text-slate-500">Recommended for Vercel and serverless deployments. Credentials stay server-side.</p>
          </button>
          <button
            type="button"
            onClick={() => setProvider('mysql')}
            className={cn(
              'rounded-xl border p-4 text-left transition-colors',
              provider === 'mysql' ? 'border-blue-600 bg-blue-50/50' : 'border-slate-200 hover:bg-slate-50',
            )}
          >
            <p className="text-sm font-semibold text-slate-900">MySQL</p>
            <p className="mt-1 text-xs text-slate-500">Durable SQL storage. Creates the database and tables automatically.</p>
          </button>
        </div>

        {provider === 'mysql' && (
          <div className="space-y-4 pt-3 border-t border-slate-100">
            <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4 text-xs leading-relaxed text-slate-700">
              Enter your MySQL connection details. Save &amp; Activate creates the database and storage table if they do not exist, then migrates all existing records into MySQL. Credentials are encrypted server-side and never returned to the browser. Leave blank to use server environment variables (<code>MYSQL_URL</code> or <code>MYSQL_*</code>).
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="mysql-host" className="block text-xs font-semibold text-slate-700 mb-1.5">Host</label>
                <input
                  id="mysql-host"
                  type="text"
                  value={mysqlHost}
                  onChange={(e) => setMysqlHost(e.target.value)}
                  placeholder="127.0.0.1 or db.example.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="mysql-port" className="block text-xs font-semibold text-slate-700 mb-1.5">Port</label>
                <input
                  id="mysql-port"
                  type="text"
                  inputMode="numeric"
                  value={mysqlPort}
                  onChange={(e) => setMysqlPort(e.target.value)}
                  placeholder="3306"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="mysql-database" className="block text-xs font-semibold text-slate-700 mb-1.5">Database Name</label>
                <input
                  id="mysql-database"
                  type="text"
                  value={mysqlDatabase}
                  onChange={(e) => setMysqlDatabase(e.target.value)}
                  placeholder="timemark_attendance"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">Created automatically if it does not already exist.</p>
              </div>
              <div>
                <label htmlFor="mysql-user" className="block text-xs font-semibold text-slate-700 mb-1.5">Username</label>
                <input
                  id="mysql-user"
                  type="text"
                  autoComplete="off"
                  value={mysqlUser}
                  onChange={(e) => setMysqlUser(e.target.value)}
                  placeholder="root"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="mysql-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Password {bundle.settings.mysql.hasPassword && '· saved securely'}
                </label>
                <input
                  id="mysql-password"
                  type="password"
                  autoComplete="new-password"
                  value={mysqlPassword}
                  onChange={(e) => setMysqlPassword(e.target.value)}
                  placeholder={bundle.settings.mysql.hasPassword ? 'Leave blank to keep the existing password' : 'MySQL password'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
                {!bundle.settings.encryptionKeyConfigured && (
                  <p className="mt-1 text-xs text-amber-700">
                    Tip: Set CREDENTIALS_ENCRYPTION_KEY in your environment so the saved MySQL password persists across server restarts.
                  </p>
                )}
              </div>
            </div>

            <label htmlFor="mysql-ssl" className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                id="mysql-ssl"
                type="checkbox"
                checked={mysqlSsl}
                onChange={(e) => setMysqlSsl(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Use SSL/TLS when connecting to MySQL
            </label>

            {mysqlTestResult && (
              <div
                className={cn(
                  'rounded-lg border px-3.5 py-2.5 text-xs font-medium flex items-center gap-2',
                  mysqlTestResult.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700',
                )}
              >
                {mysqlTestResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
                {mysqlTestResult.text}
              </div>
            )}

            <button
              type="button"
              disabled={testingMysql}
              onClick={() => void handleTestMysql()}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
            >
              {testingMysql ? 'Connecting & preparing database...' : 'Verify Connection & Create Database'}
            </button>
          </div>
        )}

        {provider === 'google_sheets' && (
          <div className="space-y-4 pt-3 border-t border-slate-100">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Service Account Email</label>
                <input
                  type="email"
                  value={serviceAccountEmail}
                  onChange={(e) => setServiceAccountEmail(e.target.value)}
                  placeholder="attendance@project.iam.gserviceaccount.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Spreadsheet ID or URL</label>
                <input
                  type="text"
                  value={spreadsheetId}
                  onChange={(e) => {
                    setSpreadsheetId(e.target.value);
                    if (e.target.value.startsWith('http')) setSpreadsheetUrl(e.target.value);
                  }}
                  placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Service Account Private Key (PEM) {bundle.settings.googleSheets.hasPrivateKey && '· saved securely'}
              </label>
              <textarea
                rows={4}
                value={privateKey}
                onChange={(e) => setPrivateKey(e.target.value)}
                placeholder={
                  bundle.settings.googleSheets.hasPrivateKey
                    ? 'Leave blank to keep existing encrypted key, or paste a new key'
                    : '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----'
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              {!bundle.settings.encryptionKeyConfigured && (
                <p className="mt-1 text-xs text-amber-700">
                  Tip: Set CREDENTIALS_ENCRYPTION_KEY in your environment so encrypted credentials persist across server restarts.
                </p>
              )}
            </div>

            {testResult && (
              <div
                className={cn(
                  'rounded-lg border px-3.5 py-2.5 text-xs font-medium flex items-center gap-2',
                  testResult.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700',
                )}
              >
                {testResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
                {testResult.text}
              </div>
            )}

            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              {testing ? 'Verifying connection...' : 'Verify Credentials & Bootstrap Sheets'}
            </button>
          </div>
        )}

        <p className="text-xs leading-relaxed text-slate-500 pt-3 border-t border-slate-100">
          Switching providers automatically copies all existing data — company, admins, employees, departments, attendance, corrections, settings, and audit logs — into the selected storage.
        </p>

        <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Applying & migrating data...' : 'Save & Activate Storage'}
        </button>
      </form>

      {/* Integrity files table + Backup / Restore */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Backup & Restore</h3>
            <p className="text-xs text-slate-500">Exports include a SHA-256 integrity checksum verified during restore.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleBackup()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download Backup
            </button>
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              Restore Backup
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(e) => void handleRestore(e.target.files?.[0])}
              />
            </label>
          </div>
        </div>

        {bundle.storageStatus.files && bundle.storageStatus.files.length > 0 && (
          <div className="overflow-x-auto border-t border-slate-100 pt-4">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500 font-semibold border-b border-slate-100">
                <tr>
                  <th className="py-2 pr-4">File</th>
                  <th className="py-2 pr-4 text-right">Size</th>
                  <th className="py-2 pr-4">Integrity (SHA-256)</th>
                  <th className="py-2">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 font-mono">
                {bundle.storageStatus.files.map((f) => (
                  <tr key={f.name}>
                    <td className="py-2 pr-4 text-slate-800">{f.name}</td>
                    <td className="py-2 pr-4 text-right text-slate-600 tabular-nums">{f.sizeBytes} B</td>
                    <td className="py-2 pr-4 text-slate-500">{f.checksum}</td>
                    <td className={`py-2 font-sans font-medium ${f.exists ? 'text-emerald-700' : 'text-red-700'}`}>
                      {f.exists ? 'Verified' : 'Missing'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function AdminProfileSection({
  user,
  onUserUpdated,
  notify,
}: {
  user: AdminProfile;
  onUserUpdated: (user: AdminProfile) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [fullName, setFullName] = useState(user.fullName);
  const [email, setEmail] = useState(user.email);
  const [phone, setPhone] = useState(user.phone || '');
  const [avatar, setAvatar] = useState(user.avatar || '');
  const [saving, setSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{user: AdminProfile}>('/api/admin/profile', {
        method: 'PUT',
        body: JSON.stringify({fullName, email, phone, avatar}),
      });
      onUserUpdated(res.user);
      notify('success', 'Administrator profile updated.');
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handlePassword = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPwd(true);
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
      setSavingPwd(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-4xl">
      <form onSubmit={handleSave} className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-4">
          <Avatar src={avatar} name={fullName} size="xl" />
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            Change Photo
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) {
                  try {
                    setAvatar(await readAndResizeImageFile(f, 240));
                  } catch (err) {
                    notify('error', (err as Error).message);
                  }
                }
              }}
            />
          </label>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full Name</label>
          <input required type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address</label>
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Phone</label>
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Saving...' : 'Save Profile'}
        </button>
      </form>

      <form onSubmit={handlePassword} className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4 h-fit">
        <h2 className="text-base font-bold text-slate-900">Change Password</h2>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Current Password</label>
          <input required type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">New Password (min 8)</label>
          <input required minLength={8} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <button type="submit" disabled={savingPwd} className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
          {savingPwd ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
