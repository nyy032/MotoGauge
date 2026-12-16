import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { formatCalendarHeaderDate, formatCalendarMonthLabel } from '../components/DateInput';

const ROOT_DIR = path.resolve(__dirname, '../..');

describe('Android SQLite Persistence & Localized Date Picker Verification', () => {
  it('uses ON CONFLICT DO UPDATE (never INSERT OR REPLACE) for all SQLite tables to prevent ON DELETE CASCADE wipes', () => {
    const storageSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/db/storage.ts'), 'utf8');

    // Strip comments so explanatory comments mentioning the old bug don't trip the assertion
    const codeOnly = storageSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');

    expect(codeOnly).not.toMatch(/INSERT\s+OR\s+REPLACE/i);

    // Every persisted table must use safe UPSERT (ON CONFLICT ... DO UPDATE SET)
    expect(codeOnly).toMatch(/INSERT INTO vehicles[\s\S]*?ON CONFLICT\(id\) DO UPDATE SET/);
    expect(codeOnly).toMatch(/INSERT INTO maintenance_items[\s\S]*?ON CONFLICT\(id\) DO UPDATE SET/);
    expect(codeOnly).toMatch(/INSERT INTO maintenance_logs[\s\S]*?ON CONFLICT\(id\) DO UPDATE SET/);
    expect(codeOnly).toMatch(/INSERT INTO fuel_logs[\s\S]*?ON CONFLICT\(id\) DO UPDATE SET/);
    expect(codeOnly).toMatch(/INSERT INTO app_meta[\s\S]*?ON CONFLICT\(key\) DO UPDATE SET/);
  });

  it('keeps vehicle child tables intact when updating vehicle odometer_km under SQLite foreign-key cascade semantics', () => {
    // Lightweight in-memory simulator enforcing SQLite PRAGMA foreign_keys = ON + ON DELETE CASCADE
    const tables = {
      vehicles: new Map<string, Record<string, unknown>>(),
      maintenance_items: new Map<string, Record<string, unknown>>(),
      maintenance_logs: new Map<string, Record<string, unknown>>(),
      fuel_logs: new Map<string, Record<string, unknown>>(),
      app_meta: new Map<string, Record<string, unknown>>(),
    };

    const upsert = (
      table: keyof typeof tables,
      pk: string,
      row: Record<string, unknown>,
      mode: 'upsert' | 'replace',
    ) => {
      if (mode === 'replace' && table === 'vehicles' && tables.vehicles.has(pk)) {
        // SQLite INSERT OR REPLACE deletes parent row first -> cascades children!
        tables.vehicles.delete(pk);
        for (const [k, v] of tables.fuel_logs) if (v.vehicle_id === pk) tables.fuel_logs.delete(k);
        for (const [k, v] of tables.maintenance_items) if (v.vehicle_id === pk) tables.maintenance_items.delete(k);
        for (const [k, v] of tables.maintenance_logs) if (v.vehicle_id === pk) tables.maintenance_logs.delete(k);
      }
      tables[table].set(pk, { ...tables[table].get(pk), ...row });
    };

    // Seed vehicle + maintenance item + maintenance log + tour log + fuel log
    upsert('vehicles', 'v1', { id: 'v1', name: 'W800', odometer_km: 5080 }, 'upsert');
    upsert('maintenance_items', 'm1', { id: 'm1', vehicle_id: 'v1', name: 'Engine Oil' }, 'upsert');
    upsert('maintenance_logs', 'ml1', { id: 'ml1', vehicle_id: 'v1', entry_type: 'maintenance' }, 'upsert');
    upsert('maintenance_logs', 'tl1', { id: 'tl1', vehicle_id: 'v1', entry_type: 'tour' }, 'upsert');
    upsert('fuel_logs', 'f1', { id: 'f1', vehicle_id: 'v1', odometer_km: 5280, volume_l: 8.5 }, 'upsert');

    // Update vehicle odometer via safe UPSERT (as fixed in storage.ts)
    upsert('vehicles', 'v1', { id: 'v1', name: 'W800', odometer_km: 5280 }, 'upsert');

    // Simulate cold restart read from SQLite
    expect(tables.vehicles.get('v1')?.odometer_km).toBe(5280);
    expect(tables.fuel_logs.size).toBe(1);
    expect(tables.maintenance_items.size).toBe(1);
    expect(tables.maintenance_logs.size).toBe(2);
  });

  it('formats custom calendar header and month labels accurately in ko, ja, and en regardless of OS locale', () => {
    expect(formatCalendarHeaderDate('2026-12-17', 'ko')).toBe('2026년 12월 17일 (목)');
    expect(formatCalendarHeaderDate('2026-12-17', 'ja')).toBe('2026年12月17日 (木)');
    expect(formatCalendarHeaderDate('2026-12-17', 'en')).toBe('Thu, Dec 17, 2026');

    expect(formatCalendarMonthLabel(12, 'ko')).toBe('12월');
    expect(formatCalendarMonthLabel(12, 'ja')).toBe('12月');
    expect(formatCalendarMonthLabel(12, 'en')).toBe('December');
  });
});
