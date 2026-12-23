import type {
  AdminUser,
  AppSettings,
  AttendanceRecord,
  AuditLog,
  CompanyInfo,
  CorrectionRequest,
  Department,
  EmployeeUser,
  SessionRecord,
  StorageBackup,
  StorageProvider,
} from '../types.ts';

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

export interface StorageAdapter {
  readonly provider: StorageProvider;
  init(): Promise<void>;
  getStatus(): Promise<StorageStatusInfo>;
  close?(): Promise<void>;

  getCompany(): Promise<CompanyInfo | null>;
  saveCompany(company: CompanyInfo): Promise<CompanyInfo>;

  getAdmins(): Promise<AdminUser[]>;
  saveAdmins(admins: AdminUser[]): Promise<void>;

  getDepartments(): Promise<Department[]>;
  saveDepartments(departments: Department[]): Promise<void>;

  getEmployees(): Promise<EmployeeUser[]>;
  saveEmployees(employees: EmployeeUser[]): Promise<void>;

  getAttendance(): Promise<AttendanceRecord[]>;
  saveAttendance(records: AttendanceRecord[]): Promise<void>;

  getCorrections(): Promise<CorrectionRequest[]>;
  saveCorrections(corrections: CorrectionRequest[]): Promise<void>;

  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;

  getSessions(): Promise<SessionRecord[]>;
  saveSessions(sessions: SessionRecord[]): Promise<void>;

  getAuditLogs(): Promise<AuditLog[]>;
  saveAuditLogs(logs: AuditLog[]): Promise<void>;

  exportBackup(): Promise<StorageBackup>;
  importBackup(backup: StorageBackup): Promise<void>;
}

export function createDefaultSettings(): AppSettings {
  const now = new Date().toISOString();
  return {
    id: 'default',
    workingDays: [1, 2, 3, 4, 5], // Mon–Fri
    officeOpeningTime: '09:00',
    officeClosingTime: '17:00',
    allowedCheckInStart: '06:00',
    lateGraceMinutes: 15,
    earlyCheckoutGraceMinutes: 15,
    halfDayThresholdHours: 4,
    allowMultipleSessions: false,
    allowMidnightShift: false,
    allowSelfRegistration: false,
    ipRestrictionEnabled: false,
    allowRemoteAttendance: false,
    allowedIps: [],
    allowedCidrs: [],
    officeLocations: [],
    storageProvider: 'file',
    googleSheets: {
      serviceAccountEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
      privateKeyEncrypted: '',
      spreadsheetId: process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '',
      spreadsheetUrl: '',
      worksheets: {
        company: 'Company',
        admins: 'Admins',
        employees: 'Employees',
        departments: 'Departments',
        attendance: 'Attendance',
        corrections: 'Corrections',
        settings: 'Settings',
        sessions: 'Sessions',
        auditLogs: 'Audit Logs',
      },
    },
    mysql: {
      host: process.env.MYSQL_HOST?.trim() || '',
      port: Number.parseInt(process.env.MYSQL_PORT || '3306', 10) || 3306,
      user: process.env.MYSQL_USER?.trim() || '',
      passwordEncrypted: '',
      database: process.env.MYSQL_DATABASE?.trim() || '',
      ssl: /^(1|true|yes|require|on)$/i.test(process.env.MYSQL_SSL?.trim() || ''),
    },
    updatedAt: now,
  };
}

export function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.VERCEL === '1' ||
      process.env.VERCEL_ENV ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY === 'true',
  );
}
