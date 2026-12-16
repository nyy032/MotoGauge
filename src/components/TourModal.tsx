import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Route } from 'lucide-react';
import type { LanguageCode, MaintenanceLog, UnitSystem, Vehicle } from '../types/models';
import { getTodayIsoDate } from '../engine/maintenanceEngine';
import {
  formatDisplayDistance,
  fromDisplayDistance,
  getUnitLabels,
  toDisplayDistance,
} from '../utils/unitUtils';
import { translate } from '../i18n/i18n';
import { DateInput } from './DateInput';
import type { ConfirmDialogOptions } from './ConfirmModal';
import { useAccessibleModal } from '../hooks/useAccessibleModal';
import {
  buildTourDraftKey,
  clearFormDraft,
  formatDraftSavedTime,
  loadFormDraft,
  saveFormDraft,
} from '../services/draftService';

interface TourDraftData {
  tourDistInput: string;
  tourDate: string;
  tourMemo: string;
}

interface TourModalProps {
  open: boolean;
  editingTourLog: MaintenanceLog | null;
  activeVehicle: Vehicle | null;
  lang: LanguageCode;
  unitSystem: UnitSystem;
  onClose: () => void;
  onCreateTour: (
    vehicleId: string,
    details: {
      newOdometerKm: number;
      tripDistanceKm: number | null;
      date: string;
      memo: string;
    },
  ) => void;
  onUpdateTour: (updatedLog: MaintenanceLog) => void;
  onRequestConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
}

/**
 * T-01: Single shared Tour Create/Edit Modal used by both Cockpit quick button and Tours tab
 * (shares identical form, save handlers, and per-vehicle draft key `motogauge:draft:tour:<vehicleId>`).
 */
export const TourModal: React.FC<TourModalProps> = ({
  open,
  editingTourLog,
  activeVehicle,
  lang,
  unitSystem,
  onClose,
  onCreateTour,
  onUpdateTour,
  onRequestConfirm,
  onDirtyChange,
}) => {
  const today = getTodayIsoDate();
  const unitLabels = getUnitLabels(unitSystem);

  const [tourDistInput, setTourDistInput] = useState('');
  const [tourDate, setTourDate] = useState(today);
  const [tourMemo, setTourMemo] = useState('');
  const [tourError, setTourError] = useState<string | null>(null);
  const [draftRestoredAt, setDraftRestoredAt] = useState<string | null>(null);
  const baselineRef = useRef<TourDraftData>({
    tourDistInput: '',
    tourDate: today,
    tourMemo: '',
  });
  const hydratingRef = useRef(false);

  // Hydrate modal on open
  useEffect(() => {
    if (!open || !activeVehicle) return;
    setTourError(null);

    if (editingTourLog) {
      const initDist =
        editingTourLog.tripDistanceKm && editingTourLog.tripDistanceKm > 0
          ? String(toDisplayDistance(editingTourLog.tripDistanceKm, unitSystem))
          : '';
      const base: TourDraftData = {
        tourDistInput: initDist,
        tourDate: editingTourLog.replacedDate || today,
        tourMemo: editingTourLog.memo ?? '',
      };
      baselineRef.current = base;
      setTourDistInput(base.tourDistInput);
      setTourDate(base.tourDate);
      setTourMemo(base.tourMemo);
      setDraftRestoredAt(null);
      return;
    }

    const base: TourDraftData = {
      tourDistInput: '',
      tourDate: today,
      tourMemo: '',
    };
    baselineRef.current = base;
    const saved = loadFormDraft<TourDraftData>(buildTourDraftKey(activeVehicle.id));
    if (saved) {
      hydratingRef.current = true;
      setTourDistInput(saved.data.tourDistInput ?? '');
      setTourDate(saved.data.tourDate || today);
      setTourMemo(saved.data.tourMemo ?? '');
      setDraftRestoredAt(saved.updatedAt);
      window.setTimeout(() => {
        hydratingRef.current = false;
      }, 0);
    } else {
      setTourDistInput('');
      setTourDate(today);
      setTourMemo('');
      setDraftRestoredAt(null);
    }
  }, [open, editingTourLog, activeVehicle, today, unitSystem]);

  const isDirty =
    open &&
    (tourDistInput !== baselineRef.current.tourDistInput ||
      tourDate !== baselineRef.current.tourDate ||
      tourMemo !== baselineRef.current.tourMemo);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Persist draft for new tour entries per vehicle ID
  useEffect(() => {
    if (!open || editingTourLog || !activeVehicle || hydratingRef.current) return;
    const key = buildTourDraftKey(activeVehicle.id);
    if (isDirty) {
      saveFormDraft<TourDraftData>(key, { tourDistInput, tourDate, tourMemo });
    }
  }, [open, editingTourLog, activeVehicle, isDirty, tourDistInput, tourDate, tourMemo]);

  const requestClose = useCallback(async () => {
    if (isDirty) {
      const ok = await onRequestConfirm({
        title: translate(lang, 'common.unsavedLeaveTitle'),
        message: translate(lang, 'common.confirmDiscardForm'),
        confirmLabel: translate(lang, 'common.discardConfirm'),
        tone: 'warning',
      });
      if (!ok) return;
      if (!editingTourLog && activeVehicle) {
        clearFormDraft(buildTourDraftKey(activeVehicle.id));
      }
    }
    setDraftRestoredAt(null);
    onClose();
  }, [activeVehicle, editingTourLog, isDirty, lang, onClose, onRequestConfirm]);

  const modalRef = useAccessibleModal(open, requestClose);

  if (!open || !activeVehicle) return null;

  const handleQuickAddTourDist = (delta: number) => {
    const curr =
      tourDistInput.trim() === '' || Number.isNaN(Number(tourDistInput)) ? 0 : Number(tourDistInput);
    const next = Math.max(0, Math.round((curr + delta) * 10) / 10);
    setTourDistInput(String(next));
    setTourError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const rawDist = tourDistInput.trim() === '' ? 0 : Number(tourDistInput);
    if (Number.isNaN(rawDist) || rawDist < 0) {
      setTourError(translate(lang, 'dashboard.tourModal.errorDist'));
      return;
    }
    if (rawDist === 0 && !tourMemo.trim()) {
      setTourError(translate(lang, 'dashboard.tourModal.errorEmpty'));
      return;
    }
    const cleanDate = tourDate || today;
    if (cleanDate > today) {
      setTourError(translate(lang, 'fuel.errorDateFuture', { today }));
      return;
    }
    const tripKm = rawDist > 0 ? fromDisplayDistance(rawDist, unitSystem) : null;

    if (editingTourLog) {
      // T-01: Editing a tour log NEVER alters vehicle odometer; only updates the tour log itself.
      onUpdateTour({
        ...editingTourLog,
        entryType: 'tour',
        tripDistanceKm: tripKm,
        replacedDate: cleanDate,
        memo: tourMemo.trim(),
      });
      onClose();
      return;
    }

    const nextOdoKm = Math.round((activeVehicle.odometerKm + (tripKm ?? 0)) * 100) / 100;
    onCreateTour(activeVehicle.id, {
      newOdometerKm: nextOdoKm,
      tripDistanceKm: tripKm,
      date: cleanDate,
      memo: tourMemo.trim(),
    });
    clearFormDraft(buildTourDraftKey(activeVehicle.id));
    setDraftRestoredAt(null);
    onClose();
  };

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      data-testid="tour-modal"
      onClick={() => {
        void requestClose();
      }}
    >
      <div
        ref={modalRef}
        className="modal-card"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <form className="form-grid" noValidate onSubmit={handleSubmit}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Route size={18} color="var(--md-cyan)" style={{ flexShrink: 0 }} />
            <h3 style={{ margin: 0, fontSize: 17 }}>
              {editingTourLog
                ? translate(lang, 'dashboard.tourModal.editTitle')
                : translate(lang, 'dashboard.tourModal.title')}
            </h3>
          </div>

          {editingTourLog ? (
            <div className="disclaimer-box" data-testid="tour-edit-odo-notice">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{translate(lang, 'dashboard.tourModal.editOdoNotice')}</span>
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--md-text-secondary)' }}>
              {translate(lang, 'dashboard.tourModal.desc')}
            </p>
          )}

          {!editingTourLog && draftRestoredAt && (
            <div className="draft-restored-banner" data-testid="tour-draft-banner">
              <span>
                {translate(lang, 'common.draftRestored', {
                  time: formatDraftSavedTime(draftRestoredAt),
                })}
              </span>
              <button
                type="button"
                className="btn-link-inline"
                onClick={() => {
                  clearFormDraft(buildTourDraftKey(activeVehicle.id));
                  setTourDistInput('');
                  setTourDate(today);
                  setTourMemo('');
                  setDraftRestoredAt(null);
                }}
              >
                {translate(lang, 'common.clearDraft')}
              </button>
            </div>
          )}

          <div className="field">
            <label>{translate(lang, 'dashboard.tourModal.distanceLabel', { unit: unitLabels.dist })}</label>
            <input
              type="number"
              className="input mono"
              min={0}
              step="any"
              placeholder={translate(lang, 'common.exampleVal', { val: '150' })}
              id="tour-distance-input"
              data-testid="tour-distance-input"
              value={tourDistInput}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => {
                setTourDistInput(e.target.value);
                setTourError(null);
              }}
            />
            <div className="quick-chip-grid" style={{ marginTop: 6 }}>
              {[10, 50, 100, 200].map((step) => (
                <button
                  key={step}
                  type="button"
                  className="quick-step-btn mono pos"
                  data-testid={`tour-quick-${step}`}
                  onClick={() => handleQuickAddTourDist(step)}
                >
                  +{step} {unitLabels.dist}
                </button>
              ))}
            </div>
          </div>

          {!editingTourLog && (
            <div
              className="meta-tile"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
              data-testid="tour-preview-odo"
            >
              <span className="meta-label" style={{ marginBottom: 0 }}>
                {translate(lang, 'dashboard.tourModal.previewLabel')}
              </span>
              <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: 'var(--md-cyan)' }}>
                {formatDisplayDistance(activeVehicle.odometerKm, unitSystem)} →{' '}
                {formatDisplayDistance(
                  activeVehicle.odometerKm +
                    (Number(tourDistInput) > 0
                      ? fromDisplayDistance(Number(tourDistInput), unitSystem)
                      : 0),
                  unitSystem,
                )}{' '}
                {unitLabels.dist}
              </span>
            </div>
          )}

          <div className="field">
            <label>{translate(lang, 'dashboard.tourModal.dateLabel')}</label>
            <DateInput
              testId="tour-date-input"
              lang={lang}
              value={tourDate}
              max={today}
              onChange={(val) => {
                setTourDate(val);
                setTourError(null);
              }}
            />
          </div>

          <div className="field">
            <label>{translate(lang, 'dashboard.tourModal.memoLabel')}</label>
            <input
              type="text"
              className="input"
              id="tour-memo-input"
              data-testid="tour-memo-input"
              value={tourMemo}
              onChange={(e) => {
                setTourMemo(e.target.value);
                setTourError(null);
              }}
              placeholder={translate(lang, 'dashboard.tourModal.memoPlaceholder')}
            />
          </div>

          {tourError && (
            <div className="field-error" data-testid="tour-form-error">
              {tourError}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              data-testid="tour-cancel-btn"
              onClick={() => {
                void requestClose();
              }}
            >
              {translate(lang, 'common.cancel')}
            </button>
            <button type="submit" id="tour-submit-btn" className="btn btn-primary" style={{ flex: 2 }} data-testid="tour-submit-btn">
              {editingTourLog
                ? translate(lang, 'dashboard.tourModal.saveEditBtn')
                : translate(lang, 'dashboard.tourModal.saveBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
