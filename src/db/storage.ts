import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import schemaSql from './schema.sql?raw';
import type {
  AdState,
  AppSettings,
  BackupPayload,
  FuelLog,
  LanguageCode,
  MaintenanceItem,
  MaintenanceLog,
  ScheduledReminder,
  Vehicle,
} from '../types/models';
import { getTodayIsoDate } from '../engine/maintenanceEngine';

const DB_NAME = 'motogauge_local_db';
const IDB_NAME = 'MotoGaugeDB';
const IDB_VERSION = 1;

const STORES = {
  VEHICLES: 'vehicles',
  MAINTENANCE_ITEMS: 'maintenance_items',
  MAINTENANCE_LOGS: 'maintenance_logs',
  FUEL_LOGS: 'fuel_logs',
  META: 'app_meta',
} as const;

export interface DatabaseSnapshot {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  maintenanceLogs: MaintenanceLog[];
  fuelLogs: FuelLog[];
  settings: AppSettings;
  adState: AdState;
  reminders: ScheduledReminder[];
}

export function detectDeviceLanguage(): LanguageCode {
  if (typeof navigator === 'undefined') return 'en';
  const raw = (navigator.language || 'en').toLowerCase();
  if (raw.startsWith('ko')) return 'ko';
  if (raw.startsWith('ja')) return 'ja';
  return 'en';
}

export function defaultCurrencyForLanguage(lang: LanguageCode): 'KRW' | 'JPY' | 'USD' {
  if (lang === 'ko') return 'KRW';
  if (lang === 'ja') return 'JPY';
  return 'USD';
}

export function createDefaultSettings(): AppSettings {
  const language = detectDeviceLanguage();
  return {
    language,
    languageAuto: true,
    currency: defaultCurrencyForLanguage(language),
    currencyManual: false,
    unitSystem: 'metric',
    theme: 'dark',
    // P0-2: Explicit opt-in only! Never auto-schedule notifications on vehicle creation.
    notificationsEnabled: false,
    reminderTime: '09:00',
    disabledReminderKeys: [],
    snoozedReminders: {},
    cancelledReminderIds: [],
    selectedVehicleId: null,
    cloudAutoBackupWeekly: false,
    lastFileBackupAt: null,
    lastFileBackupBytes: null,
    vehicleUnlockPermanent: false,
    reportUnlockedUntil: null,
  };
}

export function createDefaultAdState(): AdState {
  const today = getTodayIsoDate();
  return {
    interstitialDate: today,
    interstitialCountToday: 0,
    lastInterstitialAt: null,
    extraVehiclesUnlocked: false,
    monthlyChartUnlocked: false,
  };
}

function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.VEHICLES)) {
        db.createObjectStore(STORES.VEHICLES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.MAINTENANCE_ITEMS)) {
        db.createObjectStore(STORES.MAINTENANCE_ITEMS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.MAINTENANCE_LOGS)) {
        db.createObjectStore(STORES.MAINTENANCE_LOGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.FUEL_LOGS)) {
        db.createObjectStore(STORES.FUEL_LOGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.META)) {
        db.createObjectStore(STORES.META, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbClearAndPutAll<T>(db: IDBDatabase, storeName: string, rows: T[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const row of rows) {
      store.put(row);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

class LocalStorageEngine {
  private idb: IDBDatabase | null = null;
  private sqliteConn: SQLiteDBConnection | null = null;
  private mode: 'sqlite' | 'indexeddb' | 'memory' = 'indexeddb';
  private memorySnapshot: DatabaseSnapshot | null = null;

  public getStorageMode(): 'sqlite' | 'indexeddb' | 'memory' {
    return this.mode;
  }

  public async init(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        const sqlite = new SQLiteConnection(CapacitorSQLite);
        const connCheck = await sqlite.isConnection(DB_NAME, false);
        const conn = connCheck.result
          ? await sqlite.retrieveConnection(DB_NAME, false)
          : await sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);
        const openCheck = await conn.isDBOpen();
        if (!openCheck.result) {
          await conn.open();
        }
        await conn.execute(schemaSql);
        // Safe non-destructive migration for existing SQLite databases upgrading from v3/v4
        for (const alterSql of [
          "ALTER TABLE maintenance_logs ADD COLUMN entry_type TEXT DEFAULT 'maintenance';",
          'ALTER TABLE maintenance_logs ADD COLUMN trip_distance_km REAL;',
          'ALTER TABLE vehicles ADD COLUMN insurance_expiry_date TEXT;',
          'ALTER TABLE vehicles ADD COLUMN fuel_type TEXT;',
          'ALTER TABLE vehicles ADD COLUMN tank_capacity_l REAL;',
          'ALTER TABLE vehicles ADD COLUMN model_year INTEGER;',
          'ALTER TABLE vehicles ADD COLUMN displacement_cc INTEGER;',
          'ALTER TABLE maintenance_items ADD COLUMN deadline_kind TEXT;',
          'ALTER TABLE maintenance_items ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;',
        ]) {
          try {
            await conn.execute(alterSql);
          } catch {
            // Column already exists
          }
        }
        this.sqliteConn = conn;
        this.mode = 'sqlite';
        return;
      } catch (err) {
        console.warn('[MotoGauge] Native SQLite init failed, falling back to IndexedDB:', err);
      }
    }

    if (typeof indexedDB !== 'undefined') {
      this.idb = await openIndexedDB();
      this.mode = 'indexeddb';
      return;
    }

    this.mode = 'memory';
    this.memorySnapshot = {
      vehicles: [],
      maintenanceItems: [],
      maintenanceLogs: [],
      fuelLogs: [],
      settings: createDefaultSettings(),
      adState: createDefaultAdState(),
      reminders: [],
    };
  }

  public async loadSnapshot(): Promise<DatabaseSnapshot> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      return this.loadFromSqlite(this.sqliteConn);
    }

    if (this.mode === 'indexeddb' && this.idb) {
      const [vehicles, maintenanceItems, maintenanceLogs, fuelLogs, settingsRow, adRow, remindersRow] =
        await Promise.all([
          idbGetAll<Vehicle>(this.idb, STORES.VEHICLES),
          idbGetAll<MaintenanceItem>(this.idb, STORES.MAINTENANCE_ITEMS),
          idbGetAll<MaintenanceLog>(this.idb, STORES.MAINTENANCE_LOGS),
          idbGetAll<FuelLog>(this.idb, STORES.FUEL_LOGS),
          idbGet<{ key: string; value: AppSettings }>(this.idb, STORES.META, 'settings'),
          idbGet<{ key: string; value: AdState }>(this.idb, STORES.META, 'adState'),
          idbGet<{ key: string; value: ScheduledReminder[] }>(this.idb, STORES.META, 'reminders'),
        ]);

      return {
        vehicles,
        maintenanceItems: maintenanceItems.sort((a, b) => a.sortOrder - b.sortOrder),
        maintenanceLogs,
        fuelLogs,
        settings: settingsRow?.value ?? createDefaultSettings(),
        adState: adRow?.value ?? createDefaultAdState(),
        reminders: remindersRow?.value ?? [],
      };
    }

    return (
      this.memorySnapshot ?? {
        vehicles: [],
        maintenanceItems: [],
        maintenanceLogs: [],
        fuelLogs: [],
        settings: createDefaultSettings(),
        adState: createDefaultAdState(),
        reminders: [],
      }
    );
  }

  private async loadFromSqlite(conn: SQLiteDBConnection): Promise<DatabaseSnapshot> {
    const vRes = await conn.query('SELECT * FROM vehicles ORDER BY created_at ASC');
    const vehicles: Vehicle[] = (vRes.values ?? []).map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      odometerKm: Number(r.odometer_km),
      inspectionExpiryDate: r.inspection_expiry_date ?? null,
      insuranceExpiryDate: r.insurance_expiry_date ?? null,
      purchaseDate: r.purchase_date ?? null,
      fuelType: r.fuel_type ?? null,
      tankCapacityL: r.tank_capacity_l === null || r.tank_capacity_l === undefined ? null : Number(r.tank_capacity_l),
      modelYear: r.model_year === null || r.model_year === undefined ? null : Number(r.model_year),
      displacementCc: r.displacement_cc === null || r.displacement_cc === undefined ? null : Number(r.displacement_cc),
      photoDataUrl: r.photo_data_url ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));

    const mRes = await conn.query('SELECT * FROM maintenance_items ORDER BY sort_order ASC');
    const maintenanceItems: MaintenanceItem[] = (mRes.values ?? []).map((r) => ({
      id: r.id,
      vehicleId: r.vehicle_id,
      presetId: r.preset_id ?? null,
      name: r.name,
      nameLocalized: r.name_localized_json ? JSON.parse(r.name_localized_json) : undefined,
      icon: r.icon,
      intervalKm: r.interval_km === null ? null : Number(r.interval_km),
      intervalMonths: r.interval_months === null ? null : Number(r.interval_months),
      lastReplacedKm: r.last_replaced_km === null || r.last_replaced_km === undefined ? null : Number(r.last_replaced_km),
      lastReplacedDate: r.last_replaced_date ?? null,
      dueDateOverride: r.due_date_override ?? null,
      isInspection: Boolean(r.is_inspection),
      deadlineKind: r.deadline_kind ?? (r.is_inspection ? 'inspection' : null),
      configuredByUser: Boolean(r.configured_by_user),
      hidden: Boolean(r.hidden),
      sortOrder: Number(r.sort_order),
    }));

    const lRes = await conn.query('SELECT * FROM maintenance_logs ORDER BY replaced_date DESC, created_at DESC');
    const maintenanceLogs: MaintenanceLog[] = (lRes.values ?? []).map((r) => ({
      id: r.id,
      vehicleId: r.vehicle_id,
      itemId: r.item_id,
      presetId: r.preset_id ?? null,
      entryType: r.entry_type === 'tour' ? 'tour' : 'maintenance',
      tripDistanceKm:
        r.trip_distance_km === null || r.trip_distance_km === undefined ? null : Number(r.trip_distance_km),
      itemName: r.item_name,
      itemNameLocalized: r.item_name_localized_json ? JSON.parse(r.item_name_localized_json) : undefined,
      replacedKm: Number(r.replaced_km),
      replacedDate: r.replaced_date,
      cost: r.cost === null ? null : Number(r.cost),
      currency: r.currency ?? undefined,
      memo: r.memo ?? '',
      createdAt: r.created_at,
    }));

    const fRes = await conn.query('SELECT * FROM fuel_logs ORDER BY odometer_km ASC, date ASC');
    const fuelLogs: FuelLog[] = (fRes.values ?? []).map((r) => ({
      id: r.id,
      vehicleId: r.vehicle_id,
      date: r.date,
      volumeL: Number(r.volume_l),
      unitPrice: Number(r.unit_price),
      totalCost: Number(r.total_cost),
      currency: r.currency ?? undefined,
      odometerKm: Number(r.odometer_km),
      isFull: Boolean(r.is_full),
      stationName: r.station_name ?? null,
      latitude: r.latitude === null || r.latitude === undefined ? null : Number(r.latitude),
      longitude: r.longitude === null || r.longitude === undefined ? null : Number(r.longitude),
      memo: r.memo ?? '',
      createdAt: r.created_at,
    }));

    const metaRes = await conn.query('SELECT key, value_json FROM app_meta');
    const metaMap = new Map<string, unknown>();
    for (const row of metaRes.values ?? []) {
      metaMap.set(row.key, JSON.parse(row.value_json));
    }

    return {
      vehicles,
      maintenanceItems,
      maintenanceLogs,
      fuelLogs,
      settings: (metaMap.get('settings') as AppSettings) ?? createDefaultSettings(),
      adState: (metaMap.get('adState') as AdState) ?? createDefaultAdState(),
      reminders: (metaMap.get('reminders') as ScheduledReminder[]) ?? [],
    };
  }

  public async saveVehicle(vehicle: Vehicle): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      // CRITICAL: Use UPSERT (ON CONFLICT DO UPDATE) instead of INSERT OR REPLACE!
      // With PRAGMA foreign_keys = ON, INSERT OR REPLACE executes DELETE + INSERT,
      // which triggers ON DELETE CASCADE and wipes all fuel_logs, maintenance_items, and maintenance_logs.
      await this.sqliteConn.run(
        `INSERT INTO vehicles
         (id, type, name, odometer_km, inspection_expiry_date, insurance_expiry_date, purchase_date, fuel_type, tank_capacity_l, model_year, displacement_cc, photo_data_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           type = excluded.type,
           name = excluded.name,
           odometer_km = excluded.odometer_km,
           inspection_expiry_date = excluded.inspection_expiry_date,
           insurance_expiry_date = excluded.insurance_expiry_date,
           purchase_date = excluded.purchase_date,
           fuel_type = excluded.fuel_type,
           tank_capacity_l = excluded.tank_capacity_l,
           model_year = excluded.model_year,
           displacement_cc = excluded.displacement_cc,
           photo_data_url = excluded.photo_data_url,
           updated_at = excluded.updated_at`,
        [
          vehicle.id,
          vehicle.type,
          vehicle.name,
          vehicle.odometerKm,
          vehicle.inspectionExpiryDate,
          vehicle.insuranceExpiryDate ?? null,
          vehicle.purchaseDate ?? null,
          vehicle.fuelType ?? null,
          vehicle.tankCapacityL ?? null,
          vehicle.modelYear ?? null,
          vehicle.displacementCc ?? null,
          vehicle.photoDataUrl ?? null,
          vehicle.createdAt,
          vehicle.updatedAt,
        ],
      );
      return;
    }
    if (this.idb) {
      await idbPut(this.idb, STORES.VEHICLES, vehicle);
    }
  }

  public async deleteVehicle(vehicleId: string): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run('DELETE FROM vehicles WHERE id = ?', [vehicleId]);
      await this.sqliteConn.run('DELETE FROM maintenance_items WHERE vehicle_id = ?', [vehicleId]);
      await this.sqliteConn.run('DELETE FROM maintenance_logs WHERE vehicle_id = ?', [vehicleId]);
      await this.sqliteConn.run('DELETE FROM fuel_logs WHERE vehicle_id = ?', [vehicleId]);
      return;
    }
    if (this.idb) {
      const snap = await this.loadSnapshot();
      await idbDelete(this.idb, STORES.VEHICLES, vehicleId);
      for (const item of snap.maintenanceItems.filter((i) => i.vehicleId === vehicleId)) {
        await idbDelete(this.idb, STORES.MAINTENANCE_ITEMS, item.id);
      }
      for (const log of snap.maintenanceLogs.filter((l) => l.vehicleId === vehicleId)) {
        await idbDelete(this.idb, STORES.MAINTENANCE_LOGS, log.id);
      }
      for (const fuel of snap.fuelLogs.filter((f) => f.vehicleId === vehicleId)) {
        await idbDelete(this.idb, STORES.FUEL_LOGS, fuel.id);
      }
    }
  }

  public async saveMaintenanceItem(item: MaintenanceItem): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run(
        `INSERT INTO maintenance_items
         (id, vehicle_id, preset_id, name, name_localized_json, icon, interval_km, interval_months, last_replaced_km, last_replaced_date, due_date_override, is_inspection, deadline_kind, configured_by_user, hidden, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           vehicle_id = excluded.vehicle_id,
           preset_id = excluded.preset_id,
           name = excluded.name,
           name_localized_json = excluded.name_localized_json,
           icon = excluded.icon,
           interval_km = excluded.interval_km,
           interval_months = excluded.interval_months,
           last_replaced_km = excluded.last_replaced_km,
           last_replaced_date = excluded.last_replaced_date,
           due_date_override = excluded.due_date_override,
           is_inspection = excluded.is_inspection,
           deadline_kind = excluded.deadline_kind,
           configured_by_user = excluded.configured_by_user,
           hidden = excluded.hidden,
           sort_order = excluded.sort_order`,
        [
          item.id,
          item.vehicleId,
          item.presetId,
          item.name,
          item.nameLocalized ? JSON.stringify(item.nameLocalized) : null,
          item.icon,
          item.intervalKm,
          item.intervalMonths,
          item.lastReplacedKm,
          item.lastReplacedDate,
          item.dueDateOverride ?? null,
          item.isInspection ? 1 : 0,
          item.deadlineKind ?? (item.isInspection ? 'inspection' : null),
          item.configuredByUser ? 1 : 0,
          item.hidden ? 1 : 0,
          item.sortOrder,
        ],
      );
      return;
    }
    if (this.idb) {
      await idbPut(this.idb, STORES.MAINTENANCE_ITEMS, item);
    }
  }

  public async deleteMaintenanceItem(itemId: string): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run('DELETE FROM maintenance_items WHERE id = ?', [itemId]);
      return;
    }
    if (this.idb) {
      await idbDelete(this.idb, STORES.MAINTENANCE_ITEMS, itemId);
    }
  }

  public async saveMaintenanceLog(log: MaintenanceLog): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run(
        `INSERT INTO maintenance_logs
         (id, vehicle_id, item_id, preset_id, entry_type, trip_distance_km, item_name, item_name_localized_json, replaced_km, replaced_date, cost, currency, memo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           vehicle_id = excluded.vehicle_id,
           item_id = excluded.item_id,
           preset_id = excluded.preset_id,
           entry_type = excluded.entry_type,
           trip_distance_km = excluded.trip_distance_km,
           item_name = excluded.item_name,
           item_name_localized_json = excluded.item_name_localized_json,
           replaced_km = excluded.replaced_km,
           replaced_date = excluded.replaced_date,
           cost = excluded.cost,
           currency = excluded.currency,
           memo = excluded.memo`,
        [
          log.id,
          log.vehicleId,
          log.itemId,
          log.presetId ?? null,
          log.entryType ?? 'maintenance',
          log.tripDistanceKm ?? null,
          log.itemName,
          log.itemNameLocalized ? JSON.stringify(log.itemNameLocalized) : null,
          log.replacedKm,
          log.replacedDate,
          log.cost ?? null,
          log.currency ?? null,
          log.memo ?? '',
          log.createdAt,
        ],
      );
      return;
    }
    if (this.idb) {
      await idbPut(this.idb, STORES.MAINTENANCE_LOGS, log);
    }
  }

  public async deleteMaintenanceLog(logId: string): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run('DELETE FROM maintenance_logs WHERE id = ?', [logId]);
      return;
    }
    if (this.idb) {
      await idbDelete(this.idb, STORES.MAINTENANCE_LOGS, logId);
    }
  }

  public async saveFuelLog(log: FuelLog): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run(
        `INSERT INTO fuel_logs
         (id, vehicle_id, date, volume_l, unit_price, total_cost, currency, odometer_km, is_full, station_name, latitude, longitude, memo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           vehicle_id = excluded.vehicle_id,
           date = excluded.date,
           volume_l = excluded.volume_l,
           unit_price = excluded.unit_price,
           total_cost = excluded.total_cost,
           currency = excluded.currency,
           odometer_km = excluded.odometer_km,
           is_full = excluded.is_full,
           station_name = excluded.station_name,
           latitude = excluded.latitude,
           longitude = excluded.longitude,
           memo = excluded.memo`,
        [
          log.id,
          log.vehicleId,
          log.date,
          log.volumeL,
          log.unitPrice,
          log.totalCost,
          log.currency ?? null,
          log.odometerKm,
          log.isFull ? 1 : 0,
          log.stationName ?? null,
          log.latitude ?? null,
          log.longitude ?? null,
          log.memo ?? '',
          log.createdAt,
        ],
      );
      return;
    }
    if (this.idb) {
      await idbPut(this.idb, STORES.FUEL_LOGS, log);
    }
  }

  public async deleteFuelLog(logId: string): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run('DELETE FROM fuel_logs WHERE id = ?', [logId]);
      return;
    }
    if (this.idb) {
      await idbDelete(this.idb, STORES.FUEL_LOGS, logId);
    }
  }

  public async saveMeta<T>(key: 'settings' | 'adState' | 'reminders', value: T): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.run(
        `INSERT INTO app_meta (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
        [key, JSON.stringify(value), new Date().toISOString()],
      );
      return;
    }
    if (this.idb) {
      await idbPut(this.idb, STORES.META, { key, value });
    }
  }

  public async restoreFromBackup(payload: BackupPayload): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.execute('DELETE FROM fuel_logs; DELETE FROM maintenance_logs; DELETE FROM maintenance_items; DELETE FROM vehicles;');
      for (const v of payload.vehicles) await this.saveVehicle(v);
      for (const m of payload.maintenanceItems) await this.saveMaintenanceItem(m);
      for (const l of payload.maintenanceLogs) await this.saveMaintenanceLog(l);
      for (const f of payload.fuelLogs) await this.saveFuelLog(f);
      await this.saveMeta('settings', payload.settings);
      return;
    }

    if (this.idb) {
      await idbClearAndPutAll(this.idb, STORES.VEHICLES, payload.vehicles);
      await idbClearAndPutAll(this.idb, STORES.MAINTENANCE_ITEMS, payload.maintenanceItems);
      await idbClearAndPutAll(this.idb, STORES.MAINTENANCE_LOGS, payload.maintenanceLogs);
      await idbClearAndPutAll(this.idb, STORES.FUEL_LOGS, payload.fuelLogs);
      await idbPut(this.idb, STORES.META, { key: 'settings', value: payload.settings });
    }
  }

  public async clearAllData(): Promise<void> {
    if (this.mode === 'sqlite' && this.sqliteConn) {
      await this.sqliteConn.execute(
        'DELETE FROM fuel_logs; DELETE FROM maintenance_logs; DELETE FROM maintenance_items; DELETE FROM vehicles;',
      );
      return;
    }
    if (this.idb) {
      await idbClearAndPutAll(this.idb, STORES.VEHICLES, []);
      await idbClearAndPutAll(this.idb, STORES.MAINTENANCE_ITEMS, []);
      await idbClearAndPutAll(this.idb, STORES.MAINTENANCE_LOGS, []);
      await idbClearAndPutAll(this.idb, STORES.FUEL_LOGS, []);
    }
  }
}

export const localDb = new LocalStorageEngine();
