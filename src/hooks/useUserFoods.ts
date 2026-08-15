/**
 * Hook for structured user-created foods (user_foods table).
 * Replaces the old free-text approach where foods were just strings in food_logs.
 * 
 * Each user food has: tipo, subtipo, preparacion, marca, macros per 100g, origen.
 * Deduplication is by normalized_key (tipo||subtipo||preparacion||marca).
 */
import { useState, useEffect, useCallback } from 'react';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { captureError } from '../lib/sentry';
import { reportEvent } from '../lib/sentryReport';

/**
 * Fire-and-forget: trigger background classification for a food with tipo = null.
 * Non-blocking, no error surfaced to user.
 */
async function triggerClassification(foodId: string) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-classify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ food_ids: [foodId] }),
    });
    if (!res.ok) {
      reportEvent({
        flow: 'classify', level: 'warning',
        title: '[CLASSIFY] Deferred single failed',
        provider: 'ai', outcome: 'failed',
        fingerprint: ['classify-single-error'],
        extra: { status: res.status, foodId },
      });
    }
  } catch { /* non-blocking */ }
}

export interface UserFood {
  id: string;
  tipo: string | null;
  subtipo: string;
  preparacion: string;
  marca: string | null;
  unidad: string;
  porcion_default_g: number;
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  origen: 'ai_estimate' | 'label' | 'user_adjusted' | 'off' | 'manual';
  normalized_key: string;
  gtin: string | null;
  nutrition_base: '100g' | '100ml';
}

export interface CreateUserFoodInput {
  tipo: string | null;
  subtipo: string;
  preparacion: string;
  marca?: string | null;
  unidad?: string;
  porcion_default_g: number;
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  origen: 'ai_estimate' | 'label' | 'user_adjusted' | 'off' | 'manual';
  gtin?: string | null;
  brand?: string | null;
  nutrition_base?: '100g' | '100ml';
}

/** Input for barcode-scanned products (tipo can be null, dedup by GTIN) */
export interface CreateUserFoodByGtinInput {
  gtin: string;
  tipo?: string | null;
  subtipo: string;
  preparacion?: string;
  marca?: string | null;
  unidad?: string;
  porcion_default_g: number;
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  origen: 'ai_estimate' | 'label' | 'user_adjusted' | 'off' | 'manual';
  nutrition_base?: '100g' | '100ml';
}

const VALID_TIPOS = [
  'Carne', 'Pescado y mariscos', 'Huevo', 'Lácteo', 'Fruta', 'Verdura',
  'Cereal', 'Legumbre', 'Fruto seco', 'Grasa', 'Bebida', 'Alcohol',
  'Preparación', 'Snack', 'Azúcar y dulces',
];

/** Build normalized dedup key */
function buildNormalizedKey(tipo: string | null, subtipo: string, preparacion: string, marca: string | null): string {
  const parts = [tipo || '_unclassified', subtipo, preparacion, marca || ''].map(s =>
    s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  );
  return parts.join('||');
}

/** Normalize subtipo: trim, collapse spaces, Title Case respecting connectors */
/** Normalize subtipo: Title Case + collapse spaces. No word removal (already cleaned by source). */
function normalizeSubtipo(s: string): string {
  const { normalizeManualName } = require('../utils/normalizeProductName');
  return normalizeManualName(s);
}

/** Normalize preparacion */
function normalizePreparacion(s: string): string {
  const trimmed = s.trim().replace(/\s+/g, ' ');
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function useUserFoods() {
  const { user } = useAuth();
  const [foods, setFoods] = useState<UserFood[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Load user foods on mount
  useEffect(() => {
    if (!user) { setFoods([]); setLoaded(true); return; }

    async function load() {
      const { data } = await supabase
        .from('user_foods')
        .select('*')
        .eq('user_id', user!.id)
        .order('updated_at', { ascending: false })
        .limit(300);

      if (data) setFoods(data as UserFood[]);
      setLoaded(true);
    }

    load();
  }, [user]);

  /**
   * Create or update a user food. Returns the food record.
   * If a food with the same normalized_key exists, updates it.
   */
  const upsertFood = useCallback(async (input: CreateUserFoodInput): Promise<UserFood | null> => {
    if (!user) return null;

    // Validate tipo only if provided (null = pending classification)
    if (input.tipo && !VALID_TIPOS.includes(input.tipo)) return null;

    const subtipo = normalizeSubtipo(input.subtipo);
    const preparacion = normalizePreparacion(input.preparacion);
    const marca = input.marca?.trim() || null;
    const normalized_key = buildNormalizedKey(input.tipo, subtipo, preparacion, marca);

    const payload = {
      user_id: user.id,
      tipo: input.tipo,
      subtipo,
      preparacion,
      marca,
      unidad: input.unidad || 'g',
      porcion_default_g: input.porcion_default_g,
      kcal100: input.kcal100,
      prot100: input.prot100,
      carb100: input.carb100,
      fat100: input.fat100,
      origen: input.origen,
      normalized_key,
    };

    const { data, error } = await supabase
      .from('user_foods')
      .upsert(payload, { onConflict: 'user_id,normalized_key' })
      .select('*')
      .single();

    if (error || !data) return null;

    // Update local state
    setFoods(prev => {
      const idx = prev.findIndex(f => f.normalized_key === normalized_key);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = data as UserFood;
        return updated;
      }
      return [data as UserFood, ...prev];
    });

    // Trigger background classification if tipo is null
    if (!input.tipo && data.id) {
      triggerClassification(data.id);
    }

    return data as UserFood;
  }, [user]);

  /**
   * Search user foods by query (accent-insensitive, case-insensitive).
   * Searches across: subtipo, preparacion, marca, and brand.
   */
  const search = useCallback((query: string): UserFood[] => {
    if (!query || query.length < 2) return [];
    const q = query.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return foods.filter(f => {
      const name = `${f.subtipo} ${f.preparacion} ${f.marca || ''}`.toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      return name.includes(q);
    }).slice(0, 10);
  }, [foods]);

  /**
   * Find a user food by GTIN (exact match, local search).
   * Returns the first match or null. Works offline (searches loaded array).
   */
  const findByGtin = useCallback((gtin: string): UserFood | null => {
    if (!gtin) return null;
    return foods.find(f => f.gtin === gtin) || null;
  }, [foods]);

  /**
   * Upsert a food by GTIN (barcode-scanned products).
   * Key differences from upsertFood:
   * - tipo CAN be null (product not yet classified)
   * - Dedup is by GTIN, not normalized_key
   * - Does NOT validate against VALID_TIPOS when tipo is null
   */
  const upsertFoodByGtin = useCallback(async (input: CreateUserFoodByGtinInput): Promise<UserFood | null> => {
    if (!user || !input.gtin) return null;

    // Validate tipo only if provided
    if (input.tipo && !VALID_TIPOS.includes(input.tipo)) return null;

    const subtipo = normalizeSubtipo(input.subtipo);
    const preparacion = normalizePreparacion(input.preparacion || 'Estándar');
    const marca = input.marca?.trim() || null;

    // normalized_key: include GTIN to guarantee uniqueness for barcode products
    // (avoids collision with normalized_key unique constraint on user_id,normalized_key)
    const normalized_key = input.tipo
      ? buildNormalizedKey(input.tipo, subtipo, preparacion, marca)
      : buildNormalizedKey(`_gtin_${input.gtin}`, subtipo, preparacion, marca);

    const payload = {
      user_id: user.id,
      gtin: input.gtin,
      tipo: input.tipo || null,
      subtipo,
      preparacion,
      marca,
      unidad: input.unidad || 'g',
      porcion_default_g: input.porcion_default_g,
      kcal100: input.kcal100,
      prot100: input.prot100,
      carb100: input.carb100,
      fat100: input.fat100,
      origen: input.origen,
      nutrition_base: input.nutrition_base || '100g',
      normalized_key,
    };

    // Manual upsert: check if GTIN exists, then update or insert.
    // PostgREST doesn't support ON CONFLICT with partial unique indexes.
    const { data: existing } = await supabase
      .from('user_foods')
      .select('id')
      .eq('user_id', user.id)
      .eq('gtin', input.gtin)
      .maybeSingle();

    let data: any = null;
    let error: any = null;

    if (existing) {
      // Update existing record
      const res = await supabase
        .from('user_foods')
        .update(payload)
        .eq('id', existing.id)
        .select('*')
        .single();
      data = res.data;
      error = res.error;
    } else {
      // Insert new record
      const res = await supabase
        .from('user_foods')
        .insert(payload)
        .select('*')
        .single();
      data = res.data;
      error = res.error;
    }

    if (error || !data) {
      // Log the error for diagnosis — never silently swallow
      captureError(`upsertFoodByGtin failed: ${error?.message || 'no data'}`, {
        level: 'error',
        tags: { source: 'user_foods', action: existing ? 'update' : 'insert' },
        extra: { gtin: input.gtin, errorCode: error?.code, errorDetails: error?.details },
      });
      return null;
    }

    // Update local state
    const newFood = data as UserFood;
    setFoods(prev => {
      const idx = prev.findIndex(f => f.gtin === input.gtin);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = newFood;
        return updated;
      }
      return [newFood, ...prev];
    });

    // Trigger background classification if tipo is null
    if (!input.tipo && newFood.id) {
      triggerClassification(newFood.id);
    }

    return newFood;
  }, [user]);

  /**
   * Delete a user food by ID. Returns true on success, false on failure.
   */
  const deleteFood = useCallback(async (foodId: string): Promise<boolean> => {
    if (!user) return false;

    const { error } = await supabase
      .from('user_foods')
      .delete()
      .eq('id', foodId)
      .eq('user_id', user.id);

    if (error) {
      captureError(`deleteFood failed: ${error.message}`, {
        level: 'error',
        tags: { source: 'user_foods', action: 'delete' },
        extra: { foodId, errorCode: error.code },
      });
      return false;
    }

    setFoods(prev => prev.filter(f => f.id !== foodId));
    return true;
  }, [user]);

  return { foods, loaded, upsertFood, upsertFoodByGtin, findByGtin, search, deleteFood };
}
