import type { UnitSystem } from '../types/models';

export const KM_PER_MILE = 1.609344;
export const L_PER_US_GALLON = 3.785411784;
export const MPG_PER_KML = L_PER_US_GALLON / KM_PER_MILE; // ~2.3521458

export interface UnitLabels {
  dist: 'km' | 'mi';
  vol: 'L' | 'gal';
  econ: 'km/L' | 'MPG';
}

export function getUnitLabels(unit: UnitSystem = 'metric'): UnitLabels {
  if (unit === 'imperial') {
    return { dist: 'mi', vol: 'gal', econ: 'MPG' };
  }
  return { dist: 'km', vol: 'L', econ: 'km/L' };
}

/** Convert canonical stored km -> display unit (km or mi). Identity for metric. */
export function toDisplayDistance(km: number, unit: UnitSystem = 'metric'): number {
  if (unit === 'imperial') {
    return Math.round((km / KM_PER_MILE) * 10) / 10;
  }
  return km;
}

/** Convert user-entered display distance (km or mi) -> canonical stored km. */
export function fromDisplayDistance(value: number, unit: UnitSystem = 'metric'): number {
  if (unit === 'imperial') {
    return Math.round(value * KM_PER_MILE * 100) / 100;
  }
  return value;
}

/** Convert canonical stored liters -> display volume (L or gal). */
export function toDisplayVolume(liters: number, unit: UnitSystem = 'metric'): number {
  if (unit === 'imperial') {
    return Math.round((liters / L_PER_US_GALLON) * 100) / 100;
  }
  return liters;
}

/** Convert user-entered display volume (L or gal) -> canonical stored liters. */
export function fromDisplayVolume(value: number, unit: UnitSystem = 'metric'): number {
  if (unit === 'imperial') {
    return Math.round(value * L_PER_US_GALLON * 1000) / 1000;
  }
  return value;
}

/** Convert canonical km/L -> display economy (km/L or US MPG). */
export function toDisplayEconomy(kmPerL: number, unit: UnitSystem = 'metric'): number {
  if (unit === 'imperial') {
    return Math.round(kmPerL * MPG_PER_KML * 100) / 100;
  }
  return kmPerL;
}

/** Convert canonical price/L -> display price/unit (price/L or price/gal). */
export function toDisplayUnitPrice(pricePerL: number, unit: UnitSystem = 'metric'): number {
  if (unit === 'imperial') {
    return Math.round(pricePerL * L_PER_US_GALLON * 100) / 100;
  }
  return pricePerL;
}

/** Convert user-entered display price/unit -> canonical price/L. */
export function fromDisplayUnitPrice(pricePerDisplayVol: number, unit: UnitSystem = 'metric'): number {
  if (unit === 'imperial') {
    return Math.round((pricePerDisplayVol / L_PER_US_GALLON) * 1000) / 1000;
  }
  return pricePerDisplayVol;
}

/** Format canonical km as rounded display distance string (e.g. "4,000"). */
export function formatDisplayDistance(km: number, unit: UnitSystem = 'metric'): string {
  return Math.round(toDisplayDistance(km, unit)).toLocaleString('en-US');
}
