import crypto from 'crypto';
import type {AppSettings, AuditLog, UserRole} from '../types.ts';
import {FileStorageAdapter} from './fileAdapter.ts';
import {createDefaultSettings, isServerlessRuntime, type StorageAdapter} from './interface.ts';
import {
  GoogleSheetsStorageAdapter,
  resolveSheetsConfigFromSettings,
} from './sheetsAdapter.ts';

const fileAdapter = new FileStorageAdapter();
let activeAdapter: StorageAdapter = fileAdapter;
let initialized = false;
let initPromise: Promise<StorageAdapter> | null = null;

async function doInitializeStorage(): Promise<StorageAdapter> {
  const envDefaults = createDefaultSettings();
  const envSheetsConfig = resolveSheetsConfigFromSettings(envDefaults);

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
    process.env.STORAGE_PROVIDER === 'google_sheets'
      ? 'google_sheets'
      : localSettings.storageProvider;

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
  let next: StorageAdapter;

  if (settings.storageProvider === 'google_sheets') {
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

  const prevSessions = await prev.getSessions().catch(() => []);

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

  // Always preserve active sessions when switching storage so the signed-in admin isn't logged out
  if (prev !== next && prevSessions.length > 0) {
    const nextSessions = await next.getSessions().catch(() => []);
    const byId = new Map<string, (typeof prevSessions)[number]>();
    for (const s of [...prevSessions, ...nextSessions]) {
      if (new Date(s.expiresAt).getTime() > Date.now()) {
        byId.set(s.id, s);
      }
    }
    await next.saveSessions(Array.from(byId.values()).slice(0, 500));
  }

  // Keep bootstrap provider pointer synced locally when writable (non-fatal on serverless)
  try {
    await fileAdapter.saveSettings(settings);
  } catch {
    // Ignore bootstrap sync failure on read-only serverless filesystems
  }

  activeAdapter = next;
  return activeAdapter;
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
