/**
 * Parse the `serving_size` field from Open Food Facts into a number (grams or ml).
 *
 * Examples:
 *   "30g" → 30
 *   "200 ml" → 200
 *   "1 barra (25g)" → 25
 *   "30 g (1 porción)" → 30
 *   "2 unidades (50g)" → 50
 *   undefined / not parseable → null
 */
export function parseServingSize(raw: string | undefined): number | null {
  if (!raw) return null;

  // Pattern: number followed by g, gr, ml, cl
  const match = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|ml|cl)\b/i);
  if (match) {
    return Math.round(parseFloat(match[1].replace(',', '.')));
  }

  // Pattern: number inside parentheses with unit: "(25g)", "(200ml)"
  const parenMatch = raw.match(/\((\d+(?:[.,]\d+)?)\s*(?:g|gr|ml|cl)\)/i);
  if (parenMatch) {
    return Math.round(parseFloat(parenMatch[1].replace(',', '.')));
  }

  // Last resort: standalone number > 5 and < 1000 (likely grams)
  const numMatch = raw.match(/\b(\d{2,3})\b/);
  if (numMatch) {
    const n = parseInt(numMatch[1], 10);
    if (n >= 5 && n <= 999) return n;
  }

  return null;
}
