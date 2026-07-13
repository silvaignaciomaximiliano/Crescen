import React, { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { FoodItem } from '../types';

export function todayKey(): string {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}

/**
 * Calcula el date key basado en el inicio de un ciclo Whoop.
 * El "día" Whoop es cycle.start + 12h → fecha local.
 */
export function cycleToDateKey(cycleStart: string): string {
  const cycleDate = new Date(new Date(cycleStart).getTime() + 12 * 3600 * 1000);
  const offset = cycleDate.getTimezoneOffset();
  const local = new Date(cycleDate.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}

export interface DayLog {
  date:  string;
  foods: FoodItem[];
}

/**
 * @param overrideDateKey - Si se pasa, se usa en vez de la fecha local.
 *   Permite alinear con el ciclo Whoop.
 */
export function useFoodLog(overrideDateKey?: string) {
  const { user } = useAuth();
  const [foods,   setFoods]   = useState<FoodItem[]>([]);
  const [dateKey, setDateKey] = useState(overrideDateKey || todayKey());

  // Sync con overrideDateKey cuando cambia (ciclo Whoop cargado)
  useEffect(() => {
    if (overrideDateKey && overrideDateKey !== dateKey) {
      setDateKey(overrideDateKey);
    }
  }, [overrideDateKey]);

  // Fallback: update dateKey si no hay override y pasa medianoche
  useEffect(() => {
    if (overrideDateKey) return; // Whoop maneja el día
    const checkDay = setInterval(() => {
      const current = todayKey();
      if (current !== dateKey) {
        setDateKey(current);
      }
    }, 60_000);
    return () => clearInterval(checkDay);
  }, [dateKey, overrideDateKey]);

  // Cargar comidas del día desde Supabase
  useEffect(() => {
    if (!user) { setFoods([]); return; }

    async function load() {
      const { data, error } = await supabase
        .from('food_logs')
        .select('id, name, kcal, prot, carb, fat, gr, sub_items, servings')
        .eq('user_id', user!.id)
        .eq('date', dateKey)
        .order('created_at', { ascending: true });

      if (error || !data) { setFoods([]); return; }

      setFoods(data.map((r: any) => ({
        id:           r.id,
        name:         r.name,
        kcal:         r.kcal,
        prot:         r.prot,
        carb:         r.carb,
        fat:          r.fat,
        grPerServing: r.gr,
        servings:     r.servings || 1,
        subItems:     r.sub_items ?? undefined,
      })));
    }

    load();
  }, [user, dateKey]);

  // Ref to always have current foods (avoids stale closure in callbacks passed via ref)
  const foodsRef = useRef(foods);
  foodsRef.current = foods;

  const addFood = useCallback(async (
    name: string, kcal: number, prot: number,
    carb: number, fat: number, gr: number,
    subItems?: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[],
    accumulate?: boolean,
  ) => {
    if (!user) return;

    // Accumulate mode: if food with same name exists today, update it instead of creating new
    if (accumulate) {
      const existing = foodsRef.current.find(f => f.name === name);
      if (existing) {
        const newKcal = existing.kcal + kcal;
        const newProt = existing.prot + prot;
        const newCarb = existing.carb + carb;
        const newFat = existing.fat + fat;
        const newGr = existing.grPerServing + gr;
        const newServings = existing.servings + 1;

        const { error } = await supabase
          .from('food_logs')
          .update({ kcal: newKcal, prot: newProt, carb: newCarb, fat: newFat, gr: newGr, servings: newServings })
          .eq('id', existing.id);

        if (!error) {
          setFoods(prev => prev.map(f => f.id === existing.id
            ? { ...f, kcal: newKcal, prot: newProt, carb: newCarb, fat: newFat, grPerServing: newGr, servings: newServings }
            : f
          ));
        }
        return;
      }
    }

    const payload: any = {
      user_id: user.id,
      date:    dateKey,
      name, kcal, prot, carb, fat, gr,
      servings: 1,
    };
    if (subItems && subItems.length > 0) {
      payload.sub_items = subItems;
    }

    const { data, error } = await supabase
      .from('food_logs')
      .insert(payload)
      .select('id')
      .single();

    if (error || !data) return;

    const item: FoodItem = {
      id: data.id,
      name, kcal, prot, carb, fat,
      grPerServing: gr,
      servings: 1,
      subItems,
    };
    setFoods(prev => [...prev, item]);
  }, [user, dateKey]);

  const removeFood = useCallback(async (id: string) => {
    if (!user) return;

    // Optimistic remove
    setFoods(prev => prev.filter(f => f.id !== id));

    const { error } = await supabase
      .from('food_logs')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    // If delete failed, restore the item by reloading
    if (error) {
      const { data } = await supabase
        .from('food_logs')
        .select('id, name, kcal, prot, carb, fat, gr, sub_items, servings')
        .eq('user_id', user.id)
        .eq('date', dateKey)
        .order('created_at', { ascending: true });
      if (data) {
        setFoods(data.map((r: any) => ({
          id: r.id, name: r.name, kcal: r.kcal,
          prot: r.prot, carb: r.carb, fat: r.fat,
          grPerServing: r.gr, servings: r.servings || 1, subItems: r.sub_items,
        })));
      }
    }
  }, [user, dateKey]);

  // Historial: últimos N días
  const getHistory = useCallback(async (days = 7): Promise<DayLog[]> => {
    if (!user) return [];

    const today = new Date();
    const offset = today.getTimezoneOffset();
    const from = new Date(today.getTime() - offset * 60 * 1000 - (days - 1) * 86400 * 1000);
    const fromKey = from.toISOString().split('T')[0];
    const toKey = todayKey(); // Siempre usar hoy como límite superior

    const { data, error } = await supabase
      .from('food_logs')
      .select('id, name, kcal, prot, carb, fat, gr, date')
      .eq('user_id', user.id)
      .gte('date', fromKey)
      .lte('date', toKey)
      .order('date', { ascending: true });

    if (error || !data) return [];

    // Agrupar por fecha
    const map: Record<string, FoodItem[]> = {};
    for (let i = 0; i < days; i++) {
      const d = new Date(today.getTime() - offset * 60 * 1000 - i * 86400 * 1000);
      map[d.toISOString().split('T')[0]] = [];
    }

    for (const r of data) {
      if (!map[r.date]) map[r.date] = [];
      map[r.date].push({
        id: r.id, name: r.name, kcal: r.kcal,
        prot: r.prot, carb: r.carb, fat: r.fat,
        grPerServing: r.gr, servings: 1,
      });
    }

    return Object.entries(map)
      .map(([date, foods]) => ({ date, foods }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [user, dateKey]);

  // Alimentos únicos del historial del usuario (para buscador personal)
  const [userFoods, setUserFoods] = useState<{ name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[]>([]);

  // Carga inicial de userFoods (solo cuando cambia el usuario)
  useEffect(() => {
    if (!user) { setUserFoods([]); return; }

    async function loadUserFoods() {
      const { data } = await supabase
        .from('food_logs')
        .select('name, kcal, prot, carb, fat, gr')
        .eq('user_id', user!.id)
        .order('created_at', { ascending: false })
        .limit(200);

      if (!data) return;

      // Deduplicar por nombre (quedarse con el más reciente)
      const seen = new Set<string>();
      const unique: typeof data = [];
      for (const row of data) {
        const key = row.name.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(row);
        }
      }
      setUserFoods(unique);
    }

    loadUserFoods();
  }, [user]); // Solo re-carga cuando cambia el usuario, no en cada food change

  // Actualizar userFoods localmente cuando se agrega un alimento
  const addFoodToHistory = useCallback((name: string, kcal: number, prot: number, carb: number, fat: number, gr: number) => {
    setUserFoods(prev => {
      const key = name.toLowerCase();
      if (prev.some(f => f.name.toLowerCase() === key)) return prev;
      return [{ name, kcal, prot, carb, fat, gr }, ...prev];
    });
  }, []);

  const getUserFoods = useCallback(() => userFoods, [userFoods]);

  return { foods, addFood, removeFood, getHistory, getUserFoods, addFoodToHistory };
}
