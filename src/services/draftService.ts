/**
 * Work 1 (U-01): Separate localStorage form draft persistence.
 * Stored strictly under `motogauge:draft:*` keys, completely decoupled from
 * IndexedDB / SQLite / JSON backup schema so existing user data is never affected.
 */

export interface StoredDraft<T> {
  updatedAt: string; // ISO timestamp
  data: T;
}

const DRAFT_PREFIX = 'motogauge:draft:';

export function buildFuelDraftKey(vehicleId: string): string {
  return `${DRAFT_PREFIX}fuel:${vehicleId}`;
}

export function buildGarageDraftKey(vehicleId?: string | null): string {
  return `${DRAFT_PREFIX}garage:${vehicleId || 'new'}`;
}

export function buildItemDraftKey(vehicleId: string, itemId?: string | null): string {
  return `${DRAFT_PREFIX}item:${vehicleId}:${itemId || 'new'}`;
}

export function buildTourDraftKey(vehicleId: string): string {
  return `${DRAFT_PREFIX}tour:${vehicleId}`;
}

const GARAGE_ACTIVE_TARGET_KEY = `${DRAFT_PREFIX}garage:active`;

export function saveGarageActiveTarget(vehicleId: string | null): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(GARAGE_ACTIVE_TARGET_KEY, vehicleId ?? 'new');
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadGarageActiveTarget(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(GARAGE_ACTIVE_TARGET_KEY);
  } catch {
    return null;
  }
}

export function clearGarageActiveTarget(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(GARAGE_ACTIVE_TARGET_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function saveFormDraft<T>(key: string, data: T): StoredDraft<T> {
  const payload: StoredDraft<T> = {
    updatedAt: new Date().toISOString(),
    data,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(payload));
    }
  } catch {
    // Ignore private-mode / quota errors gracefully
  }
  return payload;
}

export function loadFormDraft<T>(key: string): StoredDraft<T> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDraft<T>>;
    if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.updatedAt !== 'string') {
      return null;
    }
    return {
      updatedAt: parsed.updatedAt,
      data: parsed.data,
    };
  } catch {
    return null;
  }
}

export function clearFormDraft(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export function formatDraftSavedTime(iso: string): string {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso.slice(0, 16).replace('T', ' ');
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return `${y}.${m}.${d} ${hh}:${mm}`;
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}
