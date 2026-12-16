import React, { useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertTriangle,
  Bell,
  Cloud,
  CloudDownload,
  CloudUpload,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AdState,
  AppSettings,
  CurrencyCode,
  GoogleDriveSession,
  LanguageCode,
  MaintenanceItem,
  ScheduledReminder,
  ThemeMode,
  UnitSystem,
  UpcomingScheduleItem,
  Vehicle,
} from '../types/models';
import { resolveMaintenanceItemName } from '../engine/maintenanceEngine';
import { DEFAULT_ANDROID_BACKUP_DIR, pickBackupFileNative } from '../services/backupService';
import type { ConfirmDialogOptions } from './ConfirmModal';
import {
  getInterstitialAvailabilityStatus,
  isExtraVehiclesUnlocked,
  isReportUnlocked,
  MAX_DAILY_INTERSTITIALS,
  normalizeAdStateForDay,
} from '../services/adMobService';
import { getBundledGoogleClientId } from '../services/googleDriveBackupService';
import type { ExportMaskOptions } from '../services/exportService';
import { formatLocalDateTime } from '../utils/dateTimeUtils';
import { translate } from '../i18n/i18n';

interface SettingsScreenProps {
  settings: AppSettings;
  adState: AdState;
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  reminders: ScheduledReminder[];
  upcomingSchedules: UpcomingScheduleItem[];
  notificationPermission: 'granted' | 'denied' | 'unknown';
  googleSession: GoogleDriveSession | null;
  cloudBusy: boolean;
  onChangeLanguage: (lang: LanguageCode) => void;
  onChangeCurrency: (currency: CurrencyCode) => void;
  onChangeUnitSystem: (unit: UnitSystem) => void;
  onChangeTheme: (theme: ThemeMode) => void;
  onToggleNotifications: (enabled: boolean) => void;
  onChangeReminderTime: (hhmm: string) => void;
  onToggleReminderKey: (itemKey: string) => void;
  onSnoozeReminder: (itemKey: string, days: number) => void;
  onResyncNotifications: () => void;
  onCancelReminder: (reminderId: number) => void;
  onUpdateGoogleClientId: (clientId: string) => void;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  onGoogleBackup: () => void;
  onGoogleRestore: () => void;
  onToggleWeeklyCloudBackup: (enabled: boolean) => void;
  onExportBackup: () => void;
  onImportBackupFile: (rawJson: string) => void;
  onExportCsvReport: (mask: ExportMaskOptions) => void;
  onExportPdfReport: (mask: ExportMaskOptions) => void;
  onResetAllData: () => void;
  onRequestConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  settings,
  adState,
  vehicles,
  maintenanceItems,
  reminders,
  upcomingSchedules,
  notificationPermission,
  googleSession,
  cloudBusy,
  onChangeLanguage,
  onChangeCurrency,
  onChangeUnitSystem,
  onChangeTheme,
  onToggleNotifications,
  onChangeReminderTime,
  onToggleReminderKey,
  onSnoozeReminder,
  onResyncNotifications,
  onCancelReminder,
  onUpdateGoogleClientId,
  onGoogleSignIn,
  onGoogleSignOut,
  onGoogleBackup,
  onGoogleRestore,
  onToggleWeeklyCloudBackup,
  onExportBackup,
  onImportBackupFile,
  onExportCsvReport,
  onExportPdfReport,
  onResetAllData,
  onRequestConfirm,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [maskVehicleName, setMaskVehicleName] = useState(false);
  const [maskStationLocation, setMaskStationLocation] = useState(false);
  const [maskAmounts, setMaskAmounts] = useState(false);

  const lang = settings.language;
  const unitSystem: UnitSystem = settings.unitSystem ?? 'metric';
  const themeMode: ThemeMode = settings.theme ?? 'dark';
  const disabledSet = new Set(settings.disabledReminderKeys ?? []);
  const maskOptions: ExportMaskOptions = {
    maskVehicleName,
    maskStationLocation,
    maskAmounts,
  };
  const normalizedAd = normalizeAdStateForDay(adState);
  const interstitialStatus = getInterstitialAvailabilityStatus(adState);
  const vehiclesUnlockedPermanent = isExtraVehiclesUnlocked(settings, adState);
  const reportCurrentlyUnlocked = isReportUnlocked(settings, adState);
  const isNativeApp = Capacitor.isNativePlatform();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onImportBackupFile(text);
    e.target.value = '';
  };

  return (
    <>
      {/* M3 Android Settings Layout: 1-col vertical list (<600px), 2-col hinge-safe grid (>=600px) */}
      <div className="bento-grid">
        {/* Google Drive Backup & Restore (Single Focal Accent CTA!) */}
        <section className="settings-group" data-testid="settings-google-drive-card">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h3 className="section-title">
              <Cloud size={18} color="#e68a2e" />
              {translate(lang, 'settings.cloudTitle')}
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)' }}>
            {translate(lang, 'settings.cloudDesc')}
          </p>
          <div style={{ fontSize: 12, color: 'var(--md-text-muted)' }} data-testid="cloud-scope-note">
            {translate(lang, 'settings.cloudScopeNote')}
          </div>

          {!googleSession ? (
            <div className="form-grid">
              {settings.lastCloudBackupAt && (
                <div className="mono" style={{ fontSize: 12, color: 'var(--md-green)', overflowWrap: 'anywhere' }}>
                  {translate(lang, 'settings.cloudLastBackup')}:{' '}
                  {formatLocalDateTime(settings.lastCloudBackupAt, lang)}
                </div>
              )}
              <button
                type="button"
                className="btn btn-primary btn-full"
                disabled={cloudBusy}
                onClick={onGoogleSignIn}
                data-testid="google-signin-btn"
              >
                <Cloud size={17} />
                {translate(lang, 'settings.cloudSignInBtn')}
              </button>

              {/* M-08: Staged weekly auto-backup note when not connected */}
              <div
                className="toggle-row"
                style={{ opacity: 0.58, cursor: 'not-allowed' }}
                data-testid="cloud-weekly-auto-staged"
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                    {translate(lang, 'settings.cloudWeeklyAutoLabel')}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--md-text-muted)', marginTop: 2 }}>
                    {translate(lang, 'settings.cloudWeeklyAutoRequiresConnect')}
                  </div>
                </div>
                <span className="toggle-switch">
                  <span className="toggle-knob" />
                </span>
              </div>

              {!getBundledGoogleClientId() && (
                <details
                  style={{
                    background: 'var(--md-input-bg)',
                    borderRadius: 12,
                    padding: '10px 14px',
                  }}
                >
                  <summary style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--md-text-secondary)', cursor: 'pointer' }}>
                    {translate(lang, 'settings.cloudDevToggle')}
                  </summary>
                  <div className="field" style={{ marginTop: 12 }}>
                    <label htmlFor="google-client-id">{translate(lang, 'settings.cloudClientIdLabel')}</label>
                    <input
                      id="google-client-id"
                      data-testid="google-client-id-input"
                      className="input mono"
                      style={{ fontSize: 13 }}
                      value={settings.googleClientId ?? ''}
                      onChange={(e) => onUpdateGoogleClientId(e.target.value)}
                      placeholder={translate(lang, 'settings.cloudClientIdPlaceholder')}
                    />
                    <div style={{ fontSize: 12, color: 'var(--md-text-muted)' }}>
                      {translate(lang, 'settings.cloudDevHint')}
                    </div>
                  </div>
                </details>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  background: 'var(--md-surface-high)',
                  borderRadius: 14,
                  padding: '14px 16px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {googleSession.email}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--md-text-secondary)', marginTop: 2 }}>
                    {googleSession.mode === 'live'
                      ? translate(lang, 'settings.cloudConnectedLive')
                      : translate(lang, 'settings.cloudConnectedDemo')}
                  </div>
                  {settings.lastCloudBackupAt && (
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--md-green)', marginTop: 4, overflowWrap: 'anywhere' }}>
                      {translate(lang, 'settings.cloudLastBackup')}: {formatLocalDateTime(settings.lastCloudBackupAt, lang)}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={onGoogleSignOut}
                  data-testid="google-signout-btn"
                >
                  <LogOut size={16} />
                  {translate(lang, 'settings.cloudSignOutBtn')}
                </button>
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  disabled={cloudBusy}
                  onClick={onGoogleBackup}
                  data-testid="google-backup-btn"
                >
                  <CloudUpload size={17} />
                  {translate(lang, 'settings.cloudBackupNowBtn')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  disabled={cloudBusy}
                  onClick={onGoogleRestore}
                  data-testid="google-restore-btn"
                >
                  <CloudDownload size={17} />
                  {translate(lang, 'settings.cloudRestoreBtn')}
                </button>
              </div>

              <div
                className="toggle-row"
                onClick={() => onToggleWeeklyCloudBackup(!settings.cloudAutoBackupWeekly)}
                data-testid="cloud-weekly-auto-toggle"
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                    {translate(lang, 'settings.cloudWeeklyAutoLabel')}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--md-text-secondary)', marginTop: 2 }}>
                    {translate(lang, 'settings.cloudWeeklyAutoHint')}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(settings.cloudAutoBackupWeekly)}
                  className={`toggle-switch ${settings.cloudAutoBackupWeekly ? 'on' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleWeeklyCloudBackup(!settings.cloudAutoBackupWeekly);
                  }}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Language & Currency */}
        <section className="settings-group" data-testid="settings-language-card">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h3 className="section-title">
              <Globe size={18} color="var(--md-text-secondary)" style={{ flexShrink: 0 }} />
              {translate(lang, 'settings.languageTitle')}
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)' }}>
            {translate(lang, 'settings.languageDesc')}
          </p>
          <div className="lang-grid">
            {([
              { code: 'ko', label: '한국어' },
              { code: 'ja', label: '日本語' },
              { code: 'en', label: 'English' },
            ] as Array<{ code: LanguageCode; label: string }>).map((opt) => (
              <button
                key={opt.code}
                type="button"
                id={`lang-btn-${opt.code}`}
                data-testid={`lang-btn-${opt.code}`}
                className={`lang-btn ${lang === opt.code ? 'active' : ''}`}
                onClick={() => onChangeLanguage(opt.code)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <hr className="list-divider" />

          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--md-text-secondary)', marginBottom: 10 }}>
              {translate(lang, 'settings.currencyTitle')}
            </div>
            <div className="lang-grid">
              {([
                { code: 'KRW', label: '₩ KRW' },
                { code: 'JPY', label: '¥ JPY' },
                { code: 'USD', label: '$ USD' },
              ] as Array<{ code: CurrencyCode; label: string }>).map((cur) => (
                <button
                  key={cur.code}
                  type="button"
                  data-testid={`currency-btn-${cur.code}`}
                  className={`lang-btn mono ${settings.currency === cur.code ? 'active' : ''}`}
                  onClick={() => onChangeCurrency(cur.code)}
                >
                  {cur.label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 12, color: 'var(--md-text-muted)', marginTop: 8 }} data-testid="currency-notice">
              {translate(lang, 'settings.currencyNotice')}
            </div>
          </div>

          <hr className="list-divider" />

          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--md-text-secondary)', marginBottom: 10 }}>
              {translate(lang, 'settings.unitTitle')}
            </div>
            <div className="lang-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
              {([
                { code: 'metric', label: 'km · L (km/L)' },
                { code: 'imperial', label: 'mi · gal (MPG)' },
              ] as Array<{ code: UnitSystem; label: string }>).map((u) => (
                <button
                  key={u.code}
                  type="button"
                  data-testid={`unit-btn-${u.code}`}
                  className={`lang-btn mono ${unitSystem === u.code ? 'active' : ''}`}
                  onClick={() => onChangeUnitSystem(u.code)}
                >
                  {u.label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 12, color: 'var(--md-text-muted)', marginTop: 8 }} data-testid="unit-notice">
              {translate(lang, 'settings.unitNotice')}
            </div>
          </div>

          <hr className="list-divider" />

          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--md-text-secondary)', marginBottom: 10 }}>
              {translate(lang, 'settings.themeTitle')}
            </div>
            <div className="lang-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
              {([
                { code: 'dark', label: translate(lang, 'settings.themeDark') },
                { code: 'light', label: translate(lang, 'settings.themeLight') },
              ] as Array<{ code: ThemeMode; label: string }>).map((tm) => (
                <button
                  key={tm.code}
                  type="button"
                  data-testid={`theme-btn-${tm.code}`}
                  className={`lang-btn ${themeMode === tm.code ? 'active' : ''}`}
                  onClick={() => onChangeTheme(tm.code)}
                >
                  {tm.label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 12, color: 'var(--md-text-muted)', marginTop: 8 }} data-testid="theme-notice">
              {translate(lang, 'settings.themeNotice')}
            </div>
          </div>
        </section>

        {/* File Backup & Restore + Last Backup Metadata (Work 7 F-F/M-08/P-09) */}
        <section className="settings-group" data-testid="settings-backup-card">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h3 className="section-title">
              <Database size={18} color="#a1a1aa" />
              {translate(lang, 'settings.backupTitle')}
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)' }}>
            {translate(lang, 'settings.backupDesc')}
          </p>

          {settings.lastFileBackupAt ? (
            <div
              className="mono"
              style={{
                fontSize: 12.5,
                color: 'var(--md-green)',
                background: 'rgba(52, 211, 153, 0.08)',
                borderRadius: 10,
                padding: '8px 12px',
                overflowWrap: 'anywhere',
              }}
              data-testid="last-file-backup-meta"
            >
              {translate(lang, 'settings.lastFileBackupMeta', {
                time: formatLocalDateTime(settings.lastFileBackupAt, lang),
                bytes: (settings.lastFileBackupBytes ?? 0).toLocaleString('en-US'),
              })}
            </div>
          ) : (
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--md-amber)',
                background: 'rgba(251, 191, 36, 0.08)',
                borderRadius: 10,
                padding: '8px 12px',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
              data-testid="no-file-backup-warning"
            >
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>{translate(lang, 'settings.noFileBackupWarning')}</span>
            </div>
          )}

          <div
            style={{
              fontSize: 12,
              color: 'var(--md-text-muted)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '2px 2px 4px',
            }}
            data-testid="backup-default-location"
          >
            <FolderOpen size={14} style={{ flexShrink: 0, color: 'var(--md-accent-text)' }} />
            <span>
              {Capacitor.isNativePlatform()
                ? translate(lang, 'settings.backupLocationAndroid', { dir: DEFAULT_ANDROID_BACKUP_DIR })
                : translate(lang, 'settings.backupLocationWeb')}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              onClick={onExportBackup}
              id="export-backup-btn"
              data-testid="export-backup-btn"
            >
              <Download size={16} />
              {translate(lang, 'settings.exportBtn')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              onClick={async () => {
                const picked = await pickBackupFileNative();
                if (picked.handled) {
                  if (!picked.canceled) {
                    onImportBackupFile(picked.content);
                  }
                  return;
                }
                fileInputRef.current?.click();
              }}
              id="import-backup-trigger-btn"
              data-testid="import-backup-trigger-btn"
            >
              <Upload size={16} />
              {translate(lang, 'settings.importBtn')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              data-testid="import-backup-file-input"
              onChange={handleFileChange}
            />
          </div>

          <hr className="list-divider" />

          {/* Work 7 (P-09): Offline CSV / PDF Export with Privacy Masking (NO share links!) */}
          <div data-testid="settings-report-export-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--md-text-primary)' }}>
              {translate(lang, 'settings.reportExportTitle')}
            </div>
            <div style={{ fontSize: 12, color: 'var(--md-text-muted)' }}>
              {translate(lang, 'settings.reportExportDesc')}
            </div>
            <label className="mask-check-row">
              <input
                type="checkbox"
                checked={maskVehicleName}
                onChange={(e) => setMaskVehicleName(e.target.checked)}
                data-testid="mask-vehicle-checkbox"
              />
              <span>{translate(lang, 'settings.maskVehicleLabel')}</span>
            </label>
            <label className="mask-check-row">
              <input
                type="checkbox"
                checked={maskStationLocation}
                onChange={(e) => setMaskStationLocation(e.target.checked)}
                data-testid="mask-station-checkbox"
              />
              <span>{translate(lang, 'settings.maskStationLabel')}</span>
            </label>
            <label className="mask-check-row">
              <input
                type="checkbox"
                checked={maskAmounts}
                onChange={(e) => setMaskAmounts(e.target.checked)}
                data-testid="mask-amount-checkbox"
              />
              <span>{translate(lang, 'settings.maskAmountLabel')}</span>
            </label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={() => onExportCsvReport(maskOptions)}
                data-testid="export-csv-btn"
              >
                <FileSpreadsheet size={16} />
                {translate(lang, 'settings.exportCsvBtn')}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={() => onExportPdfReport(maskOptions)}
                data-testid="export-pdf-btn"
              >
                <FileText size={16} />
                {translate(lang, 'settings.exportPdfBtn')}
              </button>
            </div>
          </div>
        </section>

        {/* Work 2 (M-01 / F-A / P-03): Unified Maintenance & Expiry Reminders */}
        <section className="settings-group" data-testid="settings-notifications-card">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h3 className="section-title">
              <Bell size={18} color="#a1a1aa" />
              {translate(lang, 'settings.notifTitle')}
            </h3>
            <span className="chip mono">{reminders.length}</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)' }}>
            {translate(lang, 'settings.notifDesc')}
          </p>
          <div className="chip-row">
            <span className="chip mono" data-testid="notif-thresholds-badge">
              {translate(lang, 'settings.notifThresholdsBadge')}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--md-text-muted)' }} data-testid="notif-distance-inapp-note">
            {translate(lang, 'settings.notifDistanceInAppNote')}
          </div>
          {!isNativeApp && (
            <div
              style={{
                fontSize: 12,
                color: 'var(--md-text-secondary)',
                background: 'var(--md-surface-high)',
                borderRadius: 10,
                padding: '8px 12px',
              }}
              data-testid="notif-web-preview-notice"
            >
              {translate(lang, 'settings.notifWebPreviewNotice')}
            </div>
          )}

          {notificationPermission === 'denied' && (
            <div
              className="disclaimer-box"
              style={{ color: 'var(--md-amber)', background: 'rgba(251, 191, 36, 0.1)' }}
              data-testid="notif-permission-denied-box"
            >
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{translate(lang, 'settings.notifPermissionDeniedHint')}</span>
            </div>
          )}

          <div className="toggle-row" onClick={() => onToggleNotifications(!settings.notificationsEnabled)}>
            <span style={{ fontSize: 14, fontWeight: 500, minWidth: 0, flex: 1 }}>
              {translate(lang, 'settings.notifToggle')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={settings.notificationsEnabled}
              data-testid="notif-master-toggle"
              className={`toggle-switch ${settings.notificationsEnabled ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleNotifications(!settings.notificationsEnabled);
              }}
            >
              <span className="toggle-knob" />
            </button>
          </div>

          {/* Reminder Time Selection */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <label htmlFor="reminder-time" style={{ fontSize: 13, color: 'var(--md-text-primary)' }}>
              {translate(lang, 'settings.notifTimeLabel')}
            </label>
            <input
              id="reminder-time"
              type="time"
              className="input mono"
              style={{ width: 136, minHeight: 42, padding: '6px 10px' }}
              value={settings.reminderTime ?? '09:00'}
              onChange={(e) => onChangeReminderTime(e.target.value)}
              data-testid="reminder-time-input"
            />
          </div>

          {/* Per-item on/off controls across vehicles (Inspection + Insurance + Consumables) */}
          {vehicles.length > 0 && (
            <details style={{ background: 'var(--md-surface-high)', borderRadius: 12, padding: '10px 12px' }}>
              <summary style={{ fontSize: 13, fontWeight: 600, color: 'var(--md-text-primary)', cursor: 'pointer' }}>
                {translate(lang, 'settings.notifPerItemTitle')}
              </summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                {vehicles.map((v) => {
                  const vItems = maintenanceItems.filter((i) => i.vehicleId === v.id && !i.isInspection && !i.hidden);
                  const toggles: Array<{ key: string; label: string }> = [
                    { key: `${v.id}:inspection`, label: `${v.name} · ${translate(lang, 'dashboard.inspectionDday')}` },
                    { key: `${v.id}:insurance`, label: `${v.name} · ${translate(lang, 'dashboard.insuranceDday')}` },
                    ...vItems.map((it) => ({
                      key: `item:${it.id}`,
                      label: `${v.name} · ${resolveMaintenanceItemName(it, lang)}`,
                    })),
                  ];
                  return toggles.map((t) => {
                    const enabled = !disabledSet.has(t.key);
                    return (
                      <label key={t.key} className="mask-check-row" style={{ justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 12.5 }}>{t.label}</span>
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={() => onToggleReminderKey(t.key)}
                          data-testid={`reminder-item-toggle-${t.key}`}
                        />
                      </label>
                    );
                  });
                })}
              </div>
            </details>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, color: 'var(--md-text-primary)', fontWeight: 500 }}>
                {translate(lang, 'settings.notifScheduledCount', { count: reminders.length })}
              </span>
              <button type="button" className="btn btn-ghost" onClick={onResyncNotifications}>
                <RefreshCw size={14} />
                {translate(lang, 'settings.notifSyncBtn')}
              </button>
            </div>
            {reminders.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--md-text-muted)' }}>
                {upcomingSchedules.length > 0
                  ? translate(lang, 'settings.notifInAppActiveHint', { count: upcomingSchedules.length })
                  : translate(lang, 'settings.notifEmpty')}
              </div>
            ) : (
              reminders.map((r) => (
                <div
                  key={r.id}
                  data-testid={`reminder-row-${r.id}`}
                  style={{
                    background: 'var(--md-surface-high)',
                    borderRadius: 12,
                    padding: '10px 12px',
                    fontSize: 13,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <strong style={{ color: 'var(--md-text-primary)', fontWeight: 600, minWidth: 0, flex: '1 1 110px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.title}
                  </strong>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={`chip ${r.daysBefore < 0 ? 'red' : 'amber'} mono nowrap`}>
                      {r.daysBefore < 0 ? translate(lang, 'status.delayedBadge') : `D-${r.daysBefore}`} · {r.triggerDate}
                    </span>
                    {r.itemKey && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ minWidth: 44, padding: '0 8px', fontSize: 12 }}
                        onClick={() => onSnoozeReminder(r.itemKey!, 3)}
                      >
                        {translate(lang, 'dashboard.snooze3d')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ minWidth: 48, padding: '0 10px', fontSize: 12 }}
                      data-testid={`cancel-reminder-${r.id}`}
                      onClick={() => onCancelReminder(r.id)}
                    >
                      {translate(lang, 'settings.notifCancelItem')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Ad Preferences (Clean — NO local storage engine / IndexedDB debug jargon!) */}
        <section className="settings-group" data-testid="settings-ad-status-card">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h3 className="section-title">
              <ShieldAlert size={18} color="#a1a1aa" />
              {translate(lang, 'settings.adStatusTitle')}
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)' }}>
            {translate(lang, 'settings.adStatusDesc')}
          </p>
          <div className="cockpit-meta-grid" style={{ marginTop: 0 }}>
            <div className="meta-tile">
              <div className="meta-label">{translate(lang, 'settings.interstitialToday')}</div>
              <div className="meta-val mono">
                {normalizedAd.interstitialCountToday} / {MAX_DAILY_INTERSTITIALS}
              </div>
            </div>
            <div className="meta-tile">
              <div className="meta-label">{translate(lang, 'settings.cooldownStatus')}</div>
              <div className="meta-val" data-testid="ad-availability-status">
                {interstitialStatus === 'daily_limit'
                  ? translate(lang, 'settings.cooldownDailyLimit')
                  : interstitialStatus === 'cooldown'
                    ? translate(lang, 'settings.cooldownWait')
                    : translate(lang, 'settings.cooldownReady')}
              </div>
            </div>
          </div>

          {/* M-09: Confirmed Rewarded Unlock Duration Policy & Live Status */}
          <div
            style={{
              background: 'var(--md-surface-high)',
              borderRadius: 12,
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
            data-testid="settings-reward-policy-box"
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--md-text-primary)' }}>
              {translate(lang, 'settings.adRewardPolicyTitle')}
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--md-text-secondary)',
                whiteSpace: 'pre-line',
                lineHeight: 1.5,
              }}
            >
              {translate(lang, 'settings.adRewardPolicyDesc')}
            </div>
            {(vehiclesUnlockedPermanent || reportCurrentlyUnlocked) && (
              <div className="chip-row" style={{ marginTop: 4 }}>
                {vehiclesUnlockedPermanent && (
                  <span className="chip green" data-testid="settings-vehicle-unlocked-chip">
                    {translate(lang, 'settings.adVehicleUnlockedPermanent')}
                  </span>
                )}
                {reportCurrentlyUnlocked && settings.reportUnlockedUntil && (
                  <span className="chip green" data-testid="settings-report-unlocked-chip">
                    {translate(lang, 'settings.adReportUnlockedUntil', {
                      until: formatLocalDateTime(settings.reportUnlockedUntil, lang),
                    })}
                  </span>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Danger Zone: Reset */}
        <section className="settings-group">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h3 className="section-title" style={{ color: 'var(--md-red)' }}>
              <Trash2 size={17} />
              {translate(lang, 'settings.dangerZone')}
            </h3>
          </div>
          <button
            type="button"
            className="btn btn-danger btn-full"
            data-testid="reset-all-data-btn"
            onClick={async () => {
              const ok = await onRequestConfirm({
                title: translate(lang, 'settings.dangerZone'),
                message: translate(lang, 'settings.resetConfirm'),
                confirmLabel: translate(lang, 'common.delete'),
                tone: 'danger',
              });
              if (ok) {
                onResetAllData();
              }
            }}
          >
            <Trash2 size={16} />
            {translate(lang, 'settings.resetAllBtn')}
          </button>
        </section>
      </div>

      {/* Permanent Legal Disclaimer */}
      <div className="disclaimer-box" data-testid="settings-disclaimer">
        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>{translate(lang, 'common.disclaimer')}</span>
      </div>
    </>
  );
};
