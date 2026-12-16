import type {
  EvaluatedFuelEntry,
  LanguageCode,
  MaintenanceItem,
  MaintenanceLog,
} from '../types/models';
import {
  addMonthsIsoDate,
  getTodayIsoDate,
  isTourLog,
  resolveMaintenanceLogName,
} from './maintenanceEngine';

export type HistoryPeriod = 'all' | '1m' | '3m' | '6m' | '12m';
export type FuelFillFilter = 'all' | 'full' | 'partial';

export function normalizeSearchText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.normalize('NFKC').trim().toLowerCase();
}

export function getHistoryPeriodCutoffIso(
  period: HistoryPeriod,
  todayIso: string = getTodayIsoDate(),
): string | null {
  switch (period) {
    case '1m':
      return addMonthsIsoDate(todayIso, -1);
    case '3m':
      return addMonthsIsoDate(todayIso, -3);
    case '6m':
      return addMonthsIsoDate(todayIso, -6);
    case '12m':
      return addMonthsIsoDate(todayIso, -12);
    default:
      return null;
  }
}

export interface FilteredFuelResult {
  entries: EvaluatedFuelEntry[];
  isFiltered: boolean;
  count: number;
  totalSpend: number;
  totalVolumeL: number;
  /** Weighted real fuel economy across filtered calculated segments (computed from FULL-history pre-evaluated entries!) */
  averageKmPerL: number | null;
  latestKmPerL: number | null;
  averageUnitPrice: number | null;
}

/**
 * P-07: Filters pre-evaluated fuel entries WITHOUT distorting cross-boundary partial-fill fuel economy.
 * `allEvaluatedEntries` MUST be produced by `calculateFuelSummary(fullVehicleFuelLogs)` first.
 */
export function filterFuelEntries(
  allEvaluatedEntries: EvaluatedFuelEntry[],
  options: {
    period: HistoryPeriod;
    fillType: FuelFillFilter;
    query: string;
    todayIso?: string;
  },
): FilteredFuelResult {
  const cutoff = getHistoryPeriodCutoffIso(options.period, options.todayIso);
  const normQuery = normalizeSearchText(options.query);
  const isFiltered =
    options.period !== 'all' || options.fillType !== 'all' || normQuery.length > 0;

  const filtered = allEvaluatedEntries.filter((entry) => {
    if (cutoff && entry.log.date < cutoff) return false;
    if (options.fillType === 'full' && !entry.log.isFull) return false;
    if (options.fillType === 'partial' && entry.log.isFull) return false;
    if (normQuery) {
      const station = normalizeSearchText(entry.log.stationName);
      const memo = normalizeSearchText(entry.log.memo);
      if (!station.includes(normQuery) && !memo.includes(normQuery)) {
        return false;
      }
    }
    return true;
  });

  // Sort newest-first: date DESC -> odometer DESC -> createdAt DESC
  const sorted = [...filtered].sort((a, b) => {
    if (a.log.date !== b.log.date) return b.log.date.localeCompare(a.log.date);
    if (a.log.odometerKm !== b.log.odometerKm) return b.log.odometerKm - a.log.odometerKm;
    return b.log.createdAt.localeCompare(a.log.createdAt);
  });

  let totalSpend = 0;
  let totalVolumeL = 0;
  let segDistSum = 0;
  let segVolSum = 0;
  let latestKmPerL: number | null = null;
  let pricedSpend = 0;
  let pricedVol = 0;

  for (const e of sorted) {
    totalSpend += e.log.totalCost || 0;
    totalVolumeL += e.log.volumeL || 0;
    if (e.kmPerLiter !== null && e.segmentDistanceKm !== null && e.segmentVolumeL !== null && e.segmentVolumeL > 0) {
      if (latestKmPerL === null) {
        latestKmPerL = e.kmPerLiter;
      }
      segDistSum += e.segmentDistanceKm;
      segVolSum += e.segmentVolumeL;
    }
    if (e.log.volumeL > 0) {
      const cost = e.log.totalCost > 0 ? e.log.totalCost : e.log.unitPrice * e.log.volumeL;
      if (cost > 0) {
        pricedSpend += cost;
        pricedVol += e.log.volumeL;
      }
    }
  }

  return {
    entries: sorted,
    isFiltered,
    count: sorted.length,
    totalSpend: Math.round(totalSpend * 100) / 100,
    totalVolumeL: Math.round(totalVolumeL * 100) / 100,
    averageKmPerL: segVolSum > 0 ? Math.round((segDistSum / segVolSum) * 100) / 100 : null,
    latestKmPerL,
    averageUnitPrice: pricedVol > 0 ? Math.round((pricedSpend / pricedVol) * 100) / 100 : null,
  };
}

export interface MonthLogGroup {
  yearMonth: string; // YYYY-MM
  logs: MaintenanceLog[];
}

export interface FilteredMaintenanceResult {
  logs: MaintenanceLog[];
  groups: MonthLogGroup[];
  isFiltered: boolean;
  count: number;
  totalCost: number;
}

/**
 * P-07 & T-01: Filters maintenance-only logs (tours excluded!) by item & period,
 * fixes sort order strictly to date DESC -> odometer DESC -> createdAt DESC,
 * and groups cleanly into contiguous `YYYY-MM` buckets (zero split groups).
 */
export function filterAndGroupMaintenanceLogs(
  allLogs: MaintenanceLog[],
  items: MaintenanceItem[],
  lang: LanguageCode,
  options: {
    period: HistoryPeriod;
    itemId: string; // 'all' or specific itemId
    query?: string;
    todayIso?: string;
  },
): FilteredMaintenanceResult {
  const cutoff = getHistoryPeriodCutoffIso(options.period, options.todayIso);
  const normQuery = normalizeSearchText(options.query);
  const isFiltered =
    options.period !== 'all' || options.itemId !== 'all' || normQuery.length > 0;

  const maintenanceOnly = allLogs.filter((log) => !isTourLog(log));

  const filtered = maintenanceOnly.filter((log) => {
    if (cutoff && log.replacedDate < cutoff) return false;
    if (options.itemId !== 'all' && log.itemId !== options.itemId) return false;
    if (normQuery) {
      const name = normalizeSearchText(resolveMaintenanceLogName(log, items, lang));
      const memo = normalizeSearchText(log.memo);
      if (!name.includes(normQuery) && !memo.includes(normQuery)) return false;
    }
    return true;
  });

  // Strict deterministic descending order prevents Year-Month group fragmentation
  const sorted = [...filtered].sort((a, b) => {
    if (a.replacedDate !== b.replacedDate) return b.replacedDate.localeCompare(a.replacedDate);
    if (a.replacedKm !== b.replacedKm) return b.replacedKm - a.replacedKm;
    return b.createdAt.localeCompare(a.createdAt);
  });

  const groupMap = new Map<string, MaintenanceLog[]>();
  let totalCost = 0;
  for (const log of sorted) {
    totalCost += log.cost && log.cost > 0 ? log.cost : 0;
    const ym = log.replacedDate.slice(0, 7);
    const list = groupMap.get(ym);
    if (list) {
      list.push(log);
    } else {
      groupMap.set(ym, [log]);
    }
  }

  const groups: MonthLogGroup[] = Array.from(groupMap.entries()).map(([yearMonth, logs]) => ({
    yearMonth,
    logs,
  }));

  return {
    logs: sorted,
    groups,
    isFiltered,
    count: sorted.length,
    totalCost: Math.round(totalCost * 100) / 100,
  };
}

export interface FilteredTourResult {
  logs: MaintenanceLog[];
  groups: MonthLogGroup[];
  isFiltered: boolean;
  count: number;
  totalTripKm: number;
}

/**
 * T-01 & P-07: Logical Tour view over `maintenanceLogs` with period filter, memo search,
 * and contiguous Year-Month grouping.
 */
export function filterAndGroupTourLogs(
  allLogs: MaintenanceLog[],
  options: {
    period: HistoryPeriod;
    query: string;
    todayIso?: string;
  },
): FilteredTourResult {
  const cutoff = getHistoryPeriodCutoffIso(options.period, options.todayIso);
  const normQuery = normalizeSearchText(options.query);
  const isFiltered = options.period !== 'all' || normQuery.length > 0;

  const toursOnly = allLogs.filter((log) => isTourLog(log));
  const filtered = toursOnly.filter((log) => {
    if (cutoff && log.replacedDate < cutoff) return false;
    if (normQuery) {
      const memo = normalizeSearchText(log.memo);
      const dateStr = normalizeSearchText(log.replacedDate);
      if (!memo.includes(normQuery) && !dateStr.includes(normQuery)) return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (a.replacedDate !== b.replacedDate) return b.replacedDate.localeCompare(a.replacedDate);
    if (a.replacedKm !== b.replacedKm) return b.replacedKm - a.replacedKm;
    return b.createdAt.localeCompare(a.createdAt);
  });

  const groupMap = new Map<string, MaintenanceLog[]>();
  let totalTripKm = 0;
  for (const log of sorted) {
    if (log.tripDistanceKm && log.tripDistanceKm > 0) {
      totalTripKm += log.tripDistanceKm;
    }
    const ym = log.replacedDate.slice(0, 7);
    const list = groupMap.get(ym);
    if (list) {
      list.push(log);
    } else {
      groupMap.set(ym, [log]);
    }
  }

  return {
    logs: sorted,
    groups: Array.from(groupMap.entries()).map(([yearMonth, logs]) => ({ yearMonth, logs })),
    isFiltered,
    count: sorted.length,
    totalTripKm: Math.round(totalTripKm * 10) / 10,
  };
}
