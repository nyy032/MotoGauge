import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    createChannel: vi.fn().mockResolvedValue(undefined),
    requestPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
    checkPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
    getPending: vi.fn().mockResolvedValue({ notifications: [] }),
    cancel: vi.fn().mockResolvedValue(undefined),
    schedule: vi.fn().mockResolvedValue({ notifications: [] }),
  },
}));
import {
  formatLocalDateIso,
  formatLocalDateTime,
  formatYearMonthHeader,
} from '../utils/dateTimeUtils';
import {
  BACKUP_SCHEMA_VERSION,
  buildBackupFilename,
  createBackupPayload,
  summarizeBackupPayload,
} from '../services/backupService';
import {
  isTourLog,
  migrateSnapshotData,
  resolveMaintenanceLogName,
} from '../engine/maintenanceEngine';
import { calculateFuelSummary } from '../engine/fuelEngine';
import {
  filterAndGroupMaintenanceLogs,
  filterAndGroupTourLogs,
  filterFuelEntries,
  normalizeSearchText,
} from '../engine/historyFilterEngine';
import {
  canShowInterstitialOnEvent,
  computeReportUnlockExpiryIso,
  isExtraVehiclesUnlocked,
  isReportUnlocked,
  REPORT_UNLOCK_DURATION_MS,
  triggerNativeRewarded,
} from '../services/adMobService';
import {
  buildOverdueDedupKey,
  buildUnifiedReminders,
  buildUpcomingSchedules,
  diagnoseReminderEligibility,
  NOTIFICATION_CHANNEL_ID,
  resyncNotifications,
  selectNativeNotificationsToSchedule,
  stableNotificationId,
} from '../services/notificationService';
import { createDefaultSettings } from '../db/storage';
import { translate } from '../i18n/i18n';
import type { AdState, FuelLog, MaintenanceItem, MaintenanceLog, Vehicle } from '../types/models';

const CSS_PATH = path.resolve(__dirname, '../styles/app.css');
const APP_CSS = fs.readFileSync(CSS_PATH, 'utf8');

const makeVehicle = (overrides: Partial<Vehicle> = {}): Vehicle => ({
  id: 'veh_1',
  type: 'bike',
  name: 'Honda CB400SF',
  odometerKm: 12000,
  inspectionExpiryDate: '2027-06-30',
  insuranceExpiryDate: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const makeItem = (overrides: Partial<MaintenanceItem> = {}): MaintenanceItem => ({
  id: 'item_oil',
  vehicleId: 'veh_1',
  presetId: 'bike_engine_oil',
  name: '엔진오일',
  icon: 'droplet',
  intervalKm: 3000,
  intervalMonths: 6,
  lastReplacedKm: 11800,
  lastReplacedDate: '2026-07-01',
  dueDateOverride: null,
  isInspection: false,
  sortOrder: 0,
  ...overrides,
});

const makeAdState = (overrides: Partial<AdState> = {}): AdState => ({
  interstitialDate: '2026-12-17',
  interstitialCountToday: 0,
  lastInterstitialAt: null,
  extraVehiclesUnlocked: false,
  monthlyChartUnlocked: false,
  ...overrides,
});

describe('Final 6 Approved Works (R-02, T-01, M-04, M-09, P-07, R-01)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // ------------------------------------------------------------------
  // Work 1 (R-02): Local Date/Time Formatter & UTC Consistency
  // ------------------------------------------------------------------
  it('R-02: formats ISO UTC backup timestamps into local 24h time & matching local filename while preserving UTC exportedAt', () => {
    // 2026-12-16 15:05 UTC == 2026-12-17 00:05 KST/JST (+9h next calendar day!)
    const utcIso = '2026-12-16T15:05:00.000Z';

    const seoulText = formatLocalDateTime(utcIso, 'ko', 'Asia/Seoul');
    expect(seoulText).toMatch(/^2026-12-17 00:05 \(.+\)$/);

    const tokyoDate = formatLocalDateIso(utcIso, 'Asia/Tokyo');
    expect(tokyoDate).toBe('2026-12-17');

    const filename = buildBackupFilename(utcIso, 'Asia/Tokyo');
    expect(filename).toBe('motogauge-backup-2026-12-17.json');

    const payload = createBackupPayload({
      vehicles: [],
      maintenanceItems: [],
      maintenanceLogs: [],
      fuelLogs: [],
      settings: createDefaultSettings(),
    });
    expect(payload.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(payload.schemaVersion).toBe(1);
    expect(payload.exportedAt.endsWith('Z')).toBe(true);
  });

  // ------------------------------------------------------------------
  // Work 2 (T-01): Dedicated Tours 5th Tab & Logical View Separation
  // ------------------------------------------------------------------
  it('T-01: separates tours logically without schema changes, localizes legacy tour_log, and splits backup counts', () => {
    const legacyTour: MaintenanceLog = {
      id: 't_legacy',
      vehicleId: 'veh_1',
      itemId: 'tour_log', // legacy v1 row without entryType
      itemName: '투어링 기록',
      replacedKm: 12150,
      replacedDate: '2026-12-10',
      tripDistanceKm: 150,
      memo: '양평 드라이브',
      createdAt: '2026-12-10T09:00:00Z',
    };
    const maintLog: MaintenanceLog = {
      id: 'm_1',
      vehicleId: 'veh_1',
      itemId: 'item_oil',
      presetId: 'bike_engine_oil',
      entryType: 'maintenance',
      itemName: '엔진오일',
      replacedKm: 12000,
      replacedDate: '2026-12-01',
      cost: 50000,
      createdAt: '2026-12-01T09:00:00Z',
    };

    expect(isTourLog(legacyTour)).toBe(true);
    expect(isTourLog(maintLog)).toBe(false);

    // Legacy hardcoded Korean tour title localizes cleanly into ja/en
    expect(resolveMaintenanceLogName(legacyTour, [], 'ja')).toBe('ツーリング記録');
    expect(resolveMaintenanceLogName(legacyTour, [], 'en')).toBe('Touring Log');

    // Backup restore summary separates maintenance vs tour counts cleanly
    const payload = createBackupPayload({
      vehicles: [makeVehicle()],
      maintenanceItems: [],
      maintenanceLogs: [legacyTour, maintLog],
      fuelLogs: [],
      settings: createDefaultSettings(),
    });
    const summary = summarizeBackupPayload(payload);
    expect(summary.maintenanceOnlyCount).toBe(1);
    expect(summary.tourLogCount).toBe(1);
    expect(summary.maintenanceLogCount).toBe(2);

    // 5-tab responsive bottom nav & landscape rail CSS rules exist
    expect(APP_CSS).toContain('grid-template-columns: repeat(5, minmax(0, 1fr))');
    expect(APP_CSS).toContain('@media (min-width: 600px) and (max-height: 460px)');
    expect(APP_CSS).toContain('env(safe-area-inset-bottom');
    expect(translate('ko', 'nav.tour')).toBe('투어');
    expect(translate('ja', 'nav.tour')).toBe('ツアー');
    expect(translate('en', 'nav.tour')).toBe('Tours');
  });

  // ------------------------------------------------------------------
  // Work 3 (M-04): Optional Hidden Flag & Exclusion from Alerts/Schedules
  // ------------------------------------------------------------------
  it('M-04: defaults undefined hidden to false on v1 migration and excludes hidden items from schedules and notifications', () => {
    const legacyItem = makeItem({ id: 'legacy_item', hidden: undefined });
    const migrated = migrateSnapshotData({
      vehicles: [makeVehicle()],
      maintenanceItems: [legacyItem],
      maintenanceLogs: [],
    });
    expect(migrated.maintenanceItems[0].hidden).toBe(false);

    const visibleDueSoon = makeItem({
      id: 'item_vis',
      lastReplacedKm: 11800, // 200 km used, wait -> set lastReplacedKm 9200 => 200km left!
      lastReplacedDate: '2026-06-20',
      hidden: false,
    });
    const hiddenDueSoon = makeItem({
      id: 'item_hid',
      lastReplacedKm: 9200,
      lastReplacedDate: '2026-06-20',
      hidden: true,
    });
    const veh = makeVehicle({ odometerKm: 12000, inspectionExpiryDate: null, insuranceExpiryDate: null });

    const schedules = buildUpcomingSchedules({
      vehicles: [veh],
      maintenanceItems: [visibleDueSoon, hiddenDueSoon],
      language: 'ko',
      todayIso: '2026-12-17',
    });
    expect(schedules.some((s) => s.key === 'item:item_vis')).toBe(true);
    expect(schedules.some((s) => s.key === 'item:item_hid')).toBe(false);

    const reminders = buildUnifiedReminders({
      vehicles: [veh],
      maintenanceItems: [visibleDueSoon, hiddenDueSoon],
      language: 'ko',
      todayIso: '2026-12-17',
    });
    expect(reminders.some((r) => r.itemKey === 'item:item_vis')).toBe(true);
    expect(reminders.some((r) => r.itemKey === 'item:item_hid')).toBe(false);

    const diagOnlyHidden = diagnoseReminderEligibility([veh], [hiddenDueSoon], '2026-12-17');
    expect(diagOnlyHidden.status).toBe('none_configured');
  });

  // ------------------------------------------------------------------
  // Work 4 (M-09): Settings Interstitial Ban, Timed Rewards & Offline Safety
  // ------------------------------------------------------------------
  it('M-09: blocks interstitials on Settings/launch/exit/back, enforces permanent vs 24h rewards, and never unlocks offline', async () => {
    const adState = makeAdState();
    const now = new Date('2026-12-17T10:00:00.000Z');

    // Navigating to Settings MUST NEVER show interstitial
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        adState,
        { totalRecords: 5, tabTransitions: 5, targetTab: 'settings' },
        now,
      ),
    ).toBe(false);

    // App launch, exit, and hardware back navigation MUST NEVER show interstitial
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        adState,
        { totalRecords: 5, tabTransitions: 5, targetTab: 'fuel', isAppLaunch: true },
        now,
      ),
    ).toBe(false);
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        adState,
        { totalRecords: 5, tabTransitions: 5, targetTab: 'fuel', isAppExit: true },
        now,
      ),
    ).toBe(false);
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        adState,
        { totalRecords: 5, tabTransitions: 5, targetTab: 'fuel', isBackNavigation: true },
        now,
      ),
    ).toBe(false);

    // Clean non-Settings tab transition still works
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        adState,
        { totalRecords: 5, tabTransitions: 5, targetTab: 'tour' },
        now,
      ),
    ).toBe(true);

    // Permanent vehicle unlock vs 24-hour timed report unlock
    expect(isExtraVehiclesUnlocked({ vehicleUnlockPermanent: true }, adState)).toBe(true);
    const expiryIso = computeReportUnlockExpiryIso(now);
    expect(isReportUnlocked({ reportUnlockedUntil: expiryIso }, adState, now.getTime() + 1000)).toBe(true);
    expect(
      isReportUnlocked(
        { reportUnlockedUntil: expiryIso },
        adState,
        now.getTime() + REPORT_UNLOCK_DURATION_MS + 1000,
      ),
    ).toBe(false);

    // Offline rewarded ad MUST fail safely without unlocking
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });
    const offlineRes = await triggerNativeRewarded();
    expect(offlineRes.earned).toBe(false);
    expect(offlineRes.error).toBe('OFFLINE');
    Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true });
  });

  // ------------------------------------------------------------------
  // Work 5 (P-07): Pre-Evaluated Fuel Filter, Non-Fragmented Month Groups & NFKC Search
  // ------------------------------------------------------------------
  it('P-07: preserves cross-boundary partial-fill economy, keeps Year-Month groups contiguous, and supports NFKC search', () => {
    // Full baseline (Oct) -> Partial 5L (Nov) -> Full 5L (Dec): 250km / 10L = 25.00 km/L
    const fullHistory: FuelLog[] = [
      {
        id: 'f1',
        vehicleId: 'veh_1',
        date: '2026-10-10',
        odometerKm: 1000,
        volumeL: 10,
        unitPrice: 1650,
        totalCost: 16500,
        isFull: true,
        stationName: 'ENEOS 新宿SS',
        createdAt: '2026-10-10T10:00:00Z',
      },
      {
        id: 'f2',
        vehicleId: 'veh_1',
        date: '2026-11-05',
        odometerKm: 1120,
        volumeL: 5,
        unitPrice: 1700,
        totalCost: 8500,
        isFull: false,
        stationName: 'SK에너지',
        createdAt: '2026-11-05T10:00:00Z',
      },
      {
        id: 'f3',
        vehicleId: 'veh_1',
        date: '2026-12-15',
        odometerKm: 1250,
        volumeL: 5,
        unitPrice: 1680,
        totalCost: 8400,
        isFull: true,
        stationName: 'ＥＮＥＯＳ 渋谷', // full-width ENEOS for NFKC test!
        createdAt: '2026-12-15T10:00:00Z',
      },
    ];

    const summary = calculateFuelSummary(fullHistory);
    // Filter to 1m (only Dec entry matches), yet its merged real economy MUST remain 25.00 km/L!
    const filtered1m = filterFuelEntries(summary.entries, {
      period: '1m',
      fillType: 'all',
      query: 'eneos', // half-width lowercase matches full-width ＥＮＥＯＳ via NFKC!
      todayIso: '2026-12-17',
    });
    expect(filtered1m.isFiltered).toBe(true);
    expect(filtered1m.count).toBe(1);
    expect(filtered1m.entries[0].kmPerLiter).toBe(25);
    expect(filtered1m.averageKmPerL).toBe(25);
    expect(normalizeSearchText('ＥＮＥＯＳ')).toBe('eneos');

    // Maintenance Year-Month groups stay contiguous in strict descending date -> odometer order
    const logs: MaintenanceLog[] = [
      {
        id: 'm1',
        vehicleId: 'veh_1',
        itemId: 'item_oil',
        entryType: 'maintenance',
        itemName: '엔진오일',
        replacedKm: 11000,
        replacedDate: '2026-11-10',
        cost: 40000,
        createdAt: '2026-11-10T10:00:00Z',
      },
      {
        id: 'm2',
        vehicleId: 'veh_1',
        itemId: 'item_oil',
        entryType: 'maintenance',
        itemName: '엔진오일',
        replacedKm: 12100,
        replacedDate: '2026-12-15',
        cost: 45000,
        createdAt: '2026-12-15T10:00:00Z',
      },
      {
        id: 'm3',
        vehicleId: 'veh_1',
        itemId: 'item_chain',
        entryType: 'maintenance',
        itemName: '체인 청소·급유',
        replacedKm: 12050,
        replacedDate: '2026-12-15',
        cost: 10000,
        createdAt: '2026-12-15T09:00:00Z',
      },
      {
        id: 't1',
        vehicleId: 'veh_1',
        itemId: 'tour_log',
        entryType: 'tour',
        itemName: '투어링 기록',
        replacedKm: 12200,
        replacedDate: '2026-12-16',
        tripDistanceKm: 100,
        memo: '강릉 투어',
        createdAt: '2026-12-16T10:00:00Z',
      },
    ];

    const maintGrouped = filterAndGroupMaintenanceLogs(logs, [], 'ko', {
      period: 'all',
      itemId: 'all',
      todayIso: '2026-12-17',
    });
    expect(maintGrouped.count).toBe(3); // tour excluded!
    expect(maintGrouped.groups.map((g) => g.yearMonth)).toEqual(['2026-12', '2026-11']);
    expect(maintGrouped.groups[0].logs.map((l) => l.id)).toEqual(['m2', 'm3']); // same date sorted by odometer DESC
    expect(formatYearMonthHeader('2026-12', 'ko')).toBe('2026년 12월');
    expect(formatYearMonthHeader('2026-12', 'ja')).toBe('2026年12月');
    expect(formatYearMonthHeader('2026-12', 'en')).toBe('Dec 2026');

    const tourGrouped = filterAndGroupTourLogs(logs, { period: 'all', query: '강릉' });
    expect(tourGrouped.count).toBe(1);
    expect(tourGrouped.totalTripKm).toBe(100);
  });

  // ------------------------------------------------------------------
  // Work 6 (R-01): Deterministic Int32 ID, Inexact Channel, Overdue Dedup & Resync
  // ------------------------------------------------------------------
  it('R-01: generates deterministic int32 IDs, schedules inexact channel notifications with overdue dedup, and resyncs cleanly', async () => {
    const id1 = stableNotificationId('veh_1:inspection:7:2027-06-30');
    const id2 = stableNotificationId('veh_1:inspection:7:2027-06-30');
    const id3 = stableNotificationId('veh_1:inspection:1:2027-06-30');
    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
    expect(id1).toBeGreaterThan(0);
    expect(id1).toBeLessThanOrEqual(2_000_000_000);

    const pastVeh = makeVehicle({ inspectionExpiryDate: '2026-12-01' });
    const unified = buildUnifiedReminders({
      vehicles: [pastVeh],
      maintenanceItems: [],
      language: 'ko',
      todayIso: '2026-12-17',
    });
    expect(unified.length).toBe(1);
    const dedupKey = buildOverdueDedupKey(unified[0].itemKey!, unified[0].expiryDate);

    // First sync schedules overdue notification with channelId & inexact schedule (no allowWhileIdle)
    const firstPass = selectNativeNotificationsToSchedule(unified, '09:00', new Set());
    expect(firstPass.toSchedule.length).toBe(1);
    expect(firstPass.toSchedule[0].channelId).toBe(NOTIFICATION_CHANNEL_ID);
    expect('allowWhileIdle' in firstPass.toSchedule[0].schedule).toBe(false);
    expect(firstPass.newlyMarkedOverdueKeys).toContain(dedupKey);

    // Second sync with dedupKey already marked MUST NOT re-schedule duplicate overdue alert
    const secondPass = selectNativeNotificationsToSchedule(unified, '09:00', new Set([dedupKey]));
    expect(secondPass.toSchedule.length).toBe(0);

    // Resync returns empty reminders when notifications are toggled off
    const offRes = await resyncNotifications([pastVeh], 'ko', false, []);
    expect(offRes.reminders).toEqual([]);

    // Settings badge explicitly reflects date-only OS push vs distance in-app role
    expect(translate('ko', 'settings.notifThresholdsBadge')).toContain('D-7');
    expect(translate('ko', 'settings.notifThresholdsBadge')).not.toContain('D-300');
    expect(translate('ko', 'settings.notifDistanceInAppNote')).toContain('D-300');
  });

  it('R-01: resyncNotifications cancels stale OS pending IDs on hide/delete/restore and creates Android channel', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const createChannelMock = vi.mocked(LocalNotifications.createChannel);
    const requestPermMock = vi.mocked(LocalNotifications.requestPermissions);
    const getPendingMock = vi.mocked(LocalNotifications.getPending);
    const cancelMock = vi.mocked(LocalNotifications.cancel);
    const scheduleMock = vi.mocked(LocalNotifications.schedule);

    createChannelMock.mockClear();
    cancelMock.mockClear();
    scheduleMock.mockClear();
    requestPermMock.mockResolvedValue({ display: 'granted' });
    getPendingMock.mockResolvedValue({ notifications: [{ id: 99999 }] } as never);

    const veh = makeVehicle({ inspectionExpiryDate: '2027-06-30', insuranceExpiryDate: null });
    const hiddenItem = makeItem({
      id: 'item_hidden_1',
      lastReplacedDate: '2026-12-01',
      intervalMonths: 6,
      hidden: true,
    });

    await resyncNotifications([veh], 'ko', true, [], {
      maintenanceItems: [hiddenItem],
      reminderTime: '09:00',
    });

    expect(createChannelMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: NOTIFICATION_CHANNEL_ID, importance: 3 }),
    );
    // Stale pending ID 99999 MUST be cancelled before rescheduling (zero ghost notifications)
    expect(cancelMock).toHaveBeenCalledWith({ notifications: [{ id: 99999 }] });
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    const scheduledList = scheduleMock.mock.calls[0][0].notifications;
    // Hidden item excluded; only vehicle inspection D-7 & D-1 scheduled with channelId and inexact schedule
    expect(scheduledList.length).toBe(2);
    expect(scheduledList.every((n) => n.channelId === NOTIFICATION_CHANNEL_ID)).toBe(true);
    expect(scheduledList.every((n) => !('allowWhileIdle' in (n.schedule ?? {})))).toBe(true);
  });
});
