import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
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
} from '../types.ts';
import {
  createDefaultSettings,
  isServerlessRuntime,
  type StorageAdapter,
  type StorageStatusInfo,
} from './interface.ts';

const FILE_NAMES = {
  company: 'company.txt',
  admins: 'admins.txt',
  departments: 'departments.txt',
  employees: 'employees.txt',
  attendance: 'attendance.txt',
  corrections: 'corrections.txt',
  settings: 'settings.txt',
  sessions: 'sessions.txt',
  auditLogs: 'audit_logs.txt',
} as const;

type FileKey = keyof typeof FILE_NAMES;

function resolveDefaultStorageDir(): string {
  if (process.env.STORAGE_DIR?.trim()) {
    return path.resolve(process.env.STORAGE_DIR.trim());
  }
  if (isServerlessRuntime()) {
    return path.join(os.tmpdir(), 'timemark-storage');
  }
  return path.resolve('./storage');
}

export class FileStorageAdapter implements StorageAdapter {
  readonly provider = 'file' as const;
  private readonly baseDir: string;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(customDir?: string) {
    this.baseDir = customDir ? path.resolve(customDir) : resolveDefaultStorageDir();
  }

  private resolveSafePath(fileName: string): string {
    const resolved = path.resolve(this.baseDir, fileName);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid storage file path.');
    }
    return resolved;
  }

  private enqueue<T>(key: string, op: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) || Promise.resolve();
    const next = prev.catch(() => undefined).then(op);
    this.queues.set(key, next);
    return next.finally(() => {
      if (this.queues.get(key) === next) {
        this.queues.delete(key);
      }
    });
  }

  private async ensureFile<T>(key: FileKey, defaultValue: T): Promise<void> {
    const filePath = this.resolveSafePath(FILE_NAMES[key]);
    try {
      await fsp.access(filePath, fs.constants.F_OK);
    } catch {
      await this.atomicWrite(filePath, defaultValue);
    }
  }

  private async atomicWrite(filePath: string, data: unknown): Promise<void> {
    await fsp.mkdir(this.baseDir, {recursive: true});
    const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const serialized = JSON.stringify(data, null, 2);
    await fsp.writeFile(tmpPath, serialized, 'utf8');
    await fsp.rename(tmpPath, filePath);
  }

  private async readJson<T>(key: FileKey, fallback: T): Promise<T> {
    const filePath = this.resolveSafePath(FILE_NAMES[key]);
    return this.enqueue(key, async () => {
      try {
        const raw = await fsp.readFile(filePath, 'utf8');
        if (!raw.trim()) return fallback;
        return JSON.parse(raw) as T;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT') {
          await this.atomicWrite(filePath, fallback);
          return fallback;
        }
        throw new Error(`Storage integrity error reading ${FILE_NAMES[key]}: ${(err as Error).message}`);
      }
    });
  }

  private async writeJson<T>(key: FileKey, value: T): Promise<T> {
    const filePath = this.resolveSafePath(FILE_NAMES[key]);
    return this.enqueue(key, async () => {
      await this.atomicWrite(filePath, value);
      return value;
    });
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.baseDir, {recursive: true});
    await Promise.all([
      this.ensureFile<CompanyInfo | null>('company', null),
      this.ensureFile<AdminUser[]>('admins', []),
      this.ensureFile<Department[]>('departments', [
        {
          id: 'dept-eng',
          name: 'Engineering',
          description: 'Software development and technical operations',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'dept-ops',
          name: 'Operations',
          description: 'Day-to-day company operations and logistics',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'dept-hr',
          name: 'Human Resources',
          description: 'People operations, hiring, and employee support',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]),
      this.ensureFile<EmployeeUser[]>('employees', []),
      this.ensureFile<AttendanceRecord[]>('attendance', []),
      this.ensureFile<CorrectionRequest[]>('corrections', []),
      this.ensureFile<AppSettings>('settings', createDefaultSettings()),
      this.ensureFile<SessionRecord[]>('sessions', []),
      this.ensureFile<AuditLog[]>('auditLogs', []),
    ]);
  }

  async getStatus(): Promise<StorageStatusInfo> {
    const isServerless = isServerlessRuntime();
    const files: Array<{name: string; exists: boolean; sizeBytes: number; checksum: string}> = [];

    for (const fileName of Object.values(FILE_NAMES)) {
      const filePath = this.resolveSafePath(fileName);
      try {
        const content = await fsp.readFile(filePath);
        const checksum = crypto.createHash('sha256').update(content).digest('hex').slice(0, 12);
        files.push({
          name: fileName,
          exists: true,
          sizeBytes: content.byteLength,
          checksum,
        });
      } catch {
        files.push({name: fileName, exists: false, sizeBytes: 0, checksum: 'missing'});
      }
    }

    const healthy = files.every((f) => f.exists);
    return {
      provider: 'file',
      isServerless,
      serverlessWarning: isServerless
        ? 'You are running on a serverless platform (Vercel) where temporary file storage (/tmp) resets between cold starts. Connect Google Sheets below (and set GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY, and GOOGLE_SHEETS_SPREADSHEET_ID in Vercel Environment Variables) for permanent storage.'
        : null,
      healthy,
      message: isServerless
        ? 'Using temporary /tmp file storage (non-persistent). Configure Google Sheets for production.'
        : healthy
          ? 'TXT/JSON atomic file storage is initialized and verified.'
          : 'One or more storage files are missing and will be recreated automatically.',
      fileDirectory: this.baseDir,
      files,
    };
  }

  getCompany(): Promise<CompanyInfo | null> {
    return this.readJson<CompanyInfo | null>('company', null);
  }
  saveCompany(company: CompanyInfo): Promise<CompanyInfo> {
    return this.writeJson('company', company);
  }

  getAdmins(): Promise<AdminUser[]> {
    return this.readJson<AdminUser[]>('admins', []);
  }
  async saveAdmins(admins: AdminUser[]): Promise<void> {
    await this.writeJson('admins', admins);
  }

  getDepartments(): Promise<Department[]> {
    return this.readJson<Department[]>('departments', []);
  }
  async saveDepartments(departments: Department[]): Promise<void> {
    await this.writeJson('departments', departments);
  }

  getEmployees(): Promise<EmployeeUser[]> {
    return this.readJson<EmployeeUser[]>('employees', []);
  }
  async saveEmployees(employees: EmployeeUser[]): Promise<void> {
    await this.writeJson('employees', employees);
  }

  getAttendance(): Promise<AttendanceRecord[]> {
    return this.readJson<AttendanceRecord[]>('attendance', []);
  }
  async saveAttendance(records: AttendanceRecord[]): Promise<void> {
    await this.writeJson('attendance', records);
  }

  getCorrections(): Promise<CorrectionRequest[]> {
    return this.readJson<CorrectionRequest[]>('corrections', []);
  }
  async saveCorrections(corrections: CorrectionRequest[]): Promise<void> {
    await this.writeJson('corrections', corrections);
  }

  async getSettings(): Promise<AppSettings> {
    const defaults = createDefaultSettings();
    const saved = await this.readJson<Partial<AppSettings>>('settings', defaults);
    return {
      ...defaults,
      ...saved,
      googleSheets: {
        ...defaults.googleSheets,
        ...(saved.googleSheets || {}),
        worksheets: {
          ...defaults.googleSheets.worksheets,
          ...(saved.googleSheets?.worksheets || {}),
        },
      },
    };
  }
  saveSettings(settings: AppSettings): Promise<AppSettings> {
    return this.writeJson('settings', settings);
  }

  getSessions(): Promise<SessionRecord[]> {
    return this.readJson<SessionRecord[]>('sessions', []);
  }
  async saveSessions(sessions: SessionRecord[]): Promise<void> {
    await this.writeJson('sessions', sessions);
  }

  getAuditLogs(): Promise<AuditLog[]> {
    return this.readJson<AuditLog[]>('auditLogs', []);
  }
  async saveAuditLogs(logs: AuditLog[]): Promise<void> {
    await this.writeJson('auditLogs', logs);
  }

  async exportBackup(): Promise<StorageBackup> {
    const data = {
      company: await this.getCompany(),
      admins: await this.getAdmins(),
      departments: await this.getDepartments(),
      employees: await this.getEmployees(),
      attendance: await this.getAttendance(),
      corrections: await this.getCorrections(),
      settings: await this.getSettings(),
      auditLogs: await this.getAuditLogs(),
    };
    const checksum = crypto
      .createHash('sha256')
      .update(JSON.stringify(data))
      .digest('hex');
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      provider: 'file',
      checksum,
      data,
    };
  }

  async importBackup(backup: StorageBackup): Promise<void> {
    if (!backup || !backup.data || typeof backup.checksum !== 'string') {
      throw new Error('Invalid backup file structure.');
    }
    const computed = crypto
      .createHash('sha256')
      .update(JSON.stringify(backup.data))
      .digest('hex');
    if (computed !== backup.checksum) {
      throw new Error('Backup checksum verification failed. The file may be corrupted or modified.');
    }
    await this.saveCompany(backup.data.company as CompanyInfo);
    await this.saveAdmins(backup.data.admins || []);
    await this.saveDepartments(backup.data.departments || []);
    await this.saveEmployees(backup.data.employees || []);
    await this.saveAttendance(backup.data.attendance || []);
    await this.saveCorrections(backup.data.corrections || []);
    if (backup.data.settings) {
      await this.saveSettings(backup.data.settings);
    }
    await this.saveAuditLogs(backup.data.auditLogs || []);
  }
}
