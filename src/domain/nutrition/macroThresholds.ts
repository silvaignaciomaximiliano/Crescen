/**
 * Macro adherence classification — configurable ranges.
 *
 * Replaces the old fixed PROT_IN_GOAL_PCT = 80 with per-user configurable
 * min/max ranges for protein and carbohydrates.
 *
 * ═══════════════════════════════════════════════════════════════════════
 * ASYMMETRY BETWEEN PROTEIN AND CARBOHYDRATES (intentional):
 *
 * PROTEIN:
 *   - range_max does NOT invalidate compliance.
 *   - Exceeding protein max is not a nutritional problem.
 *   - A user eating 200g with a goal of 150g IS in compliance.
 *   - The max is purely visual: shows a distinct state ("Por encima")
 *     without coloring the day as failed.
 *
 * CARBOHYDRATES:
 *   - range_max DOES invalidate compliance.
 *   - Exceeding carb max means the plan was not followed (e.g., keto).
 *   - A user eating 300g with a max of 150% of 100g goal IS out of range.
 *   - Same behavior as caloric balance: outside range = non-compliant.
 *
 * This asymmetry reflects nutritional reality: excess protein is benign
 * (muscle synthesis, satiety), excess carbs breaks specific dietary plans.
 * The nutritionist can adjust both ranges per patient, including protein max,
 * even though it doesn't affect compliance calculation.
 * ═══════════════════════════════════════════════════════════════════════
 *
 * PERIOD EVALUATION:
 *   A period (week/month) is "cumplida" if >= MACRO_PERIOD_GOAL_PCT of its
 *   evaluable days met the goal.
 */

// ─── Defaults ────────────────────────────────────────────────────────────────

/** Default protein range for NEW users (onboarding after this change) */
export const DEFAULT_PROT_RANGE_MIN = 90;
export const DEFAULT_PROT_RANGE_MAX = 100;

/** Default carb range for NEW users */
export const DEFAULT_CARB_RANGE_MIN = 90;
export const DEFAULT_CARB_RANGE_MAX = 100;

/** Legacy fallback for closed days without stored ranges (pre-migration) */
export const LEGACY_PROT_IN_GOAL_PCT = 80;

/** Below this percentage → "Muy bajo" (red), regardless of range_min */
export const MACRO_CRITICAL_LOW_PCT = 50;

/** Proportion of days meeting goal for a period to be "cumplida" */
export const MACRO_PERIOD_GOAL_PCT = 70;

// ─── Classification ──────────────────────────────────────────────────────────

export type MacroStatus = 'in_goal' | 'above' | 'low' | 'critical_low';

export interface MacroClassification {
  status: MacroStatus;
  label: string;        // "En objetivo" | "Por encima" | "Bajo" | "Muy bajo"
  inCompliance: boolean; // Whether this day counts as "goal met" for period evaluation
}

/**
 * Classify protein adherence for a single day.
 *
 * PROTEIN RULE: max does NOT invalidate. Above max is still compliant.
 */
export function classifyProtein(pct: number, rangeMin: number, rangeMax: number): MacroClassification {
  // Guard: NaN/non-finite pct or invalid ranges → treat as no usable data
  if (!isFinite(pct) || !isFinite(rangeMin) || !isFinite(rangeMax)) {
    return { status: 'critical_low', label: 'Sin dato', inCompliance: false };
  }
  if (pct >= rangeMin) {
    // In goal or above — both count as compliant for protein
    const isAbove = pct > rangeMax;
    return {
      status: isAbove ? 'above' : 'in_goal',
      label: isAbove ? 'Por encima' : 'En objetivo',
      inCompliance: true, // ← KEY: protein max never invalidates
    };
  }
  if (pct >= MACRO_CRITICAL_LOW_PCT) {
    return { status: 'low', label: 'Bajo', inCompliance: false };
  }
  return { status: 'critical_low', label: 'Muy bajo', inCompliance: false };
}

/**
 * Classify carbohydrate adherence for a single day.
 *
 * CARB RULE: max DOES invalidate. Outside range = non-compliant.
 */
export function classifyCarbs(pct: number, rangeMin: number, rangeMax: number): MacroClassification {
  // Guard: NaN/non-finite pct or invalid ranges → treat as no usable data
  if (!isFinite(pct) || !isFinite(rangeMin) || !isFinite(rangeMax)) {
    return { status: 'critical_low', label: 'Sin dato', inCompliance: false };
  }
  if (pct >= rangeMin && pct <= rangeMax) {
    return { status: 'in_goal', label: 'En objetivo', inCompliance: true };
  }
  if (pct > rangeMax) {
    return { status: 'above', label: 'Por encima', inCompliance: false }; // ← KEY: carb max invalidates
  }
  if (pct >= MACRO_CRITICAL_LOW_PCT) {
    return { status: 'low', label: 'Bajo', inCompliance: false };
  }
  return { status: 'critical_low', label: 'Muy bajo', inCompliance: false };
}

/**
 * Get the display color for a macro classification.
 */
export function macroStatusColor(status: MacroStatus, colors: { ok: string; warn: string; alert: string; textMuted: string }): string {
  switch (status) {
    case 'in_goal': return colors.ok;
    case 'above': return colors.textMuted; // Neutral for protein, warn for carbs (caller decides)
    case 'low': return colors.warn;
    case 'critical_low': return colors.alert;
  }
}
