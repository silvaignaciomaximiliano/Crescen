/**
 * Single source of truth for energy balance classification.
 *
 * Rules:
 * - Round percentOfTarget to integer ONCE (Math.round) → displayPercent
 * - Classify displayPercent using inclusive boundaries:
 *     p <  deficitMin                    → 'below_range'
 *     deficitMin <= p <= deficitMax      → 'deficit'
 *     deficitMax <  p <= maintenanceMax  → 'maintenance'
 *     p >  maintenanceMax                → 'surplus'
 * - No value can fall in two zones (no overlapping boundaries)
 * - deficitMax boundary belongs to 'deficit' (user wrote it as their max)
 * - deficitMax + 1 is the first maintenance value
 */

export type BalanceZone = 'below_range' | 'deficit' | 'maintenance' | 'surplus';

export interface UserRanges {
  deficitMin: number;      // e.g. 70 — lower bound of acceptable deficit
  deficitMax: number;      // e.g. 90 — upper bound of deficit (also lower bound display)
  maintenanceMax: number;  // e.g. 110 — upper bound of maintenance
}

/**
 * Preset ranges derived from the user's chosen goal.
 * Single source of truth — used in onboarding write, ConfigScreen defaults, and tests.
 * Must match ConfigScreen.tsx onChange presets exactly.
 */
export const RANGE_PRESETS_BY_GOAL: Record<'deficit' | 'manten' | 'super', UserRanges> = {
  deficit: { deficitMin: 70,  deficitMax: 90,  maintenanceMax: 110 },
  manten:  { deficitMin: 90,  deficitMax: 110, maintenanceMax: 130 },
  super:   { deficitMin: 110, deficitMax: 130, maintenanceMax: 150 },
};

export interface BalanceResult {
  zone: BalanceZone;
  label: string;           // Human-readable, in Spanish
  displayPercent: number;  // Rounded integer — SAME value used for classification
  isValid: boolean;        // false when input was NaN/Infinity (no usable data)
}

/**
 * Classify a raw percentage value against user-configured ranges.
 *
 * @param percentOfTarget  Raw ratio: (kcalIngested / kcalBurned) * 100
 * @param ranges           User's configured thresholds
 */
export function classifyEnergyBalance(
  percentOfTarget: number,
  ranges: UserRanges,
): BalanceResult {
  const { deficitMin, deficitMax, maintenanceMax } = ranges;
  // Guard: NaN, Infinity, or non-finite input → below_range (no usable data)
  if (!isFinite(percentOfTarget)) {
    return { zone: 'below_range', label: ZONE_LABELS.below_range, displayPercent: 0, isValid: false };
  }
  // Single rounding point — displayPercent is what the user sees AND what we classify
  const p = Math.round(percentOfTarget);

  let zone: BalanceZone;
  if (p < deficitMin) {
    zone = 'below_range';
  } else if (p <= deficitMax) {
    zone = 'deficit';
  } else if (p <= maintenanceMax) {
    zone = 'maintenance';
  } else {
    zone = 'surplus';
  }

  const label = ZONE_LABELS[zone];

  return { zone, label, displayPercent: p, isValid: true };
}

export const ZONE_LABELS: Record<BalanceZone, string> = {
  below_range: 'Déficit agresivo',
  deficit: 'Déficit',
  maintenance: 'Mantención',
  surplus: 'Superávit',
};

/**
 * Derive range copy from the same thresholds — no hardcoded strings.
 * Maintenance starts at deficitMax + 1 so no value is shared.
 *
 * Example with 70/90/110:
 *   deficit:     "70 a 90"
 *   maintenance: "91 a 110"
 *   surplus:     "sobre 110"
 */
export function getRangeCopy(ranges: UserRanges): {
  deficit: string;
  maintenance: string;
  surplus: string;
} {
  const { deficitMin, deficitMax, maintenanceMax } = ranges;
  return {
    deficit: `${deficitMin} a ${deficitMax}`,
    maintenance: `${deficitMax + 1} a ${maintenanceMax}`,
    surplus: `sobre ${maintenanceMax}`,
  };
}

/**
 * Parse UserRanges from profile strings with validation.
 * Returns null if profile data is missing or invalid.
 * No silent defaults — callers must handle null.
 */
export function parseUserRanges(
  balanceMin: string | undefined,
  balanceMax: string | undefined,
  maintenanceMaxStr?: string | undefined,
): UserRanges | null {
  const deficitMin = balanceMin != null ? parseInt(balanceMin, 10) : NaN;
  const deficitMax = balanceMax != null ? parseInt(balanceMax, 10) : NaN;

  if (isNaN(deficitMin) || isNaN(deficitMax)) return null;

  // maintenanceMax: if not stored separately, derive from the goal presets.
  // The current data model stores only balanceMin/balanceMax (the deficit range).
  // For goal=deficit: deficitMin=70, deficitMax=90 → maintenanceMax=110 (deficitMax+20 preset)
  // For goal=manten:  deficitMin=90, deficitMax=110 → treat as maintenance range
  // We store maintenanceMax as a fixed offset for now; when the model is extended
  // to store it explicitly, pass it via maintenanceMaxStr.
  let maintenanceMax: number;
  if (maintenanceMaxStr != null) {
    maintenanceMax = parseInt(maintenanceMaxStr, 10);
    if (isNaN(maintenanceMax)) return null;
  } else {
    // Derive: maintenanceMax = deficitMax + 20 (matches the preset: 70/90 → 90/110)
    maintenanceMax = deficitMax + 20;
  }

  if (deficitMin >= deficitMax || deficitMax >= maintenanceMax) return null;

  return { deficitMin, deficitMax, maintenanceMax };
}
