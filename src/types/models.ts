export type VehicleType = 'bike' | 'car';
export type LanguageCode = 'ko' | 'ja' | 'en';
export type CurrencyCode = 'KRW' | 'JPY' | 'USD';
export type UnitSystem = 'metric' | 'imperial';
export type ThemeMode = 'dark' | 'light';
export type FuelType = 'gasoline' | 'premium_gasoline' | 'diesel' | 'lpg' | 'hybrid' | 'ev';
export type DeadlineKind = 'inspection' | 'insurance';
export type MaintenanceStatus = 'unconfigured' | 'normal' | 'warning' | 'due' | 'overdue';

export interface LocalizedText {
  ko: string;
  ja: string;
  en: string;
}

export interface PresetMaintenanceItem {
  id: string;
  icon: string;
  name: LocalizedText;
  intervalKm: number | null;
  intervalMonths: number | null;
  isInspection?: boolean;
  deadlineKind?: DeadlineKind;
}

export interface PresetsConfig {
  version: number;
  disclaimer: LocalizedText;
  bike: PresetMaintenanceItem[];
  car: PresetMaintenanceItem[];
}

export interface Vehicle {
  id: string;
  type: VehicleType;
  name: string;
  odometerKm: number;
  /** Optional periodic inspection expiry date (YYYY-MM-DD). Empty/null when unset. */
  inspectionExpiryDate: string | null;
  /** Optional separated insurance expiry date (YYYY-MM-DD). Empty/null when unset (M-06). */
  insuranceExpiryDate?: string | null;
  /** Vehicle purchase / acquisition date (YYYY-MM-DD) for "Owned D+N days" counter. */
  purchaseDate?: string | null;
  /** Optional structured specs (M-06): fuel type, tank capacity (L), model year, displacement (cc). */
  fuelType?: FuelType | null;
  tankCapacityL?: number | null;
  modelYear?: number | null;
  displacementCc?: number | null;
  /** Client-compressed JPEG Data URL stored locally (included in JSON/Drive backup). */
  photoDataUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceItem {
  id: string;
  vehicleId: string;
  presetId: string | null;
  name: string; // Custom name or localized fallback
  nameLocalized?: LocalizedText;
  icon: string;
  intervalKm: number | null;
  intervalMonths: number | null;
  /** Nullable: null means the user has NOT entered a prior replacement odometer yet ("미설정"). */
  lastReplacedKm: number | null;
  /** Nullable: null means the user has NOT entered a prior replacement date yet ("미설정"). */
  lastReplacedDate: string | null; // YYYY-MM-DD
  /** Optional explicit due date (used for Inspection/Insurance expiry). */
  dueDateOverride?: string | null; // YYYY-MM-DD
  isInspection?: boolean;
  /** Distinguishes inspection vs insurance deadline items (M-06). */
  deadlineKind?: DeadlineKind | null;
  /** True once user explicitly enters/completes replacement history (used for safe migration). */
  configuredByUser?: boolean;
  /** M-04: Optional hidden flag ('모름/대상 외 숨김'); undefined falls back to false (schema v1 compatible). */
  hidden?: boolean;
  sortOrder: number;
}

export interface MaintenanceLog {
  id: string;
  vehicleId: string;
  itemId: string;
  presetId?: string | null;
  entryType?: 'maintenance' | 'tour';
  tripDistanceKm?: number | null;
  itemName: string;
  itemNameLocalized?: LocalizedText;
  replacedKm: number;
  replacedDate: string; // YYYY-MM-DD
  cost?: number | null;
  currency?: CurrencyCode;
  memo?: string;
  createdAt: string;
}

export interface FuelLog {
  id: string;
  vehicleId: string;
  date: string; // YYYY-MM-DD
  volumeL: number;
  unitPrice: number;
  totalCost: number;
  currency?: CurrencyCode;
  odometerKm: number;
  isFull: boolean;
  /** Gas station name (auto-detected via GPS or entered manually). */
  stationName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  memo?: string;
  createdAt: string;
}

export interface ScheduledReminder {
  id: number;
  vehicleId: string;
  vehicleName: string;
  category?: 'inspection' | 'insurance' | 'consumable';
  itemKey?: string;
  daysBefore: number;
  triggerDate: string; // YYYY-MM-DD
  expiryDate: string; // YYYY-MM-DD
  title: string;
  body: string;
}

export interface UpcomingScheduleItem {
  key: string;
  vehicleId: string;
  vehicleName: string;
  category: 'inspection' | 'insurance' | 'consumable';
  title: string;
  severity: 'overdue' | 'due' | 'soon';
  dueDate: string | null;
  daysRemaining: number | null;
  remainingKm: number | null;
  /** Pace-based ETA only computed when sufficient riding history exists. */
  estimatedArrivalDate: string | null;
  snoozedUntil: string | null;
}

export interface AdState {
  interstitialDate: string; // YYYY-MM-DD
  interstitialCountToday: number;
  lastInterstitialAt: number | null; // epoch ms
  extraVehiclesUnlocked: boolean;
  monthlyChartUnlocked: boolean;
}

export interface GoogleDriveSession {
  email: string;
  name: string;
  picture?: string;
  accessToken: string;
  expiresAt: number;
  mode: 'live' | 'demo';
}

export interface AppSettings {
  language: LanguageCode;
  languageAuto: boolean;
  currency: CurrencyCode;
  /** True once user manually picks a currency (never overwritten by language changes). */
  currencyManual?: boolean;
  /** Display unit system (canonical storage is always metric km / L). */
  unitSystem?: UnitSystem;
  /** Visual theme mode ('dark' for instrument night mode, 'light' for outdoor daylight visibility). */
  theme?: ThemeMode;
  /** Opt-in: false by default until user explicitly consents to scheduling reminders. */
  notificationsEnabled: boolean;
  /** Unified reminder time HH:mm (default 09:00). */
  reminderTime?: string;
  /** Per-item/category reminder mute keys (M-01). */
  disabledReminderKeys?: string[];
  /** Per-item snooze map: itemKey -> YYYY-MM-DD until snooze expires (M-01). */
  snoozedReminders?: Record<string, string>;
  /** Individual cancelled reminder IDs so user can cancel specific reminders in Settings. */
  cancelledReminderIds?: number[];
  selectedVehicleId: string | null;
  googleClientId?: string;
  lastCloudBackupAt?: string | null;
  /** Weekly automatic Drive backup toggle (only active when Drive is connected, M-08). */
  cloudAutoBackupWeekly?: boolean;
  /** Last local JSON file backup metadata (F-F / M-08). */
  lastFileBackupAt?: string | null;
  lastFileBackupBytes?: number | null;
  /** M-09: Persisted reward unlock states (schema v1 optional fields with safe fallbacks). */
  vehicleUnlockPermanent?: boolean;
  reportUnlockedUntil?: string | null; // ISO UTC timestamp (24-hour unlock)
}

export interface BackupPayload {
  app: 'MotoGauge';
  schemaVersion: number;
  exportedAt: string;
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  maintenanceLogs: MaintenanceLog[];
  fuelLogs: FuelLog[];
  settings: AppSettings;
}

export interface MaintenanceEvaluation {
  itemId: string;
  status: MaintenanceStatus;
  /** True when this item is date-deadline based (inspection/insurance) -> NO % gauge bar! */
  isDeadlineOnly: boolean;
  /** Highest usage ratio among km and time (null when unconfigured or deadline-only). */
  usageRatio: number | null;
  /** Clamped 0-100 display percentage for gauge fill (null when unconfigured or deadline-only). */
  progressPercent: number | null;
  /** Capped display percentage (0..100) for consumable badges (never 480%). */
  displayPercent: number | null;
  /** Unclamped raw percentage for sorting/internal telemetry. */
  rawPercent: number | null;
  kmUsed: number | null;
  remainingKm: number | null;
  kmUsageRatio: number | null;
  daysRemaining: number | null;
  dueDate: string | null;
  timeUsageRatio: number | null;
  limitingFactor: 'km' | 'time' | 'none';
}

export interface EvaluatedFuelEntry {
  log: FuelLog;
  kmPerLiter: number | null;
  segmentDistanceKm: number | null;
  segmentVolumeL: number | null;
  mergedPartialCount: number;
  status: 'baseline' | 'partial_accumulating' | 'calculated' | 'invalid_odometer';
}

export interface MonthlySpendPoint {
  month: string; // YYYY-MM
  fuelSpend: number;
  maintenanceSpend: number;
  totalSpend: number;
  fuelVolumeL: number;
}

export interface FuelSummary {
  entries: EvaluatedFuelEntry[];
  latestKmPerL: number | null;
  averageKmPerL: number | null;
  bestKmPerL: number | null;
  worstKmPerL: number | null;
  averageUnitPrice: number | null;
  totalVolumeL: number;
  totalSpend: number;
  totalTrackedDistanceKm: number;
  pendingPartialVolumeL: number;
  pendingPartialCount: number;
  /** Count of consecutive non-full logs at the chronological tail (P-05). */
  trailingPartialCount: number;
}
