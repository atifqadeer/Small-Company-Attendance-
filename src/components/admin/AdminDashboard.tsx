import {
  Activity,
  BarChart3,
  Building2,
  CalendarCheck,
  Clock,
  Database,
  FileText,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Shield,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import {useState} from 'react';
import {cn} from '../../lib/utils.ts';
import type {AdminProfile, CompanySummary} from '../../types.ts';
import {PWAInstallButton} from '../PWAInstallButton.tsx';
import {Avatar, BrandLogo} from '../ui/Primitives.tsx';
import {AdminOverviewSection} from './AdminOverviewSection.tsx';
import {AttendanceSection} from './AttendanceSection.tsx';
import {AuditLogsSection, DepartmentsSection, ReportsSection} from './DepartmentsAndReports.tsx';
import {EmployeesSection} from './EmployeesSection.tsx';
import {LiveAttendanceSection} from './LiveAttendanceSection.tsx';
import {
  AdminProfileSection,
  AttendanceSettingsSection,
  CompanySettingsSection,
  DatabaseSettingsSection,
  IpRestrictionsSection,
} from './SettingsSections.tsx';

type SectionId =
  | 'overview'
  | 'employees'
  | 'attendance'
  | 'live'
  | 'departments'
  | 'reports'
  | 'company'
  | 'rules'
  | 'ip'
  | 'database'
  | 'audit'
  | 'profile';

const NAV_ITEMS: Array<{id: SectionId; label: string; Icon: typeof LayoutDashboard}> = [
  {id: 'overview', label: 'Overview', Icon: LayoutDashboard},
  {id: 'employees', label: 'Employees', Icon: Users},
  {id: 'attendance', label: 'Attendance', Icon: CalendarCheck},
  {id: 'live', label: 'Live Attendance', Icon: Activity},
  {id: 'departments', label: 'Departments', Icon: Layers},
  {id: 'reports', label: 'Reports', Icon: BarChart3},
  {id: 'company', label: 'Company Settings', Icon: Building2},
  {id: 'rules', label: 'Attendance Settings', Icon: Clock},
  {id: 'ip', label: 'IP Restrictions', Icon: Shield},
  {id: 'database', label: 'Database Settings', Icon: Database},
  {id: 'audit', label: 'Audit Logs', Icon: FileText},
  {id: 'profile', label: 'Admin Profile', Icon: UserCog},
];

export function AdminDashboard({
  user,
  company,
  onCompanyUpdated,
  onUserUpdated,
  onLogout,
  notify,
}: {
  user: AdminProfile;
  company: CompanySummary | null;
  onCompanyUpdated: (c: CompanySummary) => void;
  onUserUpdated: (u: AdminProfile) => void;
  onLogout: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [section, setSection] = useState<SectionId>('overview');
  const [mobileOpen, setMobileOpen] = useState(false);

  const activeNav = NAV_ITEMS.find((i) => i.id === section) || NAV_ITEMS[0];

  const handleSelect = (id: string) => {
    setSection(id as SectionId);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-200">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-800 shrink-0">
        <BrandLogo name={company?.name || 'TimeMark'} logo={company?.logo} dark />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto scroll-thin px-3 py-4 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={cn(
                'w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap',
                active
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white',
              )}
            >
              <item.Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-3 space-y-2 shrink-0">
        <PWAInstallButton variant="dark" />
        <button
          type="button"
          onClick={() => void onLogout()}
          className="w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full shadow-2xl z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 border-b border-slate-200 bg-white/95 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-slate-900 truncate">{activeNav.label}</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSection('profile')}
            className="flex items-center gap-2.5 rounded-lg px-2 py-1 hover:bg-slate-100 transition-colors shrink-0"
          >
            <Avatar src={user.avatar} name={user.fullName} size="sm" />
            <div className="hidden sm:block text-left">
              <p className="text-xs font-semibold text-slate-900 leading-tight">{user.fullName}</p>
              <p className="text-[11px] text-slate-500 leading-tight">Administrator</p>
            </div>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {section === 'overview' && (
            <AdminOverviewSection onNavigate={handleSelect} notify={notify} />
          )}
          {section === 'employees' && <EmployeesSection notify={notify} />}
          {section === 'attendance' && <AttendanceSection notify={notify} />}
          {section === 'live' && <LiveAttendanceSection notify={notify} />}
          {section === 'departments' && <DepartmentsSection notify={notify} />}
          {section === 'reports' && <ReportsSection notify={notify} />}
          {section === 'company' && (
            <CompanySettingsSection onCompanyUpdated={onCompanyUpdated} notify={notify} />
          )}
          {section === 'rules' && <AttendanceSettingsSection notify={notify} />}
          {section === 'ip' && <IpRestrictionsSection notify={notify} />}
          {section === 'database' && <DatabaseSettingsSection notify={notify} />}
          {section === 'audit' && (
            <AuditLogsSection timezone={company?.timezone || 'UTC'} notify={notify} />
          )}
          {section === 'profile' && (
            <AdminProfileSection user={user} onUserUpdated={onUserUpdated} notify={notify} />
          )}
        </main>
      </div>
    </div>
  );
}
