import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const DEFAULT_ANDROID_BACKUP_DIR = 'Download/MotoGauge';

interface BackupFolderPlugin {
  saveToDownloads(options: { filename: string; content: string }): Promise<{ displayPath: string; uri: string }>;
  pickBackupFile(): Promise<{ canceled: boolean; filename?: string; content?: string }>;
}

const BackupFolder = registerPlugin<BackupFolderPlugin>('BackupFolder');
import type {
  AppSettings,
  BackupPayload,
  FuelLog,
  MaintenanceItem,
  MaintenanceLog,
  Vehicle,
} from '../types/models';
import { formatLocalDateIso } from '../utils/dateTimeUtils';
import { isTourLog } from '../engine/maintenanceEngine';

export const BACKUP_SCHEMA_VERSION = 1;

export function buildBackupFilename(exportedAtIso?: string, timeZone?: string): string {
  const localDate = formatLocalDateIso(exportedAtIso ? new Date(exportedAtIso) : new Date(), timeZone);
  return `motogauge-backup-${localDate}.json`;
}

export function createBackupPayload(data: {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  maintenanceLogs: MaintenanceLog[];
  fuelLogs: FuelLog[];
  settings: AppSettings;
}): BackupPayload {
  return {
    app: 'MotoGauge',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    vehicles: data.vehicles,
    maintenanceItems: data.maintenanceItems,
    maintenanceLogs: data.maintenanceLogs,
    fuelLogs: data.fuelLogs,
    settings: data.settings,
  };
}

export function serializeBackupJson(payload: BackupPayload): string {
  return JSON.stringify(payload, null, 2);
}

export function parseAndValidateBackupJson(raw: string): BackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('INVALID_JSON');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('INVALID_PAYLOAD');
  }

  const obj = parsed as Partial<BackupPayload>;
  if (obj.app !== 'MotoGauge' || typeof obj.schemaVersion !== 'number') {
    throw new Error('UNSUPPORTED_BACKUP_FORMAT');
  }

  if (
    !Array.isArray(obj.vehicles) ||
    !Array.isArray(obj.maintenanceItems) ||
    !Array.isArray(obj.maintenanceLogs) ||
    !Array.isArray(obj.fuelLogs) ||
    !obj.settings ||
    typeof obj.settings !== 'object'
  ) {
    throw new Error('MISSING_REQUIRED_COLLECTIONS');
  }

  return {
    app: 'MotoGauge',
    schemaVersion: obj.schemaVersion,
    exportedAt: obj.exportedAt || new Date().toISOString(),
    vehicles: obj.vehicles,
    maintenanceItems: obj.maintenanceItems,
    maintenanceLogs: obj.maintenanceLogs,
    fuelLogs: obj.fuelLogs,
    settings: obj.settings,
  };
}

export interface BackupSummary {
  exportedAt: string;
  schemaVersion: number;
  vehicleCount: number;
  fuelLogCount: number;
  /** Total rows in maintenanceLogs (retained for backward compatibility) */
  maintenanceLogCount: number;
  /** T-01: Maintenance-only log count (excludes tour logs) */
  maintenanceOnlyCount: number;
  /** T-01: Tour-only log count (`entryType === 'tour' || itemId === 'tour_log'`) */
  tourLogCount: number;
  byteSize: number;
}

export function summarizeBackupPayload(payload: BackupPayload, rawJson?: string): BackupSummary {
  const json = rawJson ?? serializeBackupJson(payload);
  const byteSize = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length;
  const tourLogCount = payload.maintenanceLogs.filter((l) => isTourLog(l)).length;
  const maintenanceOnlyCount = payload.maintenanceLogs.length - tourLogCount;
  return {
    exportedAt: payload.exportedAt,
    schemaVersion: payload.schemaVersion,
    vehicleCount: payload.vehicles.length,
    fuelLogCount: payload.fuelLogs.length,
    maintenanceLogCount: payload.maintenanceLogs.length,
    maintenanceOnlyCount,
    tourLogCount,
    byteSize,
  };
}

/**
 * Exports JSON backup file cleanly across Android 11+ Scoped Storage & Web:
 * - Native Android (Capacitor):
 *   1) Saves a permanent, user-visible copy into `Download/MotoGauge/motogauge-backup-YYYY-MM-DD.json`
 *      via MediaStore.Downloads (zero storage permissions needed; visible in Android Files app).
 *   2) Also writes UTF-8 JSON to `Directory.Cache` and opens OS Share sheet so the user can optionally
 *      forward it to Drive / messenger / email. Dismissing share sheet leaves the Download/MotoGauge file intact.
 * - Web: triggers standard Blob file download into the browser's Downloads folder.
 */
export async function exportBackupToFile(
  payload: BackupPayload,
): Promise<{
  filename: string;
  json: string;
  byteSize: number;
  exportedAt: string;
  savedPath?: string;
  method: 'native_share' | 'native_file' | 'web_download';
}> {
  const filename = buildBackupFilename(payload.exportedAt);
  const json = serializeBackupJson(payload);
  const byteSize = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length;

  if (Capacitor.isNativePlatform()) {
    let savedPath: string | undefined;
    try {
      const saved = await BackupFolder.saveToDownloads({ filename, content: json });
      if (saved?.displayPath) {
        savedPath = saved.displayPath;
      }
    } catch {
      // Safe fallback when plugin is unavailable in unit tests or non-Android native environments
    }

    const result = await Filesystem.writeFile({
      path: filename,
      data: json,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({
        title: filename,
        url: result.uri,
      });
      return { filename, json, byteSize, exportedAt: payload.exportedAt, savedPath, method: 'native_share' };
    } catch {
      // User dismissed share sheet; permanent Download/MotoGauge copy is still saved cleanly
      return { filename, json, byteSize, exportedAt: payload.exportedAt, savedPath, method: 'native_file' };
    }
  }

  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { filename, json, byteSize, exportedAt: payload.exportedAt, method: 'web_download' };
}

/**
 * Opens Android's native SAF file picker pre-positioned at `Download/MotoGauge` (via EXTRA_INITIAL_URI).
 * Returns `{ handled: false }` on web so callers fall back seamlessly to `<input type="file">`.
 */
export async function pickBackupFileNative(): Promise<
  | { handled: false }
  | { handled: true; canceled: true }
  | { handled: true; canceled: false; content: string; filename?: string }
> {
  if (!Capacitor.isNativePlatform()) {
    return { handled: false };
  }
  try {
    const res = await BackupFolder.pickBackupFile();
    if (res.canceled || typeof res.content !== 'string') {
      return { handled: true, canceled: true };
    }
    return { handled: true, canceled: false, content: res.content, filename: res.filename };
  } catch {
    return { handled: false };
  }
}
