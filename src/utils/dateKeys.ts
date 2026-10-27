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
 * Date key del "día vigente" con un CORTE FIJO a cutoffHour locales (modo objetivo, sin wearable).
 *
 * El día NO rola a medianoche sino a las `cutoffHour` (04:00 por defecto): entre 00:00 y
 * cutoffHour el día sigue siendo el CALENDARIO DE AYER. Es el análogo del cruce de medianoche de
 * Whoop (cycleToDateKey), pero con un reloj fijo en vez del ciclo de sueño.
 *   hora local <  cutoffHour → ayer  (todayKey(1))
 *   hora local >= cutoffHour → hoy   (todayKey(0))
 *
 * PURA respecto de la hora que se le pasa (nowMs inyectable para tests; default = ahora).
 * Solo lo usa el modo objetivo; Whoop/Apple/HC NO lo invocan.
 */
export function dayKeyWithCutoff(cutoffHour = 4, nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  // getHours() es hora LOCAL del dispositivo — el corte es en hora local, igual que todayKey().
  return d.getHours() < cutoffHour ? todayKeyAt(1, nowMs) : todayKeyAt(0, nowMs);
}

/** Inicio del bloque vigente (las cutoffHour locales del día que arranca el bloque) como ISO.
 *  Si la hora local < cutoffHour, el bloque arrancó AYER a las cutoffHour; si no, HOY. */
export function blockStartWithCutoff(cutoffHour = 4, nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const base = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cutoffHour, 0, 0, 0);
  if (d.getHours() < cutoffHour) base.setDate(base.getDate() - 1); // bloque arrancó ayer
  return base.toISOString();
}

/** Fin del bloque vigente (las cutoffHour locales del día SIGUIENTE al inicio del bloque) como ISO. */
export function blockEndWithCutoff(cutoffHour = 4, nowMs: number = Date.now()): string {
  const start = new Date(blockStartWithCutoff(cutoffHour, nowMs));
  start.setDate(start.getDate() + 1);
  return start.toISOString();
}

/** Igual que todayKey pero con nowMs inyectable (para dayKeyWithCutoff y tests). */
function todayKeyAt(offset: number, nowMs: number): string {
  const d = new Date(nowMs);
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

/**
 * Convert a UTC timestamp (e.g., Supabase user.created_at) to a local date key.
 * Use this whenever comparing a Supabase timestamp against derived_date or todayKey().
 * Without this conversion, a user created after 20:00 in UTC-4 would get
 * the NEXT day's date, excluding today's data from filters.
 */
export function utcToLocalDateKey(utcTimestamp: string): string {
  const d = new Date(utcTimestamp);
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}
