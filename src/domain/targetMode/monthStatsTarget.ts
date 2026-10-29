/**
 * monthStatsTarget — predicados PUROS del resumen mensual en modo objetivo (provider 'manual').
 *
 * Dos reglas que antes vivían inline en ProgresoScreen y producían el bug
 * "0 en objetivo · 1 fuera · 1 sin registro":
 *
 *  1) excludeOpenManualDay: el DÍA EN CURSO en modo objetivo NO cuenta en el resumen mensual. Un día
 *     manual abierto con ingesta parcial (o 0) caería en 'below' → se contaría como "fuera" aunque
 *     el día no haya terminado. Acotado a 'manual' A PROPÓSITO: en modo wearable el día en curso SÍ
 *     cuenta (no cambiamos su comportamiento).
 *
 *  2) classifyManualDayStatus: un día manual CERRADO con comidas y objetivo guardado NO es "sin
 *     registro" — se clasifica contra su snapshot caloric_target + rango. Sin objetivo (null/<=0) o
 *     sin ingesta → 'nodata' (sin registro), que es correcto.
 */
import { classifyTargetDay } from './classifyTargetDay';

/** Un día que debe EXCLUIRSE del resumen mensual por ser el día en curso de modo objetivo. */
export function isOpenManualDayForStats(isClosed: boolean, provider: string | null | undefined): boolean {
  return isClosed === false && provider === 'manual';
}

export type TargetDayStatus = 'goal' | 'out' | 'nodata';

/**
 * Clasifica un día de modo objetivo para el resumen (goal / out / nodata).
 * @param kcalIng       ingerido del día (null → nodata)
 * @param caloricTarget snapshot del objetivo del día (null/<=0 → nodata)
 * @param rangeMin/Max  snapshot del rango % del objetivo (default 90/110 en el caller)
 */
export function classifyManualDayStatus(
  kcalIng: number | null,
  caloricTarget: number | null | undefined,
  rangeMin: number,
  rangeMax: number,
): TargetDayStatus {
  if (kcalIng == null) return 'nodata';
  if (!caloricTarget || caloricTarget <= 0) return 'nodata';
  const res = classifyTargetDay(kcalIng, caloricTarget, rangeMin, rangeMax);
  if (!res.isValid) return 'nodata';
  return res.zone === 'in_goal' ? 'goal' : 'out';
}
