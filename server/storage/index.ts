import crypto from 'crypto';
import type {AppSettings, AuditLog, UserRole} from '../types.ts';
import {FileStorageAdapter} from './fileAdapter.ts';
import type {StorageAdapter} from './interface.ts';
import {
  GoogleSheetsStorageAdapter,
  resolveSheetsConfigFromSettings,
} from './sheetsAdapter.ts';

const fileAdapter = new FileStorageAdapter();
let activeAdapter: StorageAdapter = fileAdapter;
let initialized = false;

export async function initializeStorage(): Promise<StorageAdapter> {
  if (initialized) return activeAdapter;

  // Always initialize local bootstrap settings file first in dev/persistent environments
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

  // Keep bootstrap provider pointer synced in local file storage so restarts honor selection
  await fileAdapter.saveSettings(settings);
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
  // Keep latest 2000 audit log entries for bounded performance
  const updated = [entry, ...logs].slice(0, 2000);
  await store.saveAuditLogs(updated);
}
