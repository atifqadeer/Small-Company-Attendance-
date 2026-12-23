import crypto from 'crypto';
import {google, type sheets_v4} from 'googleapis';
import {decryptSecret} from '../security.ts';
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

export interface SheetsConnectionConfig {
  serviceAccountEmail: string;
  privateKey: string;
  spreadsheetId: string;
  worksheets: AppSettings['googleSheets']['worksheets'];
}

function normalizePrivateKey(key: string): string {
  return key.replace(/\\n/g, '\n').trim();
}

export function extractSpreadsheetId(idOrUrl: string): string {
  const trimmed = (idOrUrl || '').trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : trimmed;
}

export function resolveSheetsConfigFromSettings(settings: AppSettings): SheetsConnectionConfig | null {
  const email =
    settings.googleSheets.serviceAccountEmail?.trim() ||
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() ||
    '';

  let privateKey = '';
  if (settings.googleSheets.privateKeyEncrypted) {
    try {
      privateKey = decryptSecret(settings.googleSheets.privateKeyEncrypted);
    } catch {
      privateKey = '';
    }
  }
  if (!privateKey && process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    privateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  }

  const spreadsheetId = extractSpreadsheetId(
    settings.googleSheets.spreadsheetId ||
      settings.googleSheets.spreadsheetUrl ||
      process.env.GOOGLE_SHEETS_SPREADSHEET_ID ||
      '',
  );

  if (!email || !privateKey || !spreadsheetId) {
    return null;
  }

  return {
    serviceAccountEmail: email,
    privateKey: normalizePrivateKey(privateKey),
    spreadsheetId,
    worksheets: settings.googleSheets.worksheets,
  };
}

function createSheetsClient(config: SheetsConnectionConfig): sheets_v4.Sheets {
  const auth = new google.auth.JWT({
    email: config.serviceAccountEmail,
    key: config.privateKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  return google.sheets({version: 'v4', auth});
}

function mapSheetsError(err: unknown): string {
  const msg = (err as Error)?.message || String(err);
  if (msg.includes('permission') || msg.includes('403')) {
    return 'Google Sheets denied access. Share the spreadsheet with the Service Account email as Editor.';
  }
  if (msg.includes('404') || msg.includes('not found')) {
    return 'Spreadsheet not found. Verify the Spreadsheet ID or URL.';
  }
  if (msg.includes('DECODER') || msg.includes('PEM') || msg.includes('private key')) {
    return 'Service Account private key format is invalid. Paste the full PEM key.';
  }
  return `Google Sheets error: ${msg}`;
}

export async function verifyAndBootstrapSpreadsheet(
  config: SheetsConnectionConfig,
): Promise<{ok: boolean; title: string; createdSheets: string[]; allSheets: string[]}> {
  try {
    const sheets = createSheetsClient(config);
    const meta = await sheets.spreadsheets.get({
      spreadsheetId: config.spreadsheetId,
      fields: 'properties.title,sheets.properties.title',
    });

    const existingTitles = new Set(
      (meta.data.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean),
    );

    const required = Object.values(config.worksheets);
    const missing = required.filter((name) => !existingTitles.has(name));

    if (missing.length > 0) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: config.spreadsheetId,
        requestBody: {
          requests: missing.map((title) => ({
            addSheet: {
              properties: {title},
            },
          })),
        },
      });
    }

    // Ensure header row on newly created sheets
    for (const sheetName of missing) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: config.spreadsheetId,
        range: `'${sheetName}'!A1:C1`,
        valueInputOption: 'RAW',
        requestBody: {
          values: [['id', 'updatedAt', 'payload']],
        },
      });
    }

    return {
      ok: true,
      title: meta.data.properties?.title || 'Spreadsheet',
      createdSheets: missing,
      allSheets: [...Array.from(existingTitles), ...missing],
    };
  } catch (err) {
    throw new Error(mapSheetsError(err));
  }
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 3000;

/**
 * Google Sheets storage adapter.
 * Each worksheet stores rows as [id, updatedAt, jsonPayload] for schema flexibility
 * while preserving exact typed fidelity and supporting concurrent write serialization.
 */
export class GoogleSheetsStorageAdapter implements StorageAdapter {
  readonly provider = 'google_sheets' as const;
  private readonly config: SheetsConnectionConfig;
  private readonly sheets: sheets_v4.Sheets;
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(config: SheetsConnectionConfig) {
    this.config = config;
    this.sheets = createSheetsClient(config);
  }

  private enqueueWrite<T>(op: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => undefined).then(op);
    this.writeQueue = next;
    return next;
  }

  private invalidate(sheetName: string): void {
    this.cache.delete(sheetName);
  }

  async init(): Promise<void> {
    await verifyAndBootstrapSpreadsheet(this.config);
  }

  async getStatus(): Promise<StorageStatusInfo> {
    try {
      const info = await verifyAndBootstrapSpreadsheet(this.config);
      return {
        provider: 'google_sheets',
        isServerless: isServerlessRuntime(),
        serverlessWarning: null,
        healthy: true,
        message: `Connected to Google Sheet "${info.title}".`,
        spreadsheetId: this.config.spreadsheetId,
        worksheets: info.allSheets,
      };
    } catch (err) {
      return {
        provider: 'google_sheets',
        isServerless: isServerlessRuntime(),
        serverlessWarning: null,
        healthy: false,
        message: (err as Error).message,
        spreadsheetId: this.config.spreadsheetId,
      };
    }
  }

  private readonly lastRowCounts = new Map<string, number>();

  private async readRows<T>(sheetName: string, skipEmptyCache = false): Promise<T[]> {
    const cached = this.cache.get(sheetName) as CacheEntry<T[]> | undefined;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    try {
      const res = await this.sheets.spreadsheets.values.get({
        spreadsheetId: this.config.spreadsheetId,
        range: `'${sheetName}'!A2:C`,
      });
      const rows = res.data.values || [];
      const items: T[] = [];
      for (const row of rows) {
        const raw = row[2];
        if (!raw) continue;
        try {
          items.push(JSON.parse(String(raw)) as T);
        } catch {
          // Skip malformed row gracefully
        }
      }
      this.lastRowCounts.set(sheetName, rows.length + 1);
      if (!(skipEmptyCache && items.length === 0)) {
        this.cache.set(sheetName, {value: items, expiresAt: Date.now() + CACHE_TTL_MS});
      }
      return items;
    } catch (err) {
      throw new Error(mapSheetsError(err));
    }
  }

  private async writeRows<T extends {id: string; updatedAt?: string}>(
    sheetName: string,
    items: T[],
  ): Promise<void> {
    await this.enqueueWrite(async () => {
      try {
        const values: string[][] = [
          ['id', 'updatedAt', 'payload'],
          ...items.map((item) => [
            String(item.id || crypto.randomUUID()),
            String(item.updatedAt || new Date().toISOString()),
            JSON.stringify(item),
          ]),
        ];

        // Overwrite rows FIRST so concurrent readers never observe an empty sheet
        await this.sheets.spreadsheets.values.update({
          spreadsheetId: this.config.spreadsheetId,
          range: `'${sheetName}'!A1:C${values.length}`,
          valueInputOption: 'RAW',
          requestBody: {values},
        });

        // Clear trailing leftover rows only if the table shrank
        const prevCount = this.lastRowCounts.get(sheetName) ?? values.length + 100;
        if (prevCount > values.length) {
          await this.sheets.spreadsheets.values.clear({
            spreadsheetId: this.config.spreadsheetId,
            range: `'${sheetName}'!A${values.length + 1}:C${prevCount + 50}`,
          });
        }
        this.lastRowCounts.set(sheetName, values.length);
        this.invalidate(sheetName);
      } catch (err) {
        throw new Error(mapSheetsError(err));
      }
    });
  }

  async getCompany(): Promise<CompanyInfo | null> {
    const rows = await this.readRows<CompanyInfo>(this.config.worksheets.company, true);
    return rows[0] || null;
  }
  async saveCompany(company: CompanyInfo): Promise<CompanyInfo> {
    await this.writeRows(this.config.worksheets.company, [company]);
    return company;
  }

  getAdmins(): Promise<AdminUser[]> {
    return this.readRows<AdminUser>(this.config.worksheets.admins, true);
  }
  saveAdmins(admins: AdminUser[]): Promise<void> {
    return this.writeRows(this.config.worksheets.admins, admins);
  }

  getDepartments(): Promise<Department[]> {
    return this.readRows<Department>(this.config.worksheets.departments);
  }
  saveDepartments(departments: Department[]): Promise<void> {
    return this.writeRows(this.config.worksheets.departments, departments);
  }

  getEmployees(): Promise<EmployeeUser[]> {
    return this.readRows<EmployeeUser>(this.config.worksheets.employees, true);
  }
  saveEmployees(employees: EmployeeUser[]): Promise<void> {
    return this.writeRows(this.config.worksheets.employees, employees);
  }

  getAttendance(): Promise<AttendanceRecord[]> {
    return this.readRows<AttendanceRecord>(this.config.worksheets.attendance);
  }
  saveAttendance(records: AttendanceRecord[]): Promise<void> {
    return this.writeRows(this.config.worksheets.attendance, records);
  }

  getCorrections(): Promise<CorrectionRequest[]> {
    return this.readRows<CorrectionRequest>(this.config.worksheets.corrections);
  }
  saveCorrections(corrections: CorrectionRequest[]): Promise<void> {
    return this.writeRows(
      this.config.worksheets.corrections,
      corrections.map((c) => ({...c, updatedAt: c.reviewedAt || c.createdAt})),
    );
  }

  async getSettings(): Promise<AppSettings> {
    const defaults = createDefaultSettings();
    const rows = await this.readRows<Partial<AppSettings>>(this.config.worksheets.settings, true);
    const saved = rows[0] || {};
    return {
      ...defaults,
      ...saved,
      storageProvider: 'google_sheets',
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
  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    await this.writeRows(this.config.worksheets.settings, [settings]);
    return settings;
  }

  getSessions(): Promise<SessionRecord[]> {
    return this.readRows<SessionRecord>(this.config.worksheets.sessions, true);
  }
  saveSessions(sessions: SessionRecord[]): Promise<void> {
    return this.writeRows(
      this.config.worksheets.sessions,
      sessions.map((s) => ({...s, updatedAt: s.createdAt})),
    );
  }

  getAuditLogs(): Promise<AuditLog[]> {
    return this.readRows<AuditLog>(this.config.worksheets.auditLogs);
  }
  saveAuditLogs(logs: AuditLog[]): Promise<void> {
    return this.writeRows(
      this.config.worksheets.auditLogs,
      logs.map((l) => ({...l, updatedAt: l.createdAt})),
    );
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
      provider: 'google_sheets',
      checksum,
      data,
    };
  }

  async importBackup(backup: StorageBackup): Promise<void> {
    if (!backup || !backup.data || typeof backup.checksum !== 'string') {
      throw new Error('Invalid backup structure.');
    }
    const computed = crypto
      .createHash('sha256')
      .update(JSON.stringify(backup.data))
      .digest('hex');
    if (computed !== backup.checksum) {
      throw new Error('Backup checksum verification failed.');
    }
    if (backup.data.company) await this.saveCompany(backup.data.company);
    await this.saveAdmins(backup.data.admins || []);
    await this.saveDepartments(backup.data.departments || []);
    await this.saveEmployees(backup.data.employees || []);
    await this.saveAttendance(backup.data.attendance || []);
    await this.saveCorrections(backup.data.corrections || []);
    if (backup.data.settings) await this.saveSettings(backup.data.settings);
    await this.saveAuditLogs(backup.data.auditLogs || []);
  }
}
