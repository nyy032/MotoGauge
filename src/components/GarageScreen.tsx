import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bike,
  Camera,
  Car,
  CheckCircle2,
  Edit3,
  Gauge,
  Lock,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  FuelLog,
  FuelType,
  LanguageCode,
  MaintenanceLog,
  UnitSystem,
  Vehicle,
  VehicleType,
} from '../types/models';
import {
  computeVehicleTenure,
  getPresetList,
  getTodayIsoDate,
} from '../engine/maintenanceEngine';
import { computeGarageCostReport, type StatsPeriod } from '../engine/analyticsEngine';
import { FREE_VEHICLE_LIMIT } from '../services/adMobService';
import { compressImageFileToDataUrl } from '../utils/imageUtils';
import {
  formatDisplayDistance,
  fromDisplayDistance,
  fromDisplayVolume,
  getUnitLabels,
  toDisplayDistance,
  toDisplayEconomy,
  toDisplayUnitPrice,
  toDisplayVolume,
} from '../utils/unitUtils';
import { formatMoney, translate } from '../i18n/i18n';
import { formatLocalDateTime } from '../utils/dateTimeUtils';
import { DateInput } from './DateInput';
import type { ConfirmDialogOptions } from './ConfirmModal';
import { useAccessibleModal } from '../hooks/useAccessibleModal';
import {
  buildGarageDraftKey,
  clearFormDraft,
  clearGarageActiveTarget,
  formatDraftSavedTime,
  loadFormDraft,
  loadGarageActiveTarget,
  saveFormDraft,
  saveGarageActiveTarget,
} from '../services/draftService';

interface GarageDraftData {
  categoryTab: VehicleType;
  name: string;
  odometerKm: string;
  inspectionExpiryDate: string;
  insuranceExpiryDate: string;
  purchaseDate: string;
  fuelType: FuelType | '';
  tankCapacityInput: string;
  modelYearInput: string;
  displacementInput: string;
  photoDataUrl: string | null;
}

interface GarageScreenProps {
  lang: LanguageCode;
  currency: CurrencyCode;
  unitSystem: UnitSystem;
  vehicles: Vehicle[];
  allFuelLogs: FuelLog[];
  allMaintenanceLogs: MaintenanceLog[];
  activeVehicleId: string | null;
  extraVehiclesUnlocked: boolean;
  monthlyChartUnlocked: boolean;
  reportUnlockedUntil?: string | null;
  onCreateVehicle: (input: {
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
  }) => void;
  onUpdateVehicle: (vehicle: Vehicle) => void;
  onDeleteVehicle: (vehicleId: string) => void;
  onSelectVehicleAndOpen: (vehicleId: string) => void;
  onRequestUnlockExtraVehicles: () => void;
  onRequestUnlockMonthlyChart: () => void;
  onRequestConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
}

export const GarageScreen: React.FC<GarageScreenProps> = ({
  lang,
  currency,
  unitSystem,
  vehicles,
  allFuelLogs,
  allMaintenanceLogs,
  activeVehicleId,
  extraVehiclesUnlocked,
  monthlyChartUnlocked,
  reportUnlockedUntil,
  onCreateVehicle,
  onUpdateVehicle,
  onDeleteVehicle,
  onSelectVehicleAndOpen,
  onRequestUnlockExtraVehicles,
  onRequestUnlockMonthlyChart,
  onRequestConfirm,
  onDirtyChange,
}) => {
  const unitLabels = getUnitLabels(unitSystem);
  const [categoryTab, setCategoryTab] = useState<VehicleType>('bike');
  const [statsPeriod, setStatsPeriod] = useState<StatsPeriod>('this_month');
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [showForm, setShowForm] = useState(false);

  // P0-2 & M-06: Separated Inspection & Insurance Expiry Dates (both optional & EMPTY by default!)
  const [name, setName] = useState('');
  const [odometerKm, setOdometerKm] = useState('');
  const [inspectionExpiryDate, setInspectionExpiryDate] = useState('');
  const [insuranceExpiryDate, setInsuranceExpiryDate] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [fuelType, setFuelType] = useState<FuelType | ''>('');
  const [tankCapacityInput, setTankCapacityInput] = useState('');
  const [modelYearInput, setModelYearInput] = useState('');
  const [displacementInput, setDisplacementInput] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<{ name?: string; odo?: string }>({});
  const [draftRestoredAt, setDraftRestoredAt] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const hydratingDraftRef = useRef<boolean>(false);

  const baselineRef = useRef<GarageDraftData>({
    categoryTab: 'bike',
    name: '',
    odometerKm: '',
    inspectionExpiryDate: '',
    insuranceExpiryDate: '',
    purchaseDate: '',
    fuelType: '',
    tankCapacityInput: '',
    modelYearInput: '',
    displacementInput: '',
    photoDataUrl: null,
  });

  const buildBaselineForVehicle = useCallback(
    (v: Vehicle | null, tab: VehicleType): GarageDraftData => {
      if (!v) {
        return {
          categoryTab: tab,
          name: '',
          odometerKm: '',
          inspectionExpiryDate: '',
          insuranceExpiryDate: '',
          purchaseDate: '',
          fuelType: '',
          tankCapacityInput: '',
          modelYearInput: '',
          displacementInput: '',
          photoDataUrl: null,
        };
      }
      return {
        categoryTab: v.type,
        name: v.name,
        odometerKm: String(toDisplayDistance(v.odometerKm, unitSystem)),
        inspectionExpiryDate: v.inspectionExpiryDate ?? '',
        insuranceExpiryDate: v.insuranceExpiryDate ?? '',
        purchaseDate: v.purchaseDate ?? '',
        fuelType: v.fuelType ?? '',
        tankCapacityInput:
          v.tankCapacityL && v.tankCapacityL > 0 ? String(toDisplayVolume(v.tankCapacityL, unitSystem)) : '',
        modelYearInput: v.modelYear ? String(v.modelYear) : '',
        displacementInput: v.displacementCc ? String(v.displacementCc) : '',
        photoDataUrl: v.photoDataUrl ?? null,
      };
    },
    [unitSystem],
  );

  const applyFormData = useCallback((d: GarageDraftData) => {
    setCategoryTab(d.categoryTab);
    setName(d.name);
    setOdometerKm(d.odometerKm);
    setInspectionExpiryDate(d.inspectionExpiryDate);
    setInsuranceExpiryDate(d.insuranceExpiryDate);
    setPurchaseDate(d.purchaseDate);
    setFuelType(d.fuelType);
    setTankCapacityInput(d.tankCapacityInput);
    setModelYearInput(d.modelYearInput);
    setDisplacementInput(d.displacementInput);
    setPhotoDataUrl(d.photoDataUrl);
  }, []);

  // U-01: Auto-reopen Drawer & restore draft if user left Garage mid-input (tab switch or app reload)
  useEffect(() => {
    const activeTarget = loadGarageActiveTarget();
    if (!activeTarget) return;
    const targetVehicle = activeTarget === 'new' ? null : vehicles.find((v) => v.id === activeTarget) ?? null;
    if (activeTarget !== 'new' && !targetVehicle) {
      clearGarageActiveTarget();
      return;
    }
    const saved = loadFormDraft<GarageDraftData>(buildGarageDraftKey(targetVehicle?.id ?? null));
    if (!saved) {
      clearGarageActiveTarget();
      return;
    }
    hydratingDraftRef.current = true;
    setEditingVehicle(targetVehicle);
    baselineRef.current = buildBaselineForVehicle(targetVehicle, saved.data.categoryTab ?? 'bike');
    applyFormData(saved.data);
    setDraftRestoredAt(saved.updatedAt);
    setFormErrors({});
    setShowForm(true);
    window.setTimeout(() => {
      hydratingDraftRef.current = false;
    }, 0);
    // Run once on mount when returning to Garage or restarting app
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDrawerDirty = useMemo(() => {
    if (!showForm) return false;
    const b = baselineRef.current;
    return (
      name !== b.name ||
      odometerKm !== b.odometerKm ||
      inspectionExpiryDate !== b.inspectionExpiryDate ||
      insuranceExpiryDate !== b.insuranceExpiryDate ||
      purchaseDate !== b.purchaseDate ||
      fuelType !== b.fuelType ||
      tankCapacityInput !== b.tankCapacityInput ||
      modelYearInput !== b.modelYearInput ||
      displacementInput !== b.displacementInput ||
      photoDataUrl !== b.photoDataUrl
    );
  }, [
    displacementInput,
    fuelType,
    inspectionExpiryDate,
    insuranceExpiryDate,
    modelYearInput,
    name,
    odometerKm,
    photoDataUrl,
    purchaseDate,
    showForm,
    tankCapacityInput,
  ]);

  // Report dirty state up to App for U-01 tab-leave confirmation & U-06 interstitial ban
  useEffect(() => {
    onDirtyChange?.(isDrawerDirty);
  }, [isDrawerDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // U-01: Auto-save draft per vehicle ID while drawer has unsaved input
  useEffect(() => {
    if (!showForm || hydratingDraftRef.current) return;
    const key = buildGarageDraftKey(editingVehicle?.id ?? null);
    if (isDrawerDirty) {
      saveFormDraft<GarageDraftData>(key, {
        categoryTab,
        name,
        odometerKm,
        inspectionExpiryDate,
        insuranceExpiryDate,
        purchaseDate,
        fuelType,
        tankCapacityInput,
        modelYearInput,
        displacementInput,
        photoDataUrl,
      });
      saveGarageActiveTarget(editingVehicle?.id ?? null);
    } else if (!draftRestoredAt) {
      clearFormDraft(key);
      clearGarageActiveTarget();
    }
  }, [
    categoryTab,
    displacementInput,
    draftRestoredAt,
    editingVehicle?.id,
    fuelType,
    inspectionExpiryDate,
    insuranceExpiryDate,
    isDrawerDirty,
    modelYearInput,
    name,
    odometerKm,
    photoDataUrl,
    purchaseDate,
    showForm,
    tankCapacityInput,
  ]);

  const requestCloseDrawer = useCallback(async () => {
    if (isDrawerDirty) {
      const ok = await onRequestConfirm({
        title: translate(lang, 'common.unsavedLeaveTitle'),
        message: translate(lang, 'common.confirmDiscardForm'),
        confirmLabel: translate(lang, 'common.discardConfirm'),
        tone: 'warning',
      });
      if (!ok) return;
      clearFormDraft(buildGarageDraftKey(editingVehicle?.id ?? null));
      clearGarageActiveTarget();
    }
    setDraftRestoredAt(null);
    setShowForm(false);
    setEditingVehicle(null);
  }, [editingVehicle?.id, isDrawerDirty, lang, onRequestConfirm]);

  const drawerRef = useAccessibleModal(showForm, requestCloseDrawer);

  const costReport = useMemo(
    () =>
      computeGarageCostReport({
        vehicles,
        fuelLogs: allFuelLogs,
        maintenanceLogs: allMaintenanceLogs,
        period: statsPeriod,
      }),
    [vehicles, allFuelLogs, allMaintenanceLogs, statsPeriod],
  );
  const maxVehicleSpend = Math.max(1, ...costReport.vehicleRows.map((r) => r.totalSpend));

  const filteredVehicles = vehicles.filter((v) => v.type === categoryTab);
  const atFreeLimit = vehicles.length >= FREE_VEHICLE_LIMIT && !extraVehiclesUnlocked;
  const presetsPreview = getPresetList(categoryTab);

  const openCreateForm = () => {
    setEditingVehicle(null);
    const base = buildBaselineForVehicle(null, categoryTab);
    baselineRef.current = base;
    const saved = loadFormDraft<GarageDraftData>(buildGarageDraftKey(null));
    if (saved) {
      hydratingDraftRef.current = true;
      applyFormData({ ...base, ...saved.data, categoryTab: saved.data.categoryTab ?? categoryTab });
      setDraftRestoredAt(saved.updatedAt);
      window.setTimeout(() => {
        hydratingDraftRef.current = false;
      }, 0);
    } else {
      applyFormData(base);
      setDraftRestoredAt(null);
    }
    setFormErrors({});
    setShowForm(true);
  };

  const openEditForm = (v: Vehicle) => {
    setEditingVehicle(v);
    const base = buildBaselineForVehicle(v, v.type);
    baselineRef.current = base;
    const saved = loadFormDraft<GarageDraftData>(buildGarageDraftKey(v.id));
    if (saved) {
      hydratingDraftRef.current = true;
      applyFormData({ ...base, ...saved.data });
      setDraftRestoredAt(saved.updatedAt);
      window.setTimeout(() => {
        hydratingDraftRef.current = false;
      }, 0);
    } else {
      applyFormData(base);
      setDraftRestoredAt(null);
    }
    setFormErrors({});
    setShowForm(true);
  };

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPhotoDataUrl(compressed);
    } catch {
      // ignore invalid file
    }
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: { name?: string; odo?: string } = {};
    if (!name.trim()) {
      errors.name = translate(lang, 'garage.errorName');
    }
    const parsedDisplayOdo = odometerKm.trim() === '' ? NaN : Number(odometerKm);
    if (Number.isNaN(parsedDisplayOdo) || parsedDisplayOdo < 0) {
      errors.odo = translate(lang, 'garage.errorOdo');
    }
    if (errors.name || errors.odo) {
      setFormErrors(errors);
      return;
    }

    const canonicalOdoKm = fromDisplayDistance(parsedDisplayOdo, unitSystem);

    // P0-5: Confirm if lowering odometer during edit
    if (editingVehicle && canonicalOdoKm < editingVehicle.odometerKm - 0.05) {
      const ok = await onRequestConfirm({
        message: translate(lang, 'dashboard.odoDecreaseConfirm', {
          next: parsedDisplayOdo.toLocaleString('en-US'),
          curr: formatDisplayDistance(editingVehicle.odometerKm, unitSystem),
          unit: unitLabels.dist,
        }),
        tone: 'warning',
      });
      if (!ok) return;
    }

    const cleanExpiry = inspectionExpiryDate.trim() || null;
    const cleanInsuranceExpiry = insuranceExpiryDate.trim() || null;
    const cleanPurchase = purchaseDate.trim() || null;
    const cleanFuelType: FuelType | null = fuelType || null;
    const parsedTank =
      tankCapacityInput.trim() === '' || Number.isNaN(Number(tankCapacityInput)) || Number(tankCapacityInput) <= 0
        ? null
        : fromDisplayVolume(Number(tankCapacityInput), unitSystem);
    const parsedYear =
      modelYearInput.trim() === '' || Number.isNaN(Number(modelYearInput)) || Number(modelYearInput) < 1950
        ? null
        : Math.round(Number(modelYearInput));
    const parsedCc =
      displacementInput.trim() === '' || Number.isNaN(Number(displacementInput)) || Number(displacementInput) <= 0
        ? null
        : Math.round(Number(displacementInput));

    if (editingVehicle) {
      onUpdateVehicle({
        ...editingVehicle,
        type: categoryTab,
        name: name.trim(),
        odometerKm: canonicalOdoKm,
        inspectionExpiryDate: cleanExpiry,
        insuranceExpiryDate: cleanInsuranceExpiry,
        purchaseDate: cleanPurchase,
        fuelType: cleanFuelType,
        tankCapacityL: parsedTank,
        modelYear: parsedYear,
        displacementCc: parsedCc,
        photoDataUrl,
        updatedAt: new Date().toISOString(),
      });
    } else {
      onCreateVehicle({
        type: categoryTab,
        name: name.trim(),
        odometerKm: canonicalOdoKm,
        inspectionExpiryDate: cleanExpiry,
        insuranceExpiryDate: cleanInsuranceExpiry,
        purchaseDate: cleanPurchase,
        fuelType: cleanFuelType,
        tankCapacityL: parsedTank,
        modelYear: parsedYear,
        displacementCc: parsedCc,
        photoDataUrl,
      });
    }

    // U-01: Delete draft immediately upon successful save
    clearFormDraft(buildGarageDraftKey(editingVehicle?.id ?? null));
    clearGarageActiveTarget();
    setDraftRestoredAt(null);

    setName('');
    setOdometerKm('');
    setInspectionExpiryDate('');
    setInsuranceExpiryDate('');
    setPurchaseDate('');
    setFuelType('');
    setTankCapacityInput('');
    setModelYearInput('');
    setDisplacementInput('');
    setPhotoDataUrl(null);
    setFormErrors({});
    setEditingVehicle(null);
    setShowForm(false);
  };

  return (
    <>
      {extraVehiclesUnlocked && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <span className="chip green">
            <Award size={12} style={{ marginRight: 4 }} />
            {translate(lang, 'garage.unlockedBadge')}
          </span>
        </div>
      )}

      {/* Work 6 (F-D / M-07 / P-02): Full-Garage Cost Summary & Per-Vehicle Stats */}
      {vehicles.length > 0 && (
        <div className="card" data-testid="garage-cost-summary-card">
          <div className="section-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <h3 className="section-title">
              <BarChart3 size={17} color="#e68a2e" />
              {translate(lang, 'garage.stats.title')}
            </h3>
            <div className="filter-chip-row" data-testid="garage-period-filters">
              {([
                { id: 'this_month', label: translate(lang, 'garage.stats.periodMonth') },
                { id: 'last_3_months', label: translate(lang, 'garage.stats.period3m') },
                { id: 'this_year', label: translate(lang, 'garage.stats.periodYear') },
                { id: 'all', label: translate(lang, 'garage.stats.periodAll') },
              ] as Array<{ id: StatsPeriod; label: string }>).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`filter-chip ${statsPeriod === p.id ? 'active' : ''}`}
                  data-testid={`garage-period-${p.id}`}
                  onClick={() => setStatsPeriod(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* U-04 & U-05: 3 distinct non-overlapping summary tiles (no duplicate period/month tiles, fixed maintenance label) */}
          <div className="kpi-grid kpi-grid-3" style={{ marginBottom: 14 }} data-testid="garage-summary-kpis">
            <div className="kpi-tile">
              <div className="kpi-label">{translate(lang, 'garage.stats.selectedTotal')}</div>
              <div className="kpi-value mono" data-testid="garage-stats-total">
                {formatMoney(costReport.totalSpend, currency)}
              </div>
              {costReport.deltaPercent !== null && (
                <div
                  className="mono"
                  style={{
                    fontSize: 11.5,
                    marginTop: 4,
                    color: costReport.deltaPercent > 0 ? 'var(--md-red)' : 'var(--md-green)',
                  }}
                  data-testid="garage-stats-delta"
                >
                  {translate(lang, 'garage.stats.vsPrev', {
                    delta: `${costReport.deltaPercent > 0 ? '+' : ''}${costReport.deltaPercent}%`,
                  })}
                </div>
              )}
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">
                {statsPeriod === 'this_year'
                  ? translate(lang, 'garage.stats.thisMonth')
                  : translate(lang, 'garage.stats.thisYear')}
              </div>
              <div className="kpi-value mono" data-testid="garage-stats-benchmark">
                {formatMoney(
                  statsPeriod === 'this_year' ? costReport.thisMonthTotal : costReport.thisYearTotal,
                  currency,
                )}
              </div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">{translate(lang, 'garage.stats.tcoMaintStatus')}</div>
              <div className="kpi-value mono" style={{ fontSize: 16 }} data-testid="garage-tco-status">
                {costReport.hasAnyMaintenanceCostData ? (
                  <span>{formatMoney(costReport.totalMaintenanceSpend, currency)}</span>
                ) : (
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--md-text-secondary)' }}>
                    {translate(lang, 'garage.stats.noMaintCostRecorded')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Per-Vehicle Cost, Cost/km, Fuel Economy & Estimated Range Comparison */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {costReport.vehicleRows.map((row) => {
              const fuelPct = Math.round((row.fuelSpend / maxVehicleSpend) * 100);
              const maintPct = Math.round((row.maintenanceSpend / maxVehicleSpend) * 100);
              const displayCostPerDist =
                row.costPerKm !== null
                  ? unitSystem === 'imperial'
                    ? row.costPerKm * 1.609344
                    : row.costPerKm
                  : null;
              return (
                <div
                  key={row.vehicleId}
                  data-testid={`garage-stats-row-${row.vehicleId}`}
                  style={{
                    background: 'var(--md-surface-high)',
                    borderRadius: 12,
                    padding: '10px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13.5 }}>{row.vehicleName}</strong>
                    <span className="mono" style={{ fontSize: 13.5, fontWeight: 700 }}>
                      {formatMoney(row.totalSpend, currency)}
                    </span>
                  </div>
                  <div style={{ height: 8, background: 'var(--md-surface-control)', borderRadius: 999, overflow: 'hidden', display: 'flex' }}>
                    <div style={{ width: `${fuelPct}%`, background: 'var(--md-cyan)' }} />
                    <div style={{ width: `${maintPct}%`, background: 'var(--md-accent)' }} />
                  </div>
                  <div className="chip-row" style={{ fontSize: 11.5 }}>
                    <span className="chip mono">
                      {displayCostPerDist !== null
                        ? `${formatMoney(displayCostPerDist, currency)}/${unitLabels.dist}`
                        : translate(lang, 'garage.stats.costPerDistNa', { unit: unitLabels.dist })}
                    </span>
                    <span className="chip cyan mono">
                      {row.averageKmPerL !== null
                        ? `${toDisplayEconomy(row.averageKmPerL, unitSystem).toFixed(1)} ${unitLabels.econ}`
                        : '—'}
                    </span>
                    {!row.hasMaintenanceCostData && (
                      <span className="chip">{translate(lang, 'garage.stats.fuelOnlyBadge')}</span>
                    )}
                    {row.estimatedRangeKm !== null && (
                      <span className="chip green mono" data-testid={`est-range-${row.vehicleId}`}>
                        {translate(lang, 'garage.stats.estRange', {
                          dist: formatDisplayDistance(row.estimatedRangeKm, unitSystem),
                          unit: unitLabels.dist,
                        })}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* U-04: Stacked Bar Legend (● Fuel  ● Maintenance) */}
          <div className="spend-legend" data-testid="garage-spend-legend">
            <span className="spend-legend-item">
              <span className="spend-legend-dot" style={{ background: 'var(--md-cyan)' }} />
              {translate(lang, 'garage.stats.legendFuel')}
            </span>
            <span className="spend-legend-item">
              <span className="spend-legend-dot" style={{ background: 'var(--md-accent)' }} />
              {translate(lang, 'garage.stats.legendMaint')}
            </span>
          </div>

          {/* Detailed Report Section (Unit Price Trend & Monthly Distance — M-09 24h Rewarded Unlock) */}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--md-divider)' }}>
            {!monthlyChartUnlocked ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12.5, color: 'var(--md-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Lock size={14} />
                    {translate(lang, 'garage.stats.detailedLockedHint')}
                  </span>
                  <button
                    type="button"
                    className="btn btn-amber"
                    style={{ minHeight: 40, padding: '0 14px', fontSize: 12.5 }}
                    onClick={onRequestUnlockMonthlyChart}
                    data-testid="garage-unlock-detailed-stats-btn"
                  >
                    <Award size={15} />
                    {translate(lang, 'fuel.chartUnlockBtn')}
                  </button>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--md-text-muted)' }} data-testid="garage-report-duration-hint">
                  {translate(lang, 'fuel.chartUnlock24hHint')}
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="garage-detailed-stats-panel">
                {reportUnlockedUntil && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <span className="chip green" style={{ fontSize: 11 }} data-testid="garage-report-unlocked-until">
                      {translate(lang, 'fuel.chartUnlockedUntilBadge', {
                        until: formatLocalDateTime(reportUnlockedUntil, lang),
                      })}
                    </span>
                  </div>
                )}
                <div className="form-row-2">
                <div className="meta-tile">
                  <div className="meta-label">{translate(lang, 'garage.stats.unitPriceTrend')}</div>
                  {costReport.unitPriceTrend.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--md-text-muted)' }}>—</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                      {costReport.unitPriceTrend.map((pt) => (
                        <div key={pt.month} className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                          <span style={{ color: 'var(--md-text-secondary)' }}>{pt.month}</span>
                          <span style={{ color: 'var(--md-amber)', fontWeight: 700 }}>
                            {formatMoney(toDisplayUnitPrice(pt.avgUnitPrice, unitSystem), currency)}/{unitLabels.vol}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="meta-tile">
                  <div className="meta-label">{translate(lang, 'garage.stats.monthlyDistance')}</div>
                  {costReport.monthlyDistanceSeries.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--md-text-muted)' }}>—</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                      {costReport.monthlyDistanceSeries.map((pt) => (
                        <div key={pt.month} className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                          <span style={{ color: 'var(--md-text-secondary)' }}>{pt.month}</span>
                          <span style={{ color: 'var(--md-cyan)', fontWeight: 700 }}>
                            {formatDisplayDistance(pt.distanceKm, unitSystem)} {unitLabels.dist}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Primary Tab: Bike (1st), Secondary Tab: Car (2nd) */}
      <div className="seg-tabs" data-testid="garage-type-tabs">
        <button
          type="button"
          className={`seg-tab ${categoryTab === 'bike' ? 'active' : ''}`}
          onClick={() => setCategoryTab('bike')}
          data-testid="garage-tab-bike"
        >
          <Bike size={16} />
          {translate(lang, 'garage.bikeTab')} ({vehicles.filter((v) => v.type === 'bike').length})
        </button>
        <button
          type="button"
          className={`seg-tab ${categoryTab === 'car' ? 'active' : ''}`}
          onClick={() => setCategoryTab('car')}
          data-testid="garage-tab-car"
        >
          <Car size={16} />
          {translate(lang, 'garage.carTab')} ({vehicles.filter((v) => v.type === 'car').length})
        </button>
      </div>

      {/* Vehicle List Grid */}
      <div className="adaptive-stack">
        <div className="garage-cards-grid" data-testid="garage-vehicle-list">
            {filteredVehicles.length === 0 ? (
              <div className="card" style={{ textAlign: 'center', color: 'var(--md-text-secondary)', fontSize: 13.5 }}>
                {translate(lang, 'garage.emptyCategory', {
                  type: translate(lang, categoryTab === 'bike' ? 'common.bike' : 'common.car'),
                })}
              </div>
            ) : (
              filteredVehicles.map((v) => {
                const isActive = v.id === activeVehicleId;
                const tenure = computeVehicleTenure(v);
                return (
                  <div
                    key={v.id}
                    className="card"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 12,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                        {v.photoDataUrl ? (
                          <img src={v.photoDataUrl} alt={v.name} className="garage-thumb" />
                        ) : v.type === 'bike' ? (
                          <Bike size={20} color="#e68a2e" />
                        ) : (
                          <Car size={20} color="#e68a2e" />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 15.5, fontWeight: 700 }}>{v.name}</div>
                          <div className="mono" style={{ fontSize: 12.5, color: 'var(--md-text-secondary)', marginTop: 2 }}>
                            {formatDisplayDistance(v.odometerKm, unitSystem)} {unitLabels.dist}
                            {v.inspectionExpiryDate ? ` · ${translate(lang, 'garage.inspShort')} ${v.inspectionExpiryDate}` : ''}
                            {v.insuranceExpiryDate ? ` · ${translate(lang, 'garage.insShort')} ${v.insuranceExpiryDate}` : ''}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--md-text-muted)', marginTop: 3 }}>
                            {translate(lang, 'dashboard.managedDays', { days: tenure.managedDays })}
                            {tenure.ownedDays !== null
                              ? ` · ${translate(lang, 'dashboard.ownedDays', { days: tenure.ownedDays })}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      {isActive && (
                        <span className="chip brand">
                          <CheckCircle2 size={11} style={{ marginRight: 3 }} />
                          {translate(lang, 'garage.active')}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        paddingTop: 10,
                        borderTop: '1px solid var(--md-divider)',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => openEditForm(v)}
                          aria-label={translate(lang, 'common.edit')}
                        >
                          <Edit3 size={15} />
                          {translate(lang, 'common.edit')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          aria-label={translate(lang, 'common.delete')}
                          onClick={async () => {
                            const ok = await onRequestConfirm({
                              message: translate(lang, 'garage.confirmDelete', { name: v.name }),
                              confirmLabel: translate(lang, 'common.delete'),
                              tone: 'danger',
                            });
                            if (ok) {
                              onDeleteVehicle(v.id);
                            }
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => onSelectVehicleAndOpen(v.id)}
                      >
                        <Gauge size={16} />
                        {translate(lang, 'garage.select')}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {atFreeLimit ? (
              <div className="card" data-testid="extra-vehicle-gate">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <Award size={18} color="#e68a2e" />
                  <strong style={{ fontSize: 15 }}>{translate(lang, 'garage.freeLimitTitle')}</strong>
                </div>
                <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--md-text-secondary)' }}>
                  {translate(lang, 'garage.freeLimitDesc')}
                </p>
                <button
                  type="button"
                  className="btn btn-amber btn-full"
                  onClick={onRequestUnlockExtraVehicles}
                  data-testid="unlock-extra-vehicles-btn"
                >
                  <Award size={16} />
                  {translate(lang, 'garage.unlockExtraBtn')}
                </button>
                <div style={{ fontSize: 11.5, color: 'var(--md-text-muted)', marginTop: 8, textAlign: 'center' }} data-testid="garage-unlock-permanent-hint">
                  {translate(lang, 'garage.unlockPermanentHint')}
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={openCreateForm}
                data-testid="open-add-vehicle-btn"
              >
                <Plus size={16} />
                {translate(lang, 'garage.addVehicle')}
              </button>
            )}
        </div>

      {/* U-03 & U-01: Accessible Vehicle Registration / Edit Side Drawer with Sticky Footer */}
      {showForm && (
        <div
          className="drawer-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="vehicle-drawer-title"
          data-testid="vehicle-drawer"
          onClick={() => {
            void requestCloseDrawer();
          }}
        >
          <div
            ref={drawerRef}
            className="drawer-panel"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <h3 id="vehicle-drawer-title" className="section-title" style={{ margin: 0 }}>
                  {editingVehicle ? translate(lang, 'garage.editVehicle') : translate(lang, 'garage.addVehicle')}
                </h3>
                <span className="chip brand">
                  {translate(lang, categoryTab === 'bike' ? 'common.bike' : 'common.car')}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ minWidth: 40, minHeight: 40, padding: 0 }}
                aria-label={translate(lang, 'common.close')}
                data-testid="vehicle-drawer-close"
                onClick={() => {
                  void requestCloseDrawer();
                }}
              >
                <X size={18} />
              </button>
            </div>

            <form
              ref={formRef}
              id="garage-vehicle-drawer-form"
              className="drawer-form"
              noValidate
              onSubmit={handleSubmit}
              data-testid="vehicle-form"
            >
              <div className="drawer-body">
                {draftRestoredAt && (
                  <div className="draft-restored-banner" style={{ marginBottom: 14 }} data-testid="garage-draft-banner">
                    <span>
                      {translate(lang, 'common.draftRestored', {
                        time: formatDraftSavedTime(draftRestoredAt),
                      })}
                    </span>
                    <button
                      type="button"
                      className="btn-link-inline"
                      data-testid="garage-clear-draft-btn"
                      onClick={() => {
                        clearFormDraft(buildGarageDraftKey(editingVehicle?.id ?? null));
                        clearGarageActiveTarget();
                        applyFormData(baselineRef.current);
                        setDraftRestoredAt(null);
                      }}
                    >
                      {translate(lang, 'common.clearDraft')}
                    </button>
                  </div>
                )}

                <div className="form-grid">
                <div className="field">
                  <label htmlFor="vehicle-name">{translate(lang, 'garage.nameLabel')}</label>
                  <input
                    id="vehicle-name"
                    data-testid="vehicle-name-input"
                    className="input"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setFormErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    placeholder={translate(
                      lang,
                      categoryTab === 'bike' ? 'garage.namePlaceholderBike' : 'garage.namePlaceholderCar',
                    )}
                  />
                  {formErrors.name && (
                    <div className="field-error" data-testid="vehicle-name-error">
                      {formErrors.name}
                    </div>
                  )}
                </div>

                <div className="form-row-2">
                  <div className="field">
                    <label htmlFor="vehicle-odo">
                      {translate(lang, 'garage.odometerLabel', { unit: unitLabels.dist })}
                    </label>
                    <input
                      id="vehicle-odo"
                      data-testid="vehicle-odo-input"
                      type="number"
                      className="input mono"
                      min={0}
                      step="any"
                      value={odometerKm}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => {
                        setOdometerKm(e.target.value);
                        setFormErrors((prev) => ({ ...prev, odo: undefined }));
                      }}
                      placeholder={translate(lang, 'common.exampleVal', { val: '12500' })}
                    />
                    {formErrors.odo && (
                      <div className="field-error" data-testid="vehicle-odo-error">
                        {formErrors.odo}
                      </div>
                    )}
                  </div>

                  {/* Purchase Date */}
                  <div className="field">
                    <label htmlFor="vehicle-purchase-date">{translate(lang, 'garage.purchaseDateLabel')}</label>
                    <DateInput
                      id="vehicle-purchase-date"
                      testId="vehicle-purchase-date-input"
                      lang={lang}
                      value={purchaseDate}
                      max={getTodayIsoDate()}
                      onChange={setPurchaseDate}
                    />
                  </div>
                </div>

                {/* Work 8 (M-06): Separated Inspection & Insurance Expiry Dates (both optional) */}
                <div className="form-row-2">
                  <div className="field">
                    <label htmlFor="vehicle-expiry">{translate(lang, 'garage.inspectionLabel')}</label>
                    <DateInput
                      id="vehicle-expiry"
                      testId="vehicle-expiry-input"
                      lang={lang}
                      value={inspectionExpiryDate}
                      onChange={setInspectionExpiryDate}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="vehicle-insurance-expiry">{translate(lang, 'garage.insuranceLabel')}</label>
                    <DateInput
                      id="vehicle-insurance-expiry"
                      testId="vehicle-insurance-expiry-input"
                      lang={lang}
                      value={insuranceExpiryDate}
                      onChange={setInsuranceExpiryDate}
                    />
                  </div>
                </div>

                {/* Work 8 (M-06): Optional Structured Vehicle Specs */}
                <div className="form-row-2">
                  <div className="field">
                    <label htmlFor="vehicle-fuel-type">{translate(lang, 'garage.fuelTypeLabel')}</label>
                    <select
                      id="vehicle-fuel-type"
                      data-testid="vehicle-fuel-type-select"
                      className="input"
                      value={fuelType}
                      onChange={(e) => setFuelType(e.target.value as FuelType | '')}
                    >
                      <option value="">{translate(lang, 'common.unset')}</option>
                      <option value="gasoline">{translate(lang, 'garage.fuelTypes.gasoline')}</option>
                      <option value="premium_gasoline">{translate(lang, 'garage.fuelTypes.premium_gasoline')}</option>
                      <option value="diesel">{translate(lang, 'garage.fuelTypes.diesel')}</option>
                      <option value="lpg">{translate(lang, 'garage.fuelTypes.lpg')}</option>
                      <option value="hybrid">{translate(lang, 'garage.fuelTypes.hybrid')}</option>
                      <option value="ev">{translate(lang, 'garage.fuelTypes.ev')}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="vehicle-tank">{translate(lang, 'garage.tankCapacityLabel', { unit: unitLabels.vol })}</label>
                    <input
                      id="vehicle-tank"
                      data-testid="vehicle-tank-input"
                      type="number"
                      className="input mono"
                      min={0}
                      step="0.1"
                      value={tankCapacityInput}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => setTankCapacityInput(e.target.value)}
                      placeholder={translate(lang, 'common.exampleVal', { val: unitSystem === 'imperial' ? '4.0' : '15' })}
                    />
                  </div>
                </div>

                <div className="form-row-2">
                  <div className="field">
                    <label htmlFor="vehicle-year">{translate(lang, 'garage.modelYearLabel')}</label>
                    <input
                      id="vehicle-year"
                      data-testid="vehicle-year-input"
                      type="number"
                      className="input mono"
                      min={1950}
                      max={2035}
                      value={modelYearInput}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => setModelYearInput(e.target.value)}
                      placeholder={translate(lang, 'common.exampleVal', { val: '2024' })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="vehicle-cc">{translate(lang, 'garage.displacementLabel')}</label>
                    <input
                      id="vehicle-cc"
                      data-testid="vehicle-cc-input"
                      type="number"
                      className="input mono"
                      min={1}
                      value={displacementInput}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => setDisplacementInput(e.target.value)}
                      placeholder={translate(lang, 'common.exampleVal', { val: '399' })}
                    />
                  </div>
                </div>

                {/* Vehicle Photo */}
                <div className="field">
                  <label>{translate(lang, 'garage.photoLabel')}</label>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    data-testid="vehicle-photo-input"
                    onChange={handlePhotoPick}
                  />
                  {photoDataUrl ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div className="vehicle-hero-photo-wrap" style={{ height: 140, marginBottom: 0 }}>
                        <img src={photoDataUrl} alt="Vehicle Preview" className="vehicle-hero-photo" />
                      </div>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ flex: 1 }}
                          onClick={() => photoInputRef.current?.click()}
                        >
                          <Camera size={15} />
                          {translate(lang, 'garage.photoChoose')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => setPhotoDataUrl(null)}
                        >
                          <X size={15} />
                          {translate(lang, 'garage.photoRemove')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-full"
                      onClick={() => photoInputRef.current?.click()}
                      data-testid="vehicle-photo-btn"
                    >
                      <Camera size={16} />
                      {translate(lang, 'garage.photoChoose')}
                    </button>
                  )}
                </div>

                {!editingVehicle && (
                  <div
                    style={{
                      background: 'var(--md-input-bg)',
                      borderRadius: 12,
                      padding: 12,
                    }}
                  >
                    <div style={{ fontSize: 12, color: 'var(--md-text-secondary)', marginBottom: 8 }}>
                      {translate(lang, 'garage.presetNotice', {
                        type: translate(lang, categoryTab === 'bike' ? 'common.bike' : 'common.car'),
                      })}
                    </div>
                    <div className="chip-row">
                      {presetsPreview.map((p) => (
                        <span key={p.id} className="chip">
                          {p.name[lang]}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="disclaimer-box" data-testid="garage-disclaimer">
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{translate(lang, 'common.disclaimer')}</span>
                </div>
                </div>
              </div>

              <div className="drawer-footer" data-testid="vehicle-drawer-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  data-testid="vehicle-cancel-btn"
                  onClick={() => {
                    void requestCloseDrawer();
                  }}
                >
                  {translate(lang, 'common.cancel')}
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 2 }} data-testid="vehicle-submit-btn">
                  {translate(lang, 'common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
