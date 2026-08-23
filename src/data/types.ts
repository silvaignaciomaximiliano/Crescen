// ─── Food V2 schema (453 items, macros always per 100g) ─────────────────────

export interface FoodV2 {
  id: string;
  tipo: string;
  subtipo: string;
  preparacion: string;
  /**
   * 'g' — gramos (sólidos, aceites, cucharadas)
   * 'ml' — mililitros (líquidos que el usuario mide por volumen: leche, jugos, bebidas)
   * 'porcion' — unidades discretas (huevos, rebanadas, etc.)
   *
   * Nota: porcion_default_g conserva su nombre por legacy, pero cuando unidad === 'ml'
   * el valor numérico representa mililitros (no gramos). Para líquidos con densidad ~1
   * la diferencia es despreciable (<3%).
   */
  unidad: 'g' | 'ml' | 'porcion';
  porcion_default_g: number;
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  ingredientes: string;
  aliases: string[];
}

/** Search result: unique Tipo-Subtipo pair */
export interface FoodSearchResult {
  tipo: string;
  subtipo: string;
  /** How many preparations available */
  preparaciones: number;
}

/** A specific preparation for a Tipo-Subtipo pair */
export interface FoodPreparacion {
  id: string;
  preparacion: string;
  unidad?: 'g' | 'ml' | 'porcion';
  porcion_default_g: number;
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  ingredientes: string;
}

// ─── Legacy types (kept for compatibility with food_logs table) ──────────────

export interface FoodItem {
  id: string;
  name: string;
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  grPerServing: number;
  servings: number;
  ref?: string;
  subItems?: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[];
}

export interface WhoopData {
  recovery: number | null;
  sleep: number | null;
  strain: number | null;
  kcalBurned: number | null; // null = no data, never coalesced to 0
  hrv: number;
  restingHr: number;
}

export interface UserProfile {
  name: string;
  email: string;
  weight: number;
  height: number;
  age: number;
  goal: 'deficit' | 'manten' | 'super';
  proteinPerKg: number;
}
