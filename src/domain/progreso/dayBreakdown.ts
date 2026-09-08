/**
 * Fine-grained per-day classification for the Progreso breakdown.
 *
 * The month cards used to collapse each day into goal | out | nodata. This module
 * exposes the FINER categories the domain classifiers already produce, without
 * inventing thresholds:
 *
 * - Calories: derived RELATIVE TO THE DAY'S GOAL (deficit/manten/super), using the
 *   day's own snapshot ranges. "En objetivo" is the zone that matches the goal;
 *   the others become por encima / bajo / muy bajo relative to it. Plus a distinct
 *   'gasto parcial' (partial wearable data) and 'sin registro' (no food logged).
 * - Protein / Carbs: the 4 macro states (in_goal / above / low / critical_low),
 *   respecting the protein asymmetry — "above" is COMPLIANT for protein.
 *
 * CRITICAL (point a): calorie/macro classification uses the DAY'S snapshot goal and
 * ranges, never the current profile. That is why closed days store their own goal.
 * The caller passes the per-day snapshot values already resolved.
 */
import { classifyEnergyBalance, type UserRanges, type BalanceZone } from '../energyBalance/classifyEnergyBalance';
import { classifyProtein, classifyCarbs } from '../nutrition/macroThresholds';

// ─── Calories ────────────────────────────────────────────────────────────────

/**
 * Categories shown in the calorie breakdown, RELATIVE to the day's goal.
 * - in_goal:      the zone equals the goal (deficit for a deficit day, etc.)
 * - above:        ate more than the goal zone (toward surplus)
 * - below:        ate less than the goal zone
 * - critical_low: below_range zone AND that isn't the goal ("Déficit agresivo")
 * - partial:      wearable expenditure incomplete → balance unreliable (out of denom)
 * - nodata:       no food logged / no expenditure
 */
export type CalCategory = 'in_goal' | 'above' | 'below' | 'critical_low' | 'partial' | 'nodata';

export interface CalDayInput {
  kcalIng: number | null;
  kcalBurned: number | null;
  goal: string;                 // day snapshot: 'deficit' | 'manten' | 'super'
  ranges: UserRanges | null;    // day snapshot ranges
  completeness?: string | null; // 'partial_no_basal' | 'partial_no_active' | ...
}

/** Order zones from lowest intake to highest, to compare against the goal zone. */
const ZONE_ORDER: BalanceZone[] = ['below_range', 'deficit', 'maintenance', 'surplus'];

/** Which zone is "in goal" for a given goal string. */
function goalZone(goal: string): BalanceZone {
  if (goal === 'super') return 'surplus';
  if (goal === 'manten') return 'maintenance';
  return 'deficit';
}

export function classifyCalDay(d: CalDayInput): CalCategory {
  if (d.kcalIng == null) return 'nodata';
  if (d.kcalBurned == null || d.kcalBurned <= 0) return 'nodata';
  // Partial expenditure → its own category, kept OUT of the adherence denominator.
  if (d.completeness === 'partial_no_basal' || d.completeness === 'partial_no_active') return 'partial';
  if (!d.ranges) return 'nodata';

  const pct = (d.kcalIng / d.kcalBurned) * 100;
  const { zone } = classifyEnergyBalance(pct, d.ranges);
  const target = goalZone(d.goal);
  if (zone === target) return 'in_goal';

  // Relative to the goal: lower index = ate less, higher = ate more.
  const zi = ZONE_ORDER.indexOf(zone);
  const ti = ZONE_ORDER.indexOf(target);
  if (zi < ti) {
    // Below the goal zone. The extreme low zone ('below_range') is "muy bajo",
    // but only when it isn't itself the goal (already handled above).
    return zone === 'below_range' ? 'critical_low' : 'below';
  }
  return 'above';
}

/**
 * ABSOLUTE zone for the calorie display (point 1 of the Progreso rework).
 *
 * classifyCalDay returns the RELATIVE-to-goal category that drives the adherence %.
 * For the *labels* the user wants the real zones from classifyEnergyBalance
 * (Déficit agresivo / Déficit / Mantención / Superávit), so a surplus day reads
 * "Superávit" even when the goal was deficit. This is display-only: it does NOT
 * feed the %. 'partial'/'nodata' pass through unchanged.
 */
export type CalZone = BalanceZone | 'partial' | 'nodata';

export function classifyCalZone(d: CalDayInput): CalZone {
  if (d.kcalIng == null) return 'nodata';
  if (d.kcalBurned == null || d.kcalBurned <= 0) return 'nodata';
  if (d.completeness === 'partial_no_basal' || d.completeness === 'partial_no_active') return 'partial';
  if (!d.ranges) return 'nodata';
  const pct = (d.kcalIng / d.kcalBurned) * 100;
  return classifyEnergyBalance(pct, d.ranges).zone;
}

// ─── Macros ──────────────────────────────────────────────────────────────────

/** Macro categories; 'nodata' distinguishes no-food from no-macro upstream. */
export type MacroCategory = 'in_goal' | 'above' | 'low' | 'critical_low' | 'nodata';

export interface MacroDayInput {
  value: number | null;   // grams ingested of the macro
  goalG: number | null;   // day snapshot goal in grams
  rangeMin: number | null;
  rangeMax: number | null;
}

function classifyMacroDay(
  d: MacroDayInput,
  classifier: typeof classifyProtein,
): MacroCategory {
  if (d.value == null) return 'nodata';
  if (d.goalG == null || d.goalG <= 0) return 'nodata';
  const pct = Math.round((d.value / d.goalG) * 100);
  const cls = classifier(pct, d.rangeMin ?? NaN, d.rangeMax ?? NaN);
  if (!cls) return 'nodata';
  return cls.status; // 'in_goal' | 'above' | 'low' | 'critical_low'
}

export const classifyProtDay = (d: MacroDayInput): MacroCategory => classifyMacroDay(d, classifyProtein);
export const classifyCarbDay = (d: MacroDayInput): MacroCategory => classifyMacroDay(d, classifyCarbs);

// ─── Breakdown aggregation ─────────────────────────────────────────────────────

export interface CalBreakdown {
  inGoal: number; above: number; below: number; criticalLow: number;
  partial: number; noData: number;
  denom: number;  // inGoal + above + below + criticalLow (days with reliable data)
  pct: number;    // inGoal / denom * 100
  // ── Absolute-zone counts (display only, point 1). Independent of pct/denom. ──
  zoneAggressive: number; // below_range → "Déficit agresivo"
  zoneDeficit: number;    // deficit     → "Déficit"
  zoneManten: number;     // maintenance → "Mantención"
  zoneSuper: number;      // surplus     → "Superávit"
  goalZone: BalanceZone;  // which absolute zone is the user's objective (for the footnote)
}

export function computeCalBreakdown(days: CalDayInput[]): CalBreakdown {
  let inGoal = 0, above = 0, below = 0, criticalLow = 0, partial = 0, noData = 0;
  let zoneAggressive = 0, zoneDeficit = 0, zoneManten = 0, zoneSuper = 0;
  // Goal zone for the footnote. All days in a month share the same snapshot goal
  // in practice; if a month spans a goal change, the last day's goal wins (matches
  // how the card header reads "today's" objective). Falls back to 'deficit'.
  let goalZoneResolved: BalanceZone = 'deficit';
  for (const d of days) {
    // Relative category → drives the % (unchanged).
    switch (classifyCalDay(d)) {
      case 'in_goal': inGoal++; break;
      case 'above': above++; break;
      case 'below': below++; break;
      case 'critical_low': criticalLow++; break;
      case 'partial': partial++; break;      // OUT of denominator, own line
      case 'nodata': noData++; break;
    }
    // Absolute zone → drives the labels (display only).
    switch (classifyCalZone(d)) {
      case 'below_range': zoneAggressive++; break;
      case 'deficit': zoneDeficit++; break;
      case 'maintenance': zoneManten++; break;
      case 'surplus': zoneSuper++; break;
      // 'partial'/'nodata' already counted above; not a real zone.
    }
    if (d.kcalIng != null && d.kcalBurned != null && d.kcalBurned > 0 && d.ranges) {
      goalZoneResolved = goalZone(d.goal);
    }
  }
  const denom = inGoal + above + below + criticalLow;
  const pct = denom > 0 ? Math.round((inGoal / denom) * 100) : 0;
  return {
    inGoal, above, below, criticalLow, partial, noData, denom, pct,
    zoneAggressive, zoneDeficit, zoneManten, zoneSuper, goalZone: goalZoneResolved,
  };
}

export interface MacroBreakdown {
  inGoal: number; above: number; low: number; criticalLow: number; noData: number;
  denom: number;  // days with data
  pct: number;    // compliant / denom * 100
  /** true → 'above' counts as compliant (protein); false → 'above' invalidates (carbs) */
  aboveIsCompliant: boolean;
}

/**
 * @param aboveIsCompliant  protein: true (above still meets goal); carbs: false.
 */
export function computeMacroBreakdown(days: MacroDayInput[], classify: (d: MacroDayInput) => MacroCategory, aboveIsCompliant: boolean): MacroBreakdown {
  let inGoal = 0, above = 0, low = 0, criticalLow = 0, noData = 0;
  for (const d of days) {
    switch (classify(d)) {
      case 'in_goal': inGoal++; break;
      case 'above': above++; break;
      case 'low': low++; break;
      case 'critical_low': criticalLow++; break;
      case 'nodata': noData++; break;
    }
  }
  const denom = inGoal + above + low + criticalLow;
  // Compliant days: in_goal always; above only when the macro treats it as compliant.
  const compliant = inGoal + (aboveIsCompliant ? above : 0);
  const pct = denom > 0 ? Math.round((compliant / denom) * 100) : 0;
  return { inGoal, above, low, criticalLow, noData, denom, pct, aboveIsCompliant };
}
