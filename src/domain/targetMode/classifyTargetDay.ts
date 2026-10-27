/**
 * classifyTargetDay — modo "Objetivo de calorías" (sin wearable).
 *
 * Clasifica un día contra el OBJETIVO de calorías del usuario (cuánto quiere comer), con un rango %
 * propio (target_range_min/max, default 90/110). A diferencia de classifyEnergyBalance, NO hay gasto
 * ni déficit/superávit: el eje es "comer el objetivo".
 *
 * Zonas (límites INCLUSIVOS, sin solape — mismo criterio que classifyEnergyBalance):
 *   pct <  rangeMin           → 'below'     (comió menos del objetivo)
 *   rangeMin <= pct <= rangeMax → 'in_goal'  (en objetivo)
 *   pct >  rangeMax           → 'over'      (se pasó del objetivo)
 *
 * pct = kcalIngested / caloricTarget * 100, redondeado UNA vez (como classifyEnergyBalance).
 *
 * PURA y testeable. Usada por:
 *   - Progreso (classifyDayCal en modo manual → estado del día cerrado)
 *   - HOY (estado del día en curso)
 */

export type TargetZone = 'below' | 'in_goal' | 'over';

export interface TargetDayResult {
  zone: TargetZone;
  /** Porcentaje redondeado — el mismo valor que se clasifica y se muestra. */
  displayPercent: number;
  /** Diferencia en kcal contra el objetivo: negativa = faltan; positiva = se pasó; 0 = justo. */
  deltaKcal: number;
  /** false cuando la entrada no es usable (sin objetivo o sin ingesta). */
  isValid: boolean;
}

/**
 * @param kcalIngested  calorías ingeridas del día (null/undefined → no usable)
 * @param caloricTarget objetivo de calorías del usuario (<=0 o null → no usable)
 * @param rangeMin      % mínimo del objetivo para "en objetivo" (default 90)
 * @param rangeMax      % máximo del objetivo para "en objetivo" (default 110)
 */
export function classifyTargetDay(
  kcalIngested: number | null | undefined,
  caloricTarget: number | null | undefined,
  rangeMin: number,
  rangeMax: number,
): TargetDayResult {
  // Sin objetivo o sin ingesta → no clasificable (Progreso lo tratará como 'nodata').
  if (caloricTarget == null || caloricTarget <= 0 || kcalIngested == null || !isFinite(kcalIngested)) {
    return { zone: 'below', displayPercent: 0, deltaKcal: 0, isValid: false };
  }
  const p = Math.round((kcalIngested / caloricTarget) * 100);
  const deltaKcal = Math.round(kcalIngested - caloricTarget);

  let zone: TargetZone;
  if (p < rangeMin) {
    zone = 'below';
  } else if (p <= rangeMax) {
    zone = 'in_goal';
  } else {
    zone = 'over';
  }

  return { zone, displayPercent: p, deltaKcal, isValid: true };
}

/** Default del rango del objetivo (simétrico: apuntar a comer el objetivo). */
export const TARGET_RANGE_DEFAULT_MIN = 90;
export const TARGET_RANGE_DEFAULT_MAX = 110;
