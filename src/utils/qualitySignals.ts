/**
 * Quality signal display for Open Food Facts data.
 * Returns a single line of text — always visible, never a blocking step.
 */

/**
 * Returns one line of text to display under the product macros.
 * Always returns something — all OFF data is collaborative.
 */
export function getQualityMessage(
  completeness: number | undefined,
  dataQualityErrors: string[] | undefined,
  kcal100: number,
  prot100: number,
  carb100: number,
  fat100: number,
): string {
  // Priority 1: low completeness or declared quality errors
  const low = (completeness ?? 0) < 0.5;
  const hasErrors = (dataQualityErrors?.length ?? 0) > 0;
  if (low || hasErrors) {
    return '⚠ Dato con baja completitud — verificar valores';
  }

  // Default: all OFF data is community-contributed
  return 'Revisa los valores antes de registrar';
}
