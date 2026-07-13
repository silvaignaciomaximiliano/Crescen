import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';

export interface SharedFood {
  name: string;
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  gr: number;
  usage_count: number;
}

/**
 * Hook para la base compartida de alimentos (crowdsourced).
 * Solo muestra alimentos con usage_count >= 2 (filtro anti-basura).
 * Permite agregar alimentos estimados por IA a la base compartida.
 */
export function useSharedFoods() {
  const [foods, setFoods] = useState<SharedFood[]>([]);
  const [loading, setLoading] = useState(true);

  // Cargar base compartida al iniciar (top 200 por uso)
  useEffect(() => {
    async function load() {
      const { data } = await supabase
        .from('shared_foods')
        .select('name, kcal, prot, carb, fat, gr, usage_count')
        .gte('usage_count', 2)
        .order('usage_count', { ascending: false })
        .limit(200);

      if (data) setFoods(data);
      setLoading(false);
    }

    load();
  }, []);

  /**
   * Agrega o incrementa un alimento en la base compartida.
   * Normaliza el nombre (lowercase, trim) para deduplicar.
   * Solo debe llamarse con datos estimados por IA (fuente confiable).
   */
  const contribute = useCallback(async (
    name: string, kcal: number, prot: number,
    carb: number, fat: number, gr: number
  ) => {
    const normalizedName = name.trim().toLowerCase();

    // Buscar si ya existe
    const { data: existing } = await supabase
      .from('shared_foods')
      .select('id, usage_count')
      .eq('normalized_name', normalizedName)
      .single();

    if (existing) {
      // Incrementar uso
      await supabase
        .from('shared_foods')
        .update({
          usage_count: existing.usage_count + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id);
    } else {
      // Crear nuevo
      await supabase
        .from('shared_foods')
        .insert({
          name: name.trim(),
          normalized_name: normalizedName,
          kcal, prot, carb, fat, gr,
          usage_count: 1,
          source: 'ai',
        });
    }

    // Refrescar si ahora tiene >=2 usos
    if (existing && existing.usage_count + 1 >= 2) {
      const updated = foods.find(f => f.name.toLowerCase() === normalizedName);
      if (updated) {
        setFoods(prev => prev.map(f =>
          f.name.toLowerCase() === normalizedName
            ? { ...f, usage_count: f.usage_count + 1 }
            : f
        ));
      } else {
        // Agregar a la lista local
        setFoods(prev => [...prev, { name: name.trim(), kcal, prot, carb, fat, gr, usage_count: 2 }]);
      }
    }
  }, [foods]);

  /**
   * Buscar en la base compartida por query.
   */
  const search = useCallback((query: string): SharedFood[] => {
    if (!query || query.length < 2) return [];
    const q = query.toLowerCase();
    return foods.filter(f => f.name.toLowerCase().includes(q));
  }, [foods]);

  return { foods, loading, contribute, search };
}
