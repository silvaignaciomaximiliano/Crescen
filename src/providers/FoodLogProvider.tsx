/**
 * FoodLogProvider — singleton context for the current day's food log.
 *
 * Provides a single source of truth for foods registered today, shared by:
 * - HoyScreen (CRUD)
 * - DayClosureProvider (reads totals for summary upsert)
 * - CoachScreen (reads foods for AI context)
 *
 * Historical queries (getHistory) are exposed as a standalone function
 * that doesn't depend on the shared day state.
 *
 * Placement: ABOVE DayClosureProvider, BELOW WearableMetricsProvider
 * (needs cycleDateKey from wearable to know which day is "today").
 */
import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../hooks/useAuth';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { FoodItem } from '../types';
import { readCachedFoods, writeCachedFoods } from '../lib/offlineCache';
import { captureError, Sentry } from '../lib/sentry';
import { isNetworkError } from '../lib/isNetworkError';
import { todayKey } from '../utils/dateKeys';
import NetInfo from '@react-native-community/netinfo';

export interface DayLog {
  date: string;
  foods: FoodItem[];
}

// ─── Context value ───────────────────────────────────────────────────────────

export interface FoodLogContextValue {
  /** Current day's foods (live, shared across all consumers) */
  foods: FoodItem[];
  /** Whether initial load has completed */
  foodsLoaded: boolean;
  /** Whether the last load attempt failed (network error, Supabase error, offline without cache) */
  foodsLoadFailed: boolean;
  /** The date key being tracked (cycle-aligned). Undefined only during initial wearable sync. */
  dateKey: string | undefined;
  /** Add a food to today's log */
  addFood: (
    name: string, kcal: number, prot: number,
    carb: number, fat: number, gr: number,
    subItems?: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[],
    accumulate?: boolean,
    unit?: 'g' | 'ml',
    portionSizeG?: number | null,
  ) => Promise<false | void>;
  /** Remove a food from today's log */
  removeFood: (id: string) => Promise<void>;
  /** Get historical food logs for N days */
  getHistory: (days?: number) => Promise<DayLog[]>;
  /** Get user's unique food history (for search) */
  getUserFoods: () => { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[];
  /** Add a food to the local user history (optimistic) */
  addFoodToHistory: (name: string, kcal: number, prot: number, carb: number, fat: number, gr: number) => void;
}

const FoodLogContext = createContext<FoodLogContextValue | null>(null);

// ─── Public hook ─────────────────────────────────────────────────────────────

export function useFoodLogProvider(): FoodLogContextValue {
  const ctx = useContext(FoodLogContext);
  if (!ctx) throw new Error('useFoodLogProvider must be used within FoodLogProvider');
  return ctx;
}

// ─── Provider ────────────────────────────────────────────────────────────────

export function FoodLogProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { cycleDateKey, loading: metricsLoading } = useWearableMetrics();

  const [foods, setFoods] = useState<FoodItem[]>([]);
  const [foodsLoaded, setFoodsLoaded] = useState(false);
  const [foodsLoadFailed, setFoodsLoadFailed] = useState(false);
  const [dateKey, setDateKey] = useState<string | undefined>(cycleDateKey || undefined);
  const initialLoadDoneRef = useRef(false);
  const prevDateKeyRef = useRef(dateKey);

  // Sync with cycleDateKey when it becomes available or changes
  useEffect(() => {
    if (cycleDateKey && cycleDateKey !== dateKey) {
      setDateKey(cycleDateKey);
    }
  }, [cycleDateKey]);

  // Fallback: if wearable finished loading without providing cycleDateKey, use todayKey.
  // This covers: no wearable connected, or wearable has no row for today in DB.
  // Does NOT fire while metricsLoading is true — avoids racing the wearable sync.
  useEffect(() => {
    if (dateKey) return; // Already have a key
    if (cycleDateKey) return; // Wearable will provide it
    if (metricsLoading) return; // Still loading — wait for wearable to resolve
    // Wearable resolved without providing a dateKey — use calendar date
    setDateKey(todayKey());
  }, [dateKey, cycleDateKey, metricsLoading]);

  // Midnight rollover (only when wearable isn't managing the day)
  useEffect(() => {
    if (cycleDateKey) return; // Wearable manages the day
    if (metricsLoading) return; // Still resolving — don't override
    if (!dateKey) return;
    const checkDay = setInterval(() => {
      const current = todayKey();
      if (current !== dateKey) setDateKey(current);
    }, 60_000);
    return () => clearInterval(checkDay);
  }, [dateKey, cycleDateKey, metricsLoading]);

  // Load foods from cache + Supabase
  useEffect(() => {
    if (!user || !dateKey) { setFoods([]); setFoodsLoaded(!dateKey ? false : true); return; }

    const isDayChange = dateKey !== prevDateKeyRef.current;
    if (isDayChange) {
      initialLoadDoneRef.current = false;
      prevDateKeyRef.current = dateKey;
      setFoodsLoadFailed(false);
    }
    if (!initialLoadDoneRef.current) {
      setFoodsLoaded(false);
    }

    async function load() {
      setFoodsLoadFailed(false);

      // Step 1: Local cache (instant, offline)
      if (!initialLoadDoneRef.current) {
        const cached = await readCachedFoods(user!.id);
        if (cached && cached.dateKey === dateKey && cached.foods.length > 0) {
          setFoods(cached.foods.map((r: any) => ({
            id: r.id || `cache-${Math.random()}`,
            name: r.name, kcal: r.kcal, prot: r.prot,
            carb: r.carb, fat: r.fat, grPerServing: r.gr, servings: 1,
            unit: r.unit || undefined,
          })));
          setFoodsLoaded(true);
          initialLoadDoneRef.current = true;
        }
      }

      // Step 2: Revalidate from Supabase (skip if offline to avoid timeout delay)
      const netState = await NetInfo.fetch();
      const isOnline = netState.isConnected && netState.isInternetReachable !== false;

      if (!isOnline) {
        // Offline — don't attempt network call, just finalize with whatever we have
        if (!initialLoadDoneRef.current) { setFoods([]); setFoodsLoaded(true); setFoodsLoadFailed(true); initialLoadDoneRef.current = true; }
        return;
      }

      try {
        const { data, error } = await supabase
          .from('food_logs')
          .select('id, name, kcal, prot, carb, fat, gr, sub_items, servings, unit, portion_size_g')
          .eq('user_id', user!.id)
          .eq('date', dateKey)
          .order('created_at', { ascending: true });

        if (error || !data) {
          if (!initialLoadDoneRef.current) setFoods([]);
          setFoodsLoaded(true);
          setFoodsLoadFailed(true);
          initialLoadDoneRef.current = true;
          return;
        }

        const mapped = data.map((r: any) => ({
          id: r.id,
          name: r.name,
          kcal: r.kcal,
          prot: r.prot,
          carb: r.carb,
          fat: r.fat,
          grPerServing: r.gr,
          servings: r.servings || 1,
          unit: r.unit || undefined,
          portionSizeG: r.portion_size_g ?? null,
          subItems: r.sub_items ?? undefined,
        }));
        setFoods(mapped);
        setFoodsLoaded(true);
        setFoodsLoadFailed(false);
        initialLoadDoneRef.current = true;

        Sentry.addBreadcrumb({ category: 'food-log', message: `Loaded ${mapped.length} foods for ${dateKey}`, level: 'info' });

        // Persist to cache (only if dateKey is resolved — undefined would corrupt the cache)
        if (dateKey) {
          writeCachedFoods(user!.id, {
            dateKey,
            foods: data.map((r: any) => ({ id: r.id, name: r.name, kcal: r.kcal, prot: r.prot, carb: r.carb, fat: r.fat, gr: r.gr, unit: r.unit || undefined })),
          });
        }
      } catch {
        if (!initialLoadDoneRef.current) setFoods([]);
        setFoodsLoaded(true);
        setFoodsLoadFailed(true);
        initialLoadDoneRef.current = true;
      }
    }

    load();
    // Key by user?.id, NOT the user object: Supabase TOKEN_REFRESHED replaces the user object
    // periodically without a real user change; keying on the object re-ran this loader and could
    // re-hydrate foods from cache mid-session. user?.id only changes on a real login switch.
  }, [user?.id, dateKey]);

  // Ref for stable closure access
  const foodsRef = useRef(foods);
  foodsRef.current = foods;

  // ─── addFood ─────────────────────────────────────────────────────────────────

  const addFood = useCallback(async (
    name: string, kcal: number, prot: number,
    carb: number, fat: number, gr: number,
    subItems?: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[],
    accumulate?: boolean,
    unit?: 'g' | 'ml',
    portionSizeG?: number | null,
  ): Promise<false | void> => {
    if (!user || !dateKey) return;

    // Accumulate mode: update existing food with same name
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
      date: dateKey,
      name, kcal, prot, carb, fat, gr,
      servings: 1,
    };
    if (unit) payload.unit = unit;
    // Tamaño de una porción — solo lo mandan los caminos que lo tienen (búsqueda/DB, etiqueta).
    // El resto manda null/undefined y la fila queda sin porción definida (se ve como hoy).
    if (portionSizeG != null && portionSizeG > 0) payload.portion_size_g = portionSizeG;
    if (subItems && subItems.length > 0) {
      payload.sub_items = subItems;
    }

    const { data, error } = await supabase
      .from('food_logs')
      .insert(payload)
      .select('id')
      .single();

    if (error || !data) {
      // Distinguir red de bug real. Un fallo de red es el entorno del usuario (warning,
      // no floodear). Cualquier otro error del insert (columna inexistente, RLS, constraint,
      // 500) es un BUG que quiero ver en Sentry con el detalle real de Postgres en el TÍTULO
      // (message + code), no escondido en un tag ni disfrazado de "likely offline".
      const pgMessage = error?.message || 'no_data';
      const pgCode = (error as any)?.code as string | undefined;
      if (isNetworkError(pgMessage)) {
        captureError('Food registration failed (network)', {
          level: 'warning',
          tags: { source: 'food_log', reason: pgMessage },
        });
      } else {
        captureError(`Food insert failed: ${pgMessage}${pgCode ? ` [${pgCode}]` : ''}`, {
          level: 'error',
          tags: { source: 'food_log', ...(pgCode ? { pg_code: pgCode } : {}) },
          extra: { details: (error as any)?.details, hint: (error as any)?.hint },
        });
      }
      return false;
    }

    const item: FoodItem = {
      id: data.id,
      name, kcal, prot, carb, fat,
      grPerServing: gr,
      servings: 1,
      unit: unit || undefined,
      portionSizeG: (portionSizeG != null && portionSizeG > 0) ? portionSizeG : null,
      subItems,
    };
    setFoods(prev => {
      const updated = [...prev, item];
      writeCachedFoods(user.id, {
        dateKey,
        foods: updated.map(f => ({ id: f.id, name: f.name, kcal: f.kcal, prot: f.prot, carb: f.carb, fat: f.fat, gr: f.grPerServing, unit: f.unit })),
      });
      return updated;
    });
  }, [user, dateKey]);

  // ─── removeFood ──────────────────────────────────────────────────────────────

  const removeFood = useCallback(async (id: string) => {
    if (!user || !dateKey) return;

    // Guard: only allow removing from the current (open) day.
    // A closed day's food_logs must not be modified — the summary is frozen.
    // In practice the UI only shows foods for dateKey (open day), but this
    // prevents any code path from accidentally deleting a closed day's record.
    const { data: logRow } = await supabase
      .from('food_logs')
      .select('date')
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (!logRow || logRow.date !== dateKey) return;

    // Optimistic remove
    setFoods(prev => prev.filter(f => f.id !== id));

    const { error } = await supabase
      .from('food_logs')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      // Restore by reloading
      const { data } = await supabase
        .from('food_logs')
        .select('id, name, kcal, prot, carb, fat, gr, sub_items, servings, unit, portion_size_g')
        .eq('user_id', user.id)
        .eq('date', dateKey)
        .order('created_at', { ascending: true });
      if (data) {
        setFoods(data.map((r: any) => ({
          id: r.id, name: r.name, kcal: r.kcal,
          prot: r.prot, carb: r.carb, fat: r.fat,
          grPerServing: r.gr, servings: r.servings || 1, unit: r.unit || undefined, portionSizeG: r.portion_size_g ?? null, subItems: r.sub_items,
        })));
      }
    }
  }, [user, dateKey]);

  // ─── getHistory (standalone, not day-state-dependent) ────────────────────────

  const getHistory = useCallback(async (days = 7): Promise<DayLog[]> => {
    if (!user) return [];

    const today = new Date();
    const offset = today.getTimezoneOffset();
    const from = new Date(today.getTime() - offset * 60 * 1000 - (days - 1) * 86400 * 1000);
    const fromKey = from.toISOString().split('T')[0];
    const toKey = todayKey();

    const { data, error } = await supabase
      .from('food_logs')
      .select('id, name, kcal, prot, carb, fat, gr, date')
      .eq('user_id', user.id)
      .gte('date', fromKey)
      .lte('date', toKey)
      .order('date', { ascending: true });

    if (error || !data) return [];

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
  }, [user]);

  // ─── User food history (for search) ─────────────────────────────────────────

  const [userFoods, setUserFoods] = useState<{ name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[]>([]);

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
  }, [user?.id]);

  const addFoodToHistory = useCallback((name: string, kcal: number, prot: number, carb: number, fat: number, gr: number) => {
    setUserFoods(prev => {
      const key = name.toLowerCase();
      if (prev.some(f => f.name.toLowerCase() === key)) return prev;
      return [{ name, kcal, prot, carb, fat, gr }, ...prev];
    });
  }, []);

  const getUserFoods = useCallback(() => userFoods, [userFoods]);

  // ─── Stable context value ──────────────────────────────────────────────────

  const value: FoodLogContextValue = useMemo(() => ({
    foods,
    foodsLoaded,
    foodsLoadFailed,
    dateKey,
    addFood,
    removeFood,
    getHistory,
    getUserFoods,
    addFoodToHistory,
  }), [foods, foodsLoaded, foodsLoadFailed, dateKey, addFood, removeFood, getHistory, getUserFoods, addFoodToHistory]);

  return React.createElement(FoodLogContext.Provider, { value }, children);
}
