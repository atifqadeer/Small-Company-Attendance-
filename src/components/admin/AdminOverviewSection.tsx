import {useCallback, useEffect, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {apiRequest} from '../../lib/api.ts';
import {formatDateTimeInTz} from '../../lib/utils.ts';
import type {AdminOverviewData} from '../../types.ts';

export function AdminOverviewSection({
  onNavigate,
  notify,
}: {
  onNavigate: (section: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<AdminOverviewData>('/api/admin/overview');
      setData(res);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading || !data) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
        <div className="h-72 rounded-2xl border border-slate-200 bg-white" />
      </div>
    );
  }

  const {stats, monthlyStats, dailyTrend, departmentBreakdown, recentActivities, timezone} = data;

  const kpis = [
    {label: 'Total Employees', value: stats.totalEmployees, sub: `${stats.activeEmployees} active`},
    {label: 'Checked In Now', value: stats.checkedInNow, sub: `${stats.attendancePercentage}% attendance today`, accent: 'text-emerald-700'},
    {label: 'Checked Out Today', value: stats.checkedOutToday, sub: `${stats.earlyCheckoutsToday} early checkouts`},
    {label: 'Absent Today', value: stats.absentToday, sub: `${stats.lateToday} late arrivals`, accent: stats.absentToday > 0 ? 'text-red-700' : undefined},
  ];

  return (
    <div className="space-y-6">
      {/* Primary KPI row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((item) => (
          <div key={item.label} className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-slate-500">{item.label}</p>
            <p className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${item.accent || 'text-slate-900'}`}>
              {item.value}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">{item.sub}</p>
          </div>
        ))}
      </div>

      {/* Secondary metrics bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Working Hours Today</p>
          <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {stats.totalHoursToday.toFixed(1)}h
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Monthly Hours ({monthlyStats.month})</p>
          <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {monthlyStats.totalHours.toFixed(1)}h
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Late Arrivals (Month)</p>
          <p className="mt-1 font-mono text-xl font-semibold text-amber-700 tabular-nums">
            {monthlyStats.lateArrivals}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('attendance')}
          className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 transition-colors"
        >
          <p className="text-xs text-slate-500">Pending Corrections</p>
          <p className="mt-1 font-mono text-xl font-semibold text-blue-600 tabular-nums">
            {stats.pendingCorrections}
          </p>
        </button>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">14-Day Attendance Trend</h2>
              <p className="text-xs text-slate-500">Present vs. late check-ins across all departments</p>
            </div>
            <span className="text-xs text-slate-400 font-mono">{timezone}</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyTrend} margin={{top: 8, right: 8, left: -20, bottom: 0}}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="label" tick={{fontSize: 11, fill: '#64748B'}} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{fontSize: 11, fill: '#64748B'}} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="present" name="Present" fill="#2563EB" radius={[4, 4, 0, 0]} />
                <Bar dataKey="late" name="Late" fill="#D97706" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-sm font-semibold text-slate-900">Department Presence</h2>
          <p className="text-xs text-slate-500 mb-4">Checked in today and monthly hours</p>
          {departmentBreakdown.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No departments configured yet.</p>
          ) : (
            <div className="space-y-4">
              {departmentBreakdown.map((dept) => {
                const pct =
                  dept.totalEmployees > 0
                    ? Math.round((dept.presentToday / dept.totalEmployees) * 100)
                    : 0;
                return (
                  <div key={dept.name}>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-slate-800">{dept.name}</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {dept.presentToday}/{dept.totalEmployees} · {dept.monthHours}h
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-blue-600 transition-all"
                        style={{width: `${pct}%`}}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Recent Activity */}
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Activity</h2>
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="text-xs font-semibold text-blue-600 hover:text-blue-700"
          >
            View audit log
          </button>
        </div>
        {recentActivities.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No recent activities recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentActivities.map((act) => (
              <div key={act.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900">{act.actorName}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-600">{act.details}</span>
                </div>
                <span className="font-mono text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                  {formatDateTimeInTz(act.createdAt, timezone)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
