import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  createBackupPayload,
  exportBackupToFile,
  parseAndValidateBackupJson,
} from '../services/backupService';
import {
  canShowInterstitialOnEvent,
  getInterstitialAvailabilityStatus,
  MAX_DAILY_INTERSTITIALS,
  normalizeAdStateForDay,
} from '../services/adMobService';
import {
  clearBackOverlayStackForTest,
  dispatchAndroidBackButton,
  registerBackOverlay,
} from '../utils/backButtonStack';
import { createDefaultSettings } from '../db/storage';
import { translate } from '../i18n/i18n';
import type { AdState } from '../types/models';

vi.mock('@capacitor/filesystem', () => ({
  Directory: {
    Cache: 'CACHE',
    Documents: 'DOCUMENTS',
  },
  Encoding: {
    UTF8: 'utf8',
  },
  Filesystem: {
    writeFile: vi.fn().mockResolvedValue({ uri: 'file:///data/user/0/app/cache/motogauge-backup.json' }),
  },
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    share: vi.fn().mockResolvedValue({ activityType: 'com.android.share' }),
  },
}));

const ROOT_DIR = path.resolve(__dirname, '../..');

describe('Play Store & Android APK Release Blocker Patches (Patches 1–4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearBackOverlayStackForTest();
  });

  // ------------------------------------------------------------------
  // Patch 1: Zero GPS/Location APIs + v1 Backup Latitude/Longitude Compatibility
  // ------------------------------------------------------------------
  it('Patch 1: restores v1 backups containing legacy latitude/longitude cleanly while saving new logs with null coordinates', () => {
    const legacyV1WithCoords = JSON.stringify({
      app: 'MotoGauge',
      schemaVersion: 1,
      exportedAt: '2026-12-01T09:00:00.000Z',
      vehicles: [
        {
          id: 'v1',
          type: 'bike',
          name: 'CB400SF',
          odometerKm: 12000,
          inspectionExpiryDate: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      maintenanceItems: [],
      maintenanceLogs: [],
      fuelLogs: [
        {
          id: 'f_legacy_gps',
          vehicleId: 'v1',
          date: '2026-12-01',
          volumeL: 10.5,
          unitPrice: 1650,
          totalCost: 17325,
          odometerKm: 12000,
          isFull: true,
          stationName: 'SK Gangnam',
          latitude: 37.4979,
          longitude: 127.0276,
          createdAt: '2026-12-01T09:00:00.000Z',
        },
      ],
      settings: createDefaultSettings(),
    });

    const parsed = parseAndValidateBackupJson(legacyV1WithCoords);
    expect(parsed.fuelLogs).toHaveLength(1);
    expect(parsed.fuelLogs[0].stationName).toBe('SK Gangnam');
    expect(parsed.fuelLogs[0].latitude).toBe(37.4979);
    expect(parsed.fuelLogs[0].longitude).toBe(127.0276);

    // Verify FuelScreen saves new entries with latitude: null, longitude: null and has no GPS UI/imports
    const fuelScreenSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/FuelScreen.tsx'), 'utf8');
    expect(fuelScreenSrc).toContain('latitude: null');
    expect(fuelScreenSrc).toContain('longitude: null');
    expect(fuelScreenSrc).not.toContain('fuel-gps-btn');
    expect(fuelScreenSrc).not.toContain('locationService');
    expect(fs.existsSync(path.join(ROOT_DIR, 'src/services/locationService.ts'))).toBe(false);

    // Verify AndroidManifest.xml has zero location permissions
    const manifest = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).not.toContain('ACCESS_FINE_LOCATION');
    expect(manifest).not.toContain('ACCESS_COARSE_LOCATION');
    expect(manifest).not.toContain('ACCESS_BACKGROUND_LOCATION');
  });

  // ------------------------------------------------------------------
  // Patch 2: @capacitor/app Installed + Android Back Button Priority (No Interstitial)
  // ------------------------------------------------------------------
  it('Patch 2: verifies @capacitor/app installation and back-button priority (overlay -> home -> exit, zero interstitial)', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    expect(pkg.dependencies['@capacitor/app']).toMatch(/^\^?6\./);

    const closedOrder: string[] = [];
    const unregisterDrawer = registerBackOverlay(() => closedOrder.push('drawer'));
    const unregisterConfirm = registerBackOverlay(() => closedOrder.push('confirm'));

    const navigateHome = vi.fn();
    const exitApp = vi.fn();

    // Priority 1a: Topmost overlay (confirm) closes first
    const r1 = await dispatchAndroidBackButton({
      activeTab: 'garage',
      navigateHome,
      exitApp,
    });
    expect(r1).toBe('closed_overlay');
    expect(closedOrder).toEqual(['confirm']);
    expect(navigateHome).not.toHaveBeenCalled();
    expect(exitApp).not.toHaveBeenCalled();
    unregisterConfirm();

    // Priority 1b: Next open overlay (drawer) closes next
    const r2 = await dispatchAndroidBackButton({
      activeTab: 'garage',
      navigateHome,
      exitApp,
    });
    expect(r2).toBe('closed_overlay');
    expect(closedOrder).toEqual(['confirm', 'drawer']);
    unregisterDrawer();

    // Priority 2: No overlay & non-dashboard tab -> navigate to Cockpit home (never exit, never show interstitial)
    const r3 = await dispatchAndroidBackButton({
      activeTab: 'fuel',
      navigateHome,
      exitApp,
    });
    expect(r3).toBe('navigated_home');
    expect(navigateHome).toHaveBeenCalledTimes(1);
    expect(exitApp).not.toHaveBeenCalled();

    const readyAd: AdState = {
      interstitialDate: '2026-12-17',
      interstitialCountToday: 0,
      lastInterstitialAt: null,
      extraVehiclesUnlocked: false,
      monthlyChartUnlocked: false,
    };
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        readyAd,
        { totalRecords: 10, tabTransitions: 10, targetTab: 'dashboard', isBackNavigation: true },
        new Date('2026-12-17T03:00:00.000Z'),
      ),
    ).toBe(false);

    // Priority 3: On dashboard with no overlay -> exit app cleanly
    const r4 = await dispatchAndroidBackButton({
      activeTab: 'dashboard',
      navigateHome,
      exitApp,
    });
    expect(r4).toBe('exited_app');
    expect(exitApp).toHaveBeenCalledTimes(1);
  });

  // ------------------------------------------------------------------
  // Patch 3 (R-05): Ad Preferences Daily Limit 3-State Status + Local Midnight Reset
  // ------------------------------------------------------------------
  it('Patch 3 (R-05): distinguishes daily_limit (2/2 + 0s cooldown), cooldown (1/2 + waiting), ready (1/2 + 0s), and resets at local midnight', () => {
    const baseNow = new Date('2026-12-17T05:00:00.000Z'); // 2026-12-17 14:00 KST

    // (a) 2/2 daily cap reached + cooldown elapsed (10 min ago) => 'daily_limit' (NEVER 'ready'!)
    const cappedState: AdState = {
      interstitialDate: '2026-12-17',
      interstitialCountToday: MAX_DAILY_INTERSTITIALS,
      lastInterstitialAt: baseNow.getTime() - 10 * 60 * 1000,
      extraVehiclesUnlocked: false,
      monthlyChartUnlocked: false,
    };
    expect(getInterstitialAvailabilityStatus(cappedState, baseNow, 'Asia/Seoul')).toBe('daily_limit');
    expect(translate('ko', 'settings.cooldownDailyLimit')).toBe('오늘 한도 도달 (내일 00:00 초기화)');
    expect(translate('ja', 'settings.cooldownDailyLimit')).toBe('本日の上限に到達（明日00:00リセット）');
    expect(translate('en', 'settings.cooldownDailyLimit')).toBe('Daily limit reached (resets at 00:00)');

    // (b) 1/2 + cooldown remaining (2 min ago < 5 min) => 'cooldown'
    const waitingState: AdState = {
      ...cappedState,
      interstitialCountToday: 1,
      lastInterstitialAt: baseNow.getTime() - 2 * 60 * 1000,
    };
    expect(getInterstitialAvailabilityStatus(waitingState, baseNow, 'Asia/Seoul')).toBe('cooldown');

    // (c) 1/2 + cooldown elapsed (6 min ago >= 5 min) => 'ready'
    const readyState: AdState = {
      ...cappedState,
      interstitialCountToday: 1,
      lastInterstitialAt: baseNow.getTime() - 6 * 60 * 1000,
    };
    expect(getInterstitialAvailabilityStatus(readyState, baseNow, 'Asia/Seoul')).toBe('ready');

    // (d) Local midnight rollover: 2026-12-16 15:01 UTC == 2026-12-17 00:01 KST (next local day!)
    const prevDayCapped: AdState = {
      interstitialDate: '2026-12-16',
      interstitialCountToday: MAX_DAILY_INTERSTITIALS,
      lastInterstitialAt: Date.parse('2026-12-16T14:50:00.000Z'), // 11 min prior -> cooldown elapsed
      extraVehiclesUnlocked: false,
      monthlyChartUnlocked: false,
    };
    const justAfterLocalMidnight = new Date('2026-12-16T15:01:00.000Z');
    const normalized = normalizeAdStateForDay(prevDayCapped, justAfterLocalMidnight, 'Asia/Seoul');
    expect(normalized.interstitialDate).toBe('2026-12-17');
    expect(normalized.interstitialCountToday).toBe(0);
    expect(getInterstitialAvailabilityStatus(prevDayCapped, justAfterLocalMidnight, 'Asia/Seoul')).toBe(
      'ready',
    );
  });

  // ------------------------------------------------------------------
  // Patch 4: Android 11+ JSON Backup Export (Directory.Cache -> @capacitor/share)
  // ------------------------------------------------------------------
  it('Patch 4: exports JSON backup to Directory.Cache on native Android and handles Share cancel gracefully', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const writeFileMock = vi.mocked(Filesystem.writeFile);
    const shareMock = vi.mocked(Share.share);
    writeFileMock.mockReset();
    shareMock.mockReset();
    writeFileMock.mockResolvedValue({ uri: 'file:///data/user/0/app/cache/motogauge-backup.json' });

    const payload = createBackupPayload({
      vehicles: [],
      maintenanceItems: [],
      maintenanceLogs: [],
      fuelLogs: [],
      settings: createDefaultSettings(),
    });

    // Case 1: Native write to Directory.Cache + Share sheet succeeds
    shareMock.mockResolvedValueOnce({ activityType: 'com.android.share' });
    const res1 = await exportBackupToFile(payload);
    expect(writeFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
        path: expect.stringMatching(/^motogauge-backup-\d{4}-\d{2}-\d{2}\.json$/),
      }),
    );
    expect(shareMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: res1.filename,
        url: 'file:///data/user/0/app/cache/motogauge-backup.json',
      }),
    );
    expect(res1.method).toBe('native_share');

    // Case 2: User cancels Share sheet -> resolves cleanly without throwing
    shareMock.mockRejectedValueOnce(new Error('Share canceled'));
    const res2 = await exportBackupToFile(payload);
    expect(res2.method).toBe('native_file');
  });
});
