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
    // Capitalize first character (works with accented chars since we use charAt)
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(' ');
}

/**
 * Normalize a raw product name for display and storage.
 * @param maxWords - max words to keep (default 4 for OFF products, Infinity for manual entry)
 */
export function normalizeProductName(rawName: string, brand: string | null, maxWords = 4): string {
  let name = rawName.trim();
  if (!name) return 'Producto';

  // 1. Remove weight, packaging, format indicators
  name = name.replace(/\b\d+(?:[.,]\d+)?\s*(g|gr|kg|mg|ml|l|lt|cl|cc|oz|fl\.?\s*oz)\b/gi, '');
  name = name.replace(/\b(bolsa|caja|pack|botella|lata|sachet|barra|sobre|frasco|envase|unidad|un\.?|pote|tarro|tetra|doypack)\b/gi, '');
  name = name.replace(/\bx\s*\d+\b/gi, '');
  name = name.replace(/\bN°?\s*\d+\b/gi, '');
  name = name.replace(/\b\d+\s*(?:uni|porciones?|rebanadas?|tajadas?|rodajas?)\b/gi, '');

  // 2. Remove brand words from name (brand is stored separately)
  if (brand) {
    const brandWords = brand.split(/[\s,]+/).filter(w => w.length > 2);
    for (const bw of brandWords) {
      const escaped = bw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      name = name.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '');
    }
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

  return name || 'Producto';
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
