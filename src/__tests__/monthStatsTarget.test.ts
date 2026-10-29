/**
 * Tests del resumen mensual en modo objetivo (ProgresoScreen usa estos predicados puros).
 *
 * Reproduce el caso reportado: 28-oct cerrado con 1953 kcal (objetivo 2000, rango 90–110) y 29-oct
 * ABIERTO con 0 kcal (objetivo 2200). Antes daba "0 en objetivo · 1 fuera · 1 sin registro".
 * Con los fixes: el 29 abierto NO cuenta, y el 28 (con snapshot de objetivo) cuenta "en objetivo".
 */
import { isOpenManualDayForStats, classifyManualDayStatus } from '../domain/targetMode/monthStatsTarget';

describe('isOpenManualDayForStats — excluir el día en curso SOLO en modo objetivo', () => {
  test('día abierto + provider manual → excluido', () => {
    expect(isOpenManualDayForStats(false, 'manual')).toBe(true);
  });

  test('día CERRADO + manual → NO excluido (cuenta)', () => {
    expect(isOpenManualDayForStats(true, 'manual')).toBe(false);
  });

  test('día abierto en modo WEARABLE (whoop/apple/health_connect) → NO excluido (sin cambio)', () => {
    expect(isOpenManualDayForStats(false, 'whoop')).toBe(false);
    expect(isOpenManualDayForStats(false, 'apple')).toBe(false);
    expect(isOpenManualDayForStats(false, 'health_connect')).toBe(false);
  });

  test('provider undefined/null → NO excluido', () => {
    expect(isOpenManualDayForStats(false, undefined)).toBe(false);
    expect(isOpenManualDayForStats(false, null)).toBe(false);
  });
});

describe('classifyManualDayStatus — clasificación del día cerrado', () => {
  test('28-oct: 1953 / objetivo 2000 (rango 90–110) → en objetivo (goal)', () => {
    // 1953/2000 = 98% → in_goal. Con el snapshot corregido deja de ser "sin registro".
    expect(classifyManualDayStatus(1953, 2000, 90, 110)).toBe('goal');
  });

  test('objetivo NULL (snapshot no guardado = el bug) → nodata ("sin registro")', () => {
    // Antes del fix, la fila del 28 tenía caloric_target NULL → nodata pese a tener comidas.
    expect(classifyManualDayStatus(1953, null, 90, 110)).toBe('nodata');
    expect(classifyManualDayStatus(1953, 0, 90, 110)).toBe('nodata');
  });

  test('día sin ingesta (kcalIng null) → nodata', () => {
    expect(classifyManualDayStatus(null, 2000, 90, 110)).toBe('nodata');
  });

  test('por debajo del rango → out', () => {
    expect(classifyManualDayStatus(1500, 2000, 90, 110)).toBe('out'); // 75%
  });

  test('sobre el rango → out', () => {
    expect(classifyManualDayStatus(2500, 2000, 90, 110)).toBe('out'); // 125%
  });
});

describe('resumen mensual completo — caso 28 cerrado + 29 abierto', () => {
  // Simula el conteo del resumen mensual (computeMonthStats sobre monthDaysForStats + classifyDayCal
  // para manual) con los predicados puros, para verificar el total que verá el usuario.
  type Row = { date: string; isClosed: boolean; provider: string; kcalIng: number | null; target: number | null; rMin: number; rMax: number };

  function monthBreakdown(rows: Row[]) {
    // 1) excluir día en curso en modo objetivo (3a)
    const forStats = rows.filter(r => !isOpenManualDayForStats(r.isClosed, r.provider));
    // 2) clasificar
    let inGoal = 0, out = 0, noData = 0;
    for (const r of forStats) {
      const st = classifyManualDayStatus(r.kcalIng, r.target, r.rMin, r.rMax);
      if (st === 'goal') inGoal++;
      else if (st === 'out') out++;
      else noData++;
    }
    return { inGoal, out, noData };
  }

  test('ANTES del fix (28 con target NULL, 29 contado) → 0 objetivo · 1 fuera · 1 sin registro', () => {
    const rows: Row[] = [
      { date: '2026-10-28', isClosed: true, provider: 'manual', kcalIng: 1953, target: null, rMin: 90, rMax: 110 },
      { date: '2026-10-29', isClosed: false, provider: 'manual', kcalIng: 0, target: 2200, rMin: 90, rMax: 110 },
    ];
    // Reproduce el síntoma SIN los filtros (contando el 29 y con target null en el 28):
    let inGoal = 0, out = 0, noData = 0;
    for (const r of rows) {
      const st = classifyManualDayStatus(r.kcalIng, r.target, r.rMin, r.rMax);
      if (st === 'goal') inGoal++; else if (st === 'out') out++; else noData++;
    }
    expect({ inGoal, out, noData }).toEqual({ inGoal: 0, out: 1, noData: 1 }); // 29 → out, 28 → nodata
  });

  test('DESPUÉS del fix (28 con target 2000, 29 excluido) → 1 objetivo · 0 fuera · 0 sin registro', () => {
    const rows: Row[] = [
      { date: '2026-10-28', isClosed: true, provider: 'manual', kcalIng: 1953, target: 2000, rMin: 90, rMax: 110 },
      { date: '2026-10-29', isClosed: false, provider: 'manual', kcalIng: 0, target: 2200, rMin: 90, rMax: 110 },
    ];
    expect(monthBreakdown(rows)).toEqual({ inGoal: 1, out: 0, noData: 0 });
  });

  test('wearable: el día en curso NO se excluye (sigue contando como siempre)', () => {
    // Un día wearable abierto no entra a este conteo manual, pero el predicado de exclusión debe
    // dejarlo pasar (lo cuenta la rama wearable de classifyDayCal, fuera de este test).
    expect(isOpenManualDayForStats(false, 'whoop')).toBe(false);
  });
});
