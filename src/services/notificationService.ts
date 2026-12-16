import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type {
  FuelLog,
  LanguageCode,
  MaintenanceItem,
  MaintenanceLog,
  ScheduledReminder,
  UpcomingScheduleItem,
  Vehicle,
} from '../types/models';
import {
  diffDaysIso,
  evaluateMaintenanceItem,
  formatIsoDateUtc,
  getTodayIsoDate,
  parseIsoDateUtc,
  resolveMaintenanceItemName,
} from '../engine/maintenanceEngine';

export const DEFAULT_DATE_REMINDER_THRESHOLDS = [7, 1] as const;
export const DEFAULT_KM_REMINDER_THRESHOLDS = [300, 100] as const;
export const UPCOMING_WINDOW_DAYS = 30;
export const UPCOMING_WINDOW_KM = 300;
export const NOTIFICATION_CHANNEL_ID = 'motogauge_reminders';
const OVERDUE_DEDUP_STORAGE_KEY = 'motogauge:notif:overdue_sent';
const MIN_PACE_SPAN_DAYS = 14;

function addDaysIso(isoDate: string, days: number): string {
  const dt = parseIsoDateUtc(isoDate);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatIsoDateUtc(dt);
}

function subtractDaysIso(isoDate: string, days: number): string {
  return addDaysIso(isoDate, -days);
}

/**
 * R-01: Deterministic positive 32-bit integer notification ID derived from
 * `vehicleId + itemId + triggerType` (never uses raw timestamps or colliding strings).
 */
export function stableNotificationId(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return (Math.abs(hash) % 2_000_000_000) + 1;
}

export function buildOverdueDedupKey(itemKey: string, expiryDate: string): string {
  return `${itemKey}:${expiryDate}`;
}

export function loadSentOverdueDedupKeys(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(OVERDUE_DEDUP_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markOverdueDedupKeysSent(keys: string[]): void {
  if (keys.length === 0) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const set = loadSentOverdueDedupKeys();
    for (const k of keys) set.add(k);
    localStorage.setItem(OVERDUE_DEDUP_STORAGE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOverdueDedupForItem(itemKey: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const set = loadSentOverdueDedupKeys();
    let changed = false;
    for (const k of Array.from(set)) {
      if (k.startsWith(`${itemKey}:`)) {
        set.delete(k);
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(OVERDUE_DEDUP_STORAGE_KEY, JSON.stringify(Array.from(set)));
    }
  } catch {
    // Ignore storage errors
  }
}

function buildLocalizedDeadlineTitle(
  lang: LanguageCode,
  category: 'inspection' | 'insurance',
): string {
  if (category === 'insurance') {
    if (lang === 'ko') return '보험 만료';
    if (lang === 'ja') return '保険満了';
    return 'Insurance Expiry';
  }
  if (lang === 'ko') return '정기검사 만료';
  if (lang === 'ja') return '車検・定期検査満了';
  return 'Inspection Expiry';
}

function buildReminderCopy(
  lang: LanguageCode,
  vehicleName: string,
  itemTitle: string,
  daysBefore: number,
  expiryDate: string,
): { title: string; body: string } {
  const app = lang === 'ko' ? '모토게이지' : lang === 'ja' ? 'モトゲージ' : 'MotoGauge';
  if (daysBefore < 0) {
    const overdueDays = Math.abs(daysBefore);
    if (lang === 'ko') {
      return {
        title: `[${app}] ${vehicleName} · ${itemTitle} 지연 (D+${overdueDays})`,
        body: `예정일(${expiryDate})이 ${overdueDays}일 지났습니다. 점검 일정을 확인하세요.`,
      };
    }
    if (lang === 'ja') {
      return {
        title: `[${app}] ${vehicleName}・${itemTitle} 遅延 (D+${overdueDays})`,
        body: `予定日（${expiryDate}）を${overdueDays}日超過しています。点検をご確認ください。`,
      };
    }
    return {
      title: `[${app}] ${vehicleName} · ${itemTitle} Overdue (D+${overdueDays})`,
      body: `Due date (${expiryDate}) passed ${overdueDays} day(s) ago. Please review service.`,
    };
  }
  const dLabel = daysBefore === 0 ? 'D-Day' : `D-${daysBefore}`;
  if (lang === 'ko') {
    return {
      title: `[${app}] ${vehicleName} · ${itemTitle} ${dLabel}`,
      body: `예정일(${expiryDate})까지 ${daysBefore}일 남았습니다. 점검 일정을 미리 확인하세요.`,
    };
  }
  if (lang === 'ja') {
    return {
      title: `[${app}] ${vehicleName}・${itemTitle} ${dLabel}`,
      body: `予定日（${expiryDate}）まで残り${daysBefore}日です。点検・更新をご準備ください。`,
    };
  }
  return {
    title: `[${app}] ${vehicleName} · ${itemTitle} ${dLabel}`,
    body: `${daysBefore} day(s) left until due date (${expiryDate}). Plan your service ahead.`,
  };
}

/**
 * Estimates average daily riding pace (km/day) ONLY when >= 2 odometer points span >= 14 days
 * with positive distance progression. Returns null if data is insufficient (never fabricates ETA).
 */
export function estimateVehicleDailyPaceKm(
  vehicleId: string,
  fuelLogs: FuelLog[],
  maintenanceLogs: MaintenanceLog[],
): number | null {
  const points: Array<{ date: string; km: number }> = [];
  for (const f of fuelLogs) {
    if (f.vehicleId === vehicleId && f.date && f.odometerKm >= 0) {
      points.push({ date: f.date, km: f.odometerKm });
    }
  }
  for (const m of maintenanceLogs) {
    if (m.vehicleId === vehicleId && m.replacedDate && m.replacedKm >= 0) {
      points.push({ date: m.replacedDate, km: m.replacedKm });
    }
  }
  if (points.length < 2) return null;

  points.sort((a, b) => a.date.localeCompare(b.date) || a.km - b.km);
  const first = points[0];
  const last = points[points.length - 1];
  const spanDays = diffDaysIso(first.date, last.date);
  const deltaKm = last.km - first.km;
  if (spanDays < MIN_PACE_SPAN_DAYS || deltaKm <= 0) return null;

  const pace = deltaKm / spanDays;
  return pace >= 0.5 ? Math.round(pace * 100) / 100 : null;
}

export interface ReminderDiagnosis {
  status: 'ready' | 'overdue_only' | 'none_configured';
  futureSchedulableCount: number;
  overdueCount: number;
  totalConfiguredCount: number;
}

/**
 * P-03: Accurately diagnoses reminder eligibility across inspection, insurance, and consumables
 * so enabling notifications NEVER displays misleading "no expiry dates" text when past dates exist.
 */
export function diagnoseReminderEligibility(
  vehicles: Vehicle[],
  maintenanceItems: MaintenanceItem[],
  todayIso: string = getTodayIsoDate(),
): ReminderDiagnosis {
  let futureSchedulableCount = 0;
  let overdueCount = 0;
  let totalConfiguredCount = 0;

  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));

  for (const v of vehicles) {
    for (const expiry of [v.inspectionExpiryDate, v.insuranceExpiryDate]) {
      if (!expiry) continue;
      totalConfiguredCount += 1;
      const diff = diffDaysIso(todayIso, expiry);
      if (diff < 0) {
        overdueCount += 1;
      } else {
        futureSchedulableCount += 1;
      }
    }
  }

  for (const item of maintenanceItems) {
    if (item.isInspection || item.hidden) continue; // M-04: hidden items excluded; inspection handled above
    const v = vehicleMap.get(item.vehicleId);
    if (!v) continue;
    const ev = evaluateMaintenanceItem(item, v.odometerKm, todayIso);
    if (ev.status === 'unconfigured' || !ev.dueDate) continue; // R-01: OS notifications are date-based only
    totalConfiguredCount += 1;
    if (diffDaysIso(todayIso, ev.dueDate) < 0) {
      overdueCount += 1;
    } else {
      futureSchedulableCount += 1;
    }
  }

  if (futureSchedulableCount > 0) {
    return { status: 'ready', futureSchedulableCount, overdueCount, totalConfiguredCount };
  }
  if (overdueCount > 0) {
    return { status: 'overdue_only', futureSchedulableCount, overdueCount, totalConfiguredCount };
  }
  return { status: 'none_configured', futureSchedulableCount, overdueCount, totalConfiguredCount };
}

/**
 * Work 2 (M-01 / F-A / P-03) & Work 8 (M-06):
 * Builds unified Upcoming Schedules combining separated Inspection/Insurance deadlines
 * and km/month-based consumable alerts, respecting per-item mute & snooze.
 */
export function buildUpcomingSchedules(params: {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  fuelLogs?: FuelLog[];
  maintenanceLogs?: MaintenanceLog[];
  language: LanguageCode;
  todayIso?: string;
  disabledKeys?: string[];
  snoozedReminders?: Record<string, string>;
  includeSnoozed?: boolean;
}): UpcomingScheduleItem[] {
  const todayIso = params.todayIso ?? getTodayIsoDate();
  const disabledSet = new Set(params.disabledKeys ?? []);
  const snoozed = params.snoozedReminders ?? {};
  const fuelLogs = params.fuelLogs ?? [];
  const maintenanceLogs = params.maintenanceLogs ?? [];
  const vehicleMap = new Map(params.vehicles.map((v) => [v.id, v]));
  const paceCache = new Map<string, number | null>();

  const getPace = (vehicleId: string): number | null => {
    if (!paceCache.has(vehicleId)) {
      paceCache.set(vehicleId, estimateVehicleDailyPaceKm(vehicleId, fuelLogs, maintenanceLogs));
    }
    return paceCache.get(vehicleId) ?? null;
  };

  const results: UpcomingScheduleItem[] = [];

  const isActiveSnooze = (key: string): string | null => {
    const until = snoozed[key];
    if (!until) return null;
    return diffDaysIso(todayIso, until) > 0 ? until : null;
  };

  // 1. Separated Vehicle Deadlines: Inspection & Insurance
  for (const v of params.vehicles) {
    const deadlines: Array<{ category: 'inspection' | 'insurance'; date: string | null | undefined }> = [
      { category: 'inspection', date: v.inspectionExpiryDate },
      { category: 'insurance', date: v.insuranceExpiryDate },
    ];

    for (const d of deadlines) {
      if (!d.date) continue;
      const key = `${v.id}:${d.category}`;
      if (disabledSet.has(key)) continue;
      const snoozedUntil = isActiveSnooze(key);
      if (snoozedUntil && !params.includeSnoozed) continue;

      const daysRemaining = diffDaysIso(todayIso, d.date);
      if (daysRemaining > UPCOMING_WINDOW_DAYS) continue;

      const severity: 'overdue' | 'due' | 'soon' =
        daysRemaining < 0 ? 'overdue' : daysRemaining === 0 ? 'due' : 'soon';

      results.push({
        key,
        vehicleId: v.id,
        vehicleName: v.name,
        category: d.category,
        title: buildLocalizedDeadlineTitle(params.language, d.category),
        severity,
        dueDate: d.date,
        daysRemaining,
        remainingKm: null,
        estimatedArrivalDate: null,
        snoozedUntil,
      });
    }
  }

  // 2. Consumable Maintenance Items (km D-300/D-100 in-app & month D-30/D-7 & overdue)
  for (const item of params.maintenanceItems) {
    if (item.isInspection || item.hidden) continue; // M-04: hidden items excluded
    const v = vehicleMap.get(item.vehicleId);
    if (!v) continue;

    const key = `item:${item.id}`;
    if (disabledSet.has(key)) continue;
    const snoozedUntil = isActiveSnooze(key);
    if (snoozedUntil && !params.includeSnoozed) continue;

    const ev = evaluateMaintenanceItem(item, v.odometerKm, todayIso);
    if (ev.status === 'unconfigured') continue;

    const kmImminent = ev.remainingKm !== null && ev.remainingKm <= UPCOMING_WINDOW_KM;
    const dateImminent = ev.daysRemaining !== null && ev.daysRemaining <= UPCOMING_WINDOW_DAYS;
    if (!kmImminent && !dateImminent && ev.status !== 'overdue' && ev.status !== 'due') {
      continue;
    }

    const severity: 'overdue' | 'due' | 'soon' =
      ev.status === 'overdue' ? 'overdue' : ev.status === 'due' ? 'due' : 'soon';

    // Pace-based ETA ONLY when km-limited & remainingKm > 0 & sufficient riding history exists
    let estimatedArrivalDate: string | null = null;
    if (ev.remainingKm !== null && ev.remainingKm > 0) {
      const pace = getPace(v.id);
      if (pace !== null) {
        const estDays = Math.max(1, Math.round(ev.remainingKm / pace));
        estimatedArrivalDate = addDaysIso(todayIso, estDays);
      }
    }

    results.push({
      key,
      vehicleId: v.id,
      vehicleName: v.name,
      category: 'consumable',
      title: resolveMaintenanceItemName(item, params.language),
      severity,
      dueDate: ev.dueDate,
      daysRemaining: ev.daysRemaining,
      remainingKm: ev.remainingKm,
      estimatedArrivalDate,
      snoozedUntil,
    });
  }

  const sevRank = (s: UpcomingScheduleItem['severity']) => (s === 'overdue' ? 0 : s === 'due' ? 1 : 2);
  return results.sort((a, b) => {
    const r = sevRank(a.severity) - sevRank(b.severity);
    if (r !== 0) return r;
    const aDays = a.daysRemaining ?? 9999;
    const bDays = b.daysRemaining ?? 9999;
    if (aDays !== bDays) return aDays - bDays;
    return (a.remainingKm ?? 99999) - (b.remainingKm ?? 99999);
  });
}

/**
 * Unified local notification schedule generator (Inspection + Insurance + Consumables).
 * Uses conservative default date offsets (D-7, D-1) and optional overdue alerts.
 */
export function buildUnifiedReminders(params: {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  language: LanguageCode;
  todayIso?: string;
  cancelledIds?: number[];
  disabledKeys?: string[];
  snoozedReminders?: Record<string, string>;
  dateOffsets?: number[];
}): ScheduledReminder[] {
  const todayIso = params.todayIso ?? getTodayIsoDate();
  const cancelledSet = new Set(params.cancelledIds ?? []);
  const disabledSet = new Set(params.disabledKeys ?? []);
  const snoozed = params.snoozedReminders ?? {};
  const offsets = params.dateOffsets ?? [...DEFAULT_DATE_REMINDER_THRESHOLDS];
  const reminders: ScheduledReminder[] = [];
  const vehicleMap = new Map(params.vehicles.map((v) => [v.id, v]));

  const isSnoozedToday = (key: string) => {
    const until = snoozed[key];
    return Boolean(until && diffDaysIso(todayIso, until) > 0);
  };

  const pushDateBasedReminders = (
    vehicleId: string,
    vehicleName: string,
    category: 'inspection' | 'insurance' | 'consumable',
    itemKey: string,
    itemTitle: string,
    expiryDate: string,
  ) => {
    if (disabledSet.has(itemKey) || isSnoozedToday(itemKey)) return;

    const daysLeft = diffDaysIso(todayIso, expiryDate);
    if (daysLeft < 0) {
      // Include overdue items as immediate reminder for today so user is notified
      const id = stableNotificationId(`${itemKey}:overdue:${expiryDate}`);
      if (!cancelledSet.has(id)) {
        const copy = buildReminderCopy(params.language, vehicleName, itemTitle, daysLeft, expiryDate);
        reminders.push({
          id,
          vehicleId,
          vehicleName,
          category,
          itemKey,
          daysBefore: daysLeft,
          triggerDate: todayIso,
          expiryDate,
          title: copy.title,
          body: copy.body,
        });
      }
      return;
    }

    for (const daysBefore of offsets) {
      const id = stableNotificationId(`${itemKey}:${daysBefore}:${expiryDate}`);
      if (cancelledSet.has(id)) continue;
      const triggerDate = subtractDaysIso(expiryDate, daysBefore);
      if (diffDaysIso(todayIso, triggerDate) >= 0) {
        const copy = buildReminderCopy(params.language, vehicleName, itemTitle, daysBefore, expiryDate);
        reminders.push({
          id,
          vehicleId,
          vehicleName,
          category,
          itemKey,
          daysBefore,
          triggerDate,
          expiryDate,
          title: copy.title,
          body: copy.body,
        });
      }
    }
  };

  for (const v of params.vehicles) {
    if (v.inspectionExpiryDate) {
      pushDateBasedReminders(
        v.id,
        v.name,
        'inspection',
        `${v.id}:inspection`,
        buildLocalizedDeadlineTitle(params.language, 'inspection'),
        v.inspectionExpiryDate,
      );
    }
    if (v.insuranceExpiryDate) {
      pushDateBasedReminders(
        v.id,
        v.name,
        'insurance',
        `${v.id}:insurance`,
        buildLocalizedDeadlineTitle(params.language, 'insurance'),
        v.insuranceExpiryDate,
      );
    }
  }

  for (const item of params.maintenanceItems) {
    if (item.isInspection || item.hidden) continue; // M-04: hidden items excluded
    const v = vehicleMap.get(item.vehicleId);
    if (!v) continue;
    const ev = evaluateMaintenanceItem(item, v.odometerKm, todayIso);
    if (ev.status === 'unconfigured' || !ev.dueDate) continue; // R-01: date-based OS alerts only
    pushDateBasedReminders(
      v.id,
      v.name,
      'consumable',
      `item:${item.id}`,
      resolveMaintenanceItemName(item, params.language),
      ev.dueDate,
    );
  }

  return reminders.sort((a, b) => a.triggerDate.localeCompare(b.triggerDate));
}

/**
 * Legacy helper retained for backward compatibility with existing tests.
 */
export function buildInspectionReminders(
  vehicles: Vehicle[],
  language: LanguageCode,
  todayIso: string = getTodayIsoDate(),
  cancelledIds: number[] = [],
): ScheduledReminder[] {
  return buildUnifiedReminders({
    vehicles,
    maintenanceItems: [],
    language,
    todayIso,
    cancelledIds,
    dateOffsets: [30, 7],
  }).filter((r) => r.daysBefore >= 0);
}

export async function checkNotificationPermissionStatus(): Promise<'granted' | 'denied' | 'unknown'> {
  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display === 'granted') return 'granted';
      if (perm.display === 'denied') return 'denied';
      return 'unknown';
    } catch {
      return 'unknown';
    }
  }
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
  }
  return 'unknown';
}

/**
 * R-01: Ensures the Android 8+ Notification Channel exists before scheduling.
 */
async function ensureAndroidNotificationChannel(language: LanguageCode): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const channelName =
      language === 'ko'
        ? '정비·만료 알림'
        : language === 'ja'
          ? '整備・満了通知'
          : 'Maintenance & Expiry Reminders';
    const description =
      language === 'ko'
        ? '정기검사·보험 만료 및 기간 기반 소모품 교체 알림'
        : language === 'ja'
          ? '車検・保険満了および期間基準の消耗品交換通知'
          : 'Inspection, insurance, and date-based consumable reminders';
    await LocalNotifications.createChannel({
      id: NOTIFICATION_CHANNEL_ID,
      name: channelName,
      description,
      importance: 3, // Default importance (no intrusive heads-up or exact alarm needed)
      visibility: 1,
    });
  } catch (err) {
    console.warn('[MotoGauge] createChannel skipped:', err);
  }
}

/**
 * R-01: Builds native Capacitor LocalNotifications payload using inexact scheduling
 * (no `allowWhileIdle` / no `SCHEDULE_EXACT_ALARM`) and overdue deduplication.
 */
export function selectNativeNotificationsToSchedule(
  reminders: ScheduledReminder[],
  hhmm: string,
  sentOverdueKeys: Set<string>,
): {
  toSchedule: Array<{
    id: number;
    title: string;
    body: string;
    channelId: string;
    schedule: { at: Date };
  }>;
  newlyMarkedOverdueKeys: string[];
} {
  const toSchedule: Array<{
    id: number;
    title: string;
    body: string;
    channelId: string;
    schedule: { at: Date };
  }> = [];
  const newlyMarkedOverdueKeys: string[] = [];

  for (const r of reminders) {
    if (r.daysBefore < 0 && r.itemKey) {
      const dedupKey = buildOverdueDedupKey(r.itemKey, r.expiryDate);
      if (sentOverdueKeys.has(dedupKey)) {
        continue; // Already notified once for this item + overdue expiry date
      }
      newlyMarkedOverdueKeys.push(dedupKey);
    }
    const scheduledAt =
      r.daysBefore < 0 ? new Date(Date.now() + 5000) : new Date(`${r.triggerDate}T${hhmm}:00`);
    toSchedule.push({
      id: r.id,
      title: r.title,
      body: r.body,
      channelId: NOTIFICATION_CHANNEL_ID,
      // Inexact scheduling only (complies with Android 12+/13+ without SCHEDULE_EXACT_ALARM)
      schedule: { at: scheduledAt },
    });
  }

  return { toSchedule, newlyMarkedOverdueKeys };
}

export async function syncLocalNotifications(
  vehicles: Vehicle[],
  language: LanguageCode,
  enabled: boolean,
  cancelledIds: number[] = [],
  options?: {
    maintenanceItems?: MaintenanceItem[];
    disabledKeys?: string[];
    snoozedReminders?: Record<string, string>;
    reminderTime?: string;
  },
): Promise<{ reminders: ScheduledReminder[]; permissionStatus: 'granted' | 'denied' | 'unknown' }> {
  if (!enabled) {
    if (Capacitor.isNativePlatform()) {
      try {
        const pending = await LocalNotifications.getPending();
        if (pending.notifications.length > 0) {
          await LocalNotifications.cancel({
            notifications: pending.notifications.map((n) => ({ id: n.id })),
          });
        }
      } catch (err) {
        console.warn('[MotoGauge] Cancel local notifications failed:', err);
      }
    }
    const permissionStatus = await checkNotificationPermissionStatus();
    return { reminders: [], permissionStatus };
  }

  const reminders = buildUnifiedReminders({
    vehicles,
    maintenanceItems: options?.maintenanceItems ?? [],
    language,
    todayIso: getTodayIsoDate(),
    cancelledIds,
    disabledKeys: options?.disabledKeys ?? [],
    snoozedReminders: options?.snoozedReminders ?? {},
  });

  const hhmm = options?.reminderTime && /^\d{2}:\d{2}$/.test(options.reminderTime)
    ? options.reminderTime
    : '09:00';

  if (Capacitor.isNativePlatform()) {
    try {
      await ensureAndroidNotificationChannel(language);
      const perm = await LocalNotifications.requestPermissions();
      if (perm.display === 'granted') {
        const pending = await LocalNotifications.getPending();
        if (pending.notifications.length > 0) {
          await LocalNotifications.cancel({
            notifications: pending.notifications.map((n) => ({ id: n.id })),
          });
        }
        const sentOverdue = loadSentOverdueDedupKeys();
        const { toSchedule, newlyMarkedOverdueKeys } = selectNativeNotificationsToSchedule(
          reminders,
          hhmm,
          sentOverdue,
        );
        if (toSchedule.length > 0) {
          await LocalNotifications.schedule({
            notifications: toSchedule,
          });
          markOverdueDedupKeysSent(newlyMarkedOverdueKeys);
        }
        return { reminders, permissionStatus: 'granted' };
      }
      return { reminders, permissionStatus: 'denied' };
    } catch (err) {
      console.warn('[MotoGauge] Schedule local notifications failed:', err);
      return { reminders, permissionStatus: 'denied' };
    }
  }

  let permissionStatus = await checkNotificationPermissionStatus();
  if (permissionStatus === 'unknown' && typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
    try {
      const result = await Notification.requestPermission();
      permissionStatus = result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'unknown';
    } catch {
      permissionStatus = 'unknown';
    }
  }

  return { reminders, permissionStatus };
}

/** R-01 canonical alias for unified notification resynchronization across CRUD/restore events. */
export const resyncNotifications = syncLocalNotifications;
