import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BatteryCharging,
  Bell,
  Bike,
  CalendarHeart,
  Camera,
  Car,
  CheckCircle2,
  CircleDashed,
  CircleDot,
  Clock,
  Cog,
  Disc,
  Droplet,
  Edit3,
  Eye,
  EyeOff,
  Gauge,
  History,
  Link2,
  Plus,
  Route,
  Search,
  ShieldCheck,
  Trash2,
  Wind,
  Wrench,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  LanguageCode,
  MaintenanceItem,
  MaintenanceLog,
  UnitSystem,
  UpcomingScheduleItem,
  Vehicle,
} from '../types/models';
import {
  addMonthsIsoDate,
  checkOdometerEditSafety,
  computeVehicleTenure,
  diffDaysIso,
  evaluateMaintenanceItem,
  getTodayIsoDate,
  isTourLog,
  resolveMaintenanceItemName,
  resolveMaintenanceLogName,
} from '../engine/maintenanceEngine';
import {
  filterAndGroupMaintenanceLogs,
  type HistoryPeriod,
} from '../engine/historyFilterEngine';
import { formatYearMonthHeader } from '../utils/dateTimeUtils';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { compressImageFileToDataUrl } from '../utils/imageUtils';
import {
  formatDisplayDistance,
  fromDisplayDistance,
  getUnitLabels,
  toDisplayDistance,
} from '../utils/unitUtils';
import { currencySymbol, formatDday, formatMoney, translate } from '../i18n/i18n';
import { DateInput } from './DateInput';
import type { ConfirmDialogOptions } from './ConfirmModal';
import { useAccessibleModal } from '../hooks/useAccessibleModal';
import {
  buildItemDraftKey,
  clearFormDraft,
  formatDraftSavedTime,
  loadFormDraft,
  saveFormDraft,
} from '../services/draftService';

interface ItemDraftData {
  formName: string;
  formIntervalKm: string;
  formIntervalMonths: string;
  formLastKm: string;
  formLastDate: string;
  formDueOverride: string;
}

const MAINT_PERIOD_OPTIONS: Array<{ id: HistoryPeriod; key: string }> = [
  { id: 'all', key: 'history.periodAll' },
  { id: '1m', key: 'history.period1m' },
  { id: '3m', key: 'history.period3m' },
  { id: '6m', key: 'history.period6m' },
  { id: '12m', key: 'history.period12m' },
];

function renderStatusIcon(status: string) {
  const props = { size: 12, style: { flexShrink: 0 } };
  switch (status) {
    case 'normal':
      return <CheckCircle2 {...props} />;
    case 'warning':
      return <Clock {...props} />;
    case 'due':
      return <AlertCircle {...props} />;
    case 'overdue':
      return <AlertTriangle {...props} />;
    default:
      return <CircleDashed {...props} />;
  }
}

interface DashboardScreenProps {
  lang: LanguageCode;
  currency: CurrencyCode;
  unitSystem: UnitSystem;
  vehicles: Vehicle[];
  activeVehicle: Vehicle | null;
  items: MaintenanceItem[];
  logs: MaintenanceLog[];
  upcomingSchedules: UpcomingScheduleItem[];
  notificationPermission: 'granted' | 'denied' | 'unknown';
  onSelectVehicle: (id: string) => void;
  onUpdateOdometer: (vehicleId: string, newOdometerKm: number) => void;
  onOpenTourModal: () => void;
  onUpdateVehiclePhoto: (vehicleId: string, photoDataUrl: string | null) => void;
  onCompleteMaintenance: (
    item: MaintenanceItem,
    details: {
      replacedDate: string;
      replacedKm: number;
      cost: number | null;
      memo: string;
      nextDueDateOverride?: string | null;
    },
  ) => void;
  onUpdateMaintenanceLog: (log: MaintenanceLog) => void;
  onDeleteMaintenanceLog: (logId: string) => void;
  onSaveItem: (item: MaintenanceItem) => void;
  onToggleItemHidden: (itemId: string, hidden: boolean) => void;
  onDeleteItem: (itemId: string) => void;
  onSnoozeSchedule: (itemKey: string, days: number) => void;
  onGoToGarageAdd: () => void;
  onRequestConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
}

function renderItemIcon(icon: string) {
  const props = { size: 17 };
  switch (icon) {
    case 'droplet':
      return <Droplet {...props} />;
    case 'link':
      return <Link2 {...props} />;
    case 'cog':
      return <Cog {...props} />;
    case 'circle-dot':
      return <CircleDot {...props} />;
    case 'disc':
      return <Disc {...props} />;
    case 'shield-check':
      return <ShieldCheck {...props} />;
    case 'wind':
      return <Wind {...props} />;
    case 'battery-charging':
      return <BatteryCharging {...props} />;
    default:
      return <Wrench {...props} />;
  }
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  lang,
  currency,
  unitSystem,
  vehicles,
  activeVehicle,
  items,
  logs,
  upcomingSchedules,
  notificationPermission,
  onSelectVehicle,
  onUpdateOdometer,
  onOpenTourModal,
  onUpdateVehiclePhoto,
  onCompleteMaintenance,
  onUpdateMaintenanceLog,
  onDeleteMaintenanceLog,
  onSaveItem,
  onToggleItemHidden,
  onDeleteItem,
  onSnoozeSchedule,
  onGoToGarageAdd,
  onRequestConfirm,
  onDirtyChange,
}) => {
  const unitLabels = getUnitLabels(unitSystem);
  const [subTab, setSubTab] = useState<'gauges' | 'timeline'>('gauges');
  // P-07: Maintenance timeline search, period & item filters (tours separated by T-01)
  const [maintPeriod, setMaintPeriod] = useState<HistoryPeriod>('all');
  const [maintItemFilter, setMaintItemFilter] = useState<string>('all');
  const [maintSearchInput, setMaintSearchInput] = useState('');
  const debouncedMaintQuery = useDebouncedValue(maintSearchInput, 150);
  const [editingOdo, setEditingOdo] = useState(false);
  const [editingOdoVehicleId, setEditingOdoVehicleId] = useState<string | null>(null);
  const [odoInput, setOdoInput] = useState('');
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MaintenanceItem | null>(null);
  const [itemFormError, setItemFormError] = useState<string | null>(null);
  const heroPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // P-01 HOTFIX: Immediately cancel & clear inline odometer edit on vehicle switch, deletion, language or unit change!
  useEffect(() => {
    setEditingOdo(false);
    setEditingOdoVehicleId(null);
    setOdoInput('');
    setMaintItemFilter('all');
  }, [activeVehicle?.id, lang, unitSystem]);

  // Item form fields
  const [formName, setFormName] = useState('');
  const [formIntervalKm, setFormIntervalKm] = useState('');
  const [formIntervalMonths, setFormIntervalMonths] = useState('');
  const [formLastKm, setFormLastKm] = useState('');
  const [formLastDate, setFormLastDate] = useState('');
  const [formDueOverride, setFormDueOverride] = useState('');
  const [itemDraftRestoredAt, setItemDraftRestoredAt] = useState<string | null>(null);
  const itemBaselineRef = useRef<ItemDraftData>({
    formName: '',
    formIntervalKm: '',
    formIntervalMonths: '',
    formLastKm: '',
    formLastDate: '',
    formDueOverride: '',
  });

  // P0-4: Completion confirmation sheet modal state
  const [completingItem, setCompletingItem] = useState<MaintenanceItem | null>(null);
  const [compDate, setCompDate] = useState('');
  const [compKm, setCompKm] = useState('');
  const [compNextDue, setCompNextDue] = useState('');
  const [compCost, setCompCost] = useState('');
  const [compMemo, setCompMemo] = useState('');
  const compBaselineRef = useRef({ compDate: '', compKm: '', compNextDue: '', compCost: '', compMemo: '' });

  // P0-4: Maintenance log edit modal state
  const [editingLog, setEditingLog] = useState<MaintenanceLog | null>(null);
  const [logDate, setLogDate] = useState('');
  const [logKm, setLogKm] = useState('');
  const [logCost, setLogCost] = useState('');
  const [logMemo, setLogMemo] = useState('');
  const logBaselineRef = useRef({ logDate: '', logKm: '', logCost: '', logMemo: '' });

  const today = getTodayIsoDate();

  const isItemModalDirty =
    itemModalOpen &&
    (formName !== itemBaselineRef.current.formName ||
      formIntervalKm !== itemBaselineRef.current.formIntervalKm ||
      formIntervalMonths !== itemBaselineRef.current.formIntervalMonths ||
      formLastKm !== itemBaselineRef.current.formLastKm ||
      formLastDate !== itemBaselineRef.current.formLastDate ||
      formDueOverride !== itemBaselineRef.current.formDueOverride);

  const isCompleteModalDirty =
    completingItem !== null &&
    (compDate !== compBaselineRef.current.compDate ||
      compKm !== compBaselineRef.current.compKm ||
      compNextDue !== compBaselineRef.current.compNextDue ||
      compCost !== compBaselineRef.current.compCost ||
      compMemo !== compBaselineRef.current.compMemo);

  const isLogModalDirty =
    editingLog !== null &&
    (logDate !== logBaselineRef.current.logDate ||
      logKm !== logBaselineRef.current.logKm ||
      logCost !== logBaselineRef.current.logCost ||
      logMemo !== logBaselineRef.current.logMemo);

  // Report dirty state up to App for U-01 & U-06
  useEffect(() => {
    onDirtyChange?.(
      Boolean(isItemModalDirty || isCompleteModalDirty || isLogModalDirty || editingOdo),
    );
  }, [editingOdo, isCompleteModalDirty, isItemModalDirty, isLogModalDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Auto-save item modal draft per vehicle/item while dirty
  useEffect(() => {
    if (!itemModalOpen || !activeVehicle) return;
    const key = buildItemDraftKey(activeVehicle.id, editingItem?.id);
    if (isItemModalDirty) {
      saveFormDraft<ItemDraftData>(key, {
        formName,
        formIntervalKm,
        formIntervalMonths,
        formLastKm,
        formLastDate,
        formDueOverride,
      });
    }
  }, [
    activeVehicle,
    editingItem?.id,
    formDueOverride,
    formIntervalKm,
    formIntervalMonths,
    formLastDate,
    formLastKm,
    formName,
    isItemModalDirty,
    itemModalOpen,
  ]);

  const requestCloseItemModal = useCallback(async () => {
    if (isItemModalDirty) {
      const ok = await onRequestConfirm({
        title: translate(lang, 'common.unsavedLeaveTitle'),
        message: translate(lang, 'common.confirmDiscardForm'),
        confirmLabel: translate(lang, 'common.discardConfirm'),
        tone: 'warning',
      });
      if (!ok) return;
      if (activeVehicle) {
        clearFormDraft(buildItemDraftKey(activeVehicle.id, editingItem?.id));
      }
    }
    setItemDraftRestoredAt(null);
    setItemModalOpen(false);
  }, [activeVehicle, editingItem?.id, isItemModalDirty, lang, onRequestConfirm]);

  const requestCloseCompleteModal = useCallback(async () => {
    if (isCompleteModalDirty) {
      const ok = await onRequestConfirm({
        title: translate(lang, 'common.unsavedLeaveTitle'),
        message: translate(lang, 'common.confirmDiscardForm'),
        confirmLabel: translate(lang, 'common.discardConfirm'),
        tone: 'warning',
      });
      if (!ok) return;
    }
    setCompletingItem(null);
  }, [isCompleteModalDirty, lang, onRequestConfirm]);

  const requestCloseLogModal = useCallback(async () => {
    if (isLogModalDirty) {
      const ok = await onRequestConfirm({
        title: translate(lang, 'common.unsavedLeaveTitle'),
        message: translate(lang, 'common.confirmDiscardForm'),
        confirmLabel: translate(lang, 'common.discardConfirm'),
        tone: 'warning',
      });
      if (!ok) return;
    }
    setEditingLog(null);
  }, [isLogModalDirty, lang, onRequestConfirm]);

  const itemModalRef = useAccessibleModal(itemModalOpen, requestCloseItemModal);
  const completeModalRef = useAccessibleModal(completingItem !== null, requestCloseCompleteModal);
  const logModalRef = useAccessibleModal(editingLog !== null, requestCloseLogModal);
  const sym = currencySymbol(currency);

  const sortedVehicles = useMemo(() => {
    return [...vehicles].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'bike' ? -1 : 1;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [vehicles]);

  // M-04: Exclude hidden items from active gauges, alert counts, and unconfigured counts
  const visibleItems = useMemo(() => items.filter((i) => !i.hidden), [items]);
  const hiddenItems = useMemo(() => items.filter((i) => Boolean(i.hidden)), [items]);

  const evaluatedItems = useMemo(() => {
    if (!activeVehicle) return [];
    const rank = (status: string) => {
      if (status === 'overdue') return 4;
      if (status === 'due') return 3;
      if (status === 'warning') return 2;
      if (status === 'normal') return 1;
      return 0; // unconfigured listed cleanly after configured items
    };
    return visibleItems
      .map((item) => ({
        item,
        eval: evaluateMaintenanceItem(item, activeVehicle.odometerKm, today),
      }))
      .sort(
        (a, b) =>
          rank(b.eval.status) - rank(a.eval.status) ||
          (b.eval.usageRatio ?? -1) - (a.eval.usageRatio ?? -1) ||
          a.item.sortOrder - b.item.sortOrder,
      );
  }, [visibleItems, activeVehicle, today]);

  const alertCount = evaluatedItems.filter(
    (x) => x.eval.status === 'warning' || x.eval.status === 'due' || x.eval.status === 'overdue',
  ).length;
  const unconfiguredCount = evaluatedItems.filter((x) => x.eval.status === 'unconfigured').length;

  const inspectionDays = activeVehicle?.inspectionExpiryDate
    ? diffDaysIso(today, activeVehicle.inspectionExpiryDate)
    : null;
  const insuranceDays = activeVehicle?.insuranceExpiryDate
    ? diffDaysIso(today, activeVehicle.insuranceExpiryDate)
    : null;

  const overdueSchedules = useMemo(
    () => upcomingSchedules.filter((s) => s.severity === 'overdue'),
    [upcomingSchedules],
  );

  // T-01: Maintenance-only log count (tours completely excluded!)
  const maintenanceOnlyCount = useMemo(
    () => logs.filter((l) => !isTourLog(l)).length,
    [logs],
  );

  // P-07: Filtered + contiguous Year-Month grouped maintenance logs
  const maintHistoryResult = useMemo(
    () =>
      filterAndGroupMaintenanceLogs(logs, items, lang, {
        period: maintPeriod,
        itemId: maintItemFilter,
        query: debouncedMaintQuery,
        todayIso: today,
      }),
    [logs, items, lang, maintPeriod, maintItemFilter, debouncedMaintQuery, today],
  );

  const tenure = activeVehicle ? computeVehicleTenure(activeVehicle, today) : null;

  const handleHeroPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeVehicle) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      onUpdateVehiclePhoto(activeVehicle.id, dataUrl);
    } catch {
      // ignore invalid image
    }
    e.target.value = '';
  };

  const handleSaveOdo = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeVehicle) return;
    const parsedDisplay = odoInput.trim() === '' ? NaN : Number(odoInput);
    const canonicalKm = Number.isNaN(parsedDisplay)
      ? NaN
      : fromDisplayDistance(parsedDisplay, unitSystem);

    // Work 1 (P-01): Validate edit-start vehicleId matches activeVehicle.id & confirm >= ±20% jumps or decreases
    const safety = checkOdometerEditSafety(
      editingOdoVehicleId,
      activeVehicle.id,
      activeVehicle.odometerKm,
      canonicalKm,
    );
    if (!safety.allowed) {
      if (safety.reason === 'vehicle_mismatch') {
        setEditingOdo(false);
        setEditingOdoVehicleId(null);
        setOdoInput('');
      }
      return;
    }

    if (safety.isDecrease || safety.isLargeDelta) {
      const msgKey = safety.isLargeDelta
        ? 'dashboard.odoLargeChangeConfirm'
        : 'dashboard.odoDecreaseConfirm';
      const ok = await onRequestConfirm({
        message: translate(lang, msgKey, {
          curr: formatDisplayDistance(activeVehicle.odometerKm, unitSystem),
          next: parsedDisplay.toLocaleString('en-US'),
          unit: unitLabels.dist,
          pct: safety.deltaPercent,
        }),
        tone: 'warning',
      });
      if (!ok) return;
    }

    onUpdateOdometer(activeVehicle.id, canonicalKm);
    setEditingOdo(false);
    setEditingOdoVehicleId(null);
  };

  const openAddItem = () => {
    if (!activeVehicle) return;
    setEditingItem(null);
    setItemFormError(null);
    const baseline: ItemDraftData = {
      formName: '',
      formIntervalKm: '',
      formIntervalMonths: '',
      formLastKm: '',
      formLastDate: '',
      formDueOverride: '',
    };
    itemBaselineRef.current = baseline;
    const saved = loadFormDraft<ItemDraftData>(buildItemDraftKey(activeVehicle.id, null));
    if (saved) {
      setFormName(saved.data.formName ?? '');
      setFormIntervalKm(saved.data.formIntervalKm ?? '');
      setFormIntervalMonths(saved.data.formIntervalMonths ?? '');
      setFormLastKm(saved.data.formLastKm ?? '');
      setFormLastDate(saved.data.formLastDate ?? '');
      setFormDueOverride(saved.data.formDueOverride ?? '');
      setItemDraftRestoredAt(saved.updatedAt);
    } else {
      setFormName('');
      setFormIntervalKm('');
      setFormIntervalMonths('');
      setFormLastKm('');
      setFormLastDate('');
      setFormDueOverride('');
      setItemDraftRestoredAt(null);
    }
    setItemModalOpen(true);
  };

  const openEditItem = (item: MaintenanceItem) => {
    setEditingItem(item);
    setItemFormError(null);
    const baseline: ItemDraftData = {
      formName: resolveMaintenanceItemName(item, lang),
      formIntervalKm:
        item.intervalKm !== null ? String(Math.round(toDisplayDistance(item.intervalKm, unitSystem))) : '',
      formIntervalMonths: item.intervalMonths !== null ? String(item.intervalMonths) : '',
      formLastKm:
        item.lastReplacedKm !== null ? String(toDisplayDistance(item.lastReplacedKm, unitSystem)) : '',
      formLastDate: item.lastReplacedDate ?? '',
      formDueOverride: item.dueDateOverride ?? '',
    };
    itemBaselineRef.current = baseline;
    const saved = activeVehicle
      ? loadFormDraft<ItemDraftData>(buildItemDraftKey(activeVehicle.id, item.id))
      : null;
    if (saved) {
      setFormName(saved.data.formName ?? baseline.formName);
      setFormIntervalKm(saved.data.formIntervalKm ?? baseline.formIntervalKm);
      setFormIntervalMonths(saved.data.formIntervalMonths ?? baseline.formIntervalMonths);
      setFormLastKm(saved.data.formLastKm ?? baseline.formLastKm);
      setFormLastDate(saved.data.formLastDate ?? baseline.formLastDate);
      setFormDueOverride(saved.data.formDueOverride ?? baseline.formDueOverride);
      setItemDraftRestoredAt(saved.updatedAt);
    } else {
      setFormName(baseline.formName);
      setFormIntervalKm(baseline.formIntervalKm);
      setFormIntervalMonths(baseline.formIntervalMonths);
      setFormLastKm(baseline.formLastKm);
      setFormLastDate(baseline.formLastDate);
      setFormDueOverride(baseline.formDueOverride);
      setItemDraftRestoredAt(null);
    }
    setItemModalOpen(true);
  };

  const handleSaveItemSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVehicle) return;
    const trimmedName = formName.trim();
    if (!trimmedName) {
      setItemFormError(translate(lang, 'dashboard.itemForm.errorName'));
      return;
    }

    const kmVal =
      formIntervalKm.trim() === ''
        ? null
        : Math.max(1, fromDisplayDistance(Number(formIntervalKm), unitSystem));
    const moVal = formIntervalMonths.trim() === '' ? null : Math.max(1, Number(formIntervalMonths));
    const dueVal = formDueOverride.trim() || null;

    if (kmVal === null && moVal === null && !dueVal) {
      setItemFormError(translate(lang, 'dashboard.itemForm.errorInterval'));
      return;
    }

    // P1: Warn on duplicate item name when adding a new custom item
    if (!editingItem) {
      const duplicate = items.some(
        (existing) =>
          resolveMaintenanceItemName(existing, lang).toLowerCase() === trimmedName.toLowerCase(),
      );
      if (duplicate) {
        const ok = await onRequestConfirm({
          message: translate(lang, 'dashboard.itemForm.duplicateConfirm', { name: trimmedName }),
          tone: 'warning',
        });
        if (!ok) return;
      }
    }

    const parsedLastKm =
      formLastKm.trim() === '' || Number.isNaN(Number(formLastKm))
        ? null
        : Math.max(0, fromDisplayDistance(Number(formLastKm), unitSystem));
    const parsedLastDate = formLastDate.trim() || null;

    const nextItem: MaintenanceItem = editingItem
      ? {
          ...editingItem,
          name: trimmedName,
          nameLocalized:
            resolveMaintenanceItemName(editingItem, lang) === trimmedName
              ? editingItem.nameLocalized
              : undefined,
          presetId:
            resolveMaintenanceItemName(editingItem, lang) === trimmedName
              ? editingItem.presetId
              : null,
          intervalKm: kmVal,
          intervalMonths: moVal,
          lastReplacedKm: parsedLastKm,
          lastReplacedDate: parsedLastDate,
          dueDateOverride: dueVal,
        }
      : {
          id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          vehicleId: activeVehicle.id,
          presetId: null,
          name: trimmedName,
          icon: 'wrench',
          intervalKm: kmVal,
          intervalMonths: moVal,
          lastReplacedKm: parsedLastKm,
          lastReplacedDate: parsedLastDate,
          dueDateOverride: dueVal,
          isInspection: false,
          sortOrder: items.length,
        };

    onSaveItem(nextItem);
    clearFormDraft(buildItemDraftKey(activeVehicle.id, editingItem?.id));
    setItemDraftRestoredAt(null);
    setItemModalOpen(false);
  };

  // Open P0-4 Completion Confirmation Sheet
  const openCompleteSheet = (item: MaintenanceItem) => {
    if (!activeVehicle) return;
    const initKm = String(toDisplayDistance(activeVehicle.odometerKm, unitSystem));
    const initNextDue =
      item.isInspection && item.intervalMonths ? addMonthsIsoDate(today, item.intervalMonths) : '';
    compBaselineRef.current = {
      compDate: today,
      compKm: initKm,
      compNextDue: initNextDue,
      compCost: '',
      compMemo: '',
    };
    setCompletingItem(item);
    setCompDate(today);
    setCompKm(initKm);
    setCompNextDue(initNextDue);
    setCompCost('');
    setCompMemo('');
  };

  const handleConfirmCompleteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingItem) return;
    const parsedKm = Math.max(0, fromDisplayDistance(Number(compKm) || 0, unitSystem));
    const parsedCost = compCost.trim() === '' ? null : Math.max(0, Number(compCost));
    onCompleteMaintenance(completingItem, {
      replacedDate: compDate || today,
      replacedKm: parsedKm,
      cost: Number.isNaN(parsedCost as number) ? null : parsedCost,
      memo: compMemo.trim(),
      nextDueDateOverride: completingItem.isInspection ? compNextDue.trim() || null : undefined,
    });
    setCompletingItem(null);
  };

  const openEditLogModal = (log: MaintenanceLog) => {
    const initKm = String(toDisplayDistance(log.replacedKm, unitSystem));
    const initCost = log.cost !== null && log.cost !== undefined ? String(log.cost) : '';
    const initMemo = log.memo ?? '';
    logBaselineRef.current = {
      logDate: log.replacedDate,
      logKm: initKm,
      logCost: initCost,
      logMemo: initMemo,
    };
    setEditingLog(log);
    setLogDate(log.replacedDate);
    setLogKm(initKm);
    setLogCost(initCost);
    setLogMemo(initMemo);
  };

  const handleSaveLogEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog) return;
    const parsedKm = Math.max(0, fromDisplayDistance(Number(logKm) || 0, unitSystem));
    const parsedCost = logCost.trim() === '' ? null : Math.max(0, Number(logCost));
    onUpdateMaintenanceLog({
      ...editingLog,
      replacedDate: logDate || editingLog.replacedDate,
      replacedKm: parsedKm,
      cost: Number.isNaN(parsedCost as number) ? null : parsedCost,
      memo: logMemo.trim(),
    });
    setEditingLog(null);
  };

  if (!activeVehicle) {
    return (
      <div className="card-hero" style={{ textAlign: 'center', padding: '32px 20px' }} data-testid="dashboard-empty">
        <img
          src="/assets/app-icon-512.png"
          alt="MotoGauge"
          style={{ width: 68, height: 68, borderRadius: 18, marginBottom: 16 }}
        />
        <h2 style={{ margin: '0 0 8px', fontSize: 19 }}>{translate(lang, 'dashboard.emptyTitle')}</h2>
        <p style={{ margin: '0 0 20px', fontSize: 13.5, color: 'var(--md-text-secondary)' }}>
          {translate(lang, 'dashboard.emptyDesc')}
        </p>
        <button
          type="button"
          className="btn btn-primary btn-full"
          onClick={onGoToGarageAdd}
          data-testid="empty-register-vehicle-btn"
        >
          <Plus size={16} />
          {translate(lang, 'dashboard.registerFirst')}
        </button>
      </div>
    );
  }

  return (
    <>
      {/* Vehicle Switcher Pills */}
      <div className="pill-scroll" data-testid="vehicle-switcher">
        {sortedVehicles.map((v) => (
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

      {/* Work 2 (M-01/F-A/P-03): Overdue Top Banner + Permission-Denied In-App Fallback */}
      {overdueSchedules.length > 0 && (
        <div className="overdue-banner" data-testid="overdue-top-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} color="#f87171" style={{ flexShrink: 0 }} />
            <span>
              {translate(lang, 'dashboard.overdueBannerText', { count: overdueSchedules.length })}
              {notificationPermission === 'denied'
                ? ` · ${translate(lang, 'dashboard.notifFallbackHint')}`
                : ''}
            </span>
          </div>
          <span className="status-badge overdue">
            {renderStatusIcon('overdue')}
            {translate(lang, 'status.delayedBadge')}
          </span>
        </div>
      )}

      {/* Adaptive 2-Column Foldable Cockpit Split */}
      <div className="adaptive-split">
        {/* Left Pane: Cockpit Hero Card */}
        <div className="adaptive-stack">
          <div className="card-hero" data-testid="cockpit-hero">
            <input
              ref={heroPhotoInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              data-testid="dashboard-photo-input"
              onChange={handleHeroPhotoSelect}
            />

            {activeVehicle.photoDataUrl ? (
              <div className="vehicle-hero-photo-wrap" data-testid="dashboard-vehicle-photo-wrap">
                <img
                  src={activeVehicle.photoDataUrl}
                  alt={activeVehicle.name}
                  className="vehicle-hero-photo"
                  data-testid="dashboard-vehicle-photo"
                />
                <div className="vehicle-hero-scrim" />
                <button
                  type="button"
                  className="vehicle-photo-overlay-btn"
                  onClick={() => heroPhotoInputRef.current?.click()}
                  data-testid="dashboard-change-photo-btn"
                >
                  <Camera size={14} />
                  {translate(lang, 'dashboard.changePhoto')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="vehicle-photo-placeholder"
                onClick={() => heroPhotoInputRef.current?.click()}
                data-testid="dashboard-add-photo-btn"
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Camera size={16} color="#e68a2e" />
                  {translate(lang, 'dashboard.addPhoto')}
                </span>
                <span style={{ fontSize: 12, color: 'var(--md-accent-text)', fontWeight: 600 }}>
                  {translate(lang, 'dashboard.addPhotoShort')}
                </span>
              </button>
            )}

            {/* P0-1: Honest Header Status (NEVER counts unconfigured items as Normal!) */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
              <span className="chip brand" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {activeVehicle.type === 'bike' ? <Bike size={13} /> : <Car size={13} />}
                {activeVehicle.name}
              </span>
              <div className="chip-row" data-testid="cockpit-status-summary">
                {alertCount > 0 && (
                  <span className="chip amber">
                    {translate(lang, 'dashboard.alertCount', { count: alertCount })}
                  </span>
                )}
                {unconfiguredCount > 0 && (
                  <span className="chip" data-testid="unconfigured-count-badge">
                    {translate(lang, 'dashboard.unconfiguredCount', { count: unconfiguredCount })}
                  </span>
                )}
                {evaluatedItems.length > 0 && alertCount === 0 && unconfiguredCount === 0 && (
                  <span className="chip green">{translate(lang, 'dashboard.allGood')}</span>
                )}
              </div>
            </div>

            {tenure && (
              <div className="chip-row" style={{ marginBottom: 12 }} data-testid="vehicle-tenure-chips">
                <span className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Clock size={12} color="#38bdf8" />
                  {translate(lang, 'dashboard.managedDays', { days: tenure.managedDays })}
                </span>
                {tenure.ownedDays !== null && (
                  <span className="chip green" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }} data-testid="vehicle-owned-days">
                    <CalendarHeart size={12} />
                    {translate(lang, 'dashboard.ownedDays', { days: tenure.ownedDays })}
                  </span>
                )}
                {(activeVehicle.modelYear || activeVehicle.displacementCc || activeVehicle.tankCapacityL) && (
                  <span className="chip mono" data-testid="vehicle-specs-chip">
                    {[
                      activeVehicle.modelYear ? `${activeVehicle.modelYear}` : null,
                      activeVehicle.displacementCc ? `${activeVehicle.displacementCc}cc` : null,
                      activeVehicle.tankCapacityL ? `${activeVehicle.tankCapacityL}L` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </div>
            )}

            <div className="meta-label">{translate(lang, 'dashboard.currentOdometer')}</div>
            {editingOdo ? (
              <form
                onSubmit={handleSaveOdo}
                style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}
                data-testid="odo-quick-form"
              >
                <input
                  type="number"
                  className="input mono"
                  value={odoInput}
                  onWheel={(e) => e.currentTarget.blur()}
                  onChange={(e) => setOdoInput(e.target.value)}
                  min={0}
                  step="any"
                  data-testid="odo-quick-input"
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  data-testid="odo-quick-save"
                >
                  {translate(lang, 'common.save')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setEditingOdo(false);
                    setEditingOdoVehicleId(null);
                  }}
                >
                  {translate(lang, 'common.cancel')}
                </button>
              </form>
            ) : (
              <div className="odo-display-row">
                <div>
                  <span className="odo-value mono" data-testid="cockpit-odometer-value">
                    {formatDisplayDistance(activeVehicle.odometerKm, unitSystem)}
                  </span>
                  <span className="odo-unit">{unitLabels.dist}</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    data-testid="open-tour-modal-btn"
                    onClick={onOpenTourModal}
                  >
                    <Route size={15} color="#38bdf8" />
                    {translate(lang, 'dashboard.logTourBtn')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    data-testid="odo-edit-btn"
                    onClick={() => {
                      setOdoInput(String(toDisplayDistance(activeVehicle.odometerKm, unitSystem)));
                      setEditingOdoVehicleId(activeVehicle.id);
                      setEditingOdo(true);
                    }}
                  >
                    <Edit3 size={15} />
                    {translate(lang, 'dashboard.updateOdo')}
                  </button>
                </div>
              </div>
            )}

            {/* Work 8 (M-06): Separated Inspection & Insurance Expiry Tiles */}
            <div className="cockpit-meta-grid">
              <div className="meta-tile" data-testid="cockpit-inspection-tile">
                <div className="meta-label">{translate(lang, 'dashboard.inspectionDday')}</div>
                <div className="meta-val mono">
                  {inspectionDays !== null && activeVehicle.inspectionExpiryDate ? (
                    <>
                      <span
                        className="nowrap"
                        style={{
                          color:
                            inspectionDays < 0
                              ? 'var(--md-red)'
                              : inspectionDays === 0
                                ? 'var(--md-due)'
                                : inspectionDays <= 30
                                  ? 'var(--md-amber)'
                                  : 'var(--md-green)',
                        }}
                      >
                        {formatDday(inspectionDays)}
                      </span>
                      <span className="nowrap" style={{ fontSize: 12, color: 'var(--md-text-secondary)' }}>
                        {activeVehicle.inspectionExpiryDate}
                      </span>
                    </>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--md-text-muted)' }}>
                      {translate(lang, 'dashboard.inspectionUnset')}
                    </span>
                  )}
                </div>
              </div>
              <div className="meta-tile" data-testid="cockpit-insurance-tile">
                <div className="meta-label">{translate(lang, 'dashboard.insuranceDday')}</div>
                <div className="meta-val mono">
                  {insuranceDays !== null && activeVehicle.insuranceExpiryDate ? (
                    <>
                      <span
                        className="nowrap"
                        style={{
                          color:
                            insuranceDays < 0
                              ? 'var(--md-red)'
                              : insuranceDays === 0
                                ? 'var(--md-due)'
                                : insuranceDays <= 30
                                  ? 'var(--md-amber)'
                                  : 'var(--md-green)',
                        }}
                      >
                        {formatDday(insuranceDays)}
                      </span>
                      <span className="nowrap" style={{ fontSize: 12, color: 'var(--md-text-secondary)' }}>
                        {activeVehicle.insuranceExpiryDate}
                      </span>
                    </>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--md-text-muted)' }}>
                      {translate(lang, 'dashboard.inspectionUnset')}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Work 2 (M-01/F-A/P-03): Unified Upcoming Schedules Card */}
          <div className="card" data-testid="upcoming-schedules-card">
            <div className="section-header" style={{ marginBottom: 10 }}>
              <h3 className="section-title">
                <Bell size={16} color="#fbbf24" />
                {translate(lang, 'dashboard.upcomingTitle')}
              </h3>
              <span className="chip mono">{upcomingSchedules.length}</span>
            </div>
            {upcomingSchedules.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-muted)' }}>
                {translate(lang, 'dashboard.upcomingEmpty')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {upcomingSchedules.slice(0, 6).map((sc) => (
                  <div
                    key={sc.key}
                    data-testid={`upcoming-row-${sc.key}`}
                    style={{
                      background: 'var(--md-surface-high)',
                      borderRadius: 12,
                      padding: '10px 12px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: '1 1 150px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13.5, color: 'var(--md-text-primary)' }}>
                          {sc.vehicleName} · {sc.title}
                        </strong>
                        {sc.severity === 'overdue' && (
                          <span className="status-badge overdue" data-testid="upcoming-delayed-badge">
                            {renderStatusIcon('overdue')}
                            {translate(lang, 'status.delayedBadge')}
                          </span>
                        )}
                        {sc.severity === 'due' && (
                          <span className="status-badge due">
                            {renderStatusIcon('due')}
                            {translate(lang, 'status.due')}
                          </span>
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--md-text-secondary)', marginTop: 3 }}>
                        {[
                          sc.remainingKm !== null
                            ? sc.remainingKm < 0
                              ? translate(lang, 'dashboard.overdueKm', {
                                  km: formatDisplayDistance(Math.abs(sc.remainingKm), unitSystem),
                                  unit: unitLabels.dist,
                                })
                              : translate(lang, 'dashboard.remainingKm', {
                                  km: formatDisplayDistance(sc.remainingKm, unitSystem),
                                  unit: unitLabels.dist,
                                })
                            : null,
                          sc.daysRemaining !== null ? `${formatDday(sc.daysRemaining)} (${sc.dueDate})` : null,
                          sc.estimatedArrivalDate
                            ? translate(lang, 'dashboard.paceEta', { date: sc.estimatedArrivalDate })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ minHeight: 38, padding: '0 10px', fontSize: 12 }}
                      onClick={() => onSnoozeSchedule(sc.key, 3)}
                      data-testid={`snooze-schedule-${sc.key}`}
                    >
                      {translate(lang, 'dashboard.snooze3d')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Disclaimer */}
          <div className="disclaimer-box">
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{translate(lang, 'common.disclaimer')}</span>
          </div>
        </div>

        {/* Right Pane: Maintenance Checklist & Timeline */}
        <div className="adaptive-stack">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="seg-tabs" style={{ flex: '1 1 200px' }}>
              <button
                type="button"
                className={`seg-tab ${subTab === 'gauges' ? 'active' : ''}`}
                onClick={() => setSubTab('gauges')}
                data-testid="tab-gauges"
              >
                <Gauge size={15} />
                {translate(lang, 'dashboard.viewGauges')}
              </button>
              <button
                type="button"
                className={`seg-tab ${subTab === 'timeline' ? 'active' : ''}`}
                onClick={() => setSubTab('timeline')}
                data-testid="tab-timeline"
              >
                <History size={15} />
                {translate(lang, 'dashboard.viewTimeline')} ({maintenanceOnlyCount})
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={openAddItem}
              data-testid="add-custom-item-btn"
            >
              <Plus size={16} />
              {translate(lang, 'dashboard.addCustomItem')}
            </button>
          </div>

          {subTab === 'gauges' ? (
            <div className="gauge-grid" data-testid="gauge-list">
              {evaluatedItems.map(({ item, eval: ev }) => {
                const displayName = resolveMaintenanceItemName(item, lang);
                const cycleParts: string[] = [];
                if (item.intervalKm) {
                  cycleParts.push(
                    translate(lang, 'dashboard.everyKm', {
                      km: formatDisplayDistance(item.intervalKm, unitSystem),
                      unit: unitLabels.dist,
                    }),
                  );
                }
                if (item.intervalMonths) {
                  cycleParts.push(translate(lang, 'dashboard.everyMonths', { m: item.intervalMonths }));
                }
                const isHybrid = Boolean(item.intervalKm && item.intervalMonths);
                const iconStatusClass = ev.status === 'unconfigured' ? 'normal' : ev.status;

                return (
                  <div
                    key={item.id}
                    className={`gauge-card status-${ev.status}`}
                    data-testid={`gauge-card-${item.id}`}
                  >
                    <div className="gauge-top">
                      <div className="gauge-title-wrap">
                        <div
                          className={`gauge-icon-box ${iconStatusClass}`}
                          style={
                            ev.status === 'unconfigured'
                              ? { background: 'var(--md-surface-control)', color: 'var(--md-text-secondary)' }
                              : undefined
                          }
                        >
                          {renderItemIcon(item.icon)}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="gauge-name">{displayName}</div>
                          <div className="gauge-cycle">{cycleParts.join(' · ')}</div>
                        </div>
                      </div>

                      {/* P0-1, P0-3, M-05 & U-04 Status Badge: Color + Icon + Text */}
                      {ev.status === 'unconfigured' ? (
                        <span className="status-badge unconfigured" data-testid={`status-badge-${item.id}`}>
                          {renderStatusIcon('unconfigured')}
                          {translate(lang, 'status.unconfigured')}
                        </span>
                      ) : ev.isDeadlineOnly ? (
                        <span className={`status-badge ${ev.status}`} data-testid={`status-badge-${item.id}`}>
                          {renderStatusIcon(ev.status)}
                          {ev.status === 'overdue'
                            ? translate(lang, 'status.deadlineOverdue')
                            : ev.status === 'due'
                              ? translate(lang, 'status.deadlineDue')
                              : translate(lang, `status.${ev.status}`)}
                        </span>
                      ) : (
                        <span className={`status-badge ${ev.status}`} data-testid={`status-badge-${item.id}`}>
                          {renderStatusIcon(ev.status)}
                          {translate(lang, `status.${ev.status}`)}{' '}
                          {ev.status === 'overdue' && ev.rawPercent !== null && ev.rawPercent > 100
                            ? '100%+'
                            : `${ev.displayPercent ?? 0}%`}
                        </span>
                      )}
                    </div>

                    {/* P0-1: Unconfigured State — NO fake progress bar, clear CTA to enter baseline */}
                    {ev.status === 'unconfigured' ? (
                      <div style={{ fontSize: 13, color: 'var(--md-text-secondary)' }} data-testid={`unconfigured-hint-${item.id}`}>
                        {ev.isDeadlineOnly
                          ? translate(lang, 'dashboard.unconfiguredDeadlineHint')
                          : translate(lang, 'dashboard.unconfiguredHint')}
                      </div>
                    ) : ev.isDeadlineOnly ? (
                      /* P0-3: Deadline-only item — NO % gauge bar, ONLY D-Day + Date! */
                      <div className="gauge-metrics" data-testid={`deadline-only-metrics-${item.id}`}>
                        <span
                          className="mono nowrap"
                          style={{
                            fontSize: 15,
                            fontWeight: 700,
                            color:
                              (ev.daysRemaining ?? 0) <= 0
                                ? 'var(--md-red)'
                                : (ev.daysRemaining ?? 0) <= 30
                                  ? 'var(--md-amber)'
                                  : 'var(--md-green)',
                          }}
                        >
                          {ev.daysRemaining !== null ? formatDday(ev.daysRemaining) : '—'}
                          {ev.dueDate ? ` · ${ev.dueDate}` : ''}
                        </span>
                      </div>
                    ) : (
                      /* Configured Consumable Item — Progress bar + remaining km/days */
                      <>
                        <div
                          className="gauge-bar-track"
                          role="progressbar"
                          aria-valuenow={ev.progressPercent ?? 0}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className={`gauge-bar-fill ${ev.status}`}
                            style={{ width: `${ev.progressPercent ?? 0}%` }}
                          />
                        </div>

                        <div className="gauge-metrics">
                          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                            {ev.remainingKm !== null && (
                              <span
                                className="mono nowrap"
                                style={{ color: ev.remainingKm < 0 ? 'var(--md-red)' : 'var(--md-text-primary)', fontWeight: 700 }}
                              >
                                {ev.remainingKm >= 0
                                  ? translate(lang, 'dashboard.remainingKm', {
                                      km: formatDisplayDistance(ev.remainingKm, unitSystem),
                                      unit: unitLabels.dist,
                                    })
                                  : translate(lang, 'dashboard.overdueKm', {
                                      km: formatDisplayDistance(Math.abs(ev.remainingKm), unitSystem),
                                      unit: unitLabels.dist,
                                    })}
                              </span>
                            )}
                            {ev.daysRemaining !== null && (
                              <span
                                className="mono nowrap"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  color:
                                    ev.daysRemaining <= 0
                                      ? 'var(--md-red)'
                                      : ev.daysRemaining <= 30
                                        ? 'var(--md-amber)'
                                        : 'var(--md-text-secondary)',
                                  fontWeight: 700,
                                }}
                              >
                                <Clock size={12} />
                                {formatDday(ev.daysRemaining)}
                              </span>
                            )}
                          </div>
                          {item.lastReplacedDate && (
                            <span className="mono nowrap" style={{ fontSize: 12, color: 'var(--md-text-muted)' }}>
                              {translate(lang, 'dashboard.lastReplaced')}: {item.lastReplacedDate}
                            </span>
                          )}
                        </div>
                        {isHybrid && (
                          <div style={{ fontSize: 11.5, color: 'var(--md-text-muted)' }}>
                            {translate(lang, 'dashboard.reachingFirstHint')}
                          </div>
                        )}
                      </>
                    )}

                    {/* Actions */}
                    <div className="gauge-actions">
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => openEditItem(item)}
                          aria-label={translate(lang, 'common.edit')}
                        >
                          <Edit3 size={15} />
                          {translate(lang, 'common.edit')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => onToggleItemHidden(item.id, true)}
                          aria-label={translate(lang, 'dashboard.hideItemBtn')}
                          title={translate(lang, 'dashboard.hideItemBtn')}
                          data-testid={`hide-item-${item.id}`}
                        >
                          <EyeOff size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => onDeleteItem(item.id)}
                          aria-label={translate(lang, 'common.delete')}
                          data-testid={`delete-item-${item.id}`}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>

                      {ev.status === 'unconfigured' ? (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => openEditItem(item)}
                          data-testid={`configure-item-${item.id}`}
                        >
                          <Edit3 size={15} />
                          {ev.isDeadlineOnly
                            ? translate(lang, 'dashboard.enterDueDate')
                            : translate(lang, 'dashboard.enterPrevRecord')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-success"
                          onClick={() => openCompleteSheet(item)}
                          data-testid={`mark-done-${item.id}`}
                        >
                          <CheckCircle2 size={16} />
                          {item.isInspection
                            ? translate(lang, 'dashboard.markInspectionDone')
                            : translate(lang, 'dashboard.markDone')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* M-04: Per-Vehicle Collapsible Hidden Items Recovery Section */}
              {hiddenItems.length > 0 && (
                <details className="card hidden-items-details" data-testid="hidden-items-section">
                  <summary className="hidden-items-summary" data-testid="hidden-items-summary">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <EyeOff size={15} color="var(--md-text-muted)" />
                      {translate(lang, 'dashboard.hiddenItemsTitle', { count: hiddenItems.length })}
                    </span>
                  </summary>
                  <p style={{ margin: '10px 0 12px', fontSize: 12.5, color: 'var(--md-text-muted)' }}>
                    {translate(lang, 'dashboard.hiddenItemsHint')}
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {hiddenItems.map((hItem) => (
                      <div
                        key={hItem.id}
                        data-testid={`hidden-item-row-${hItem.id}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '10px 12px',
                          background: 'var(--md-surface-high)',
                          borderRadius: 12,
                        }}
                      >
                        <span style={{ fontSize: 13.5, fontWeight: 600 }}>
                          {resolveMaintenanceItemName(hItem, lang)}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ minHeight: 40, padding: '0 12px', fontSize: 12.5 }}
                          onClick={() => onToggleItemHidden(hItem.id, false)}
                          data-testid={`restore-hidden-item-${hItem.id}`}
                        >
                          <Eye size={14} />
                          {translate(lang, 'dashboard.showItemBtn')}
                        </button>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          ) : (
            /* T-01 & P-07: Maintenance-Only History Timeline with Item/Period Filters & Year-Month Groups */
            <div className="card" data-testid="maintenance-timeline">
              <div className="history-filter-bar" style={{ marginBottom: 14 }}>
                <div className="search-input-wrap">
                  <Search size={15} className="search-input-icon" />
                  <input
                    type="search"
                    className="input search-input"
                    value={maintSearchInput}
                    onChange={(e) => setMaintSearchInput(e.target.value)}
                    placeholder={translate(lang, 'history.searchPlaceholderMaint')}
                    data-testid="maint-search-input"
                  />
                  {maintSearchInput && (
                    <button
                      type="button"
                      className="search-clear-btn"
                      aria-label={translate(lang, 'history.resetFilters')}
                      onClick={() => setMaintSearchInput('')}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                <div className="filter-scroll-row" data-testid="maint-filter-controls">
                  <select
                    className="filter-select"
                    value={maintItemFilter}
                    onChange={(e) => setMaintItemFilter(e.target.value)}
                    data-testid="maint-item-filter"
                    aria-label={translate(lang, 'history.itemAll')}
                  >
                    <option value="all">{translate(lang, 'history.itemAll')}</option>
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {resolveMaintenanceItemName(it, lang)}
                      </option>
                    ))}
                  </select>

                  {MAINT_PERIOD_OPTIONS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`filter-chip ${maintPeriod === p.id ? 'active' : ''}`}
                      data-testid={`maint-period-${p.id}`}
                      onClick={() => setMaintPeriod(p.id)}
                    >
                      {translate(lang, p.key)}
                    </button>
                  ))}

                  {maintHistoryResult.isFiltered && (
                    <button
                      type="button"
                      className="filter-chip"
                      onClick={() => {
                        setMaintPeriod('all');
                        setMaintItemFilter('all');
                        setMaintSearchInput('');
                      }}
                    >
                      {translate(lang, 'history.resetFilters')}
                    </button>
                  )}
                </div>

                {maintHistoryResult.isFiltered && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="chip amber" data-testid="maint-filtered-badge">
                      {translate(lang, 'history.filteredBadge', { count: maintHistoryResult.count })}
                    </span>
                    {maintHistoryResult.totalCost > 0 && (
                      <span className="chip mono">
                        {translate(lang, 'history.filteredTotalSpend')}: {formatMoney(maintHistoryResult.totalCost, currency)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {maintHistoryResult.groups.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--md-text-secondary)', textAlign: 'center', padding: '16px 6px' }}>
                  {maintHistoryResult.isFiltered
                    ? translate(lang, 'history.noMatches')
                    : translate(lang, 'dashboard.noLogsYet')}
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {maintHistoryResult.groups.map((group) => (
                    <div key={group.yearMonth} className="month-group" data-testid={`maint-group-${group.yearMonth}`}>
                      <div className="month-group-header">
                        <span>{formatYearMonthHeader(group.yearMonth, lang)}</span>
                        <span className="mono">{group.logs.length}</span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        {group.logs.map((log) => {
                          const localizedLogName = resolveMaintenanceLogName(log, items, lang);
                          return (
                            <div
                              key={log.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 10,
                                paddingBottom: 12,
                                borderBottom: '1px solid var(--md-divider)',
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: 14.5, fontWeight: 700 }}>{localizedLogName}</span>
                                </div>
                                <div className="mono nowrap" style={{ fontSize: 12, color: 'var(--md-text-secondary)', marginTop: 2 }}>
                                  {log.replacedDate} · {formatDisplayDistance(log.replacedKm, unitSystem)} {unitLabels.dist}
                                </div>
                                {log.memo && (
                                  <div style={{ fontSize: 12.5, color: 'var(--md-text-primary)', marginTop: 4 }}>
                                    {log.memo}
                                  </div>
                                )}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                                {log.cost !== null && log.cost !== undefined && log.cost > 0 && (
                                  <span className="chip amber mono">
                                    {formatMoney(log.cost, log.currency ?? currency)}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-ghost"
                                  onClick={() => openEditLogModal(log)}
                                  aria-label={translate(lang, 'common.edit')}
                                  data-testid={`edit-log-${log.id}`}
                                >
                                  <Edit3 size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost"
                                  onClick={() => onDeleteMaintenanceLog(log.id)}
                                  aria-label={translate(lang, 'common.delete')}
                                  data-testid={`delete-log-${log.id}`}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* P0-4 & U-01: Maintenance Completion Confirmation Sheet Modal */}
      {completingItem && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          data-testid="complete-confirm-modal"
          onClick={() => {
            void requestCloseCompleteModal();
          }}
        >
          <div ref={completeModalRef} className="modal-card" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <form className="form-grid" noValidate onSubmit={handleConfirmCompleteSubmit}>
            <h3 style={{ margin: 0, fontSize: 17 }}>
              {translate(lang, 'dashboard.completeModal.title', {
                name: resolveMaintenanceItemName(completingItem, lang),
              })}
            </h3>
            <div className="form-grid">
              <div className="form-row-2">
                <div className="field">
                  <label>{translate(lang, 'dashboard.completeModal.date')}</label>
                  <DateInput
                    testId="complete-date-input"
                    lang={lang}
                    value={compDate}
                    max={today}
                    onChange={(val) => {
                      setCompDate(val);
                      if (completingItem.isInspection && completingItem.intervalMonths && val) {
                        setCompNextDue(addMonthsIsoDate(val, completingItem.intervalMonths));
                      }
                    }}
                  />
                </div>
                <div className="field">
                  <label>{translate(lang, 'dashboard.completeModal.odometer', { unit: unitLabels.dist })}</label>
                  <input
                    type="number"
                    className="input mono"
                    min={0}
                    data-testid="complete-km-input"
                    value={compKm}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => setCompKm(e.target.value)}
                  />
                </div>
              </div>

              {completingItem.isInspection && (
                <div className="field">
                  <label>{translate(lang, 'dashboard.completeModal.nextDueDate')}</label>
                  <DateInput
                    testId="complete-next-due-input"
                    lang={lang}
                    value={compNextDue}
                    onChange={setCompNextDue}
                  />
                </div>
              )}

              <div className="field">
                <label>{translate(lang, 'dashboard.completeModal.cost', { currency: sym })}</label>
                <input
                  type="number"
                  className="input mono"
                  min={0}
                  step="any"
                  data-testid="complete-cost-input"
                  value={compCost}
                  onWheel={(e) => e.currentTarget.blur()}
                  onChange={(e) => setCompCost(e.target.value)}
                  placeholder="0"
                />
              </div>

              <div className="field">
                <label>{translate(lang, 'dashboard.completeModal.memo')}</label>
                <input
                  type="text"
                  className="input"
                  data-testid="complete-memo-input"
                  value={compMemo}
                  onChange={(e) => setCompMemo(e.target.value)}
                  placeholder={translate(lang, 'dashboard.completeModal.memoPlaceholder')}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={() => {
                  void requestCloseCompleteModal();
                }}
              >
                {translate(lang, 'common.cancel')}
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ flex: 2 }}
                data-testid="complete-confirm-submit-btn"
              >
                {translate(lang, 'dashboard.completeModal.confirmBtn')}
              </button>
            </div>
            </form>
          </div>
        </div>
      )}

      {/* P0-4 & U-01: Maintenance Log Edit Modal */}
      {editingLog && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          data-testid="edit-log-modal"
          onClick={() => {
            void requestCloseLogModal();
          }}
        >
          <div ref={logModalRef} className="modal-card" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <form className="form-grid" noValidate onSubmit={handleSaveLogEdit}>
            <h3 style={{ margin: 0, fontSize: 17 }}>{translate(lang, 'dashboard.logModal.titleEdit')}</h3>
            <div className="form-grid">
              <div className="form-row-2">
                <div className="field">
                  <label>{translate(lang, 'dashboard.completeModal.date')}</label>
                  <DateInput lang={lang} value={logDate} max={today} onChange={setLogDate} />
                </div>
                <div className="field">
                  <label>{translate(lang, 'dashboard.completeModal.odometer', { unit: unitLabels.dist })}</label>
                  <input
                    type="number"
                    className="input mono"
                    min={0}
                    value={logKm}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => setLogKm(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label>{translate(lang, 'dashboard.completeModal.cost', { currency: sym })}</label>
                <input
                  type="number"
                  className="input mono"
                  min={0}
                  step="any"
                  value={logCost}
                  onWheel={(e) => e.currentTarget.blur()}
                  onChange={(e) => setLogCost(e.target.value)}
                />
              </div>
              <div className="field">
                <label>{translate(lang, 'dashboard.completeModal.memo')}</label>
                <input
                  type="text"
                  className="input"
                  value={logMemo}
                  onChange={(e) => setLogMemo(e.target.value)}
                />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={() => {
                  void requestCloseLogModal();
                }}
              >
                {translate(lang, 'common.cancel')}
              </button>
              <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                {translate(lang, 'common.save')}
              </button>
            </div>
            </form>
          </div>
        </div>
      )}

      {/* Add/Edit Maintenance Item Modal (U-01: role=dialog, Esc, Focus Trap, Draft Restore) */}
      {itemModalOpen && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          data-testid="custom-item-modal"
          onClick={() => {
            void requestCloseItemModal();
          }}
        >
          <div ref={itemModalRef} className="modal-card" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <form className="form-grid" noValidate onSubmit={handleSaveItemSubmit}>
              <h3 style={{ margin: 0, fontSize: 17 }}>
                {editingItem
                  ? translate(lang, 'dashboard.itemForm.titleEdit')
                  : translate(lang, 'dashboard.itemForm.titleAdd')}
              </h3>
              {itemDraftRestoredAt && (
                <div className="draft-restored-banner" data-testid="item-draft-banner">
                  <span>
                    {translate(lang, 'common.draftRestored', {
                      time: formatDraftSavedTime(itemDraftRestoredAt),
                    })}
                  </span>
                  <button
                    type="button"
                    className="btn-link-inline"
                    onClick={() => {
                      if (activeVehicle) {
                        clearFormDraft(buildItemDraftKey(activeVehicle.id, editingItem?.id));
                      }
                      const b = itemBaselineRef.current;
                      setFormName(b.formName);
                      setFormIntervalKm(b.formIntervalKm);
                      setFormIntervalMonths(b.formIntervalMonths);
                      setFormLastKm(b.formLastKm);
                      setFormLastDate(b.formLastDate);
                      setFormDueOverride(b.formDueOverride);
                      setItemDraftRestoredAt(null);
                    }}
                  >
                    {translate(lang, 'common.clearDraft')}
                  </button>
                </div>
              )}
            <div className="form-grid">
              <div className="field">
                <label>{translate(lang, 'dashboard.itemForm.name')}</label>
                <input
                  className="input"
                  data-testid="item-form-name"
                  value={formName}
                  onChange={(e) => {
                    setFormName(e.target.value);
                    setItemFormError(null);
                  }}
                  placeholder={translate(lang, 'dashboard.itemForm.namePlaceholder')}
                />
              </div>
              <div className="form-row-2">
                <div className="field">
                  <label>{translate(lang, 'dashboard.itemForm.intervalKm', { unit: unitLabels.dist })}</label>
                    <input
                      type="number"
                      className="input mono"
                      min={1}
                      placeholder={translate(lang, 'common.exampleVal', { val: '5000' })}
                      value={formIntervalKm}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => {
                        setFormIntervalKm(e.target.value);
                        setItemFormError(null);
                      }}
                    />
                  </div>
                  <div className="field">
                    <label>{translate(lang, 'dashboard.itemForm.intervalMonths')}</label>
                    <input
                      type="number"
                      className="input mono"
                      min={1}
                      placeholder={translate(lang, 'common.exampleVal', { val: '12' })}
                      value={formIntervalMonths}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => {
                        setFormIntervalMonths(e.target.value);
                        setItemFormError(null);
                      }}
                    />
                  </div>
                </div>
                {!editingItem?.isInspection && (
                  <div className="form-row-2">
                    <div className="field">
                      <label>{translate(lang, 'dashboard.itemForm.lastReplacedKm', { unit: unitLabels.dist })}</label>
                      <input
                        type="number"
                        className="input mono"
                        min={0}
                        placeholder={translate(lang, 'common.exampleVal', {
                          val: String(Math.round(toDisplayDistance(activeVehicle.odometerKm, unitSystem))),
                        })}
                        data-testid="item-form-last-km"
                      value={formLastKm}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => setFormLastKm(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>{translate(lang, 'dashboard.itemForm.lastReplacedDate')}</label>
                    <DateInput
                      testId="item-form-last-date"
                      lang={lang}
                      value={formLastDate}
                      max={today}
                      onChange={setFormLastDate}
                    />
                  </div>
                </div>
              )}
              <div className="field">
                <label>{translate(lang, 'dashboard.itemForm.dueDateOverride')}</label>
                <DateInput
                  testId="item-form-due-override"
                  lang={lang}
                  value={formDueOverride}
                  onChange={(val) => {
                    setFormDueOverride(val);
                    setItemFormError(null);
                  }}
                />
              </div>

              {itemFormError && (
                <div className="field-error" data-testid="item-form-error">
                  {itemFormError}
                </div>
              )}

              <div className="disclaimer-box">
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{translate(lang, 'common.disclaimer')}</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                data-testid="item-form-cancel"
                onClick={() => {
                  void requestCloseItemModal();
                }}
              >
                {translate(lang, 'common.cancel')}
              </button>
              <button type="submit" className="btn btn-primary" style={{ flex: 1 }} data-testid="item-form-submit">
                {translate(lang, 'common.save')}
              </button>
            </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
