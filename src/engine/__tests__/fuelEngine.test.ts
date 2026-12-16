import { describe, expect, it } from 'vitest';
import { buildMonthlySpendSeries, calculateFuelSummary } from '../fuelEngine';
import type { FuelLog, MaintenanceLog } from '../../types/models';

const makeFuel = (
  id: string,
  odometerKm: number,
  volumeL: number,
  isFull: boolean,
  date = '2026-12-01',
  unitPrice = 1650,
): FuelLog => ({
  id,
  vehicleId: 'veh_1',
  date,
  volumeL,
  unitPrice,
  totalCost: Math.round(volumeL * unitPrice),
  odometerKm,
  isFull,
  createdAt: `${date}T10:00:00Z`,
});

describe('Fuel Engine: Partial + Full Mixed Real-World Fuel Economy (10 Cases)', () => {
  it('Case 1: Empty fuel log list returns null efficiency metrics cleanly', () => {
    const res = calculateFuelSummary([]);
    expect(res.entries).toHaveLength(0);
    expect(res.latestKmPerL).toBeNull();
    expect(res.averageKmPerL).toBeNull();
    expect(res.totalVolumeL).toBe(0);
    expect(res.totalSpend).toBe(0);
  });

  it('Case 2: Single Full tank establishes baseline without efficiency value', () => {
    const res = calculateFuelSummary([makeFuel('f1', 10000, 12, true, '2026-12-01')]);
    expect(res.entries[0].status).toBe('baseline');
    expect(res.entries[0].kmPerLiter).toBeNull();
    expect(res.latestKmPerL).toBeNull();
    expect(res.totalVolumeL).toBe(12);
  });

  it('Case 3: Direct Full -> Full computes exact km/L', () => {
    const res = calculateFuelSummary([
      makeFuel('f1', 10000, 10, true, '2026-12-01'),
      makeFuel('f2', 10250, 10, true, '2026-12-05'),
    ]);
    expect(res.entries[1].status).toBe('calculated');
    expect(res.entries[1].kmPerLiter).toBe(25);
    expect(res.entries[1].mergedPartialCount).toBe(0);
    expect(res.latestKmPerL).toBe(25);
    expect(res.averageKmPerL).toBe(25);
  });

  it('Case 4: Full -> 1 Partial -> Full merges partial volume accurately', () => {
    // 10000 (Full) -> 10120 (+5L Partial) -> 10300 (+7L Full) => 300km / (5+7)L = 25.00 km/L
    const res = calculateFuelSummary([
      makeFuel('f1', 10000, 11, true, '2026-12-01'),
      makeFuel('f2', 10120, 5, false, '2026-12-03'),
      makeFuel('f3', 10300, 7, true, '2026-12-06'),
    ]);
    expect(res.entries[1].status).toBe('partial_accumulating');
    expect(res.entries[1].kmPerLiter).toBeNull();
    expect(res.entries[2].status).toBe('calculated');
    expect(res.entries[2].segmentDistanceKm).toBe(300);
    expect(res.entries[2].segmentVolumeL).toBe(12);
    expect(res.entries[2].mergedPartialCount).toBe(1);
    expect(res.entries[2].kmPerLiter).toBe(25);
    expect(res.pendingPartialCount).toBe(0);
  });

  it('Case 5: Full -> 3 consecutive Partials -> Full merges all 3 partial fills accurately', () => {
    // 20000 (Full) -> +4L -> +3.5L -> +4.5L -> 20480 (+8L Full) => 480km / 20L = 24.00 km/L
    const res = calculateFuelSummary([
      makeFuel('f1', 20000, 12, true, '2026-12-01'),
      makeFuel('f2', 20100, 4, false, '2026-12-02'),
      makeFuel('f3', 20210, 3.5, false, '2026-12-04'),
      makeFuel('f4', 20350, 4.5, false, '2026-12-07'),
      makeFuel('f5', 20480, 8, true, '2026-12-10'),
    ]);
    const finalEntry = res.entries[4];
    expect(finalEntry.mergedPartialCount).toBe(3);
    expect(finalEntry.segmentDistanceKm).toBe(480);
    expect(finalEntry.segmentVolumeL).toBe(20);
    expect(finalEntry.kmPerLiter).toBe(24);
    expect(res.latestKmPerL).toBe(24);
  });

  it('Case 6: Leading Partials BEFORE first Full tank do NOT corrupt the first Full->Full calculation', () => {
    // Leading partial at 9900 (+6L) ignored for segment math; baseline starts at 10000 (Full); next full 10200 (+10L) => 20.00 km/L
    const res = calculateFuelSummary([
      makeFuel('p0', 9900, 6, false, '2026-11-28'),
      makeFuel('f1', 10000, 10, true, '2026-12-01'),
      makeFuel('f2', 10200, 10, true, '2026-12-05'),
    ]);
    expect(res.entries[0].status).toBe('partial_accumulating');
    expect(res.entries[1].status).toBe('baseline');
    expect(res.entries[2].kmPerLiter).toBe(20);
    expect(res.entries[2].mergedPartialCount).toBe(0);
    expect(res.totalVolumeL).toBe(26); // Total volume still counts all refuels
  });

  it('Case 7: Trailing unclosed Partials report pendingPartialCount and pendingPartialVolumeL', () => {
    const res = calculateFuelSummary([
      makeFuel('f1', 10000, 10, true, '2026-12-01'),
      makeFuel('f2', 10200, 10, true, '2026-12-05'),
      makeFuel('p1', 10290, 4.2, false, '2026-12-07'),
      makeFuel('p2', 10370, 3.8, false, '2026-12-09'),
    ]);
    expect(res.latestKmPerL).toBe(20);
    expect(res.pendingPartialCount).toBe(2);
    expect(res.pendingPartialVolumeL).toBe(8);
  });

  it('Case 8: Unordered input logs are sorted chronologically by odometer before computing', () => {
    // Passed in scrambled order
    const res = calculateFuelSummary([
      makeFuel('f3', 10360, 8, true, '2026-12-08'),
      makeFuel('f1', 10000, 10, true, '2026-12-01'),
      makeFuel('f2', 10180, 4, false, '2026-12-04'),
    ]);
    // 360km / (4+8)L = 30.00 km/L
    expect(res.entries[2].log.id).toBe('f3');
    expect(res.entries[2].kmPerLiter).toBe(30);
    expect(res.latestKmPerL).toBe(30);
  });

  it('Case 9: Duplicate odometer or zero volume safely yields invalid_odometer without NaN/Infinity', () => {
    const res = calculateFuelSummary([
      makeFuel('f1', 10000, 10, true, '2026-12-01'),
      makeFuel('f2', 10000, 5, true, '2026-12-02'), // 0 distance
      makeFuel('f3', 10200, 0, true, '2026-12-05'), // 0 volume
    ]);
    expect(res.entries[1].status).toBe('invalid_odometer');
    expect(res.entries[1].kmPerLiter).toBeNull();
    expect(res.entries[2].status).toBe('invalid_odometer');
    expect(res.entries[2].kmPerLiter).toBeNull();
    expect(res.averageKmPerL).toBeNull();
  });

  it('Case 10: Weighted overall average across multiple mixed segments & monthly spend chart series', () => {
    // Seg 1: 10000 -> 10200 (+10L Full) = 20.00 km/L
    // Seg 2: 10200 -> 10350 (+5L Partial) -> 10650 (+10L Full) => 450km / 15L = 30.00 km/L
    // True weighted avg = (200 + 450) / (10 + 15) = 650 / 25 = 26.00 km/L (NOT simple avg 25.00!)
    const fuelLogs = [
      makeFuel('f1', 10000, 10, true, '2026-11-05', 1600),
      makeFuel('f2', 10200, 10, true, '2026-11-20', 1600),
      makeFuel('f3', 10350, 5, false, '2026-12-03', 1700),
      makeFuel('f4', 10650, 10, true, '2026-12-12', 1700),
    ];
    const res = calculateFuelSummary(fuelLogs);
    expect(res.bestKmPerL).toBe(30);
    expect(res.worstKmPerL).toBe(20);
    expect(res.latestKmPerL).toBe(30);
    expect(res.averageKmPerL).toBe(26);
    expect(res.totalTrackedDistanceKm).toBe(650);
    // Weighted avg price/L: (10*1600 + 10*1600 + 5*1700 + 10*1700) / 35L = 57500 / 35 = 1642.86
    expect(res.averageUnitPrice).toBe(1642.86);

    const mLogs: MaintenanceLog[] = [
      {
        id: 'm1',
        vehicleId: 'veh_1',
        itemId: 'oil',
        itemName: '엔진오일',
        replacedKm: 10300,
        replacedDate: '2026-12-05',
        cost: 45000,
        createdAt: '2026-12-05T10:00:00Z',
      },
    ];
    const series = buildMonthlySpendSeries(fuelLogs, mLogs);
    expect(series).toHaveLength(2);
    expect(series[0].month).toBe('2026-11');
    expect(series[0].fuelSpend).toBe(32000);
    expect(series[1].month).toBe('2026-12');
    expect(series[1].fuelSpend).toBe(25500);
    expect(series[1].maintenanceSpend).toBe(45000);
    expect(series[1].totalSpend).toBe(70500);
  });
});
