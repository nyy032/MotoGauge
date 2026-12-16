import presetsData from '../data/presets.json';
import type {
  CurrencyCode,
  LanguageCode,
  MaintenanceEvaluation,
  MaintenanceItem,
  MaintenanceLog,
  MaintenanceStatus,
  PresetMaintenanceItem,
  PresetsConfig,
  Vehicle,
  VehicleType,
} from '../types/models';

export const PRESETS = presetsData as PresetsConfig;

const ALL_PRESETS_BY_ID = new Map<string, PresetMaintenanceItem>(
  [...PRESETS.bike, ...PRESETS.car].map((p) => [p.id, p]),
);

const MS_PER_DAY = 86_400_000;
const WARNING_THRESHOLD = 0.8;
const OVERDUE_THRESHOLD = 1.0;
const DEADLINE_WARNING_DAYS = 30;

/**
 * Parse YYYY-MM-DD strictly as UTC midnight to prevent timezone drift in D-Day math.
 */
export function parseIsoDateUtc(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calendar-safe month addition (e.g., 2026-01-31 + 1 month => 2026-02-28).
 */
export function addMonthsIsoDate(isoDate: string, months: number): string {
  const base = parseIsoDateUtc(isoDate);
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();

  const targetMonthIndex = month + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;

  const maxDayInTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDayInTargetMonth);

  return formatIsoDateUtc(new Date(Date.UTC(targetYear, normalizedMonth, clampedDay)));
}

/**
 * Compute integer days from `fromIso` to `toIso` (positive = remaining, 0 = D-Day, negative = overdue).
 */
export function diffDaysIso(fromIso: string, toIso: string): number {
  const fromMs = parseIsoDateUtc(fromIso).getTime();
  const toMs = parseIsoDateUtc(toIso).getTime();
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

export interface VehicleTenure {
  managedDays: number;
  ownedDays: number | null;
}

export function computeVehicleTenure(
  vehicle: Pick<Vehicle, 'createdAt' | 'purchaseDate'>,
  todayIso: string = getTodayIsoDate(),
): VehicleTenure {
  const createdDate = vehicle.createdAt ? vehicle.createdAt.slice(0, 10) : todayIso;
  const managedDiff = diffDaysIso(createdDate, todayIso);
  const managedDays = Math.max(1, managedDiff + 1);

  let ownedDays: number | null = null;
  if (vehicle.purchaseDate) {
    const ownedDiff = diffDaysIso(vehicle.purchaseDate, todayIso);
    ownedDays = ownedDiff >= 0 ? ownedDiff + 1 : 0;
  }

  return { managedDays, ownedDays };
}

export function classifyMaintenanceStatus(
  usageRatio: number,
  remainingKm?: number | null,
  daysRemaining?: number | null,
): MaintenanceStatus {
  // M-05: Strict separation — overdue ONLY when strictly past due (negative remaining km/days or ratio > 1)
  if (
    (remainingKm !== undefined && remainingKm !== null && remainingKm < 0) ||
    (daysRemaining !== undefined && daysRemaining !== null && daysRemaining < 0)
  ) {
    return 'overdue';
  }
  if (
    (remainingKm !== undefined && remainingKm !== null && remainingKm === 0) ||
    (daysRemaining !== undefined && daysRemaining !== null && daysRemaining === 0)
  ) {
    return 'due';
  }
  if (usageRatio > OVERDUE_THRESHOLD) return 'overdue';
  if (usageRatio === OVERDUE_THRESHOLD) return 'due';
  if (usageRatio >= WARNING_THRESHOLD) return 'warning';
  return 'normal';
}

export interface OdometerEditSafetyCheck {
  allowed: boolean;
  reason?: 'vehicle_mismatch' | 'invalid_value';
  isDecrease: boolean;
  isLargeDelta: boolean;
  deltaPercent: number;
}

/**
 * Work 1 (P-01): Guards inline odometer edits against cross-vehicle overwrite and large jumps (>= ±20%).
 */
export function checkOdometerEditSafety(
  editStartVehicleId: string | null,
  currentVehicleId: string | null,
  currentOdoKm: number,
  candidateOdoKm: number,
): OdometerEditSafetyCheck {
  if (!editStartVehicleId || !currentVehicleId || editStartVehicleId !== currentVehicleId) {
    return {
      allowed: false,
      reason: 'vehicle_mismatch',
      isDecrease: false,
      isLargeDelta: false,
      deltaPercent: 0,
    };
  }
  if (Number.isNaN(candidateOdoKm) || candidateOdoKm < 0) {
    return {
      allowed: false,
      reason: 'invalid_value',
      isDecrease: false,
      isLargeDelta: false,
      deltaPercent: 0,
    };
  }
  const isDecrease = candidateOdoKm < currentOdoKm - 0.05;
  const deltaPercent =
    currentOdoKm > 0
      ? Math.round((Math.abs(candidateOdoKm - currentOdoKm) / currentOdoKm) * 100)
      : candidateOdoKm >= 5000
        ? 100
        : 0;
  const isLargeDelta = currentOdoKm > 0 ? Math.abs(candidateOdoKm - currentOdoKm) / currentOdoKm >= 0.2 : false;

  return {
    allowed: true,
    isDecrease,
    isLargeDelta,
    deltaPercent,
  };
}

/**
 * P0-1 & P0-3 Evaluation Engine:
 * - Deadline-only items (`isInspection` or explicit `dueDateOverride` with no `intervalKm`):
 *   NEVER produce % gauge bars (`progressPercent = null`, `isDeadlineOnly = true`).
 *   Unset `dueDateOverride` => `status = 'unconfigured'`.
 *   Set `dueDateOverride` => `overdue` if daysRemaining <= 0, `warning` if <= 30d, else `normal`.
 * - Consumable items:
 *   If NEITHER applicable baseline (`lastReplacedKm` for km interval, `lastReplacedDate` for month interval)
 *   is configured => `status = 'unconfigured'` (`progressPercent = null`, hidden gauge).
 *   When configured => computes usageRatio, caps `displayPercent` at 100 (no 480% distortion!).
 */
export function evaluateMaintenanceItem(
  item: MaintenanceItem,
  currentOdometerKm: number,
  todayIso: string = getTodayIsoDate(),
): MaintenanceEvaluation {
  const isDeadlineOnly = Boolean(item.isInspection || (item.dueDateOverride && !item.intervalKm));

  if (isDeadlineOnly) {
    if (!item.dueDateOverride) {
      return {
        itemId: item.id,
        status: 'unconfigured',
        isDeadlineOnly: true,
        usageRatio: null,
        progressPercent: null,
        displayPercent: null,
        rawPercent: null,
        kmUsed: null,
        remainingKm: null,
        kmUsageRatio: null,
        daysRemaining: null,
        dueDate: null,
        timeUsageRatio: null,
        limitingFactor: 'none',
      };
    }

    const dueDate = item.dueDateOverride;
    const daysRemaining = diffDaysIso(todayIso, dueDate);
    const status: MaintenanceStatus =
      daysRemaining < 0
        ? 'overdue'
        : daysRemaining === 0
          ? 'due'
          : daysRemaining <= DEADLINE_WARNING_DAYS
            ? 'warning'
            : 'normal';

    return {
      itemId: item.id,
      status,
      isDeadlineOnly: true,
      usageRatio: null,
      progressPercent: null,
      displayPercent: null,
      rawPercent: null,
      kmUsed: null,
      remainingKm: null,
      kmUsageRatio: null,
      daysRemaining,
      dueDate,
      timeUsageRatio: null,
      limitingFactor: 'time',
    };
  }

  // Consumable item evaluation
  let kmUsed: number | null = null;
  let remainingKm: number | null = null;
  let kmUsageRatio: number | null = null;

  if (item.intervalKm !== null && item.intervalKm > 0 && item.lastReplacedKm !== null) {
    kmUsed = Math.max(0, currentOdometerKm - item.lastReplacedKm);
    remainingKm = Math.round((item.intervalKm - kmUsed) * 10) / 10;
    kmUsageRatio = kmUsed / item.intervalKm;
  }

  let dueDate: string | null = null;
  let daysRemaining: number | null = null;
  let timeUsageRatio: number | null = null;

  if (item.dueDateOverride) {
    dueDate = item.dueDateOverride;
    daysRemaining = diffDaysIso(todayIso, dueDate);
    if (item.lastReplacedDate) {
      const totalWindowDays = Math.max(1, diffDaysIso(item.lastReplacedDate, dueDate));
      const elapsedDays = totalWindowDays - daysRemaining;
      timeUsageRatio = Math.max(0, elapsedDays / totalWindowDays);
    }
  } else if (item.intervalMonths !== null && item.intervalMonths > 0 && item.lastReplacedDate !== null) {
    dueDate = addMonthsIsoDate(item.lastReplacedDate, item.intervalMonths);
    daysRemaining = diffDaysIso(todayIso, dueDate);
    const totalWindowDays = Math.max(1, diffDaysIso(item.lastReplacedDate, dueDate));
    const elapsedDays = totalWindowDays - daysRemaining;
    timeUsageRatio = Math.max(0, elapsedDays / totalWindowDays);
  }

  // Neither distance baseline nor time baseline was ever entered => Unconfigured!
  if (kmUsageRatio === null && timeUsageRatio === null) {
    return {
      itemId: item.id,
      status: 'unconfigured',
      isDeadlineOnly: false,
      usageRatio: null,
      progressPercent: null,
      displayPercent: null,
      rawPercent: null,
      kmUsed: null,
      remainingKm: null,
      kmUsageRatio: null,
      daysRemaining: null,
      dueDate: null,
      timeUsageRatio: null,
      limitingFactor: 'none',
    };
  }

  let usageRatio = 0;
  let limitingFactor: 'km' | 'time' | 'none' = 'none';

  if (kmUsageRatio !== null && timeUsageRatio !== null) {
    if (kmUsageRatio >= timeUsageRatio) {
      usageRatio = kmUsageRatio;
      limitingFactor = 'km';
    } else {
      usageRatio = timeUsageRatio;
      limitingFactor = 'time';
    }
  } else if (kmUsageRatio !== null) {
    usageRatio = kmUsageRatio;
    limitingFactor = 'km';
  } else if (timeUsageRatio !== null) {
    usageRatio = timeUsageRatio;
    limitingFactor = 'time';
  }

  const rawPercent = Math.round(usageRatio * 100);
  const progressPercent = Math.max(0, Math.min(100, rawPercent));
  const displayPercent = progressPercent; // Capped cleanly at 100% (no 480% distortion)
  const status = classifyMaintenanceStatus(usageRatio, remainingKm, daysRemaining);

  return {
    itemId: item.id,
    status,
    isDeadlineOnly: false,
    usageRatio,
    progressPercent,
    displayPercent,
    rawPercent,
    kmUsed,
    remainingKm,
    kmUsageRatio,
    daysRemaining,
    dueDate,
    timeUsageRatio,
    limitingFactor,
  };
}

/**
 * P0-1 & P0-2: Create default consumable presets for a newly registered vehicle.
 * Consumables start UNCONFIGURED (`lastReplacedKm: null`, `lastReplacedDate: null`)
 * so newly registered vehicles NEVER falsely claim "정상 0% / 오늘 교체".
 * Inspection item uses `vehicle.inspectionExpiryDate` only if the user explicitly entered one.
 */
export function buildPresetItemsForVehicle(
  vehicle: Vehicle,
  language: LanguageCode,
): MaintenanceItem[] {
  const list = vehicle.type === 'bike' ? PRESETS.bike : PRESETS.car;
  return list.map((preset, idx) => {
    const deadlineKind = preset.deadlineKind ?? (preset.isInspection ? 'inspection' : null);
    const presetDueDate =
      deadlineKind === 'insurance'
        ? vehicle.insuranceExpiryDate || null
        : deadlineKind === 'inspection'
          ? vehicle.inspectionExpiryDate || null
          : null;

    return {
      id: `${vehicle.id}_${preset.id}_${idx}`,
      vehicleId: vehicle.id,
      presetId: preset.id,
      name: preset.name[language] || preset.name.en,
      nameLocalized: preset.name,
      icon: preset.icon,
      intervalKm: preset.intervalKm,
      intervalMonths: preset.intervalMonths,
      lastReplacedKm: null,
      lastReplacedDate: null,
      dueDateOverride: presetDueDate,
      isInspection: Boolean(preset.isInspection),
      deadlineKind,
      configuredByUser: Boolean(presetDueDate),
      sortOrder: idx,
    };
  });
}

export function getPresetList(type: VehicleType) {
  return type === 'bike' ? PRESETS.bike : PRESETS.car;
}

/**
 * Resolves the latest localized preset label (even for legacy saved items whose stored preset labels changed).
 */
export function resolveMaintenanceItemName(item: MaintenanceItem, language: LanguageCode): string {
  if (item.presetId) {
    const latestPreset = ALL_PRESETS_BY_ID.get(item.presetId);
    if (latestPreset) return latestPreset.name[language] || latestPreset.name.en;
  }
  if (item.nameLocalized && item.presetId) {
    return item.nameLocalized[language] || item.name;
  }
  return item.name;
}

export const TOUR_LOG_LOCALIZED_NAME = {
  ko: '투어링 기록',
  ja: 'ツーリング記録',
  en: 'Touring Log',
} as const;

/**
 * T-01: Logical view predicate separating tour logs from maintenance logs
 * without modifying v1 schema or creating a new table.
 */
export function isTourLog(log: Pick<MaintenanceLog, 'entryType' | 'itemId'>): boolean {
  return log.entryType === 'tour' || log.itemId === 'tour_log';
}

export function createTourLogEntry(params: {
  vehicleId: string;
  odometerKm: number;
  tripDistanceKm: number | null;
  date: string;
  memo: string;
  language: LanguageCode;
}): MaintenanceLog {
  return {
    id: `tlog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    vehicleId: params.vehicleId,
    itemId: 'tour_log',
    presetId: null,
    entryType: 'tour',
    tripDistanceKm: params.tripDistanceKm,
    itemName: TOUR_LOG_LOCALIZED_NAME[params.language] ?? TOUR_LOG_LOCALIZED_NAME.en,
    itemNameLocalized: { ...TOUR_LOG_LOCALIZED_NAME },
    replacedKm: params.odometerKm,
    replacedDate: params.date,
    cost: null,
    memo: params.memo.trim(),
    createdAt: new Date().toISOString(),
  };
}

/**
 * P1: Dynamically resolves MaintenanceLog display name in the CURRENT UI language!
 */
export function resolveMaintenanceLogName(
  log: MaintenanceLog,
  items: MaintenanceItem[],
  language: LanguageCode,
): string {
  if (isTourLog(log)) {
    return TOUR_LOG_LOCALIZED_NAME[language] ?? TOUR_LOG_LOCALIZED_NAME.en;
  }
  if (log.presetId) {
    const preset = ALL_PRESETS_BY_ID.get(log.presetId);
    if (preset) return preset.name[language] || preset.name.en;
  }
  const linkedItem = items.find((i) => i.id === log.itemId);
  if (linkedItem) {
    return resolveMaintenanceItemName(linkedItem, language);
  }
  if (log.itemNameLocalized) {
    return log.itemNameLocalized[language] || log.itemName;
  }
  return log.itemName;
}

/**
 * P0-4: Confirmed completion handler supporting custom date, odometer, next due date, cost, currency, and memo.
 */
export function completeMaintenanceReplacement(
  item: MaintenanceItem,
  replacedKm: number,
  replacedDate: string = getTodayIsoDate(),
  options?: {
    cost?: number | null;
    currency?: CurrencyCode;
    memo?: string;
    resolvedName?: string;
    nextDueDateOverride?: string | null;
  },
): { updatedItem: MaintenanceItem; log: MaintenanceLog } {
  const nextDueOverride =
    options?.nextDueDateOverride !== undefined
      ? options.nextDueDateOverride
      : item.isInspection && item.intervalMonths
        ? addMonthsIsoDate(replacedDate, item.intervalMonths)
        : item.dueDateOverride
          ? addMonthsIsoDate(replacedDate, item.intervalMonths ?? 12)
          : null;

  const updatedItem: MaintenanceItem = {
    ...item,
    lastReplacedKm: replacedKm,
    lastReplacedDate: replacedDate,
    dueDateOverride: nextDueOverride,
    configuredByUser: true,
  };

  const preset = item.presetId ? ALL_PRESETS_BY_ID.get(item.presetId) : undefined;

  const log: MaintenanceLog = {
    id: `mlog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    vehicleId: item.vehicleId,
    itemId: item.id,
    presetId: item.presetId,
    itemName: options?.resolvedName ?? item.name,
    itemNameLocalized: preset?.name ?? item.nameLocalized,
    replacedKm,
    replacedDate,
    cost: options?.cost ?? null,
    currency: options?.currency,
    memo: options?.memo ?? '',
    createdAt: new Date().toISOString(),
  };

  return { updatedItem, log };
}

/**
 * Safe, non-destructive migration for v1/v2 snapshots loaded from IndexedDB/SQLite/Backup.
 * - Preserves all existing vehicles, maintenance logs, fuel logs, and user-entered values.
 * - Syncs latest localized preset names (e.g., updated Korean labels without touching user custom names).
 * - If an item has NO maintenance logs and was clearly auto-initialized to vehicle creation date/km
 *   (legacy v1 behavior without `configuredByUser`), preserves data by default unless explicitly flagged
 *   and ensures `inspectionExpiryDate` handles empty strings as `null`.
 */
export function migrateSnapshotData(data: {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  maintenanceLogs: MaintenanceLog[];
}): {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  maintenanceLogs: MaintenanceLog[];
} {
  const vehicles = data.vehicles.map((v) => ({
    ...v,
    inspectionExpiryDate:
      v.inspectionExpiryDate && v.inspectionExpiryDate.trim() ? v.inspectionExpiryDate : null,
    // M-06 Migration Policy: keep legacy combined expiry on inspectionExpiryDate ONLY;
    // never fabricate/copy a date to insuranceExpiryDate when missing.
    insuranceExpiryDate:
      v.insuranceExpiryDate && v.insuranceExpiryDate.trim() ? v.insuranceExpiryDate : null,
    fuelType: v.fuelType ?? null,
    tankCapacityL:
      v.tankCapacityL !== undefined && v.tankCapacityL !== null && v.tankCapacityL > 0
        ? Number(v.tankCapacityL)
        : null,
    modelYear: v.modelYear ?? null,
    displacementCc: v.displacementCc ?? null,
  }));

  const maintenanceItems = data.maintenanceItems.map((item) => {
    const preset = item.presetId ? ALL_PRESETS_BY_ID.get(item.presetId) : undefined;
    const deadlineKind =
      item.deadlineKind ?? preset?.deadlineKind ?? (item.isInspection ? 'inspection' : null);
    return {
      ...item,
      nameLocalized: preset ? preset.name : item.nameLocalized,
      deadlineKind,
      hidden: Boolean(item.hidden),
      lastReplacedKm: item.lastReplacedKm === undefined ? null : item.lastReplacedKm,
      lastReplacedDate: item.lastReplacedDate === undefined ? null : item.lastReplacedDate,
      dueDateOverride: item.dueDateOverride && item.dueDateOverride.trim() ? item.dueDateOverride : null,
    };
  });

  const itemById = new Map(maintenanceItems.map((i) => [i.id, i]));
  const maintenanceLogs = data.maintenanceLogs.map((log) => {
    const linked = itemById.get(log.itemId);
    const presetId = log.presetId ?? linked?.presetId ?? null;
    const preset = presetId ? ALL_PRESETS_BY_ID.get(presetId) : undefined;
    const tour = isTourLog(log);
    return {
      ...log,
      entryType: tour ? ('tour' as const) : ('maintenance' as const),
      presetId,
      itemNameLocalized: tour
        ? { ...TOUR_LOG_LOCALIZED_NAME }
        : (preset?.name ?? log.itemNameLocalized ?? linked?.nameLocalized),
    };
  });

  return { vehicles, maintenanceItems, maintenanceLogs };
}
