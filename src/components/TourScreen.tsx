import React, { useMemo, useState } from 'react';
import { Bike, Car, Edit3, Plus, Route, Search, Trash2, X } from 'lucide-react';
import type {
  LanguageCode,
  MaintenanceItem,
  MaintenanceLog,
  UnitSystem,
  Vehicle,
} from '../types/models';
import { resolveMaintenanceLogName } from '../engine/maintenanceEngine';
import {
  filterAndGroupTourLogs,
  type HistoryPeriod,
} from '../engine/historyFilterEngine';
import { formatYearMonthHeader } from '../utils/dateTimeUtils';
import { formatDisplayDistance, getUnitLabels } from '../utils/unitUtils';
import { translate } from '../i18n/i18n';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

interface TourScreenProps {
  lang: LanguageCode;
  unitSystem: UnitSystem;
  vehicles: Vehicle[];
  activeVehicle: Vehicle | null;
  items: MaintenanceItem[];
  allVehicleLogs: MaintenanceLog[];
  onSelectVehicle: (id: string) => void;
  onOpenAddTour: () => void;
  onOpenEditTour: (log: MaintenanceLog) => void;
  onDeleteTour: (logId: string) => void;
}

const PERIOD_OPTIONS: Array<{ id: HistoryPeriod; key: string }> = [
  { id: 'all', key: 'history.periodAll' },
  { id: '1m', key: 'history.period1m' },
  { id: '3m', key: 'history.period3m' },
  { id: '6m', key: 'history.period6m' },
  { id: '12m', key: 'history.period12m' },
];

/**
 * T-01 & P-07: Dedicated Tours tab logically separated from `maintenanceLogs` (schema v1 unchanged).
 */
export const TourScreen: React.FC<TourScreenProps> = ({
  lang,
  unitSystem,
  vehicles,
  activeVehicle,
  items,
  allVehicleLogs,
  onSelectVehicle,
  onOpenAddTour,
  onOpenEditTour,
  onDeleteTour,
}) => {
  const unitLabels = getUnitLabels(unitSystem);
  const [period, setPeriod] = useState<HistoryPeriod>('all');
  const [searchInput, setSearchInput] = useState('');
  const debouncedQuery = useDebouncedValue(searchInput, 150);

  const filtered = useMemo(
    () =>
      filterAndGroupTourLogs(allVehicleLogs, {
        period,
        query: debouncedQuery,
      }),
    [allVehicleLogs, period, debouncedQuery],
  );

  if (!activeVehicle) {
    return (
      <div className="card" style={{ textAlign: 'center', color: 'var(--md-text-secondary)', padding: 24 }}>
        {translate(lang, 'tour.noVehicle')}
      </div>
    );
  }

  return (
    <>
      {vehicles.length > 0 && (
        <div className="pill-scroll" data-testid="tour-vehicle-switcher">
          {vehicles.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`vehicle-pill ${v.id === activeVehicle.id ? 'active' : ''}`}
              onClick={() => onSelectVehicle(v.id)}
            >
              {v.type === 'bike' ? <Bike size={15} /> : <Car size={15} />}
              <span>{v.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* Top Primary CTA & Summary */}
      <div className="card" data-testid="tour-summary-card">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 className="section-title">
              <Route size={17} color="var(--md-cyan)" />
              {translate(lang, 'tour.title')}
            </h3>
            {filtered.isFiltered && (
              <span className="chip amber" data-testid="tour-filtered-badge">
                {translate(lang, 'history.filteredBadge', { count: filtered.count })}
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onOpenAddTour}
            id="tour-tab-add-btn"
            data-testid="tour-tab-add-btn"
          >
            <Plus size={16} />
            {translate(lang, 'tour.addBtn')}
          </button>
        </div>

        <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <div className="kpi-tile">
            <div className="kpi-label">{translate(lang, 'tour.totalCount')}</div>
            <div className="kpi-value mono" data-testid="tour-total-count">
              {filtered.count}
            </div>
          </div>
          <div className="kpi-tile">
            <div className="kpi-label">{translate(lang, 'tour.totalDistance')}</div>
            <div className="kpi-value mono" data-testid="tour-total-distance">
              {formatDisplayDistance(filtered.totalTripKm, unitSystem)} {unitLabels.dist}
            </div>
          </div>
        </div>
      </div>

      {/* P-07 Search & Period Filter Bar (360px safe single-line horizontal scroll) */}
      <div className="card" data-testid="tour-list-card">
        <div className="history-filter-bar" style={{ marginBottom: 14 }}>
          <div className="search-input-wrap">
            <Search size={15} className="search-input-icon" />
            <input
              type="search"
              className="input search-input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={translate(lang, 'history.searchPlaceholderTour')}
              data-testid="tour-search-input"
            />
            {searchInput && (
              <button
                type="button"
                className="search-clear-btn"
                aria-label={translate(lang, 'history.resetFilters')}
                onClick={() => setSearchInput('')}
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="filter-scroll-row" data-testid="tour-period-filters">
            {PERIOD_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`filter-chip ${period === p.id ? 'active' : ''}`}
                data-testid={`tour-period-${p.id}`}
                onClick={() => setPeriod(p.id)}
              >
                {translate(lang, p.key)}
              </button>
            ))}
            {filtered.isFiltered && (
              <button
                type="button"
                className="filter-chip"
                onClick={() => {
                  setPeriod('all');
                  setSearchInput('');
                }}
              >
                {translate(lang, 'history.resetFilters')}
              </button>
            )}
          </div>
        </div>

        {filtered.groups.length === 0 ? (
          <p
            style={{
              margin: 0,
              fontSize: 13.5,
              color: 'var(--md-text-secondary)',
              textAlign: 'center',
              padding: '18px 8px',
            }}
            data-testid="tour-empty-state"
          >
            {filtered.isFiltered
              ? translate(lang, 'history.noMatches')
              : translate(lang, 'tour.empty')}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="tour-log-list">
            {filtered.groups.map((group) => (
              <div key={group.yearMonth} className="month-group" data-testid={`tour-group-${group.yearMonth}`}>
                <div className="month-group-header">
                  <span>{formatYearMonthHeader(group.yearMonth, lang)}</span>
                  <span className="mono">{group.logs.length}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {group.logs.map((log) => {
                    const localizedTitle = resolveMaintenanceLogName(log, items, lang);
                    return (
                      <div
                        key={log.id}
                        data-testid={`tour-row-${log.id}`}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          paddingBottom: 12,
                          borderBottom: '1px solid var(--md-divider)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 14.5, fontWeight: 700 }}>{localizedTitle}</span>
                            {log.tripDistanceKm && log.tripDistanceKm > 0 && (
                              <span className="chip cyan mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <Route size={11} />+{formatDisplayDistance(log.tripDistanceKm, unitSystem)} {unitLabels.dist}
                              </span>
                            )}
                          </div>
                          <div className="mono nowrap" style={{ fontSize: 12, color: 'var(--md-text-secondary)', marginTop: 2 }}>
                            {log.replacedDate} · {formatDisplayDistance(log.replacedKm, unitSystem)} {unitLabels.dist}
                          </div>
                          {log.memo && (
                            <div style={{ fontSize: 13, color: 'var(--md-text-primary)', marginTop: 4 }}>
                              {log.memo}
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => onOpenEditTour(log)}
                            aria-label={translate(lang, 'common.edit')}
                            data-testid={`edit-tour-${log.id}`}
                          >
                            <Edit3 size={15} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => onDeleteTour(log.id)}
                            aria-label={translate(lang, 'common.delete')}
                            data-testid={`delete-tour-${log.id}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
};
