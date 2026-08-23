/**
 * Body metric validation — prevents data corruption from ambiguous units.
 *
 * RULES:
 * - Height: 50–250 cm. Rejects values outside range with a message.
 *   Common mistake: user enters meters (1.7) instead of cm (170).
 *   We do NOT auto-correct — adivinar lo que el usuario quiso decir
 *   es el patrón que produce datos corruptos.
 * - Weight: 20–300 kg.
 *
 * Returns null if valid, or an error message string if invalid.
 */

export function validateHeight(value: number): string | null {
  if (value < 50) return 'La altura debe estar en centímetros (ej: 170)';
  if (value > 250) return 'Altura fuera de rango (50–250 cm)';
  return null;
}

export function validateWeight(value: number): string | null {
  if (value < 20) return 'Peso fuera de rango (mínimo 20 kg)';
  if (value > 300) return 'Peso fuera de rango (máximo 300 kg)';
  return null;
}
