import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  CurrencyCode,
  FuelLog,
  LanguageCode,
  MaintenanceLog,
  UnitSystem,
  Vehicle,
} from '../types/models';
import { getTodayIsoDate } from '../engine/maintenanceEngine';
import { formatMoney } from '../i18n/i18n';
import {
  formatDisplayDistance,
  getUnitLabels,
  toDisplayUnitPrice,
  toDisplayVolume,
} from '../utils/unitUtils';

export interface ExportMaskOptions {
  maskVehicleName: boolean;
  maskStationLocation: boolean;
  maskAmounts: boolean;
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildVehicleLabelMap(vehicles: Vehicle[], maskVehicleName: boolean): Map<string, string> {
  const map = new Map<string, string>();
  vehicles.forEach((v, idx) => {
    map.set(v.id, maskVehicleName ? `Vehicle #${idx + 1}` : v.name);
  });
  return map;
}

/**
 * Work 7 (P-09): Generates offline UTF-8 BOM CSV of fuel & maintenance logs with optional privacy masking.
 */
export function buildMaskedReportCsv(params: {
  vehicles: Vehicle[];
  fuelLogs: FuelLog[];
  maintenanceLogs: MaintenanceLog[];
  currency: CurrencyCode;
  unitSystem: UnitSystem;
  mask: ExportMaskOptions;
}): string {
  const labels = getUnitLabels(params.unitSystem);
  const vehNames = buildVehicleLabelMap(params.vehicles, params.mask.maskVehicleName);
  const header = [
    'RecordType',
    'Date',
    'Vehicle',
    'ItemOrTank',
    `Odometer(${labels.dist})`,
    `Volume(${labels.vol})`,
    `UnitPrice(${params.currency}/${labels.vol})`,
    `TotalCost(${params.currency})`,
    'LocationOrMemo',
  ];

  const rows: string[][] = [header];

  for (const f of params.fuelLogs) {
    const vehLabel = vehNames.get(f.vehicleId) ?? 'Vehicle';
    const unitVal = params.mask.maskAmounts
      ? '***'
      : String(toDisplayUnitPrice(f.unitPrice, params.unitSystem));
    const totalVal = params.mask.maskAmounts ? '***' : String(f.totalCost);
    const loc = params.mask.maskStationLocation ? '***' : (f.stationName ?? '');
    rows.push([
      'FUEL',
      f.date,
      vehLabel,
      f.isFull ? 'FULL' : 'PARTIAL',
      formatDisplayDistance(f.odometerKm, params.unitSystem),
      toDisplayVolume(f.volumeL, params.unitSystem).toFixed(2),
      unitVal,
      totalVal,
      loc,
    ]);
  }

  for (const m of params.maintenanceLogs) {
    const vehLabel = vehNames.get(m.vehicleId) ?? 'Vehicle';
    const costVal =
      m.cost && m.cost > 0
        ? params.mask.maskAmounts
          ? '***'
          : String(m.cost)
        : '';
    rows.push([
      m.entryType === 'tour' ? 'TOUR' : 'MAINTENANCE',
      m.replacedDate,
      vehLabel,
      m.itemName,
      formatDisplayDistance(m.replacedKm, params.unitSystem),
      '',
      '',
      costVal,
      m.memo ?? '',
    ]);
  }

  return '\uFEFF' + rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
}

export async function exportReportCsvFile(params: {
  vehicles: Vehicle[];
  fuelLogs: FuelLog[];
  maintenanceLogs: MaintenanceLog[];
  currency: CurrencyCode;
  unitSystem: UnitSystem;
  mask: ExportMaskOptions;
}): Promise<{ filename: string; csv: string }> {
  const csv = buildMaskedReportCsv(params);
  const filename = `motogauge-report-${getTodayIsoDate()}.csv`;

  if (Capacitor.isNativePlatform()) {
    const result = await Filesystem.writeFile({
      path: filename,
      data: csv,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({ title: filename, url: result.uri });
    } catch {
      // Saved locally even if share sheet dismissed
    }
    return { filename, csv };
  }

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { filename, csv };
}

/**
 * Work 7 (P-09): Generates clean offline printable HTML for browser Save-as-PDF with privacy masking.
 */
export function buildPrintableReportHtml(params: {
  lang: LanguageCode;
  vehicles: Vehicle[];
  fuelLogs: FuelLog[];
  maintenanceLogs: MaintenanceLog[];
  currency: CurrencyCode;
  unitSystem: UnitSystem;
  mask: ExportMaskOptions;
}): string {
  const labels = getUnitLabels(params.unitSystem);
  const vehNames = buildVehicleLabelMap(params.vehicles, params.mask.maskVehicleName);
  const title =
    params.lang === 'ko'
      ? 'MotoGauge 정비·주유 리포트'
      : params.lang === 'ja'
        ? 'MotoGauge 整備・給油レポート'
        : 'MotoGauge Maintenance & Fuel Report';

  const fuelRowsHtml = params.fuelLogs
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((f) => {
      const veh = escapeHtml(vehNames.get(f.vehicleId) ?? '');
      const cost = params.mask.maskAmounts ? '***' : escapeHtml(formatMoney(f.totalCost, params.currency));
      const station = params.mask.maskStationLocation ? '***' : escapeHtml(f.stationName ?? '-');
      return `<tr><td>${escapeHtml(f.date)}</td><td>${veh}</td><td>${formatDisplayDistance(f.odometerKm, params.unitSystem)} ${labels.dist}</td><td>${toDisplayVolume(f.volumeL, params.unitSystem).toFixed(2)} ${labels.vol}</td><td>${cost}</td><td>${station}</td></tr>`;
    })
    .join('');

  const maintRowsHtml = params.maintenanceLogs
    .slice()
    .sort((a, b) => b.replacedDate.localeCompare(a.replacedDate))
    .map((m) => {
      const veh = escapeHtml(vehNames.get(m.vehicleId) ?? '');
      const cost =
        m.cost && m.cost > 0
          ? params.mask.maskAmounts
            ? '***'
            : escapeHtml(formatMoney(m.cost, params.currency))
          : '-';
      return `<tr><td>${escapeHtml(m.replacedDate)}</td><td>${veh}</td><td>${escapeHtml(m.itemName)}</td><td>${formatDisplayDistance(m.replacedKm, params.unitSystem)} ${labels.dist}</td><td>${cost}</td><td>${escapeHtml(m.memo ?? '-')}</td></tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="${params.lang}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #18181b; margin: 24px; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  h2 { font-size: 15px; margin-top: 22px; border-bottom: 1px solid #d4d4d8; padding-bottom: 4px; }
  .meta { font-size: 12px; color: #52525b; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
  th, td { border: 1px solid #e4e4e7; padding: 6px 8px; text-align: left; }
  th { background: #f4f4f5; }
  @media print { .no-print { display: none; } }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">Generated: ${getTodayIsoDate()} · Vehicles: ${params.vehicles.length} · Fuel: ${params.fuelLogs.length} · Maintenance/Tour: ${params.maintenanceLogs.length}</div>
  <h2>Fuel History</h2>
  <table><thead><tr><th>Date</th><th>Vehicle</th><th>Odometer</th><th>Volume</th><th>Cost</th><th>Station</th></tr></thead><tbody>${fuelRowsHtml || '<tr><td colspan="6">-</td></tr>'}</tbody></table>
  <h2>Maintenance &amp; Touring History</h2>
  <table><thead><tr><th>Date</th><th>Vehicle</th><th>Item</th><th>Odometer</th><th>Cost</th><th>Memo</th></tr></thead><tbody>${maintRowsHtml || '<tr><td colspan="6">-</td></tr>'}</tbody></table>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`;
}

export function openPrintablePdfReport(params: {
  lang: LanguageCode;
  vehicles: Vehicle[];
  fuelLogs: FuelLog[];
  maintenanceLogs: MaintenanceLog[];
  currency: CurrencyCode;
  unitSystem: UnitSystem;
  mask: ExportMaskOptions;
}): boolean {
  const html = buildPrintableReportHtml(params);
  const win = window.open('', '_blank', 'noopener,noreferrer');
  if (!win) {
    // Fallback download as printable HTML if popup blocked
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motogauge-report-${getTodayIsoDate()}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return false;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
