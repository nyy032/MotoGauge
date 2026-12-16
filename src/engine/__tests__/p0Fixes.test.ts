import { describe, expect, it } from 'vitest';
import {
  buildPresetItemsForVehicle,
  completeMaintenanceReplacement,
  evaluateMaintenanceItem,
  migrateSnapshotData,
  resolveMaintenanceLogName,
} from '../maintenanceEngine';
import { checkFuelSubmissionIntegrity } from '../fuelEngine';
import { buildInspectionReminders } from '../../services/notificationService';
import { canShowInterstitialOnEvent } from '../../services/adMobService';
import { createDefaultSettings } from '../../db/storage';
import type { AdState, FuelLog, MaintenanceItem, Vehicle } from '../../types/models';

describe('Muse v2 P0-1 ~ P0-7 & P1 Automated Regression Tests', () => {
  it('P0-1: Newly registered vehicle presets start as unconfigured (no fake 0% / normal)', () => {
    const bike: Vehicle = {
      id: 'v_new',
      type: 'bike',
      name: 'TestBike',
      odometerKm: 10000,
      inspectionExpiryDate: null,
      createdAt: '2026-12-16T00:00:00Z',
      updatedAt: '2026-12-16T00:00:00Z',
    };
    const items = buildPresetItemsForVehicle(bike, 'ko');
    expect(items).toHaveLength(7);
    for (const item of items) {
      const ev = evaluateMaintenanceItem(item, 10000, '2026-12-16');
      expect(ev.status).toBe('unconfigured');
      expect(ev.progressPercent).toBeNull();
      expect(ev.displayPercent).toBeNull();
    }
  });

  it('P0-2: Optional empty expiry date produces 0 reminders; notifications default opt-in false; individual cancel works', () => {
    const defaults = createDefaultSettings();
    expect(defaults.notificationsEnabled).toBe(false);

    const bikeNoExpiry: Vehicle = {
      id: 'v_no_exp',
      type: 'bike',
      name: 'NoExpiryBike',
      odometerKm: 5000,
      inspectionExpiryDate: null,
      createdAt: '2026-12-16T00:00:00Z',
      updatedAt: '2026-12-16T00:00:00Z',
    };
    expect(buildInspectionReminders([bikeNoExpiry], 'ko', '2026-12-16')).toHaveLength(0);

    const bikeWithExpiry: Vehicle = { ...bikeNoExpiry, inspectionExpiryDate: '2027-06-30' };
    const scheduled = buildInspectionReminders([bikeWithExpiry], 'ko', '2026-12-16');
    expect(scheduled).toHaveLength(2);

    // Individual reminder cancellation removes only the cancelled reminder
    const afterCancel = buildInspectionReminders(
      [bikeWithExpiry],
      'ko',
      '2026-12-16',
      [scheduled[0].id],
    );
    expect(afterCancel).toHaveLength(1);
    expect(afterCancel[0].id).toBe(scheduled[1].id);
  });

  it('P0-3: Deadline-only inspection item NEVER outputs % gauge; consumable % caps at 100%', () => {
    const inspectionItem: MaintenanceItem = {
      id: 'insp_1',
      vehicleId: 'v1',
      presetId: 'bike_inspection',
      name: '책임·종합보험 / 이륜차 검사',
      icon: 'shield-check',
      intervalKm: null,
      intervalMonths: 24,
      lastReplacedKm: null,
      lastReplacedDate: null,
      dueDateOverride: '2027-12-16',
      isInspection: true,
      sortOrder: 5,
    };
    const evInsp = evaluateMaintenanceItem(inspectionItem, 10000, '2026-12-16');
    expect(evInsp.isDeadlineOnly).toBe(true);
    expect(evInsp.progressPercent).toBeNull();
    expect(evInsp.displayPercent).toBeNull();
    expect(evInsp.daysRemaining).toBe(365);
    expect(evInsp.status).toBe('normal');

    const overdueChain: MaintenanceItem = {
      id: 'chain_1',
      vehicleId: 'v1',
      presetId: 'bike_chain_lube',
      name: '체인 청소·급유',
      icon: 'link',
      intervalKm: 500,
      intervalMonths: null,
      lastReplacedKm: 10000,
      lastReplacedDate: '2026-01-01',
      dueDateOverride: null,
      isInspection: false,
      sortOrder: 1,
    };
    const evChain = evaluateMaintenanceItem(overdueChain, 12400, '2026-12-16');
    expect(evChain.status).toBe('overdue');
    expect(evChain.displayPercent).toBe(100); // Capped cleanly (never 480%)
    expect(evChain.remainingKm).toBe(-1900);
  });

  it('P0-4: Maintenance completion captures custom date, km, cost, memo & localized preset metadata', () => {
    const item: MaintenanceItem = {
      id: 'oil_1',
      vehicleId: 'v1',
      presetId: 'bike_engine_oil',
      name: 'エンジンオイル',
      icon: 'droplet',
      intervalKm: 3000,
      intervalMonths: 6,
      lastReplacedKm: null,
      lastReplacedDate: null,
      dueDateOverride: null,
      isInspection: false,
      sortOrder: 0,
    };
    const { updatedItem, log } = completeMaintenanceReplacement(item, 10500, '2026-12-15', {
      cost: 65000,
      currency: 'KRW',
      memo: 'Motul 7100',
    });
    expect(updatedItem.configuredByUser).toBe(true);
    expect(updatedItem.lastReplacedKm).toBe(10500);
    expect(log.cost).toBe(65000);
    expect(log.currency).toBe('KRW');
    expect(log.memo).toBe('Motul 7100');
    // P1: Dynamic localization of history log item name across language switch!
    expect(resolveMaintenanceLogName(log, [updatedItem], 'ko')).toBe('엔진오일');
    expect(resolveMaintenanceLogName(log, [updatedItem], 'ja')).toBe('エンジンオイル');
    expect(resolveMaintenanceLogName(log, [updatedItem], 'en')).toBe('Engine Oil');
  });

  it('P0-5: Fuel integrity check detects odometer decrease, recalculation impact, duplicates, and future dates', () => {
    const existing: FuelLog[] = [
      {
        id: 'f1',
        vehicleId: 'v1',
        date: '2026-12-10',
        volumeL: 10,
        unitPrice: 1700,
        totalCost: 17000,
        odometerKm: 10000,
        isFull: true,
        createdAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'f2',
        vehicleId: 'v1',
        date: '2026-12-15',
        volumeL: 10,
        unitPrice: 1700,
        totalCost: 17000,
        odometerKm: 10300,
        isFull: true,
        createdAt: '2026-12-15T00:00:00Z',
      },
    ];

    const backward = checkFuelSubmissionIntegrity(
      existing,
      { date: '2026-12-16', odometerKm: 10200 },
      10300,
      '2026-12-16',
    );
    expect(backward.isOdometerDecrease).toBe(true);
    expect(backward.willRecalculateExisting).toBe(true);
    expect(backward.isDuplicateOdometer).toBe(false);
    expect(backward.isFutureDate).toBe(false);

    const dupAndFuture = checkFuelSubmissionIntegrity(
      existing,
      { date: '2027-01-01', odometerKm: 10300 },
      10300,
      '2026-12-16',
    );
    expect(dupAndFuture.isFutureDate).toBe(true);
    expect(dupAndFuture.isDuplicateOdometer).toBe(true);
  });

  it('P0-6 & Migration: Legacy v1 data migrates cleanly without data loss and updates localized preset names', () => {
    const migrated = migrateSnapshotData({
      vehicles: [
        {
          id: 'v_legacy',
          type: 'car',
          name: 'Legacy Car',
          odometerKm: 50000,
          inspectionExpiryDate: '' as unknown as string,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      maintenanceItems: [
        {
          id: 'm_legacy',
          vehicleId: 'v_legacy',
          presetId: 'car_inspection',
          name: '차검 · 車検 (정기검사)',
          icon: 'shield-check',
          intervalKm: null,
          intervalMonths: 24,
          lastReplacedKm: 50000,
          lastReplacedDate: '2026-01-01',
          dueDateOverride: '2027-01-01',
          isInspection: true,
          sortOrder: 4,
        },
      ],
      maintenanceLogs: [
        {
          id: 'l_legacy',
          vehicleId: 'v_legacy',
          itemId: 'm_legacy',
          itemName: '車検（定期検査）',
          replacedKm: 50000,
          replacedDate: '2026-01-01',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    expect(migrated.vehicles[0].inspectionExpiryDate).toBeNull();
    expect(migrated.maintenanceItems[0].nameLocalized?.ko).toBe('자동차 정기검사');
    expect(
      resolveMaintenanceLogName(migrated.maintenanceLogs[0], migrated.maintenanceItems, 'ko'),
    ).toBe('자동차 정기검사');
  });

  it('P0-7: Interstitial ads NEVER trigger after fuel_save, maintenance_complete, or vehicle_save (even with 0 cooldown)', () => {
    const freshAdState: AdState = {
      interstitialDate: '2026-12-16',
      interstitialCountToday: 0,
      lastInterstitialAt: null,
      extraVehiclesUnlocked: false,
      monthlyChartUnlocked: false,
    };
    const ctx = { totalRecords: 5, tabTransitions: 10 };

    expect(canShowInterstitialOnEvent('fuel_save', freshAdState, ctx)).toBe(false);
    expect(canShowInterstitialOnEvent('maintenance_complete', freshAdState, ctx)).toBe(false);
    expect(canShowInterstitialOnEvent('vehicle_save', freshAdState, ctx)).toBe(false);
    // Allowed ONLY on natural tab transition once thresholds met
    expect(canShowInterstitialOnEvent('tab_transition', freshAdState, ctx)).toBe(true);
    expect(
      canShowInterstitialOnEvent('tab_transition', freshAdState, { totalRecords: 1, tabTransitions: 2 }),
    ).toBe(false);
  });
});
