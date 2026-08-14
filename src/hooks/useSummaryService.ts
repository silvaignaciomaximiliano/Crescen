/**
 * Summary Service — CRUD layer for daily_energy_summaries.
 * Provides upsert, closure, and query operations with offline cache support.
 *
 * Read strategy (stale-while-revalidate):
 * 1. If offline → return cache immediately, skip remote.
 * 2. If online + cache exists → return cache immediately, revalidate in background.
 * 3. If online + no cache → await Supabase (blocking, first use only).
 */
import { useCallback, useMemo } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { DailyEnergySummary, DailyEnergySummaryRow, rowToSummary } from '../domain/energySummary/types';
import { readCachedSummaries, writeCachedSummaries } from '../lib/offlineCache';
import { Sentry } from '../lib/sentry';
import type { ActiveDay } from '../domain/energySummary/types';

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
  }): Promise<void>;

  /** Close a specific day */
  closeDay(derivedDate: string, finalValues: {
    kcalBurned: number | null;
    kcalIngested?: number | null;
    protIngested?: number | null;
    carbIngested?: number | null;
    windowEnd: Date;
  }): Promise<void>;

  /** Close all pending days before a given date (used on config change). Returns count closed. */
  closePendingDays(beforeDate: string): Promise<number>;

  /** Update open day's config (goal/ranges) — only affects the non-closed row */
  updateOpenDayConfig(derivedDate: string, config: {
    goal: string;
    balanceMin: number;
    balanceMax: number;
  }): Promise<void>;
}

export function useSummaryService(): SummaryServiceAPI {
  const { user } = useAuth();

  /**
   * Fetch summaries for a date range.
   * Strategy: stale-while-revalidate.
   * - If offline: return cache immediately (no network attempt).
   * - If online + cache: return cache immediately, revalidate in background for next read.
   * - If online + no cache: await Supabase (blocking, first use only).
   * - Returns null if no data available (signals caller to use crude recalculation).
   */
  const getSummaries = useCallback(async (fromDate: string, toDate: string): Promise<DailyEnergySummary[] | null> => {
    if (!user) return null;

    // Step 1: Read cache (always, fast ~1ms)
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
      // Offline → return cache immediately, no network attempt
      Sentry.addBreadcrumb({ category: 'summaries', message: `getSummaries OFFLINE: returning cache (${cachedResult?.length ?? 0} rows)`, level: 'info' });
      return cachedResult;
    }

    // Step 3: Online behavior
    if (cachedResult) {
      // Verify cache COVERS the requested range (not just overlaps)
      // If cache was written for a narrower range (e.g., "Semana"), it won't have older dates
      const cachedDates = new Set(cached!.summaries.map(r => r.derived_date));
      const hasRangeStart = cachedDates.has(fromDate) || [...cachedDates].some(d => d <= fromDate);
      // If the earliest cached date is after fromDate, cache is incomplete for this range
      const earliestCached = cached!.summaries.reduce((min, r) => r.derived_date < min ? r.derived_date : min, 'z');
      const cacheCoversRange = earliestCached <= fromDate;

      if (cacheCoversRange) {
        // Cache covers the range → return immediately, revalidate in background
        Sentry.addBreadcrumb({ category: 'summaries', message: `getSummaries: cache covers range (${cachedResult.length} rows), revalidating bg`, level: 'info' });
        revalidateFromSupabase(user.id, fromDate, toDate);
        return cachedResult;
      } else {
        // Cache is partial (from a narrower filter) → fetch blocking to avoid showing stale data
        Sentry.addBreadcrumb({ category: 'summaries', message: `getSummaries: cache partial (earliest=${earliestCached}, need=${fromDate}), fetching blocking`, level: 'info' });
        return await fetchAndCacheSummaries(user.id, fromDate, toDate);
      }
    }

    // No cache → must await Supabase (first use / after cache clear)
    Sentry.addBreadcrumb({ category: 'summaries', message: `getSummaries: no cache, awaiting Supabase`, level: 'info' });
    return await fetchAndCacheSummaries(user.id, fromDate, toDate);
  }, [user]);

  /**
   * Upsert the current day's open row.
   * Uses ON CONFLICT to handle idempotent calls (sync runs frequently).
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
      is_closed: false,
      origin: 'live',
    };

    // Only write food fields when foods are loaded (non-null).
    // Prevents overwriting real values with zero/null on early sync before foods load.
    if (data.kcalIngested !== null) payload.kcal_ingested = data.kcalIngested;
    if (data.protIngested !== null) payload.prot_ingested = data.protIngested;
    if (data.carbIngested !== null && data.carbIngested !== undefined) payload.carb_ingested = data.carbIngested;

    await supabase
      .from('daily_energy_summaries')
      .upsert(payload, { onConflict: 'user_id,derived_date' });
  }, [user]);

  /**
   * Close a specific day by setting is_closed=true and final values.
   */
  const closeDay = useCallback(async (derivedDate: string, finalValues: {
    kcalBurned: number | null;
    kcalIngested?: number | null;
    protIngested?: number | null;
    carbIngested?: number | null;
    windowEnd: Date;
  }): Promise<void> => {
    if (!user) return;

    const updatePayload: Record<string, any> = {
      kcal_burned: finalValues.kcalBurned,
      window_end: finalValues.windowEnd.toISOString(),
      is_closed: true,
      closed_at: new Date().toISOString(),
    };
    // Only write food fields if provided (not undefined). null = "no data" and is a valid write.
    // undefined = "caller didn't provide / query failed" → omit → DB retains previous value.
    if (finalValues.kcalIngested !== undefined) updatePayload.kcal_ingested = finalValues.kcalIngested;
    if (finalValues.protIngested !== undefined) updatePayload.prot_ingested = finalValues.protIngested;
    if (finalValues.carbIngested !== undefined) updatePayload.carb_ingested = finalValues.carbIngested;

    await supabase
      .from('daily_energy_summaries')
      .update(updatePayload)
      .eq('user_id', user.id)
      .eq('derived_date', derivedDate)
      .eq('is_closed', false); // Only close if still open (idempotent)
  }, [user]);

  /**
   * Close all pending (open) days before a given date.
   * Used during config changes to freeze history with the old config.
   * Returns the number of rows closed.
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
   * Called after closePendingDays when user changes their goal.
   * Only modifies the row if it's still open (trigger rejects closed rows anyway).
   */
  const updateOpenDayConfig = useCallback(async (derivedDate: string, config: {
    goal: string;
    balanceMin: number;
    balanceMax: number;
  }): Promise<void> => {
    if (!user) return;

    await supabase
      .from('daily_energy_summaries')
      .update({
        goal: config.goal,
        balance_min: config.balanceMin,
        balance_max: config.balanceMax,
      })
      .eq('user_id', user.id)
      .eq('derived_date', derivedDate)
      .eq('is_closed', false);
  }, [user]);

  return useMemo(() => ({ getSummaries, upsertCurrentDay, closeDay, closePendingDays, updateOpenDayConfig }), [getSummaries, upsertCurrentDay, closeDay, closePendingDays, updateOpenDayConfig]);
}

// ─── Module-level helpers (no hooks, no closures over component state) ───────

/** Fetch from Supabase and update cache. Returns summaries or null. */
async function fetchAndCacheSummaries(
  userId: string,
  fromDate: string,
  toDate: string,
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
    // New data overwrites by date
    (data as DailyEnergySummaryRow[]).forEach(r => existingMap.set(r.derived_date, r));

    writeCachedSummaries(userId, {
      summaries: [...existingMap.values()],
      fetchedAt: new Date().toISOString(),
    });

    return summaries;
  } catch {
    return null;
  }
}

/** Background revalidation — fire-and-forget, updates cache for next read. */
function revalidateFromSupabase(userId: string, fromDate: string, toDate: string): void {
  // Intentionally not awaited — runs in background
  fetchAndCacheSummaries(userId, fromDate, toDate).catch(() => {
    // Silently ignore — cache stays as-is
  });
}
