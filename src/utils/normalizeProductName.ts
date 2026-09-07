/**
 * Deterministic product name normalization (no AI, no latency).
 * Applied synchronously before persisting a product from OFF.
 *
 * Rules from NOMENCLATURA.md:
 * - Title Case (never ALL CAPS), respecting accented characters and ñ
 * - Connectors in lowercase (en, de, del, con, y, a, al, la, el, los, las, para, sin, por)
 * - Remove weight/packaging format ("400 GR", "Bolsa", "N°5", "Pack 6", "x12")
 * - Brand goes in its own field, never inside the name
 * - Trim + collapse multiple spaces
 * - Max 4 significant words
 */

const CONNECTORS = new Set(['en', 'de', 'del', 'con', 'y', 'a', 'al', 'la', 'el', 'los', 'las', 'para', 'sin', 'por']);

/**
 * Title Case that respects accented characters (á é í ó ú ü ñ).
 * Connectors go lowercase unless they are the first word.
 */
function toTitleCase(str: string): string {
  return str.toLowerCase().split(' ').map((word, idx) => {
    if (!word) return word;
    // Connectors lowercase (except first word)
    if (idx > 0 && CONNECTORS.has(word)) return word;
    // Capitalize the first letter of each hyphen-separated part so stylized brand
    // names survive: "coca-cola" → "Coca-Cola", not "Coca-cola".
    return word.split('-').map(part =>
      part ? part.charAt(0).toUpperCase() + part.slice(1) : part
    ).join('-');
  }).join(' ');
}

/**
 * Normalize a raw product name for display and storage.
 * @param maxWords - max words to keep (default 4 for OFF products, Infinity for manual entry)
 */
export function normalizeProductName(rawName: string, brand: string | null, maxWords = 4): string {
  // Fallback when normalization leaves nothing: prefer the brand (we always have
  // it in its own field) over a generic word. "Coca-Cola" beats "Producto".
  // Use the brand AS-IS (do NOT title-case it): OFF brands come already correctly
  // cased, and toTitleCase splits only on spaces, so it would break hyphenated or
  // stylized brands ("Coca-Cola" → "Coca-cola"). Only when there is no brand at
  // all do we use the generic label.
  const emptyFallback = brand?.trim() || 'Producto sin nombre';

  let name = rawName.trim();
  if (!name) return emptyFallback;

  // 1. Remove weight, packaging, format indicators
  name = name.replace(/\b\d+(?:[.,]\d+)?\s*(g|gr|kg|mg|ml|l|lt|cl|cc|oz|fl\.?\s*oz)\b/gi, '');
  name = name.replace(/\b(bolsa|caja|pack|botella|lata|sachet|barra|sobre|frasco|envase|unidad|un\.?|pote|tarro|tetra|doypack)\b/gi, '');
  name = name.replace(/\bx\s*\d+\b/gi, '');
  name = name.replace(/\bN°?\s*\d+\b/gi, '');
  name = name.replace(/\b\d+\s*(?:uni|porciones?|rebanadas?|tajadas?|rodajas?)\b/gi, '');

  // 2. Remove brand words from name (brand is stored separately) — GUARDED.
  // Removing the brand can gut the name: "Heineken 0.0" → "0.0", "Soprole 1+1" →
  // "1+1". Those surviving fragments are meaningless alone. So we only adopt the
  // brand-stripped result if it still contains at least one ALPHABETIC word (a
  // token with a real letter, accents/ñ included). "Coca-Cola Zero" → "Zero"
  // keeps a letter → strip applies. "Heineken 0.0" → "0.0" has no letter → keep
  // the full name. The brand-in-field stays regardless; this only affects the name.
  if (brand) {
    const brandWords = brand.split(/[\s,]+/).filter(w => w.length > 2);
    let candidate = name;
    for (const bw of brandWords) {
      const escaped = bw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      candidate = candidate.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '');
    }
    // A word is "alphabetic" if it has at least one letter (Unicode-aware).
    const hasAlphabeticWord = candidate
      .split(/[\s·]+/)
      .some(w => /\p{L}/u.test(w));
    if (hasAlphabeticWord) name = candidate;
    // else: keep the original name (with brand) — a nameless fragment is worse.
  }

  // 3. Trim + collapse spaces (before Title Case to avoid issues with multiple spaces)
  name = name.replace(/\s+/g, ' ').trim();

  // 4. Title Case (handles ALL CAPS, respects accents and ñ, lowercases connectors)
  name = toTitleCase(name);

  // 5. Remove leading/trailing punctuation artifacts
  name = name.replace(/^[·\-–—,.\s]+|[·\-–—,.\s]+$/g, '').trim();

  // 6. Max significant words (only truncate for OFF products, not user-written names)
  if (maxWords < Infinity) {
    const words = name.split(' ').filter(w => w.length > 0);
    if (words.length > maxWords) name = words.slice(0, maxWords).join(' ');
  }

  return name || emptyFallback;
}

/**
 * Minimal normalization for user-written names (manual entry).
 * Only applies Title Case + collapse spaces + trim.
 * Does NOT remove packaging words, brand, or limit word count.
 * The user wrote exactly what they meant.
 */
export function normalizeManualName(rawName: string): string {
  if (!rawName.trim()) return 'Producto';
  const collapsed = rawName.replace(/\s+/g, ' ').trim();
  return toTitleCase(collapsed);
}

/**
 * Build a search index string: lowercase, no accents.
 * Used for accent-insensitive local search.
 */
export function buildSearchIndex(name: string, brand: string | null): string {
  const parts = [name, brand || ''].join(' ');
  return parts
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
