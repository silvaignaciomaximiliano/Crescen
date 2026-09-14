import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';

export interface CachedEstimate {
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  grams: number;
}

/**
 * Caché persistente de estimaciones IA.
 * Guarda en Supabase tabla `ai_estimates_cache` por user_id + cache_key.
 * También mantiene un mapa in-memory para acceso instantáneo durante la sesión.
 */
export function useAiCache() {
  const { user } = useAuth();
  const [cache, setCache] = useState<Record<string, CachedEstimate>>({});

  // Cargar caché del usuario al iniciar
  useEffect(() => {
    if (!user) { setCache({}); return; }

    async function load() {
      const { data } = await supabase
        .from('ai_estimates_cache')
        .select('cache_key, kcal, prot, carb, fat, grams')
        .eq('user_id', user!.id);

      if (!data) return;
      const map: Record<string, CachedEstimate> = {};
      for (const row of data) {
        map[row.cache_key] = {
          kcal: row.kcal,
          prot: row.prot,
          carb: row.carb,
          fat: row.fat,
          grams: row.grams,
        };
      }
      setCache(map);
    }

    load();
  }, [user?.id]);

  const get = useCallback((key: string): CachedEstimate | null => {
    return cache[key] ?? null;
  }, [cache]);

  const set = useCallback(async (key: string, estimate: CachedEstimate) => {
    if (!user) return;

    // Actualizar in-memory inmediatamente
    setCache(prev => ({ ...prev, [key]: estimate }));

    // Persistir en Supabase (upsert por user_id + cache_key)
    await supabase
      .from('ai_estimates_cache')
      .upsert({
        user_id:   user.id,
        cache_key: key,
        kcal:      estimate.kcal,
        prot:      estimate.prot,
        carb:      estimate.carb,
        fat:       estimate.fat,
        grams:     estimate.grams,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,cache_key' });
  }, [user]);

  return { get, set };
}
