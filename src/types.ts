export type UserRole = 'admin' | 'employee';
export type StorageProvider = 'file' | 'google_sheets' | 'mysql';
export type EmploymentStatus = 'active' | 'inactive' | 'on_leave';
export type AttendanceStatus =
  | 'present'
  | 'late'
  | 'checked_in'
  | 'checked_out'
  | 'early_checkout'
  | 'late_and_early'
  | 'absent'
  | 'half_day';

export interface CompanySummary {
  name: string;
  logo: string;
  timezone: string;
  email?: string;
  phone?: string;
  address?: string;
}

export interface AdminProfile {
  id: string;
  role: 'admin';
  fullName: string;
  email: string;
  avatar: string;
  phone: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeProfile {
  id: string;
  employeeId: string;
  role: 'employee';
  fullName: string;
  email: string;
  phone: string;
  avatar: string;
  department: string;
  designation: string;
  joiningDate: string;
  employmentStatus: EmploymentStatus;
  address: string;
  emergencyContact: string;
  allowRemote: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AuthUser = AdminProfile | EmployeeProfile;

export interface BootstrapPayload {
  setupCompleted: boolean;
  allowSelfRegistration: boolean;
  company: CompanySummary | null;
  serverTimeUtc: string;
  serverLocalDate: string;
  serverLocalTime: string;
  clientIp: string;
  ipRestrictionEnabled: boolean;
  storageProvider: StorageProvider;
  user: AuthUser | null;
}

export interface AttendanceRecord {
  id: string;
  employeeInternalId: string;
  employeeId: string;
  employeeName: string;
  department: string;
  workDate: string;
  sessionNumber: number;
  checkInTime: string | null;
  checkOutTime: string | null;
  checkInIp: string;
  checkOutIp: string;
  workingHours: number;
  isLate: boolean;
  lateMinutes: number;
  isEarlyCheckout: boolean;
  earlyMinutes: number;
  status: AttendanceStatus;
  source: 'self' | 'admin_manual' | 'admin_corrected';
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CorrectionRequest {
  id: string;
  employeeInternalId: string;
  employeeId: string;
  employeeName: string;
  department: string;
  attendanceId: string | null;
  workDate: string;
  requestedCheckIn: string | null;
  requestedCheckOut: string | null;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface Department {
  id: string;
  name: string;
  description: string;
  employeeCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface OfficeLocation {
  id: string;
  name: string;
  address: string;
  ips: string[];
}

export interface PublicSettings {
  id: string;
  workingDays: number[];
  officeOpeningTime: string;
  officeClosingTime: string;
  allowedCheckInStart: string;
  lateGraceMinutes: number;
  earlyCheckoutGraceMinutes: number;
  halfDayThresholdHours: number;
  allowMultipleSessions: boolean;
  allowMidnightShift: boolean;
  allowSelfRegistration: boolean;
  ipRestrictionEnabled: boolean;
  allowRemoteAttendance: boolean;
  allowedIps: string[];
  allowedCidrs: string[];
  officeLocations: OfficeLocation[];
  storageProvider: StorageProvider;
  googleSheets: {
    serviceAccountEmail: string;
    hasPrivateKey: boolean;
    spreadsheetId: string;
    spreadsheetUrl: string;
    worksheets: {
      company: string;
      admins: string;
      employees: string;
      departments: string;
      attendance: string;
      corrections: string;
      settings: string;
      sessions: string;
      auditLogs: string;
    };
  };
  mysql: {
    host: string;
    port: number;
    user: string;
    hasPassword: boolean;
    database: string;
    ssl: boolean;
  };
  encryptionKeyConfigured: boolean;
  updatedAt: string;
}

export interface StorageStatusInfo {
  provider: StorageProvider;
  isServerless: boolean;
  serverlessWarning: string | null;
  healthy: boolean;
  message: string;
  fileDirectory?: string;
  files?: Array<{name: string; exists: boolean; sizeBytes: number; checksum: string}>;
  spreadsheetId?: string;
  worksheets?: string[];
  mysqlDatabase?: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | 'system';
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  ip: string;
  createdAt: string;
}

export interface EmployeeDashboardData {
  employee: EmployeeProfile;
  company: CompanySummary | null;
  serverTimeUtc: string;
  workDate: string;
  localDate: string;
  localTime: string;
  clientIp: string;
  ipRestrictionEnabled: boolean;
  networkAuthorized: boolean;
  allowMultipleSessions: boolean;
  officeSchedule: {
    openingTime: string;
    closingTime: string;
    allowedCheckInStart: string;
    lateGraceMinutes: number;
    allowMidnightShift: boolean;
  };
  today: {
    records: AttendanceRecord[];
    activeSession: AttendanceRecord | null;
    latestRecord: AttendanceRecord | null;
    totalHours: number;
    canCheckIn: boolean;
    canCheckOut: boolean;
  };
  summaries: {
    weekHours: number;
    weekDays: number;
    monthHours: number;
    monthDaysPresent: number;
    monthLateCount: number;
  };
  history: AttendanceRecord[];
  corrections: CorrectionRequest[];
}

export interface AdminOverviewData {
  timezone: string;
  todayDate: string;
  serverTimeUtc: string;
  stats: {
    totalEmployees: number;
    activeEmployees: number;
    checkedInNow: number;
    checkedOutToday: number;
    absentToday: number;
    lateToday: number;
    earlyCheckoutsToday: number;
    totalHoursToday: number;
    attendancePercentage: number;
    pendingCorrections: number;
  };
  monthlyStats: {
    month: string;
    totalRecords: number;
    totalHours: number;
    lateArrivals: number;
    earlyCheckouts: number;
    pendingCorrections: number;
  };
  dailyTrend: Array<{
    date: string;
    label: string;
    present: number;
    late: number;
    absent: number;
    hours: number;
  }>;
  departmentBreakdown: Array<{
    name: string;
    totalEmployees: number;
    presentToday: number;
    monthHours: number;
  }>;
  recentActivities: AuditLog[];
}

export interface LiveAttendanceData {
  timezone: string;
  todayDate: string;
  serverTimeUtc: string;
  currentlyWorking: AttendanceRecord[];
  completedToday: AttendanceRecord[];
  notCheckedIn: Array<{
    id: string;
    employeeId: string;
    fullName: string;
    department: string;
    designation: string;
  }>;
}

export interface EmployeeReportRow {
  id: string;
  employeeId: string;
  fullName: string;
  department: string;
  designation: string;
  employmentStatus: EmploymentStatus;
  daysPresent: number;
  totalHours: number;
  averageHours: number;
  lateDays: number;
  earlyCheckouts: number;
}
