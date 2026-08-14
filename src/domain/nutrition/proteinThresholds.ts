/**
 * Protein adherence thresholds — single source of truth.
 *
 * Used to classify whether a day's protein intake met the goal.
 * Consumed by: ProgresoScreen (gauge, groups, daily), HoyScreen (card label/color).
 *
 * Current logic: percentage = (protIngested / protGoal) * 100
 *   >= PROT_IN_GOAL_PCT  → "En objetivo" (green)
 *   >= PROT_LOW_PCT      → "Bajo" (amber)
 *   < PROT_LOW_PCT       → "Muy bajo" (red)
 *
 * TODO (backlog): make configurable per patient via prot_goal_pct_min in
 * nutri_patients + daily_energy_summaries. Default stays at 80.
 */

/** Minimum percentage of protein goal to be considered "in goal" */
export const PROT_IN_GOAL_PCT = 80;

/** Percentage below which protein is "very low" (below this = red) */
export const PROT_LOW_PCT = 50;

/** Minimum proportion of days in protein goal for a period to be "cumplida" */
export const PROT_PERIOD_GOAL_PCT = 70;
