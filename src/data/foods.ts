import { FoodV2, FoodSearchResult, FoodPreparacion } from './types';
import foodsRaw from './foods-v2.json';

/**
 * The canonical food database — 453 items.
 * Macros are always per 100g. Use calcMacros() for portion-based values.
 */
export const FOODS: FoodV2[] = foodsRaw as FoodV2[];

// ─── Search Index (lazy, built on first search) ─────────────────────────────

interface SearchEntry {
  tipo: string;
  subtipo: string;
  tokens: string[];
  isPlato: boolean;
}

let _searchIndex: SearchEntry[] | null = null;
let _grouped: Record<string, FoodV2[]> | null = null;

/** Strip accents for search normalization */
function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function getSearchIndex(): SearchEntry[] {
  if (_searchIndex) return _searchIndex;
  const seen = new Set<string>();
  const entries: SearchEntry[] = [];
  for (const f of FOODS) {
    const key = `${f.tipo}||${f.subtipo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Defensive: aliases can be string, null, undefined, or array
    let aliases: string[] = [];
    if (Array.isArray(f.aliases)) {
      aliases = f.aliases;
    } else if (typeof f.aliases === 'string' && f.aliases) {
      aliases = [f.aliases];
    }
    const tokens: string[] = [
      stripAccents((f.tipo || '').toLowerCase()),
      stripAccents((f.subtipo || '').toLowerCase()),
    ];
    for (let i = 0; i < aliases.length; i++) {
      const a = aliases[i];
      if (typeof a === 'string' && a) tokens.push(stripAccents(a.toLowerCase()));
    }
    entries.push({ tipo: f.tipo, subtipo: f.subtipo, tokens, isPlato: f.id.startsWith('plato-') });
  }
  _searchIndex = entries;
  return entries;
}

function getGrouped(): Record<string, FoodV2[]> {
  if (_grouped) return _grouped;
  const map: Record<string, FoodV2[]> = {};
  for (const f of FOODS) {
    const key = `${f.tipo}||${f.subtipo}`;
    if (!map[key]) map[key] = [];
    map[key].push(f);
  }
  _grouped = map;
  return map;
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Search foods by query. Returns deduplicated Tipo-Subtipo pairs.
 */
export function searchFoods(query: string): FoodSearchResult[] {
  try {
    const q = stripAccents((query || '').toLowerCase().trim());
    if (!q || q.length < 2) return [];

    const index = getSearchIndex();

    // Score-based matching: exact word start > word boundary > substring
    const scored: { item: SearchEntry; score: number }[] = [];
    for (const item of index) {
      let bestScore = 0;
      for (const token of item.tokens) {
        if (!token) continue;
        if (token === q) { bestScore = Math.max(bestScore, 100); break; }
        if (token.startsWith(q)) { bestScore = Math.max(bestScore, 80); }
        else if ((' ' + token).includes(' ' + q)) { bestScore = Math.max(bestScore, 60); } // word boundary
        else if (token.includes(q)) { bestScore = Math.max(bestScore, 20); } // substring (e.g. "repollo" for "pollo")
      }
      if (bestScore > 0) scored.push({ item, score: bestScore });
    }

    // Sort by score desc, platos last, then alphabetically
    scored.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.item.isPlato !== b.item.isPlato) return a.item.isPlato ? 1 : -1;
      return a.item.subtipo.localeCompare(b.item.subtipo);
    });

    const grouped = getGrouped();
    return scored.slice(0, 15).map(({ item }) => {
      const key = `${item.tipo}||${item.subtipo}`;
      return {
        tipo: item.tipo,
        subtipo: item.subtipo,
        preparaciones: (grouped[key] || []).length,
      };
    });
  } catch (e) {
    console.warn('[searchFoods] error:', e);
    return [];
  }
}

/**
 * Get available preparations for a Tipo-Subtipo pair.
 */
export function getPreparaciones(tipo: string, subtipo: string): FoodPreparacion[] {
  const grouped = getGrouped();
  const key = `${tipo}||${subtipo}`;
  const items = grouped[key] || [];
  return items.map(f => ({
    id: f.id,
    preparacion: f.preparacion,
    unidad: f.unidad,
    porcion_default_g: f.porcion_default_g,
    kcal100: f.kcal100,
    prot100: f.prot100,
    carb100: f.carb100,
    fat100: f.fat100,
    ingredientes: f.ingredientes,
    fibra_100g: f.fibra_100g,
    tipo_valor: f.tipo_valor,
  }));
}

/**
 * Get a specific food by ID.
 */
export function getFoodById(id: string): FoodV2 | undefined {
  return FOODS.find(f => f.id === id);
}

// Re-export
export { calcMacros } from './calc';
export type { FoodV2, FoodSearchResult, FoodPreparacion } from './types';
