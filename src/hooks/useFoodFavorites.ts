import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';

export interface FavItem {
  name: string;
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  gr: number;
  unit?: 'g' | 'ml';
}

export interface FoodFavorite {
  id: string;
  name: string;
  items: FavItem[];
}

export function useFoodFavorites() {
  const { user } = useAuth();
  const [favorites, setFavorites] = useState<FoodFavorite[]>([]);

  // Cargar favoritos desde Supabase
  useEffect(() => {
    if (!user) { setFavorites([]); return; }

    supabase
      .from('food_favorites')
      .select('id, name, items')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (data) {
          setFavorites(data.map(r => ({
            id: r.id,
            name: r.name,
            items: r.items as FavItem[],
          })));
        }
      });
  }, [user?.id]);

  const addFavorite = useCallback(async (name: string, items: FavItem[]) => {
    if (!user || !name.trim() || items.length === 0) return;

    const { data, error } = await supabase
      .from('food_favorites')
      .insert({
        user_id: user.id,
        name: name.trim(),
        items,
      })
      .select('id')
      .single();

    if (error || !data) return;

    setFavorites(prev => [{ id: data.id, name: name.trim(), items }, ...prev]);
  }, [user]);

  const removeFavorite = useCallback(async (id: string) => {
    if (!user) return;

    await supabase
      .from('food_favorites')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    setFavorites(prev => prev.filter(f => f.id !== id));
  }, [user]);

  const updateFavorite = useCallback(async (id: string, name: string, items: FavItem[]) => {
    if (!user) return;

    await supabase
      .from('food_favorites')
      .update({ name: name.trim(), items })
      .eq('id', id)
      .eq('user_id', user.id);

    setFavorites(prev => prev.map(f => f.id === id ? { ...f, name: name.trim(), items } : f));
  }, [user]);

  return { favorites, addFavorite, removeFavorite, updateFavorite };
}
