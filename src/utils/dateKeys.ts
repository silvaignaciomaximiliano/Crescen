/**
 * Date key utilities — single source of truth.
 * Used to derive the calendar date that represents a Whoop cycle or local day.
 */

/** Local calendar date key (YYYY-MM-DD) for today, with optional negative offset in days. */
export function todayKey(offset = 0): string {
  const d = new Date();
  const o = d.getTimezoneOffset();
  const local = new Date(d.getTime() - o * 60 * 1000 - offset * 86400 * 1000);
  return local.toISOString().split('T')[0];
}

/**
 * Calcula el date key basado en el inicio de un ciclo Whoop.
 * El "día" Whoop es cycle.start + 12h → fecha local.
 */
export function cycleToDateKey(cycleStart: string): string {
  const cycleDate = new Date(new Date(cycleStart).getTime() + 12 * 3600 * 1000);
  const offset = cycleDate.getTimezoneOffset();
  const local = new Date(cycleDate.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}
