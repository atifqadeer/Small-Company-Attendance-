import crypto from 'crypto';
import {createConnection, createPool, type Pool} from 'mysql2/promise';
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

export interface MySqlConnectionConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
  connectionLimit: number;
}

const STORAGE_TABLE = 'timemark_storage';
const DEFAULT_CONNECTION_LIMIT = 5;

export function parseMySqlConnectionLimit(raw?: string): number {
  const connectionLimit = Number.parseInt(raw?.trim() || String(DEFAULT_CONNECTION_LIMIT), 10);
  if (!Number.isInteger(connectionLimit) || connectionLimit < 1 || connectionLimit > 20) {
    throw new Error('MYSQL_CONNECTION_LIMIT must be an integer between 1 and 20.');
  }
  return connectionLimit;
}

export function validateMySqlDatabaseName(name: string): string {
  const trimmed = name.trim();
  if (!/^[A-Za-z0-9_$-]{1,64}$/.test(trimmed)) {
    throw new Error(
      'MySQL database name must be 1-64 characters using only letters, numbers, underscores, dollar signs, or hyphens.',
    );
  }
  return trimmed;
}

function parsePort(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${label} must be a whole number between 1 and 65535.`);
  }
  const port = Number.parseInt(raw, 10);
  if (port < 1 || port > 65535) {
    throw new Error(`${label} must be a whole number between 1 and 65535.`);
  }
  return port;
}

export function parseMySqlEnvConfig(): MySqlConnectionConfig {
  const connectionLimit = parseMySqlConnectionLimit(process.env.MYSQL_CONNECTION_LIMIT);
  const url = process.env.MYSQL_URL?.trim();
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
    const urlPort = parsed.port ? parsePort(parsed.port, 'MYSQL_URL port') : 3306;
    const sslMode = parsed.searchParams.get('ssl-mode')?.toUpperCase();
    return {
      host: parsed.hostname,
      port: urlPort,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: validateMySqlDatabaseName(decodeURIComponent(parsed.pathname.slice(1))),
      ssl: parsed.protocol === 'mysqls:' || Boolean(sslMode && sslMode !== 'DISABLED'),
      connectionLimit,
    };
  }

  const host = process.env.MYSQL_HOST?.trim() || '';
  const user = process.env.MYSQL_USER?.trim() || '';
  const database = process.env.MYSQL_DATABASE?.trim() || '';
  const password = process.env.MYSQL_PASSWORD;
  if (!host || !user || !database || password === undefined) {
    throw new Error(
      'MySQL connection requires MYSQL_URL or MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD, and MYSQL_DATABASE environment variables.',
    );
  }
  const port = parsePort(process.env.MYSQL_PORT?.trim() || '3306', 'MYSQL_PORT');
  return {
    host,
    port,
    user,
    password,
    database: validateMySqlDatabaseName(database),
    ssl: /^(1|true|yes|require|on)$/i.test(process.env.MYSQL_SSL?.trim() || ''),
    connectionLimit,
  };
}

function normalizeConfig(config: MySqlConnectionConfig): MySqlConnectionConfig {
  const host = config.host?.trim() || '';
  if (!host) throw new Error('MySQL host is required.');
  const user = config.user?.trim() || '';
  if (!user) throw new Error('MySQL username is required.');
  const port = Number(config.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('MySQL port must be a whole number between 1 and 65535.');
  }
  const connectionLimit = config.connectionLimit;
  if (!Number.isInteger(connectionLimit) || connectionLimit < 1 || connectionLimit > 20) {
    throw new Error('MySQL connection limit must be between 1 and 20.');
  }
  return {
    host,
    port,
    user,
    password: typeof config.password === 'string' ? config.password : '',
    database: validateMySqlDatabaseName(config.database || ''),
    ssl: Boolean(config.ssl),
    connectionLimit,
  };
}

function isUnknownDatabaseError(error: unknown): boolean {
  const candidate = error as {code?: string; errno?: number};
  return candidate?.code === 'ER_BAD_DB_ERROR' || candidate?.errno === 1049;
}

function formatMySqlError(error: unknown, config: MySqlConnectionConfig): Error {
  const candidate = error as {code?: string; message?: string};
  const message = candidate?.message || 'MySQL connection failed.';
  const code = candidate?.code || '';
  if (code === 'ER_ACCESS_DENIED_ERROR' || code === 'ER_DBACCESS_DENIED_ERROR') {
    return new Error(
      `${message} Check the MySQL username/password and privileges (CREATE DATABASE is required to auto-create a missing database).`,
    );
  }
  if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EHOSTUNREACH'].includes(code)) {
    return new Error(`${message} Could not reach MySQL at ${config.host}:${config.port}.`);
  }
  return error instanceof Error ? error : new Error(message);
}

export function createMySqlStorageAdapterFromEnv(): MySqlStorageAdapter {
  return new MySqlStorageAdapter(parseMySqlEnvConfig());
}

export function createMySqlStorageAdapterFromConfig(
  config: MySqlConnectionConfig,
): MySqlStorageAdapter {
  return new MySqlStorageAdapter(config);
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
  private readonly config: MySqlConnectionConfig;
  private pool: Pool | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private databaseCreated = false;
  private tableCreated = false;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(config: MySqlConnectionConfig) {
    this.config = normalizeConfig(config);
  }

  private buildPoolConfig(database?: string) {
    return {
      host: this.config.host,
      port: this.config.port,
      user: this.config.user,
      password: this.config.password,
      ...(database ? {database} : {}),
      ssl: this.config.ssl ? {} : undefined,
      waitForConnections: true,
      connectionLimit: this.config.connectionLimit,
      queueLimit: 0,
      enableKeepAlive: true,
      connectTimeout: 10_000,
    };
  }

  private getPool(): Pool {
    if (!this.pool) {
      throw new Error('MySQL storage adapter is not initialized.');
    }
    return this.pool;
  }

  private async createDatabase(): Promise<void> {
    const admin = await createConnection({
      host: this.config.host,
      port: this.config.port,
      user: this.config.user,
      password: this.config.password,
      ssl: this.config.ssl ? {} : undefined,
      connectTimeout: 10_000,
    });
    try {
      const quotedName = `\`${this.config.database.replace(/`/g, '``')}\``;
      await admin.query(
        `CREATE DATABASE IF NOT EXISTS ${quotedName} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      );
    } finally {
      await admin.end().catch(() => undefined);
    }
  }

  private async doInit(): Promise<void> {
    let pool = createPool(this.buildPoolConfig(this.config.database));
    try {
      try {
        await pool.query('SELECT 1');
      } catch (error) {
        if (!isUnknownDatabaseError(error)) throw error;
        await this.createDatabase();
        this.databaseCreated = true;
        await pool.end().catch(() => undefined);
        pool = createPool(this.buildPoolConfig(this.config.database));
        await pool.query('SELECT 1');
      }

      const [existingTables] = await pool.query('SHOW TABLES LIKE ?', [STORAGE_TABLE]);
      this.tableCreated = Array.isArray(existingTables) && existingTables.length === 0;

      await pool.query(
        `CREATE TABLE IF NOT EXISTS ${STORAGE_TABLE} (
          collection VARCHAR(32) NOT NULL PRIMARY KEY,
          payload JSON NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      );

      this.pool = pool;
      this.initialized = true;
    } catch (error) {
      await pool.end().catch(() => undefined);
      throw formatMySqlError(error, this.config);
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = this.doInit().catch((error) => {
        this.initPromise = null;
        throw error;
      });
    }
    await this.initPromise;
  }

  async getStatus(): Promise<StorageStatusInfo> {
    const database = this.config.database;
    try {
      if (!this.initialized) {
        await this.init();
      }
      await this.getPool().query('SELECT 1');
      const created: string[] = [];
      if (this.databaseCreated) created.push(`database "${database}"`);
      if (this.tableCreated) created.push(`table "${STORAGE_TABLE}"`);
      return {
        provider: 'mysql',
        isServerless: isServerlessRuntime(),
        serverlessWarning: null,
        healthy: true,
        message:
          created.length > 0
            ? `Connected to MySQL database "${database}". Automatically created ${created.join(' and ')}.`
            : `Connected to MySQL database "${database}". Storage table "${STORAGE_TABLE}" is ready.`,
        mysqlDatabase: database,
      };
    } catch (error) {
      return {
        provider: 'mysql',
        isServerless: isServerlessRuntime(),
        serverlessWarning: null,
        healthy: false,
        message: `MySQL connection failed: ${(error as Error).message}`,
        mysqlDatabase: database,
      };
    }
  }

  private async read<T>(collection: Collection, fallback: T): Promise<T> {
    if (!this.initialized) await this.init();
    const [rows] = await this.getPool().execute<Array<{payload: T | string} & import('mysql2').RowDataPacket>>(
      `SELECT payload FROM ${STORAGE_TABLE} WHERE collection = ?`,
      [collection],
    );
    if (!rows.length) return fallback;
    const payload = rows[0].payload;
    return (typeof payload === 'string' ? JSON.parse(payload) : payload) as T;
  }

  private write<T>(collection: Collection, value: T): Promise<void> {
    return this.writeBatch([{collection, value}]);
  }

  private async writeBatch(entries: Array<{collection: Collection; value: unknown}>): Promise<void> {
    if (!this.initialized) await this.init();
    const next = this.writeQueue.catch(() => undefined).then(async () => {
      const connection = await this.getPool().getConnection();
      try {
        await connection.beginTransaction();
        for (const {collection, value} of entries) {
          await connection.execute(
            `INSERT INTO ${STORAGE_TABLE} (collection, payload) VALUES (?, ?)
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
    const defaults = createDefaultSettings();
    const saved = await this.read<Partial<AppSettings>>('settings', {});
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
      mysql: {
        ...defaults.mysql,
        ...(saved.mysql || {}),
      },
    };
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
    const pool = this.pool;
    this.pool = null;
    this.initialized = false;
    this.initPromise = null;
    if (pool) {
      await pool.end().catch(() => undefined);
    }
  }
}
