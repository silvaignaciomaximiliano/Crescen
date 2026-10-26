import { mergeRereadBurned, isWithinCorrectionWindow } from '../domain/energySummary/rereadMerge';

describe('mergeRereadBurned — provider-specific merge (item 8)', () => {
  // ─── APPLE: max(reread, stored) ─────────────────────────────────────────────
  test('Apple, re-read MENOR que guardado → gana el guardado (max)', () => {
    // reread incompleto (más chico) no debe bajar el valor ya guardado
    expect(mergeRereadBurned('apple', 1800, 2000)).toBe(2000);
  });

  test('Apple, re-read MAYOR que guardado → gana la relectura (max)', () => {
    // el reloj terminó de escribir el basal → relectura mayor, se adopta
    expect(mergeRereadBurned('apple', 2300, 2000)).toBe(2300);
  });

  test('Apple, sin valor guardado (null) → usa la relectura', () => {
    expect(mergeRereadBurned('apple', 2100, null)).toBe(2100);
  });

  // ─── HEALTH CONNECT: la relectura manda, incluso si es menor ─────────────────
  test('HC, re-read MENOR que guardado → gana la relectura (dedup, no max)', () => {
    // el guardado estaba inflado por orígenes duplicados / ventana parcial → corregir hacia abajo
    expect(mergeRereadBurned('health_connect', 1600, 2400)).toBe(1600);
  });

  test('HC, re-read MAYOR que guardado → gana la relectura', () => {
    expect(mergeRereadBurned('health_connect', 2500, 1900)).toBe(2500);
  });

  // ─── Relectura fallida / vacía → fallback al guardado (ambos providers) ──────
  test('relectura null → conserva el guardado', () => {
    expect(mergeRereadBurned('apple', null, 2000)).toBe(2000);
    expect(mergeRereadBurned('health_connect', null, 2000)).toBe(2000);
  });

  test('relectura <= 0 → conserva el guardado (no borra)', () => {
    expect(mergeRereadBurned('apple', 0, 2000)).toBe(2000);
    expect(mergeRereadBurned('health_connect', 0, 2000)).toBe(2000);
    expect(mergeRereadBurned('health_connect', -5, 2000)).toBe(2000);
  });

  test('relectura null y guardado null → null (nada que mostrar)', () => {
    expect(mergeRereadBurned('apple', null, null)).toBeNull();
  });

  // ─── Whoop / otros providers: nunca se tocan ────────────────────────────────
  test('provider desconocido (whoop) → conserva el guardado, ignora la relectura', () => {
    expect(mergeRereadBurned('whoop', 9999, 2000)).toBe(2000);
  });
});

describe('isWithinCorrectionWindow — ventana de 48h (item 8)', () => {
  const GRACE = 48 * 60 * 60 * 1000;
  const windowEnd = '2026-10-25T03:00:00.000Z'; // fin de ventana del día

  test('dentro de la ventana (1h después del fin) → true', () => {
    const now = new Date(windowEnd).getTime() + 1 * 60 * 60 * 1000;
    expect(isWithinCorrectionWindow(windowEnd, now, GRACE)).toBe(true);
  });

  test('justo antes de las 48h (47h59m) → true', () => {
    const now = new Date(windowEnd).getTime() + (48 * 60 - 1) * 60 * 1000;
    expect(isWithinCorrectionWindow(windowEnd, now, GRACE)).toBe(true);
  });

  test('exactamente a las 48h → false (ya no corrige)', () => {
    const now = new Date(windowEnd).getTime() + GRACE;
    expect(isWithinCorrectionWindow(windowEnd, now, GRACE)).toBe(false);
  });

  test('pasadas las 48h (49h) → false', () => {
    const now = new Date(windowEnd).getTime() + 49 * 60 * 60 * 1000;
    expect(isWithinCorrectionWindow(windowEnd, now, GRACE)).toBe(false);
  });

  test('window_end null → false (no corrige sin ventana)', () => {
    expect(isWithinCorrectionWindow(null, Date.now(), GRACE)).toBe(false);
  });

  test('window_end inválido → false', () => {
    expect(isWithinCorrectionWindow('no-es-fecha', Date.now(), GRACE)).toBe(false);
  });
});
