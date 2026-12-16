import { describe, expect, it } from 'vitest';
import {
  addMonthsIsoDate,
  buildPresetItemsForVehicle,
  completeMaintenanceReplacement,
  diffDaysIso,
  evaluateMaintenanceItem,
} from '../maintenanceEngine';
import type { MaintenanceItem, Vehicle } from '../../types/models';

const baseItem = (overrides: Partial<MaintenanceItem>): MaintenanceItem => ({
  id: 'item_1',
  vehicleId: 'veh_1',
  presetId: 'bike_engine_oil',
  name: '엔진오일',
  icon: 'droplet',
  intervalKm: 3000,
  intervalMonths: 6,
  lastReplacedKm: 10000,
  lastReplacedDate: '2026-01-01',
  dueDateOverride: null,
  isInspection: false,
  sortOrder: 0,
  ...overrides,
});

describe('Maintenance Engine: D-Day & Remaining Distance Calculations (10 Cases)', () => {
  it('Case 1: Normal status (<80%) for distance-only item (Chain Lube 500km)', () => {
    const item = baseItem({
      id: 'chain_lube',
      intervalKm: 500,
      intervalMonths: null,
      lastReplacedKm: 10000,
    });
    const res = evaluateMaintenanceItem(item, 10200, '2026-02-01');
    expect(res.status).toBe('normal');
    expect(res.remainingKm).toBe(300);
    expect(res.rawPercent).toBe(40);
    expect(res.progressPercent).toBe(40);
    expect(res.daysRemaining).toBeNull();
    expect(res.limitingFactor).toBe('km');
  });

  it('Case 2: Exact 80% warning threshold triggers warning (orange) status', () => {
    const item = baseItem({
      intervalKm: 3000,
      intervalMonths: null,
      lastReplacedKm: 10000,
    });
    const res = evaluateMaintenanceItem(item, 12400, '2026-02-01');
    expect(res.usageRatio).toBeCloseTo(0.8, 5);
    expect(res.status).toBe('warning');
    expect(res.remainingKm).toBe(600);
    expect(res.rawPercent).toBe(80);
  });

  it('Case 3: Distance overdue (>=100%) triggers overdue (red) status with negative remainingKm', () => {
    const item = baseItem({
      intervalKm: 3000,
      intervalMonths: null,
      lastReplacedKm: 10000,
    });
    const res = evaluateMaintenanceItem(item, 13450, '2026-02-01');
    expect(res.status).toBe('overdue');
    expect(res.remainingKm).toBe(-450);
    expect(res.rawPercent).toBe(115);
    expect(res.progressPercent).toBe(100);
  });

  it('Case 4: Time-only item calculates accurate D-Day and normal status (Car Battery 36 months)', () => {
    const item = baseItem({
      intervalKm: null,
      intervalMonths: 36,
      lastReplacedDate: '2026-01-01',
    });
    const res = evaluateMaintenanceItem(item, 20000, '2026-07-01');
    expect(res.dueDate).toBe('2029-01-01');
    expect(res.daysRemaining).toBe(diffDaysIso('2026-07-01', '2029-01-01'));
    expect(res.status).toBe('normal');
    expect(res.remainingKm).toBeNull();
    expect(res.limitingFactor).toBe('time');
  });

  it('Case 5: Hybrid item (km + months) picks time when time ratio is higher than distance ratio', () => {
    const item = baseItem({
      intervalKm: 5000,
      intervalMonths: 6,
      lastReplacedKm: 10000,
      lastReplacedDate: '2026-01-01', // due 2026-07-01 (181 days)
    });
    // Only 500km driven (10%), but 160 days elapsed (~88% time -> warning!)
    const res = evaluateMaintenanceItem(item, 10500, '2026-06-10');
    expect(res.limitingFactor).toBe('time');
    expect(res.status).toBe('warning');
    expect(res.daysRemaining).toBe(21);
  });

  it('Case 6: Hybrid item (km + months) picks distance when km ratio is higher than time ratio', () => {
    const item = baseItem({
      intervalKm: 3000,
      intervalMonths: 6,
      lastReplacedKm: 10000,
      lastReplacedDate: '2026-01-01',
    });
    // Only 15 days elapsed (~8%), but 3100km driven (~103% -> overdue!)
    const res = evaluateMaintenanceItem(item, 13100, '2026-01-16');
    expect(res.limitingFactor).toBe('km');
    expect(res.status).toBe('overdue');
    expect(res.remainingKm).toBe(-100);
  });

  it('Case 7: Explicit dueDateOverride (Shaken / Inspection expiry) calculates exact D-Day & D+overdue', () => {
    const item = baseItem({
      intervalKm: null,
      intervalMonths: 24,
      lastReplacedDate: '2025-01-01',
      dueDateOverride: '2026-12-20',
      isInspection: true,
    });
    const d4 = evaluateMaintenanceItem(item, 15000, '2026-12-16');
    expect(d4.daysRemaining).toBe(4);
    expect(d4.status).toBe('warning'); // >80% of 24-month window elapsed

    const dDay = evaluateMaintenanceItem(item, 15000, '2026-12-20');
    expect(dDay.daysRemaining).toBe(0);
    expect(dDay.status).toBe('due');

    const overdue = evaluateMaintenanceItem(item, 15000, '2026-12-25');
    expect(overdue.daysRemaining).toBe(-5);
    expect(overdue.status).toBe('overdue');
  });

  it('Case 8: Calendar-safe month addition clamps month-end dates (Jan 31 + 1mo -> Feb 28 / Leap Feb 29)', () => {
    expect(addMonthsIsoDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsIsoDate('2028-01-31', 1)).toBe('2028-02-29'); // 2028 is leap year
    expect(addMonthsIsoDate('2026-08-31', 6)).toBe('2027-02-28');
  });

  it('Case 9: Lower current odometer than lastReplacedKm safely clamps kmUsed to 0 (no negative progress)', () => {
    const item = baseItem({
      intervalKm: 3000,
      intervalMonths: null,
      lastReplacedKm: 15000,
    });
    const res = evaluateMaintenanceItem(item, 14800, '2026-02-01');
    expect(res.kmUsed).toBe(0);
    expect(res.remainingKm).toBe(3000);
    expect(res.progressPercent).toBe(0);
    expect(res.status).toBe('normal');
  });

  it('Case 10: New presets start unconfigured (P0-1) and completion resets item & builds log cleanly', () => {
    const bike: Vehicle = {
      id: 'v_bike',
      type: 'bike',
      name: 'CB400SF',
      odometerKm: 18500,
      inspectionExpiryDate: '2027-06-30',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const presets = buildPresetItemsForVehicle(bike, 'ko');
    expect(presets).toHaveLength(7); // Bike has 7 default presets (inspection & insurance separated per M-06)
    const oil = presets.find((p) => p.presetId === 'bike_engine_oil')!;
    expect(oil.intervalKm).toBe(3000);
    expect(oil.intervalMonths).toBe(6);
    expect(oil.lastReplacedKm).toBeNull();
    expect(oil.lastReplacedDate).toBeNull();
    expect(evaluateMaintenanceItem(oil, 18500, '2026-12-16').status).toBe('unconfigured');

    const { updatedItem, log } = completeMaintenanceReplacement(oil, 21500, '2027-03-01', {
      resolvedName: '엔진오일',
      cost: 45000,
      memo: '10W-40 합성유',
    });
    expect(updatedItem.lastReplacedKm).toBe(21500);
    expect(updatedItem.lastReplacedDate).toBe('2027-03-01');
    expect(log.replacedKm).toBe(21500);
    expect(log.replacedDate).toBe('2027-03-01');
    expect(log.cost).toBe(45000);
    expect(log.memo).toBe('10W-40 합성유');

    const postResetEval = evaluateMaintenanceItem(updatedItem, 21500, '2027-03-01');
    expect(postResetEval.status).toBe('normal');
    expect(postResetEval.progressPercent).toBe(0);
    expect(postResetEval.remainingKm).toBe(3000);
  });
});
