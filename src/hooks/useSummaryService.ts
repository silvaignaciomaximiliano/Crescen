/**
 * Summary Service — CRUD layer for daily_energy_summaries.
 * Provides upsert, closure, and query operations with offline cache support.
 *
 * Read strategy:
 * 1. If offline → return cache (regardless of age).
 * 2. If online + cache fresh (< CACHE_TTL_MS) → return cache, revalidate in background.
 * 3. If online + cache expired (> CACHE_TTL_MS) → fetch blocking from Supabase.
 * 4. If online + no cache → fetch blocking from Supabase.
 *
 * Write-through: closeDay updates the local cache inline to prevent stale reads.
 * cacheVersion: incremented on every cache write — consumers re-render when data changes.
 */
import { useState, useCallback, useMemo } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { DailyEnergySummary, DailyEnergySummaryRow, rowToSummary } from '../domain/energySummary/types';
import { readCachedSummaries, writeCachedSummaries } from '../lib/offlineCache';
import { Sentry, captureError } from '../lib/sentry';
import type { ActiveDay } from '../domain/energySummary/types';

/** Cache TTL: if older than this, fetch blocking instead of returning stale.
 * 5 minutes is generous — covers SQL corrections and multi-device updates
 * within a reasonable window while keeping Progreso snappy. */
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface SummaryServiceAPI {
  /** Fetch summaries for a date range (cache-first). Returns null if table is empty (fallback to crude). */
  getSummaries(fromDate: string, toDate: string): Promise<DailyEnergySummary[] | null>;

  /** Upsert the current day's open row */
  upsertCurrentDay(data: {
    provider: ActiveDay['provider'];
    windowStart: Date;
    windowEnd: Date | null;
    derivedDate: string;
    kcalBurned: number | null;
    kcalIngested: number | null;
    protIngested: number | null;
    carbIngested?: number | null;
    protGoal: number | null;
    carbGoal?: number | null;
    protRangeMin?: number;
    protRangeMax?: number;
    carbRangeMin?: number;
    carbRangeMax?: number;
    goal: string;
    balanceMin: number;
    balanceMax: number;
    caloricTarget?: number | null;
    caloriesCompleteness?: string | null;
  }): Promise<void>;

  /** Close a specific day */
  closeDay(derivedDate: string, finalValues: {
    kcalBurned: number | null;
    kcalIngested?: number | null;
    protIngested?: number | null;
    carbIngested?: number | null;
    windowEnd: Date;
    protRangeMin?: number | null;
    protRangeMax?: number | null;
    carbRangeMin?: number | null;
    carbRangeMax?: number | null;
    carbGoal?: number | null;
    protGoal?: number | null;
    caloriesCompleteness?: string | null;
  }): Promise<void>;

  /** Corrige el kcal_burned de un día YA CERRADO (cierre temprano + corrección post-cierre).
   *  Solo toca kcal_burned (balance/clasificación se derivan en lectura; completeness Whoop no
   *  depende del gasto). Write-through al cache. */
  updateClosedDayBurned(derivedDate: string, kcalBurned: number | null): Promise<boolean>;

  /** Close all pending days before a given date (used on config change). Returns count closed. */
  closePendingDays(beforeDate: string): Promise<number>;

  /** Update open day's config (goal/ranges) — only affects the non-closed row.
   * caloricTarget opcional: modo objetivo (sin wearable) — snapshot del objetivo del día. */
  updateOpenDayConfig(derivedDate: string, config: {
    goal: string;
    balanceMin: number;
    balanceMax: number;
    caloricTarget?: number | null;
  }): Promise<void>;

  /** Incremented on every cache write. Consumers can depend on this to re-render. */
  cacheVersion: number;
}

export function useSummaryService(): SummaryServiceAPI {
  const { user } = useAuth();
  const [cacheVersion, setCacheVersion] = useState(0);

  /** Write to cache and bump version (triggers re-render in consumers). */
  const writeCacheAndBump = useCallback(async (userId: string, data: { summaries: DailyEnergySummaryRow[]; fetchedAt: string }) => {
    await writeCachedSummaries(userId, data);
    setCacheVersion(v => v + 1);
  }, []);

  /**
   * Fetch summaries for a date range.
   * Strategy:
   * - Offline: return cache regardless of age.
   * - Online + cache fresh (< TTL): return cache, revalidate background.
   * - Online + cache expired (> TTL): fetch blocking.
   * - Online + no cache: fetch blocking.
   */
  const getSummaries = useCallback(async (fromDate: string, toDate: string): Promise<DailyEnergySummary[] | null> => {
    if (!user) return null;

    // Step 1: Read cache
    const cached = await readCachedSummaries(user.id);
    let cachedResult: DailyEnergySummary[] | null = null;
    if (cached && cached.summaries.length > 0) {
      const filtered = cached.summaries.filter(
        r => r.derived_date >= fromDate && r.derived_date <= toDate
      );
      if (filtered.length > 0) {
        cachedResult = filtered.map(rowToSummary);
      }
    }

    // Step 2: Check connectivity
    const netState = await NetInfo.fetch();
    const isOnline = netState.isConnected && netState.isInternetReachable !== false;

    if (!isOnline) {
      // Offline → return cache regardless of age (better than nothing)
      Sentry.addBreadcrumb({ category: 'summaries', message: `getSummaries OFFLINE: returning cache (${cachedResult?.length ?? 0} rows)`, level: 'info' });
      return cachedResult;
    }

    // Step 3: Check TTL
    const cacheAge = cached?.fetchedAt ? Date.now() - new Date(cached.fetchedAt).getTime() : Infinity;
    const cacheExpired = cacheAge > CACHE_TTL_MS;

    if (cachedResult && !cacheExpired) {
      // Fresh cache covers range → return immediately, revalidate in background
      const earliestCached = cached!.summaries.reduce((min, r) => r.derived_date < min ? r.derived_date : min, 'z');
      const cacheCoversRange = earliestCached <= fromDate;

      if (cacheCoversRange) {
        Sentry.addBreadcrumb({ category: 'summaries', message: `getSummaries: fresh cache (${Math.round(cacheAge / 1000)}s), revalidating bg`, level: 'info' });
        revalidateFromSupabase(user.id, fromDate, toDate, writeCacheAndBump);
        return cachedResult;
      }
    }

    // Cache expired, partial, or missing → fetch blocking
    Sentry.addBreadcrumb({ category: 'summaries', message: `getSummaries: ${cacheExpired ? 'cache expired' : cachedResult ? 'cache partial' : 'no cache'}, fetching blocking`, level: 'info' });
    return await fetchAndCacheSummaries(user.id, fromDate, toDate, writeCacheAndBump);
  }, [user, writeCacheAndBump]);

  /**
   * Upsert the current day's open row.
   */
  const upsertCurrentDay = useCallback(async (data: {
    provider: ActiveDay['provider'];
    windowStart: Date;
    windowEnd: Date | null;
    derivedDate: string;
    kcalBurned: number | null;
    kcalIngested: number | null;
    protIngested: number | null;
    carbIngested?: number | null;
    protGoal: number | null;
    carbGoal?: number | null;
    protRangeMin?: number;
    protRangeMax?: number;
    carbRangeMin?: number;
    carbRangeMax?: number;
    goal: string;
    balanceMin: number;
    balanceMax: number;
    caloricTarget?: number | null;
    caloriesCompleteness?: string | null;
  }): Promise<void> => {
    if (!user) return;

    const payload: Record<string, any> = {
      user_id: user.id,
      provider: data.provider,
      window_start: data.windowStart.toISOString(),
      window_end: data.windowEnd?.toISOString() ?? null,
      derived_date: data.derivedDate,
      kcal_burned: data.kcalBurned,
      prot_goal: data.protGoal,
      carb_goal: data.carbGoal ?? null,
      prot_range_min: data.protRangeMin ?? null,
      prot_range_max: data.protRangeMax ?? null,
      carb_range_min: data.carbRangeMin ?? null,
      carb_range_max: data.carbRangeMax ?? null,
      goal: data.goal,
      balance_min: data.balanceMin,
      balance_max: data.balanceMax,
      caloric_target: data.caloricTarget ?? null,
      calories_completeness: data.caloriesCompleteness ?? null,
      is_closed: false,
      origin: 'live',
    };

    if (data.kcalIngested !== null) payload.kcal_ingested = data.kcalIngested;
    if (data.protIngested !== null) payload.prot_ingested = data.protIngested;
    if (data.carbIngested !== null && data.carbIngested !== undefined) payload.carb_ingested = data.carbIngested;

    await supabase
      .from('daily_energy_summaries')
      .upsert(payload, { onConflict: 'user_id,derived_date' });
  }, [user]);

  /**
   * Close a specific day by setting is_closed=true and final values.
   * WRITE-THROUGH: also updates the local cache so PROGRESO reflects the closure immediately.
   */
  const closeDay = useCallback(async (derivedDate: string, finalValues: {
    kcalBurned: number | null;
    kcalIngested?: number | null;
    protIngested?: number | null;
    carbIngested?: number | null;
    windowEnd: Date;
    /** Snapshot ranges — written only if the row doesn't already have them.
     *  Prevents days closed by sweep (user offline 2+ days) from losing their config. */
    protRangeMin?: number | null;
    protRangeMax?: number | null;
    carbRangeMin?: number | null;
    carbRangeMax?: number | null;
    carbGoal?: number | null;
    protGoal?: number | null;
    caloriesCompleteness?: string | null;
  }): Promise<void> => {
    if (!user) return;

    const updatePayload: Record<string, any> = {
      kcal_burned: finalValues.kcalBurned,
      window_end: finalValues.windowEnd.toISOString(),
      is_closed: true,
      closed_at: new Date().toISOString(),
    };
    if (finalValues.kcalIngested !== undefined) updatePayload.kcal_ingested = finalValues.kcalIngested;
    if (finalValues.protIngested !== undefined) updatePayload.prot_ingested = finalValues.protIngested;
    if (finalValues.carbIngested !== undefined) updatePayload.carb_ingested = finalValues.carbIngested;
    // Snapshot ranges: fill only if provided (caller passes them when the row was missing them)
    if (finalValues.protRangeMin != null) updatePayload.prot_range_min = finalValues.protRangeMin;
    if (finalValues.protRangeMax != null) updatePayload.prot_range_max = finalValues.protRangeMax;
    if (finalValues.carbRangeMin != null) updatePayload.carb_range_min = finalValues.carbRangeMin;
    if (finalValues.carbRangeMax != null) updatePayload.carb_range_max = finalValues.carbRangeMax;
    if (finalValues.carbGoal !== undefined) updatePayload.carb_goal = finalValues.carbGoal;
    if (finalValues.protGoal != null) updatePayload.prot_goal = finalValues.protGoal;
    // Calorie completeness: snapshot at close time. Preserves the state for Progreso history.
    if (finalValues.caloriesCompleteness !== undefined) updatePayload.calories_completeness = finalValues.caloriesCompleteness;

    await supabase
      .from('daily_energy_summaries')
      .update(updatePayload)
      .eq('user_id', user.id)
      .eq('derived_date', derivedDate)
      .eq('is_closed', false);

    // ─── Write-through: update local cache with final values ─────────────────
    try {
      const cached = await readCachedSummaries(user.id);
      if (cached && cached.summaries.length > 0) {
        const idx = cached.summaries.findIndex(r => r.derived_date === derivedDate);
        if (idx >= 0) {
          // Update existing entry in cache with closed values
          const row = { ...cached.summaries[idx], ...updatePayload };
          cached.summaries[idx] = row as DailyEnergySummaryRow;
        }
        // Always update fetchedAt so TTL resets
        await writeCacheAndBump(user.id, { summaries: cached.summaries, fetchedAt: new Date().toISOString() });
      }
    } catch {
      // Cache write failed — non-critical, next getSummaries will fetch fresh
    }
  }, [user, writeCacheAndBump]);

  /**
   * Corrige el kcal_burned de un día YA CERRADO (a diferencia de closeDay, que filtra is_closed=false).
   *
   * Contexto: con el cierre temprano, un día se cierra apenas Whoop entrega cycle_ended_at, con el
   * valor provisorio. Si un sync posterior (dentro de la ventana de corrección) trae un gasto distinto,
   * hay que mover el número del summary. NO reabre el día (is_closed sigue true).
   *
   * Qué se actualiza y qué NO (verificado):
   * - kcal_burned: el valor nuevo. ÚNICO dato que cambia.
   * - balance / clasificación (déficit/mantención/superávit) / porcentaje: NO se almacenan — se
   *   computan en lectura (classifyEnergyBalance) desde kcal_burned/kcal_ingested. Al corregir el
   *   número y re-leer, la etiqueta se recalcula sola. No hay "número nuevo con etiqueta vieja".
   * - calories_completeness: para Whoop es siempre 'complete' (solo Health Connect lo deriva del
   *   gasto). Un cambio de kcal Whoop NO lo altera → NO se toca.
   * - kcal_ingested / prot / carb: ingesta, no dependen del wearable → NO se tocan.
   * Write-through al cache, igual que closeDay, para que Progreso re-lea el valor nuevo sin fetch.
   */
  const updateClosedDayBurned = useCallback(async (derivedDate: string, kcalBurned: number | null): Promise<boolean> => {
    if (!user) return false;

    // NOTE: desde el CLIENTE (rol authenticated) este UPDATE sobre una fila is_closed=true es
    // RECHAZADO por el trigger trg_prevent_closed_update (migration_daily_energy_summaries.sql) —
    // solo service_role lo bypassa. Por eso la corrección real de días cerrados se hará vía edge
    // function con service_role (diseño pendiente). Acá, como mínimo, DEJAMOS DE TRAGAR el error:
    // capturamos { error } y lo reportamos. Devolvemos boolean para que el llamador no emita un
    // breadcrumb de "corregido" cuando en realidad falló.
    const { error } = await supabase
      .from('daily_energy_summaries')
      .update({ kcal_burned: kcalBurned, updated_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .eq('derived_date', derivedDate)
      .eq('is_closed', true); // SOLO días cerrados — el gemelo de closeDay que filtra is_closed=false

    if (error) {
      captureError(`updateClosedDayBurned failed (${derivedDate}): ${error.message}`, {
        level: 'warning',
        tags: { source: 'summary_service', action: 'update_closed_day_burned' },
        extra: { derivedDate, kcalBurned, code: error.code, message: error.message },
      });
      return false;
    }

    // Write-through: reflejar el número nuevo en el cache local (si no, Progreso serviría el viejo).
    try {
      const cached = await readCachedSummaries(user.id);
      if (cached && cached.summaries.length > 0) {
        const idx = cached.summaries.findIndex(r => r.derived_date === derivedDate);
        if (idx >= 0) {
          cached.summaries[idx] = { ...cached.summaries[idx], kcal_burned: kcalBurned } as DailyEnergySummaryRow;
          await writeCacheAndBump(user.id, { summaries: cached.summaries, fetchedAt: new Date().toISOString() });
        }
      }
    } catch {
      // Cache write failed — non-critical, next getSummaries will fetch fresh
    }
    return true;
  }, [user, writeCacheAndBump]);

  /**
   * Close all pending (open) days before a given date.
   */
  const closePendingDays = useCallback(async (beforeDate: string): Promise<number> => {
    if (!user) return 0;

    const { data, error } = await supabase
      .from('daily_energy_summaries')
      .update({
        is_closed: true,
        closed_at: new Date().toISOString(),
      })
      .eq('user_id', user.id)
      .eq('is_closed', false)
      .lt('derived_date', beforeDate)
      .select('id');

    if (error || !data) return 0;
    return data.length;
  }, [user]);

  /**
   * Update the open day's config (goal/ranges).
   */
  const updateOpenDayConfig = useCallback(async (derivedDate: string, config: {
    goal: string;
    balanceMin: number;
    balanceMax: number;
    caloricTarget?: number | null;
  }): Promise<void> => {
    if (!user) return;

    const patch: Record<string, any> = {
      goal: config.goal,
      balance_min: config.balanceMin,
      balance_max: config.balanceMax,
    };
    // Modo objetivo: snapshot del objetivo de calorías del día en la fila abierta. Solo cuando
    // viene (undefined → no tocar; el modo wearable no lo manda).
    if (config.caloricTarget !== undefined) patch.caloric_target = config.caloricTarget;

    await supabase
      .from('daily_energy_summaries')
      .update(patch)
      .eq('user_id', user.id)
      .eq('derived_date', derivedDate)
      .eq('is_closed', false);
  }, [user]);

  return useMemo(() => ({
    getSummaries, upsertCurrentDay, closeDay, updateClosedDayBurned, closePendingDays, updateOpenDayConfig, cacheVersion,
  }), [getSummaries, upsertCurrentDay, closeDay, updateClosedDayBurned, closePendingDays, updateOpenDayConfig]);
}

// ─── Module-level helpers (no hooks, no closures over component state) ───────

/** Fetch from Supabase and update cache. Returns summaries or null. */
async function fetchAndCacheSummaries(
  userId: string,
  fromDate: string,
  toDate: string,
  writeFn: (userId: string, data: { summaries: DailyEnergySummaryRow[]; fetchedAt: string }) => Promise<void>,
): Promise<DailyEnergySummary[] | null> {
  try {
    const { data, error } = await supabase
      .from('daily_energy_summaries')
      .select('*')
      .eq('user_id', userId)
      .gte('derived_date', fromDate)
      .lte('derived_date', toDate)
      .order('derived_date', { ascending: false });

    if (error) {
      Sentry.addBreadcrumb({ category: 'summaries', message: `fetchAndCache error: ${error.message}`, level: 'warning' });
      return null;
    }

    if (!data || data.length === 0) {
      Sentry.addBreadcrumb({ category: 'summaries', message: `fetchAndCache empty (${fromDate} → ${toDate})`, level: 'info' });
      return null;
    }

    const summaries = (data as DailyEnergySummaryRow[]).map(rowToSummary);

    // MERGE into cache: combine new rows with existing (newer rows win by derived_date)
    const existingCache = await readCachedSummaries(userId);
    const existingMap = new Map<string, DailyEnergySummaryRow>();
    if (existingCache?.summaries) {
      existingCache.summaries.forEach(r => existingMap.set(r.derived_date, r));
    }
    (data as DailyEnergySummaryRow[]).forEach(r => existingMap.set(r.derived_date, r));

    await writeFn(userId, {
      summaries: [...existingMap.values()],
      fetchedAt: new Date().toISOString(),
    });

    return summaries;
  } catch {
    return null;
  }
}

/** Background revalidation — updates cache and bumps version for next render. */
function revalidateFromSupabase(
  userId: string,
  fromDate: string,
  toDate: string,
  writeFn: (userId: string, data: { summaries: DailyEnergySummaryRow[]; fetchedAt: string }) => Promise<void>,
): void {
  fetchAndCacheSummaries(userId, fromDate, toDate, writeFn).catch(() => {
    // Silently ignore — cache stays as-is
  });
}
