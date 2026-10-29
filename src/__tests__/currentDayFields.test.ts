/**
 * Tests de computeCurrentDayFields — fuente ÚNICA del día en curso (memo + ensureCurrentDayRow).
 *
 * Cubre:
 *  - MODO OBJETIVO (manual): windowEnd = 04:00 del día siguiente; caloricTarget = objetivo del
 *    USUARIO; balanceMin/Max = target_range_*.
 *  - Snapshot al cambiar el objetivo a mitad del día (misma función, distinto perfil → distinto
 *    caloricTarget), sin tocar los días ya escritos.
 *  - Whoop/Apple/HC SIN cambios: windowEnd del ciclo / fin de día; caloricTarget = nutriCaloricRef;
 *    balanceMin/Max = balance del perfil (gasto).
 */
import { computeCurrentDayFields, CurrentDayProfileInput } from '../domain/energySummary/currentDayFields';

const targetProfile = (over: Partial<CurrentDayProfileInput> = {}): CurrentDayProfileInput => ({
  goal: 'manten',
  balanceMin: '70',          // rango sobre el gasto (NO debe usarse en manual)
  balanceMax: '90',
  caloricTarget: '2000',
  targetRangeMin: '90',
  targetRangeMax: '110',
  ...over,
});

const wearableProfile = (over: Partial<CurrentDayProfileInput> = {}): CurrentDayProfileInput => ({
  goal: 'deficit',
  balanceMin: '70',
  balanceMax: '90',
  nutriCaloricRef: 2500,
  ...over,
});

describe('computeCurrentDayFields — MODO OBJETIVO (manual)', () => {
  // windowStart = 04:00 local del día del bloque (lo que da blockStartWithCutoff).
  const windowStart = new Date(2026, 9, 28, 4, 0, 0, 0); // 28-oct 04:00 local

  test('windowEnd = 04:00 del día SIGUIENTE (corte del modo objetivo, NO medianoche)', () => {
    const { windowEnd } = computeCurrentDayFields('manual', windowStart, null, targetProfile());
    expect(windowEnd).not.toBeNull();
    // 29-oct 04:00 local
    expect(windowEnd!.getFullYear()).toBe(2026);
    expect(windowEnd!.getMonth()).toBe(9);
    expect(windowEnd!.getDate()).toBe(29);
    expect(windowEnd!.getHours()).toBe(4);
    expect(windowEnd!.getMinutes()).toBe(0);
  });

  test('caloricTarget = objetivo del USUARIO (no nutriCaloricRef)', () => {
    const f = computeCurrentDayFields('manual', windowStart, null, targetProfile({ caloricTarget: '2000', nutriCaloricRef: 9999 }));
    expect(f.caloricTarget).toBe(2000); // el del usuario, NO 9999
  });

  test('balanceMin/Max = rango del OBJETIVO (target_range_*), no el rango sobre el gasto', () => {
    const f = computeCurrentDayFields('manual', windowStart, null, targetProfile({ targetRangeMin: '90', targetRangeMax: '110', balanceMin: '70', balanceMax: '90' }));
    expect(f.balanceMin).toBe(90);
    expect(f.balanceMax).toBe(110);
  });

  test('sin targetRange definido → default 90/110', () => {
    const f = computeCurrentDayFields('manual', windowStart, null, targetProfile({ targetRangeMin: undefined, targetRangeMax: undefined }));
    expect(f.balanceMin).toBe(90);
    expect(f.balanceMax).toBe(110);
  });

  test('sin caloricTarget → null (usuario aún no definió objetivo)', () => {
    const f = computeCurrentDayFields('manual', windowStart, null, targetProfile({ caloricTarget: undefined }));
    expect(f.caloricTarget).toBeNull();
  });
});

describe('computeCurrentDayFields — snapshot al cambiar el objetivo a mitad del día', () => {
  // La MISMA función con el perfil nuevo produce el caloricTarget nuevo (para el día en curso que se
  // re-escribe), mientras los días cerrados conservan su snapshot (no se re-escriben). Esto prueba
  // que el día en curso toma SIEMPRE el objetivo vigente del perfil al materializarse.
  const windowStart = new Date(2026, 9, 29, 4, 0, 0, 0); // 29-oct 04:00

  test('objetivo 2000 → fila con 2000; cambia a 2200 → la MISMA función da 2200', () => {
    const before = computeCurrentDayFields('manual', windowStart, null, targetProfile({ caloricTarget: '2000' }));
    expect(before.caloricTarget).toBe(2000);
    const after = computeCurrentDayFields('manual', windowStart, null, targetProfile({ caloricTarget: '2200' }));
    expect(after.caloricTarget).toBe(2200);
  });
});

describe('computeCurrentDayFields — WHOOP (sin cambios)', () => {
  const windowStart = new Date('2026-10-28T03:00:00.000Z');

  test('windowEnd = cycleEnd cuando el ciclo cerró', () => {
    const cycleEnd = new Date('2026-10-28T11:00:00.000Z');
    const f = computeCurrentDayFields('whoop', windowStart, cycleEnd, wearableProfile());
    expect(f.windowEnd).toEqual(cycleEnd);
  });

  test('windowEnd = null cuando el ciclo Whoop está activo', () => {
    const f = computeCurrentDayFields('whoop', windowStart, null, wearableProfile());
    expect(f.windowEnd).toBeNull();
  });

  test('caloricTarget = nutriCaloricRef; balanceMin/Max = balance del perfil (gasto)', () => {
    const f = computeCurrentDayFields('whoop', windowStart, null, wearableProfile({ nutriCaloricRef: 2500, balanceMin: '70', balanceMax: '90' }));
    expect(f.caloricTarget).toBe(2500);
    expect(f.balanceMin).toBe(70);
    expect(f.balanceMax).toBe(90);
  });

  test('sin nutriCaloricRef → caloricTarget null', () => {
    const f = computeCurrentDayFields('whoop', windowStart, null, wearableProfile({ nutriCaloricRef: undefined }));
    expect(f.caloricTarget).toBeNull();
  });
});

describe('computeCurrentDayFields — APPLE / HEALTH CONNECT (sin cambios)', () => {
  const windowStart = new Date(2026, 9, 28, 0, 0, 0, 0); // 00:00 local (calendario)
  const cycleEnd = new Date(2026, 9, 28, 23, 59, 59, 999); // fin de día que fija el sync

  test('windowEnd = cycleEnd (fin de día del sync) para apple', () => {
    const f = computeCurrentDayFields('apple', windowStart, cycleEnd, wearableProfile());
    expect(f.windowEnd).toEqual(cycleEnd);
  });

  test('windowEnd = cycleEnd para health_connect', () => {
    const f = computeCurrentDayFields('health_connect', windowStart, cycleEnd, wearableProfile());
    expect(f.windowEnd).toEqual(cycleEnd);
  });

  test('fallback endOfDay(now) si cycleEnd faltara (fila vieja)', () => {
    const now = new Date(2026, 9, 28, 15, 30, 0, 0);
    const f = computeCurrentDayFields('apple', windowStart, null, wearableProfile(), now);
    expect(f.windowEnd!.getDate()).toBe(28);
    expect(f.windowEnd!.getHours()).toBe(23);
    expect(f.windowEnd!.getMinutes()).toBe(59);
  });

  test('balanceMin/Max = balance del perfil (gasto), caloricTarget = nutriCaloricRef', () => {
    const f = computeCurrentDayFields('health_connect', windowStart, cycleEnd, wearableProfile({ balanceMin: '70', balanceMax: '90', nutriCaloricRef: 2500 }));
    expect(f.balanceMin).toBe(70);
    expect(f.balanceMax).toBe(90);
    expect(f.caloricTarget).toBe(2500);
  });
});
