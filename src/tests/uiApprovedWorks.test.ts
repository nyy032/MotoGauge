import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFuelDraftKey,
  buildGarageDraftKey,
  buildItemDraftKey,
  buildTourDraftKey,
  clearFormDraft,
  clearGarageActiveTarget,
  formatDraftSavedTime,
  loadFormDraft,
  loadGarageActiveTarget,
  saveFormDraft,
  saveGarageActiveTarget,
} from '../services/draftService';
import { canShowInterstitialOnEvent } from '../services/adMobService';
import { formatChartDateLabel } from '../components/FuelScreen';
import { translate } from '../i18n/i18n';
import type { AdState } from '../types/models';

const CSS_PATH = path.resolve(__dirname, '../styles/app.css');
const APP_CSS = fs.readFileSync(CSS_PATH, 'utf8');

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Approved UI Workstreams (U-01, U-03, U-04, U-05, U-06)', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  // ------------------------------------------------------------------
  // Work 1 (U-01): Draft Persistence & Per-Vehicle Isolation
  // ------------------------------------------------------------------
  it('U-01: saves, restores, isolates per vehicle ID, and deletes drafts cleanly', () => {
    const keyA = buildFuelDraftKey('veh_a');
    const keyB = buildFuelDraftKey('veh_b');
    expect(keyA).toBe('motogauge:draft:fuel:veh_a');
    expect(keyA).not.toBe(keyB);

    saveFormDraft(keyA, { odometerKm: '12540', volumeL: '9.8' });
    saveFormDraft(keyB, { odometerKm: '42000', volumeL: '35.0' });

    const loadedA = loadFormDraft<{ odometerKm: string; volumeL: string }>(keyA);
    const loadedB = loadFormDraft<{ odometerKm: string; volumeL: string }>(keyB);
    expect(loadedA?.data.odometerKm).toBe('12540');
    expect(loadedB?.data.odometerKm).toBe('42000');
    expect(loadedA?.updatedAt).toBeTruthy();

    clearFormDraft(keyA);
    expect(loadFormDraft(keyA)).toBeNull();
    expect(loadFormDraft(keyB)).not.toBeNull();
  });

  it('U-01: persists active garage drawer target and item/tour draft keys separately', () => {
    expect(buildGarageDraftKey(null)).toBe('motogauge:draft:garage:new');
    expect(buildGarageDraftKey('veh_1')).toBe('motogauge:draft:garage:veh_1');
    expect(buildItemDraftKey('veh_1', null)).toBe('motogauge:draft:item:veh_1:new');
    expect(buildTourDraftKey('veh_1')).toBe('motogauge:draft:tour:veh_1');

    saveGarageActiveTarget(null);
    expect(loadGarageActiveTarget()).toBe('new');
    saveGarageActiveTarget('veh_1');
    expect(loadGarageActiveTarget()).toBe('veh_1');
    clearGarageActiveTarget();
    expect(loadGarageActiveTarget()).toBeNull();
  });

  it('U-01: formats restored draft timestamp cleanly', () => {
    const formatted = formatDraftSavedTime('2026-12-16T08:45:00.000Z');
    expect(formatted).toMatch(/^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}$/);
  });

  // ------------------------------------------------------------------
  // Work 2 (U-03): Desktop Expansion >= 1280px & Drawer Sticky Footer
  // ------------------------------------------------------------------
  it('U-03: desktop expansion applies strictly at >= 1280px with sticky left column and drawer footer', () => {
    const desktopIdx = APP_CSS.indexOf('@media (min-width: 1280px)');
    expect(desktopIdx).toBeGreaterThan(-1);
    const desktopSection = APP_CSS.slice(desktopIdx);

    expect(desktopSection).toContain('max-width: 1220px');
    expect(desktopSection).toContain('position: sticky');
    expect(desktopSection).toContain('var(--banner-height)');
    // Ensure html/body uses overflow-x: clip so position: sticky works natively
    expect(APP_CSS).toContain('overflow-x: clip;');
    expect(APP_CSS).not.toContain('overflow-x: hidden;');
    expect(APP_CSS).toContain('.drawer-panel');
    expect(APP_CSS).toContain('.drawer-footer');
    expect(APP_CSS).toContain('flex-shrink: 0');
  });

  // ------------------------------------------------------------------
  // Work 3 (U-04): Light Mode WCAG AA Contrast & Token Unification
  // ------------------------------------------------------------------
  it('U-04: light mode primary button contrast meets WCAG AA >= 4.5:1', () => {
    const lightBlockMatch = APP_CSS.match(/:root\[data-theme='light'\]\s*\{([\s\S]*?)\}/);
    expect(lightBlockMatch).not.toBeNull();
    const lightBlock = lightBlockMatch![1];
    const accentMatch = lightBlock.match(/--md-accent:\s*(#[0-9a-fA-F]{6})/);
    const accentOnMatch = lightBlock.match(/--md-accent-on:\s*(#[0-9a-fA-F]{6})/);
    expect(accentMatch).not.toBeNull();
    expect(accentOnMatch).not.toBeNull();

    const ratio = contrastRatio(accentMatch![1], accentOnMatch![1]);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  it('U-04: active nav avoids competing amber pill and legend keys exist in ko/ja/en', () => {
    expect(APP_CSS).toContain('--md-nav-active-bg');
    expect(APP_CSS).toMatch(/\.nav-btn\.active \.nav-icon-pill\s*\{[^}]*var\(--md-nav-active-bg\)/);
    expect(APP_CSS).toMatch(/\.rail-btn\.active \.nav-icon-pill\s*\{[^}]*var\(--md-nav-active-bg\)/);
    expect(APP_CSS).toMatch(/\.status-badge\s*\{[^}]*display:\s*inline-flex/);

    expect(translate('ko', 'garage.stats.legendFuel')).toBe('주유');
    expect(translate('ko', 'garage.stats.legendMaint')).toBe('정비');
    expect(translate('ja', 'garage.stats.legendFuel')).toBe('給油');
    expect(translate('ja', 'garage.stats.legendMaint')).toBe('整備');
    expect(translate('en', 'garage.stats.legendFuel')).toBe('Fuel');
    expect(translate('en', 'garage.stats.legendMaint')).toBe('Maintenance');
  });

  // ------------------------------------------------------------------
  // Work 4 (U-05): KPI & Chart Cleanup (No Duplicate Units / Labels)
  // ------------------------------------------------------------------
  it('U-05: removes duplicate unit from avgUnitPrice label and fixes garage maintenance label', () => {
    expect(translate('ko', 'fuel.avgUnitPrice')).toBe('평균 단가');
    expect(translate('ko', 'fuel.avgUnitPrice')).not.toContain('/L');
    expect(translate('ja', 'fuel.avgUnitPrice')).toBe('平均単価');
    expect(translate('ja', 'fuel.avgUnitPrice')).not.toContain('/L');
    expect(translate('en', 'fuel.avgUnitPrice')).toBe('Avg Unit Price');
    expect(translate('en', 'fuel.avgUnitPrice')).not.toContain('/');

    expect(translate('ko', 'garage.stats.tcoMaintStatus')).toBe('정비비');
    expect(translate('ko', 'garage.stats.tcoMaintStatus')).not.toContain('여부');
    expect(translate('ko', 'fuel.kpiNeedMoreHint')).toContain('1건 더 있으면');
    expect(translate('en', 'fuel.kpiNeedMoreHint')).toContain('1 more');
  });

  it('U-05: formats chart X-axis dates with distinct YY.MM.DD separators', () => {
    expect(formatChartDateLabel('2026-12-16')).toBe('26.12.16');
    expect(formatChartDateLabel('2027-01-05')).toBe('27.01.05');
  });

  // ------------------------------------------------------------------
  // Work 5 (U-06): Interstitial Ad Ban During Unsaved Input & Toast Placement
  // ------------------------------------------------------------------
  it('U-06: strictly blocks interstitial ads whenever hasUnsavedFormInput is true', () => {
    const readyAdState: AdState = {
      interstitialCountToday: 0,
      interstitialDate: '2026-12-16',
      lastInterstitialAt: null,
      extraVehiclesUnlocked: false,
      monthlyChartUnlocked: false,
    };
    const now = new Date('2026-12-16T10:00:00Z');

    // Clean tab transition after >=4 switches & >=2 logs is allowed
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        readyAdState,
        { totalRecords: 5, tabTransitions: 4, hasUnsavedFormInput: false },
        now,
      ),
    ).toBe(true);

    // Same transition MUST be blocked if ANY form has unsaved input
    expect(
      canShowInterstitialOnEvent(
        'tab_transition',
        readyAdState,
        { totalRecords: 5, tabTransitions: 4, hasUnsavedFormInput: true },
        now,
      ),
    ).toBe(false);

    // Post-save events remain strictly blocked
    expect(
      canShowInterstitialOnEvent(
        'fuel_save',
        readyAdState,
        { totalRecords: 5, tabTransitions: 8, hasUnsavedFormInput: false },
        now,
      ),
    ).toBe(false);
    expect(
      canShowInterstitialOnEvent(
        'maintenance_complete',
        readyAdState,
        { totalRecords: 5, tabTransitions: 8, hasUnsavedFormInput: false },
        now,
      ),
    ).toBe(false);
  });

  it('U-06: places toast at bottom above banner and styles rewarded CTA softer than primary', () => {
    expect(APP_CSS).toMatch(/\.toast-banner\s*\{[^}]*top:\s*auto/);
    expect(APP_CSS).toMatch(/\.toast-banner\s*\{[^}]*bottom:\s*calc/);
    expect(APP_CSS).toMatch(/\.btn-amber\s*\{[^}]*background:\s*var\(--md-surface-control\)/);
  });
});
