import { describe, expect, it } from 'vitest';
import { buildMonthlySpendSeries, checkFuelSubmissionIntegrity } from '../engine/fuelEngine';
import { createTourLogEntry, resolveMaintenanceLogName } from '../engine/maintenanceEngine';
import {
  fromDisplayDistance,
  fromDisplayUnitPrice,
  fromDisplayVolume,
  getUnitLabels,
  toDisplayDistance,
  toDisplayEconomy,
  toDisplayUnitPrice,
  toDisplayVolume,
} from '../utils/unitUtils';
import koLocale from '../i18n/locales/ko.json';
import jaLocale from '../i18n/locales/ja.json';
import enLocale from '../i18n/locales/en.json';
import type { FuelLog } from '../types/models';

const makeFuelLog = (date: string, odometerKm: number): FuelLog => ({
  id: `f_${date}_${odometerKm}`,
  vehicleId: 'v1',
  date,
  odometerKm,
  volumeL: 10,
  unitPrice: 1700,
  totalCost: 17000,
  isFull: true,
  createdAt: `${date}T10:00:00Z`,
});

describe('MotoGauge v3 QA Polish & New Feature Tests', () => {
  it('V3-1: detects earlier date with higher odometer contradiction', () => {
    const existing = [makeFuelLog('2026-12-16', 4000)];
    const check = checkFuelSubmissionIntegrity(
      existing,
      { date: '2026-12-15', odometerKm: 4200 },
      4000,
      '2026-12-16',
    );
    expect(check.hasDateOdometerContradiction).toBe(true);
    expect(check.conflictLogDate).toBe('2026-12-16');
    expect(check.conflictLogOdometerKm).toBe(4000);
  });

  it('V3-1: detects later date with lower odometer contradiction and passes normal chronological order', () => {
    const existing = [makeFuelLog('2026-12-10', 3500)];
    const bad = checkFuelSubmissionIntegrity(
      existing,
      { date: '2026-12-15', odometerKm: 3200 },
      3500,
      '2026-12-16',
    );
    expect(bad.hasDateOdometerContradiction).toBe(true);

    const good = checkFuelSubmissionIntegrity(
      existing,
      { date: '2026-12-15', odometerKm: 3900 },
      3500,
      '2026-12-16',
    );
    expect(good.hasDateOdometerContradiction).toBe(false);
  });

  it('N6: metric unit utils are identity and imperial unit utils convert km/L <-> mi/gal/MPG accurately', () => {
    expect(getUnitLabels('metric')).toEqual({ dist: 'km', vol: 'L', econ: 'km/L' });
    expect(getUnitLabels('imperial')).toEqual({ dist: 'mi', vol: 'gal', econ: 'MPG' });

    // Metric zero-drift identity
    expect(toDisplayDistance(4000, 'metric')).toBe(4000);
    expect(fromDisplayDistance(4000, 'metric')).toBe(4000);
    expect(toDisplayVolume(10.5, 'metric')).toBe(10.5);
    expect(toDisplayEconomy(20, 'metric')).toBe(20);

    // Imperial conversions (100 km ~= 62.1 mi, 10 L ~= 2.64 gal, 20 km/L ~= 47.04 MPG)
    expect(toDisplayDistance(100, 'imperial')).toBeCloseTo(62.1, 1);
    expect(toDisplayDistance(fromDisplayDistance(10000, 'imperial'), 'imperial')).toBe(10000);
    expect(toDisplayVolume(10, 'imperial')).toBeCloseTo(2.64, 2);
    expect(toDisplayVolume(fromDisplayVolume(3.5, 'imperial'), 'imperial')).toBeCloseTo(3.5, 2);
    expect(toDisplayEconomy(20, 'imperial')).toBeCloseTo(47.04, 2);
    expect(toDisplayUnitPrice(fromDisplayUnitPrice(3.85, 'imperial'), 'imperial')).toBeCloseTo(3.85, 2);
  });

  it('Touring log entry localizes dynamically in ko/ja/en and does not pollute monthly maintenance spend', () => {
    const tour = createTourLogEntry({
      vehicleId: 'v1',
      odometerKm: 4150,
      tripDistanceKm: 150,
      date: '2026-12-16',
      memo: '양평 라이딩',
      language: 'ko',
    });

    expect(tour.entryType).toBe('tour');
    expect(tour.tripDistanceKm).toBe(150);
    expect(resolveMaintenanceLogName(tour, [], 'ko')).toBe('투어링 기록');
    expect(resolveMaintenanceLogName(tour, [], 'ja')).toBe('ツーリング記録');
    expect(resolveMaintenanceLogName(tour, [], 'en')).toBe('Touring Log');

    const monthly = buildMonthlySpendSeries([], [{ ...tour, cost: 99999 }]);
    expect(monthly).toHaveLength(0);
  });

  it('V3-2 / V3-3 / Muse #2: zero Korean leakage in en/ja locales, no 만땅 in ko, localized calendar aria-label', () => {
    const koreanRegex = /[\uAC00-\uD7A3]/;
    expect(koreanRegex.test(JSON.stringify(enLocale))).toBe(false);
    expect(koreanRegex.test(JSON.stringify(jaLocale))).toBe(false);

    expect(koLocale.fuel.fullTankToggle).toBe('가득 주유');
    expect(JSON.stringify(koLocale)).not.toContain('만땅');

    expect(koLocale.common.openCalendar).toBe('달력 열기');
    expect(jaLocale.common.openCalendar).toBe('カレンダーを開く');
    expect(enLocale.common.openCalendar).toBe('Open calendar');
  });
});
