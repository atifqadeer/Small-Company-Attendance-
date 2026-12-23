import {Download, Plus, Search, X} from 'lucide-react';
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {apiDownload, apiRequest} from '../../lib/api.ts';
import {formatDateInputForTz, formatTimeInTz} from '../../lib/utils.ts';
import type {
  AttendanceRecord,
  CorrectionRequest,
  Department,
  EmployeeProfile,
} from '../../types.ts';
import {AttendanceStatusText} from '../ui/Primitives.tsx';

export function AttendanceSection({
  notify,
}: {
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [subTab, setSubTab] = useState<'records' | 'corrections'>('records');
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [timezone, setTimezone] = useState('UTC');
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [date, setDate] = useState('');
  const [month, setMonth] = useState('');
  const [status, setStatus] = useState('');

  // Modal state
  const [editing, setEditing] = useState<AttendanceRecord | null>(null);
  const [addingOpen, setAddingOpen] = useState(false);
  const [empInternalId, setEmpInternalId] = useState('');
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [checkInInput, setCheckInInput] = useState('');
  const [checkOutInput, setCheckOutInput] = useState('');
  const [isLate, setIsLate] = useState(false);
  const [isEarly, setIsEarly] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (department) params.set('department', department);
      if (date) params.set('date', date);
      if (month) params.set('month', month);
      if (status) params.set('status', status);

      const [attRes, deptRes, empRes] = await Promise.all([
        apiRequest<{
          timezone: string;
          records: AttendanceRecord[];
          corrections: CorrectionRequest[];
        }>(`/api/admin/attendance?${params.toString()}`),
        apiRequest<{departments: Department[]}>('/api/admin/departments'),
        apiRequest<{employees: EmployeeProfile[]}>('/api/admin/employees'),
      ]);
      setTimezone(attRes.timezone);
      setRecords(attRes.records);
      setCorrections(attRes.corrections);
      setDepartments(deptRes.departments);
      setEmployees(empRes.employees);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [search, department, date, month, status, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const openAdd = () => {
    setEditing(null);
    setEmpInternalId(employees[0]?.id || '');
    setWorkDate(new Date().toISOString().slice(0, 10));
    setCheckInInput('');
    setCheckOutInput('');
    setIsLate(false);
    setIsEarly(false);
    setNotes('');
    setAddingOpen(true);
  };

  const openEdit = (rec: AttendanceRecord) => {
    setEditing(rec);
    setWorkDate(rec.workDate);
    setCheckInInput(formatDateInputForTz(rec.checkInTime, timezone));
    setCheckOutInput(formatDateInputForTz(rec.checkOutTime, timezone));
    setIsLate(rec.isLate);
    setIsEarly(rec.isEarlyCheckout);
    setNotes(rec.notes || '');
    setAddingOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        checkInTime: checkInInput ? new Date(checkInInput).toISOString() : null,
        checkOutTime: checkOutInput ? new Date(checkOutInput).toISOString() : null,
        isLate,
        isEarlyCheckout: isEarly,
        notes: notes.trim(),
      };
      if (editing) {
        await apiRequest(`/api/admin/attendance/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('success', 'Attendance record corrected and logged.');
      } else {
        await apiRequest('/api/admin/attendance', {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            employeeInternalId: empInternalId,
            workDate,
          }),
        });
        notify('success', 'Missing attendance record added.');
      }
      setAddingOpen(false);
      await load();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleCorrection = async (id: string, decision: 'approved' | 'rejected') => {
    try {
      await apiRequest(`/api/admin/corrections/${id}`, {
        method: 'PUT',
        body: JSON.stringify({decision, adminNote: decision === 'approved' ? 'Approved by admin' : 'Rejected by admin'}),
      });
      notify('success', `Correction request ${decision}.`);
      await load();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const exportFile = async (format: 'csv' | 'xlsx') => {
    try {
      const params = new URLSearchParams({format});
      if (month) params.set('month', month);
      if (department) params.set('department', department);
      await apiDownload(`/api/admin/attendance/export?${params.toString()}`, `attendance.${format}`);
      notify('success', `Exported ${format.toUpperCase()} report.`);
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const pendingCount = corrections.filter((c) => c.status === 'pending').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => setSubTab('records')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'records' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            All Records ({records.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('corrections')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'corrections' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Correction Requests ({pendingCount} pending)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void exportFile('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => void exportFile('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Record
          </button>
        </div>
      </div>

      {subTab === 'records' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name or ID..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                if (e.target.value) setMonth('');
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums"
            />
            <input
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                if (e.target.value) setDate('');
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums"
            />
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="checked_in">Checked In</option>
              <option value="checked_out">Checked Out</option>
              <option value="late">Late Arrival</option>
              <option value="early_checkout">Early Checkout</option>
              <option value="late_and_early">Late & Early Out</option>
              <option value="half_day">Half Day</option>
            </select>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {loading ? (
              <p className="p-8 text-center text-sm text-slate-500">Loading attendance records...</p>
            ) : records.length === 0 ? (
              <p className="p-10 text-center text-sm text-slate-500">
                No attendance records match the current filters.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">Employee</th>
                      <th className="px-3 py-3">Date</th>
                      <th className="px-3 py-3">Check In</th>
                      <th className="px-3 py-3">Check Out</th>
                      <th className="px-3 py-3 text-right">Hours</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3">IP</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {records.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{r.employeeName}</span>
                          <span className="block font-mono text-[11px] text-slate-500">
                            {r.employeeId} · {r.department}
                          </span>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {r.workDate}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                          {formatTimeInTz(r.checkInTime, timezone)}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                          {formatTimeInTz(r.checkOutTime, timezone)}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs font-medium text-right text-slate-900 tabular-nums whitespace-nowrap">
                          {r.workingHours.toFixed(2)}h
                        </td>
                        <td className="px-3 py-3">
                          <AttendanceStatusText status={r.status} />
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {r.checkInIp || '—'}
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEdit(r)}
                            className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          {corrections.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">No correction requests yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {corrections.map((c) => (
                <div key={c.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-slate-900">{c.employeeName}</span>
                      <span className="font-mono text-xs text-slate-500">{c.employeeId}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-xs text-slate-700">{c.workDate}</span>
                    </div>
                    <p className="text-xs text-slate-600">{c.reason}</p>
                    <p className="text-xs font-mono text-slate-400">
                      Requested: {c.requestedCheckIn || '—'} → {c.requestedCheckOut || '—'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {c.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCorrection(c.id, 'approved')}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCorrection(c.id, 'rejected')}
                          className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <span
                        className={`text-xs font-semibold capitalize ${
                          c.status === 'approved' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {c.status}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {addingOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form onSubmit={handleSave} className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">
                {editing ? `Correct Attendance (${editing.employeeId})` : 'Add Missing Attendance Record'}
              </h3>
              <button
                type="button"
                onClick={() => setAddingOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!editing && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Employee *</label>
                  <select
                    required
                    value={empInternalId}
                    onChange={(e) => setEmpInternalId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.employeeId} — {e.fullName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Work Date *</label>
                  <input
                    type="date"
                    required
                    value={workDate}
                    onChange={(e) => setWorkDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Check-in Timestamp</label>
                <input
                  type="datetime-local"
                  value={checkInInput}
                  onChange={(e) => setCheckInInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Check-out Timestamp</label>
                <input
                  type="datetime-local"
                  value={checkOutInput}
                  onChange={(e) => setCheckOutInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="flex items-center gap-6">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input type="checkbox" checked={isLate} onChange={(e) => setIsLate(e.target.checked)} />
                Mark Late Arrival
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input type="checkbox" checked={isEarly} onChange={(e) => setIsEarly(e.target.checked)} />
                Mark Early Checkout
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Administrative Note</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Reason for correction (logged in audit trail)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAddingOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save Record'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
