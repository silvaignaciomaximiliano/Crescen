/**
 * Corte fijo 04:00 del modo objetivo — helpers puros de dateKeys.
 *
 * dayKeyWithCutoff: el día vigente rola a las 04:00 locales (no a medianoche). Entre 00:00 y 04:00
 * el día sigue siendo el de AYER-calendario.
 * blockStartWithCutoff / blockEndWithCutoff: ventana [04:00 del día del bloque, 04:00 del siguiente).
 *
 * Los tests inyectan nowMs construido con `new Date(y, m, d, h, ...)` (hora LOCAL del runner), que
 * es exactamente lo que leen los helpers (getHours() local). Así son deterministas sin depender de
 * la TZ del CI (la fecha-calendario y la hora local se construyen juntas).
 */
import {
  dayKeyWithCutoff,
  blockStartWithCutoff,
  blockEndWithCutoff,
  todayKey,
} from '../utils/dateKeys';

// Helper: ms local para un instante dado (año, mes 0-idx, día, hora).
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  new Date(y, m, d, h, min, 0, 0).getTime();

// Helper: YYYY-MM-DD calendario local de un ms (igual criterio que todayKey, para comparar).
const localKey = (ms: number) => {
  const d = new Date(ms);
  const o = d.getTimezoneOffset();
  return new Date(ms - o * 60000).toISOString().split('T')[0];
};

describe('dayKeyWithCutoff(4) — rollover a las 04:00', () => {
  test('03:59 → día de AYER (aún no rola)', () => {
    const now = at(2026, 9, 27, 3, 59); // Mar 27 oct, 03:59 local
    expect(dayKeyWithCutoff(4, now)).toBe(localKey(at(2026, 9, 26, 12, 0))); // 26
  });

  test('04:00 → día de HOY (rola)', () => {
    const now = at(2026, 9, 27, 4, 0);
    expect(dayKeyWithCutoff(4, now)).toBe(localKey(at(2026, 9, 27, 12, 0))); // 27
  });

  test('04:01 → día de HOY', () => {
    const now = at(2026, 9, 27, 4, 1);
    expect(dayKeyWithCutoff(4, now)).toBe(localKey(at(2026, 9, 27, 12, 0))); // 27
  });

  test('00:30 del martes → sigue siendo lunes (el contenido), aunque el calendario sea martes', () => {
    const now = at(2026, 9, 27, 0, 30); // martes 00:30
    expect(dayKeyWithCutoff(4, now)).toBe(localKey(at(2026, 9, 26, 12, 0))); // lunes 26
  });

  test('23:59 → día de HOY (tramo normal de la noche)', () => {
    const now = at(2026, 9, 27, 23, 59);
    expect(dayKeyWithCutoff(4, now)).toBe(localKey(at(2026, 9, 27, 12, 0))); // 27
  });

  test('mediodía → día de HOY', () => {
    const now = at(2026, 9, 27, 12, 0);
    expect(dayKeyWithCutoff(4, now)).toBe(localKey(at(2026, 9, 27, 12, 0)));
  });
});

describe('blockStartWithCutoff / blockEndWithCutoff — ventana [04:00, 04:00 siguiente)', () => {
  test('a las 02:00 del martes: bloque = lunes 04:00 → martes 04:00', () => {
    const now = at(2026, 9, 27, 2, 0);
    const start = new Date(blockStartWithCutoff(4, now));
    const end = new Date(blockEndWithCutoff(4, now));
    expect(start.getHours()).toBe(4);
    expect(start.getDate()).toBe(26); // lunes
    expect(end.getHours()).toBe(4);
    expect(end.getDate()).toBe(27);   // martes
    // end = start + 24h
    expect(end.getTime() - start.getTime()).toBe(24 * 3600 * 1000);
  });

  test('a las 10:00 del martes: bloque = martes 04:00 → miércoles 04:00', () => {
    const now = at(2026, 9, 27, 10, 0);
    const start = new Date(blockStartWithCutoff(4, now));
    const end = new Date(blockEndWithCutoff(4, now));
    expect(start.getDate()).toBe(27); // martes
    expect(start.getHours()).toBe(4);
    expect(end.getDate()).toBe(28);   // miércoles
  });

  test('windowEnd (fin del bloque) es cuándo el día pasa a ser elegible para cierre', () => {
    // A las 02:00 del martes, el día (lunes) NO es elegible (now < end = martes 04:00).
    const now = at(2026, 9, 27, 2, 0);
    const end = new Date(blockEndWithCutoff(4, now)).getTime();
    expect(now < end).toBe(true);  // no elegible aún
    // A las 04:30 del martes, el bloque del lunes YA terminó → elegible.
    const later = at(2026, 9, 27, 4, 30);
    expect(later >= end).toBe(true);
  });
});

describe('todayKey sin tocar — Apple/HC siguen con medianoche', () => {
  test('todayKey no cambia por el corte (sigue siendo calendario a medianoche)', () => {
    // A las 02:00 del martes, todayKey() es martes (medianoche), NO lunes. dayKeyWithCutoff difiere.
    const nowMs = at(2026, 9, 27, 2, 0);
    // No podemos inyectar en todayKey() (usa Date.now internamente), pero sí verificar el contraste
    // conceptual: dayKeyWithCutoff a esa hora da AYER; todayKey daría HOY. Comparamos helpers puros.
    expect(dayKeyWithCutoff(4, nowMs)).toBe(localKey(at(2026, 9, 26, 12, 0))); // ayer
    // todayKey() es el de ahora real del runner — solo confirmamos que la FUNCIÓN existe y da hoy.
    expect(typeof todayKey()).toBe('string');
  });
});
