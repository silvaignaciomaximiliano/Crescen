/**
 * Open Food Facts API client.
 * Read-only, no authentication required.
 * User-Agent is mandatory per OFF terms.
 */

import { parseServingSize as parseServingSizeFromRaw } from '../utils/parseServingSize';

const OFF_BASE_URL = 'https://world.openfoodfacts.org/api/v2/product';
const USER_AGENT = 'Crescen/1.0 (contacto@crescen.app)';
const TIMEOUT_MS = 10_000;

// ─── Types ───────────────────────────────────────────────────────────────────

export interface OFFNutriments {
  'energy-kcal_100g'?: number;
  energy_100g?: number;
  proteins_100g?: number;
  carbohydrates_100g?: number;
  fat_100g?: number;
}

export interface OFFProduct {
  code: string;
  product_name: string;
  product_name_es?: string;
  brands?: string;
  categories?: string;
  categories_tags?: string[];
  serving_size?: string;
  nutrition_data_per?: string; // '100g' | '100ml' | other
  completeness?: number;
  data_quality_errors_tags?: string[];
  nutriments?: OFFNutriments;
}

export interface OFFApiResponse {
  status: 0 | 1;
  product?: OFFProduct;
}

/** Parsed macros from an OFF product, ready for display/storage */
export interface OFFMacros {
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  nutritionBase: '100g' | '100ml';
  servingG: number | null;
}

// ─── API ─────────────────────────────────────────────────────────────────────

/**
 * Fetch a product from Open Food Facts by barcode (GTIN).
 * Returns null if: not found (404), timeout, HTTP error, or status !== 1.
 */
export async function fetchProductByBarcode(gtin: string): Promise<OFFProduct | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const url = `${OFF_BASE_URL}/${gtin}.json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!res.ok) return null; // 404, 4xx, 5xx → null

    const data: OFFApiResponse = await res.json();
    if (data.status !== 1 || !data.product) return null;

    return data.product;
  } catch {
    clearTimeout(timeoutId);
    return null; // timeout, network error → null
  }
}

/**
 * Check if a product has all 4 macros (kcal, protein, carbs, fat).
 */
export function hasCompleteMacros(product: OFFProduct): boolean {
  if (!product.nutriments) return false;
  const n = product.nutriments;
  const kcal = n['energy-kcal_100g'] ?? (n.energy_100g != null ? n.energy_100g / 4.184 : undefined);
  return (
    kcal !== undefined &&
    n.proteins_100g !== undefined &&
    n.carbohydrates_100g !== undefined &&
    n.fat_100g !== undefined
  );
}

/**
 * Extract display name, prioritizing Spanish.
 */
export function getProductDisplayName(product: OFFProduct): string {
  return product.product_name_es?.trim() || product.product_name?.trim() || 'Producto sin nombre';
}

/**
 * Extract brand string (first brand if comma-separated).
 */
export function getProductBrand(product: OFFProduct): string | null {
  if (!product.brands) return null;
  const first = product.brands.split(',')[0].trim();
  return first || null;
}

/**
 * Extract parsed macros from an OFF product.
 * Returns null if macros are incomplete.
 */
export function extractMacros(product: OFFProduct): OFFMacros | null {
  if (!product.nutriments) return null;
  const n = product.nutriments;
  const kcal = n['energy-kcal_100g'] ?? (n.energy_100g != null ? Math.round(n.energy_100g / 4.184) : undefined);
  if (kcal === undefined || n.proteins_100g === undefined || n.carbohydrates_100g === undefined || n.fat_100g === undefined) {
    return null;
  }

  // Determine nutrition base (100g vs 100ml)
  const rawBase = product.nutrition_data_per?.toLowerCase().trim() ?? '100g';
  const nutritionBase: '100g' | '100ml' = rawBase.includes('ml') ? '100ml' : '100g';

  // Parse serving size
  const servingG = parseServingSizeFromRaw(product.serving_size);

  return {
    kcal100: Math.round(kcal),
    prot100: Math.round(n.proteins_100g * 10) / 10,
    carb100: Math.round(n.carbohydrates_100g * 10) / 10,
    fat100: Math.round(n.fat_100g * 10) / 10,
    nutritionBase,
    servingG,
  };
}
