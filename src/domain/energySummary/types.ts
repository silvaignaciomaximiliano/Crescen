/**
 * Domain types for daily energy summaries.
 * These model the daily_energy_summaries table and the activeDay abstraction.
 */

/** Provider-agnostic representation of a measurement day */
export interface ActiveDay {
  /** Start of the measurement window (absolute moment) */
  windowStart: Date;
  /** End of window — null only for active Whoop cycle */
  windowEnd: Date | null;
  /** Whether this day is frozen (immutable) */
  isClosed: boolean;
  /** Provider that generated this day */
  provider: 'whoop' | 'apple' | 'health_connect' | 'manual';
  /** Calendar date for queries, derived deterministically from windowStart */
  derivedDate: string; // YYYY-MM-DD
}

/** Full summary record (TypeScript domain model) */
export interface DailyEnergySummary extends ActiveDay {
  id: string;
  userId: string;
  kcalBurned: number | null;
  kcalIngested: number | null;
  protIngested: number | null;
  carbIngested: number | null;
  protGoal: number | null;
  carbGoal: number | null;
  protRangeMin: number | null;
  protRangeMax: number | null;
  carbRangeMin: number | null;
  carbRangeMax: number | null;
  goal: 'deficit' | 'manten' | 'super';
  balanceMin: number;
  balanceMax: number;
  caloricTarget: number | null;
  /** Calorie data completeness at the time of write/close.
   * 'complete' = total OR active+bmr available.
   * 'partial_no_basal' = only active calories, no BMR → underestimates ~60%.
   * 'partial_no_active' = only BMR, no active → underestimates activity.
   * null = unknown (legacy rows). */
  caloriesCompleteness: string | null;
  closedAt: Date | null;
  origin: 'live' | 'backfill';
  createdAt: Date;
  updatedAt: Date;
}

/** Row shape from Supabase (snake_case, strings for dates) */
export interface DailyEnergySummaryRow {
  id: string;
  user_id: string;
  provider: string;
  window_start: string;
  window_end: string | null;
  derived_date: string;
  kcal_burned: number | null;
  kcal_ingested: number | null;
  prot_ingested: number | null;
  carb_ingested: number | null;
  prot_goal: number | null;
  carb_goal: number | null;
  prot_range_min: number | null;
  prot_range_max: number | null;
  carb_range_min: number | null;
  carb_range_max: number | null;
  goal: string;
  balance_min: number;
  balance_max: number;
  caloric_target: number | null;
  calories_completeness: string | null;
  is_closed: boolean;
  closed_at: string | null;
  origin: string;
  created_at: string;
  updated_at: string;
}

/** Convert a Supabase row to the domain model */
export function rowToSummary(row: DailyEnergySummaryRow): DailyEnergySummary {
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider as ActiveDay['provider'],
    windowStart: new Date(row.window_start),
    windowEnd: row.window_end ? new Date(row.window_end) : null,
    derivedDate: row.derived_date,
    isClosed: row.is_closed,
    kcalBurned: row.kcal_burned,
    kcalIngested: row.kcal_ingested,
    protIngested: row.prot_ingested,
    carbIngested: row.carb_ingested,
    protGoal: row.prot_goal,
    carbGoal: row.carb_goal,
    protRangeMin: row.prot_range_min,
    protRangeMax: row.prot_range_max,
    carbRangeMin: row.carb_range_min,
    carbRangeMax: row.carb_range_max,
    goal: row.goal as DailyEnergySummary['goal'],
    balanceMin: row.balance_min,
    balanceMax: row.balance_max,
    caloricTarget: row.caloric_target,
    caloriesCompleteness: row.calories_completeness,
    closedAt: row.closed_at ? new Date(row.closed_at) : null,
    origin: row.origin as DailyEnergySummary['origin'],
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}
