/**
 * currentDayFields — fuente ÚNICA del cálculo de los campos del DÍA EN CURSO.
 *
 * El día en curso se arma en DOS lugares del DayClosureProvider: el memo `currentDay` (lo que ve
 * HOY) y `ensureCurrentDayRow` (lo que se ESCRIBE en daily_energy_summaries). Históricamente eran
 * copias independientes y DIVERGIERON: el memo manejaba el modo objetivo (provider 'manual') bien,
 * pero la escritura usaba las ramas de wearable → la fila persistida quedaba con window_end a
 * medianoche (cerraba antes del corte 04:00) y caloric_target = nutriCaloricRef (null para un
 * usuario target). Esta función centraliza ese cálculo para que ambos caminos no vuelvan a diverger.
 *
 * PURA y testeable. No toca el comportamiento de Whoop/Apple/Health Connect:
 *   - windowEnd: whoop → cycleEnd (o null, ciclo activo); apple/HC → cycleEnd (que el sync fija a
 *     23:59:59) con fallback endOfDay(now) — equivalente a lo que ya hacían ambos caminos; manual →
 *     windowStart + 1 día (04:00 del día siguiente, el corte del modo objetivo).
 *   - balanceMin/Max: manual → rango del OBJETIVO (target_range_*, default 90/110); si no → el rango
 *     sobre el GASTO del perfil (balance_min/max), como siempre.
 *   - caloricTarget: manual → objetivo del USUARIO (caloricTarget); si no → referencia del nutri
 *     (nutriCaloricRef) o null.
 */

export interface CurrentDayProfileInput {
  /** 'deficit' | 'manten' | 'super' — goal del perfil (modo wearable). */
  goal: string;
  /** Rango sobre el gasto (modo wearable), como string del perfil. Opcional: en modo objetivo NO se
   *  usa (se usa targetRange). Los callers wearable lo garantizan no-nulo por sus guardas. */
  balanceMin?: string;
  balanceMax?: string;
  /** Modo objetivo: objetivo de calorías del usuario (string). */
  caloricTarget?: string;
  /** Modo objetivo: rango % del objetivo (default 90/110). */
  targetRangeMin?: string;
  targetRangeMax?: string;
  /** Referencia calórica del nutricionista (informativa, modo wearable/nutri). */
  nutriCaloricRef?: number;
}

export interface CurrentDayFields {
  windowEnd: Date | null;
  balanceMin: number;
  balanceMax: number;
  caloricTarget: number | null;
}

/** endOfDay LOCAL (23:59:59.999) — igual que el helper del provider. */
function endOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * Calcula windowEnd + los snapshots de rango/objetivo del día en curso.
 *
 * @param provider  provider resuelto ('whoop' | 'apple' | 'health_connect' | 'manual')
 * @param windowStart inicio de la ventana (ya resuelto por el caller: cycleStart o fallback)
 * @param cycleEnd  fin del ciclo Whoop / fin de día apple-HC (null = ciclo Whoop activo)
 * @param profile   campos del perfil necesarios para los snapshots
 * @param now       inyectable para tests (default = ahora) — solo usado en el fallback endOfDay
 */
export function computeCurrentDayFields(
  provider: 'whoop' | 'apple' | 'health_connect' | 'manual',
  windowStart: Date,
  cycleEnd: Date | null,
  profile: CurrentDayProfileInput,
  now: Date = new Date(),
): CurrentDayFields {
  const isTargetMode = provider === 'manual';

  const windowEnd: Date | null =
    provider === 'whoop'
      ? cycleEnd // null = ciclo Whoop activo (se respeta)
      : isTargetMode
        // MODO OBJETIVO: cierra a las 04:00 del día SIGUIENTE al inicio del bloque
        // (windowStart = 04:00 del día del bloque). NO endOfDay (medianoche): el corte es 04:00.
        ? (() => { const e = new Date(windowStart); e.setDate(e.getDate() + 1); return e; })()
        // Apple/HC: el sync fija cycleEnd a 23:59:59; fallback endOfDay(now) si faltara.
        : (cycleEnd ? cycleEnd : endOfDay(now));

  // Modo objetivo → rango del objetivo (target_range_*, default 90/110). Modo wearable → rango sobre
  // el gasto (balance_min/max); los callers wearable garantizan que existan por sus guardas, pero si
  // faltaran caemos a 90/100 (mismo default histórico) en vez de NaN.
  const balanceMin = isTargetMode
    ? parseFloat(profile.targetRangeMin || '90')
    : parseFloat(profile.balanceMin ?? '90');
  const balanceMax = isTargetMode
    ? parseFloat(profile.targetRangeMax || '110')
    : parseFloat(profile.balanceMax ?? '100');

  const caloricTarget: number | null = isTargetMode
    ? (profile.caloricTarget ? parseInt(profile.caloricTarget) : null)
    : (profile.nutriCaloricRef ?? null);

  return { windowEnd, balanceMin, balanceMax, caloricTarget };
}
