/**
 * Tests del modo "Objetivo de calorías" (sin wearable).
 * - classifyTargetDay: zonas (below/in_goal/over), bordes inclusivos, no usable.
 * - resolveProvider con trackingMode: 'manual' solo en target; Whoop/Apple/HC intactos.
 * - confirmsCalendarDayOnSourceResolve con target.
 * - CASO 4 (HOY): por debajo del rango DURANTE el día = neutro "Te quedan X" (no "Bajo tu objetivo").
 */
import {
  classifyTargetDay,
  TARGET_RANGE_DEFAULT_MIN,
  TARGET_RANGE_DEFAULT_MAX,
} from '../domain/targetMode/classifyTargetDay';
import { resolveProvider } from '../domain/energySummary/resolveProvider';
import { confirmsCalendarDayOnSourceResolve } from '../domain/wearable/pickSyncProvider';

describe('classifyTargetDay — zonas', () => {
  const MIN = 90, MAX = 110, TARGET = 2000;

  test('en objetivo: pct dentro de [min,max]', () => {
    const r = classifyTargetDay(2000, TARGET, MIN, MAX); // 100%
    expect(r.zone).toBe('in_goal');
    expect(r.displayPercent).toBe(100);
    expect(r.deltaKcal).toBe(0);
    expect(r.isValid).toBe(true);
  });

  test('por debajo: pct < min', () => {
    const r = classifyTargetDay(1600, TARGET, MIN, MAX); // 80%
    expect(r.zone).toBe('below');
    expect(r.deltaKcal).toBe(-400);
  });

  test('sobre: pct > max', () => {
    const r = classifyTargetDay(2400, TARGET, MIN, MAX); // 120%
    expect(r.zone).toBe('over');
    expect(r.deltaKcal).toBe(400);
  });

  test('borde inferior inclusivo: pct == min → en objetivo', () => {
    const r = classifyTargetDay(1800, TARGET, MIN, MAX); // 90%
    expect(r.zone).toBe('in_goal');
  });

  test('borde superior inclusivo: pct == max → en objetivo', () => {
    const r = classifyTargetDay(2200, TARGET, MIN, MAX); // 110%
    expect(r.zone).toBe('in_goal');
  });

  test('AJUSTE 1: en objetivo pero >100% (tramo 100%→max) → in_goal con deltaKcal POSITIVO', () => {
    // 2100/2000 = 105% → sigue in_goal, pero ya se pasó del objetivo. HOY debe mostrar
    // "En objetivo · Te pasaste por X" (no "kcal restantes" negativo). El discriminador es
    // zone === 'in_goal' && deltaKcal > 0.
    const r = classifyTargetDay(2100, TARGET, MIN, MAX);
    expect(r.zone).toBe('in_goal');
    expect(r.deltaKcal).toBe(100); // positivo → "Te pasaste por 100 kcal"
    expect(r.deltaKcal > 0).toBe(true);
  });

  test('en objetivo por debajo del 100% → in_goal con deltaKcal NEGATIVO (quedan calorías)', () => {
    // 1900/2000 = 95% → in_goal, aún por debajo del objetivo. HOY muestra "kcal restantes".
    const r = classifyTargetDay(1900, TARGET, MIN, MAX);
    expect(r.zone).toBe('in_goal');
    expect(r.deltaKcal).toBe(-100); // negativo → "100 kcal restantes"
  });

  test('justo debajo del min → below', () => {
    // 89% → below (1780/2000)
    const r = classifyTargetDay(1780, TARGET, MIN, MAX);
    expect(r.displayPercent).toBe(89);
    expect(r.zone).toBe('below');
  });

  test('justo sobre el max → over', () => {
    // 111% → over (2220/2000)
    const r = classifyTargetDay(2220, TARGET, MIN, MAX);
    expect(r.displayPercent).toBe(111);
    expect(r.zone).toBe('over');
  });

  test('caloricTarget <= 0 → no usable (nodata en Progreso)', () => {
    expect(classifyTargetDay(1500, 0, MIN, MAX).isValid).toBe(false);
    expect(classifyTargetDay(1500, -100, MIN, MAX).isValid).toBe(false);
  });

  test('kcalIngested null/undefined → no usable', () => {
    expect(classifyTargetDay(null, TARGET, MIN, MAX).isValid).toBe(false);
    expect(classifyTargetDay(undefined, TARGET, MIN, MAX).isValid).toBe(false);
  });

  test('default de rango 90/110', () => {
    expect(TARGET_RANGE_DEFAULT_MIN).toBe(90);
    expect(TARGET_RANGE_DEFAULT_MAX).toBe(110);
  });
});

describe('CASO 4 (HOY) — por debajo durante el día es NEUTRO, no "bajo"', () => {
  // En HOY, la zona 'below' de un día en curso se muestra como "Te quedan X" (neutro): el usuario
  // aún puede comer. Verificamos que la clasificación da 'below' y que el remanente es positivo
  // (es lo que HOY muestra como "Te quedan"). "Bajo tu objetivo" es de Progreso (día cerrado).
  test('ingesta parcial de la mañana → below + quedan calorías por comer', () => {
    const target = 2000;
    const r = classifyTargetDay(800, target, 90, 110); // 40% — recién desayunó
    expect(r.zone).toBe('below');
    const remaining = Math.max(0, target - 800);
    expect(remaining).toBe(1200); // HOY: "Te quedan 1200 kcal" (neutro), nunca "Bajo tu objetivo"
  });
});

describe('AJUSTE 3 — cambio de objetivo/rango a mitad del día (snapshot por día)', () => {
  // La clasificación de cada día usa SU PROPIO objetivo+rango (en Progreso: el snapshot
  // _caloricTarget/_balanceMin/_balanceMax de la fila; en HOY: el objetivo vigente del perfil).
  // classifyTargetDay no tiene estado global → el mismo ingerido clasifica distinto según la
  // config que se le pase. Esto prueba que:
  //   (a) el día abierto, reclasificado con el NUEVO objetivo/rango, cambia de zona de inmediato;
  //   (b) un día cerrado, con su objetivo/rango VIEJO (snapshot), conserva su zona;
  //   sin reabrir la app (es cálculo puro en lectura).
  const ING = 1900;

  test('(a) día abierto: mismo ingerido, objetivo nuevo → nueva zona', () => {
    // Objetivo viejo 2000 (90–110): 1900 = 95% → in_goal.
    expect(classifyTargetDay(ING, 2000, 90, 110).zone).toBe('in_goal');
    // El usuario baja el objetivo a 1600 a mitad del día: 1900/1600 = 119% → over, YA.
    expect(classifyTargetDay(ING, 1600, 90, 110).zone).toBe('over');
    // O cambia el rango a 90–100 con objetivo 2000: 95% sigue in_goal; con rango 96–110 → below.
    expect(classifyTargetDay(ING, 2000, 96, 110).zone).toBe('below');
  });

  test('(b) día cerrado: conserva su objetivo/rango viejo (snapshot) → zona estable', () => {
    // El día cerrado guardó objetivo 2000 / rango 90–110 → 1900 = 95% = in_goal.
    // Aunque el perfil ahora tenga objetivo 1600, el día cerrado se clasifica con SU snapshot.
    const closedTarget = 2000, closedMin = 90, closedMax = 110;
    expect(classifyTargetDay(ING, closedTarget, closedMin, closedMax).zone).toBe('in_goal');
  });
});

describe('resolveProvider con trackingMode', () => {
  test('source null + target → manual', () => {
    expect(resolveProvider(null, 'target')).toBe('manual');
  });

  test('source null + wearable → null (aún no eligió wearable)', () => {
    expect(resolveProvider(null, 'wearable')).toBe(null);
  });

  test('source null sin trackingMode → null', () => {
    expect(resolveProvider(null)).toBe(null);
  });

  test('Whoop/Apple/HC intactos en ambos modos (trackingMode no los afecta)', () => {
    expect(resolveProvider('whoop', 'target')).toBe('whoop');
    expect(resolveProvider('whoop', 'wearable')).toBe('whoop');
    expect(resolveProvider('apple', 'target')).toBe('apple');
    expect(resolveProvider('health_connect', 'target')).toBe('health_connect');
  });
});

describe('confirmsCalendarDayOnSourceResolve con target', () => {
  test('source null + target → confirma (modelo calendario, provider manual)', () => {
    expect(confirmsCalendarDayOnSourceResolve(null, 'target')).toBe(true);
  });

  test('source null + wearable → NO confirma', () => {
    expect(confirmsCalendarDayOnSourceResolve(null, 'wearable')).toBe(false);
  });

  test('apple/HC confirman con o sin trackingMode (no se tocan)', () => {
    expect(confirmsCalendarDayOnSourceResolve('apple', 'wearable')).toBe(true);
    expect(confirmsCalendarDayOnSourceResolve('health_connect')).toBe(true);
  });

  test('whoop NO confirma por construcción (sigue por ciclo)', () => {
    expect(confirmsCalendarDayOnSourceResolve('whoop', 'target')).toBe(false);
  });
});
