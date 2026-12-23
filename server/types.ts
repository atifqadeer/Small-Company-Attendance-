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

export type CorrectionStatus = 'pending' | 'approved' | 'rejected';

export interface CompanyInfo {
  id: string;
  name: string;
  logo: string; // validated data URL or empty string
  email: string;
  phone: string;
  address: string;
  timezone: string;
  setupCompleted: boolean;
  setupCompletedAt: string | null;
  updatedAt: string;
}

export interface AdminUser {
  id: string;
  role: 'admin';
  fullName: string;
  email: string;
  passwordHash: string;
  avatar: string;
  phone: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Department {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeUser {
  id: string;
  employeeId: string; // e.g., EMP-0001
  role: 'employee';
  fullName: string;
  email: string;
  passwordHash: string;
  phone: string;
  avatar: string;
  department: string;
  designation: string;
  joiningDate: string; // YYYY-MM-DD
  employmentStatus: EmploymentStatus;
  address: string;
  emergencyContact: string;
  allowRemote: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRecord {
  id: string;
  employeeInternalId: string;
  employeeId: string;
  employeeName: string;
  department: string;
  workDate: string; // YYYY-MM-DD in company timezone
  sessionNumber: number;
  checkInTime: string | null; // UTC ISO string
  checkOutTime: string | null; // UTC ISO string
  checkInIp: string;
  checkOutIp: string;
  workingHours: number; // decimal hours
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
  requestedCheckIn: string | null; // HH:mm
  requestedCheckOut: string | null; // HH:mm
  reason: string;
  status: CorrectionStatus;
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface OfficeLocation {
  id: string;
  name: string;
  address: string;
  ips: string[]; // single IPs or CIDRs
}

export interface AppSettings {
  id: string;
  workingDays: number[]; // 0=Sun..6=Sat
  officeOpeningTime: string; // HH:mm
  officeClosingTime: string; // HH:mm
  allowedCheckInStart: string; // HH:mm
  lateGraceMinutes: number;
  earlyCheckoutGraceMinutes: number;
  halfDayThresholdHours: number;
  allowMultipleSessions: boolean;
  allowMidnightShift: boolean;
  allowSelfRegistration: boolean;
  // IP restriction settings
  ipRestrictionEnabled: boolean;
  allowRemoteAttendance: boolean;
  allowedIps: string[];
  allowedCidrs: string[];
  officeLocations: OfficeLocation[];
  // Storage configuration
  storageProvider: StorageProvider;
  googleSheets: {
    serviceAccountEmail: string;
    privateKeyEncrypted: string; // encrypted PEM stored server-side only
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
    passwordEncrypted: string; // encrypted password stored server-side only
    database: string;
    ssl: boolean;
  };
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  role: UserRole;
  email: string;
  createdAt: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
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

export interface StorageBackup {
  version: number;
  exportedAt: string;
  provider: StorageProvider;
  checksum: string;
  data: {
    company: CompanyInfo | null;
    admins: AdminUser[];
    departments: Department[];
    employees: EmployeeUser[];
    attendance: AttendanceRecord[];
    corrections: CorrectionRequest[];
    settings: AppSettings;
    auditLogs: AuditLog[];
  };
}
