import { describe, expect, it } from 'vitest';
import {
  canShowInterstitial,
  INTERSTITIAL_COOLDOWN_MS,
  recordInterstitialShown,
} from '../adMobService';
import { buildInspectionReminders } from '../notificationService';
import {
  createBackupPayload,
  parseAndValidateBackupJson,
  serializeBackupJson,
} from '../backupService';
import { computeVehicleTenure } from '../../engine/maintenanceEngine';
import type { AdState, Vehicle } from '../../types/models';

describe('MotoGauge Policy, Notifications, Tenure & Backup Services', () => {
  it('Enforces AdMob interstitial max 2/day and 5-minute cooldown strictly', () => {
    const t0 = new Date('2026-12-16T09:00:00Z');
    let state: AdState = {
      interstitialDate: '2026-12-16',
      interstitialCountToday: 0,
      lastInterstitialAt: null,
      extraVehiclesUnlocked: false,
      monthlyChartUnlocked: false,
    };

    expect(canShowInterstitial(state, t0)).toBe(true);
    state = recordInterstitialShown(state, t0);
    expect(state.interstitialCountToday).toBe(1);

    // 4 minutes later -> blocked by 5-minute cooldown
    const t4m = new Date(t0.getTime() + INTERSTITIAL_COOLDOWN_MS - 60_000);
    expect(canShowInterstitial(state, t4m)).toBe(false);

    // 5 minutes later -> allowed (2nd impression)
    const t5m = new Date(t0.getTime() + INTERSTITIAL_COOLDOWN_MS);
    expect(canShowInterstitial(state, t5m)).toBe(true);
    state = recordInterstitialShown(state, t5m);
    expect(state.interstitialCountToday).toBe(2);

    // 2 hours later same day -> blocked by daily max 2
    const t2h = new Date(t5m.getTime() + 2 * 3_600_000);
    expect(canShowInterstitial(state, t2h)).toBe(false);

    // Next day -> reset and allowed
    const nextDay = new Date('2026-12-17T09:00:00Z');
    expect(canShowInterstitial(state, nextDay)).toBe(true);
  });

  it('Schedules D-30 and D-7 local notifications accurately', () => {
    const vehicles: Vehicle[] = [
      {
        id: 'v1',
        type: 'bike',
        name: 'Yamaha R3',
        odometerKm: 8000,
        inspectionExpiryDate: '2027-02-15',
        createdAt: '2026-12-16T00:00:00Z',
        updatedAt: '2026-12-16T00:00:00Z',
      },
    ];
    const reminders = buildInspectionReminders(vehicles, 'ja', '2026-12-16');
    expect(reminders).toHaveLength(2);
    expect(reminders[0].daysBefore).toBe(30);
    expect(reminders[0].triggerDate).toBe('2027-01-16');
    expect(reminders[1].daysBefore).toBe(7);
    expect(reminders[1].triggerDate).toBe('2027-02-08');
  });

  it('Round-trips JSON backup export and import validation', () => {
    const payload = createBackupPayload({
      vehicles: [
        {
          id: 'v1',
          type: 'car',
          name: 'Prius',
          odometerKm: 42000,
          inspectionExpiryDate: '2027-10-01',
          createdAt: '2026-12-16T00:00:00Z',
          updatedAt: '2026-12-16T00:00:00Z',
        },
      ],
      maintenanceItems: [],
      maintenanceLogs: [],
      fuelLogs: [],
      settings: {
        language: 'en',
        languageAuto: false,
        currency: 'USD',
        notificationsEnabled: true,
        selectedVehicleId: 'v1',
      },
    });
    const json = serializeBackupJson(payload);
    const restored = parseAndValidateBackupJson(json);
    expect(restored.vehicles[0].name).toBe('Prius');
    expect(restored.settings.language).toBe('en');

    expect(() => parseAndValidateBackupJson('{"not":"motogauge"}')).toThrow();
  });

  it('Computes vehicle managed days and owned days accurately', () => {
    const tenure = computeVehicleTenure(
      { createdAt: '2026-12-06T09:00:00Z', purchaseDate: '2025-12-16' },
      '2026-12-16',
    );
    expect(tenure.managedDays).toBe(11);
    expect(tenure.ownedDays).toBe(366);
  });
});
