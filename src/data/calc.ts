import { FoodV2 } from './types';

/**
 * Calculate macros for a given food and amount in grams.
 * All food values are per 100g — this scales to the actual amount.
 */
export function calcMacros(food: Pick<FoodV2, 'kcal100' | 'prot100' | 'carb100' | 'fat100'>, cantidadG: number) {
  const factor = cantidadG / 100;
  return {
    kcal: Math.round(food.kcal100 * factor),
    prot: parseFloat((food.prot100 * factor).toFixed(1)),
    carb: parseFloat((food.carb100 * factor).toFixed(1)),
    fat: parseFloat((food.fat100 * factor).toFixed(1)),
  };
}
