import { useState, useEffect, useCallback } from 'react';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { useWhoopAuth } from './useWhoopAuth';
import { useHealthKit } from './useHealthKit';
import { getLatestCycle, getLatestRecovery, getLatestSleep, buildWhoopMetrics, WhoopAuthError, WhoopCycle } from '../data/whoopApi';
import { getActiveCalories, getBasalCalories } from '../services/healthKitService';
import { getTotalCaloriesBurned as getHCTotalCalories } from '../services/healthConnectService';
import { WhoopData } from '../types';
import { cycleToDateKey } from './useFoodLog';

function todayKey(): string {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}

export interface WearableMetricsState {
  metrics: WhoopData;
  loading: boolean;
  lastUpdated: Date | null;
  needsReconnect: boolean;
  cycleDateKey: string | undefined;
  refresh: () => void;
  refreshing: boolean;
}

/**
 * Hook que maneja métricas de wearables.
 * - Lee primero de wearable_daily_metrics (instant, DB)
 * - Sincroniza desde la API del provider en background
 * - Persiste nuevos datos en wearable_daily_metrics
 * - Soporta Whoop y Apple Health
 */
export function useWearableMetrics(): WearableMetricsState {
  const { user } = useAuth();
  const { getValidToken, status: whoopStatus } = useWhoopAuth();
  const { source } = useHealthKit();

  const [metrics, setMetrics] = useState<WhoopData>({ recovery: 0, sleep: 0, strain: 0, kcalBurned: 0, hrv: 0, restingHr: 0 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [cycleDateKey, setCycleDateKey] = useState<string | undefined>(undefined);

  // 1. Leer de DB al montar (último ciclo persistido = instantáneo)
  useEffect(() => {
    if (!user) return;

    async function loadFromDB() {
      // Buscar el registro más reciente (el ciclo activo puede no ser "hoy" calendario)
      const { data } = await supabase
        .from('wearable_daily_metrics')
        .select('*')
        .eq('user_id', user!.id)
        .order('metric_date', { ascending: false })
        .limit(1)
        .single();

      if (data) {
        setMetrics({
          recovery: Math.round(data.recovery_value ?? 0),
          sleep: Math.round(data.sleep_value ?? 0),
          strain: Math.round((data.strain_value ?? 0) * 10) / 10,
          kcalBurned: Math.round(data.calories_burned ?? 0),
          hrv: 0,
          restingHr: 0,
        });
        setLastUpdated(new Date(data.updated_at));
        setCycleDateKey(data.metric_date);
      }
    }

    loadFromDB();
  }, [user]);

  // 2a. Sincronizar desde Whoop API en background
  const syncFromWhoop = useCallback(async (isRefresh = false) => {
    if (!user) return;
    // Allow sync when connected, idle, OR error (to retry after transient failures)
    if (whoopStatus === 'loading') return;

    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const token = await getValidToken();
      if (!token) {
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const [cycle, recovery, sleep] = await Promise.all([
        getLatestCycle(token),
        getLatestRecovery(token),
        getLatestSleep(token),
      ]);

      const builtMetrics = buildWhoopMetrics(cycle, recovery, sleep);
      setMetrics(builtMetrics);
      setLastUpdated(new Date());
      setNeedsReconnect(false);

      // Calcular dateKey del ciclo — solo persistir si hay ciclo real
      if (cycle?.start) {
        const dateKey = cycleToDateKey(cycle.start);
        setCycleDateKey(dateKey);
        // Persistir en wearable_daily_metrics
        await persistMetrics(user.id, 'whoop', dateKey, builtMetrics, { cycle, recovery, sleep });

        // Limpiar registros con fecha posterior al ciclo actual (datos erróneos de syncs previos)
        await supabase
          .from('wearable_daily_metrics')
          .delete()
          .eq('user_id', user.id)
          .eq('provider', 'whoop')
          .gt('metric_date', dateKey);
      }

      // Actualizar user_wearable_connections.last_sync_at
      await supabase
        .from('user_wearable_connections')
        .upsert({
          user_id: user.id,
          provider: 'whoop',
          status: 'connected',
          last_sync_at: new Date().toISOString(),
          connected_at: new Date().toISOString(),
        }, { onConflict: 'user_id,provider' });

    } catch (e) {
      if (e instanceof WhoopAuthError) {
        // Only mark as needing reconnect if we have NO data at all
        // If we have recent data from DB, the user doesn't need to know about a transient refresh failure
        if (metrics.kcalBurned === 0 && metrics.recovery === 0) {
          setNeedsReconnect(true);
          await supabase
            .from('user_wearable_connections')
            .upsert({
              user_id: user.id,
              provider: 'whoop',
              status: 'expired',
            }, { onConflict: 'user_id,provider' });
        }
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, whoopStatus, getValidToken]);

  // 2b. Sincronizar desde HealthKit (iOS) o Health Connect (Android)
  const syncFromHealthPlatform = useCallback(async (isRefresh = false) => {
    if (!user) return;
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') { setLoading(false); return; }

    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      let totalBurned = 0;

      if (Platform.OS === 'ios') {
        // iOS: HealthKit
        const [active, basal] = await Promise.all([
          getActiveCalories(todayStart, now),
          getBasalCalories(todayStart, now),
        ]);
        totalBurned = active + basal;
      } else {
        // Android: Health Connect
        totalBurned = await getHCTotalCalories(todayStart, now);
      }
      const dateKey = todayKey();
      setCycleDateKey(dateKey);

      const appleMetrics: WhoopData = {
        recovery: 0, // Apple no provee recovery
        sleep: 0,    // Se muestra en TodayContextBlock aparte
        strain: 0,   // Apple no provee strain
        kcalBurned: totalBurned,
        hrv: 0,
        restingHr: 0,
      };

      setMetrics(appleMetrics);
      setLastUpdated(new Date());
      setNeedsReconnect(false);

      // Persistir en wearable_daily_metrics
      const provider = Platform.OS === 'ios' ? 'apple' : 'health_connect';
      if (totalBurned > 0) {
        await persistMetrics(user.id, provider, dateKey, appleMetrics, { totalBurned });

        // Actualizar user_wearable_connections
        await supabase
          .from('user_wearable_connections')
          .upsert({
            user_id: user.id,
            provider,
            status: 'connected',
            last_sync_at: new Date().toISOString(),
            connected_at: new Date().toISOString(),
          }, { onConflict: 'user_id,provider' });
      }
    } catch (e) {
      console.error('Health platform sync error:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  // 3. Trigger sync al montar — según source
  useEffect(() => {
    if (!user) return;
    if (source === 'apple') {
      syncFromHealthPlatform(false);
    } else {
      // Whoop: sync unless actively loading (allow retry on error)
      if (whoopStatus === 'loading') return;
      syncFromWhoop(false);
    }
  }, [user, source, whoopStatus]);

  // Auto-refresh every 5 minutes
  useEffect(() => {
    if (!user) return;
    const syncFn = source === 'apple' ? syncFromHealthPlatform : syncFromWhoop;
    const interval = setInterval(() => syncFn(false), 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [user, source, syncFromWhoop, syncFromHealthPlatform]);

  const refresh = useCallback(() => {
    if (source === 'apple') syncFromHealthPlatform(true);
    else syncFromWhoop(true);
  }, [source, syncFromWhoop, syncFromHealthPlatform]);

  return { metrics, loading, lastUpdated, needsReconnect, cycleDateKey, refresh, refreshing };
}

/**
 * Persiste métricas en wearable_daily_metrics (soporta cualquier provider)
 */
async function persistMetrics(
  userId: string,
  provider: 'whoop' | 'apple',
  dateKey: string,
  metrics: WhoopData,
  rawPayload: any,
) {
  const payload = {
    user_id: userId,
    provider,
    metric_date: dateKey,
    recovery_value: metrics.recovery || null,
    recovery_source: metrics.recovery ? 'official' : null,
    recovery_available: metrics.recovery > 0,
    sleep_value: metrics.sleep || null,
    sleep_source: metrics.sleep ? 'official' : null,
    sleep_available: metrics.sleep > 0,
    strain_value: metrics.strain || null,
    strain_source: metrics.strain ? 'official' : null,
    strain_available: metrics.strain > 0,
    calories_burned: metrics.kcalBurned || null,
    calories_source: metrics.kcalBurned ? 'official' : null,
    calories_available: metrics.kcalBurned > 0,
    raw_payload: rawPayload,
    updated_at: new Date().toISOString(),
  };

  await supabase
    .from('wearable_daily_metrics')
    .upsert(payload, { onConflict: 'user_id,provider,metric_date' });
}
