import {Download, Plus, Trash2} from 'lucide-react';
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {apiDownload, apiRequest} from '../../lib/api.ts';
import {formatDateTimeInTz} from '../../lib/utils.ts';
import type {AuditLog, Department, EmployeeReportRow} from '../../types.ts';
import {EmploymentStatusText} from '../ui/Primitives.tsx';

export function DepartmentsSection({
  notify,
}: {
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{departments: Department[]}>('/api/admin/departments');
      setDepartments(res.departments);
    } catch (err) {
      notify('error', (err as Error).message);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/admin/departments', {
        method: 'POST',
        body: JSON.stringify({name: name.trim(), description: description.trim()}),
      });
      setName('');
      setDescription('');
      notify('success', 'Department added.');
      await load();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (dept: Department) => {
    try {
      await apiRequest(`/api/admin/departments/${dept.id}`, {method: 'DELETE'});
      notify('success', `Removed ${dept.name}.`);
      await load();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleCreate}
        className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-6 space-y-4 h-fit"
      >
        <h2 className="text-base font-bold text-slate-900">Add Department</h2>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Department Name *</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Finance"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Description</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Accounting and payroll"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
        >
          <Plus className="h-4 w-4" />
          {saving ? 'Adding...' : 'Create Department'}
        </button>
      </form>

      <section className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-base font-bold text-slate-900">Departments ({departments.length})</h2>
        </div>
        {departments.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No departments created yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {departments.map((d) => (
              <div key={d.id} className="px-6 py-4 flex items-center justify-between gap-4">
                <div>
                  <p className="font-semibold text-slate-900">{d.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {d.description || 'No description'} · <span className="font-mono tabular-nums">{d.employeeCount ?? 0}</span> employees
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(d)}
                  aria-label={`Delete ${d.name}`}
                  className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function ReportsSection({
  notify,
}: {
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [rows, setRows] = useState<EmployeeReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{month: string; report: EmployeeReportRow[]}>(
        `/api/admin/reports?month=${encodeURIComponent(month)}`,
      );
      setRows(res.report);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [month, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportFile = async (format: 'csv' | 'xlsx') => {
    try {
      await apiDownload(
        `/api/admin/attendance/export?format=${format}&month=${encodeURIComponent(month)}`,
        `attendance-report-${month}.${format}`,
      );
      notify('success', `Downloaded ${format.toUpperCase()} report for ${month}.`);
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <label className="text-xs font-semibold text-slate-600">Report Month</label>
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void exportFile('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void exportFile('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel (.xlsx)
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        {loading ? (
          <p className="p-8 text-center text-sm text-slate-500">Generating report...</p>
        ) : rows.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500">No employees found for this report.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3">Employee ID</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Days Present</th>
                  <th className="px-4 py-3 text-right">Total Hours</th>
                  <th className="px-4 py-3 text-right">Avg / Day</th>
                  <th className="px-4 py-3 text-right">Late</th>
                  <th className="px-6 py-3 text-right">Early Out</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">{r.employeeId}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">{r.fullName}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{r.department}</td>
                    <td className="px-4 py-3"><EmploymentStatusText status={r.employmentStatus} /></td>
                    <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">{r.daysPresent}</td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-right text-slate-900 tabular-nums">
                      {r.totalHours.toFixed(2)}h
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-right text-slate-600 tabular-nums">
                      {r.averageHours.toFixed(2)}h
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-right text-amber-700 tabular-nums">
                      {r.lateDays}
                    </td>
                    <td className="px-6 py-3 font-mono text-xs text-right text-orange-700 tabular-nums">
                      {r.earlyCheckouts}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function AuditLogsSection({
  timezone,
  notify,
}: {
  timezone: string;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{logs: AuditLog[]}>('/api/admin/audit-logs')
      .then((res) => setLogs(res.logs))
      .catch((err) => notify('error', (err as Error).message))
      .finally(() => setLoading(false));
  }, [notify]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100">
        <h2 className="text-base font-bold text-slate-900">System Audit Log</h2>
        <p className="text-xs text-slate-500 mt-0.5">Immutable record of attendance actions, admin corrections, and settings changes</p>
      </div>
      {loading ? (
        <p className="p-8 text-center text-sm text-slate-500">Loading audit logs...</p>
      ) : logs.length === 0 ? (
        <p className="p-8 text-center text-sm text-slate-500">No audit entries yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-5 py-3">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums">
                    {formatDateTimeInTz(l.createdAt, timezone)}
                  </td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap">
                    <span className="font-semibold text-slate-900">{l.actorName}</span>
                    <span className="text-slate-400 ml-1 capitalize">({l.actorRole})</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">{l.action}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{l.details}</td>
                  <td className="px-5 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">{l.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
