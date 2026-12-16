import type { BackupPayload, GoogleDriveSession } from '../types/models';
import { parseAndValidateBackupJson, serializeBackupJson } from './backupService';

const DRIVE_BACKUP_FILENAME = 'motogauge-cloud-backup.json';
export const GOOGLE_DRIVE_SCOPE_DESCRIPTION = 'drive.appdata';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata openid email profile';
const DEMO_CLOUD_STORAGE_KEY = 'motogauge_demo_google_drive_appdata_v1';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function isWeeklyDriveAutoBackupDue(
  lastCloudBackupAt?: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (!lastCloudBackupAt) return true;
  const parsed = Date.parse(lastCloudBackupAt);
  if (Number.isNaN(parsed)) return true;
  return nowMs - parsed >= SEVEN_DAYS_MS;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string }) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export function isValidGoogleClientId(clientId: string): boolean {
  const trimmed = clientId.trim();
  if (!trimmed || trimmed.includes('@')) return false;
  return /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(trimmed);
}

export function getBundledGoogleClientId(): string {
  const envClientId =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)
      : undefined;
  const trimmed = (envClientId || '').trim();
  return isValidGoogleClientId(trimmed) ? trimmed : '';
}

export function getConfiguredGoogleClientId(settingsClientId?: string): string {
  const bundled = getBundledGoogleClientId();
  if (bundled) return bundled;
  const candidate = (settingsClientId || '').trim();
  return isValidGoogleClientId(candidate) ? candidate : '';
}

function loadGoogleGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('NO_WINDOW'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('GIS_LOAD_FAILED')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('GIS_LOAD_FAILED'));
    document.head.appendChild(script);
  });
}

/**
 * Signs into Google using OAuth 2.0 (Google Identity Services) directly from the device
 * with `drive.appdata` scope (0 server cost).
 * If no OAuth Client ID is configured yet, enters local Demo Google Drive mode so the user
 * can preview & test the full cloud backup/restore flow immediately.
 */
export async function signInGoogleDrive(clientIdInput?: string): Promise<GoogleDriveSession> {
  const bundled = getBundledGoogleClientId();
  const rawInput = (clientIdInput || '').trim();
  if (!bundled && rawInput && !isValidGoogleClientId(rawInput)) {
    throw new Error('INVALID_GOOGLE_CLIENT_ID');
  }
  const clientId = getConfiguredGoogleClientId(rawInput);

  if (!clientId) {
    return {
      email: 'rider.demo@gmail.com',
      name: 'MotoGauge Demo Account',
      accessToken: 'demo_local_token',
      expiresAt: Date.now() + 3600_000,
      mode: 'demo',
    };
  }

  await loadGoogleGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('GIS_UNAVAILABLE');
  }

  const tokenResp = await new Promise<GisTokenResponse>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || 'OAUTH_FAILED'));
        } else {
          resolve(resp);
        }
      },
      error_callback: (err) => {
        reject(new Error(err?.type || 'OAUTH_POPUP_CLOSED'));
      },
    });
    client.requestAccessToken({ prompt: 'consent' });
  });

  const accessToken = tokenResp.access_token!;
  const expiresInSec = Number(tokenResp.expires_in) || 3500;

  let email = 'google-user@gmail.com';
  let name = 'Google Account';
  let picture: string | undefined;

  try {
    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (userRes.ok) {
      const profile = await userRes.json();
      email = profile.email || email;
      name = profile.name || name;
      picture = profile.picture;
    }
  } catch {
    // Non-critical profile info fetch
  }

  return {
    email,
    name,
    picture,
    accessToken,
    expiresAt: Date.now() + expiresInSec * 1000,
    mode: 'live',
  };
}

export function signOutGoogleDrive(session: GoogleDriveSession | null): void {
  if (session?.mode === 'live' && session.accessToken && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(session.accessToken);
    } catch {
      // ignore revoke errors
    }
  }
}

async function findExistingDriveBackupFileId(accessToken: string): Promise<string | null> {
  const url =
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder` +
    `&q=${encodeURIComponent(`name='${DRIVE_BACKUP_FILENAME}' and trashed=false`)}` +
    `&fields=files(id,name,modifiedTime)`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`DRIVE_LIST_FAILED_${res.status}`);
  const data = await res.json();
  return data?.files?.[0]?.id ?? null;
}

/**
 * Uploads MotoGauge JSON backup directly to the user's private Google Drive `appDataFolder`.
 */
export async function uploadBackupToGoogleDrive(
  session: GoogleDriveSession,
  payload: BackupPayload,
): Promise<{ uploadedAt: string; mode: 'live' | 'demo' }> {
  const json = serializeBackupJson(payload);
  const uploadedAt = new Date().toISOString();

  if (session.mode === 'demo') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEMO_CLOUD_STORAGE_KEY, json);
    }
    return { uploadedAt, mode: 'demo' };
  }

  const existingId = await findExistingDriveBackupFileId(session.accessToken);

  if (existingId) {
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: json,
      },
    );
    if (!res.ok) throw new Error(`DRIVE_PATCH_FAILED_${res.status}`);
  } else {
    const metadata = {
      name: DRIVE_BACKUP_FILENAME,
      parents: ['appDataFolder'],
      mimeType: 'application/json',
    };
    const boundary = 'motogauge_drive_boundary_7351';
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${json}\r\n` +
      `--${boundary}--`;

    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    if (!res.ok) throw new Error(`DRIVE_CREATE_FAILED_${res.status}`);
  }

  return { uploadedAt, mode: 'live' };
}

/**
 * Downloads and validates MotoGauge JSON backup from the user's private Google Drive `appDataFolder`.
 */
export async function restoreBackupFromGoogleDrive(
  session: GoogleDriveSession,
): Promise<BackupPayload> {
  if (session.mode === 'demo') {
    const raw =
      typeof localStorage !== 'undefined' ? localStorage.getItem(DEMO_CLOUD_STORAGE_KEY) : null;
    if (!raw) throw new Error('CLOUD_BACKUP_NOT_FOUND');
    return parseAndValidateBackupJson(raw);
  }

  const fileId = await findExistingDriveBackupFileId(session.accessToken);
  if (!fileId) throw new Error('CLOUD_BACKUP_NOT_FOUND');

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    },
  );
  if (!res.ok) throw new Error(`DRIVE_DOWNLOAD_FAILED_${res.status}`);
  const raw = await res.text();
  return parseAndValidateBackupJson(raw);
}
