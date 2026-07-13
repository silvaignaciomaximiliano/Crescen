// ─── Food V2 schema (453 items, macros always per 100g) ─────────────────────

export interface FoodV2 {
  id: string;
  tipo: string;
  subtipo: string;
  preparacion: string;
  unidad: 'g' | 'porcion';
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
  recovery: number;
  sleep: number;
  strain: number;
  kcalBurned: number;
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
