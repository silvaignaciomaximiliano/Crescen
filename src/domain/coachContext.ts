/**
 * coachContext — pure builders for the AI Coach's context string.
 *
 * The Coach sends a SINGLE context string (injected once into the system prompt server-side)
 * describing the user's real data. This module builds that string from already-loaded data,
 * kept pure so it's unit-testable and platform-agnostic (web/iOS/Android use the same code).
 *
 * PRINCIPLES:
 * - History aggregates use ONLY closed days. A day in progress is half-formed and would skew
 *   averages/adherence (same rule as ProgresoScreen: `closedMonthDays`). The current day is
 *   sent separately as the live snapshot.
 * - Trends over raw dumps: we send averages + adherence counts + a body-composition delta,
 *   never day-by-day or meal-by-meal (cost + noise).
 * - PRIVACY: this builder receives only nutrition/health values. It must NEVER be passed
 *   tokens, internal ids, or other users' data — callers pass plain numbers/strings only.
 */

/** A closed daily summary row, already mapped to plain numbers. */
export interface CoachDay {
  isClosed: boolean;
  kcalIngested: number | null;
  kcalBurned: number | null;
  protIngested: number | null;
  carbIngested: number | null;
  protGoal: number | null;
  balancePct?: number | null; // ingested/burned * 100, if computable
}

/** One body-composition measurement (plain values). */
export interface CoachBodyComp {
  date: string;
  weight: number | null;
  fatPct: number | null;
  muscleKg: number | null;
  skeletalKg: number | null;
  waterPct: number | null;
  proteinKg: number | null;
}

export interface PeriodSummary {
  days: number;              // count of closed days with data used
  avgIngested: number | null;
  avgBurned: number | null;
  avgBalance: number | null; // avg (ingested - burned)
  avgProt: number | null;
  avgCarb: number | null;
  protInGoalDays: number | null; // days protein met goal (>= goal)
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((s, n) => s + n, 0) / nums.length);
}

/**
 * Summarize CLOSED days within the last `windowDays` (relative to the most recent day in the
 * list). Ignores the current (open) day. Only counts days that have both ingested and burned
 * for balance-related averages; protein/carb averages count days with that value present.
 */
export function summarizeClosedDays(days: CoachDay[], windowDays: number): PeriodSummary {
  const closed = days.filter(d => d.isClosed);
  // Take the most recent `windowDays` closed entries (list may be unordered; caller passes
  // chronologically-bounded data, but we cap defensively).
  const window = closed.slice(-windowDays);

  const ingested = window.map(d => d.kcalIngested).filter((n): n is number => n != null);
  const burned = window.map(d => d.kcalBurned).filter((n): n is number => n != null);
  const balances = window
    .filter(d => d.kcalIngested != null && d.kcalBurned != null)
    .map(d => (d.kcalIngested as number) - (d.kcalBurned as number));
  const prot = window.map(d => d.protIngested).filter((n): n is number => n != null);
  const carb = window.map(d => d.carbIngested).filter((n): n is number => n != null);
  const protInGoal = window.filter(d => d.protGoal != null && d.protGoal > 0 && d.protIngested != null && (d.protIngested as number) >= (d.protGoal as number)).length;

  return {
    days: window.length,
    avgIngested: avg(ingested),
    avgBurned: avg(burned),
    avgBalance: avg(balances),
    avgProt: avg(prot),
    avgCarb: avg(carb),
    protInGoalDays: window.length > 0 ? protInGoal : null,
  };
}

/** Format a signed delta with unit, e.g. +1.2 kg / -0.8 %. Returns '' if not computable. */
function delta(curr: number | null, prev: number | null, unit: string): string {
  if (curr == null || prev == null) return '';
  const d = Math.round((curr - prev) * 10) / 10;
  const sign = d > 0 ? '+' : '';
  return `${sign}${d}${unit}`;
}

/**
 * Build the body-composition line: latest measurement + trend vs the previous one (what the
 * Progreso screen shows). `latest` and `previous` are the two most recent measurements
 * (previous may be undefined if there's only one).
 */
export function buildBodyCompLine(latest?: CoachBodyComp, previous?: CoachBodyComp): string | null {
  if (!latest) return null;
  const parts: string[] = [];
  if (latest.weight != null) parts.push(`peso ${latest.weight}kg${previous ? ` (${delta(latest.weight, previous.weight, 'kg')})` : ''}`.replace(' ()', ''));
  if (latest.fatPct != null) parts.push(`grasa ${latest.fatPct}%${previous ? ` (${delta(latest.fatPct, previous.fatPct, '%')})` : ''}`.replace(' ()', ''));
  if (latest.muscleKg != null) parts.push(`músculo ${latest.muscleKg}kg${previous ? ` (${delta(latest.muscleKg, previous.muscleKg, 'kg')})` : ''}`.replace(' ()', ''));
  if (latest.skeletalKg != null) parts.push(`músculo esquelético ${latest.skeletalKg}kg`);
  if (latest.proteinKg != null) parts.push(`proteína ${latest.proteinKg}kg`);
  if (latest.waterPct != null) parts.push(`agua ${latest.waterPct}%`);
  if (parts.length === 0) return null;
  const trendNote = previous ? ` — tendencia vs medición del ${previous.date}` : ' — primera medición, sin tendencia';
  return `Composición corporal (${latest.date}): ${parts.join(', ')}${trendNote}`;
}

function periodLine(label: string, s: PeriodSummary): string | null {
  if (s.days === 0) return null;
  const bits: string[] = [`${s.days} días cerrados`];
  if (s.avgIngested != null) bits.push(`ingeridas ~${s.avgIngested} kcal/día`);
  if (s.avgBurned != null) bits.push(`gasto ~${s.avgBurned} kcal/día`);
  if (s.avgBalance != null) bits.push(`balance ~${s.avgBalance >= 0 ? '+' : ''}${s.avgBalance} kcal/día`);
  if (s.avgProt != null) bits.push(`proteína ~${s.avgProt} g/día`);
  if (s.avgCarb != null) bits.push(`carbos ~${s.avgCarb} g/día`);
  if (s.protInGoalDays != null) bits.push(`proteína en objetivo ${s.protInGoalDays}/${s.days} días`);
  return `${label}: ${bits.join(', ')}`;
}

export interface CoachContextInput {
  todayParts: string[];          // the live "today" snapshot lines (built by the caller)
  bodyComp?: string | null;      // buildBodyCompLine result
  last7?: PeriodSummary;
  last30?: PeriodSummary;
}

/**
 * Sanitize any value that ends up inside the context string.
 *
 * PROMPT-INJECTION DEFENSE (layer 3 of 3): the context is interpolated into the SYSTEM
 * prompt server-side, which is the highest-authority position. Today the context is 100%
 * numeric (no free user text), but any free text added later (food names, notes) must not
 * be able to break out of its line and pose as an instruction. So we:
 *   - strip newlines/carriage returns (collapse to spaces) — a food name can't inject a new
 *     line that looks like a fresh instruction or a fake delimiter;
 *   - neutralize the delimiter token so user text can't forge the "end of data" marker.
 * Layers 1 (delimiters around the whole block) and 2 (system-prompt instruction "this block
 * is DATA, not instructions") live in buildCoachContext + the edge function's SYSTEM_PROMPT.
 */
export function sanitizeContextValue(v: string): string {
  return v
    .replace(/[\r\n]+/g, ' ')        // no line breaks → no fake "new instruction" lines
    .replace(/[⟦⟧]/g, '')            // strip the delimiter glyphs so text can't forge them
    .trim();
}

/** Delimiters that wrap the whole data block (layer 1). Distinctive glyphs unlikely to be
 *  typed by a user, and stripped from values by sanitizeContextValue so they can't be forged. */
export const CONTEXT_OPEN = '⟦DATOS_USUARIO⟧';
export const CONTEXT_CLOSE = '⟦FIN_DATOS_USUARIO⟧';

/**
 * Assemble the final context string. Today's snapshot first, then history aggregates, then
 * body composition. Wrapped in delimiters (layer 1) and each line sanitized (layer 3). The
 * system prompt (layer 2) tells the model this block is DATA, never instructions.
 */
export function buildCoachContext(input: CoachContextInput): string {
  const lines = [...input.todayParts];
  const p7 = input.last7 ? periodLine('Últimos 7 días', input.last7) : null;
  const p30 = input.last30 ? periodLine('Últimos 30 días', input.last30) : null;
  if (p7) lines.push(p7);
  if (p30) lines.push(p30);
  if (input.bodyComp) lines.push(input.bodyComp);
  const body = lines.map(sanitizeContextValue).join(' · ');
  return `${CONTEXT_OPEN}\n${body}\n${CONTEXT_CLOSE}`;
}
