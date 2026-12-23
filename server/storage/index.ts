import crypto from 'crypto';
import {decryptSecret} from '../security.ts';
import type {AppSettings, AuditLog, SessionRecord, UserRole} from '../types.ts';
import {FileStorageAdapter} from './fileAdapter.ts';
import {
  createMySqlStorageAdapterFromConfig,
  parseMySqlConnectionLimit,
  parseMySqlEnvConfig,
  validateMySqlDatabaseName,
  type MySqlConnectionConfig,
} from './mysqlAdapter.ts';
import {createDefaultSettings, isServerlessRuntime, type StorageAdapter} from './interface.ts';
import {
  GoogleSheetsStorageAdapter,
  resolveSheetsConfigFromSettings,
} from './sheetsAdapter.ts';

const fileAdapter = new FileStorageAdapter();
let activeAdapter: StorageAdapter = fileAdapter;
let initialized = false;
let initPromise: Promise<StorageAdapter> | null = null;

function resolveMySqlConfigFromSettings(settings: AppSettings): MySqlConnectionConfig {
  const saved = settings.mysql;
  const host = saved?.host?.trim() || '';
  const user = saved?.user?.trim() || '';
  const database = saved?.database?.trim() || '';

  if (!host && !user && !database) {
    return parseMySqlEnvConfig();
  }
  if (!host || !user || !database) {
    throw new Error('MySQL connection requires host, username, and database name.');
  }

  let password = '';
  if (saved?.passwordEncrypted) {
    try {
      password = decryptSecret(saved.passwordEncrypted);
    } catch {
      throw new Error(
        'Stored MySQL password could not be decrypted. Re-enter the MySQL password in Database Settings.',
      );
    }
  }
  if (!password && process.env.MYSQL_PASSWORD !== undefined) {
    password = process.env.MYSQL_PASSWORD;
  }

  const port = Number(saved?.port) || Number.parseInt(process.env.MYSQL_PORT || '3306', 10) || 3306;
  return {
    host,
    port,
    user,
    password,
    database: validateMySqlDatabaseName(database),
    ssl: Boolean(saved?.ssl),
    connectionLimit: parseMySqlConnectionLimit(process.env.MYSQL_CONNECTION_LIMIT),
  };
}

export function createMySqlStorageAdapterForSettings(settings: AppSettings) {
  return createMySqlStorageAdapterFromConfig(resolveMySqlConfigFromSettings(settings));
}

async function doInitializeStorage(): Promise<StorageAdapter> {
  const envDefaults = createDefaultSettings();
  const envSheetsConfig = resolveSheetsConfigFromSettings(envDefaults);

  if (process.env.STORAGE_PROVIDER === 'mysql') {
    try {
      const mysql = createMySqlStorageAdapterForSettings(envDefaults);
      await mysql.init();
      activeAdapter = mysql;
      initialized = true;
      return activeAdapter;
    } catch (err) {
      console.error(
        '[Storage] Failed to initialize env-configured MySQL adapter:',
        (err as Error).message,
      );
    }
  }

  // On serverless platforms (e.g. Vercel), check env-configured Google Sheets FIRST
  // so we never crash trying to write to a read-only working directory.
  if (
    process.env.STORAGE_PROVIDER === 'google_sheets' ||
    (isServerlessRuntime() && envSheetsConfig)
  ) {
    if (envSheetsConfig) {
      const sheets = new GoogleSheetsStorageAdapter(envSheetsConfig);
      try {
        await sheets.init();
        activeAdapter = sheets;
        initialized = true;
        return activeAdapter;
      } catch (err) {
        console.error(
          '[Storage] Failed to initialize env-configured Google Sheets adapter:',
          (err as Error).message,
        );
      }
    } else if (process.env.STORAGE_PROVIDER === 'google_sheets') {
      console.error(
        '[Storage] STORAGE_PROVIDER=google_sheets is set, but GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY, or GOOGLE_SHEETS_SPREADSHEET_ID is missing.',
      );
    }
  }

  // Initialize local / tmp TXT-JSON bootstrap storage safely
  await fileAdapter.init();
  const localSettings = await fileAdapter.getSettings();

  const preferredProvider =
    process.env.STORAGE_PROVIDER === 'google_sheets' || process.env.STORAGE_PROVIDER === 'mysql'
      ? process.env.STORAGE_PROVIDER
      : localSettings.storageProvider;

  if (preferredProvider === 'mysql') {
    try {
      const mysql = createMySqlStorageAdapterForSettings(localSettings);
      await mysql.init();
      activeAdapter = mysql;
      initialized = true;
      return activeAdapter;
    } catch (err) {
      console.error(
        '[Storage] Failed to initialize MySQL adapter, falling back to file adapter:',
        (err as Error).message,
      );
      activeAdapter = fileAdapter;
    }
  }

  if (preferredProvider === 'google_sheets') {
    const sheetsConfig = resolveSheetsConfigFromSettings(localSettings);
    if (sheetsConfig) {
      const sheets = new GoogleSheetsStorageAdapter(sheetsConfig);
      try {
        await sheets.init();
        activeAdapter = sheets;
      } catch (err) {
        console.error(
          '[Storage] Failed to initialize Google Sheets adapter, falling back to file adapter:',
          (err as Error).message,
        );
        activeAdapter = fileAdapter;
      }
    }
  }

  initialized = true;
  return activeAdapter;
}

export function initializeStorage(): Promise<StorageAdapter> {
  if (initialized) return Promise.resolve(activeAdapter);
  if (!initPromise) {
    initPromise = doInitializeStorage().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export function getStorage(): StorageAdapter {
  return activeAdapter;
}

export function getFileBootstrapAdapter(): FileStorageAdapter {
  return fileAdapter;
}

export async function switchActiveStorage(
  settings: AppSettings,
  migrateData = false,
): Promise<StorageAdapter> {
  const prev = activeAdapter;
  let next: StorageAdapter | null = null;

  try {
    if (settings.storageProvider === 'mysql') {
      const mysql = createMySqlStorageAdapterForSettings(settings);
      await mysql.init();
      next = mysql;
    } else if (settings.storageProvider === 'google_sheets') {
      const config = resolveSheetsConfigFromSettings(settings);
      if (!config) {
        throw new Error(
          'Google Sheets credentials (service account email, private key, and spreadsheet ID) are required.',
        );
      }
      const sheets = new GoogleSheetsStorageAdapter(config);
      await sheets.init();
      next = sheets;
    } else {
      await fileAdapter.init();
      next = fileAdapter;
    }

    if (migrateData && prev !== next) {
      const backup = await prev.exportBackup();
      backup.data.settings = settings;
      backup.checksum = crypto
        .createHash('sha256')
        .update(JSON.stringify(backup.data))
        .digest('hex');
      await next.importBackup(backup);
    } else {
      await next.saveSettings(settings);
    }

    // Backups never contain sessions, so carry live sessions over explicitly.
    // Otherwise the admin performing the switch is signed out immediately.
    if (prev !== next) {
      const now = Date.now();
      let previousSessions: SessionRecord[] = [];
      try {
        previousSessions = (await prev.getSessions()).filter(
          (session) => new Date(session.expiresAt).getTime() > now,
        );
      } catch {
        previousSessions = [];
      }
      if (previousSessions.length > 0) {
        const carriedTokens = new Set(previousSessions.map((session) => session.tokenHash));
        const nextSessions = (await next.getSessions()).filter(
          (session) => !carriedTokens.has(session.tokenHash),
        );
        await next.saveSessions([...nextSessions, ...previousSessions]);
      }
    }

    // Keep bootstrap provider pointer synced locally when writable (non-fatal on serverless)
    try {
      await fileAdapter.saveSettings(settings);
    } catch {
      // Ignore bootstrap sync failure on read-only serverless filesystems
    }

    activeAdapter = next;

    if (prev !== next && prev.close) {
      try {
        await prev.close();
      } catch {
        // The switch already succeeded; closing the old pool is best-effort.
      }
    }

    return activeAdapter;
  } catch (err) {
    if (next && next !== prev && next.close) {
      try {
        await next.close();
      } catch {
        // Preserve the original switch failure.
      }
    }
    throw err;
  }
}

export async function recordAuditLog(params: {
  actorId: string;
  actorName: string;
  actorRole: UserRole | 'system';
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  ip: string;
}): Promise<void> {
  const store = getStorage();
  const logs = await store.getAuditLogs();
  const entry: AuditLog = {
    id: crypto.randomUUID(),
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    details: params.details,
    ip: params.ip,
    createdAt: new Date().toISOString(),
  };
  const updated = [entry, ...logs].slice(0, 2000);
  await store.saveAuditLogs(updated);
}
