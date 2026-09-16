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
  unit?: 'g' | 'ml';
  /** Tamaño de UNA porción (en g o ml). Permite derivar el número de porciones como
   *  grPerServing / portionSizeG en HOY. Null/ausente = el registro no vino de un camino
   *  con porción definida (escáner, IA, manual, favoritos) → se muestra solo el total. */
  portionSizeG?: number | null;
  subItems?: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[];
}

export interface WhoopData {
  recovery: number | null; // 0-100, null = source doesn't provide or data not yet loaded
  sleep: number | null;    // 0-100, null = source doesn't provide or data not yet loaded
  strain: number | null;   // 0-21, null = source doesn't provide or data not yet loaded
  kcalBurned: number | null; // null = no data (read returned nothing), 0 is not a valid state
  hrv: number;
  restingHr: number;
}

export interface UserProfile {
  name: string;
  email: string;
  weight: number;         // kg
  height: number;         // cm
  age: number;
  goal: 'deficit' | 'manten' | 'super';
  proteinPerKg: number;
}
