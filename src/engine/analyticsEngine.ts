import type { FuelLog, MaintenanceLog, Vehicle } from '../types/models';
import { calculateFuelSummary } from './fuelEngine';
import { addMonthsIsoDate, getTodayIsoDate } from './maintenanceEngine';

export type StatsPeriod = 'this_month' | 'last_3_months' | 'this_year' | 'all';

export interface VehicleCostStats {
  vehicleId: string;
  vehicleName: string;
  vehicleType: Vehicle['type'];
  fuelSpend: number;
  maintenanceSpend: number;
  totalSpend: number;
  /** True only if at least one maintenance log with cost > 0 exists in period (prevents 0-TCO illusion). */
  hasMaintenanceCostData: boolean;
  /** True if vehicle has any maintenance logs at all across history. */
  hasAnyMaintenanceLogs: boolean;
  periodDistanceKm: number;
  costPerKm: number | null;
  averageKmPerL: number | null;
  latestKmPerL: number | null;
  /** Estimated cruising range (tankCapacityL * kmPerL) ONLY when both values exist. */
  estimatedRangeKm: number | null;
  tankCapacityL: number | null;
  fuelLogCount: number;
}

export interface MonthlyUnitPricePoint {
  month: string;
  avgUnitPrice: number;
}

export interface MonthlyDistancePoint {
  month: string;
  distanceKm: number;
}

export interface GarageCostReport {
  period: StatsPeriod;
  thisMonthTotal: number;
  thisYearTotal: number;
  totalFuelSpend: number;
  totalMaintenanceSpend: number;
  totalSpend: number;
  hasAnyMaintenanceCostData: boolean;
  previousPeriodTotal: number | null;
  deltaPercent: number | null;
  vehicleRows: VehicleCostStats[];
  unitPriceTrend: MonthlyUnitPricePoint[];
  monthlyDistanceSeries: MonthlyDistancePoint[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getPeriodRange(
  period: StatsPeriod,
  todayIso: string,
): { start: string | null; end: string; prevStart: string | null; prevEnd: string | null } {
  const year = todayIso.slice(0, 4);
  const monthStart = `${todayIso.slice(0, 7)}-01`;

  if (period === 'this_month') {
    const prevMonthStart = addMonthsIsoDate(monthStart, -1);
    return {
      start: monthStart,
      end: todayIso,
      prevStart: prevMonthStart,
      prevEnd: monthStart,
    };
  }
  if (period === 'last_3_months') {
    const start = addMonthsIsoDate(monthStart, -2);
    const prevStart = addMonthsIsoDate(start, -3);
    return {
      start,
      end: todayIso,
      prevStart,
      prevEnd: start,
    };
  }
  if (period === 'this_year') {
    const start = `${year}-01-01`;
    const prevYear = String(Number(year) - 1);
    return {
      start,
      end: todayIso,
      prevStart: `${prevYear}-01-01`,
      prevEnd: start,
    };
  }
  return { start: null, end: '9999-12-31', prevStart: null, prevEnd: null };
}

function inRange(date: string, start: string | null, endExclusiveOrInclusive: string, endExclusive = false): boolean {
  if (start && date < start) return false;
  return endExclusive ? date < endExclusiveOrInclusive : date <= endExclusiveOrInclusive;
}

function computeDistanceInLogs(fuelLogs: FuelLog[], maintenanceLogs: MaintenanceLog[]): number {
  const odos: number[] = [];
  let tourTripSum = 0;

  for (const f of fuelLogs) {
    if (f.odometerKm >= 0) odos.push(f.odometerKm);
  }
  for (const m of maintenanceLogs) {
    if (m.replacedKm >= 0) odos.push(m.replacedKm);
    if (m.entryType === 'tour' && m.tripDistanceKm && m.tripDistanceKm > 0) {
      tourTripSum += m.tripDistanceKm;
    }
  }

  if (odos.length >= 2) {
    const span = Math.max(...odos) - Math.min(...odos);
    if (span > 0) return round2(span);
  }
  return round2(tourTripSum);
}

/**
 * Work 6 (F-D / M-07 / P-02):
 * Computes full-garage cost summary, per-vehicle cost/km, period comparisons,
 * cruising range estimate (only when tankCapacityL + km/L exist), and detailed trends.
 */
export function computeGarageCostReport(params: {
  vehicles: Vehicle[];
  fuelLogs: FuelLog[];
  maintenanceLogs: MaintenanceLog[];
  period: StatsPeriod;
  todayIso?: string;
}): GarageCostReport {
  const todayIso = params.todayIso ?? getTodayIsoDate();
  const thisMonthPrefix = todayIso.slice(0, 7);
  const thisYearPrefix = todayIso.slice(0, 4);
  const range = getPeriodRange(params.period, todayIso);

  let thisMonthTotal = 0;
  let thisYearTotal = 0;
  for (const f of params.fuelLogs) {
    const cost = Math.max(0, Number(f.totalCost) || 0);
    if (f.date.startsWith(thisMonthPrefix)) thisMonthTotal += cost;
    if (f.date.startsWith(thisYearPrefix)) thisYearTotal += cost;
  }
  for (const m of params.maintenanceLogs) {
    if (m.entryType === 'tour' || !m.cost) continue;
    const cost = Math.max(0, Number(m.cost) || 0);
    if (m.replacedDate.startsWith(thisMonthPrefix)) thisMonthTotal += cost;
    if (m.replacedDate.startsWith(thisYearPrefix)) thisYearTotal += cost;
  }

  let previousPeriodTotal: number | null = null;
  if (range.prevStart && range.prevEnd) {
    let prevSum = 0;
    for (const f of params.fuelLogs) {
      if (inRange(f.date, range.prevStart, range.prevEnd, true)) {
        prevSum += Math.max(0, Number(f.totalCost) || 0);
      }
    }
    for (const m of params.maintenanceLogs) {
      if (m.entryType === 'tour' || !m.cost) continue;
      if (inRange(m.replacedDate, range.prevStart, range.prevEnd, true)) {
        prevSum += Math.max(0, Number(m.cost) || 0);
      }
    }
    previousPeriodTotal = round2(prevSum);
  }

  let totalFuelSpend = 0;
  let totalMaintenanceSpend = 0;
  let hasAnyMaintenanceCostData = false;

  const vehicleRows: VehicleCostStats[] = params.vehicles.map((v) => {
    const vFuelAll = params.fuelLogs.filter((f) => f.vehicleId === v.id);
    const vMaintAll = params.maintenanceLogs.filter((m) => m.vehicleId === v.id);

    const vFuelPeriod = vFuelAll.filter((f) => inRange(f.date, range.start, range.end));
    const vMaintPeriod = vMaintAll.filter((m) => inRange(m.replacedDate, range.start, range.end));

    const fuelSpend = round2(
      vFuelPeriod.reduce((acc, f) => acc + Math.max(0, Number(f.totalCost) || 0), 0),
    );
    const paidMaint = vMaintPeriod.filter((m) => m.entryType !== 'tour' && (m.cost ?? 0) > 0);
    const maintenanceSpend = round2(
      paidMaint.reduce((acc, m) => acc + Math.max(0, Number(m.cost) || 0), 0),
    );
    const hasMaintenanceCostData = paidMaint.length > 0;
    if (hasMaintenanceCostData) hasAnyMaintenanceCostData = true;

    const totalSpend = round2(fuelSpend + maintenanceSpend);
    totalFuelSpend = round2(totalFuelSpend + fuelSpend);
    totalMaintenanceSpend = round2(totalMaintenanceSpend + maintenanceSpend);

    const periodDistanceKm = computeDistanceInLogs(vFuelPeriod, vMaintPeriod);
    const costPerKm = periodDistanceKm > 0 && totalSpend > 0 ? round2(totalSpend / periodDistanceKm) : null;

    const fuelSummary = calculateFuelSummary(vFuelAll);
    const effectiveEcon = fuelSummary.latestKmPerL ?? fuelSummary.averageKmPerL;
    const tankCap = v.tankCapacityL && v.tankCapacityL > 0 ? v.tankCapacityL : null;
    const estimatedRangeKm =
      tankCap !== null && effectiveEcon !== null && effectiveEcon > 0
        ? Math.round(tankCap * effectiveEcon)
        : null;

    return {
      vehicleId: v.id,
      vehicleName: v.name,
      vehicleType: v.type,
      fuelSpend,
      maintenanceSpend,
      totalSpend,
      hasMaintenanceCostData,
      hasAnyMaintenanceLogs: vMaintAll.some((m) => m.entryType !== 'tour'),
      periodDistanceKm,
      costPerKm,
      averageKmPerL: fuelSummary.averageKmPerL,
      latestKmPerL: fuelSummary.latestKmPerL,
      estimatedRangeKm,
      tankCapacityL: tankCap,
      fuelLogCount: vFuelPeriod.length,
    };
  });

  const totalSpend = round2(totalFuelSpend + totalMaintenanceSpend);
  const deltaPercent =
    previousPeriodTotal !== null && previousPeriodTotal > 0
      ? Math.round(((totalSpend - previousPeriodTotal) / previousPeriodTotal) * 100)
      : null;

  // Detailed series: monthly average unit price per L
  const priceByMonth = new Map<string, { spend: number; vol: number }>();
  for (const f of params.fuelLogs) {
    if (!f.date || f.volumeL <= 0) continue;
    const spend = f.totalCost > 0 ? f.totalCost : f.unitPrice > 0 ? f.unitPrice * f.volumeL : 0;
    if (spend <= 0) continue;
    const month = f.date.slice(0, 7);
    const cur = priceByMonth.get(month) ?? { spend: 0, vol: 0 };
    cur.spend += spend;
    cur.vol += f.volumeL;
    priceByMonth.set(month, cur);
  }
  const unitPriceTrend: MonthlyUnitPricePoint[] = Array.from(priceByMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([month, agg]) => ({
      month,
      avgUnitPrice: round2(agg.spend / agg.vol),
    }));

  // Detailed series: monthly distance driven (sum across all vehicles per month)
  const distByMonth = new Map<string, number>();
  for (const v of params.vehicles) {
    const events: Array<{ date: string; km: number }> = [];
    for (const f of params.fuelLogs) {
      if (f.vehicleId === v.id && f.date) events.push({ date: f.date, km: f.odometerKm });
    }
    for (const m of params.maintenanceLogs) {
      if (m.vehicleId === v.id && m.replacedDate) events.push({ date: m.replacedDate, km: m.replacedKm });
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || a.km - b.km);
    for (let i = 1; i < events.length; i++) {
      const diff = events[i].km - events[i - 1].km;
      if (diff > 0) {
        const month = events[i].date.slice(0, 7);
        distByMonth.set(month, round2((distByMonth.get(month) ?? 0) + diff));
      }
    }
  }
  const monthlyDistanceSeries: MonthlyDistancePoint[] = Array.from(distByMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([month, distanceKm]) => ({ month, distanceKm }));

  return {
    period: params.period,
    thisMonthTotal: round2(thisMonthTotal),
    thisYearTotal: round2(thisYearTotal),
    totalFuelSpend,
    totalMaintenanceSpend,
    totalSpend,
    hasAnyMaintenanceCostData,
    previousPeriodTotal,
    deltaPercent,
    vehicleRows,
    unitPriceTrend,
    monthlyDistanceSeries,
  };
}
