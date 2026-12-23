import crypto from 'crypto';
import {createPool, type Pool} from 'mysql2/promise';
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

export function createMySqlStorageAdapterFromEnv(): MySqlStorageAdapter {
  const url = process.env.MYSQL_URL?.trim();
  const host = process.env.MYSQL_HOST?.trim();
  const user = process.env.MYSQL_USER?.trim();
  const database = process.env.MYSQL_DATABASE?.trim();
  const password = process.env.MYSQL_PASSWORD;

  if (!url && (!host || !user || !database || password === undefined)) {
    throw new Error(
      'MySQL requires MYSQL_URL or MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD, and MYSQL_DATABASE environment variables.',
    );
  }

  const connectionLimit = Number.parseInt(process.env.MYSQL_CONNECTION_LIMIT || '5', 10);
  if (!Number.isInteger(connectionLimit) || connectionLimit < 1 || connectionLimit > 20) {
    throw new Error('MYSQL_CONNECTION_LIMIT must be an integer between 1 and 20.');
  }

  let pool: Pool;
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('MYSQL_URL must be a valid mysql:// or mysqls:// connection URL.');
    }
    if (!['mysql:', 'mysqls:'].includes(parsed.protocol) || !parsed.hostname || !parsed.pathname.slice(1)) {
      throw new Error('MYSQL_URL must include a MySQL protocol, host, and database name.');
    }
    const urlPort = parsed.port ? Number.parseInt(parsed.port, 10) : 3306;
    const sslMode = parsed.searchParams.get('ssl-mode')?.toUpperCase();
    pool = createPool({
      host: parsed.hostname,
      port: urlPort,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: decodeURIComponent(parsed.pathname.slice(1)),
      ssl: parsed.protocol === 'mysqls:' || (sslMode && sslMode !== 'DISABLED') ? {} : undefined,
      waitForConnections: true,
      connectionLimit,
      queueLimit: 0,
      enableKeepAlive: true,
    });
  } else {
    const port = Number.parseInt(process.env.MYSQL_PORT || '3306', 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('MYSQL_PORT must be an integer between 1 and 65535.');
    }
    pool = createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit,
      queueLimit: 0,
      enableKeepAlive: true,
    });
  }

  return new MySqlStorageAdapter(pool);
}

const COLLECTIONS = [
  'company',
  'admins',
  'departments',
  'employees',
  'attendance',
  'corrections',
  'settings',
  'sessions',
  'audit_logs',
] as const;

type Collection = (typeof COLLECTIONS)[number];

export class MySqlStorageAdapter implements StorageAdapter {
  readonly provider = 'mysql' as const;
  private initialized = false;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly pool: Pool) {}

  async init(): Promise<void> {
    await this.pool.query(
      `CREATE TABLE IF NOT EXISTS timemark_storage (
        collection VARCHAR(32) NOT NULL PRIMARY KEY,
        payload JSON NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    );
    await this.pool.query('SELECT 1');
    this.initialized = true;
  }

  async getStatus(): Promise<StorageStatusInfo> {
    try {
      await this.pool.query('SELECT 1');
      return {
        provider: 'mysql',
        isServerless: isServerlessRuntime(),
        serverlessWarning: null,
        healthy: true,
        message: 'Connected to MySQL. Storage table is ready.',
      };
    } catch (error) {
      return {
        provider: 'mysql',
        isServerless: isServerlessRuntime(),
        serverlessWarning: null,
        healthy: false,
        message: `MySQL connection failed: ${(error as Error).message}`,
      };
    }
  }

  private async read<T>(collection: Collection, fallback: T): Promise<T> {
    if (!this.initialized) await this.init();
    const [rows] = await this.pool.execute<Array<{payload: T | string} & import('mysql2').RowDataPacket>>(
      'SELECT payload FROM timemark_storage WHERE collection = ?',
      [collection],
    );
    if (!rows.length) return fallback;
    const payload = rows[0].payload;
    return (typeof payload === 'string' ? JSON.parse(payload) : payload) as T;
  }

  private async write<T>(collection: Collection, value: T): Promise<void> {
    await this.writeBatch([{collection, value}]);
  }

  private async writeBatch(entries: Array<{collection: Collection; value: unknown}>): Promise<void> {
    if (!this.initialized) await this.init();
    const next = this.writeQueue.catch(() => undefined).then(async () => {
      const connection = await this.pool.getConnection();
      try {
        await connection.beginTransaction();
        for (const {collection, value} of entries) {
          await connection.execute(
            `INSERT INTO timemark_storage (collection, payload) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE payload = VALUES(payload)`,
            [collection, JSON.stringify(value)],
          );
        }
        await connection.commit();
      } catch (error) {
        try {
          await connection.rollback();
        } catch {
          // Surface the original failure; the connection is discarded on release.
        }
        throw error;
      } finally {
        connection.release();
      }
    });
    this.writeQueue = next;
    await next;
  }

  async getCompany(): Promise<CompanyInfo | null> {
    return this.read('company', null);
  }
  async saveCompany(value: CompanyInfo): Promise<CompanyInfo> {
    await this.write('company', value);
    return value;
  }
  getAdmins(): Promise<AdminUser[]> { return this.read('admins', []); }
  saveAdmins(value: AdminUser[]): Promise<void> { return this.write('admins', value); }
  getDepartments(): Promise<Department[]> { return this.read('departments', []); }
  saveDepartments(value: Department[]): Promise<void> { return this.write('departments', value); }
  getEmployees(): Promise<EmployeeUser[]> { return this.read('employees', []); }
  saveEmployees(value: EmployeeUser[]): Promise<void> { return this.write('employees', value); }
  getAttendance(): Promise<AttendanceRecord[]> { return this.read('attendance', []); }
  saveAttendance(value: AttendanceRecord[]): Promise<void> { return this.write('attendance', value); }
  getCorrections(): Promise<CorrectionRequest[]> { return this.read('corrections', []); }
  saveCorrections(value: CorrectionRequest[]): Promise<void> { return this.write('corrections', value); }

  async getSettings(): Promise<AppSettings> {
    return {...createDefaultSettings(), ...(await this.read<Partial<AppSettings>>('settings', {}))};
  }
  async saveSettings(value: AppSettings): Promise<AppSettings> {
    await this.write('settings', value);
    return value;
  }
  getSessions(): Promise<SessionRecord[]> { return this.read('sessions', []); }
  saveSessions(value: SessionRecord[]): Promise<void> { return this.write('sessions', value); }
  getAuditLogs(): Promise<AuditLog[]> { return this.read('audit_logs', []); }
  saveAuditLogs(value: AuditLog[]): Promise<void> { return this.write('audit_logs', value); }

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
    const checksum = crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
    return {version: 1, exportedAt: new Date().toISOString(), provider: 'mysql', checksum, data};
  }

  async importBackup(backup: StorageBackup): Promise<void> {
    if (!backup?.data || typeof backup.checksum !== 'string') {
      throw new Error('Invalid backup file structure.');
    }
    const checksum = crypto.createHash('sha256').update(JSON.stringify(backup.data)).digest('hex');
    if (checksum !== backup.checksum) throw new Error('Backup checksum verification failed.');

    const entries: Array<{collection: Collection; value: unknown}> = [
      {collection: 'company', value: backup.data.company},
      {collection: 'admins', value: backup.data.admins || []},
      {collection: 'departments', value: backup.data.departments || []},
      {collection: 'employees', value: backup.data.employees || []},
      {collection: 'attendance', value: backup.data.attendance || []},
      {collection: 'corrections', value: backup.data.corrections || []},
    ];
    if (backup.data.settings) {
      entries.push({collection: 'settings', value: backup.data.settings});
    }
    entries.push({collection: 'audit_logs', value: backup.data.auditLogs || []});

    await this.writeBatch(entries);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
