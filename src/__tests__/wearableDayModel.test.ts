/**
 * (f)-4 — Modelo de día de Apple/HC vs Whoop.
 *
 * Cubre las tres decisiones PURAS extraídas para el fix del bug Android 95 (cycleDateKey de HC
 * clavado en el día anterior sin confirmar → ensureCurrentDayRow trabado + comida al día cerrado):
 *   1. shouldFallbackToYesterday — el revalidate NO reancla Apple/HC a la fila de ayer.
 *   2. confirmsCalendarDayOnSourceResolve — Apple/HC confirman el día calendario por construcción.
 *   3. resolveAddFoodDate — addFood no escribe en un día cerrado.
 */
import {
  shouldFallbackToYesterday,
  confirmsCalendarDayOnSourceResolve,
  resolveAddFoodDate,
  shouldCheckClosedDay,
} from '../domain/wearable/pickSyncProvider';

describe('shouldFallbackToYesterday — revalidate sin reanclaje para HC/Apple (f-1)', () => {
  test('whoop → cae a ayer (ciclo abierto que cruza medianoche)', () => {
    expect(shouldFallbackToYesterday('whoop')).toBe(true);
  });

  test('health_connect → NO cae a ayer (día calendario; filas HC nunca cierran cycle_ended_at)', () => {
    expect(shouldFallbackToYesterday('health_connect')).toBe(false);
  });

  test('apple → NO cae a ayer (día calendario)', () => {
    expect(shouldFallbackToYesterday('apple')).toBe(false);
  });

  test('null / undefined → NO cae a ayer', () => {
    expect(shouldFallbackToYesterday(null)).toBe(false);
    expect(shouldFallbackToYesterday(undefined)).toBe(false);
  });
});

describe('confirmsCalendarDayOnSourceResolve — confirmación inmediata del día calendario (f-2)', () => {
  test('health_connect → confirma por construcción (no espera lectura de API)', () => {
    expect(confirmsCalendarDayOnSourceResolve('health_connect')).toBe(true);
  });

  test('apple → confirma por construcción', () => {
    expect(confirmsCalendarDayOnSourceResolve('apple')).toBe(true);
  });

  test('whoop → NO confirma por construcción (sigue confirmando por ciclo de la API)', () => {
    expect(confirmsCalendarDayOnSourceResolve('whoop')).toBe(false);
  });

  test('null / undefined → NO confirma (source aún sin resolver)', () => {
    expect(confirmsCalendarDayOnSourceResolve(null)).toBe(false);
    expect(confirmsCalendarDayOnSourceResolve(undefined)).toBe(false);
  });
});

describe('resolveAddFoodDate — addFood con día cerrado (f-3)', () => {
  const TODAY = '2026-10-27';
  const YESTERDAY_CLOSED = '2026-10-26';

  test('día vigente CERRADO y distinto de hoy → redirige al día actual', () => {
    expect(resolveAddFoodDate(YESTERDAY_CLOSED, TODAY, true)).toEqual({ date: TODAY, redirected: true });
  });

  test('día vigente ABIERTO → usa el día vigente (caso normal, sin redirección)', () => {
    expect(resolveAddFoodDate(TODAY, TODAY, false)).toEqual({ date: TODAY, redirected: false });
  });

  test('día vigente CERRADO pero ES hoy → NO redirige (no hay a dónde mover; evita loop)', () => {
    expect(resolveAddFoodDate(TODAY, TODAY, true)).toEqual({ date: TODAY, redirected: false });
  });

  test('día vigente anterior pero ABIERTO → usa el vigente (solo el cierre redirige)', () => {
    expect(resolveAddFoodDate(YESTERDAY_CLOSED, TODAY, false)).toEqual({ date: YESTERDAY_CLOSED, redirected: false });
  });
});

describe('shouldCheckClosedDay — la redirección de día cerrado solo aplica a apple/HC (f-3, ajuste)', () => {
  test('apple → verifica cierre (modelo calendario)', () => {
    expect(shouldCheckClosedDay('apple')).toBe(true);
  });

  test('health_connect → verifica cierre (modelo calendario)', () => {
    expect(shouldCheckClosedDay('health_connect')).toBe(true);
  });

  test('whoop → NUNCA verifica cierre → NUNCA redirige (su día es el ciclo, no el calendario)', () => {
    // Contrato clave: con source whoop el provider salta el bloque entero de is_closed/redirect.
    // addFood se comporta como antes del commit 2e2a1d4 (sin consulta, sin redirección).
    expect(shouldCheckClosedDay('whoop')).toBe(false);
  });

  test('source null/undefined (sin wearable) → NO verifica cierre', () => {
    expect(shouldCheckClosedDay(null)).toBe(false);
    expect(shouldCheckClosedDay(undefined)).toBe(false);
  });
});
