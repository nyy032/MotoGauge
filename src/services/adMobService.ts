import { Capacitor } from '@capacitor/core';
import {
  AdMob,
  BannerAdPosition,
  BannerAdSize,
  RewardAdPluginEvents,
} from '@capacitor-community/admob';
import type { AdState, AppSettings } from '../types/models';
import { formatLocalDateIso } from '../utils/dateTimeUtils';

/**
 * Official Google AdMob Test Ad Unit IDs (safe for development & Android emulator).
 * Replace with production IDs only in release builds.
 */
export const ADMOB_TEST_IDS = {
  androidBanner: 'ca-app-pub-3940256099942544/6300978111',
  androidInterstitial: 'ca-app-pub-3940256099942544/1033173712',
  androidRewarded: 'ca-app-pub-3940256099942544/5224354917',
};

export const MAX_DAILY_INTERSTITIALS = 2;
export const INTERSTITIAL_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
export const FREE_VEHICLE_LIMIT = 2;
export const REPORT_UNLOCK_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours (M-09)

export function normalizeAdStateForDay(
  state: AdState,
  now: Date = new Date(),
  timeZone?: string,
): AdState {
  const today = formatLocalDateIso(now, timeZone);
  if (state.interstitialDate !== today) {
    return {
      ...state,
      interstitialDate: today,
      interstitialCountToday: 0,
    };
  }
  return state;
}

export function getInterstitialCooldownRemainingMs(state: AdState, nowMs: number = Date.now()): number {
  if (!state.lastInterstitialAt) return 0;
  const elapsed = nowMs - state.lastInterstitialAt;
  return Math.max(0, INTERSTITIAL_COOLDOWN_MS - elapsed);
}

/**
 * Patch 3 (R-05): Three-state interstitial availability for Settings display:
 * 1) `daily_limit`: daily cap reached (`interstitialCountToday >= MAX_DAILY_INTERSTITIALS`)
 * 2) `cooldown`: below daily cap, within 5-minute cooldown window
 * 3) `ready`: below daily cap and cooldown elapsed
 */
export type InterstitialAvailabilityStatus = 'daily_limit' | 'cooldown' | 'ready';

export function getInterstitialAvailabilityStatus(
  state: AdState,
  now: Date = new Date(),
  timeZone?: string,
): InterstitialAvailabilityStatus {
  const normalized = normalizeAdStateForDay(state, now, timeZone);
  if (normalized.interstitialCountToday >= MAX_DAILY_INTERSTITIALS) {
    return 'daily_limit';
  }
  if (getInterstitialCooldownRemainingMs(normalized, now.getTime()) > 0) {
    return 'cooldown';
  }
  return 'ready';
}

/**
 * M-09: Confirmed reward unlock helpers (schema v1 optional fields with safe fallbacks).
 * - Extra vehicles (3+): PERMANENT (`settings.vehicleUnlockPermanent === true`)
 * - Detailed monthly chart & report: 24 HOURS (`settings.reportUnlockedUntil` ISO UTC)
 */
export function isExtraVehiclesUnlocked(
  settings: Pick<AppSettings, 'vehicleUnlockPermanent'>,
  adState: Pick<AdState, 'extraVehiclesUnlocked'>,
): boolean {
  return Boolean(settings.vehicleUnlockPermanent || adState.extraVehiclesUnlocked);
}

export function isReportUnlocked(
  settings: Pick<AppSettings, 'reportUnlockedUntil'>,
  adState: Pick<AdState, 'monthlyChartUnlocked'>,
  nowMs: number = Date.now(),
): boolean {
  if (settings.reportUnlockedUntil) {
    const expiresMs = new Date(settings.reportUnlockedUntil).getTime();
    return !Number.isNaN(expiresMs) && expiresMs > nowMs;
  }
  // Safe fallback for legacy v1 state prior to M-09
  if (settings.reportUnlockedUntil === undefined && adState.monthlyChartUnlocked) {
    return true;
  }
  return false;
}

export function computeReportUnlockExpiryIso(now: Date = new Date()): string {
  return new Date(now.getTime() + REPORT_UNLOCK_DURATION_MS).toISOString();
}

/**
 * M-09 Production Safety: Web preview mock rewarded modal MUST NEVER run in native Capacitor builds.
 */
export function isRewardedMockAllowed(): boolean {
  return !Capacitor.isNativePlatform();
}

/**
 * Strict user-friendly interstitial policy:
 * - Max 2 impressions per calendar day
 * - Minimum 5-minute cooldown between impressions
 */
export function canShowInterstitial(state: AdState, now: Date = new Date()): boolean {
  const normalized = normalizeAdStateForDay(state, now);
  if (normalized.interstitialCountToday >= MAX_DAILY_INTERSTITIALS) {
    return false;
  }
  if (getInterstitialCooldownRemainingMs(normalized, now.getTime()) > 0) {
    return false;
  }
  return true;
}

/**
 * P0-7, U-06 & M-09 Policy:
 * Interstitials are STRICTLY FORBIDDEN when:
 * 1) Immediately after fuel save, maintenance completion, or vehicle save
 * 2) Navigating to the Settings tab (`targetTab === 'settings'`)
 * 3) Any form has unsaved user input (`hasUnsavedFormInput === true`)
 * 4) App cold launch, app exit, or Android hardware/gesture back navigation
 * Eligible ONLY on clean non-Settings tab transitions after >= 4 switches and >= 2 saved logs.
 */
export interface InterstitialEventContext {
  totalRecords: number;
  tabTransitions: number;
  hasUnsavedFormInput?: boolean;
  targetTab?: 'dashboard' | 'garage' | 'fuel' | 'tour' | 'settings';
  isAppLaunch?: boolean;
  isAppExit?: boolean;
  isBackNavigation?: boolean;
}

export function canShowInterstitialOnEvent(
  event:
    | 'fuel_save'
    | 'maintenance_complete'
    | 'vehicle_save'
    | 'tab_transition'
    | 'app_launch'
    | 'app_exit'
    | 'back_navigation',
  state: AdState,
  context: InterstitialEventContext,
  now: Date = new Date(),
): boolean {
  if (context.hasUnsavedFormInput) return false;
  if (context.targetTab === 'settings') return false;
  if (context.isAppLaunch || context.isAppExit || context.isBackNavigation) return false;
  if (event !== 'tab_transition') return false;
  if (context.totalRecords < 2 || context.tabTransitions < 4) return false;
  return canShowInterstitial(state, now);
}

export function recordInterstitialShown(state: AdState, now: Date = new Date()): AdState {
  const normalized = normalizeAdStateForDay(state, now);
  return {
    ...normalized,
    interstitialCountToday: normalized.interstitialCountToday + 1,
    lastInterstitialAt: now.getTime(),
  };
}

export async function initializeNativeAdMob(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await AdMob.initialize({
      initializeForTesting: true,
    });
    await AdMob.showBanner({
      adId: ADMOB_TEST_IDS.androidBanner,
      adSize: BannerAdSize.ADAPTIVE_BANNER,
      position: BannerAdPosition.BOTTOM_CENTER,
      margin: 0,
      isTesting: true,
    });
  } catch (err) {
    console.warn('[MotoGauge] Native AdMob init skipped:', err);
  }
}

export async function triggerNativeInterstitial(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    await AdMob.prepareInterstitial({
      adId: ADMOB_TEST_IDS.androidInterstitial,
      isTesting: true,
    });
    await AdMob.showInterstitial();
    return true;
  } catch (err) {
    console.warn('[MotoGauge] Native Interstitial failed:', err);
    return false;
  }
}

export interface RewardedAdResult {
  earned: boolean;
  error?: 'OFFLINE' | 'LOAD_FAILED' | 'DISMISSED';
}

/**
 * M-09: Safe native rewarded ad flow:
 * - Blocks cleanly when offline (never unlocks on error / no-fill)
 * - Grants reward ONLY after the real native `RewardAdPluginEvents.Rewarded` callback fires
 */
export async function triggerNativeRewarded(): Promise<RewardedAdResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { earned: false, error: 'OFFLINE' };
  }
  if (!Capacitor.isNativePlatform()) {
    return { earned: false, error: 'LOAD_FAILED' };
  }

  let rewardedViaCallback = false;
  let listenerHandle: { remove: () => Promise<void> } | null = null;
  try {
    listenerHandle = await AdMob.addListener(RewardAdPluginEvents.Rewarded, (rewardItem) => {
      if (rewardItem && (rewardItem.amount === undefined || rewardItem.amount > 0)) {
        rewardedViaCallback = true;
      }
    });

    await AdMob.prepareRewardVideoAd({
      adId: ADMOB_TEST_IDS.androidRewarded,
      isTesting: true,
    });
    const reward = await AdMob.showRewardVideoAd();
    const earned = rewardedViaCallback || Boolean(reward && (reward.amount === undefined || reward.amount > 0));
    return earned ? { earned: true } : { earned: false, error: 'DISMISSED' };
  } catch (err) {
    console.warn('[MotoGauge] Native Rewarded failed:', err);
    return { earned: false, error: 'LOAD_FAILED' };
  } finally {
    try {
      await listenerHandle?.remove();
    } catch {
      // ignore cleanup error
    }
  }
}
