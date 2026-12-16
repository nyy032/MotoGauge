import { describe, expect, it } from 'vitest';
import {
  buildPresetItemsForVehicle,
  checkOdometerEditSafety,
  evaluateMaintenanceItem,
  migrateSnapshotData,
} from '../engine/maintenanceEngine';
import {
  calculateFuelSummary,
  checkFuelSubmissionIntegrity,
  detectFuelEconomyAnomaly,
} from '../engine/fuelEngine';
import { computeGarageCostReport } from '../engine/analyticsEngine';
import {
  buildUnifiedReminders,
  buildUpcomingSchedules,
  diagnoseReminderEligibility,
  estimateVehicleDailyPaceKm,
} from '../services/notificationService';
import {
  parseAndValidateBackupJson,
  summarizeBackupPayload,
} from '../services/backupService';
import { isWeeklyDriveAutoBackupDue } from '../services/googleDriveBackupService';
import { buildMaskedReportCsv } from '../services/exportService';
import type { FuelLog, MaintenanceItem, MaintenanceLog, Vehicle } from '../types/models';

const makeVehicle = (overrides: Partial<Vehicle>): Vehicle => ({
  id: 'veh_a',
  type: 'bike',
  name: 'CB400SF',
  odometerKm: 12000,
  inspectionExpiryDate: '2027-06-30',
  insuranceExpiryDate: '2027-03-15',
  tankCapacityL: 18,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeFuel = (overrides: Partial<FuelLog>): FuelLog => ({
  id: 'f1',
  vehicleId: 'veh_a',
  date: '2026-12-01',
  volumeL: 10,
  unitPrice: 1700,
  totalCost: 17000,
  odometerKm: 10000,
  isFull: true,
  createdAt: '2026-12-01T10:00:00Z',
  ...overrides,
});

describe('Approved Works 1–8 Comprehensive Verification Suite', () => {
  it('Work 1 (P-01): blocks cross-vehicle odometer overwrite and flags >=20% jumps', () => {
    const mismatch = checkOdometerEditSafety('veh_a', 'veh_b', 2900, 12000);
    expect(mismatch.allowed).toBe(false);
    expect(mismatch.reason).toBe('vehicle_mismatch');

    const largeJump = checkOdometerEditSafety('veh_b', 'veh_b', 2900, 12000);
    expect(largeJump.allowed).toBe(true);
    expect(largeJump.isLargeDelta).toBe(true);
    expect(largeJump.deltaPercent).toBeGreaterThanOrEqual(20);

    const normalAdvance = checkOdometerEditSafety('veh_b', 'veh_b', 2900, 3100);
    expect(normalAdvance.allowed).toBe(true);
    expect(normalAdvance.isLargeDelta).toBe(false);
    expect(normalAdvance.isDecrease).toBe(false);
  });

  it('Work 2 (M-01/F-A/P-03): unified reminders include overdue badges, km consumables, accurate past-expiry diagnosis, and conditional pace ETA', () => {
    const pastOnlyVehicle = makeVehicle({
      id: 'veh_past',
      inspectionExpiryDate: '2025-06-30',
      insuranceExpiryDate: null,
      odometerKm: 5000,
    });

    // P-03: Past expiry must diagnose as 'overdue_only', NOT 'none_configured'
    const diag = diagnoseReminderEligibility([pastOnlyVehicle], [], '2026-12-16');
    expect(diag.status).toBe('overdue_only');
    expect(diag.overdueCount).toBe(1);

    const chainItem: MaintenanceItem = {
      id: 'item_chain',
      vehicleId: 'veh_past',
      presetId: 'bike_chain_lube',
      name: '체인 청소·급유',
      icon: 'link',
      intervalKm: 500,
      intervalMonths: null,
      lastReplacedKm: 4700, // 200 km remaining (<= 300 km threshold!)
      lastReplacedDate: '2026-11-01',
      dueDateOverride: null,
      isInspection: false,
      sortOrder: 1,
    };

    const schedules = buildUpcomingSchedules({
      vehicles: [pastOnlyVehicle],
      maintenanceItems: [chainItem],
      fuelLogs: [makeFuel({ id: 'p1', vehicleId: 'veh_past', date: '2026-11-01', odometerKm: 4000 }), makeFuel({ id: 'p2', vehicleId: 'veh_past', date: '2026-12-16', odometerKm: 5000 })],
      maintenanceLogs: [],
      language: 'ko',
      todayIso: '2026-12-16',
    });

    expect(schedules.some((s) => s.category === 'inspection' && s.severity === 'overdue')).toBe(true);
    const chainSched = schedules.find((s) => s.key === 'item:item_chain');
    expect(chainSched).toBeDefined();
    expect(chainSched?.remainingKm).toBe(200);
    expect(chainSched?.estimatedArrivalDate).not.toBeNull();

    // Insufficient data -> pace ETA MUST be null
    expect(estimateVehicleDailyPaceKm('veh_past', [makeFuel({ vehicleId: 'veh_past' })], [])).toBeNull();

    // Snoozing hides the item from upcoming schedules
    const snoozedList = buildUpcomingSchedules({
      vehicles: [pastOnlyVehicle],
      maintenanceItems: [chainItem],
      language: 'ko',
      todayIso: '2026-12-16',
      snoozedReminders: { 'item:item_chain': '2026-12-20' },
    });
    expect(snoozedList.some((s) => s.key === 'item:item_chain')).toBe(false);

    // Unified reminders include overdue inspection item
    const unified = buildUnifiedReminders({
      vehicles: [pastOnlyVehicle],
      maintenanceItems: [chainItem],
      language: 'ko',
      todayIso: '2026-12-16',
    });
    expect(unified.some((r) => r.daysBefore < 0)).toBe(true);
  });

  it('Work 3 (P-05): counts 2+ consecutive partial fills accurately even before full baseline', () => {
    const summary = calculateFuelSummary([
      makeFuel({ id: 'f1', date: '2026-12-10', odometerKm: 1000, isFull: false, volumeL: 5 }),
      makeFuel({ id: 'f2', date: '2026-12-12', odometerKm: 1100, isFull: false, volumeL: 6 }),
    ]);
    expect(summary.trailingPartialCount).toBe(2);
    expect(summary.averageKmPerL).toBeNull();
  });

  it('Work 4 (M-03/F-C): supports edit-exclusion integrity checks and detects ±40% fuel economy anomalies', () => {
    const existing: FuelLog[] = [
      makeFuel({ id: 'f1', date: '2026-12-01', odometerKm: 1000, volumeL: 10, isFull: true }),
      makeFuel({ id: 'f2', date: '2026-12-05', odometerKm: 1200, volumeL: 10, isFull: true }), // 20 km/L
      makeFuel({ id: 'f3', date: '2026-12-10', odometerKm: 1400, volumeL: 10, isFull: true }), // 20 km/L
    ];

    // Editing f3 at same odometer should NOT self-flag duplicate odometer
    const editIntegrity = checkFuelSubmissionIntegrity(
      existing,
      { date: '2026-12-10', odometerKm: 1400 },
      1400,
      '2026-12-16',
      'f3',
    );
    expect(editIntegrity.isDuplicateOdometer).toBe(false);

    // Outlier candidate: 1400 -> 1800 (400 km) on 10 L = 40 km/L (+100% vs 20 km/L avg!)
    const outlier = detectFuelEconomyAnomaly(existing, {
      vehicleId: 'veh_a',
      date: '2026-12-15',
      odometerKm: 1800,
      volumeL: 10,
      unitPrice: 1700,
      totalCost: 17000,
      isFull: true,
    });
    expect(outlier.isAnomaly).toBe(true);
    expect(outlier.candidateKmPerL).toBe(40);
    expect(outlier.deviationPercent).toBe(100);

    // Normal candidate: 1400 -> 1610 (210 km) on 10 L = 21 km/L (+5%)
    const normal = detectFuelEconomyAnomaly(existing, {
      vehicleId: 'veh_a',
      date: '2026-12-15',
      odometerKm: 1610,
      volumeL: 10,
      unitPrice: 1700,
      totalCost: 17000,
      isFull: true,
    });
    expect(normal.isAnomaly).toBe(false);
  });

  it('Work 5 (M-05): remaining 0 km shows status "due" (not overdue); negative remaining shows "overdue"', () => {
    const chain: MaintenanceItem = {
      id: 'm1',
      vehicleId: 'veh_a',
      presetId: 'bike_chain_lube',
      name: '체인 청소·급유',
      icon: 'link',
      intervalKm: 500,
      intervalMonths: null,
      lastReplacedKm: 1000,
      lastReplacedDate: '2026-12-01',
      dueDateOverride: null,
      isInspection: false,
      sortOrder: 0,
    };

    const exactZero = evaluateMaintenanceItem(chain, 1500, '2026-12-16');
    expect(exactZero.remainingKm).toBe(0);
    expect(exactZero.status).toBe('due');

    const pastDue = evaluateMaintenanceItem(chain, 1501, '2026-12-16');
    expect(pastDue.remainingKm).toBe(-1);
    expect(pastDue.status).toBe('overdue');
  });

  it('Work 6 (F-D/M-07/P-02): computes full-garage spend, cost/km, period delta, TCO presence, and cruising range only with tank+economy', () => {
    const bike = makeVehicle({ id: 'v1', name: 'CB400SF', tankCapacityL: 18 });
    const car = makeVehicle({ id: 'v2', type: 'car', name: 'Avante', tankCapacityL: null });
    const fuels: FuelLog[] = [
      makeFuel({ id: 'f0', vehicleId: 'v1', date: '2026-11-10', odometerKm: 9800, volumeL: 10, totalCost: 15000, isFull: true }),
      makeFuel({ id: 'f1', vehicleId: 'v1', date: '2026-12-02', odometerKm: 10000, volumeL: 10, totalCost: 17000, isFull: true }),
      makeFuel({ id: 'f2', vehicleId: 'v1', date: '2026-12-12', odometerKm: 10200, volumeL: 10, totalCost: 18000, isFull: true }),
      makeFuel({ id: 'f3', vehicleId: 'v2', date: '2026-12-05', odometerKm: 20000, volumeL: 30, totalCost: 50000, isFull: true }),
    ];
    const maint: MaintenanceLog[] = []; // No maintenance cost recorded

    const report = computeGarageCostReport({
      vehicles: [bike, car],
      fuelLogs: fuels,
      maintenanceLogs: maint,
      period: 'this_month',
      todayIso: '2026-12-16',
    });

    expect(report.totalSpend).toBe(85000);
    expect(report.previousPeriodTotal).toBe(15000);
    expect(report.deltaPercent).toBe(467);
    expect(report.hasAnyMaintenanceCostData).toBe(false);

    const bikeRow = report.vehicleRows.find((r) => r.vehicleId === 'v1')!;
    expect(bikeRow.costPerKm).toBe(175); // 35,000 / 200 km
    expect(bikeRow.estimatedRangeKm).toBe(360); // 18 L * 20 km/L

    const carRow = report.vehicleRows.find((r) => r.vehicleId === 'v2')!;
    expect(carRow.estimatedRangeKm).toBeNull(); // No tankCapacityL -> never fabricated
    expect(carRow.hasMaintenanceCostData).toBe(false);
  });

  it('Work 7 (F-F/M-08/P-09): reads legacy schemaVersion 1 backups, summarizes backup payload, checks weekly Drive cadence, and masks CSV export', () => {
    const legacyV1Json = JSON.stringify({
      app: 'MotoGauge',
      schemaVersion: 1,
      exportedAt: '2026-12-01T09:00:00.000Z',
      vehicles: [
        {
          id: 'old_v1',
          type: 'bike',
          name: 'Legacy Bike',
          odometerKm: 5000,
          inspectionExpiryDate: '2027-01-01',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      maintenanceItems: [],
      maintenanceLogs: [],
      fuelLogs: [makeFuel({ vehicleId: 'old_v1', stationName: 'SK Gangnam' })],
      settings: {
        language: 'ko',
        languageAuto: false,
        currency: 'KRW',
        notificationsEnabled: false,
        selectedVehicleId: 'old_v1',
      },
    });

    const parsed = parseAndValidateBackupJson(legacyV1Json);
    const summary = summarizeBackupPayload(parsed, legacyV1Json);
    expect(summary.schemaVersion).toBe(1);
    expect(summary.vehicleCount).toBe(1);
    expect(summary.fuelLogCount).toBe(1);
    expect(summary.byteSize).toBeGreaterThan(100);

    expect(isWeeklyDriveAutoBackupDue(null, Date.parse('2026-12-16T00:00:00Z'))).toBe(true);
    expect(isWeeklyDriveAutoBackupDue('2026-12-14T00:00:00Z', Date.parse('2026-12-16T00:00:00Z'))).toBe(false);
    expect(isWeeklyDriveAutoBackupDue('2026-12-01T00:00:00Z', Date.parse('2026-12-16T00:00:00Z'))).toBe(true);

    const maskedCsv = buildMaskedReportCsv({
      vehicles: parsed.vehicles,
      fuelLogs: parsed.fuelLogs,
      maintenanceLogs: [],
      currency: 'KRW',
      unitSystem: 'metric',
      mask: { maskVehicleName: true, maskStationLocation: true, maskAmounts: true },
    });
    expect(maskedCsv).toContain('Vehicle #1');
    expect(maskedCsv).not.toContain('Legacy Bike');
    expect(maskedCsv).not.toContain('SK Gangnam');
    expect(maskedCsv).not.toContain('17000');
  });

  it('Work 8 (M-06): separates inspection & insurance expiry dates cleanly and migrates legacy vehicle without fabricating insurance date', () => {
    const legacyVeh: Vehicle = {
      id: 'v_mig',
      type: 'bike',
      name: 'Old R3',
      odometerKm: 3000,
      inspectionExpiryDate: '2027-05-01',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const migrated = migrateSnapshotData({
      vehicles: [legacyVeh],
      maintenanceItems: [],
      maintenanceLogs: [],
    });
    expect(migrated.vehicles[0].inspectionExpiryDate).toBe('2027-05-01');
    expect(migrated.vehicles[0].insuranceExpiryDate).toBeNull();

    const newVeh = makeVehicle({
      id: 'v_new',
      inspectionExpiryDate: '2028-06-30',
      insuranceExpiryDate: '2027-02-15',
    });
    const presets = buildPresetItemsForVehicle(newVeh, 'ko');
    const insp = presets.find((p) => p.deadlineKind === 'inspection');
    const ins = presets.find((p) => p.deadlineKind === 'insurance');
    expect(insp?.dueDateOverride).toBe('2028-06-30');
    expect(ins?.dueDateOverride).toBe('2027-02-15');
  });
});
