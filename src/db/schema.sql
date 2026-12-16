-- MotoGauge Offline Local SQLite Schema (v3)
-- Target: @capacitor-community/sqlite (Android / iOS)
-- Mirror: IndexedDB (Browser / WebView offline fallback)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('bike', 'car')),
  name TEXT NOT NULL,
  odometer_km REAL NOT NULL DEFAULT 0,
  inspection_expiry_date TEXT,
  insurance_expiry_date TEXT,
  purchase_date TEXT,
  fuel_type TEXT,
  tank_capacity_l REAL,
  model_year INTEGER,
  displacement_cc INTEGER,
  photo_data_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_items (
  id TEXT PRIMARY KEY NOT NULL,
  vehicle_id TEXT NOT NULL,
  preset_id TEXT,
  name TEXT NOT NULL,
  name_localized_json TEXT,
  icon TEXT NOT NULL DEFAULT 'wrench',
  interval_km REAL,
  interval_months INTEGER,
  last_replaced_km REAL,
  last_replaced_date TEXT,
  due_date_override TEXT,
  is_inspection INTEGER NOT NULL DEFAULT 0,
  deadline_kind TEXT,
  configured_by_user INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_maintenance_items_vehicle
  ON maintenance_items(vehicle_id, sort_order);

CREATE TABLE IF NOT EXISTS maintenance_logs (
  id TEXT PRIMARY KEY NOT NULL,
  vehicle_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  preset_id TEXT,
  entry_type TEXT DEFAULT 'maintenance',
  trip_distance_km REAL,
  item_name TEXT NOT NULL,
  item_name_localized_json TEXT,
  replaced_km REAL NOT NULL,
  replaced_date TEXT NOT NULL,
  cost REAL,
  currency TEXT,
  memo TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_maintenance_logs_vehicle_date
  ON maintenance_logs(vehicle_id, replaced_date DESC);

CREATE TABLE IF NOT EXISTS fuel_logs (
  id TEXT PRIMARY KEY NOT NULL,
  vehicle_id TEXT NOT NULL,
  date TEXT NOT NULL,
  volume_l REAL NOT NULL,
  unit_price REAL NOT NULL,
  total_cost REAL NOT NULL,
  currency TEXT,
  odometer_km REAL NOT NULL,
  is_full INTEGER NOT NULL DEFAULT 1,
  station_name TEXT,
  latitude REAL,
  longitude REAL,
  memo TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fuel_logs_vehicle_odometer
  ON fuel_logs(vehicle_id, odometer_km ASC, date ASC);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
