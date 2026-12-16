import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Fuel, Gauge, Moon, Route, Settings as SettingsIcon, Sun, Warehouse } from 'lucide-react';
import type {
  AdState,
  AppSettings,
  BackupPayload,
  CurrencyCode,
  FuelLog,
  FuelType,
  GoogleDriveSession,
  LanguageCode,
  MaintenanceItem,
  MaintenanceLog,
  ScheduledReminder,
  ThemeMode,
  UnitSystem,
  Vehicle,
  VehicleType,
} from './types/models';
import {
  createDefaultAdState,
  createDefaultSettings,
  localDb,
} from './db/storage';
import {
  buildPresetItemsForVehicle,
  completeMaintenanceReplacement,
  createTourLogEntry,
  formatIsoDateUtc,
  getTodayIsoDate,
  isTourLog,
  migrateSnapshotData,
  parseIsoDateUtc,
  PRESETS,
  resolveMaintenanceItemName,
  resolveMaintenanceLogName,
} from './engine/maintenanceEngine';
import {
  formatDisplayDistance,
  fromDisplayDistance,
  getUnitLabels,
  toDisplayVolume,
} from './utils/unitUtils';
import {
  canShowInterstitialOnEvent,
  computeReportUnlockExpiryIso,
  initializeNativeAdMob,
  isExtraVehiclesUnlocked,
  isReportUnlocked,
  recordInterstitialShown,
  triggerNativeInterstitial,
  triggerNativeRewarded,
} from './services/adMobService';
import {
  buildUnifiedReminders,
  buildUpcomingSchedules,
  checkNotificationPermissionStatus,
  clearOverdueDedupForItem,
  diagnoseReminderEligibility,
  resyncNotifications,
} from './services/notificationService';
import {
  createBackupPayload,
  exportBackupToFile,
  parseAndValidateBackupJson,
  summarizeBackupPayload,
} from './services/backupService';
import {
  isWeeklyDriveAutoBackupDue,
  restoreBackupFromGoogleDrive,
  signInGoogleDrive,
  signOutGoogleDrive,
  uploadBackupToGoogleDrive,
} from './services/googleDriveBackupService';
import {
  exportReportCsvFile,
  openPrintablePdfReport,
  type ExportMaskOptions,
} from './services/exportService';
import { translate } from './i18n/i18n';
import { DashboardScreen } from './components/DashboardScreen';
import { GarageScreen } from './components/GarageScreen';
import { FuelScreen } from './components/FuelScreen';
import { TourScreen } from './components/TourScreen';
import { TourModal } from './components/TourModal';
import { SettingsScreen } from './components/SettingsScreen';
import { formatLocalDateTime } from './utils/dateTimeUtils';
import {
  AdMobBottomBanner,
  InterstitialAdModal,
  RewardedAdModal,
} from './components/AdModals';
import { DateInput } from './components/DateInput';
import { ConfirmModal, type ConfirmDialogOptions } from './components/ConfirmModal';
import { useAccessibleModal } from './hooks/useAccessibleModal';
import { dispatchAndroidBackButton } from './utils/backButtonStack';

type MainTab = 'dashboard' | 'garage' | 'fuel' | 'tour' | 'settings';
type RewardTarget = 'extraVehicles' | 'monthlyChart' | null;

interface ToastState {
  id: number;
  text: string;
  isError?: boolean;
  onUndo?: () => Promise<void> | void;
}

export const App: React.FC = () => {
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<MainTab>('dashboard');
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [maintenanceItems, setMaintenanceItems] = useState<MaintenanceItem[]>([]);
  const [maintenanceLogs, setMaintenanceLogs] = useState<MaintenanceLog[]>([]);
  const [fuelLogs, setFuelLogs] = useState<FuelLog[]>([]);
  const [settings, setSettings] = useState<AppSettings>(createDefaultSettings());
  const [adState, setAdState] = useState<AdState>(createDefaultAdState());
  const [reminders, setReminders] = useState<ScheduledReminder[]>([]);
  const [notificationPermission, setNotificationPermission] = useState<'granted' | 'denied' | 'unknown'>('unknown');

  const [toast, setToast] = useState<ToastState | null>(null);
  const [interstitialOpen, setInterstitialOpen] = useState(false);
  const [rewardTarget, setRewardTarget] = useState<RewardTarget>(null);
  const [rewardError, setRewardError] = useState<string | null>(null);
  const [rewardBusy, setRewardBusy] = useState(false);
  const [googleSession, setGoogleSession] = useState<GoogleDriveSession | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);

  // T-01: Shared Tour Create/Edit Modal state (shared by Cockpit quick button & Tour tab)
  const [tourModalOpen, setTourModalOpen] = useState(false);
  const [editingTourLog, setEditingTourLog] = useState<MaintenanceLog | null>(null);

  // M-04: Bulk post-registration onboarding modal for ALL default consumables + hide toggle
  const [onboardingVehicleId, setOnboardingVehicleId] = useState<string | null>(null);
  const [onboardingDrafts, setOnboardingDrafts] = useState<
    Record<string, { km: string; date: string; hidden: boolean }>
  >({});

  // M3 In-app Confirmation Modal (replaces all native window.confirm dialogs)
  const [confirmState, setConfirmState] = useState<ConfirmDialogOptions | null>(null);
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const requestConfirm = useCallback((options: ConfirmDialogOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      if (confirmResolverRef.current) {
        confirmResolverRef.current(false);
      }
      confirmResolverRef.current = resolve;
      setConfirmState(options);
    });
  }, []);

  const handleConfirmResolve = useCallback((confirmed: boolean) => {
    const resolver = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmState(null);
    resolver?.(confirmed);
  }, []);

  // Track natural tab switches for P0-7 navigation-only interstitials
  const tabTransitionsRef = useRef(0);

  // Work 1 (U-01) & Work 5 (U-06): Track unsaved form input across screens
  const dirtyFormsRef = useRef<Record<string, boolean>>({});
  const handleDirtyChange = useCallback((formKey: string, isDirty: boolean) => {
    if (isDirty) {
      dirtyFormsRef.current[formKey] = true;
    } else {
      delete dirtyFormsRef.current[formKey];
    }
  }, []);
  const hasAnyUnsavedFormInput = useCallback(
    () => Object.values(dirtyFormsRef.current).some(Boolean),
    [],
  );

  const onDashboardDirtyChange = useCallback(
    (dirty: boolean) => handleDirtyChange('dashboard', dirty),
    [handleDirtyChange],
  );
  const onGarageDirtyChange = useCallback(
    (dirty: boolean) => handleDirtyChange('garage', dirty),
    [handleDirtyChange],
  );
  const onFuelDirtyChange = useCallback(
    (dirty: boolean) => handleDirtyChange('fuel', dirty),
    [handleDirtyChange],
  );
  const onTourDirtyChange = useCallback(
    (dirty: boolean) => handleDirtyChange('tour', dirty),
    [handleDirtyChange],
  );

  // Accessible modal for post-registration onboarding sheet
  const onboardingModalRef = useAccessibleModal(Boolean(onboardingVehicleId), () => {
    setOnboardingVehicleId(null);
  });

  const showToast = useCallback(
    (text: string, options?: { isError?: boolean; onUndo?: () => Promise<void> | void }) => {
      setToast({
        id: Date.now() + Math.random(),
        text,
        isError: options?.isError,
        onUndo: options?.onUndo,
      });
    },
    [],
  );

  const showSimpleToast = useCallback(
    (text: string, isError = false) => {
      showToast(text, { isError });
    },
    [showToast],
  );

  useEffect(() => {
    if (!toast) return;
    const duration = toast.onUndo ? 6000 : 3500;
    const t = setTimeout(() => setToast(null), duration);
    return () => clearTimeout(t);
  }, [toast]);

  // Boot offline database & run safe non-destructive migration
  useEffect(() => {
    let mounted = true;
    (async () => {
      await localDb.init();
      const snap = await localDb.loadSnapshot();
      if (!mounted) return;
      const migrated = migrateSnapshotData({
        vehicles: snap.vehicles,
        maintenanceItems: snap.maintenanceItems,
        maintenanceLogs: snap.maintenanceLogs,
      });
      setVehicles(migrated.vehicles);
      setMaintenanceItems(migrated.maintenanceItems);
      setMaintenanceLogs(migrated.maintenanceLogs);
      setFuelLogs(snap.fuelLogs);
      setSettings(snap.settings);
      setAdState(snap.adState);
      setReminders(snap.settings.notificationsEnabled ? snap.reminders : []);
      document.documentElement.lang = snap.settings.language;
      document.documentElement.dataset.theme = snap.settings.theme ?? 'dark';
      const perm = await checkNotificationPermissionStatus();
      if (mounted) setNotificationPermission(perm);
      setReady(true);
      await initializeNativeAdMob();
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const lang = settings.language;
  const themeMode: ThemeMode = settings.theme ?? 'dark';
  const unitSystem: UnitSystem = settings.unitSystem ?? 'metric';
  const unitLabels = getUnitLabels(unitSystem);

  const activeVehicle = useMemo(() => {
    if (vehicles.length === 0) return null;
    if (settings.selectedVehicleId) {
      const found = vehicles.find((v) => v.id === settings.selectedVehicleId);
      if (found) return found;
    }
    const firstBike = vehicles.find((v) => v.type === 'bike');
    return firstBike ?? vehicles[0];
  }, [vehicles, settings.selectedVehicleId]);

  const activeItems = useMemo(
    () => (activeVehicle ? maintenanceItems.filter((i) => i.vehicleId === activeVehicle.id) : []),
    [maintenanceItems, activeVehicle],
  );

  const activeMaintenanceLogs = useMemo(
    () => (activeVehicle ? maintenanceLogs.filter((l) => l.vehicleId === activeVehicle.id) : []),
    [maintenanceLogs, activeVehicle],
  );

  const activeFuelLogs = useMemo(
    () => (activeVehicle ? fuelLogs.filter((f) => f.vehicleId === activeVehicle.id) : []),
    [fuelLogs, activeVehicle],
  );

  // Work 2 (M-01/F-A/P-03) & Work 8 (M-06): Unified upcoming schedules across all vehicles
  const upcomingSchedules = useMemo(
    () =>
      buildUpcomingSchedules({
        vehicles,
        maintenanceItems,
        fuelLogs,
        maintenanceLogs,
        language: lang,
        disabledKeys: settings.disabledReminderKeys ?? [],
        snoozedReminders: settings.snoozedReminders ?? {},
      }),
    [vehicles, maintenanceItems, fuelLogs, maintenanceLogs, lang, settings.disabledReminderKeys, settings.snoozedReminders],
  );

  const persistSettings = useCallback(async (next: AppSettings) => {
    setSettings(next);
    document.documentElement.lang = next.language;
    document.documentElement.dataset.theme = next.theme ?? 'dark';
    await localDb.saveMeta('settings', next);
  }, []);

  const persistAdState = useCallback(async (next: AdState) => {
    setAdState(next);
    await localDb.saveMeta('adState', next);
  }, []);

  const refreshReminders = useCallback(
    async (
      nextVehicles: Vehicle[],
      nextLang: LanguageCode,
      enabled: boolean,
      cancelledIds: number[] = [],
      extra?: {
        items?: MaintenanceItem[];
        disabledKeys?: string[];
        snoozedReminders?: Record<string, string>;
        reminderTime?: string;
      },
    ) => {
      const { reminders: scheduled, permissionStatus } = await resyncNotifications(
        nextVehicles,
        nextLang,
        enabled,
        cancelledIds,
        {
          maintenanceItems: extra?.items ?? maintenanceItems,
          disabledKeys: extra?.disabledKeys ?? settings.disabledReminderKeys ?? [],
          snoozedReminders: extra?.snoozedReminders ?? settings.snoozedReminders ?? {},
          reminderTime: extra?.reminderTime ?? settings.reminderTime ?? '09:00',
        },
      );
      setReminders(scheduled);
      setNotificationPermission(permissionStatus);
      await localDb.saveMeta('reminders', scheduled);
      return scheduled;
    },
    [maintenanceItems, settings.disabledReminderKeys, settings.snoozedReminders, settings.reminderTime],
  );

  // P0-7 & U-01 & U-06 & M-09 & Patch 2:
  // - Prompt confirmation before leaving a tab with unsaved form input (draft stays auto-saved)
  // - Interstitials are strictly forbidden while dirty, navigating to Settings, or on back navigation
  const handleSwitchTab = useCallback(
    async (nextTab: MainTab, options?: { isBackNavigation?: boolean }) => {
      if (nextTab === activeTab) return;
      const hadUnsavedInput = hasAnyUnsavedFormInput();
      if (hadUnsavedInput) {
        const ok = await requestConfirm({
          title: translate(lang, 'common.unsavedLeaveTitle'),
          message: translate(lang, 'common.confirmLeaveDirtyTab'),
          confirmLabel: translate(lang, 'common.leaveTabConfirm'),
          tone: 'warning',
        });
        if (!ok) return;
      }

      setActiveTab(nextTab);
      tabTransitionsRef.current += 1;

      const totalRecords = fuelLogs.length + maintenanceLogs.length;
      if (
        canShowInterstitialOnEvent('tab_transition', adState, {
          totalRecords,
          tabTransitions: tabTransitionsRef.current,
          hasUnsavedFormInput: hadUnsavedInput,
          targetTab: nextTab,
          isBackNavigation: Boolean(options?.isBackNavigation),
        })
      ) {
        const updated = recordInterstitialShown(adState);
        await persistAdState(updated);
        if (Capacitor.isNativePlatform()) {
          await triggerNativeInterstitial();
        } else {
          setInterstitialOpen(true);
        }
      }
    },
    [
      activeTab,
      adState,
      fuelLogs.length,
      hasAnyUnsavedFormInput,
      lang,
      maintenanceLogs.length,
      persistAdState,
      requestConfirm,
    ],
  );

  // Patch 2: Official @capacitor/app Android hardware/gesture back button integration
  // Priority: 1) Close topmost modal/drawer/confirm -> 2) Return to Cockpit home (no interstitial) -> 3) Exit app
  const activeTabRef = useRef<MainTab>(activeTab);
  activeTabRef.current = activeTab;
  const handleSwitchTabRef = useRef(handleSwitchTab);
  handleSwitchTabRef.current = handleSwitchTab;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | null = null;

    void CapacitorApp.addListener('backButton', () => {
      void dispatchAndroidBackButton({
        activeTab: activeTabRef.current,
        navigateHome: () => handleSwitchTabRef.current('dashboard', { isBackNavigation: true }),
        exitApp: () => CapacitorApp.exitApp(),
      });
    }).then((listener) => {
      if (disposed) {
        void listener.remove();
      } else {
        handle = listener;
      }
    });

    return () => {
      disposed = true;
      void handle?.remove();
    };
  }, []);

  // Vehicle Handlers (M-06 separated inspection/insurance + structured specs)
  const handleCreateVehicle = async (input: {
    type: VehicleType;
    name: string;
    odometerKm: number;
    inspectionExpiryDate: string | null;
    insuranceExpiryDate: string | null;
    purchaseDate: string | null;
    fuelType: FuelType | null;
    tankCapacityL: number | null;
    modelYear: number | null;
    displacementCc: number | null;
    photoDataUrl: string | null;
  }) => {
    const nowIso = new Date().toISOString();
    const vehicle: Vehicle = {
      id: `veh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: input.type,
      name: input.name,
      odometerKm: input.odometerKm,
      inspectionExpiryDate: input.inspectionExpiryDate,
      insuranceExpiryDate: input.insuranceExpiryDate,
      purchaseDate: input.purchaseDate,
      fuelType: input.fuelType,
      tankCapacityL: input.tankCapacityL,
      modelYear: input.modelYear,
      displacementCc: input.displacementCc,
      photoDataUrl: input.photoDataUrl,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // P0-1: Consumables start UNCONFIGURED (no fake 0% / replaced today!)
    const presetItems = buildPresetItemsForVehicle(vehicle, lang);

    await localDb.saveVehicle(vehicle);
    for (const item of presetItems) {
      await localDb.saveMaintenanceItem(item);
    }

    const nextVehicles = [...vehicles, vehicle];
    const nextItems = [...maintenanceItems, ...presetItems];
    setVehicles(nextVehicles);
    setMaintenanceItems(nextItems);
    await persistSettings({ ...settings, selectedVehicleId: vehicle.id });

    // P0-2: Only schedule reminders if user ALREADY opted in
    if (settings.notificationsEnabled) {
      await refreshReminders(nextVehicles, lang, true, settings.cancelledReminderIds ?? [], {
        items: nextItems,
      });
    }

    // R-01: Dedicated toast if user saved a past inspection/insurance expiry date
    const todayIso = getTodayIsoDate();
    if (
      (vehicle.inspectionExpiryDate && vehicle.inspectionExpiryDate < todayIso) ||
      (vehicle.insuranceExpiryDate && vehicle.insuranceExpiryDate < todayIso)
    ) {
      showSimpleToast(translate(lang, 'garage.pastExpirySavedToast'));
    }

    setActiveTab('dashboard');

    // M-04: Bulk post-registration setup sheet for ALL default consumables (with hide toggle)
    const initialDrafts: Record<string, { km: string; date: string; hidden: boolean }> = {};
    for (const p of presetItems.filter((i) => !i.isInspection)) {
      initialDrafts[p.id] = { km: '', date: '', hidden: false };
    }
    setOnboardingDrafts(initialDrafts);
    setOnboardingVehicleId(vehicle.id);
  };

  const handleSaveOnboardingDrafts = async () => {
    if (!onboardingVehicleId) return;
    const updates: MaintenanceItem[] = [];
    for (const item of maintenanceItems.filter((i) => i.vehicleId === onboardingVehicleId)) {
      const draft = onboardingDrafts[item.id];
      if (!draft) continue;
      const hasKm = draft.km.trim() !== '' && !Number.isNaN(Number(draft.km));
      const hasDate = draft.date.trim() !== '';
      const hideChanged = Boolean(draft.hidden) !== Boolean(item.hidden);
      if (!hasKm && !hasDate && !hideChanged) continue;
      const updated: MaintenanceItem = {
        ...item,
        hidden: Boolean(draft.hidden),
        lastReplacedKm: hasKm
          ? Math.max(0, fromDisplayDistance(Number(draft.km), unitSystem))
          : item.lastReplacedKm,
        lastReplacedDate: hasDate ? draft.date : item.lastReplacedDate,
        configuredByUser: hasKm || hasDate ? true : item.configuredByUser,
      };
      await localDb.saveMaintenanceItem(updated);
      updates.push(updated);
    }
    if (updates.length > 0) {
      const updateMap = new Map(updates.map((u) => [u.id, u]));
      const nextItems = maintenanceItems.map((i) => updateMap.get(i.id) ?? i);
      setMaintenanceItems(nextItems);
      if (settings.notificationsEnabled) {
        await refreshReminders(vehicles, lang, true, settings.cancelledReminderIds ?? [], {
          items: nextItems,
        });
      }
    }
    setOnboardingVehicleId(null);
  };

  const handleUpdateVehicle = async (updated: Vehicle) => {
    await localDb.saveVehicle(updated);
    const nextVehicles = vehicles.map((v) => (v.id === updated.id ? updated : v));
    setVehicles(nextVehicles);

    let nextItems = [...maintenanceItems];

    // M-06: Sync separated inspection & insurance deadline items cleanly
    const syncDeadlineItem = async (
      kind: 'inspection' | 'insurance',
      nextDate: string | null,
    ) => {
      const existing = nextItems.find(
        (i) =>
          i.vehicleId === updated.id &&
          i.isInspection &&
          (i.deadlineKind ?? 'inspection') === kind,
      );
      if (existing) {
        if (existing.dueDateOverride !== nextDate) {
          const syncedItem: MaintenanceItem = {
            ...existing,
            deadlineKind: kind,
            dueDateOverride: nextDate,
            configuredByUser: Boolean(nextDate),
          };
          await localDb.saveMaintenanceItem(syncedItem);
          nextItems = nextItems.map((i) => (i.id === syncedItem.id ? syncedItem : i));
        }
      } else if (nextDate) {
        // Create the separated insurance/inspection preset item for migrated v1 vehicles once user sets a date
        const list = updated.type === 'bike' ? PRESETS.bike : PRESETS.car;
        const preset = list.find((p) => (p.deadlineKind ?? (p.isInspection ? 'inspection' : null)) === kind);
        if (preset) {
          const createdItem: MaintenanceItem = {
            id: `${updated.id}_${preset.id}_${Date.now()}`,
            vehicleId: updated.id,
            presetId: preset.id,
            name: preset.name[lang] || preset.name.en,
            nameLocalized: preset.name,
            icon: preset.icon,
            intervalKm: null,
            intervalMonths: preset.intervalMonths,
            lastReplacedKm: null,
            lastReplacedDate: null,
            dueDateOverride: nextDate,
            isInspection: true,
            deadlineKind: kind,
            configuredByUser: true,
            sortOrder: nextItems.filter((i) => i.vehicleId === updated.id).length,
          };
          await localDb.saveMaintenanceItem(createdItem);
          nextItems = [...nextItems, createdItem];
        }
      }
    };

    await syncDeadlineItem('inspection', updated.inspectionExpiryDate ?? null);
    await syncDeadlineItem('insurance', updated.insuranceExpiryDate ?? null);
    setMaintenanceItems(nextItems);

    // Refresh unified reminders
    await refreshReminders(
      nextVehicles,
      lang,
      settings.notificationsEnabled,
      settings.cancelledReminderIds ?? [],
      { items: nextItems },
    );

    // R-01: Dedicated toast if user saved a past inspection/insurance expiry date
    const todayIso = getTodayIsoDate();
    if (
      (updated.inspectionExpiryDate && updated.inspectionExpiryDate < todayIso) ||
      (updated.insuranceExpiryDate && updated.insuranceExpiryDate < todayIso)
    ) {
      showSimpleToast(translate(lang, 'garage.pastExpirySavedToast'));
    }
  };

  const handleDeleteVehicle = async (vehicleId: string) => {
    await localDb.deleteVehicle(vehicleId);
    const nextVehicles = vehicles.filter((v) => v.id !== vehicleId);
    const nextItems = maintenanceItems.filter((i) => i.vehicleId !== vehicleId);
    setVehicles(nextVehicles);
    setMaintenanceItems(nextItems);
    setMaintenanceLogs((prev) => prev.filter((l) => l.vehicleId !== vehicleId));
    setFuelLogs((prev) => prev.filter((f) => f.vehicleId !== vehicleId));
    if (settings.selectedVehicleId === vehicleId) {
      await persistSettings({ ...settings, selectedVehicleId: nextVehicles[0]?.id ?? null });
    }
    await refreshReminders(
      nextVehicles,
      lang,
      settings.notificationsEnabled,
      settings.cancelledReminderIds ?? [],
      { items: nextItems },
    );
  };

  const handleUpdateOdometer = async (vehicleId: string, newOdometerKm: number) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target) return;
    const updated: Vehicle = {
      ...target,
      odometerKm: newOdometerKm,
      updatedAt: new Date().toISOString(),
    };
    await localDb.saveVehicle(updated);
    setVehicles((prev) => prev.map((v) => (v.id === vehicleId ? updated : v)));
  };

  // Touring Distance (+km/+mi) Quick-Add + Tour Memo (zero permissions, 100% offline, with Undo)
  const handleLogTouring = async (
    vehicleId: string,
    details: {
      newOdometerKm: number;
      tripDistanceKm: number | null;
      date: string;
      memo: string;
    },
  ) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target) return;

    const prevVehicle = { ...target };
    const updatedVehicle: Vehicle = {
      ...target,
      odometerKm: details.newOdometerKm,
      updatedAt: new Date().toISOString(),
    };

    const tourLog = createTourLogEntry({
      vehicleId,
      odometerKm: details.newOdometerKm,
      tripDistanceKm: details.tripDistanceKm,
      date: details.date,
      memo: details.memo,
      language: lang,
    });

    await localDb.saveVehicle(updatedVehicle);
    await localDb.saveMaintenanceLog(tourLog);
    setVehicles((prev) => prev.map((v) => (v.id === vehicleId ? updatedVehicle : v)));
    setMaintenanceLogs((prev) => [tourLog, ...prev]);

    const distLabel =
      details.tripDistanceKm && details.tripDistanceKm > 0
        ? `+${formatDisplayDistance(details.tripDistanceKm, unitSystem)} ${unitLabels.dist}`
        : `${formatDisplayDistance(details.newOdometerKm, unitSystem)} ${unitLabels.dist}`;

    showToast(translate(lang, 'dashboard.tourSavedToast', { dist: distLabel }), {
      onUndo: async () => {
        await localDb.saveVehicle(prevVehicle);
        await localDb.deleteMaintenanceLog(tourLog.id);
        setVehicles((prev) => prev.map((v) => (v.id === prevVehicle.id ? prevVehicle : v)));
        setMaintenanceLogs((prev) => prev.filter((l) => l.id !== tourLog.id));
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  const handleUpdateVehiclePhoto = async (vehicleId: string, photoDataUrl: string | null) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target) return;
    const updated: Vehicle = {
      ...target,
      photoDataUrl,
      updatedAt: new Date().toISOString(),
    };
    await localDb.saveVehicle(updated);
    setVehicles((prev) => prev.map((v) => (v.id === vehicleId ? updated : v)));
    showSimpleToast(translate(lang, 'dashboard.photoUpdated'));
  };

  // P0-4 & P0-7: Confirmed Maintenance Completion + 8-second Undo (NO interstitial!)
  const handleCompleteMaintenance = async (
    item: MaintenanceItem,
    details: {
      replacedDate: string;
      replacedKm: number;
      cost: number | null;
      memo: string;
      nextDueDateOverride?: string | null;
    },
  ) => {
    if (!activeVehicle) return;
    const prevItemSnapshot = { ...item };
    const prevVehicleSnapshot = { ...activeVehicle };
    const resolvedName = resolveMaintenanceItemName(item, lang);

    const { updatedItem, log } = completeMaintenanceReplacement(
      item,
      details.replacedKm,
      details.replacedDate,
      {
        cost: details.cost,
        currency: settings.currency,
        memo: details.memo,
        resolvedName,
        nextDueDateOverride: details.nextDueDateOverride,
      },
    );

    await localDb.saveMaintenanceItem(updatedItem);
    await localDb.saveMaintenanceLog(log);

    const nextItems = maintenanceItems.map((i) => (i.id === updatedItem.id ? updatedItem : i));
    setMaintenanceItems(nextItems);
    setMaintenanceLogs((prev) => [log, ...prev]);

    let nextVehicles = vehicles;
    const shouldAdvanceOdo = details.replacedKm > activeVehicle.odometerKm;
    const deadlineKind = updatedItem.deadlineKind ?? (updatedItem.isInspection ? 'inspection' : null);
    const shouldUpdateExpiry = Boolean(updatedItem.isInspection && updatedItem.dueDateOverride);
    if (shouldAdvanceOdo || shouldUpdateExpiry) {
      const nextVeh: Vehicle = {
        ...activeVehicle,
        odometerKm: shouldAdvanceOdo ? details.replacedKm : activeVehicle.odometerKm,
        inspectionExpiryDate:
          shouldUpdateExpiry && deadlineKind !== 'insurance'
            ? updatedItem.dueDateOverride ?? activeVehicle.inspectionExpiryDate
            : activeVehicle.inspectionExpiryDate,
        insuranceExpiryDate:
          shouldUpdateExpiry && deadlineKind === 'insurance'
            ? updatedItem.dueDateOverride ?? activeVehicle.insuranceExpiryDate
            : activeVehicle.insuranceExpiryDate,
        updatedAt: new Date().toISOString(),
      };
      await localDb.saveVehicle(nextVeh);
      nextVehicles = vehicles.map((v) => (v.id === nextVeh.id ? nextVeh : v));
      setVehicles(nextVehicles);
    }

    // R-01: Always resync notifications after replacement completion (consumables & deadlines)
    if (settings.notificationsEnabled) {
      await refreshReminders(
        nextVehicles,
        lang,
        true,
        settings.cancelledReminderIds ?? [],
        { items: nextItems },
      );
    }

    showToast(translate(lang, 'dashboard.doneSuccess', { name: resolvedName }), {
      onUndo: async () => {
        await localDb.saveMaintenanceItem(prevItemSnapshot);
        await localDb.deleteMaintenanceLog(log.id);
        const revertedItems = nextItems.map((i) =>
          i.id === prevItemSnapshot.id ? prevItemSnapshot : i,
        );
        setMaintenanceItems(revertedItems);
        setMaintenanceLogs((prev) => prev.filter((l) => l.id !== log.id));
        let revertedVehicles = nextVehicles;
        if (shouldAdvanceOdo || shouldUpdateExpiry) {
          await localDb.saveVehicle(prevVehicleSnapshot);
          revertedVehicles = nextVehicles.map((v) =>
            v.id === prevVehicleSnapshot.id ? prevVehicleSnapshot : v,
          );
          setVehicles(revertedVehicles);
        }
        if (settings.notificationsEnabled) {
          await refreshReminders(
            revertedVehicles,
            lang,
            true,
            settings.cancelledReminderIds ?? [],
            { items: revertedItems },
          );
        }
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  const handleSaveMaintenanceItem = async (item: MaintenanceItem) => {
    const saved: MaintenanceItem = {
      ...item,
      configuredByUser:
        item.lastReplacedKm !== null ||
        item.lastReplacedDate !== null ||
        Boolean(item.dueDateOverride),
    };
    await localDb.saveMaintenanceItem(saved);
    const exists = maintenanceItems.some((i) => i.id === saved.id);
    const nextItems = exists
      ? maintenanceItems.map((i) => (i.id === saved.id ? saved : i))
      : [...maintenanceItems, saved];
    setMaintenanceItems(nextItems);

    let nextVehicles = vehicles;
    // If editing the inspection/insurance item's dueDateOverride, sync matching vehicle expiry field
    if (saved.isInspection && activeVehicle && saved.vehicleId === activeVehicle.id) {
      const isIns = saved.deadlineKind === 'insurance';
      const nextVeh: Vehicle = {
        ...activeVehicle,
        inspectionExpiryDate: isIns ? activeVehicle.inspectionExpiryDate : (saved.dueDateOverride ?? null),
        insuranceExpiryDate: isIns ? (saved.dueDateOverride ?? null) : (activeVehicle.insuranceExpiryDate ?? null),
        updatedAt: new Date().toISOString(),
      };
      await localDb.saveVehicle(nextVeh);
      nextVehicles = vehicles.map((v) => (v.id === nextVeh.id ? nextVeh : v));
      setVehicles(nextVehicles);
    }

    if (settings.notificationsEnabled) {
      await refreshReminders(
        nextVehicles,
        lang,
        true,
        settings.cancelledReminderIds ?? [],
        { items: nextItems },
      );
    }
  };

  // M-04 & R-01: Hide / Restore maintenance item within vehicle and resync OS notifications
  const handleToggleItemHidden = async (itemId: string, hidden: boolean) => {
    const target = maintenanceItems.find((i) => i.id === itemId);
    if (!target) return;
    const updated: MaintenanceItem = { ...target, hidden };
    await localDb.saveMaintenanceItem(updated);
    const nextItems = maintenanceItems.map((i) => (i.id === itemId ? updated : i));
    setMaintenanceItems(nextItems);
    if (settings.notificationsEnabled) {
      await refreshReminders(
        vehicles,
        lang,
        true,
        settings.cancelledReminderIds ?? [],
        { items: nextItems },
      );
    }
  };

  // P0-4 & R-01: Delete Maintenance Item with Confirmation + Undo Toast + resyncNotifications
  const handleDeleteMaintenanceItem = async (itemId: string) => {
    const target = maintenanceItems.find((i) => i.id === itemId);
    if (!target) return;
    const displayName = resolveMaintenanceItemName(target, lang);
    const ok = await requestConfirm({
      message: translate(lang, 'dashboard.deleteItemConfirm', { name: displayName }),
      confirmLabel: translate(lang, 'common.delete'),
      tone: 'danger',
    });
    if (!ok) {
      return;
    }

    await localDb.deleteMaintenanceItem(itemId);
    const nextItems = maintenanceItems.filter((i) => i.id !== itemId);
    setMaintenanceItems(nextItems);
    if (settings.notificationsEnabled) {
      await refreshReminders(
        vehicles,
        lang,
        true,
        settings.cancelledReminderIds ?? [],
        { items: nextItems },
      );
    }

    showToast(translate(lang, 'dashboard.deletedItemToast', { name: displayName }), {
      onUndo: async () => {
        await localDb.saveMaintenanceItem(target);
        const restored = [...nextItems, target].sort((a, b) => a.sortOrder - b.sortOrder);
        setMaintenanceItems(restored);
        if (settings.notificationsEnabled) {
          await refreshReminders(
            vehicles,
            lang,
            true,
            settings.cancelledReminderIds ?? [],
            { items: restored },
          );
        }
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  // P0-4: Edit & Delete Maintenance History Logs with Confirmation + Undo Toast
  const handleUpdateMaintenanceLog = async (updatedLog: MaintenanceLog) => {
    const prevLog = maintenanceLogs.find((l) => l.id === updatedLog.id);
    await localDb.saveMaintenanceLog(updatedLog);
    setMaintenanceLogs((prev) => prev.map((l) => (l.id === updatedLog.id ? updatedLog : l)));
    if (prevLog) {
      showToast(translate(lang, 'common.save'), {
        onUndo: async () => {
          await localDb.saveMaintenanceLog(prevLog);
          setMaintenanceLogs((prev) => prev.map((l) => (l.id === prevLog.id ? prevLog : l)));
          showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
        },
      });
    }
  };

  const handleDeleteMaintenanceLog = async (logId: string) => {
    const target = maintenanceLogs.find((l) => l.id === logId);
    if (!target) return;
    const displayName = resolveMaintenanceLogName(target, maintenanceItems, lang);
    const ok = await requestConfirm({
      message: translate(lang, 'dashboard.deleteLogConfirm', {
        name: displayName,
        date: target.replacedDate,
      }),
      confirmLabel: translate(lang, 'common.delete'),
      tone: 'danger',
    });
    if (!ok) {
      return;
    }

    await localDb.deleteMaintenanceLog(logId);
    setMaintenanceLogs((prev) => prev.filter((l) => l.id !== logId));

    showToast(translate(lang, 'dashboard.deletedLogToast'), {
      onUndo: async () => {
        await localDb.saveMaintenanceLog(target);
        setMaintenanceLogs((prev) => [target, ...prev]);
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  // T-01: Delete Tour Log with explicit odometer-unchanged warning + Undo Toast
  const handleDeleteTourLog = async (logId: string) => {
    const target = maintenanceLogs.find((l) => l.id === logId);
    if (!target) return;
    const ok = await requestConfirm({
      message: translate(lang, 'tour.deleteConfirm', { date: target.replacedDate }),
      confirmLabel: translate(lang, 'common.delete'),
      tone: 'danger',
    });
    if (!ok) return;

    await localDb.deleteMaintenanceLog(logId);
    setMaintenanceLogs((prev) => prev.filter((l) => l.id !== logId));

    showToast(translate(lang, 'tour.deletedToast'), {
      onUndo: async () => {
        await localDb.saveMaintenanceLog(target);
        setMaintenanceLogs((prev) => [target, ...prev]);
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  // P0-7 & P-05: Fuel Save NEVER triggers interstitial, and includes Undo toast!
  const handleAddFuelLog = async (input: Omit<FuelLog, 'id' | 'createdAt'>) => {
    const log: FuelLog = {
      ...input,
      currency: settings.currency,
      id: `fuel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    const veh = vehicles.find((v) => v.id === input.vehicleId);
    const prevVeh = veh ? { ...veh } : null;
    const didAdvanceOdo = Boolean(veh && input.odometerKm > veh.odometerKm);

    await localDb.saveFuelLog(log);
    setFuelLogs((prev) => [...prev, log]);

    if (veh && didAdvanceOdo) {
      await handleUpdateOdometer(veh.id, input.odometerKm);
    }

    showToast(translate(lang, 'fuel.savedToast'), {
      onUndo: async () => {
        await localDb.deleteFuelLog(log.id);
        setFuelLogs((prev) => prev.filter((f) => f.id !== log.id));
        if (prevVeh && didAdvanceOdo) {
          await localDb.saveVehicle(prevVeh);
          setVehicles((prev) => prev.map((v) => (v.id === prevVeh.id ? prevVeh : v)));
        }
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  // Work 4 (M-03): Edit existing fuel log with auto-recalculation & Undo
  const handleUpdateFuelLog = async (updatedLog: FuelLog) => {
    const prevLog = fuelLogs.find((f) => f.id === updatedLog.id);
    if (!prevLog) return;
    const veh = vehicles.find((v) => v.id === updatedLog.vehicleId);
    const prevVeh = veh ? { ...veh } : null;
    const didAdvanceOdo = Boolean(veh && updatedLog.odometerKm > veh.odometerKm);

    await localDb.saveFuelLog(updatedLog);
    setFuelLogs((prev) => prev.map((f) => (f.id === updatedLog.id ? updatedLog : f)));

    if (veh && didAdvanceOdo) {
      await handleUpdateOdometer(veh.id, updatedLog.odometerKm);
    }

    showToast(translate(lang, 'fuel.updatedToast'), {
      onUndo: async () => {
        await localDb.saveFuelLog(prevLog);
        setFuelLogs((prev) => prev.map((f) => (f.id === prevLog.id ? prevLog : f)));
        if (prevVeh && didAdvanceOdo) {
          await localDb.saveVehicle(prevVeh);
          setVehicles((prev) => prev.map((v) => (v.id === prevVeh.id ? prevVeh : v)));
        }
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  // P0-4 & P0-5: Delete Fuel Log with Confirmation (mentioning odometer!) + Undo Toast
  const handleDeleteFuelLog = async (logId: string) => {
    const target = fuelLogs.find((f) => f.id === logId);
    if (!target) return;
    const veh = vehicles.find((v) => v.id === target.vehicleId);
    const confirmed = await requestConfirm({
      message: translate(lang, 'fuel.deleteFuelConfirm', {
        date: target.date,
        km: formatDisplayDistance(target.odometerKm, unitSystem),
        distUnit: unitLabels.dist,
        vol: toDisplayVolume(target.volumeL, unitSystem).toFixed(2),
        volUnit: unitLabels.vol,
        currOdo: formatDisplayDistance(veh?.odometerKm ?? target.odometerKm, unitSystem),
      }),
      confirmLabel: translate(lang, 'common.delete'),
      tone: 'danger',
    });
    if (!confirmed) return;

    await localDb.deleteFuelLog(logId);
    setFuelLogs((prev) => prev.filter((f) => f.id !== logId));

    showToast(translate(lang, 'fuel.deletedFuelToast'), {
      onUndo: async () => {
        await localDb.saveFuelLog(target);
        setFuelLogs((prev) => [...prev, target]);
        showSimpleToast(translate(lang, 'dashboard.restoredUndoToast'));
      },
    });
  };

  // P0-6: Language change NEVER mutates currency!
  const handleChangeLanguage = async (nextLang: LanguageCode) => {
    const nextSettings: AppSettings = {
      ...settings,
      language: nextLang,
      languageAuto: false,
    };
    await persistSettings(nextSettings);
    if (nextSettings.notificationsEnabled) {
      await refreshReminders(vehicles, nextLang, true, nextSettings.cancelledReminderIds ?? []);
    }
  };

  const handleChangeCurrency = async (currency: CurrencyCode) => {
    await persistSettings({ ...settings, currency, currencyManual: true });
  };

  const handleChangeUnitSystem = async (nextUnit: UnitSystem) => {
    await persistSettings({ ...settings, unitSystem: nextUnit });
  };

  const handleChangeTheme = async (nextTheme: ThemeMode) => {
    await persistSettings({ ...settings, theme: nextTheme });
  };

  // Work 2 (M-01 / F-A / P-03): Unified opt-in consent with accurate diagnosis (never misleads on past expiries!)
  const handleToggleNotifications = async (enabled: boolean) => {
    if (enabled) {
      const diag = diagnoseReminderEligibility(vehicles, maintenanceItems, getTodayIsoDate());
      if (diag.status === 'none_configured') {
        showSimpleToast(translate(lang, 'settings.notifNoTargetsHint'), true);
        return;
      }

      if (diag.status === 'overdue_only') {
        const ok = await requestConfirm({
          title: translate(lang, 'settings.notifTitle'),
          message: translate(lang, 'settings.notifOverdueOnlyConfirm', { count: diag.overdueCount }),
          tone: 'warning',
        });
        if (!ok) return;
      } else {
        const previewList = buildUnifiedReminders({
          vehicles,
          maintenanceItems,
          language: lang,
          todayIso: getTodayIsoDate(),
          disabledKeys: settings.disabledReminderKeys ?? [],
          snoozedReminders: settings.snoozedReminders ?? {},
        });
        const previewText = previewList
          .slice(0, 6)
          .map((r) => `• ${r.title} (${r.triggerDate})`)
          .join('\n');
        const ok = await requestConfirm({
          title: translate(lang, 'settings.notifTitle'),
          message: translate(lang, 'settings.notifConsentConfirm', {
            count: previewList.length || diag.futureSchedulableCount,
            preview: previewText || translate(lang, 'settings.notifKmThresholdNote'),
          }),
          tone: 'warning',
        });
        if (!ok) return;
      }

      const nextSettings: AppSettings = {
        ...settings,
        notificationsEnabled: true,
        cancelledReminderIds: [],
      };
      await persistSettings(nextSettings);
      await refreshReminders(vehicles, lang, true, []);
      return;
    }

    const nextSettings: AppSettings = { ...settings, notificationsEnabled: false };
    await persistSettings(nextSettings);
    await refreshReminders(vehicles, lang, false, nextSettings.cancelledReminderIds ?? []);
  };

  const handleChangeReminderTime = async (reminderTime: string) => {
    const nextSettings: AppSettings = { ...settings, reminderTime };
    await persistSettings(nextSettings);
    if (nextSettings.notificationsEnabled) {
      await refreshReminders(vehicles, lang, true, nextSettings.cancelledReminderIds ?? [], {
        reminderTime,
      });
    }
  };

  const handleToggleReminderKey = async (itemKey: string) => {
    const current = new Set(settings.disabledReminderKeys ?? []);
    if (current.has(itemKey)) {
      current.delete(itemKey);
    } else {
      current.add(itemKey);
    }
    const disabledReminderKeys = Array.from(current);
    const nextSettings: AppSettings = { ...settings, disabledReminderKeys };
    await persistSettings(nextSettings);
    if (nextSettings.notificationsEnabled) {
      await refreshReminders(vehicles, lang, true, nextSettings.cancelledReminderIds ?? [], {
        disabledKeys: disabledReminderKeys,
      });
    }
  };

  const handleSnoozeReminder = async (itemKey: string, days: number) => {
    const dt = parseIsoDateUtc(getTodayIsoDate());
    dt.setUTCDate(dt.getUTCDate() + days);
    const until = formatIsoDateUtc(dt);
    const snoozedReminders = { ...(settings.snoozedReminders ?? {}), [itemKey]: until };
    const nextSettings: AppSettings = { ...settings, snoozedReminders };
    clearOverdueDedupForItem(itemKey);
    await persistSettings(nextSettings);
    if (nextSettings.notificationsEnabled) {
      await refreshReminders(vehicles, lang, true, nextSettings.cancelledReminderIds ?? [], {
        snoozedReminders,
      });
    }
    showSimpleToast(translate(lang, 'settings.notifSnoozedToast', { days }));
  };

  const handleCancelReminder = async (reminderId: number) => {
    const nextCancelled = Array.from(new Set([...(settings.cancelledReminderIds ?? []), reminderId]));
    const nextSettings: AppSettings = { ...settings, cancelledReminderIds: nextCancelled };
    await persistSettings(nextSettings);
    await refreshReminders(vehicles, lang, nextSettings.notificationsEnabled, nextCancelled);
    showSimpleToast(translate(lang, 'settings.notifCancelledToast'));
  };

  const handleExportBackup = async () => {
    const payload = createBackupPayload({
      vehicles,
      maintenanceItems,
      maintenanceLogs,
      fuelLogs,
      settings,
    });
    const res = await exportBackupToFile(payload);
    await persistSettings({
      ...settings,
      lastFileBackupAt: res.exportedAt,
      lastFileBackupBytes: res.byteSize,
    });
    showSimpleToast(
      res.savedPath
        ? translate(lang, 'settings.exportSuccessWithPath', { path: res.savedPath })
        : translate(lang, 'settings.exportSuccess'),
    );
  };

  // Work 7 (F-F / M-08 / P-09): Confirm overwrite with full backup summary + Undo restore!
  const handleImportBackup = async (rawJson: string) => {
    try {
      const payload = parseAndValidateBackupJson(rawJson);
      const summary = summarizeBackupPayload(payload, rawJson);
      const summaryMsg = translate(lang, 'settings.importSummaryConfirm', {
        exportedAt: formatLocalDateTime(summary.exportedAt, lang),
        schemaVersion: summary.schemaVersion,
        vehicles: summary.vehicleCount,
        fuel: summary.fuelLogCount,
        maint: summary.maintenanceOnlyCount,
        tours: summary.tourLogCount,
        bytes: summary.byteSize.toLocaleString('en-US'),
      });
      const ok = await requestConfirm({
        title: translate(lang, 'settings.backupTitle'),
        message: summaryMsg,
        tone: 'danger',
      });
      if (!ok) return;
      await applyRestoredPayload(payload);
    } catch {
      showSimpleToast(translate(lang, 'settings.importError'), true);
    }
  };

  const applyRestoredPayload = async (
    payload: ReturnType<typeof parseAndValidateBackupJson>,
    options?: { customToastKey?: string; disableUndo?: boolean },
  ) => {
    const prevSnapshot: BackupPayload = createBackupPayload({
      vehicles,
      maintenanceItems,
      maintenanceLogs,
      fuelLogs,
      settings,
    });

    const migrated = migrateSnapshotData({
      vehicles: payload.vehicles,
      maintenanceItems: payload.maintenanceItems,
      maintenanceLogs: payload.maintenanceLogs,
    });
    const normalizedSettings: AppSettings = {
      ...createDefaultSettings(),
      ...payload.settings,
    };
    const normalizedPayload: BackupPayload = {
      ...payload,
      vehicles: migrated.vehicles,
      maintenanceItems: migrated.maintenanceItems,
      maintenanceLogs: migrated.maintenanceLogs,
      settings: normalizedSettings,
    };
    await localDb.restoreFromBackup(normalizedPayload);
    setVehicles(migrated.vehicles);
    setMaintenanceItems(migrated.maintenanceItems);
    setMaintenanceLogs(migrated.maintenanceLogs);
    setFuelLogs(payload.fuelLogs);
    setSettings(normalizedSettings);
    document.documentElement.lang = normalizedSettings.language;
    document.documentElement.dataset.theme = normalizedSettings.theme ?? 'dark';
    await refreshReminders(
      migrated.vehicles,
      normalizedSettings.language,
      normalizedSettings.notificationsEnabled,
      normalizedSettings.cancelledReminderIds ?? [],
      { items: migrated.maintenanceItems },
    );

    const restoredTours = migrated.maintenanceLogs.filter((l) => isTourLog(l)).length;
    const restoredMaint = migrated.maintenanceLogs.length - restoredTours;
    const msg = options?.customToastKey
      ? translate(normalizedSettings.language, options.customToastKey)
      : translate(normalizedSettings.language, 'settings.importSuccess', {
          vehicles: migrated.vehicles.length,
          fuel: payload.fuelLogs.length,
          maint: restoredMaint,
          tours: restoredTours,
        });

    showToast(msg, {
      onUndo: options?.disableUndo
        ? undefined
        : async () => {
            await applyRestoredPayload(prevSnapshot, {
              customToastKey: 'dashboard.restoredUndoToast',
              disableUndo: true,
            });
          },
    });
  };

  // Google Account Drive Backup / Restore Handlers
  const handleGoogleSignIn = async () => {
    setCloudBusy(true);
    try {
      const session = await signInGoogleDrive(settings.googleClientId);
      setGoogleSession(session);
      // M-08: Trigger weekly automatic backup once connected if enabled & >= 7 days old
      if (settings.cloudAutoBackupWeekly && isWeeklyDriveAutoBackupDue(settings.lastCloudBackupAt)) {
        try {
          const backupTimestamp = new Date().toISOString();
          const nextSettings: AppSettings = { ...settings, lastCloudBackupAt: backupTimestamp };
          const payload = createBackupPayload({
            vehicles,
            maintenanceItems,
            maintenanceLogs,
            fuelLogs,
            settings: nextSettings,
          });
          await uploadBackupToGoogleDrive(session, payload);
          await persistSettings(nextSettings);
          showSimpleToast(translate(lang, 'settings.cloudAutoBackupDone'));
        } catch {
          // Non-fatal; manual backup remains available
        }
      }
    } catch (err) {
      const isBadId = err instanceof Error && err.message === 'INVALID_GOOGLE_CLIENT_ID';
      showSimpleToast(
        translate(lang, isBadId ? 'settings.cloudInvalidClientId' : 'settings.cloudError'),
        true,
      );
    } finally {
      setCloudBusy(false);
    }
  };

  const handleToggleWeeklyCloudBackup = async (enabled: boolean) => {
    await persistSettings({ ...settings, cloudAutoBackupWeekly: enabled });
  };

  const handleGoogleSignOut = () => {
    signOutGoogleDrive(googleSession);
    setGoogleSession(null);
  };

  const handleGoogleCloudBackup = async () => {
    if (!googleSession) return;
    setCloudBusy(true);
    try {
      const backupTimestamp = new Date().toISOString();
      const nextSettings: AppSettings = { ...settings, lastCloudBackupAt: backupTimestamp };
      const payload = createBackupPayload({
        vehicles,
        maintenanceItems,
        maintenanceLogs,
        fuelLogs,
        settings: nextSettings,
      });
      await uploadBackupToGoogleDrive(googleSession, payload);
      await persistSettings(nextSettings);
      showSimpleToast(translate(lang, 'settings.cloudBackupSuccess'));
    } catch {
      showSimpleToast(translate(lang, 'settings.cloudError'), true);
    } finally {
      setCloudBusy(false);
    }
  };

  const handleGoogleCloudRestore = async () => {
    if (!googleSession) return;
    setCloudBusy(true);
    try {
      const payload = await restoreBackupFromGoogleDrive(googleSession);
      const summary = summarizeBackupPayload(payload);
      setCloudBusy(false);
      const ok = await requestConfirm({
        title: translate(lang, 'settings.cloudTitle'),
        message: translate(lang, 'settings.importSummaryConfirm', {
          exportedAt: formatLocalDateTime(summary.exportedAt, lang),
          schemaVersion: summary.schemaVersion,
          vehicles: summary.vehicleCount,
          fuel: summary.fuelLogCount,
          maint: summary.maintenanceOnlyCount,
          tours: summary.tourLogCount,
          bytes: summary.byteSize.toLocaleString('en-US'),
        }),
        tone: 'danger',
      });
      if (!ok) return;
      await applyRestoredPayload(payload, { customToastKey: 'settings.cloudRestoreSuccess' });
    } catch (err) {
      const isNotFound = err instanceof Error && err.message === 'CLOUD_BACKUP_NOT_FOUND';
      showSimpleToast(
        translate(lang, isNotFound ? 'settings.cloudNotFound' : 'settings.cloudError'),
        true,
      );
    } finally {
      setCloudBusy(false);
    }
  };

  const handleExportCsvReport = async (mask: ExportMaskOptions) => {
    await exportReportCsvFile({
      vehicles,
      fuelLogs,
      maintenanceLogs,
      currency: settings.currency,
      unitSystem,
      mask,
    });
    showSimpleToast(translate(lang, 'settings.csvExportSuccess'));
  };

  const handleExportPdfReport = (mask: ExportMaskOptions) => {
    const opened = openPrintablePdfReport({
      lang,
      vehicles,
      fuelLogs,
      maintenanceLogs,
      currency: settings.currency,
      unitSystem,
      mask,
    });
    showSimpleToast(
      translate(lang, opened ? 'settings.pdfExportSuccess' : 'settings.pdfExportFallback'),
    );
  };

  const handleResetAllData = async () => {
    await localDb.clearAllData();
    setVehicles([]);
    setMaintenanceItems([]);
    setMaintenanceLogs([]);
    setFuelLogs([]);
    const nextSettings: AppSettings = {
      ...settings,
      selectedVehicleId: null,
      notificationsEnabled: false,
      cancelledReminderIds: [],
    };
    await persistSettings(nextSettings);
    await refreshReminders([], lang, false, []);
  };

  // M-09: Safe Rewarded Ad Unlock (Permanent for 3+ vehicles, 24h timed for charts/reports)
  const applyRewardGrant = async (target: Exclude<RewardTarget, null>) => {
    if (target === 'extraVehicles') {
      const nextSettings: AppSettings = { ...settings, vehicleUnlockPermanent: true };
      const nextAd: AdState = { ...adState, extraVehiclesUnlocked: true };
      await persistSettings(nextSettings);
      await persistAdState(nextAd);
      showSimpleToast(translate(lang, 'garage.unlockPermanentToast'));
    } else {
      const untilIso = computeReportUnlockExpiryIso();
      const nextSettings: AppSettings = { ...settings, reportUnlockedUntil: untilIso };
      const nextAd: AdState = { ...adState, monthlyChartUnlocked: true };
      await persistSettings(nextSettings);
      await persistAdState(nextAd);
      showSimpleToast(
        translate(lang, 'fuel.chartUnlocked24hToast', {
          until: formatLocalDateTime(untilIso, lang),
        }),
      );
    }
    setRewardError(null);
    setRewardTarget(null);
  };

  const handleRequestReward = async (target: Exclude<RewardTarget, null>) => {
    setRewardError(null);
    // Native Android: NEVER show web mock claim modal; invoke real AdMob directly & only unlock on reward callback
    if (Capacitor.isNativePlatform()) {
      setRewardBusy(true);
      const res = await triggerNativeRewarded();
      setRewardBusy(false);
      if (res.earned) {
        await applyRewardGrant(target);
        return;
      }
      if (res.error === 'OFFLINE' || res.error === 'LOAD_FAILED') {
        setRewardTarget(target);
        setRewardError(translate(lang, 'ads.rewardedOfflineError'));
      }
      return;
    }

    // Web preview mode: block unlocking while offline and show clear retry UI
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setRewardTarget(target);
      setRewardError(translate(lang, 'ads.rewardedOfflineError'));
      return;
    }
    setRewardTarget(target);
  };

  const handleClaimReward = async () => {
    if (!rewardTarget) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setRewardError(translate(lang, 'ads.rewardedOfflineError'));
      return;
    }
    if (Capacitor.isNativePlatform()) {
      setRewardBusy(true);
      const res = await triggerNativeRewarded();
      setRewardBusy(false);
      if (!res.earned) {
        if (res.error === 'OFFLINE' || res.error === 'LOAD_FAILED') {
          setRewardError(translate(lang, 'ads.rewardedOfflineError'));
        } else {
          setRewardTarget(null);
          setRewardError(null);
        }
        return;
      }
    }
    await applyRewardGrant(rewardTarget);
  };

  if (!ready) {
    return (
      <div className="app-backdrop" style={{ alignItems: 'center', display: 'flex', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', color: 'var(--md-text-secondary)', fontSize: 13 }}>MotoGauge...</div>
      </div>
    );
  }

  // T-01: 5-tab navigation in exact order: Cockpit · Garage · Fuel · Tours · Settings
  const navItems: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: translate(lang, 'nav.dashboard'), icon: <Gauge size={20} /> },
    { id: 'garage', label: translate(lang, 'nav.garage'), icon: <Warehouse size={20} /> },
    { id: 'fuel', label: translate(lang, 'nav.fuel'), icon: <Fuel size={20} /> },
    { id: 'tour', label: translate(lang, 'nav.tour'), icon: <Route size={20} /> },
    { id: 'settings', label: translate(lang, 'nav.settings'), icon: <SettingsIcon size={20} /> },
  ];

  const currentTabTitle = navItems.find((n) => n.id === activeTab)?.label ?? translate(lang, 'appName');
  // M-04: ALL default consumable presets (not capped at 3)
  const onboardingItems = onboardingVehicleId
    ? maintenanceItems.filter((i) => i.vehicleId === onboardingVehicleId && !i.isInspection)
    : [];
  const extraVehiclesUnlocked = isExtraVehiclesUnlocked(settings, adState);
  const monthlyChartUnlocked = isReportUnlocked(settings, adState);

  return (
    <div className="app-backdrop">
      <div className="app-shell">
        {/* Material 3 Slim Navigation Rail (Medium/Expanded >= 600px) */}
        <aside className="side-rail" aria-label="Navigation Rail" data-testid="side-rail">
          <div className="rail-brand">
            <img src="/assets/app-icon-512.png" alt="MotoGauge" className="brand-icon" />
          </div>

          <nav className="rail-nav">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`rail-btn ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => handleSwitchTab(item.id)}
                data-testid={`rail-${item.id}`}
              >
                <span className="nav-icon-pill">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        {/* Main Content Column */}
        <div className="content-column">
          <header className="app-header">
            <div className="header-title-wrap">
              <div className="header-left-group">
                <img src="/assets/app-icon-512.png" alt="MotoGauge" className="brand-icon header-brand-icon" />
                <h1 className="header-page-title" data-testid="app-brand-name">
                  {currentTabTitle}
                </h1>
              </div>
              <button
                type="button"
                className="theme-toggle-btn"
                data-testid="header-theme-toggle"
                onClick={() => handleChangeTheme(themeMode === 'dark' ? 'light' : 'dark')}
                aria-label={translate(lang, 'settings.themeTitle')}
              >
                {themeMode === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                <span>
                  {themeMode === 'dark'
                    ? translate(lang, 'settings.themeLight')
                    : translate(lang, 'settings.themeDark')}
                </span>
              </button>
            </div>
          </header>

          {/* Toast Notification with Optional Undo Button */}
          {toast && (
            <div className={`toast-banner ${toast.isError ? 'error' : ''}`} data-testid="toast-banner">
              <div className="toast-inner">
                <span style={{ flex: 1, textAlign: toast.onUndo ? 'left' : 'center' }}>{toast.text}</span>
                {toast.onUndo && (
                  <button
                    type="button"
                    className="toast-undo-btn"
                    data-testid="toast-undo-btn"
                    onClick={async () => {
                      const fn = toast.onUndo;
                      setToast(null);
                      await fn?.();
                    }}
                  >
                    {translate(lang, 'common.undo')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Main Active Screen */}
          <main className="app-main">
            {activeTab === 'dashboard' && (
              <DashboardScreen
                lang={lang}
                currency={settings.currency}
                unitSystem={unitSystem}
                vehicles={vehicles}
                activeVehicle={activeVehicle}
                items={activeItems}
                logs={activeMaintenanceLogs}
                upcomingSchedules={upcomingSchedules}
                notificationPermission={notificationPermission}
                onSelectVehicle={(id) => persistSettings({ ...settings, selectedVehicleId: id })}
                onUpdateOdometer={handleUpdateOdometer}
                onOpenTourModal={() => {
                  setEditingTourLog(null);
                  setTourModalOpen(true);
                }}
                onUpdateVehiclePhoto={handleUpdateVehiclePhoto}
                onCompleteMaintenance={handleCompleteMaintenance}
                onUpdateMaintenanceLog={handleUpdateMaintenanceLog}
                onDeleteMaintenanceLog={handleDeleteMaintenanceLog}
                onSaveItem={handleSaveMaintenanceItem}
                onToggleItemHidden={handleToggleItemHidden}
                onDeleteItem={handleDeleteMaintenanceItem}
                onSnoozeSchedule={handleSnoozeReminder}
                onGoToGarageAdd={() => setActiveTab('garage')}
                onRequestConfirm={requestConfirm}
                onDirtyChange={onDashboardDirtyChange}
              />
            )}

            {activeTab === 'garage' && (
              <GarageScreen
                lang={lang}
                currency={settings.currency}
                unitSystem={unitSystem}
                vehicles={vehicles}
                allFuelLogs={fuelLogs}
                allMaintenanceLogs={maintenanceLogs}
                activeVehicleId={activeVehicle?.id ?? null}
                extraVehiclesUnlocked={extraVehiclesUnlocked}
                monthlyChartUnlocked={monthlyChartUnlocked}
                reportUnlockedUntil={settings.reportUnlockedUntil}
                onCreateVehicle={handleCreateVehicle}
                onUpdateVehicle={handleUpdateVehicle}
                onDeleteVehicle={handleDeleteVehicle}
                onSelectVehicleAndOpen={async (id) => {
                  await persistSettings({ ...settings, selectedVehicleId: id });
                  setActiveTab('dashboard');
                }}
                onRequestUnlockExtraVehicles={() => {
                  void handleRequestReward('extraVehicles');
                }}
                onRequestUnlockMonthlyChart={() => {
                  void handleRequestReward('monthlyChart');
                }}
                onRequestConfirm={requestConfirm}
                onDirtyChange={onGarageDirtyChange}
              />
            )}

            {activeTab === 'fuel' && (
              <FuelScreen
                lang={lang}
                currency={settings.currency}
                unitSystem={unitSystem}
                vehicles={vehicles}
                activeVehicle={activeVehicle}
                fuelLogs={activeFuelLogs}
                maintenanceLogs={activeMaintenanceLogs}
                monthlyChartUnlocked={monthlyChartUnlocked}
                reportUnlockedUntil={settings.reportUnlockedUntil}
                onSelectVehicle={(id) => persistSettings({ ...settings, selectedVehicleId: id })}
                onAddFuelLog={handleAddFuelLog}
                onUpdateFuelLog={handleUpdateFuelLog}
                onDeleteFuelLog={handleDeleteFuelLog}
                onRequestUnlockMonthlyChart={() => {
                  void handleRequestReward('monthlyChart');
                }}
                onRequestConfirm={requestConfirm}
                onDirtyChange={onFuelDirtyChange}
              />
            )}

            {activeTab === 'tour' && (
              <TourScreen
                lang={lang}
                unitSystem={unitSystem}
                vehicles={vehicles}
                activeVehicle={activeVehicle}
                items={activeItems}
                allVehicleLogs={activeMaintenanceLogs}
                onSelectVehicle={(id) => persistSettings({ ...settings, selectedVehicleId: id })}
                onOpenAddTour={() => {
                  setEditingTourLog(null);
                  setTourModalOpen(true);
                }}
                onOpenEditTour={(log) => {
                  setEditingTourLog(log);
                  setTourModalOpen(true);
                }}
                onDeleteTour={handleDeleteTourLog}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsScreen
                settings={settings}
                adState={adState}
                vehicles={vehicles}
                maintenanceItems={maintenanceItems}
                reminders={reminders}
                upcomingSchedules={upcomingSchedules}
                notificationPermission={notificationPermission}
                googleSession={googleSession}
                cloudBusy={cloudBusy}
                onChangeLanguage={handleChangeLanguage}
                onChangeCurrency={handleChangeCurrency}
                onChangeUnitSystem={handleChangeUnitSystem}
                onChangeTheme={handleChangeTheme}
                onToggleNotifications={handleToggleNotifications}
                onChangeReminderTime={handleChangeReminderTime}
                onToggleReminderKey={handleToggleReminderKey}
                onSnoozeReminder={handleSnoozeReminder}
                onResyncNotifications={() =>
                  refreshReminders(
                    vehicles,
                    lang,
                    settings.notificationsEnabled,
                    settings.cancelledReminderIds ?? [],
                  )
                }
                onCancelReminder={handleCancelReminder}
                onUpdateGoogleClientId={(googleClientId) => persistSettings({ ...settings, googleClientId })}
                onGoogleSignIn={handleGoogleSignIn}
                onGoogleSignOut={handleGoogleSignOut}
                onGoogleBackup={handleGoogleCloudBackup}
                onGoogleRestore={handleGoogleCloudRestore}
                onToggleWeeklyCloudBackup={handleToggleWeeklyCloudBackup}
                onExportBackup={handleExportBackup}
                onImportBackupFile={handleImportBackup}
                onExportCsvReport={handleExportCsvReport}
                onExportPdfReport={handleExportPdfReport}
                onResetAllData={handleResetAllData}
                onRequestConfirm={requestConfirm}
              />
            )}
          </main>

          {/* M3 Bottom Navigation Bar (Compact < 600px) + Clean AdMob Banner */}
          <div className="bottom-fixed-stack">
            <nav className="bottom-nav" aria-label="Main Navigation">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-btn ${activeTab === item.id ? 'active' : ''}`}
                  onClick={() => handleSwitchTab(item.id)}
                  id={`nav-${item.id}`}
                  data-testid={`nav-${item.id}`}
                >
                  <span className="nav-icon-pill">{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>

            <AdMobBottomBanner lang={lang} />
          </div>
        </div>

        {/* M-04: Bulk Post-Registration Consumables Setup Sheet (All items + Hide toggle + Sticky Footer; closing NEVER cancels vehicle save!) */}
        {onboardingVehicleId && onboardingItems.length > 0 && (
          <div
            className="modal-overlay"
            role="dialog"
            aria-modal="true"
            data-testid="onboarding-service-modal"
            onClick={() => setOnboardingVehicleId(null)}
          >
            <div
              ref={onboardingModalRef}
              className="modal-card modal-card-sticky"
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-sticky-header">
                <h3 style={{ margin: 0, fontSize: 17 }}>{translate(lang, 'garage.onboarding.title')}</h3>
                <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--md-text-secondary)' }}>
                  {translate(lang, 'garage.onboarding.desc')}
                </p>
                <div style={{ fontSize: 12, color: 'var(--md-green)', marginTop: 6 }} data-testid="onboarding-safe-note">
                  {translate(lang, 'garage.onboarding.safeCloseNote')}
                </div>
              </div>

              <div className="modal-sticky-body">
                <div className="form-grid">
                  {onboardingItems.map((item) => {
                    const draft = onboardingDrafts[item.id] ?? { km: '', date: '', hidden: false };
                    return (
                      <div
                        key={item.id}
                        data-testid={`onboarding-item-${item.id}`}
                        style={{
                          background: 'var(--md-surface-high)',
                          borderRadius: 14,
                          padding: 14,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                          opacity: draft.hidden ? 0.62 : 1,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <div style={{ fontSize: 14, fontWeight: 700 }}>
                            {resolveMaintenanceItemName(item, lang)}
                          </div>
                          <button
                            type="button"
                            className={`filter-chip ${draft.hidden ? 'active' : ''}`}
                            style={{ minHeight: 34, padding: '0 10px', fontSize: 12 }}
                            data-testid={`onboarding-hide-${item.id}`}
                            onClick={() =>
                              setOnboardingDrafts((prev) => ({
                                ...prev,
                                [item.id]: { ...draft, hidden: !draft.hidden },
                              }))
                            }
                          >
                            {draft.hidden
                              ? translate(lang, 'garage.onboarding.hiddenBadge')
                              : translate(lang, 'garage.onboarding.hideToggle')}
                          </button>
                        </div>

                        {!draft.hidden && (
                          <div className="form-row-2">
                            {item.intervalKm && (
                              <div className="field">
                                <label>{translate(lang, 'dashboard.itemForm.lastReplacedKm', { unit: unitLabels.dist })}</label>
                                <input
                                  type="number"
                                  min={0}
                                  className="input mono"
                                  placeholder={unitLabels.dist}
                                  value={draft.km}
                                  onWheel={(e) => e.currentTarget.blur()}
                                  onChange={(e) =>
                                    setOnboardingDrafts((prev) => ({
                                      ...prev,
                                      [item.id]: { ...draft, km: e.target.value },
                                    }))
                                  }
                                />
                              </div>
                            )}
                            {item.intervalMonths && (
                              <div className="field">
                                <label>{translate(lang, 'dashboard.itemForm.lastReplacedDate')}</label>
                                <DateInput
                                  lang={lang}
                                  value={draft.date}
                                  max={getTodayIsoDate()}
                                  onChange={(val) =>
                                    setOnboardingDrafts((prev) => ({
                                      ...prev,
                                      [item.id]: { ...draft, date: val },
                                    }))
                                  }
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="modal-sticky-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  data-testid="onboarding-skip-btn"
                  onClick={() => setOnboardingVehicleId(null)}
                >
                  {translate(lang, 'garage.onboarding.skipBtn')}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  data-testid="onboarding-save-btn"
                  onClick={handleSaveOnboardingDrafts}
                >
                  {translate(lang, 'garage.onboarding.saveBtn')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* T-01: Single Shared Tour Create/Edit Modal */}
        <TourModal
          open={tourModalOpen}
          editingTourLog={editingTourLog}
          activeVehicle={activeVehicle}
          lang={lang}
          unitSystem={unitSystem}
          onClose={() => {
            setTourModalOpen(false);
            setEditingTourLog(null);
          }}
          onCreateTour={handleLogTouring}
          onUpdateTour={handleUpdateMaintenanceLog}
          onRequestConfirm={requestConfirm}
          onDirtyChange={onTourDirtyChange}
        />

        {/* Interstitial & Rewarded Ad Modals */}
        <InterstitialAdModal
          open={interstitialOpen}
          lang={lang}
          countToday={adState.interstitialCountToday}
          onClose={() => setInterstitialOpen(false)}
        />
        <RewardedAdModal
          open={rewardTarget !== null}
          lang={lang}
          rewardLabel={
            rewardTarget === 'extraVehicles'
              ? translate(lang, 'garage.unlockExtraBtn')
              : translate(lang, 'fuel.chartUnlockBtn')
          }
          durationLabel={
            rewardTarget === 'extraVehicles'
              ? translate(lang, 'ads.rewardedDurationPermanent')
              : translate(lang, 'ads.rewardedDuration24h')
          }
          errorText={rewardError}
          busy={rewardBusy}
          onClaim={handleClaimReward}
          onRetry={() => {
            if (rewardTarget) {
              void handleRequestReward(rewardTarget);
            }
          }}
          onCancel={() => {
            setRewardTarget(null);
            setRewardError(null);
          }}
        />

        {/* M3 In-app Confirmation Modal */}
        <ConfirmModal
          open={confirmState !== null}
          lang={lang}
          options={confirmState}
          onConfirm={() => handleConfirmResolve(true)}
          onCancel={() => handleConfirmResolve(false)}
        />
      </div>
    </div>
  );
};

export default App;
