import {RefreshCw} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {apiRequest} from '../../lib/api.ts';
import {formatTimeInTz} from '../../lib/utils.ts';
import type {LiveAttendanceData} from '../../types.ts';
import {AttendanceStatusText} from '../ui/Primitives.tsx';

export function LiveAttendanceSection({
  notify,
}: {
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [data, setData] = useState<LiveAttendanceData | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      const res = await apiRequest<LiveAttendanceData>('/api/admin/live-attendance');
      setData(res);
    } catch (err) {
      if (!quiet) notify('error', (err as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [notify]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void load(true);
    }, 10_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, load]);

  if (!data) {
    return <p className="p-8 text-center text-sm text-slate-500">Loading live attendance feed...</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs text-slate-600">
          {autoRefresh && (
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
          )}
          <span className="font-medium">
            {autoRefresh ? 'Auto-refreshing every 10s' : 'Auto-refresh paused'}
          </span>
          <span className="text-slate-300">·</span>
          <span className="font-mono">{data.todayDate} ({data.timezone})</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {autoRefresh ? 'Pause' : 'Resume'}
          </button>
          <button
            type="button"
            onClick={() => void load(false)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Currently working table */}
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Currently Working ({data.currentlyWorking.length})
          </h2>
        </div>
        {data.currentlyWorking.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">
            No employees are currently checked in.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Employee ID</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Check-in Time</th>
                  <th className="px-4 py-3 text-right">Elapsed</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3">IP Address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.currentlyWorking.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">{r.employeeId}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">{r.employeeName}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{r.department}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                      {formatTimeInTz(r.checkInTime, data.timezone)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-right text-emerald-700 tabular-nums whitespace-nowrap">
                      {r.workingHours.toFixed(2)}h
                    </td>
                    <td className="px-4 py-3"><AttendanceStatusText status={r.status} /></td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">{r.checkInIp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Checked out today */}
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">
            Completed Today ({data.completedToday.length})
          </h2>
        </div>
        {data.completedToday.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No completed shifts yet today.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Employee ID</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Check-in</th>
                  <th className="px-4 py-3">Check-out</th>
                  <th className="px-4 py-3 text-right">Hours</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3">IP Address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.completedToday.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">{r.employeeId}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">{r.employeeName}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{r.department}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                      {formatTimeInTz(r.checkInTime, data.timezone)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                      {formatTimeInTz(r.checkOutTime, data.timezone)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-right text-slate-900 tabular-nums whitespace-nowrap">
                      {r.workingHours.toFixed(2)}h
                    </td>
                    <td className="px-4 py-3"><AttendanceStatusText status={r.status} /></td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">{r.checkInIp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Not checked in yet */}
      {data.notCheckedIn.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">
              Not Checked In Yet ({data.notCheckedIn.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-100">
            {data.notCheckedIn.map((e) => (
              <div key={e.id} className="bg-white px-5 py-3.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{e.fullName}</p>
                  <p className="text-slate-500">{e.department} · {e.designation}</p>
                </div>
                <span className="font-mono text-slate-400">{e.employeeId}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
