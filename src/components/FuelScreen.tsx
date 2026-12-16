import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bike,
  Car,
  Edit3,
  Lock,
  MapPin,
  Search,
  Trash2,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import type {
  CurrencyCode,
  FuelLog,
  LanguageCode,
  MaintenanceLog,
  UnitSystem,
  Vehicle,
} from '../types/models';
import {
  buildMonthlySpendSeries,
  calculateFuelSummary,
  checkFuelSubmissionIntegrity,
  detectFuelEconomyAnomaly,
} from '../engine/fuelEngine';
import { getTodayIsoDate } from '../engine/maintenanceEngine';
import {
  formatDisplayDistance,
  fromDisplayDistance,
  fromDisplayUnitPrice,
  fromDisplayVolume,
  getUnitLabels,
  toDisplayDistance,
  toDisplayEconomy,
  toDisplayUnitPrice,
  toDisplayVolume,
} from '../utils/unitUtils';
import { currencySymbol, formatMoney, translate } from '../i18n/i18n';
import { DateInput } from './DateInput';
import type { ConfirmDialogOptions } from './ConfirmModal';
import {
  buildFuelDraftKey,
  clearFormDraft,
  formatDraftSavedTime,
  loadFormDraft,
  saveFormDraft,
} from '../services/draftService';
import {
  filterFuelEntries,
  type FuelFillFilter,
  type HistoryPeriod,
} from '../engine/historyFilterEngine';
import { formatLocalDateTime } from '../utils/dateTimeUtils';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

const FUEL_PERIOD_OPTIONS: Array<{ id: HistoryPeriod; key: string }> = [
  { id: 'all', key: 'history.periodAll' },
  { id: '1m', key: 'history.period1m' },
  { id: '3m', key: 'history.period3m' },
  { id: '6m', key: 'history.period6m' },
  { id: '12m', key: 'history.period12m' },
];

const FUEL_FILL_OPTIONS: Array<{ id: FuelFillFilter; key: string }> = [
  { id: 'all', key: 'history.fillAll' },
  { id: 'full', key: 'history.fillFull' },
  { id: 'partial', key: 'history.fillPartial' },
];

interface FuelDraftData {
  date: string;
  odometerKm: string;
  volumeL: string;
  unitPrice: string;
  totalCost: string;
  isFull: boolean;
  stationName: string;
}

/** Format chart date cleanly as YY.MM.DD with distinct year/month/day separators */
export function formatChartDateLabel(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[0].slice(2)}.${parts[1]}.${parts[2]}`;
}

interface FuelScreenProps {
  lang: LanguageCode;
  currency: CurrencyCode;
  unitSystem: UnitSystem;
  vehicles: Vehicle[];
  activeVehicle: Vehicle | null;
  fuelLogs: FuelLog[];
  maintenanceLogs: MaintenanceLog[];
  monthlyChartUnlocked: boolean;
  reportUnlockedUntil?: string | null;
  onSelectVehicle: (id: string) => void;
  onAddFuelLog: (log: Omit<FuelLog, 'id' | 'createdAt'>) => void;
  onUpdateFuelLog: (log: FuelLog) => void;
  onDeleteFuelLog: (logId: string) => void;
  onRequestUnlockMonthlyChart: () => void;
  onRequestConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
}

const QUICK_ODO_STEPS = [100, 50, 10, 1, -100, -50, -10, -1];

/** Compute clean rounded Y-axis ceiling (multiple of 5 or 10) for readable chart ticks. */
function computeNiceCeiling(rawMax: number): number {
  const step = rawMax <= 20 ? 5 : 10;
  return Math.max(step * 2, Math.ceil((rawMax * 1.15) / step) * step);
}

export const FuelScreen: React.FC<FuelScreenProps> = ({
  lang,
  currency,
  unitSystem,
  vehicles,
  activeVehicle,
  fuelLogs,
  maintenanceLogs,
  monthlyChartUnlocked,
  reportUnlockedUntil,
  onSelectVehicle,
  onAddFuelLog,
  onUpdateFuelLog,
  onDeleteFuelLog,
  onRequestUnlockMonthlyChart,
  onRequestConfirm,
  onDirtyChange,
}) => {
  const unitLabels = getUnitLabels(unitSystem);
  const fuelFormRef = useRef<HTMLFormElement | null>(null);
  const [editingFuelLog, setEditingFuelLog] = useState<FuelLog | null>(null);
  const summary = useMemo(() => calculateFuelSummary(fuelLogs), [fuelLogs]);
  const monthlySeries = useMemo(
    () => buildMonthlySpendSeries(fuelLogs, maintenanceLogs),
    [fuelLogs, maintenanceLogs],
  );

  const lastUnitPricePerL = useMemo(() => {
    for (let i = summary.entries.length - 1; i >= 0; i--) {
      const l = summary.entries[i].log;
      if (l.unitPrice > 0) return l.unitPrice;
      if (l.volumeL > 0 && l.totalCost > 0) return Math.round((l.totalCost / l.volumeL) * 100) / 100;
    }
    return null;
  }, [summary.entries]);

  const lastDisplayUnitPrice =
    lastUnitPricePerL !== null ? toDisplayUnitPrice(lastUnitPricePerL, unitSystem) : null;

  const today = getTodayIsoDate();
  const [date, setDate] = useState(today);
  const [volumeL, setVolumeL] = useState('');
  const [unitPrice, setUnitPrice] = useState(lastDisplayUnitPrice ? String(lastDisplayUnitPrice) : '');
  const [unitPriceKept, setUnitPriceKept] = useState(false);
  const [totalCost, setTotalCost] = useState('');
  const [odometerKm, setOdometerKm] = useState('');
  const [isFull, setIsFull] = useState(true);
  const [stationName, setStationName] = useState('');
  const [formErrors, setFormErrors] = useState<{ date?: string; odo?: string; vol?: string }>({});
  const [draftRestoredAt, setDraftRestoredAt] = useState<string | null>(null);
  // P-07: Client-side fuel history filter & search state
  const [historyPeriod, setHistoryPeriod] = useState<HistoryPeriod>('all');
  const [historyFillType, setHistoryFillType] = useState<FuelFillFilter>('all');
  const [historySearch, setHistorySearch] = useState('');
  const debouncedFuelQuery = useDebouncedValue(historySearch, 150);

  // Muse #1 hardening: track which cost input user explicitly edited so clearing/overwriting
  // never back-calculates a stale unitPrice from leftover totalCost.
  const lastEditedCostFieldRef = useRef<'unit' | 'total'>('unit');
  const initializedPriceKeyRef = useRef<string>('');
  const hydratingDraftRef = useRef<boolean>(false);

  // U-01: Load per-vehicle draft on mount / vehicle switch (supports tab switch & app restart!)
  useEffect(() => {
    setEditingFuelLog(null);
    setFormErrors({});
    lastEditedCostFieldRef.current = 'unit';
    initializedPriceKeyRef.current = '';

    if (activeVehicle) {
      const saved = loadFormDraft<FuelDraftData>(buildFuelDraftKey(activeVehicle.id));
      if (saved) {
        hydratingDraftRef.current = true;
        setDate(saved.data.date || getTodayIsoDate());
        setOdometerKm(saved.data.odometerKm ?? '');
        setVolumeL(saved.data.volumeL ?? '');
        setUnitPrice(saved.data.unitPrice ?? '');
        setTotalCost(saved.data.totalCost ?? '');
        setIsFull(saved.data.isFull ?? true);
        setStationName(saved.data.stationName ?? '');
        setUnitPriceKept(false);
        setDraftRestoredAt(saved.updatedAt);
        initializedPriceKeyRef.current = `${activeVehicle.id}:${unitSystem}`;
        window.setTimeout(() => {
          hydratingDraftRef.current = false;
        }, 0);
        return;
      }
    }

    setDate(getTodayIsoDate());
    setOdometerKm('');
    setVolumeL('');
    setTotalCost('');
    setIsFull(true);
    setStationName('');
    setDraftRestoredAt(null);
  }, [activeVehicle?.id, unitSystem]);

  useEffect(() => {
    const initKey = `${activeVehicle?.id ?? 'none'}:${unitSystem}`;
    if (lastDisplayUnitPrice !== null && initializedPriceKeyRef.current !== initKey) {
      initializedPriceKeyRef.current = initKey;
      setUnitPrice(String(lastDisplayUnitPrice));
    }
  }, [activeVehicle?.id, unitSystem, lastDisplayUnitPrice]);

  const isFuelDirty = Boolean(
    editingFuelLog !== null ||
      odometerKm.trim() !== '' ||
      volumeL.trim() !== '' ||
      totalCost.trim() !== '' ||
      stationName.trim() !== '' ||
      !isFull ||
      (date !== '' && date !== today),
  );

  // Report dirty state up to App for U-01 tab-leave confirmation & U-06 interstitial ban
  useEffect(() => {
    onDirtyChange?.(isFuelDirty);
  }, [isFuelDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // U-01: Auto-save per-vehicle draft to localStorage while user has unsaved input
  useEffect(() => {
    if (!activeVehicle || hydratingDraftRef.current) return;
    const key = buildFuelDraftKey(activeVehicle.id);
    if (isFuelDirty) {
      saveFormDraft<FuelDraftData>(key, {
        date,
        odometerKm,
        volumeL,
        unitPrice,
        totalCost,
        isFull,
        stationName,
      });
    } else if (!draftRestoredAt) {
      clearFormDraft(key);
    }
  }, [
    activeVehicle,
    date,
    draftRestoredAt,
    isFuelDirty,
    isFull,
    odometerKm,
    stationName,
    totalCost,
    unitPrice,
    volumeL,
  ]);

  const calculatedSegments = useMemo(
    () => summary.entries.filter((e) => e.kmPerLiter !== null).slice(-8),
    [summary.entries],
  );

  // P-07: Filter PRE-EVALUATED full-history entries so cross-boundary partial fills never distort km/L!
  const filteredFuel = useMemo(
    () =>
      filterFuelEntries(summary.entries, {
        period: historyPeriod,
        fillType: historyFillType,
        query: debouncedFuelQuery,
        todayIso: today,
      }),
    [summary.entries, historyPeriod, historyFillType, debouncedFuelQuery, today],
  );
  const sortedHistoryEntries = filteredFuel.entries;

  const recentStations = useMemo(() => {
    const set = new Set<string>();
    for (let i = fuelLogs.length - 1; i >= 0; i--) {
      const name = fuelLogs[i].stationName?.trim();
      if (name) set.add(name);
      if (set.size >= 4) break;
    }
    return Array.from(set);
  }, [fuelLogs]);

  const sym = currencySymbol(currency);

  const handleVolumeChange = (val: string) => {
    setVolumeL(val);
    setFormErrors((prev) => ({ ...prev, vol: undefined }));
    const v = Number(val);
    const p = Number(unitPrice);
    const t = Number(totalCost);
    if (v <= 0) return;
    if (lastEditedCostFieldRef.current === 'total' && t > 0) {
      setUnitPrice(String(Math.round((t / v) * 100) / 100));
    } else if (p > 0) {
      setTotalCost(String(Math.round(v * p * 100) / 100));
    }
  };

  const handleUnitPriceChange = (val: string) => {
    lastEditedCostFieldRef.current = 'unit';
    setUnitPrice(val);
    setUnitPriceKept(false);
    const v = Number(volumeL);
    const p = Number(val);
    if (v > 0 && p > 0) {
      setTotalCost(String(Math.round(v * p * 100) / 100));
    } else if (val.trim() === '') {
      setTotalCost('');
    }
  };

  const handleTotalCostChange = (val: string) => {
    lastEditedCostFieldRef.current = 'total';
    setTotalCost(val);
    const v = Number(volumeL);
    const t = Number(val);
    if (v > 0 && t > 0) {
      setUnitPrice(String(Math.round((t / v) * 100) / 100));
      setUnitPriceKept(false);
    }
  };

  const handleQuickAddOdo = (deltaDisplay: number) => {
    const base =
      odometerKm.trim() !== '' && !Number.isNaN(Number(odometerKm))
        ? Number(odometerKm)
        : toDisplayDistance(activeVehicle?.odometerKm || 0, unitSystem);
    const next = Math.max(0, Math.round((base + deltaDisplay) * 10) / 10);
    setOdometerKm(String(next));
    setFormErrors((prev) => ({ ...prev, odo: undefined }));
  };

  const startEditFuelLog = (log: FuelLog) => {
    setEditingFuelLog(log);
    setDate(log.date);
    setOdometerKm(String(toDisplayDistance(log.odometerKm, unitSystem)));
    setVolumeL(String(toDisplayVolume(log.volumeL, unitSystem)));
    const dispUnit = log.unitPrice > 0 ? toDisplayUnitPrice(log.unitPrice, unitSystem) : 0;
    setUnitPrice(dispUnit > 0 ? String(dispUnit) : '');
    setTotalCost(log.totalCost > 0 ? String(log.totalCost) : '');
    setIsFull(log.isFull);
    setStationName(log.stationName ?? '');
    setUnitPriceKept(false);
    setFormErrors({});
    lastEditedCostFieldRef.current = 'unit';
    setTimeout(() => fuelFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };

  const cancelEditFuelLog = () => {
    if (activeVehicle) {
      clearFormDraft(buildFuelDraftKey(activeVehicle.id));
    }
    setDraftRestoredAt(null);
    setEditingFuelLog(null);
    setDate(getTodayIsoDate());
    setOdometerKm('');
    setVolumeL('');
    setTotalCost('');
    setIsFull(true);
    setStationName('');
    setFormErrors({});
    lastEditedCostFieldRef.current = 'unit';
    if (lastDisplayUnitPrice !== null) {
      setUnitPrice(String(lastDisplayUnitPrice));
    } else {
      setUnitPrice('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVehicle) return;

    const cleanDate = date || today;
    const displayVol = volumeL.trim() === '' ? NaN : Number(volumeL);
    const displayOdo = odometerKm.trim() === '' ? NaN : Number(odometerKm);
    const errors: { date?: string; odo?: string; vol?: string } = {};

    if (cleanDate > today) {
      errors.date = translate(lang, 'fuel.errorDateFuture', { today });
    }
    if (Number.isNaN(displayVol) || displayVol <= 0) {
      errors.vol = translate(lang, 'fuel.errorVolume', { unit: unitLabels.vol });
    }
    if (Number.isNaN(displayOdo) || displayOdo < 0) {
      errors.odo = translate(lang, 'fuel.errorOdo');
    }

    if (errors.date || errors.vol || errors.odo) {
      setFormErrors(errors);
      return;
    }

    const canonicalOdoKm = fromDisplayDistance(displayOdo, unitSystem);
    const canonicalVolL = fromDisplayVolume(displayVol, unitSystem);

    // P0-5, V3-1 & M-03: Pre-save integrity checks (excluding self when editing)
    const check = checkFuelSubmissionIntegrity(
      fuelLogs,
      { date: cleanDate, odometerKm: canonicalOdoKm },
      activeVehicle.odometerKm,
      today,
      editingFuelLog?.id,
    );

    if (check.isDuplicateOdometer) {
      const ok = await onRequestConfirm({
        message: translate(lang, 'fuel.confirmDuplicateOdo', {
          km: displayOdo.toLocaleString('en-US'),
          unit: unitLabels.dist,
        }),
        tone: 'warning',
      });
      if (!ok) return;
    } else if (check.isOdometerDecrease || (!editingFuelLog && check.willRecalculateExisting)) {
      const baseMsg = translate(lang, 'fuel.confirmOdoDecrease', {
        next: displayOdo.toLocaleString('en-US'),
        curr: formatDisplayDistance(activeVehicle.odometerKm, unitSystem),
        unit: unitLabels.dist,
      });
      const fullMsg = check.willRecalculateExisting
        ? `${baseMsg}${translate(lang, 'fuel.confirmOdoRecalc')}`
        : baseMsg;
      const ok = await onRequestConfirm({
        message: fullMsg,
        tone: 'warning',
      });
      if (!ok) return;
    } else if (check.hasDateOdometerContradiction && check.conflictLogDate && check.conflictLogOdometerKm !== null) {
      const ok = await onRequestConfirm({
        message: translate(lang, 'fuel.confirmDateOdoContradiction', {
          inputDate: cleanDate,
          inputOdo: displayOdo.toLocaleString('en-US'),
          conflictDate: check.conflictLogDate,
          conflictOdo: formatDisplayDistance(check.conflictLogOdometerKm, unitSystem),
          unit: unitLabels.dist,
        }),
        tone: 'warning',
      });
      if (!ok) return;
    }

    const parsedDisplayUnit = Number(unitPrice) || 0;
    const parsedTotal = Number(totalCost) || Math.round(displayVol * parsedDisplayUnit * 100) / 100;
    const finalDisplayUnitPrice =
      parsedDisplayUnit > 0
        ? parsedDisplayUnit
        : parsedTotal > 0
          ? Math.round((parsedTotal / displayVol) * 100) / 100
          : 0;
    const canonicalUnitPricePerL = fromDisplayUnitPrice(finalDisplayUnitPrice, unitSystem);

    const candidateLog: Omit<FuelLog, 'id' | 'createdAt'> = {
      vehicleId: activeVehicle.id,
      date: cleanDate,
      volumeL: canonicalVolL,
      unitPrice: canonicalUnitPricePerL,
      totalCost: parsedTotal,
      odometerKm: canonicalOdoKm,
      isFull,
      stationName: stationName.trim() || null,
      latitude: null,
      longitude: null,
    };

    // Work 4 (F-C): Anomaly detection (±40% deviation from vehicle average economy)
    const anomaly = detectFuelEconomyAnomaly(fuelLogs, candidateLog, editingFuelLog?.id);
    if (anomaly.isAnomaly && anomaly.candidateKmPerL !== null && anomaly.baselineAverageKmPerL !== null) {
      const dispCand = toDisplayEconomy(anomaly.candidateKmPerL, unitSystem).toFixed(2);
      const dispAvg = toDisplayEconomy(anomaly.baselineAverageKmPerL, unitSystem).toFixed(2);
      const sign = anomaly.deviationPercent > 0 ? '+' : '';
      const ok = await onRequestConfirm({
        title: translate(lang, 'fuel.anomalyTitle'),
        message: translate(lang, 'fuel.confirmAnomaly', {
          candidate: dispCand,
          avg: dispAvg,
          unit: unitLabels.econ,
          diff: `${sign}${anomaly.deviationPercent}%`,
        }),
        tone: 'warning',
      });
      if (!ok) return;
    }

    if (editingFuelLog) {
      onUpdateFuelLog({
        ...editingFuelLog,
        ...candidateLog,
      });
      setEditingFuelLog(null);
    } else {
      onAddFuelLog(candidateLog);
    }

    // U-01: Delete draft immediately upon successful save
    clearFormDraft(buildFuelDraftKey(activeVehicle.id));
    setDraftRestoredAt(null);

    // P-05: Always reset date to today AND full-tank toggle back to ON after save!
    setDate(getTodayIsoDate());
    setIsFull(true);
    setOdometerKm('');
    setVolumeL('');
    setTotalCost('');
    setStationName('');
    setFormErrors({});
    lastEditedCostFieldRef.current = 'unit';
    if (finalDisplayUnitPrice > 0) {
      setUnitPrice(String(finalDisplayUnitPrice));
      setUnitPriceKept(true);
    }
  };

  if (!activeVehicle) {
    return (
      <div className="card" style={{ textAlign: 'center', color: 'var(--md-text-secondary)', padding: 24 }}>
        {translate(lang, 'fuel.noVehicle')}
      </div>
    );
  }

  const maxMonthlySpend = Math.max(1, ...monthlySeries.map((m) => m.totalSpend));

  // U-05: Clean rounded Y-axis ceiling, dedicated right margin for avg label, 2-line date+odometer X-axis
  const chartW = 360;
  const chartH = 186;
  const padL = 30;
  const padR = 54;
  const padT = 26;
  const padB = 38;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const displayAvgEcon =
    summary.averageKmPerL !== null ? toDisplayEconomy(summary.averageKmPerL, unitSystem) : null;
  const displayLatestEcon =
    summary.latestKmPerL !== null ? toDisplayEconomy(summary.latestKmPerL, unitSystem) : null;
  const displayBestEcon =
    summary.bestKmPerL !== null ? toDisplayEconomy(summary.bestKmPerL, unitSystem) : null;
  const displayAvgUnitPrice =
    summary.averageUnitPrice !== null ? toDisplayUnitPrice(summary.averageUnitPrice, unitSystem) : null;

  // P-07: When filters are active, KPI cards display filtered-range metrics with clear badge
  const kpiLatestEcon = filteredFuel.isFiltered
    ? filteredFuel.latestKmPerL !== null
      ? toDisplayEconomy(filteredFuel.latestKmPerL, unitSystem)
      : null
    : displayLatestEcon;
  const kpiAvgEcon = filteredFuel.isFiltered
    ? filteredFuel.averageKmPerL !== null
      ? toDisplayEconomy(filteredFuel.averageKmPerL, unitSystem)
      : null
    : displayAvgEcon;
  const kpiAvgUnitPrice = filteredFuel.isFiltered
    ? filteredFuel.averageUnitPrice !== null
      ? toDisplayUnitPrice(filteredFuel.averageUnitPrice, unitSystem)
      : null
    : displayAvgUnitPrice;
  const kpiTotalSpend = filteredFuel.isFiltered ? filteredFuel.totalSpend : summary.totalSpend;

  const rawMax = Math.max(
    10,
    displayAvgEcon ?? 0,
    ...calculatedSegments.map((s) => (s.kmPerLiter !== null ? toDisplayEconomy(s.kmPerLiter, unitSystem) : 0)),
  );
  const niceMaxEcon = computeNiceCeiling(rawMax);
  const yTicks = [0, niceMaxEcon / 2, niceMaxEcon];
  const avgY =
    displayAvgEcon !== null ? padT + plotH - (displayAvgEcon / niceMaxEcon) * plotH : null;

  const hasBaselineOnly =
    calculatedSegments.length === 0 && summary.entries.some((e) => e.status === 'baseline');

  return (
    <>
      {vehicles.length > 0 && (
        <div className="pill-scroll">
          {vehicles.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`vehicle-pill ${v.id === activeVehicle.id ? 'active' : ''}`}
              onClick={() => onSelectVehicle(v.id)}
            >
              {v.type === 'bike' ? <Bike size={15} /> : <Car size={15} />}
              <span>{v.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* P-07: Active Filter Indicator Banner above Top Summary KPIs */}
      {filteredFuel.isFiltered && (
        <div
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}
          data-testid="fuel-filtered-banner"
        >
          <span className="chip amber" data-testid="fuel-filtered-badge">
            {translate(lang, 'history.filteredBadge', { count: filteredFuel.count })}
          </span>
          <button
            type="button"
            className="btn-link-inline"
            onClick={() => {
              setHistoryPeriod('all');
              setHistoryFillType('all');
              setHistorySearch('');
            }}
            data-testid="fuel-reset-filters-btn"
          >
            {translate(lang, 'history.resetFilters')}
          </button>
        </div>
      )}

      {/* U-04 & U-05: Fuel Telemetry KPI Grid (3 tiles + inline hint when uncalculated; 5 neutral-ink tiles when calculated) */}
      <div
        className={`kpi-grid ${displayAvgEcon === null ? 'kpi-grid-3' : ''}`}
        data-testid="fuel-kpi-grid"
      >
        <div className="kpi-tile">
          <div className="kpi-label">{translate(lang, 'fuel.latestEff', { unit: unitLabels.econ })}</div>
          <div className="kpi-value mono" data-testid="fuel-latest-kml">
            {kpiLatestEcon !== null ? `${kpiLatestEcon.toFixed(2)} ${unitLabels.econ}` : '—'}
          </div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">{translate(lang, 'fuel.avgEff', { unit: unitLabels.econ })}</div>
          <div className="kpi-value mono" data-testid="fuel-avg-kml">
            {kpiAvgEcon !== null ? `${kpiAvgEcon.toFixed(2)} ${unitLabels.econ}` : '—'}
          </div>
        </div>
        {displayAvgEcon !== null && (
          <>
            <div className="kpi-tile">
              <div className="kpi-label">{translate(lang, 'fuel.avgUnitPrice')}</div>
              <div className="kpi-value mono" data-testid="fuel-avg-unit-price">
                {kpiAvgUnitPrice !== null
                  ? `${formatMoney(kpiAvgUnitPrice, currency)}/${unitLabels.vol}`
                  : '—'}
              </div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">{translate(lang, 'fuel.bestEff', { unit: unitLabels.econ })}</div>
              <div className="kpi-value mono">
                {displayBestEcon !== null ? `${displayBestEcon.toFixed(2)} ${unitLabels.econ}` : '—'}
              </div>
            </div>
          </>
        )}
        <div className="kpi-tile">
          <div className="kpi-label">{translate(lang, 'fuel.totalSpend')}</div>
          <div className="kpi-value mono" data-testid="fuel-total-spend">{formatMoney(kpiTotalSpend, currency)}</div>
        </div>
      </div>

      {displayAvgEcon === null && (
        <div className="kpi-empty-hint" data-testid="fuel-kpi-empty-hint">
          {hasBaselineOnly
            ? translate(lang, 'fuel.kpiNeedMoreHint')
            : translate(lang, 'fuel.kpiNeedBaselineHint')}
        </div>
      )}

      {/* Pending Partial Fill Accumulator Notice + P-05 Consecutive Non-Full Warning */}
      {summary.trailingPartialCount >= 2 ? (
        <div
          className="card"
          style={{
            background: 'rgba(251, 191, 36, 0.1)',
            border: '1px solid rgba(251, 191, 36, 0.3)',
            fontSize: 13,
            color: 'var(--md-amber)',
          }}
          data-testid="consecutive-partial-notice"
        >
          {translate(lang, 'fuel.consecutivePartialNotice', {
            count: summary.trailingPartialCount,
          })}
        </div>
      ) : (
        summary.pendingPartialCount > 0 && (
          <div
            className="card"
            style={{
              background: 'rgba(56, 189, 248, 0.08)',
              fontSize: 13,
              color: 'var(--md-cyan)',
            }}
            data-testid="partial-pending-notice"
          >
            {translate(lang, 'fuel.pendingNotice', {
              count: summary.pendingPartialCount,
              vol: toDisplayVolume(summary.pendingPartialVolumeL, unitSystem).toFixed(2),
              unit: unitLabels.vol,
            })}
          </div>
        )
      )}

      {/* Adaptive 2-Column Split */}
      <div className="adaptive-split">
        <div className="adaptive-stack">
          {/* Per-Refuel km/L vs Overall Average Comparison Graph */}
          <div className="card" data-testid="fuel-trend-chart-card">
            <div className="section-header">
              <h3 className="section-title">
                <TrendingUp size={16} color="#38bdf8" />
                {translate(lang, 'fuel.trendChartTitle', { unit: unitLabels.econ })}
              </h3>
              {displayAvgEcon !== null && (
                <span className="chip amber mono">
                  {translate(lang, 'fuel.trendOverallAvg')}: {displayAvgEcon.toFixed(1)}
                </span>
              )}
            </div>

            {calculatedSegments.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)', textAlign: 'center', padding: '12px 6px' }}>
                {hasBaselineOnly
                  ? translate(lang, 'fuel.trendBaselineOnly')
                  : translate(lang, 'fuel.trendEmpty')}
              </p>
            ) : (
              <div>
                <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: 'var(--md-text-secondary)', marginBottom: 8, flexWrap: 'wrap' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--md-cyan)' }} />
                    {translate(lang, 'fuel.trendPerFill', { unit: unitLabels.econ })}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 14, height: 2, borderTop: '2px dashed #fbbf24' }} />
                    {translate(lang, 'fuel.trendOverallAvg')} ({displayAvgEcon?.toFixed(2)} {unitLabels.econ})
                  </span>
                </div>

                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="trend-svg"
                  role="img"
                  aria-label={translate(lang, 'fuel.trendChartTitle', { unit: unitLabels.econ })}
                  data-testid="fuel-trend-svg"
                >
                  {yTicks.map((tick) => {
                    const y = padT + plotH * (1 - tick / niceMaxEcon);
                    return (
                      <g key={tick}>
                        <line x1={padL} y1={y} x2={chartW - padR} y2={y} stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
                        <text x={padL - 5} y={y + 3} textAnchor="end" fill="var(--md-text-muted)" fontSize="11" fontFamily="monospace">
                          {tick}
                        </text>
                      </g>
                    );
                  })}

                  {calculatedSegments.map((seg, idx) => {
                    const count = calculatedSegments.length;
                    const slotW = plotW / count;
                    const barW = Math.min(24, Math.max(12, slotW * 0.46));
                    const x = padL + idx * slotW + (slotW - barW) / 2;
                    const econVal = seg.kmPerLiter !== null ? toDisplayEconomy(seg.kmPerLiter, unitSystem) : 0;
                    const barH = Math.max(4, (econVal / niceMaxEcon) * plotH);
                    const y = padT + plotH - barH;
                    const aboveAvg = displayAvgEcon !== null && econVal >= displayAvgEcon;
                    const odoCompact = `${formatDisplayDistance(seg.log.odometerKm, unitSystem)}${unitLabels.dist}`;
                    const dateLabel = formatChartDateLabel(seg.log.date);

                    return (
                      <g key={seg.log.id}>
                        <title>{`${seg.log.date} · ${odoCompact} · ${econVal.toFixed(2)} ${unitLabels.econ}`}</title>
                        <rect
                          x={x}
                          y={y}
                          width={barW}
                          height={barH}
                          rx={4}
                          fill={aboveAvg ? 'var(--md-cyan)' : 'var(--md-text-muted)'}
                          opacity={0.92}
                        />
                        <text
                          x={x + barW / 2}
                          y={Math.max(12, y - 6)}
                          textAnchor="middle"
                          fill="var(--md-text-primary)"
                          fontSize="10.5"
                          fontWeight="700"
                          fontFamily="monospace"
                          data-testid="fuel-chart-bar-value"
                        >
                          {econVal.toFixed(1)}
                        </text>
                        <text
                          x={x + barW / 2}
                          y={padT + plotH + 14}
                          textAnchor="middle"
                          fill="var(--md-text-secondary)"
                          fontSize="9.5"
                          fontFamily="monospace"
                          data-testid="fuel-chart-xlabel"
                        >
                          <tspan x={x + barW / 2} dy="0">{dateLabel}</tspan>
                          <tspan x={x + barW / 2} dy="12" fill="var(--md-text-muted)" fontSize="8.5">
                            {odoCompact}
                          </tspan>
                        </text>
                      </g>
                    );
                  })}

                  {avgY !== null && displayAvgEcon !== null && (
                    <g>
                      <line
                        x1={padL}
                        y1={avgY}
                        x2={chartW - padR}
                        y2={avgY}
                        stroke="var(--md-accent)"
                        strokeWidth="2"
                        strokeDasharray="5 3"
                      />
                      <text
                        x={chartW - padR + 5}
                        y={Math.max(padT + 8, Math.min(padT + plotH - 2, avgY + 3.5))}
                        textAnchor="start"
                        fill="var(--md-accent-text)"
                        fontSize="10"
                        fontWeight="700"
                        fontFamily="monospace"
                        data-testid="fuel-chart-avg-label"
                      >
                        AVG {displayAvgEcon.toFixed(1)}
                      </text>
                    </g>
                  )}
                </svg>
              </div>
            )}
          </div>

          {/* Refuel Input / Edit Form */}
          <form ref={fuelFormRef} className="card" noValidate onSubmit={handleSubmit} data-testid="fuel-form">
            <div className="section-header">
              <h3 className="section-title">
                {editingFuelLog ? translate(lang, 'fuel.editFormTitle') : translate(lang, 'fuel.formTitle')}
              </h3>
              {editingFuelLog && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ minHeight: 36, padding: '0 10px', fontSize: 12 }}
                  onClick={cancelEditFuelLog}
                  data-testid="fuel-cancel-edit-btn"
                >
                  <X size={14} />
                  {translate(lang, 'common.cancel')}
                </button>
              )}
            </div>

            {draftRestoredAt && (
              <div className="draft-restored-banner" style={{ marginBottom: 14 }} data-testid="fuel-draft-banner">
                <span>
                  {translate(lang, 'common.draftRestored', {
                    time: formatDraftSavedTime(draftRestoredAt),
                  })}
                </span>
                <button
                  type="button"
                  className="btn-link-inline"
                  data-testid="fuel-clear-draft-btn"
                  onClick={cancelEditFuelLog}
                >
                  {translate(lang, 'common.clearDraft')}
                </button>
              </div>
            )}

            <div className="form-grid">
              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="fuel-date" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>{translate(lang, 'fuel.date')}</span>
                    {date !== today && (
                      <span className="chip amber" style={{ fontSize: 11.5, padding: '2px 6px' }}>
                        {translate(lang, 'fuel.pastDateBadge')}
                      </span>
                    )}
                  </label>
                  <div className={date !== today ? 'date-non-today' : undefined}>
                    <DateInput
                      id="fuel-date"
                      testId="fuel-date-input"
                      lang={lang}
                      value={date}
                      max={today}
                      onChange={(val) => {
                        setDate(val);
                        setFormErrors((prev) => ({ ...prev, date: undefined }));
                      }}
                    />
                  </div>
                  {formErrors.date && (
                    <div className="field-error" data-testid="fuel-date-error">
                      {formErrors.date}
                    </div>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="fuel-odo">{translate(lang, 'fuel.odometer', { unit: unitLabels.dist })}</label>
                  <input
                    id="fuel-odo"
                    data-testid="fuel-odo-input"
                    type="number"
                    className="input mono"
                    min={0}
                    step="any"
                    value={odometerKm}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => {
                      setOdometerKm(e.target.value);
                      setFormErrors((prev) => ({ ...prev, odo: undefined }));
                    }}
                    placeholder={translate(lang, 'common.exampleVal', {
                      val: String(Math.round(toDisplayDistance(activeVehicle.odometerKm, unitSystem))),
                    })}
                  />
                  {formErrors.odo && (
                    <div className="field-error" data-testid="fuel-odo-error">
                      {formErrors.odo}
                    </div>
                  )}
                </div>
              </div>

              {/* 48dp Quick Distance Stepper Grid */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="quick-odo-chips">
                <span style={{ fontSize: 12, color: 'var(--md-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Zap size={13} color="#e68a2e" />
                  {translate(lang, 'fuel.quickOdoLabel')}
                </span>
                <div className="quick-chip-grid">
                  {QUICK_ODO_STEPS.map((step) => (
                    <button
                      key={step}
                      type="button"
                      data-testid={`quick-odo-${step}`}
                      className={`quick-step-btn mono ${step > 0 ? 'pos' : ''}`}
                      onClick={() => handleQuickAddOdo(step)}
                    >
                      {step > 0 ? `+${step}` : step}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="fuel-vol">{translate(lang, 'fuel.volume', { unit: unitLabels.vol })}</label>
                  <input
                    id="fuel-vol"
                    data-testid="fuel-volume-input"
                    type="number"
                    className="input mono"
                    min={0.1}
                    step="0.01"
                    value={volumeL}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => handleVolumeChange(e.target.value)}
                    placeholder={translate(lang, 'common.exampleVal', {
                      val: unitSystem === 'imperial' ? '2.80' : '10.50',
                    })}
                  />
                  {formErrors.vol && (
                    <div className="field-error" data-testid="fuel-vol-error">
                      {formErrors.vol}
                    </div>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="fuel-price">
                    {translate(lang, 'fuel.unitPrice', { currency: sym, unit: unitLabels.vol })}
                  </label>
                  <input
                    id="fuel-price"
                    data-testid="fuel-price-input"
                    type="number"
                    className="input mono"
                    min={0}
                    step="any"
                    value={unitPrice}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => handleUnitPriceChange(e.target.value)}
                    placeholder={translate(lang, 'common.exampleVal', {
                      val: currency === 'KRW' ? '1650' : currency === 'JPY' ? '175' : unitSystem === 'imperial' ? '3.85' : '1.10',
                    })}
                  />
                  {unitPriceKept && (
                    <span style={{ fontSize: 11.5, color: 'var(--md-text-muted)' }}>
                      {translate(lang, 'fuel.unitPriceKeptHint')}
                    </span>
                  )}
                  {lastDisplayUnitPrice !== null && String(lastDisplayUnitPrice) !== unitPrice && (
                    <button
                      type="button"
                      className="chip amber mono chip-tap"
                      style={{ alignSelf: 'flex-start', marginTop: 2 }}
                      onClick={() => handleUnitPriceChange(String(lastDisplayUnitPrice))}
                    >
                      {translate(lang, 'fuel.lastPriceChip', {
                        price: formatMoney(lastDisplayUnitPrice, currency),
                        unit: unitLabels.vol,
                      })}
                    </button>
                  )}
                </div>
              </div>

              <div className="field">
                <label htmlFor="fuel-total">{translate(lang, 'fuel.totalCost', { currency: sym })}</label>
                <input
                  id="fuel-total"
                  data-testid="fuel-total-input"
                  type="number"
                  className="input mono"
                  min={0}
                  step="any"
                  value={totalCost}
                  onWheel={(e) => e.currentTarget.blur()}
                  onChange={(e) => handleTotalCostChange(e.target.value)}
                  placeholder="0"
                />
              </div>

              {/* Manual Gas Station Input (No GPS / External Location API) */}
              <div className="field">
                <label htmlFor="fuel-station">{translate(lang, 'fuel.stationLabel')}</label>
                <input
                  id="fuel-station"
                  data-testid="fuel-station-input"
                  className="input"
                  value={stationName}
                  onChange={(e) => setStationName(e.target.value)}
                  placeholder={translate(lang, 'fuel.stationPlaceholder')}
                />
                {recentStations.length > 0 && (
                  <div className="chip-row" style={{ marginTop: 6 }}>
                    {recentStations.map((st) => (
                      <button
                        key={st}
                        type="button"
                        className="chip chip-tap"
                        onClick={() => setStationName(st)}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Full Tank Toggle */}
              <div className="toggle-row" onClick={() => setIsFull((prev) => !prev)}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: isFull ? 'var(--md-accent-text)' : 'var(--md-amber)' }}>
                    {translate(lang, 'fuel.fullTankToggle')}: {isFull ? 'ON' : 'OFF'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--md-text-secondary)', marginTop: 2 }}>
                    {translate(lang, 'fuel.fullTankHint')}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isFull}
                  data-testid="fuel-full-toggle"
                  className={`toggle-switch ${isFull ? 'on' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsFull((prev) => !prev);
                  }}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div className="disclaimer-box">
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{translate(lang, 'common.disclaimer')}</span>
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                {editingFuelLog && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                    onClick={cancelEditFuelLog}
                  >
                    {translate(lang, 'common.cancel')}
                  </button>
                )}
                <button
                  type="submit"
                  id="fuel-submit-btn"
                  className="btn btn-primary btn-full"
                  style={{ flex: 2 }}
                  data-testid="fuel-submit-btn"
                >
                  <TrendingUp size={16} />
                  {editingFuelLog ? translate(lang, 'fuel.saveFuelEdit') : translate(lang, 'fuel.saveFuel')}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* Right Column: Monthly Spend Chart & Refuel History */}
        <div className="adaptive-stack">
          <div className="card" data-testid="monthly-spend-chart-card">
            <div className="section-header">
              <h3 className="section-title">
                <BarChart3 size={16} color="#fbbf24" />
                {translate(lang, 'fuel.chartTitle')}
              </h3>
              {!monthlyChartUnlocked ? (
                <Lock size={15} color="#a1a1aa" />
              ) : (
                reportUnlockedUntil && (
                  <span className="chip green" style={{ fontSize: 11 }} data-testid="fuel-report-unlocked-until">
                    {translate(lang, 'fuel.chartUnlockedUntilBadge', {
                      until: formatLocalDateTime(reportUnlockedUntil, lang),
                    })}
                  </span>
                )
              )}
            </div>

            {!monthlyChartUnlocked ? (
              <div>
                <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--md-text-secondary)' }}>
                  {translate(lang, 'fuel.chartLockedDesc')}
                </p>
                <button
                  type="button"
                  className="btn btn-amber btn-full"
                  onClick={onRequestUnlockMonthlyChart}
                  data-testid="unlock-monthly-chart-btn"
                >
                  <Award size={16} />
                  {translate(lang, 'fuel.chartUnlockBtn')}
                </button>
                <div style={{ fontSize: 11.5, color: 'var(--md-text-muted)', marginTop: 8, textAlign: 'center' }} data-testid="fuel-unlock-duration-hint">
                  {translate(lang, 'fuel.chartUnlock24hHint')}
                </div>
              </div>
            ) : monthlySeries.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)', textAlign: 'center', padding: 12 }}>
                {translate(lang, 'fuel.chartEmpty')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--md-text-secondary)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--md-cyan)' }} />
                    {translate(lang, 'fuel.chartFuel')}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: '#e68a2e' }} />
                    {translate(lang, 'fuel.chartMaint')}
                  </span>
                </div>
                {monthlySeries.slice(-6).map((pt) => {
                  const fuelPct = Math.round((pt.fuelSpend / maxMonthlySpend) * 100);
                  const maintPct = Math.round((pt.maintenanceSpend / maxMonthlySpend) * 100);
                  return (
                    <div key={pt.month} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                        <span className="mono" style={{ color: 'var(--md-text-primary)' }}>{pt.month}</span>
                        <span className="mono" style={{ fontWeight: 700 }}>{formatMoney(pt.totalSpend, currency)}</span>
                      </div>
                      <div style={{ height: 10, background: 'var(--md-surface-control)', borderRadius: 999, overflow: 'hidden', display: 'flex' }}>
                        <div style={{ width: `${fuelPct}%`, background: 'var(--md-cyan)' }} />
                        <div style={{ width: `${maintPct}%`, background: '#e68a2e' }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Refuel History List with P-07 Search, Period & Fill-Type Filters */}
          <div className="card" data-testid="fuel-history-list">
            <div className="section-header">
              <h3 className="section-title">
                {translate(lang, 'fuel.historyTitle')} ({sortedHistoryEntries.length})
              </h3>
            </div>

            {summary.entries.length > 0 && (
              <div className="history-filter-bar" style={{ marginBottom: 14 }}>
                <div className="search-input-wrap">
                  <Search size={15} className="search-input-icon" />
                  <input
                    type="search"
                    className="input search-input"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder={translate(lang, 'history.searchPlaceholderFuel')}
                    data-testid="fuel-search-input"
                  />
                  {historySearch && (
                    <button
                      type="button"
                      className="search-clear-btn"
                      aria-label={translate(lang, 'history.resetFilters')}
                      onClick={() => setHistorySearch('')}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                <div className="filter-scroll-row" data-testid="fuel-filter-row">
                  {FUEL_PERIOD_OPTIONS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`filter-chip ${historyPeriod === p.id ? 'active' : ''}`}
                      data-testid={`fuel-period-${p.id}`}
                      onClick={() => setHistoryPeriod(p.id)}
                    >
                      {translate(lang, p.key)}
                    </button>
                  ))}
                  <span className="filter-sep" aria-hidden="true" />
                  {FUEL_FILL_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`filter-chip ${historyFillType === f.id ? 'active' : ''}`}
                      data-testid={`fuel-fill-${f.id}`}
                      onClick={() => setHistoryFillType(f.id)}
                    >
                      {translate(lang, f.key)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sortedHistoryEntries.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--md-text-secondary)', textAlign: 'center', padding: 14 }}>
                {filteredFuel.isFiltered
                  ? translate(lang, 'history.noMatches')
                  : translate(lang, 'fuel.noHistory')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {sortedHistoryEntries.map((entry) => {
                  const perLiter =
                    entry.log.unitPrice > 0
                      ? entry.log.unitPrice
                      : entry.log.volumeL > 0 && entry.log.totalCost > 0
                        ? entry.log.totalCost / entry.log.volumeL
                        : null;

                  return (
                    <div
                      key={entry.log.id}
                      style={{
                        paddingBottom: 12,
                        borderBottom: '1px solid var(--md-divider)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="mono nowrap" style={{ fontSize: 13.5, fontWeight: 700 }}>
                            {entry.log.date}
                          </span>
                          <span className={`chip ${entry.log.isFull ? 'cyan' : 'amber'}`}>
                            {entry.log.isFull
                              ? translate(lang, 'fuel.badgeFull')
                              : translate(lang, 'fuel.badgePartial')}
                          </span>
                          {entry.status === 'baseline' && (
                            <span className="chip">{translate(lang, 'fuel.badgeBaseline')}</span>
                          )}
                          {entry.mergedPartialCount > 0 && (
                            <span className="chip green">
                              {translate(lang, 'fuel.badgeMerged', { count: entry.mergedPartialCount })}
                            </span>
                          )}
                        </div>
                        <div className="mono" style={{ fontSize: 12, color: 'var(--md-text-secondary)', marginTop: 4 }}>
                          {formatDisplayDistance(entry.log.odometerKm, unitSystem)} {unitLabels.dist} ·{' '}
                          {toDisplayVolume(entry.log.volumeL, unitSystem).toFixed(2)} {unitLabels.vol} ·{' '}
                          {formatMoney(entry.log.totalCost, currency)}
                          {perLiter !== null && (
                            <span
                              style={{ color: 'var(--md-amber)', fontWeight: 700, marginLeft: 6 }}
                              data-testid="fuel-history-unit-price"
                            >
                              ({formatMoney(toDisplayUnitPrice(perLiter, unitSystem), currency)}/{unitLabels.vol})
                            </span>
                          )}
                        </div>
                        {entry.log.stationName && (
                          <div className="station-link" style={{ color: 'var(--md-text-secondary)' }}>
                            <MapPin size={12} />
                            {entry.log.stationName}
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {entry.kmPerLiter !== null && (
                          <span className="mono nowrap" style={{ fontSize: 15, fontWeight: 700, color: 'var(--md-cyan)' }}>
                            {toDisplayEconomy(entry.kmPerLiter, unitSystem).toFixed(2)}{' '}
                            <span style={{ fontSize: 12 }}>{unitLabels.econ}</span>
                          </span>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => startEditFuelLog(entry.log)}
                          aria-label={translate(lang, 'common.edit')}
                          data-testid={`edit-fuel-${entry.log.id}`}
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => onDeleteFuelLog(entry.log.id)}
                          aria-label={translate(lang, 'common.delete')}
                          data-testid={`delete-fuel-${entry.log.id}`}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
