/**
 * Validate nutrition label coherence.
 * Uses: 4 kcal/g protein, 4 kcal/g carbs, 9 kcal/g fat.
 */

export interface NutritionValidation {
  valid: boolean;
  calculatedKcal: number;
  declaredKcal: number;
  deviation: number; // percentage
  message: string | null;
}

/**
 * Check that declared calories are coherent with macros.
 * Tolerance: ~10%.
 */
export function validateCalorieCoherence(
  kcal: number, prot: number, carb: number, fat: number
): NutritionValidation {
  const calculated = (prot * 4) + (carb * 4) + (fat * 9);
  const deviation = calculated > 0 ? Math.abs(kcal - calculated) / calculated * 100 : 0;

  if (deviation <= 10 || kcal === 0) {
    return { valid: true, calculatedKcal: Math.round(calculated), declaredKcal: kcal, deviation: Math.round(deviation), message: null };
  }

  return {
    valid: false,
    calculatedKcal: Math.round(calculated),
    declaredKcal: kcal,
    deviation: Math.round(deviation),
    message: `Las calorías no coinciden con los macronutrientes (esperado ~${Math.round(calculated)} kcal). ¿Revisas los valores?`,
  };
}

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
