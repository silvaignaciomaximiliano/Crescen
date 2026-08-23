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
