/**
 * Tests de isManualDayclosable — corte 04:00 del modo objetivo, compartido por el SWEEP
 * (isEligibleForClosure) y el FORCE-CLOSE (ensureCurrentDayRow).
 *
 * El bug original: un día manual (28-oct) se cerró a las 00:06 del 29 porque la elegibilidad
 * comparaba contra un window_end persistido a medianoche. Con el window_end correcto (04:00 del día
 * siguiente), el día NO es elegible hasta las 04:00 — ni por sweep ni por force-close.
 */
import { isManualDayClosable, manualWindowEndFromStart, manualWindowEndNeedsFix } from '../domain/energySummary/manualClosure';

describe('isManualDayClosable — corte 04:00', () => {
  // Bloque del 28-oct: empieza 28 04:00, termina (window_end) 29 04:00 local.
  const windowEnd = new Date(2026, 9, 29, 4, 0, 0, 0).toISOString();

  test('ANTES de las 04:00 (00:06 del 29) → NO elegible (el bug reportado)', () => {
    const now0006 = new Date(2026, 9, 29, 0, 6, 0, 0).getTime();
    expect(isManualDayClosable(windowEnd, now0006)).toBe(false);
  });

  test('justo antes de las 04:00 (03:59 del 29) → NO elegible', () => {
    const now0359 = new Date(2026, 9, 29, 3, 59, 0, 0).getTime();
    expect(isManualDayClosable(windowEnd, now0359)).toBe(false);
  });

  test('exactamente a las 04:00 del 29 → elegible (borde inclusivo)', () => {
    const now0400 = new Date(2026, 9, 29, 4, 0, 0, 0).getTime();
    expect(isManualDayClosable(windowEnd, now0400)).toBe(true);
  });

  test('DESPUÉS de las 04:00 (09:00 del 29) → elegible', () => {
    const now0900 = new Date(2026, 9, 29, 9, 0, 0, 0).getTime();
    expect(isManualDayClosable(windowEnd, now0900)).toBe(true);
  });

  test('aún dentro del propio bloque (28 a las 22:00) → NO elegible', () => {
    const now2200 = new Date(2026, 9, 28, 22, 0, 0, 0).getTime();
    expect(isManualDayClosable(windowEnd, now2200)).toBe(false);
  });

  test('sin window_end (fila vieja sin snapshot) → elegible (no bloquear para siempre)', () => {
    expect(isManualDayClosable(null, Date.now())).toBe(true);
  });
});

describe('manualWindowEndFromStart — canónico 04:00 día siguiente', () => {
  test('window_start 28 04:00 → window_end 29 04:00', () => {
    const start = new Date(2026, 9, 28, 4, 0, 0, 0).toISOString();
    const end = new Date(manualWindowEndFromStart(start));
    expect(end.getDate()).toBe(29);
    expect(end.getHours()).toBe(4);
    expect(end.getMinutes()).toBe(0);
    expect(end.getSeconds()).toBe(0);
  });
});

describe('manualWindowEndNeedsFix — migración de filas abiertas viejas', () => {
  const start = new Date(2026, 9, 28, 4, 0, 0, 0).toISOString();     // 28 04:00
  const canonical = manualWindowEndFromStart(start);                 // 29 04:00
  const midnight = new Date(2026, 9, 28, 23, 59, 59, 999).toISOString(); // 28 23:59:59 (el bug)

  test('fila vieja con fin a medianoche (23:59:59) → devuelve el 04:00 correcto', () => {
    const fixed = manualWindowEndNeedsFix(start, midnight);
    expect(fixed).toBe(canonical);
  });

  test('fila ya alineada a 04:00 → null (no tocar)', () => {
    expect(manualWindowEndNeedsFix(start, canonical)).toBeNull();
  });

  test('fila con window_end null → devuelve el 04:00 correcto (migra)', () => {
    expect(manualWindowEndNeedsFix(start, null)).toBe(canonical);
  });

  test('sin window_start → null (no se puede derivar, no tocar)', () => {
    expect(manualWindowEndNeedsFix(null, midnight)).toBeNull();
  });
});
