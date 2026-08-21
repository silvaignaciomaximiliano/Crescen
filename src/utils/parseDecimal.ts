/**
 * Parse a user-input string as a decimal number.
 * Normalizes comma to dot (es-CL locale uses comma as decimal separator).
 *
 * Returns null when the input is not a valid number — never a default value.
 * Callers must handle null explicitly.
 *
 * @param str - raw string from a TextInput (e.g. "70,5" or "70.5" or "")
 * @returns the parsed number, or null if invalid/empty
 */
export function parseDecimal(str: string | undefined | null): number | null {
  if (!str || !str.trim()) return null;
  const normalized = str.replace(',', '.');
  const num = parseFloat(normalized);
  if (Number.isNaN(num)) return null;
  return num;
}
