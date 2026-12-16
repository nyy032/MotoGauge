import type {
  EvaluatedFuelEntry,
  FuelLog,
  FuelSummary,
  MaintenanceLog,
  MonthlySpendPoint,
} from '../types/models';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Deterministic ordering for odometer-based fuel efficiency calculation:
 * Sort by odometer ascending, then date ascending, then createdAt ascending.
 */
export function sortFuelLogsChronologically(logs: FuelLog[]): FuelLog[] {
  return [...logs].sort((a, b) => {
    if (a.odometerKm !== b.odometerKm) return a.odometerKm - b.odometerKm;
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Core No-Forced-Full-Tank Fuel Economy Engine:
 * - Supports arbitrary sequences of Full (`isFull: true`) and Partial (`isFull: false`) fills.
 * - Partial fills occurring after an established Full baseline accumulate their fuel volume
 *   (`pendingVolumeL`). When the next Full fill occurs, total segment fuel is
 *   `pendingVolumeL + current.volumeL` and segment distance is
 *   `current.odometerKm - lastFullOdometerKm`.
 * - Partial fills occurring BEFORE the very first Full baseline cannot compute a full-to-full
 *   segment and do not pollute the first baseline.
 */
export function calculateFuelSummary(logs: FuelLog[]): FuelSummary {
  const sorted = sortFuelLogsChronologically(logs);

  const entries: EvaluatedFuelEntry[] = [];
  let lastFullOdometerKm: number | null = null;
  let pendingVolumeL = 0;
  let pendingPartialCount = 0;

  let totalVolumeL = 0;
  let totalSpend = 0;
  let pricedVolumeL = 0;
  let pricedSpend = 0;
  let totalCalculatedDistanceKm = 0;
  let totalCalculatedVolumeL = 0;

  const calculatedValues: number[] = [];

  for (const log of sorted) {
    const safeVolume = Math.max(0, Number(log.volumeL) || 0);
    const safeUnit = Math.max(0, Number(log.unitPrice) || 0);
    const safeSpend = Math.max(0, Number(log.totalCost) || 0);
    totalVolumeL += safeVolume;
    totalSpend += safeSpend;

    if (safeVolume > 0) {
      const effectiveSpend = safeSpend > 0 ? safeSpend : safeUnit > 0 ? safeUnit * safeVolume : 0;
      if (effectiveSpend > 0) {
        pricedVolumeL += safeVolume;
        pricedSpend += effectiveSpend;
      }
    }

    if (!log.isFull) {
      if (lastFullOdometerKm !== null) {
        pendingVolumeL += safeVolume;
        pendingPartialCount += 1;
      }
      entries.push({
        log,
        kmPerLiter: null,
        segmentDistanceKm: null,
        segmentVolumeL: null,
        mergedPartialCount: 0,
        status: 'partial_accumulating',
      });
      continue;
    }

    // Current fill is FULL
    if (lastFullOdometerKm === null) {
      lastFullOdometerKm = log.odometerKm;
      pendingVolumeL = 0;
      pendingPartialCount = 0;
      entries.push({
        log,
        kmPerLiter: null,
        segmentDistanceKm: null,
        segmentVolumeL: null,
        mergedPartialCount: 0,
        status: 'baseline',
      });
      continue;
    }

    const segmentDistanceKm = log.odometerKm - lastFullOdometerKm;
    const segmentVolumeL = pendingVolumeL + safeVolume;

    if (segmentDistanceKm <= 0 || segmentVolumeL <= 0) {
      // Invalid or non-advancing odometer; reset baseline cleanly without NaN/Infinity
      lastFullOdometerKm = Math.max(lastFullOdometerKm, log.odometerKm);
      pendingVolumeL = 0;
      pendingPartialCount = 0;
      entries.push({
        log,
        kmPerLiter: null,
        segmentDistanceKm: segmentDistanceKm > 0 ? round2(segmentDistanceKm) : null,
        segmentVolumeL: segmentVolumeL > 0 ? round2(segmentVolumeL) : null,
        mergedPartialCount: 0,
        status: 'invalid_odometer',
      });
      continue;
    }

    const kmPerLiter = round2(segmentDistanceKm / segmentVolumeL);
    calculatedValues.push(kmPerLiter);
    totalCalculatedDistanceKm += segmentDistanceKm;
    totalCalculatedVolumeL += segmentVolumeL;

    entries.push({
      log,
      kmPerLiter,
      segmentDistanceKm: round2(segmentDistanceKm),
      segmentVolumeL: round2(segmentVolumeL),
      mergedPartialCount: pendingPartialCount,
      status: 'calculated',
    });

    // Advance baseline to this full fill
    lastFullOdometerKm = log.odometerKm;
    pendingVolumeL = 0;
    pendingPartialCount = 0;
  }

  const latestKmPerL = calculatedValues.length > 0 ? calculatedValues[calculatedValues.length - 1] : null;
  // True weighted overall fuel economy = total tracked distance / total tracked fuel
  const averageKmPerL =
    totalCalculatedVolumeL > 0 ? round2(totalCalculatedDistanceKm / totalCalculatedVolumeL) : null;
  const bestKmPerL = calculatedValues.length > 0 ? Math.max(...calculatedValues) : null;
  const worstKmPerL = calculatedValues.length > 0 ? Math.min(...calculatedValues) : null;
  const averageUnitPrice = pricedVolumeL > 0 ? round2(pricedSpend / pricedVolumeL) : null;

  // P-05: Count consecutive trailing partial (non-full) fills even before a baseline full fill
  let trailingPartialCount = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (!sorted[i].isFull) {
      trailingPartialCount += 1;
    } else {
      break;
    }
  }

  return {
    entries,
    latestKmPerL,
    averageKmPerL,
    bestKmPerL,
    worstKmPerL,
    averageUnitPrice,
    totalVolumeL: round2(totalVolumeL),
    totalSpend: round2(totalSpend),
    totalTrackedDistanceKm: round2(totalCalculatedDistanceKm),
    pendingPartialVolumeL: round2(pendingVolumeL),
    pendingPartialCount,
    trailingPartialCount,
  };
}

/**
 * Aggregates monthly fuel + maintenance spend for the Rewarded-unlockable Monthly Spend Chart.
 */
export function buildMonthlySpendSeries(
  fuelLogs: FuelLog[],
  maintenanceLogs: MaintenanceLog[],
): MonthlySpendPoint[] {
  const map = new Map<string, MonthlySpendPoint>();

  const ensure = (month: string): MonthlySpendPoint => {
    let row = map.get(month);
    if (!row) {
      row = { month, fuelSpend: 0, maintenanceSpend: 0, totalSpend: 0, fuelVolumeL: 0 };
      map.set(month, row);
    }
    return row;
  };

  for (const f of fuelLogs) {
    const month = f.date.slice(0, 7);
    if (!month) continue;
    const row = ensure(month);
    row.fuelSpend = round2(row.fuelSpend + (Number(f.totalCost) || 0));
    row.fuelVolumeL = round2(row.fuelVolumeL + (Number(f.volumeL) || 0));
    row.totalSpend = round2(row.fuelSpend + row.maintenanceSpend);
  }

  for (const m of maintenanceLogs) {
    if (m.entryType === 'tour') continue;
    const month = m.replacedDate.slice(0, 7);
    if (!month || !m.cost) continue;
    const row = ensure(month);
    row.maintenanceSpend = round2(row.maintenanceSpend + (Number(m.cost) || 0));
    row.totalSpend = round2(row.fuelSpend + row.maintenanceSpend);
  }

  return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
}

export interface FuelSubmissionCheck {
  isFutureDate: boolean;
  isOdometerDecrease: boolean;
  isDuplicateOdometer: boolean;
  willRecalculateExisting: boolean;
  /** Pickle V3-1: True when date order contradicts odometer order (e.g., earlier date with higher odometer). */
  hasDateOdometerContradiction: boolean;
  conflictLogDate: string | null;
  conflictLogOdometerKm: number | null;
}

/**
 * P0-5 & Pickle N1/N3/N4/V3-1 & M-03: Pre-save integrity check for fuel submissions (supports edit exclusion).
 */
export function checkFuelSubmissionIntegrity(
  existingLogs: FuelLog[],
  candidate: { date: string; odometerKm: number },
  currentVehicleOdo: number,
  todayIso: string,
  excludeLogId?: string,
): FuelSubmissionCheck {
  const peerLogs = excludeLogId ? existingLogs.filter((l) => l.id !== excludeLogId) : existingLogs;
  const isFutureDate = candidate.date > todayIso;
  const isOdometerDecrease = !excludeLogId && candidate.odometerKm < currentVehicleOdo;
  const isDuplicateOdometer = peerLogs.some((l) => l.odometerKm === candidate.odometerKm);
  const maxExistingOdo = peerLogs.reduce((m, l) => Math.max(m, l.odometerKm), -1);
  const willRecalculateExisting = peerLogs.length > 0 && candidate.odometerKm < maxExistingOdo;

  // V3-1: Detect chronological contradiction between date and odometer
  const conflictingLog = peerLogs.find(
    (l) =>
      (candidate.date < l.date && candidate.odometerKm > l.odometerKm) ||
      (candidate.date > l.date && candidate.odometerKm < l.odometerKm),
  );

  return {
    isFutureDate,
    isOdometerDecrease,
    isDuplicateOdometer,
    willRecalculateExisting,
    hasDateOdometerContradiction: Boolean(conflictingLog),
    conflictLogDate: conflictingLog?.date ?? null,
    conflictLogOdometerKm: conflictingLog?.odometerKm ?? null,
  };
}

export interface FuelAnomalyCheck {
  isAnomaly: boolean;
  candidateKmPerL: number | null;
  baselineAverageKmPerL: number | null;
  deviationPercent: number;
}

/**
 * Work 4 (F-C): Detects fuel economy outliers deviating >= ±40% from the vehicle's existing average.
 */
export function detectFuelEconomyAnomaly(
  existingLogs: FuelLog[],
  candidate: Omit<FuelLog, 'id' | 'createdAt'>,
  excludeLogId?: string,
  thresholdRatio = 0.4,
): FuelAnomalyCheck {
  const peerLogs = excludeLogId ? existingLogs.filter((l) => l.id !== excludeLogId) : existingLogs;
  const baseline = calculateFuelSummary(peerLogs);
  if (baseline.averageKmPerL === null || baseline.averageKmPerL <= 0) {
    return {
      isAnomaly: false,
      candidateKmPerL: null,
      baselineAverageKmPerL: null,
      deviationPercent: 0,
    };
  }

  const probeId = '__anomaly_probe__';
  const simulated = calculateFuelSummary([
    ...peerLogs,
    {
      ...candidate,
      id: probeId,
      createdAt: new Date().toISOString(),
    },
  ]);

  const probeEntry = simulated.entries.find((e) => e.log.id === probeId);
  const candidateKmPerL = probeEntry?.kmPerLiter ?? null;
  if (candidateKmPerL === null) {
    return {
      isAnomaly: false,
      candidateKmPerL: null,
      baselineAverageKmPerL: baseline.averageKmPerL,
      deviationPercent: 0,
    };
  }

  const ratio = (candidateKmPerL - baseline.averageKmPerL) / baseline.averageKmPerL;
  const deviationPercent = Math.round(ratio * 100);
  return {
    isAnomaly: Math.abs(ratio) >= thresholdRatio,
    candidateKmPerL,
    baselineAverageKmPerL: baseline.averageKmPerL,
    deviationPercent,
  };
}
