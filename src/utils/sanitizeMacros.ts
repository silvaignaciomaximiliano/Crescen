/**
 * sanitizeMacros — clamp nutrition values to valid persisted ranges.
 *
 * Extracted verbatim from RegistrarSheet.addItem so the manual/label onSave
 * paths can register food WITHOUT routing through addItem (which chains a
 * second Modal close and caused the iOS nested-modal freeze — see the
 * "Close FIRST" comments in RegistrarSheet). Pure function → unit-testable,
 * so the fix's numeric behavior is verified without reproducing the freeze.
 *
 * Ranges match addItem's original clamps:
 *   kcal 0–9999, prot/carb/fat 0–999, grams 1–9999 (min 1: a 0g record is meaningless).
 * Values are rounded to integers (same as addItem — food_logs stores integers).
 */
export interface SanitizedMacros {
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  gramos: number;
}

export function sanitizeMacros(
  kcal: number,
  prot: number,
  carb: number,
  fat: number,
  gramos: number,
): SanitizedMacros {
  return {
    kcal: Math.max(0, Math.min(Math.round(kcal), 9999)),
    prot: Math.max(0, Math.min(Math.round(prot), 999)),
    carb: Math.max(0, Math.min(Math.round(carb), 999)),
    fat: Math.max(0, Math.min(Math.round(fat), 999)),
    gramos: Math.max(1, Math.min(Math.round(gramos), 9999)),
  };
}
