/**
 * Validate nutrition label plausibility.
 */

/**
 * Check plausible ranges per 100g.
 * - Macros can't sum more than 100g
 * - Calories can't exceed ~900 kcal/100g (pure fat)
 */
export function validatePlausibleRanges(
  kcal100: number, prot100: number, carb100: number, fat100: number
): string | null {
  if (prot100 + carb100 + fat100 > 105) {
    return 'Los macronutrientes suman más de 100g por porción de 100g.';
  }
  if (kcal100 > 920) {
    return 'Las calorías superan el máximo posible (~900 kcal/100g).';
  }
  if (prot100 < 0 || carb100 < 0 || fat100 < 0 || kcal100 < 0) {
    return 'Los valores no pueden ser negativos.';
  }
  return null;
}
