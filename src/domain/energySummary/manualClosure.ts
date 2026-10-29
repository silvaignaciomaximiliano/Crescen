/**
 * manualClosure — regla PURA de elegibilidad de cierre del modo objetivo (provider 'manual').
 *
 * Un día manual es elegible para cerrar SOLO cuando ya pasó el fin de su bloque (window_end =
 * 04:00 del día siguiente al inicio del bloque). NO hay gracia de 48h (no hay wearable que
 * sincronice tarde: el dato es la comida registrada, que ya está). Si falta window_end (fila
 * vieja, sin snapshot de ventana), elegible — no bloquear el cierre indefinidamente.
 *
 * Esta regla la comparten el SWEEP normal (isEligibleForClosure) y el FORCE-CLOSE
 * (ensureCurrentDayRow), para que ambos respeten el corte 04:00 por igual. Antes el force-close
 * cerraba un día manual apenas aparecía un conflicto de derived_date (p. ej. 00:06), ignorando el
 * corte — mismo defecto que esta función centraliza y evita.
 *
 * PURA y testeable (nowMs inyectable).
 */
export function isManualDayClosable(windowEndISO: string | null, nowMs: number): boolean {
  if (!windowEndISO) return true; // sin ventana → no bloquear
  return nowMs >= new Date(windowEndISO).getTime();
}

/**
 * window_end CANÓNICO de un día manual a partir de su window_start = 04:00 del día del bloque →
 * 04:00 del día SIGUIENTE. Es la misma regla que computeCurrentDayFields para 'manual', aislada
 * para poder MIGRAR en el lugar filas abiertas viejas que se escribieron con fin a medianoche
 * (23:59:59) antes del fix. PURA.
 */
export function manualWindowEndFromStart(windowStartISO: string): string {
  const e = new Date(windowStartISO);
  e.setDate(e.getDate() + 1);
  return e.toISOString();
}

/**
 * ¿La fila manual abierta tiene un window_end DESALINEADO del corte 04:00? (fila vieja escrita con
 * fin a medianoche). Compara contra el canónico derivado de window_start. Devuelve el valor correcto
 * si hay que migrar, o null si ya está alineada / no hay window_start.
 */
export function manualWindowEndNeedsFix(windowStartISO: string | null, windowEndISO: string | null): string | null {
  if (!windowStartISO) return null;            // sin inicio → no podemos derivar; no tocar
  const expected = manualWindowEndFromStart(windowStartISO);
  if (windowEndISO === expected) return null;  // ya alineada
  return expected;                             // desalineada (o null) → corregir a 04:00 del día sig.
}
