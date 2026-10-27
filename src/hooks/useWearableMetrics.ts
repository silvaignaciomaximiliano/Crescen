import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react';
import { Platform, AppState } from 'react-native';
import React from 'react';
import * as SecureStore from 'expo-secure-store';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { useWhoopAuth } from './useWhoopAuth';
import { useHealthKitShared } from './useHealthKit';
import { useAppStorage } from './useAppStorage';
import { getLatestCycle, getLatestRecovery, getLatestSleep, getRecentCycles, buildWhoopMetrics, WhoopAuthError, WhoopServerError, WhoopCycle } from '../data/whoopApi';
import { getActiveCalories, getBasalCalories, readEnergySourcesDiagnostic } from '../services/healthKitService';
import { getTotalCaloriesBurned as getHCTotalCalories, CalorieCompleteness, CalorieReadDiagnostics } from '../services/healthConnectService';
import { WhoopData } from '../types';
import { cycleToDateKey, utcToLocalDateKey, todayKey as todayKeyWithOffset, dayKeyWithCutoff, blockStartWithCutoff } from '../utils/dateKeys';

/** Corte fijo del día en modo objetivo (04:00 locales). Single source of truth. */
export const TARGET_DAY_CUTOFF_HOUR = 4;
import { pickSyncProvider, shouldMarkFirstSync, pickSuggestedBrand, shouldFallbackToYesterday, confirmsCalendarDayOnSourceResolve } from '../domain/wearable/pickSyncProvider';
import { HC_BRAND_ENABLED } from '../config/featureFlags';
import { MIN_RESYNC_MS, HEALTH_ZERO_READS_THRESHOLD, STALE_THRESHOLD_MS, WHOOP_CONSOLIDATION_GRACE_MS } from '../constants/sync';
import { captureError, addBreadcrumb, Sentry } from '../lib/sentry';
import { reportEvent, crumb } from '../lib/sentryReport';
import { readCachedMetrics, writeCachedMetrics, todayDateKey } from '../lib/offlineCache';
import Constants from 'expo-constants';

/** Map Health Connect dataOrigin packageName to human-readable brand name */
export const BRAND_BY_PACKAGE: Record<string, string> = {
  'com.huawei.health': 'Huawei Health',
  'com.garmin.android.apps.connectmobile': 'Garmin',
  'com.samsung.android.shealth': 'Samsung Health',
  'com.fitbit.FitbitMobile': 'Fitbit',
  'com.xiaomi.wearable': 'Xiaomi',
  'com.google.android.apps.fitness': 'Google Fit',
  'com.oura.android': 'Oura',
};

function todayKey(): string {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}

export type WearableConnectionState = 'loading' | 'connected' | 'stale' | 'offline' | 'disconnected' | 'no_data' | 'origin_conflict' | 'connecting' | 'none';

/** Result of a refresh(): did the wearable value change, stay the same, or fail?
 * Feeds the pull-to-refresh banner directly (no timestamp guessing).
 * 'no_data' = el read corrió OK, permisos presentes, pero la plataforma de salud
 * no devolvió gasto todavía (normal a la mañana antes de que el reloj sincronice).
 * NO es un fallo: el banner lo trata como neutro/informativo, no como error rojo.
 * Whoop nunca lo devuelve (colapsa en changed/unchanged/failed); solo lo emite
 * syncFromHealthPlatform (Apple/HC) en el branch de lectura vacía. */
export type SyncResult = 'changed' | 'unchanged' | 'failed' | 'no_data'; 

export interface WearableMetricsState {
  metrics: WhoopData;
  loading: boolean;
  lastUpdated: Date | null;
  needsReconnect: boolean;
  connectionState: WearableConnectionState;
  cycleDateKey: string | undefined;
  /** True ONLY after the Whoop/Health API has confirmed the active cycle. Never from cache/DB. */
  cycleDateKeyConfirmed: boolean;
  /** Real cycle start (Whoop) or day start (Apple/HC). Used for summary window_start. */
  cycleStart: string | null;
  /** Real cycle end (Whoop, null if active) or day end. Used for summary window_end. */
  cycleEnd: string | null;
  /** Calorie data completeness — 'partial_no_basal' means balance is unreliable */
  calorieCompleteness: CalorieCompleteness;
  /** Non-null when multiple HC apps write calories — user must choose. Contains packageNames. */
  originConflict: string[] | null;
  /**
   * Health Connect only: true when the user's chosen brand package wrote NO records over the
   * diagnostic window (HC_BRAND_ORIGIN_DIAGNOSTIC_DAYS) → it's not syncing to Health Connect
   * (a config problem, not "didn't move today"). HoyScreen shows a brand-specific "revisa la
   * sincronización" message. Never true for Whoop/Apple, nor for brands we can't map to a
   * package (e.g. "Otro wearable"). Takes precedence over the neutral completeness='none' copy.
   */
  brandNotWriting: boolean;
  /** Punto 6: cuando brandNotWriting es true y OTRA marca habilitada SÍ escribió en los 3 días,
   *  su clave interna (Garmin/Samsung). HoyScreen ofrece "Cambiar a {marca}". null = sin sugerencia. */
  suggestedBrand: string | null;
  refresh: () => Promise<SyncResult>;
  refreshing: boolean;
}

// Expected Health Connect packageName per selector brand label. Only the packages we're
// confident about (see session_log: Samsung corrected to com.samsung.android.shealth; Xiaomi is
// fragmented across Mi Fitness/Zepp so NOT mapped — can't reliably know the expected package).
// A brand not in this map → we can't diagnose "brand not writing" and never flag it.
export const PACKAGE_BY_BRAND: Record<string, string> = {
  'Samsung': 'com.samsung.android.shealth',
  'Garmin': 'com.garmin.android.apps.connectmobile',
  'Fitbit': 'com.fitbit.FitbitMobile',
  'Oura': 'com.oura.android', // same package already trusted in BRAND_BY_PACKAGE
  // 'Polar' NOT mapped: not certain of the Polar Flow package (fi.polar.polarflow is likely but
  //   unverified). Leaving it out means the brand-not-writing diagnosis won't fire for Polar
  //   (falls back to the neutral copy) — safer than accusing with a wrong package. Same call as
  //   Xiaomi earlier. Map it once the package is confirmed on a real device.
};

// Días que miramos el dataOrigin para concluir que la marca NO está escribiendo a Health
// Connect (vs. "no se movió hoy"). CRITERIO DE DISEÑO, NO MEDIDO: 3 días equilibra no dar
// falso positivo por inactividad corta (un fin de semana sin usar el reloj) contra avisar
// tarde. El gasto basal nunca es 0 si el wearable sincroniza, así que "cero registros de la
// marca en N días" es señal de config, no de sedentarismo. Revisar con datos reales.
const HC_BRAND_ORIGIN_DIAGNOSTIC_DAYS = 3; // NO MEDIDO

// Punto 6: orden FIJO de preferencia para desempatar la marca sugerida cuando dos marcas
// habilitadas escribieron en la ventana (decisión: orden fijo, no por volumen). Claves internas.
const HC_BRAND_PREFERENCE_ORDER = ['Garmin', 'Samsung', 'Fitbit', 'Oura', 'Polar'];

/**
 * Hook que maneja métricas de wearables.
 * - Lee primero de wearable_daily_metrics (instant, DB)
 * - Sincroniza desde la API del provider en background
 * - Persiste nuevos datos en wearable_daily_metrics
 * - Soporta Whoop y Apple Health
 *
 * State principle: while any insumo is unknown, state is 'loading' (neutral).
 * Never assume disconnected from absence of data during initial load.
 */
// ─── Internal hook (use via Provider) ────────────────────────────────────────
function useWearableMetricsInternal(): WearableMetricsState {
  const { user } = useAuth();
  const { getValidToken, status: whoopStatus } = useWhoopAuth();
  const { source, sourceLoaded, brand } = useHealthKitShared();
  // trackingMode (modo objetivo): WearableMetricsProvider está DENTRO de AppStorageProvider
  // (App.tsx: AppStorage → WhoopAuth → HealthKit → WearableMetrics), así que este context es seguro.
  // Solo se usa para confirmar el día calendario en modo 'target' (provider 'manual', sin wearable).
  const { profile } = useAppStorage();
  const trackingMode = profile?.trackingMode;

  const [metrics, setMetrics] = useState<WhoopData>({ recovery: null, sleep: null, strain: null, kcalBurned: null, hrv: 0, restingHr: 0 });
  const [calorieCompleteness, setCalorieCompleteness] = useState<CalorieCompleteness>('complete');
  /** Multiple apps writing to HC detected — user must choose which is their wearable */
  const [originConflict, setOriginConflict] = useState<string[] | null>(null);
  /** HC only: the user's brand hasn't written any records in the diagnostic window. */
  const [brandNotWriting, setBrandNotWriting] = useState(false);
  /** Punto 6: cuando brandNotWriting es true y OTRA marca habilitada SÍ escribió en los 3 días,
   *  su clave interna (Garmin/Samsung). HoyScreen ofrece "Cambiar a {marca}". null = sin sugerencia. */
  const [suggestedBrand, setSuggestedBrand] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  // Day (local date key) that `lastUpdated` belongs to. `lastUpdated` is a free-floating
  // timestamp; without this, a successful read from YESTERDAY would keep enabling today's
  // states after midnight (e.g. 'no_data'/'connected' using stale freshness). We only honor
  // lastUpdated for the CURRENT day; a lastUpdated from another day is treated as "no data today".
  const [lastUpdatedDateKey, setLastUpdatedDateKey] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [cycleDateKey, setCycleDateKey] = useState<string | undefined>(undefined);
  const [cycleStart, setCycleStart] = useState<string | null>(null);
  const [cycleEnd, setCycleEnd] = useState<string | null>(null);
  const [cycleDateKeyConfirmed, setCycleDateKeyConfirmed] = useState(false);

  // Track whether initial data load has completed (DB + first sync)
  const initialLoadDoneRef = useRef(false);

  // ─── Mutex: prevent concurrent sync executions ──────────────────────────────
  const syncInProgressRef = useRef(false);
  // A2: si un sync se omite por el mutex, se re-encola acá y se corre apenas se libere (en el
  // finally del sync en vuelo). Patrón pendingSweepRef de DayClosureProvider. Guarda el isRefresh
  // del pedido omitido. runActiveSyncRef se setea abajo (la función que elige el sync por source).
  const pendingSyncRef = useRef<false | { isRefresh: boolean }>(false);
  const runActiveSyncRef = useRef<((isRefresh: boolean, origin?: string) => void) | null>(null);

  // Tracks whether the first API sync (not DB cache read) has completed this session.
  // Used to prevent 'no_data' flash during startup: "leí y no había" vs "todavía no leí".
  // A3: SOLO lo marca un sync DEL PROVIDER ACTIVO que EFECTIVAMENTE LEYÓ (llegó a interpretar
  // datos del wearable). Un sync del provider equivocado (Whoop corriendo con source=null), uno
  // abortado por falta de token, o uno omitido por mutex, NO cuentan — si no, un 'no_data' falso
  // aparece por culpa de un sync que nunca leyó el provider real.
  const firstSyncDoneRef = useRef(false);

  // Network connectivity — ref to trigger resync on reconnection (set up later)
  const wasOfflineRef = useRef(false);
  const syncOnReconnectRef = useRef<(() => void) | null>(null);

  // Track consecutive zero-calorie reads for health platform permission detection
  const healthZeroReadsRef = useRef(0);
  const hadDataBeforeRef = useRef(false);

  // B3: cuenta lecturas HC consecutivas con gasto INCOMPLETO (partial/none) para avisar una vez
  // (a las 3 seguidas) por marca+completeness. Se resetea cuando la lectura es 'complete'.
  const hcIncompleteReadsRef = useRef(0);
  const hcIncompleteReportedRef = useRef<string | null>(null); // fingerprint ya emitido (evita repetir)

  // PUNTO 2: un sync HC omitido por marca no resuelta queda marcado acá; el effect sobre
  // profile?.wearableModel reintenta apenas la marca resuelve (sin esperar foreground/5 min).
  const brandUnresolvedRef = useRef(false);

  // Latest `source`/`whoopStatus`, always current, for use inside sync callbacks/handlers whose
  // deps are [user?.id] (their closure would otherwise capture stale values). Used by A1's
  // runActiveSync and A3's firstSyncDone gate.
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const whoopStatusRef = useRef(whoopStatus);
  whoopStatusRef.current = whoopStatus;

  // ─── DB revalidate (extracted so it can re-run when `source` resolves) — item 1 ──────────
  // The cold-start revalidate reads `source` to filter by the active provider. On a fresh
  // process `source` loads async and is `null` at mount, so the revalidate found nothing and
  // NEVER re-ran once `source` resolved (its effect depended only on [user?.id]). That left a
  // real DB row (e.g. HC, calories_burned=null) unread → lastUpdated never set → HOY stuck on
  // 'connecting'. Fix: extract the revalidate and re-run it when `source` transitions to a
  // resolved value. NO fallback to another provider — if source is still null we skip (the
  // source-resolved effect will run it later).
  const revalidateFromDB = useCallback(async () => {
    if (!user) return;
    const activeProvider = source;
    if (!activeProvider) return; // source not resolved yet — no fallback; re-run on resolve

    // Skip network attempt if offline to avoid timeout delay
    const netState = await NetInfo.fetch();
    if (!(netState.isConnected && netState.isInternetReachable !== false)) return;

    try {
      // FIX: filter by today's date first. If no row for today, try yesterday
      // (covers Whoop cycles that span midnight — the cycle's metric_date is yesterday
      // but it's still the active "day" until the user wakes up).
      const targetDate = todayDateKey();
      const yesterdayDate = todayKeyWithOffset(1);
      let { data } = await supabase
        .from('wearable_daily_metrics')
        .select('*')
        .eq('user_id', user.id)
        .eq('metric_date', targetDate)
        .eq('provider', activeProvider)
        .maybeSingle();

      // If no row for today, try yesterday — SOLO WHOOP (ciclo abierto que cruza medianoche:
      // su metric_date es ayer pero sigue siendo el "día activo" hasta despertar).
      // (f)-1: Apple/HC usan día CALENDARIO — no existe "ciclo abierto de ayer". Las filas
      // Apple/HC nunca setean cycle_ended_at, así que este fallback aceptaba una fila de ayer
      // y reanclaba cycleDateKey al día anterior (bug Android 95: la sesión quedó clavada en el
      // 26 porque el 27 aún no estaba en DB y la fila del 26 matcheaba `cycle_ended_at IS NULL`).
      // Para Apple/HC: si no hay fila de hoy, NO caer a ayer — el sync del día calendario la crea.
      if (!data && shouldFallbackToYesterday(activeProvider)) {
        const res = await supabase
          .from('wearable_daily_metrics')
          .select('*')
          .eq('user_id', user.id)
          .eq('metric_date', yesterdayDate)
          .eq('provider', activeProvider)
          .is('cycle_ended_at', null) // Only accept if cycle is still open
          .limit(1)
          .maybeSingle();
        data = res.data;
      }

      if (data) {
        const m: WhoopData = {
          recovery: data.recovery_value != null ? Math.round(data.recovery_value) : null,
          sleep: data.sleep_value != null ? Math.round(data.sleep_value) : null,
          strain: data.strain_value != null ? Math.round(data.strain_value * 10) / 10 : null,
          kcalBurned: data.calories_burned != null ? Math.round(data.calories_burned) : null,
          hrv: 0,
          restingHr: 0,
        };
        setMetrics(prev => {
          // Guard: don't let a poorer DB read erase a better live value (kcalBurned data → empty).
          if ((prev.kcalBurned ?? 0) > 0 && (m.kcalBurned ?? 0) === 0) {
            addBreadcrumb({ category: 'wearable-debug', message: `kcalBurned worsen (DB revalidate)`, level: 'warning', data: { source, whoopStatus, prevKcal: prev.kcalBurned, newKcal: m.kcalBurned, ts: new Date().toISOString() } });
            return prev;
          }
          return m;
        });
        setLastUpdated(new Date(data.updated_at));
        setLastUpdatedDateKey(data.metric_date);
        setCycleDateKey(data.metric_date);
        if (data.calories_burned > 0) hadDataBeforeRef.current = true;
        initialLoadDoneRef.current = true;

        // Persist to cache
        writeCachedMetrics(user.id, {
          kcalBurned: m.kcalBurned,
          recovery: m.recovery,
          sleep: m.sleep,
          strain: m.strain,
          lastUpdated: data.updated_at,
          dateKey: data.metric_date,
        });
      }
    } catch {
      // Offline or network error — cache already loaded elsewhere
    }
  }, [user?.id, source, whoopStatus]);

  // Re-run the DB revalidate when `source` resolves to a real provider (item 1). The mount
  // effect below runs it once with whatever source is at mount (often null); this catches the
  // later resolution so the DB row is read and lastUpdated/freshness get populated.
  useEffect(() => {
    if (!user || !source) return;
    revalidateFromDB();
  }, [source, user?.id, revalidateFromDB]);

  // 1. Load metrics: AsyncStorage cache first, then Supabase revalidation
  useEffect(() => {
    if (!user) return;

    async function loadCacheFirst() {
      // Step 1: Read from local cache (instant, works offline)
      const cached = await readCachedMetrics(user!.id);
      const today = todayDateKey();
      // Cache is valid if it's from today OR yesterday (covers Whoop cycle spanning midnight).
      // A stale cache (2+ days old) should never display — the sync will provide fresh data.
      const yesterday = todayKeyWithOffset(1);
      const cacheValid = cached && (cached.dateKey === today || cached.dateKey === yesterday);
      // ─── TEMPORAL — INSTRUMENTACIÓN "sin wearable" ~2min (quitar al confirmar el fix) ───
      // Breadcrumb 2: el initial-load corrió. En uso normal corre 1 vez/sesión (mount). Si
      // aparece 2+ veces por sesión, un TOKEN_REFRESHED lo re-disparó → el keyeo por user?.id
      // no bastó. Comparar el timestamp con el breadcrumb de auth.
      addBreadcrumb({ category: 'wearable-debug', message: `initial-load run`, level: 'info', data: { source, whoopStatus, cacheValid: !!cacheValid, cachedKcal: cached?.kcalBurned ?? null, ts: new Date().toISOString() } });
      if (cacheValid) {
        // Guard: no pisar estado vivo mejor con cache más pobre. Si en memoria ya hay dato
        // (kcalBurned > 0) y la cache no lo trae, conservar el valor vivo. Defiende contra
        // re-hidrataciones (ej. re-run del efecto) que borrarían un gasto ya cargado.
        setMetrics(prev => {
          const prevHasData = (prev.kcalBurned ?? 0) > 0;
          const cacheHasData = (cached!.kcalBurned ?? 0) > 0;
          if (prevHasData && !cacheHasData) {
            // ─── TEMPORAL — INSTRUMENTACIÓN (quitar al confirmar el fix) ───
            // Breadcrumb 1: kcalBurned iba a EMPEORAR (dato → vacío) y la guarda lo evitó.
            // En uso normal NO debería dispararse (~0/sesión); si aparece, es el bug.
            addBreadcrumb({ category: 'wearable-debug', message: `kcalBurned worsen BLOCKED (cache)`, level: 'warning', data: { source, whoopStatus, cacheValid: !!cacheValid, prevKcal: prev.kcalBurned, newKcal: cached!.kcalBurned ?? null, ts: new Date().toISOString() } });
            return prev; // conservar lo vivo
          }
          return {
            recovery: cached!.recovery,
            sleep: cached!.sleep,
            strain: cached!.strain,
            kcalBurned: cached!.kcalBurned,
            hrv: 0,
            restingHr: 0,
          };
        });
        setLastUpdated(new Date(cached.lastUpdated));
        setLastUpdatedDateKey(cached.dateKey);
        setCycleDateKey(cached.dateKey);
        // Restore cycleStart/End from cache (prevents currentDay null between cache load and API sync)
        if (cached.cycleStart) setCycleStart(cached.cycleStart);
        if (cached.cycleEnd !== undefined) setCycleEnd(cached.cycleEnd);
        if ((cached.kcalBurned ?? 0) > 0) hadDataBeforeRef.current = true;
        initialLoadDoneRef.current = true;
      }

      // Step 2: Revalidate from Supabase (background, may fail offline). Extracted into
      // revalidateFromDB so the source-resolved effect can re-run it (item 1).
      await revalidateFromDB();
    }

    loadCacheFirst();
    // Key by user?.id, NOT the user object: Supabase auto-refresh (TOKEN_REFRESHED) replaces
    // the user object every few minutes without a real user change. Keying on the object
    // re-ran this loader and re-hydrated metrics from a poorer cache, flipping the dashboard to
    // "sin wearable" ~2min after arriving connected. user?.id only changes on a real login switch.
  }, [user?.id]);

  // 2a. Sincronizar desde Whoop API en background. `origin` (punto 4) = de dónde salió este sync
  // (trigger de source / foreground / auto-refresh / pull-to-refresh / reintento) → breadcrumb.
  const syncFromWhoop = useCallback(async (isRefresh = false, origin: string = 'unknown'): Promise<SyncResult> => {
    if (!user) { crumb('sync', 'syncFromWhoop: no user, returning'); return 'failed'; }
    crumb('sync', `syncFromWhoop ENTRY origin=${origin}`, { isRefresh });
    if (whoopStatus === 'loading') {
      crumb('sync', 'syncFromWhoop SKIPPED: whoopStatus=loading');
      return 'failed';
    }
    if (syncInProgressRef.current) {
      crumb('sync', 'syncFromWhoop SKIPPED: sync already in progress (mutex) — re-encolado');
      pendingSyncRef.current = { isRefresh }; // A2: reintentar al liberar el mutex
      return 'failed';
    }
    syncInProgressRef.current = true;

    const prevKcal = metrics.kcalBurned;
    let syncOutcome: 'ok' | 'no_change' | 'no_data' | 'failed' = 'ok';
    let cyclesProcessed = 0;
    let activeWrote = false;
    let finalKcal = 0;
    let persistMs = 0;
    // A3: true solo cuando el sync llegó a LEER de la API (no abortó por token). Gatea
    // firstSyncDoneRef junto con "source es whoop" (provider activo) en el finally.
    let didRead = false;

    crumb('sync', `syncFromWhoop STARTING`, { whoopStatus, isRefresh, initialLoadDone: initialLoadDoneRef.current });

    // First load: show loading spinner. Revalidation: silent background refresh.
    if (!initialLoadDoneRef.current) setLoading(true);
    else setRefreshing(true);

    try {
      const token = await getValidToken();
      if (!token) {
        crumb('sync', 'syncFromWhoop ABORT: no valid token');
        syncOutcome = 'failed';
        setLoading(false);
        setRefreshing(false);
        reportEvent({
          flow: 'sync', level: 'error',
          title: '[SYNC FAIL] No valid token',
          provider: 'whoop', outcome: 'failed',
          fingerprint: ['sync-no-token', 'whoop'],
          extra: { whoopStatus, isRefresh },
        });

        // FALLBACK: Confirm cycleDateKey as today so DayClosureProvider can create
        // the day row with kcal_burned = null. Without this, Guard1 blocks
        // indefinitely when the token is dead. The day row will be filled when/if
        // the user reconnects. If the day closes without data, the caloric
        // classifier treats it as 'nodata' (guard: kcalBurned <= 0).
        if (!cycleDateKeyConfirmed) {
          const fallbackDateKey = todayKey();
          setCycleDateKey(fallbackDateKey);
          setCycleDateKeyConfirmed(true);
          setCycleStart(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 0, 0, 0).toISOString());
          setCycleEnd(null);
          crumb('sync', `cycleDateKey confirmed via no-token fallback: ${fallbackDateKey}`);
        }

        return 'failed';
      }

      crumb('sync', 'syncFromWhoop: got token, fetching cycles...');
      const cycles = await getRecentCycles(token, 10);
      didRead = true; // llegamos a leer de la API de Whoop
      cyclesProcessed = cycles.length;
      crumb('sync', `syncFromWhoop: got ${cycles.length} cycles`);

      if (cycles.length === 0) {
        syncOutcome = 'no_data';
        setLoading(false);
        setRefreshing(false);
        reportEvent({
          flow: 'sync', level: 'warning',
          title: '[SYNC WARN] No cycles from API',
          provider: 'whoop', outcome: 'no_data',
          fingerprint: ['sync-no-cycles', 'whoop'],
          extra: { isRefresh },
        });
        return 'failed';
      }

      // Fetch recovery and sleep for the ACTIVE cycle
      const activeCycle = cycles.find(c => c.end === null) || cycles[0];
      const [recovery, sleep] = await Promise.all([
        getLatestRecovery(token),
        getLatestSleep(token),
      ]);

      // Build metrics for live display (computed but NOT yet pushed to state)
      const builtMetrics = buildWhoopMetrics(activeCycle, recovery, sleep);
      finalKcal = builtMetrics.kcalBurned;

      // ─── Persist ALL cycles BEFORE setMetrics ─────────────────────────────
      // This ensures wearable_daily_metrics has the final values before the
      // kcalBurned effect fires ensureCurrentDayRow (which reads from that table
      // to close past days). Without this order, the day closes with the
      // provisory value from the previous sync.
      const persistStart = Date.now();
      let persistedCount = 0;
      let persistFailed = false;

      for (const cycle of cycles) {
        if (!cycle.start) continue;

        const dateKey = cycleToDateKey(cycle.start);
        const kcalBurned = cycle.score?.kilojoule
          ? Math.round(cycle.score.kilojoule / 4.184)
          : 0;
        const isClosed = cycle.end !== null;

        try {
          if (isClosed) {
            let accountStart = '2026-07-29';
            if (user.created_at) {
              accountStart = utcToLocalDateKey(user.created_at);
            }
            crumb('sync', `Closed cycle ${dateKey}: kcal=${kcalBurned}`);
            await persistClosedCycle(user.id, dateKey, kcalBurned, cycle, accountStart);
          } else {
            crumb('sync', `Active cycle ${dateKey}: kcal=${builtMetrics.kcalBurned}, calling persistActiveCycle`);
            const wrote = await persistActiveCycle(user.id, dateKey, builtMetrics, cycle);
            activeWrote = wrote;
            if (!wrote) {
              reportEvent({
                flow: 'sync', level: 'warning',
                title: '[SYNC WARN] persistActiveCycle skipped',
                provider: 'whoop', outcome: 'blocked',
                fingerprint: ['persist-active-skipped', 'whoop'],
                extra: { dateKey, kcalBurned: builtMetrics.kcalBurned, cycleId: cycle.id },
              });
            }
          }
          persistedCount++;
        } catch (persistErr) {
          // Individual persist failure: log but continue — don't block the user from seeing data
          persistFailed = true;
          crumb('sync', `persistCycle FAILED for ${dateKey}: ${(persistErr as any)?.message}`);
        }
      }

      persistMs = Date.now() - persistStart;
      crumb('sync', `Persist loop done: ${persistedCount}/${cycles.length} cycles in ${persistMs}ms${persistFailed ? ' (with failures)' : ''}`);

      // ─── NOW push metrics to state (triggers React effects) ────────────────
      setMetrics(builtMetrics);
      setLastUpdated(new Date());
      setNeedsReconnect(false);
      setIsOffline(false);
      initialLoadDoneRef.current = true;

      // Write last-data timestamp for evidence-based badge in SourcePickerScreen.
      // Criterion: Whoop API returned cycles (same concept as HC's recordCount > 0).
      try { await SecureStore.setItemAsync(`crescen_whoop_last_data_${user.id}`, new Date().toISOString()); } catch {}

      if (activeCycle?.start) {
        const dateKey = cycleToDateKey(activeCycle.start);
        setCycleDateKey(dateKey);
        setCycleStart(activeCycle.start);
        setCycleEnd(activeCycle.end ?? null);
        setCycleDateKeyConfirmed(true);
        crumb('sync', `Active cycle confirmed: dateKey=${dateKey}, kcal=${builtMetrics.kcalBurned}, cycleId=${activeCycle.id}`);
        writeCachedMetrics(user.id, {
          kcalBurned: builtMetrics.kcalBurned,
          recovery: builtMetrics.recovery,
          sleep: builtMetrics.sleep,
          strain: builtMetrics.strain,
          lastUpdated: new Date().toISOString(),
          dateKey,
          cycleStart: activeCycle.start,
          cycleEnd: activeCycle.end ?? null,
        });
      }

      // Clean up future dates
      const latestDate = cycleToDateKey(activeCycle.start);
      await supabase
        .from('wearable_daily_metrics')
        .delete()
        .eq('user_id', user.id)
        .eq('provider', 'whoop')
        .gt('metric_date', latestDate);

      // Update connection status
      await supabase
        .from('user_wearable_connections')
        .upsert({
          user_id: user.id,
          provider: 'whoop',
          status: 'connected',
          last_sync_at: new Date().toISOString(),
          connected_at: new Date().toISOString(),
        }, { onConflict: 'user_id,provider' });

      // Determine outcome
      if (finalKcal === prevKcal) {
        syncOutcome = 'no_change';
      } else {
        syncOutcome = 'ok';
      }

    } catch (e) {
      syncOutcome = 'failed';
      if (e instanceof WhoopAuthError) {
        reportEvent({
          flow: 'sync', level: 'error',
          title: '[SYNC FAIL] Whoop auth error',
          provider: 'whoop', outcome: 'failed',
          fingerprint: ['sync-auth-error', 'whoop'],
        });
        if (!metrics.kcalBurned && (metrics.recovery === null || metrics.recovery === 0)) {
          setNeedsReconnect(true);
          await supabase
            .from('user_wearable_connections')
            .upsert({ user_id: user.id, provider: 'whoop', status: 'expired' }, { onConflict: 'user_id,provider' });
        }
      } else if (e instanceof WhoopServerError) {
        reportEvent({
          flow: 'sync', level: 'error',
          title: `[SYNC FAIL] Whoop API ${e.status}`,
          provider: 'whoop', outcome: 'failed',
          fingerprint: ['sync-server-error', 'whoop'],
          extra: { status: e.status, body: e.body },
        });
      } else {
        const isNetworkError = e instanceof TypeError || (e as any)?.message?.includes('Network') || (e as any)?.message?.includes('network');
        if (isNetworkError) {
          setIsOffline(true);
          crumb('sync', `syncFromWhoop network error: ${(e as any)?.message}`);
        } else {
          reportEvent({
            flow: 'sync', level: 'error',
            title: '[SYNC FAIL] Unexpected error',
            provider: 'whoop', outcome: 'failed',
            fingerprint: ['sync-unexpected-error', 'whoop'],
            extra: { error: (e as any)?.message?.slice(0, 200) },
          });
        }
      }
      initialLoadDoneRef.current = true;
    } finally {
      setLoading(false);
      setRefreshing(false);
      syncInProgressRef.current = false;
      // A3: marcar firstSyncDone SOLO si este fue el provider activo (whoop) Y efectivamente leyó
      // (decisión pura + testeada: shouldMarkFirstSync).
      if (shouldMarkFirstSync(sourceRef.current, 'whoop', didRead)) firstSyncDoneRef.current = true;
      // A2: si se pidió un sync mientras el mutex estaba tomado, correrlo ahora (una vez).
      if (pendingSyncRef.current) {
        const pend = pendingSyncRef.current;
        pendingSyncRef.current = false;
        crumb('sync', 'syncFromWhoop: re-run pending sync after mutex release');
        setTimeout(() => runActiveSyncRef.current?.(pend.isRefresh, 'mutex-retry'), 0);
      }

      // ═══ CLOSING EVENT — always sent, carries all breadcrumbs ═══
      const title = syncOutcome === 'ok' ? `[SYNC OK] Whoop sync complete — ${finalKcal}kcal`
        : syncOutcome === 'no_change' ? `[SYNC WARN] No change in value — ${finalKcal}kcal`
        : syncOutcome === 'no_data' ? '[SYNC WARN] No data from API'
        : '[SYNC FAIL] Sync did not complete';
      const level: 'info' | 'warning' | 'error' = syncOutcome === 'ok' ? 'info' : syncOutcome === 'failed' ? 'error' : 'warning';

      reportEvent({
        flow: 'sync', level,
        title,
        provider: 'whoop',
        outcome: syncOutcome === 'no_change' ? 'no_change' : syncOutcome,
        fingerprint: syncOutcome === 'ok' ? ['sync-complete', 'whoop']
          : syncOutcome === 'no_change' ? ['sync-no-change', 'whoop']
          : ['sync-failed', 'whoop'],
        extra: {
          cycles_processed: cyclesProcessed,
          persist_ms: persistMs,
          active_wrote: activeWrote,
          prev_kcal: prevKcal,
          final_kcal: finalKcal,
          value_changed: finalKcal !== prevKcal,
          is_refresh: isRefresh,
        },
      });
    }

    // Map the internal outcome to the SyncResult the banner consumes.
    // 'ok' = value changed; 'no_change' = ran fine but same value; anything else = failed.
    return syncOutcome === 'ok' ? 'changed' : syncOutcome === 'no_change' ? 'unchanged' : 'failed';
  }, [user?.id, whoopStatus, getValidToken]);

  // 2b. Sincronizar desde HealthKit (iOS) o Health Connect (Android)
  const syncFromHealthPlatform = useCallback(async (isRefresh = false, origin: string = 'unknown'): Promise<SyncResult> => {
    if (!user) return 'failed';
    crumb('sync', `syncFromHealthPlatform ENTRY origin=${origin}`, { isRefresh });
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') { setLoading(false); return 'failed'; }
    if (syncInProgressRef.current) {
      crumb('sync', 'syncFromHealthPlatform SKIPPED: sync already in progress (mutex) — re-encolado');
      pendingSyncRef.current = { isRefresh }; // A2: reintentar al liberar el mutex
      return 'failed';
    }
    syncInProgressRef.current = true;

    // Capture the previous value BEFORE the sync, to detect whether it changed
    // (mirror of syncFromWhoop's prevKcal). Feeds the pull-to-refresh banner.
    const prevKcal = metrics.kcalBurned;
    let healthResult: SyncResult = 'failed';
    // A3: true solo cuando el read de la plataforma de salud se ejecutó (no abortó por init/
    // permisos/early return de marca). Gatea firstSyncDoneRef junto con "source es apple/HC".
    let didRead = false;

    // First load: show loading spinner. Revalidation: silent background refresh.
    if (!initialLoadDoneRef.current) setLoading(true);
    else setRefreshing(true);

    try {
      // Android: initialize Health Connect SDK (required on every cold start)
      if (Platform.OS === 'android') {
        const { initHealthConnect } = require('../services/healthConnectService');
        const initialized = await initHealthConnect();
        addBreadcrumb({ category: 'sync', message: `[HC] initHealthConnect on sync: ${initialized}`, level: initialized ? 'info' : 'warning' });
        if (!initialized) {
          captureError('Health Connect initialization failed on sync', {
            level: 'warning',
            tags: { source: 'wearable_sync', provider: 'health_connect', reason: 'init_failed' },
          });
          setNeedsReconnect(true);
          setLoading(false);
          setRefreshing(false);
          syncInProgressRef.current = false;
          return 'failed';
        }
      }

      // Android: check granted permissions before reading
      if (Platform.OS === 'android') {
        try {
          const HC = require('react-native-health-connect');
          const granted: { accessType: string; recordType: string }[] = await HC.getGrantedPermissions();
          Sentry.captureMessage(`[HC] getGrantedPermissions: ${granted?.length ?? 0} permissions`, 'info');
          const hasCaloriesPerm = granted.some(
            (p: any) => p.recordType === 'TotalCaloriesBurned' && p.accessType === 'read'
          );
          if (!hasCaloriesPerm) {
            // Permissions revoked — mark disconnected
            captureError('Health Connect permissions revoked', {
              level: 'warning',
              tags: { source: 'wearable_sync', provider: 'health_connect', reason: 'permissions_revoked' },
            });
            setNeedsReconnect(true);
            healthZeroReadsRef.current = 0;
            await supabase
              .from('user_wearable_connections')
              .upsert({
                user_id: user.id,
                provider: 'health_connect',
                status: 'expired',
              }, { onConflict: 'user_id,provider' });
            setLoading(false);
            setRefreshing(false);
            return 'failed';
          }
        } catch (permErr: any) {
          // Distinguish "library not linked" from "SDK call failed"
          // If we got past initHealthConnect() successfully, the library IS linked.
          // A failure here means the SDK threw unexpectedly — propagate, don't silently continue.
          captureError(`Health Connect getGrantedPermissions threw: ${permErr?.message || permErr}`, {
            level: 'warning',
            tags: { source: 'wearable_sync', provider: 'health_connect', reason: 'permission_check_threw' },
          });
          Sentry.captureMessage(`[HC] getGrantedPermissions THREW: ${permErr?.message}`, 'warning');
          setNeedsReconnect(true);
          setLoading(false);
          setRefreshing(false);
          syncInProgressRef.current = false;
          return 'failed';
        }
      }

      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      // Fin del día local (medianoche de mañana). SOLO para Health Connect (ver abajo): Garmin,
      // Oura y Xiaomi escriben UN bloque de 24h con el valor acumulado del día; consultar
      // todayStart→now hacía que aggregateRecord RECORTARA ese bloque a la ventana parcial y
      // devolviera un valor mal prorrateado (acumulado no lineal en el tiempo → el desfase
      // variaba con la hora). Consultar el día completo hace que la ventana COINCIDA con el
      // bloque de 24h → se toma entero. Las marcas por intervalos (Samsung/Fitbit/Polar) no se
      // ven afectadas: los tramos futuros no existen todavía, así que no se suma nada de más.
      // iOS NO usa esto (sigue con todayStart→now): HealthKit entrega el basal acumulado, no un
      // bloque de 24h — otro mecanismo, sin el problema del recorte.
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
      let totalBurned = 0;

      let hcDiagnostics: CalorieReadDiagnostics | null = null;

      // Reset the brand-not-writing flag (y la sugerencia, punto 6) cada sync; solo la rama
      // Android/HC puede volver a setearlos. Garantiza que Whoop/Apple nunca arrastren true stale.
      setBrandNotWriting(false);
      setSuggestedBrand(null);

      if (Platform.OS === 'ios') {
        // iOS: HealthKit. El balance usa cumulativeSum (deduplicado por la prioridad de Salud).
        // appleEnergySources es SOLO DIAGNÓSTICO (prueba Garmin), lectura de muestras crudas aparte
        // que NO afecta totalBurned; corre en paralelo y nunca lanza.
        const [active, basal, appleEnergySources] = await Promise.all([
          getActiveCalories(todayStart, now),
          getBasalCalories(todayStart, now),
          readEnergySourcesDiagnostic(todayStart, now),
        ]);
        totalBurned = active + basal;
        // Build diagnostics for Apple (no decision table, but same structure for consistency).
        // iOS reads active/basal as absolute accrued energy — no proration, so basalKcal is the
        // measured value directly. Branch names match the HC ones (active_basal/basal_only).
        hcDiagnostics = {
          totalKcal: 0, activeKcal: active, basalKcal: basal,
          decisionBranch: (active > 0 && basal > 0) ? 'active_basal' : active > 0 ? 'active_only' : basal > 0 ? 'basal_only' : 'none',
          dataOrigins: {}, appliedFilter: null, appleEnergySources,
        };
        // Surface completeness on iOS too (Android does this from getHCTotalCalories).
        // Mapped from the same active/basal values already read — without this, HoyScreen's
        // partial-calorie warning never fires on iOS (a one-sided read looked "complete").
        setCalorieCompleteness(
          (active > 0 && basal > 0) ? 'complete'
          : active > 0 ? 'partial_no_basal'
          : basal > 0 ? 'partial_no_active'
          : 'none'
        );
        // Write last-data timestamp if we got real data (BMR alone > 0 for any living person)
        if (totalBurned > 0) {
          try { await SecureStore.setItemAsync(`crescen_hk_last_data_${user.id}`, new Date().toISOString()); } catch {}
        }
      } else {
        // Android: Health Connect
        // ─── Read ONLY from the brand the user chose ──────────────────────────
        // Product decision: the user compares Crescen against THEIR brand's app. If they picked
        // Garmin and we show Samsung Health's numbers — even off by one calorie — they lose trust.
        // So the dataOrigin filter comes from the CHOSEN BRAND (PACKAGE_BY_BRAND), not from auto-
        // discovery of whatever app happens to write to Health Connect.
        //
        // Two paths:
        //   · Mapped brand (Samsung/Garmin/Fitbit/Oura) → filter by that brand's package. No
        //     discovery, no conflict possible (single source by construction). wearable_data_origin
        //     is NOT consulted and NOT written here — it no longer governs the read for these.
        //   · "Otro wearable" / Polar (no known package) → fall back to DISCOVERY, the only option
        //     when we don't know the package. Single origin → use + persist; multiple → conflict.
        // ─── Resolver la marca: CACHE (SecureStore) → DB, nunca caer a sin-filtro en silencio ──
        // El filtro por marca dependía de un read a `profiles` en CADA sync, envuelto en un
        // try/catch que ante CUALQUIER fallo dejaba la marca undefined → se leía SIN filtro de
        // TODAS las fuentes sin avisar (exactamente lo que el filtro evita). Fix de 3 piezas:
        //   1. Resolver desde cache local primero (sobrevive cortes de red / cold start), con la
        //      DB como refresco/fallback. La DB, al resolver, reescribe el cache.
        //   2. Separar "sin paquete conocido" (marca resuelta pero sin package: Otro wearable /
        //      Polar → discovery INTENCIONAL) de "no pude resolver" (no hay NINGUNA marca: cache
        //      vacío + DB falló/null). El segundo NO lee sin filtro.
        //   3. En "no pude resolver" → OMITIR este sync (return) para conservar el número anterior
        //      en vez de mostrar uno de otra fuente, + reportar a Sentry (hoy es mudo). El próximo
        //      ciclo de sync (5 min / foreground) reintenta; un sync omitido es invisible y se
        //      recupera solo.
        const brandCacheKey = `crescen_wearable_model_${user.id}`;
        let hcBrandModel: string | undefined;
        let resolvedFrom: 'cache' | 'db' | 'none' = 'none';
        // 1a. Cache primero.
        try {
          const cached = await SecureStore.getItemAsync(brandCacheKey);
          if (cached) { hcBrandModel = cached; resolvedFrom = 'cache'; }
        } catch {}
        // 1b. DB — refresca el cache si resuelve; si falla, conservamos lo del cache.
        let dbQueryFailed = false;
        try {
          const { data: profRow } = await supabase
            .from('profiles')
            .select('wearable_model')
            .eq('id', user.id)
            .maybeSingle();
          const dbModel = profRow?.wearable_model ?? undefined;
          if (dbModel) {
            hcBrandModel = dbModel;
            resolvedFrom = 'db';
            try { await SecureStore.setItemAsync(brandCacheKey, dbModel); } catch {}
          }
        } catch { dbQueryFailed = true; }

        const brandPkg = hcBrandModel ? PACKAGE_BY_BRAND[hcBrandModel] : undefined;

        // 2+3. "No pude resolver": no hay NINGUNA marca (ni cache ni DB). Distinto de "sin paquete
        // conocido" (hcBrandModel tiene un valor como 'Otro wearable'/'Polar' → discovery abajo).
        // Omitir el sync + reportar. NO leer sin filtro.
        if (!hcBrandModel) {
          // PUNTO 2: marcar que se omitió por marca no resuelta. Un effect sobre
          // profile?.wearableModel reintenta el sync APENAS la marca resuelva, sin esperar los 5
          // min ni un foreground. (Con el punto 1 el cache ya se escribe antes de setSource, así
          // que este camino casi no debería dispararse; queda como red si cache y DB fallan.)
          brandUnresolvedRef.current = true;
          reportEvent({
            flow: 'sync', level: 'warning',
            title: '[HC] marca no resuelta — sync omitido (no leer sin filtro)',
            provider: 'health_connect', outcome: 'skipped',
            fingerprint: ['hc-brand-unresolved'],
            extra: { resolvedFrom, dbQueryFailed, source },
          });
          crumb('sync', `[HC] brand unresolved (cache empty, db ${dbQueryFailed ? 'failed' : 'null'}) → skip sync, keep previous value`);
          return 'unchanged'; // omitimos: no tocamos metrics → se conserva el valor anterior
        }
        // Resuelta: limpiar el flag de reintento por marca.
        brandUnresolvedRef.current = false;

        const hcOriginFilter: string[] | undefined = brandPkg ? [brandPkg] : undefined;

        // Día COMPLETO (todayStart→todayEnd), no hasta-ahora — ver el comentario de todayEnd.
        const hcResult = await getHCTotalCalories(todayStart, todayEnd, hcOriginFilter);
        totalBurned = hcResult.total;
        setCalorieCompleteness(hcResult.completeness);
        hcDiagnostics = hcResult.diagnostics;

        if (brandPkg) {
          // Filtered by the chosen brand → single source, no conflict. Discovery does not apply.
          setOriginConflict(null);
        } else if (hcResult.recordCount > 0) {
          // ─── No known package ("Otro wearable" / Polar): DISCOVERY ──────────
          const origins = Object.keys(hcResult.diagnostics.dataOrigins);
          if (origins.length === 1) {
            // Single origin — auto-save as the resolved origin. No user interaction needed.
            const detectedOrigin = origins[0];
            crumb('sync', `[HC] Auto-detected single origin (no-package path): ${detectedOrigin}`);
            setOriginConflict(null);
            await supabase
              .from('profiles')
              .update({ wearable_data_origin: detectedOrigin, wearable_model: BRAND_BY_PACKAGE[detectedOrigin] || detectedOrigin, updated_at: new Date().toISOString() })
              .eq('id', user.id);
          } else if (origins.length > 1) {
            // Multiple origins — data may be duplicated. DON'T use these values.
            crumb('sync', `[HC] CONFLICT: ${origins.length} origins detected: ${origins.join(', ')}`);
            setOriginConflict(origins);
            totalBurned = 0; // Discard — could be inflated
          }
        }

        // ─── Brand-not-writing diagnosis ──────────────────────────────────────
        // If today produced no usable data AND the user has a mappable brand, widen the window
        // to HC_BRAND_ORIGIN_DIAGNOSTIC_DAYS: if that brand's package wrote NOTHING in that span,
        // it's a config problem (not "didn't move today"). Only for a real conflict-free source;
        // when there's an origin conflict the message is the conflict one, not this.
        let brandNotWritingNow = false;
        let suggestedBrandNow: string | null = null; // punto 6
        const expectedPkg = hcBrandModel ? PACKAGE_BY_BRAND[hcBrandModel] : undefined;
        const hadUsableData = hcResult.recordCount > 0 && hcResult.completeness !== 'none';
        if (expectedPkg && !hadUsableData && !(originConflict && originConflict.length > 1)) {
          const windowStart = new Date(now.getTime() - HC_BRAND_ORIGIN_DIAGNOSTIC_DAYS * 86400000);
          try {
            const diag = await getHCTotalCalories(windowStart, now); // discovery (no filter)
            const brandWroteSomething = (diag.diagnostics.dataOrigins[expectedPkg] ?? 0) > 0;
            brandNotWritingNow = !brandWroteSomething;
            crumb('sync', `[HC] brand-not-writing check: expected=${expectedPkg} wrote=${brandWroteSomething} over ${HC_BRAND_ORIGIN_DIAGNOSTIC_DAYS}d`);
            // Punto 6: si la marca elegida no escribió, ¿otra marca HABILITADA sí? Sugerirla.
            if (brandNotWritingNow) {
              suggestedBrandNow = pickSuggestedBrand(
                diag.diagnostics.dataOrigins, hcBrandModel,
                PACKAGE_BY_BRAND, HC_BRAND_ENABLED, HC_BRAND_PREFERENCE_ORDER,
              );
              if (suggestedBrandNow) crumb('sync', `[HC] marca sugerida: ${suggestedBrandNow} (elegida=${hcBrandModel} no escribe)`);
            }
          } catch { brandNotWritingNow = false; } // read failed → don't accuse, stay neutral
        }
        setBrandNotWriting(brandNotWritingNow);
        setSuggestedBrand(suggestedBrandNow);

        // B3: bajado de captureMessage('info') a breadcrumb (antes era un issue/ruido por cada
        // sync). Queda en el trail de cualquier evento posterior, sin crear issues.
        addBreadcrumb({ category: 'sync', message: `[HC] read: ${hcResult.total} kcal, ${hcResult.recordCount} records, completeness=${hcResult.completeness}`, level: 'info' });

        // B3: aviso de GASTO INCOMPLETO PERSISTENTE (3 lecturas consecutivas) por marca+completeness.
        // (e) SOLO 'partial_no_basal'/'partial_no_active' (la marca entrega un lado de forma
        // persistente — eso sí es un problema de configuración real). 'none' se SACÓ: a la mañana,
        // "none" con la marca escribiendo en los últimos 3 días es NORMAL (el reloj aún no volcó el
        // día de hoy) — reportarlo generaba falsos "Garmin / none" como el de las 12:04 UTC. El caso
        // "none porque la marca nunca escribe" ya lo cubre el aviso de brandNotWriting, no este.
        // Resetea a los 3 → emite UNA vez por fingerprint (no spamea). 'complete' resetea el contador.
        const comp = hcResult.completeness;
        const isIncomplete = comp === 'partial_no_basal' || comp === 'partial_no_active';
        if (isIncomplete) {
          hcIncompleteReadsRef.current += 1;
          const fp = `${hcBrandModel ?? 'unknown'}|${comp}`;
          if (hcIncompleteReadsRef.current >= 3 && hcIncompleteReportedRef.current !== fp) {
            hcIncompleteReportedRef.current = fp;
            reportEvent({
              flow: 'sync', level: 'warning',
              title: `[HC] gasto incompleto persistente — ${hcBrandModel ?? 'marca?'} / ${comp}`,
              provider: 'health_connect', outcome: 'no_data',
              fingerprint: ['hc-incomplete', hcBrandModel ?? 'unknown', comp],
              extra: {
                brand: hcBrandModel ?? null,
                completeness: comp,
                decisionBranch: hcResult.diagnostics?.decisionBranch ?? null,
                activeKcal: hcResult.diagnostics?.activeKcal ?? null,
                basalKcal: hcResult.diagnostics?.basalKcal ?? null,
                totalKcal: hcResult.total,
                consecutiveReads: hcIncompleteReadsRef.current,
              },
            });
          }
        } else if (comp === 'complete') {
          hcIncompleteReadsRef.current = 0;
          hcIncompleteReportedRef.current = null; // permite re-avisar si vuelve a degradarse
        }

        // Write last-data timestamp if we got actual records (not just 0 from empty)
        if (hcResult.recordCount > 0) {
          try { await SecureStore.setItemAsync(`crescen_hc_last_data_${user.id}`, new Date().toISOString()); } catch {}
        }
      }
      const dateKey = todayKey();
      setCycleDateKey(dateKey);
      setCycleDateKeyConfirmed(true); // Confirmed by Health API read, not cache/DB

      // ─── WEARABLE DAY MODEL — WHY HC/APPLE USE CALENDAR DAY ───────────────
      //
      // Wearables fall into two day models:
      //
      // PHYSIOLOGICAL MODEL — day resets on detected wake:
      //   Whoop (sleep-to-sleep blocks), Oura (daily readiness cycle)
      //
      // CALENDAR MODEL — day resets at 00:00 local:
      //   Apple Watch (24h activity rings), Samsung Galaxy (24h daily activity),
      //   Garmin & CIQRA (calendar day, with biological energy window overlay)
      //
      // Health Connect and HealthKit receive data from calendar-model devices.
      // These platforms reset calorie accumulators (active + basal) at midnight.
      // There is NO data to construct a wake-to-wake cycle — the wearable only
      // delivers the accumulated total since 00:00. Deriving a cycle from
      // SleepSession would create a window with no calorie data backing it.
      //
      // The calendar day here is NOT a simplification. It's the unit the source
      // platform measures in and the only window for which calorie data exists.
      //
      // Whoop is the exception: its API delivers metrics per physiological cycle
      // (cycle.start → cycle.end), and calorie data spans that window natively.
      //
      // FUTURE INTEGRATIONS: recovery-focused devices (Oura, future competitors)
      // tend toward the physiological model; activity-focused devices tend toward
      // calendar. When integrating a new wearable, determine its day model FIRST
      // — it defines how cycleDateKey is derived and what window has real data.
      //
      // DO NOT change this to a sleep-derived cycle. The cycle would exist without
      // backing calorie data from the wearable.
      // ────────────────────────────────────────────────────────────────────────

      // Apple/HC: window is today's calendar day in LOCAL timezone
      setCycleStart(todayStart.toISOString());
      setCycleEnd(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).toISOString());

      const appleMetrics: WhoopData = {
        recovery: null, // Apple/HC does not provide recovery
        sleep: null,    // Sleep is handled separately via TodayContextBlock
        strain: null,   // Apple/HC does not provide strain
        kcalBurned: totalBurned,
        hrv: 0,
        restingHr: 0,
      };

      setMetrics(appleMetrics);

      const provider = Platform.OS === 'ios' ? 'apple' : 'health_connect';

      // Build read diagnostics JSONB (always written, even when 0 calories)
      const appVersion = `${Constants.expoConfig?.version ?? '?'}+${Platform.OS === 'ios' ? Constants.expoConfig?.ios?.buildNumber ?? '0' : Constants.expoConfig?.android?.versionCode ?? 0}`;
      // Read wearable brand from user_wearable_connections (cheap, on-device resolved)
      let userBrand: string | null = null;
      try {
        const { data: conn } = await supabase
          .from('user_wearable_connections')
          .select('metadata')
          .eq('user_id', user.id)
          .eq('provider', provider)
          .maybeSingle();
        userBrand = conn?.metadata?.brand ?? conn?.metadata?.model ?? null;
      } catch {}
      // If not in connections metadata, try profiles.wearable_model
      if (!userBrand) {
        try {
          const { data: prof } = await supabase
            .from('profiles')
            .select('wearable_model')
            .eq('id', user.id)
            .maybeSingle();
          userBrand = prof?.wearable_model ?? null;
        } catch {}
      }

      const readDiag = hcDiagnostics ? {
        ...hcDiagnostics,
        readAt: new Date().toISOString(),
        appVersion,
        brand: userBrand,
      } : null;

      // A3: a esta altura la lectura de la plataforma (iOS HealthKit / Android HC) ya se ejecutó —
      // marcar didRead ANTES de persistir (un read vacío también cuenta como "leí y no había").
      // Las rutas que NO leen (init falló, permisos revocados, marca no resuelta) retornan antes
      // de acá, así que didRead queda false y firstSyncDone no se marca por ellas.
      didRead = true;
      // ALWAYS persist — a read that found nothing is diagnostic information
      await persistMetrics(user.id, provider, dateKey, appleMetrics, { totalBurned }, readDiag);

      if (totalBurned > 0) {
        // Got real data — update freshness, reset zero counter, mark connected
        // Value-changed detection: compare the fresh total against the value shown
        // before this sync. Rounded to integer to match how kcalBurned is displayed.
        healthResult = Math.round(totalBurned) === Math.round(prevKcal ?? 0) ? 'unchanged' : 'changed';
        setLastUpdated(new Date());
        setLastUpdatedDateKey(dateKey); // Apple/HC: calendar day (dateKey = todayKey()) — item 3
        setNeedsReconnect(false);
        setIsOffline(false);
        initialLoadDoneRef.current = true;
        healthZeroReadsRef.current = 0;
        hadDataBeforeRef.current = true;

        await supabase
          .from('user_wearable_connections')
          .upsert({
            user_id: user.id,
            provider,
            status: 'connected',
            last_sync_at: new Date().toISOString(),
            connected_at: new Date().toISOString(),
          }, { onConflict: 'user_id,provider' });
      } else {
        // Zero calories — read corrió OK pero la plataforma no entregó gasto todavía.
        // (b) NO es un fallo: devolver 'no_data' para que el banner sea neutro, no rojo.
        healthResult = 'no_data';
        // (d) INFERENCIA POR ZERO-READS: SOLO iOS.
        // En Android los permisos son VERIFICABLES (getGrantedPermissions, arriba en esta
        // función) → no hace falta inferir "permisos perdidos" por lecturas en 0. Hacerlo era
        // dañino: una mañana normal (el reloj aún no volcó el día a Health Connect) acumulaba
        // 6 ceros y marcaba la conexión 'expired' → "Conexión expirada" falsa para CUALQUIER
        // usuario HC (Android 95, Garmin, active=0/basal=1565 sintético/total=0, hadDataBefore
        // true por haber leído el día anterior). En iOS NO se pueden consultar permisos de
        // lectura de HealthKit, así que ahí el contador de ceros sigue siendo la única señal.
        if (Platform.OS === 'ios') {
          // Only count towards disconnection if user previously had data
          // NEVER count zeros when offline — that's a network issue, not permissions
          if (hadDataBeforeRef.current && !isOffline) {
            healthZeroReadsRef.current += 1;
            if (healthZeroReadsRef.current >= HEALTH_ZERO_READS_THRESHOLD) {
              // Sustained zero reads with prior history → likely permissions revoked
              captureError('Health platform likely permissions lost (consecutive zero reads)', {
                level: 'warning',
                tags: { source: 'wearable_sync', provider, reason: 'consecutive_zeros' },
                extra: { consecutiveZeros: healthZeroReadsRef.current },
              });
              setNeedsReconnect(true);
              await supabase
                .from('user_wearable_connections')
                .upsert({
                  user_id: user.id,
                  provider,
                  status: 'expired',
                }, { onConflict: 'user_id,provider' });
            }
          }
        }
        initialLoadDoneRef.current = true;
        // Do NOT update lastUpdated — it must reflect last successful data read
      }
    } catch (e) {
      // Detect network errors — don't attribute to permissions
      const isNetworkError = e instanceof TypeError || (e as any)?.message?.includes('Network');
      if (isNetworkError) {
        setIsOffline(true);
      }
      // Report to Sentry with context: user_id, provider, and which step failed.
      // The read_diagnostics table covers the NORMAL path; this covers exceptions
      // that prevent reaching the persist step (no DB record written).
      const provider = Platform.OS === 'ios' ? 'apple' : 'health_connect';
      captureError(e instanceof Error ? e : new Error(String(e)), {
        level: 'error',
        tags: { source: 'wearable_sync', provider, step: 'syncFromHealthPlatform' },
        extra: {
          user_id: user.id,
          step: 'health_read_or_persist',
          isNetwork: isNetworkError,
          platform: Platform.OS,
        },
      });
      initialLoadDoneRef.current = true;
    } finally {
      setLoading(false);
      setRefreshing(false);
      syncInProgressRef.current = false;
      // A3: marcar firstSyncDone SOLO si el provider activo es apple/HC Y la lectura se ejecutó
      // (didRead). Decisión pura + testeada (shouldMarkFirstSync).
      if (shouldMarkFirstSync(sourceRef.current, 'health', didRead)) {
        firstSyncDoneRef.current = true;
      }
      // A2: reintentar un sync omitido por mutex apenas se libera.
      if (pendingSyncRef.current) {
        const pend = pendingSyncRef.current;
        pendingSyncRef.current = false;
        crumb('sync', 'syncFromHealthPlatform: re-run pending sync after mutex release');
        setTimeout(() => runActiveSyncRef.current?.(pend.isRefresh, 'mutex-retry'), 0);
      }
    }

    // 'changed'/'unchanged' set on a successful non-zero read; 'no_data' on a read that
    // ran OK but returned no expenditure (neutral, not an error); every failure path
    // (init/permission failure, exception) leaves the initial 'failed'.
    return healthResult;
  }, [user?.id]);

  // A1: selector de sync por source, ÚNICA fuente de verdad para foreground / auto-refresh /
  // reintentos. Antes el ternario `source==='apple'||'health_connect' ? HC : Whoop` caía en Whoop
  // cuando source era null (cuenta nueva en onboarding, antes de que onAllow setee el source) →
  // corría el provider equivocado, tomaba el mutex y bloqueaba el sync real (bug A1-A4).
  // Ahora: apple/HC → su sync; whoop SOLO si source==='whoop' o whoopStatus==='connected'; si no
  // (source null y sin Whoop) → NO-OP, se espera a que source resuelva (el trigger effect dispara
  // el sync correcto al cambiar source). Lee source/whoopStatus vía ref para no quedar stale.
  const runActiveSync = useCallback((isRefresh: boolean, origin: string = 'runActiveSync') => {
    const choice = pickSyncProvider(sourceRef.current, whoopStatusRef.current);
    if (choice === 'health') { syncFromHealthPlatform(isRefresh, origin); return; }
    if (choice === 'whoop') { syncFromWhoop(isRefresh, origin); return; }
    // 'none': source null sin Whoop conectado → no-op (no disparar Whoop por defecto).
    crumb('sync', `runActiveSync NO-OP: source=${sourceRef.current}, whoopStatus=${whoopStatusRef.current}, origin=${origin}`);
  }, [syncFromHealthPlatform, syncFromWhoop]);
  runActiveSyncRef.current = runActiveSync;

  // PUNTO 2: reintentar un sync HC omitido por marca no resuelta APENAS la marca resuelve.
  // La marca (brand de useHealthKit = crescen_wearable_brand_) se setea en onAllow síncronamente;
  // cuando pasa de null a un valor, si quedó un sync pendiente por "marca no resuelta", re-correr
  // de inmediato — sin esperar el foreground ni el auto-refresh de 5 min. Solo para HC.
  const prevBrandRef = useRef(brand);
  useEffect(() => {
    const was = prevBrandRef.current;
    prevBrandRef.current = brand;
    if (!was && brand && brandUnresolvedRef.current && sourceRef.current === 'health_connect') {
      crumb('sync', `[HC] marca resuelta (${brand}) → reintento inmediato del sync omitido`);
      brandUnresolvedRef.current = false;
      runActiveSync(false, 'brand-resolved');
    }
  }, [brand, runActiveSync]);

  // (f)-2: Confirmar el día CALENDARIO para Apple/HC apenas se conoce el source, SIN esperar a
  // que una lectura llegue a setCycleDateKeyConfirmed(true) en syncFromHealthPlatform.
  //
  // Apple/HC usan modelo calendario (documentado en el WEARABLE DAY MODEL): el día es todayKey()
  // por construcción, no hay nada que "confirmar por API" como en Whoop (que sí depende del ciclo
  // activo que entrega la API). Antes, cycleDateKey se hidrataba sin confirmar desde cache/DB
  // (:254, :313) y la confirmación solo llegaba si un read alcanzaba :954 — cuando el gasto HC
  // llega tarde (Garmin de mañana, lecturas en 0), la sesión quedaba con cycleDateKeyConfirmed=
  // false clavada en el día anterior (bug Android 95) → ensureCurrentDayRow trabado en Guard1.
  // Apple no se trababa porque HealthKit entrega el basal temprano y el read confirmaba enseguida.
  // Esto replica ese efecto por construcción: para apple/HC, el día de hoy queda confirmado al
  // resolver el source. Whoop NO entra acá (sigue confirmando por ciclo de la API).
  // MODO OBJETIVO: también confirma el día calendario (provider 'manual', sin wearable que
  // confirme por API). Sin esto quedaría trabado en Guard1 de ensureCurrentDayRow igual que el bug
  // de HC. Whoop no entra (confirma por ciclo). source null en modo wearable tampoco (no eligió).
  const isTargetMode = source == null && trackingMode === 'target';
  // Deriva y fija el día vigente del modelo calendario. Apple/HC: corte MEDIANOCHE (todayKey,
  // cycleStart = 00:00 local). MODO OBJETIVO: corte 04:00 (dayKeyWithCutoff) — entre 00:00 y 04:00
  // el día sigue siendo el de ayer; cycleStart = las 04:00 del bloque vigente. Whoop NO entra
  // (confirma por ciclo, no por esto). Idempotente: no re-setea si el key no cambió.
  const confirmCalendarDay = useCallback(() => {
    if (isTargetMode) {
      const key = dayKeyWithCutoff(TARGET_DAY_CUTOFF_HOUR);
      const start = blockStartWithCutoff(TARGET_DAY_CUTOFF_HOUR);
      setCycleDateKey(prev => (prev === key ? prev : key));
      // cycleStart SIEMPRE se alinea al bloque vigente (a diferencia del ?? de apple/HC): al rolar
      // a las 04:00 la ventana debe moverse al bloque nuevo, no quedar pegada al anterior.
      setCycleStart(prev => (prev === start ? prev : start));
      setCycleDateKeyConfirmed(true);
      return;
    }
    // Apple/HC: medianoche (sin cambios respecto del comportamiento previo).
    const calendarKey = todayKey();
    setCycleDateKey(prev => (prev === calendarKey ? prev : calendarKey));
    setCycleStart(prev => prev ?? new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 0, 0, 0).toISOString());
    setCycleDateKeyConfirmed(true);
  }, [isTargetMode]);

  useEffect(() => {
    if (!user) return;
    if (!confirmsCalendarDayOnSourceResolve(source, trackingMode)) return;
    confirmCalendarDay();
  }, [user?.id, source, trackingMode, confirmCalendarDay]);

  // ROLLOVER 04:00 (modo objetivo): timer que re-deriva el día vigente al cruzar el corte, con la
  // app abierta. Gateado por isTargetMode. Si el timer no corre en segundo plano (iOS suspende),
  // el re-derivar al volver a foreground (effect siguiente) lo cubre. Dispara UNA vez por cruce:
  // reprograma al siguiente borde de 04:00 tras cada disparo; confirmCalendarDay es idempotente.
  useEffect(() => {
    if (!user || !isTargetMode) return;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleNext = () => {
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), TARGET_DAY_CUTOFF_HOUR, 0, 0, 0);
      if (now.getHours() >= TARGET_DAY_CUTOFF_HOUR) next.setDate(next.getDate() + 1); // próximo 04:00
      const ms = Math.max(1000, next.getTime() - now.getTime());
      timer = setTimeout(() => {
        // Re-deriva al bloque nuevo. El cambio de cycleDateKey dispara el sweep/ensureCurrentDayRow
        // en DayClosureProvider (sus effects dependen de cycleDateKey). No hay sync de salud en
        // target (runActiveSync sería no-op: pickSyncProvider(null,...) = 'none'), así que no se llama.
        confirmCalendarDay();
        scheduleNext();                 // reprograma el siguiente borde
      }, ms);
    };
    scheduleNext();
    return () => clearTimeout(timer);
  }, [user?.id, isTargetMode, confirmCalendarDay]);

  // Re-derivar al volver a foreground (modo objetivo): cubre el caso de que el timer no haya
  // corrido en segundo plano (la app estuvo suspendida mientras cruzaba las 04:00).
  useEffect(() => {
    if (!user || !isTargetMode) return;
    const handler = (state: string) => { if (state === 'active') confirmCalendarDay(); };
    const sub = AppState.addEventListener('change', handler);
    return () => sub.remove();
  }, [user?.id, isTargetMode, confirmCalendarDay]);

  // 3. Trigger sync al montar — según source
  useEffect(() => {
    if (__DEV__) console.log(`[wearable-sync] Trigger effect ENTRY: user=${!!user}, source=${source}, whoopStatus=${whoopStatus}`);
    if (!user) return;
    if (source === 'apple' || source === 'health_connect') {
      syncFromHealthPlatform(false, 'trigger-source');
    } else if (source === 'whoop') {
      // Whoop: sync unless loading OR already in error (dead token).
      // Retrying on 'error' just re-hits the terminal refresh failure and logs
      // the same "TERMINAL failure" twice per load. The reconnect flow (which
      // sets status back to 'connected'/'loading') is what should re-trigger a sync.
      if (whoopStatus === 'loading' || whoopStatus === 'error') {
        if (__DEV__) console.log(`[wearable-sync] Trigger: source=whoop but whoopStatus=${whoopStatus}, skipping`);
        return;
      }
      if (__DEV__) console.log(`[wearable-sync] Trigger: calling syncFromWhoop, whoopStatus=${whoopStatus}`);
      syncFromWhoop(false, 'trigger-source');
    } else {
      // source is null — no wearable connected, resolve loading immediately
      if (__DEV__) console.log(`[wearable-sync] Trigger: source=null, no wearable — resolving loading`);
      setLoading(false);
      initialLoadDoneRef.current = true;
    }
  }, [user?.id, source, whoopStatus]);

  // Auto-refresh every 5 minutes
  useEffect(() => {
    if (!user) return;
    // A1: usar runActiveSync (no el ternario que caía en Whoop con source null).
    const interval = setInterval(() => runActiveSync(false, 'auto-refresh'), 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [user?.id, runActiveSync]);

  // Sync when app returns to foreground (if >2 min since last sync)
  const lastSyncTimeRef = useRef<number>(Date.now());
  useEffect(() => {
    // Update ref whenever lastUpdated changes (successful sync)
    if (lastUpdated) lastSyncTimeRef.current = lastUpdated.getTime();
  }, [lastUpdated]);

  useEffect(() => {
    if (!user) return;
    const handler = (state: string) => {
      if (state === 'active') {
        const elapsed = Date.now() - lastSyncTimeRef.current;
        if (elapsed >= MIN_RESYNC_MS) {
          runActiveSync(false, 'foreground'); // A1: no disparar Whoop por defecto con source null
        }
      }
    };
    const sub = AppState.addEventListener('change', handler);
    return () => sub.remove();
  }, [user?.id, runActiveSync]);

  const refresh = useCallback(async (): Promise<SyncResult> => {
    if (source === 'apple' || source === 'health_connect') return syncFromHealthPlatform(true, 'pull-to-refresh');
    return syncFromWhoop(true, 'pull-to-refresh');
  }, [source, syncFromWhoop, syncFromHealthPlatform]);

  // Network connectivity detection via NetInfo — debounce offline to avoid false positives on iOS screen unlock
  syncOnReconnectRef.current = refresh;
  const offlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener(state => {
      const offline = !(state.isConnected && state.isInternetReachable !== false);

      if (offline) {
        // Debounce: only declare offline after 2s of sustained no-connectivity
        if (!offlineTimerRef.current) {
          offlineTimerRef.current = setTimeout(() => {
            setIsOffline(true);
            offlineTimerRef.current = null;
          }, 2000);
        }
      } else {
        // Back online: clear debounce timer and update immediately
        if (offlineTimerRef.current) {
          clearTimeout(offlineTimerRef.current);
          offlineTimerRef.current = null;
        }
        if (wasOfflineRef.current && syncOnReconnectRef.current) {
          syncOnReconnectRef.current();
        }
        setIsOffline(false);
      }
      wasOfflineRef.current = offline;
    });
    return () => { unsubscribe(); if (offlineTimerRef.current) clearTimeout(offlineTimerRef.current); };
  }, []);

  // Derive connection state — single source of truth for ConfigScreen and Dashboard
  const connectionState: WearableConnectionState = (() => {
    if (!initialLoadDoneRef.current) return 'loading';
    // Source aún cargando de storage → 'loading', no afirmar nada sobre el wearable todavía.
    // Evita el flash "Sin wearable conectado" durante la ventana de carga async del source.
    if (!sourceLoaded) return 'loading';
    if (originConflict && originConflict.length > 1) return 'origin_conflict';
    // Error/dead-token win over 'connecting' (evidence of failure, not "still trying").
    if (needsReconnect) return 'disconnected';
    if (source === 'whoop' && whoopStatus === 'error') return 'disconnected';
    if (isOffline) return 'offline';
    // ─── 'none' — SIN WEARABLE POR ELECCIÓN (no "cargando") ────────────────────
    // El usuario eligió no conectar: source resuelto de storage (sourceLoaded) y es null, sin
    // Whoop conectado, sin token vencido (needsReconnect ya devolvió 'disconnected' arriba).
    // Antes este caso caía en `!lastUpdated → 'loading'` (abajo) y quedaba en "cargando"
    // permanente, porque un usuario sin wearable nunca sincroniza → lastUpdated nunca se puebla.
    // Va ARRIBA de sourceChosen/connecting/loading para interceptarlo; va DEBAJO de los guards de
    // error/offline para que un fallo no se lea como "none". `sourceLoaded` (guard de arriba, que
    // devuelve 'loading' mientras source se resuelve) garantiza que un usuario CON wearable en cold
    // start NO entre acá: hasta que source no esté resuelto, seguimos en 'loading'.
    if (sourceLoaded && source === null && whoopStatus !== 'connected' && !needsReconnect) return 'none';
    // ─── 'connecting' — EVIDENCE OF DATA, NOT OF ATTEMPT ───────────────────────
    // Depends on whether the sync brought DATA, not on whether it was tried. "Intenté"
    // ≠ "obtuve": the state the user cares about is the second.
    //
    // connecting = source chosen + NEVER had data (lastUpdated === null). lastUpdated is
    // restored from cache/DB on cold start, so an ESTABLISHED user always has it populated
    // (even from yesterday) → never 'connecting'; only a brand-new account (no cache, no
    // prior row) has lastUpdated === null → the genuine first-connection window.
    //
    // WHY presence-of-data, not attempt: a first sync can ABORT (token still restoring),
    // and that abort is NOT evidence of a completed attempt — it's "haven't really tried".
    // Keying on lastUpdated (data landed) keeps us in 'connecting' until real data arrives,
    // without a failed/aborted attempt kicking us out prematurely.
    //
    // ERROR STILL WINS: needsReconnect / whoopStatus==='error' are checked ABOVE, so a dead
    // token → 'disconnected' regardless (a real failure is never hidden as 'connecting').
    //
    // NORMAL MORNING (established user, cycle not scored yet): lastUpdated is populated from
    // a previous day → falls through to 'no_data' below (which has the Whoop "cycle not
    // processed yet" copy), NOT 'connecting'. Correct: they're connected, today's data
    // just doesn't exist yet.
    //
    // NO CLOCK: state derives from data presence + error signals, never from elapsed time.
    const sourceChosen = source !== null || whoopStatus === 'connected';

    // ─── lastUpdated is only honored for TODAY — APPLE/HC ONLY (item 3) ────────
    // A successful read from YESTERDAY leaves `lastUpdated` populated across midnight. For Apple/HC
    // (calendar-day model), that stale timestamp would keep enabling today's states (connected/
    // stale/no_data) after midnight. We gate those two providers on "lastUpdated belongs to today"
    // (lastUpdatedDateKey === todayKey(), both written together on every Apple/HC read).
    //
    // WHOOP IS EXCLUDED FROM THIS GATE (unchanged from before): Whoop's "day" is its cycle, which
    // can legitimately span midnight, and its freshness was always keyed purely on `lastUpdated !=
    // null`. Associating it to a calendar day would wrongly demote an active cross-midnight cycle.
    // So for Whoop, lastUpdatedIsToday falls back to the original `lastUpdated != null`.
    const isAppleOrHC = source === 'apple' || source === 'health_connect';
    const lastUpdatedIsToday = lastUpdated != null && (
      isAppleOrHC ? lastUpdatedDateKey === todayKey() : true
    );

    // ─── 'no_data' — REACHABLE even when today never produced a fresh read (item 2) ───
    // APPLE/HC ONLY. A first sync that COMPLETED and found 0 kcal must land on 'no_data' (which
    // shows the "data arrives when your watch syncs" copy), NOT stay stuck on 'connecting'
    // ("preparing…"). On Apple/HC a 0-kcal read never sets lastUpdated, so without this it could
    // never reach 'no_data'. Gate on the EXPLICIT flag firstSyncDoneRef (an actual completed read),
    // not inferred from lastUpdated/kcal.
    //
    // WHOOP EXCLUDED (keep unchanged): for Whoop, source can be 'whoop', so without this guard a
    // Whoop user with no lastUpdated would now hit 'no_data' here instead of the original
    // 'connecting' below. Whoop's own pending/no-data case is handled by the lower 'no_data' (it
    // reaches it because Whoop sets lastUpdated on sync). So this early block is Apple/HC only.
    if (isAppleOrHC && firstSyncDoneRef.current && !metrics.kcalBurned && !lastUpdatedIsToday) {
      return 'no_data';
    }

    // connecting = source chosen + no fresh read for TODAY yet + first sync not completed.
    if (sourceChosen && !lastUpdatedIsToday) return 'connecting';
    if (!lastUpdatedIsToday) return 'loading';
    // Source configured, sync completed, but no calorie data arrived → 'no_data'
    // Guard: only after first API sync completed this session (prevents flash during startup)
    if (source !== null && !metrics.kcalBurned && firstSyncDoneRef.current) return 'no_data';
    const elapsed = Date.now() - lastUpdated!.getTime();
    if (elapsed > STALE_THRESHOLD_MS) return 'stale';
    return 'connected';
  })();

  // ═══ B4 — INSTRUMENTACIÓN de transiciones de connectionState ═══════════════════════
  // Antes no quedaba rastro del connectionState ni del banner: los breadcrumbs solo viajan con un
  // evento. Acá: (1) breadcrumb en CADA cambio de estado (cero ruido, viaja con cualquier evento
  // posterior → sirve para reconstruir qué vio el usuario); (2) evento conn-stuck SOLO si el estado
  // se quedó en 'no_data' o 'connecting' más de 120s (lo accionable y hoy invisible), medido por
  // reloj de entrada al estado, sin spamear por cada parpadeo.
  const b4PrevStateRef = useRef<WearableConnectionState | null>(null);
  const b4EnteredAtRef = useRef<number>(Date.now());
  const b4StuckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const prev = b4PrevStateRef.current;
    if (prev === connectionState) return; // sin cambio
    // (1) breadcrumb de la transición. brand = wearable_model (Garmin/Samsung/…), NO el source
    // (health_connect). source va aparte. (Punto 3.)
    addBreadcrumb({
      category: 'conn-state',
      message: `${prev ?? 'init'} → ${connectionState}`,
      level: 'info',
      data: {
        source, whoopStatus, brand: brand ?? null,
        kcalBurned: metrics.kcalBurned ?? null,
        lastUpdatedIsToday: lastUpdated != null && ((source === 'apple' || source === 'health_connect') ? lastUpdatedDateKey === todayKey() : true),
        firstSyncDone: firstSyncDoneRef.current,
        ts: new Date().toISOString(),
      },
    });
    b4PrevStateRef.current = connectionState;
    b4EnteredAtRef.current = Date.now();
    // (2) conn-stuck: armar un timer de 120s SOLO para no_data/connecting. Si el estado sigue
    // siendo el mismo cuando dispara, emitir el evento. Se limpia al cambiar de estado.
    if (b4StuckTimerRef.current) { clearTimeout(b4StuckTimerRef.current); b4StuckTimerRef.current = null; }
    if (connectionState === 'no_data' || connectionState === 'connecting') {
      const stateAtArm = connectionState;
      b4StuckTimerRef.current = setTimeout(() => {
        reportEvent({
          flow: 'sync', level: 'warning',
          title: `[CONN] atascado en ${stateAtArm} >120s`,
          provider: (source ?? 'unknown') as any,
          outcome: 'skipped',
          // Punto 3: brand = wearable_model (Garmin/Samsung), NO el source. El source va en extra.
          fingerprint: ['conn-stuck', stateAtArm, brand ?? source ?? 'none'],
          extra: {
            state: stateAtArm, source, whoopStatus, brand: brand ?? null,
            kcalBurned: metrics.kcalBurned ?? null,
            firstSyncDone: firstSyncDoneRef.current,
            secondsStuck: Math.round((Date.now() - b4EnteredAtRef.current) / 1000),
          },
        });
      }, 120 * 1000);
    }
    return () => { if (b4StuckTimerRef.current) { clearTimeout(b4StuckTimerRef.current); b4StuckTimerRef.current = null; } };
  }, [connectionState]);

  // ═══ TRANSITION DETECTOR — captura la desconexión "sin wearable" con dato previo ═══
  // Camino B: emite un reportEvent (evento real, arrastra breadcrumbs) EXACTAMENTE cuando
  // hasWearableData cae de true→false, o cuando connectionState pasa a 'disconnected'
  // teniendo dato previo en memoria. Fingerprint estable → agrupa como issue propio.
  // Espejo de HoyScreen: hasWearableData = (source resuelto O whoop conectado) Y kcalBurned>0.
  const hasWearableData = (source !== null || whoopStatus === 'connected') && (metrics.kcalBurned ?? 0) > 0;
  const prevHasDataRef = useRef(hasWearableData);
  const prevConnStateRef = useRef(connectionState);
  const prevKcalRef = useRef(metrics.kcalBurned);
  const prevSourceRef = useRef(source);
  const lossAtRef = useRef<number | null>(null); // ts de la última pérdida, para medir duración de la caída
  const prevUserIdRef = useRef<string | undefined>(user?.id);
  useEffect(() => {
    // Guarda: no emitir en logout ni cambio de cuenta. Al cerrar sesión / recrear la cuenta de
    // prueba, hasWearableData cae a false y connectionState a 'disconnected' como efecto colateral,
    // NO como el bug. Detectar user null o user.id distinto al render previo → resetear refs y salir.
    const userChanged = !user || user.id !== prevUserIdRef.current;
    prevUserIdRef.current = user?.id;
    if (userChanged) {
      prevHasDataRef.current = hasWearableData;
      prevConnStateRef.current = connectionState;
      prevKcalRef.current = metrics.kcalBurned;
      prevSourceRef.current = source;
      lossAtRef.current = null; // descartar cualquier pérdida pendiente de una cuenta anterior
      return;
    }

    const prevHad = prevHasDataRef.current;
    const prevConn = prevConnStateRef.current;
    const hadDataBefore = (prevKcalRef.current ?? 0) > 0;

    const lostData = prevHad && !hasWearableData;
    const droppedToDisconnected = connectionState === 'disconnected' && prevConn !== 'disconnected' && hadDataBefore;
    // Cuenta nueva que recién conectó: 'disconnected' SIN dato previo pero con whoopStatus
    // 'connected' es contradictorio de por sí → capturarlo aparte.
    const droppedWhileConnected = connectionState === 'disconnected' && prevConn !== 'disconnected'
      && !hadDataBefore && whoopStatus === 'connected';

    if (lostData || droppedToDisconnected || droppedWhileConnected) {
      lossAtRef.current = Date.now();
      reportEvent({
        flow: 'sync',
        level: 'warning',
        title: '[WEARABLE] hasWearableData cayó / desconexión con contexto',
        provider: (source === 'apple' ? 'apple' : source === 'health_connect' ? 'health_connect' : source === 'whoop' ? 'whoop' : 'none') as any,
        outcome: 'blocked',
        fingerprint: ['wearable-data-lost'],
        extra: {
          trigger: lostData ? 'hasWearableData_true_to_false'
            : droppedToDisconnected ? 'connectionState_to_disconnected'
            : 'disconnected_while_whoop_connected_no_prior_data',
          prevKcal: prevKcalRef.current ?? null,
          newKcal: metrics.kcalBurned ?? null,
          prevSource: prevSourceRef.current ?? null,
          newSource: source ?? null,
          whoopStatus,
          initialLoadDone: initialLoadDoneRef.current,
          prevConnectionState: prevConn,
          newConnectionState: connectionState,
          ts: new Date().toISOString(),
        },
      });
    }

    // Recuperación: hasWearableData vuelve false→true, o connectionState sale de 'disconnected'.
    // Mide la duración real de la caída (msSinceLoss), no la estima.
    const recoveredData = !prevHad && hasWearableData;
    const leftDisconnected = prevConn === 'disconnected' && connectionState !== 'disconnected';
    if ((recoveredData || leftDisconnected) && lossAtRef.current != null) {
      reportEvent({
        flow: 'sync',
        level: 'warning',
        title: '[WEARABLE] recuperación tras caída',
        provider: (source === 'apple' ? 'apple' : source === 'health_connect' ? 'health_connect' : source === 'whoop' ? 'whoop' : 'none') as any,
        outcome: 'ok',
        fingerprint: ['wearable-data-recovered'],
        extra: {
          trigger: recoveredData ? 'hasWearableData_false_to_true' : 'connectionState_left_disconnected',
          msSinceLoss: Date.now() - lossAtRef.current,
          newKcal: metrics.kcalBurned ?? null,
          newSource: source ?? null,
          whoopStatus,
          prevConnectionState: prevConn,
          newConnectionState: connectionState,
          ts: new Date().toISOString(),
        },
      });
      lossAtRef.current = null;
    }

    prevHasDataRef.current = hasWearableData;
    prevConnStateRef.current = connectionState;
    prevKcalRef.current = metrics.kcalBurned;
    prevSourceRef.current = source;
  }, [hasWearableData, connectionState, metrics.kcalBurned, source, whoopStatus, user?.id]);

  // ═══ DETECTOR PUNTO CIEGO — source null con Whoop 'connected' (contradictorio) ═══
  // Los detectores de arriba miran connectionState/hasWearableData, donde Whoop seguía
  // 'connected' → no vieron la caída del bug de saveProfile parcial. Este mira lo que el usuario
  // realmente ve: source cayó a null mientras whoopStatus sigue 'connected'. Eso es imposible en
  // estado sano (si Whoop está conectado, source debería ser 'whoop') → siempre es un bug.
  // Edge-triggered (solo en el flanco a la contradicción), gateado por sourceLoaded y user estable.
  const prevContradictionRef = useRef(false);
  useEffect(() => {
    // No evaluar durante carga inicial (source aún resolviéndose) ni en cambio de usuario.
    if (!sourceLoaded || !user) { prevContradictionRef.current = false; return; }
    const contradiction = source === null && whoopStatus === 'connected';
    if (contradiction && !prevContradictionRef.current) {
      reportEvent({
        flow: 'sync',
        level: 'warning',
        title: '[WEARABLE] source=null con Whoop connected (contradictorio)',
        provider: 'whoop',
        outcome: 'blocked',
        fingerprint: ['wearable-source-null-whoop-connected'],
        extra: {
          source: source ?? null,
          whoopStatus,
          kcalBurned: metrics.kcalBurned ?? null,
          connectionState,
          ts: new Date().toISOString(),
        },
      });
    }
    prevContradictionRef.current = contradiction;
  }, [source, whoopStatus, sourceLoaded, user?.id]);

  // ═══ HEARTBEAT — independent timer to detect when sync stops running ═══
  const lastSyncAttemptRef = useRef<number>(Date.now());
  const lastForegroundRef = useRef<number>(Date.now());
  // Mark every sync attempt (update at the START of syncFromWhoop/syncFromHealthPlatform)
  // We piggyback on the refreshing/loading state transitions
  useEffect(() => {
    if (refreshing || loading) lastSyncAttemptRef.current = Date.now();
  }, [refreshing, loading]);

  // Track when app returns to foreground (to discount suspended time)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') lastForegroundRef.current = Date.now();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!user) return;
    const HEARTBEAT_MS = 10 * 60 * 1000; // 10 minutes
    const STALE_ATTEMPT_MS = 15 * 60 * 1000; // 15 min without attempt = warning

    const heartbeat = setInterval(() => {
      const now = Date.now();
      const sinceLast = lastUpdated ? Math.round((now - lastUpdated.getTime()) / 60_000) : -1;
      const sinceAttempt = Math.round((now - lastSyncAttemptRef.current) / 60_000);

      // Only alert if the time without sync attempt exceeds threshold
      // AND the app has been in foreground long enough for a sync to have run.
      // If we just came back from background, the gap is expected (iOS suspended the app).
      const timeSinceForeground = now - lastForegroundRef.current;
      const isStaleAttempt = (now - lastSyncAttemptRef.current) > STALE_ATTEMPT_MS
        && timeSinceForeground > STALE_ATTEMPT_MS; // Only warn if app was active long enough

      reportEvent({
        flow: 'sync',
        level: isStaleAttempt ? 'warning' : 'info',
        title: `[SYNC HEARTBEAT] Último sync hace ${sinceLast}min`,
        provider: (source === 'apple' ? 'apple' : source === 'health_connect' ? 'health_connect' : source === 'whoop' ? 'whoop' : 'none') as any,
        outcome: isStaleAttempt ? 'blocked' : 'ok',
        fingerprint: ['sync-heartbeat'],
        extra: {
          minutes_since_last_success: sinceLast,
          minutes_since_last_attempt: sinceAttempt,
          minutes_since_foreground: Math.round(timeSinceForeground / 60_000),
          is_offline: isOffline,
          connection_state: connectionState,
          source,
          interval_active: true,
        },
      });
    }, HEARTBEAT_MS);

    return () => clearInterval(heartbeat);
  }, [user?.id, source, isOffline]);

  return { metrics, loading, lastUpdated, needsReconnect, connectionState, cycleDateKey, cycleDateKeyConfirmed, cycleStart, cycleEnd, calorieCompleteness, originConflict, brandNotWriting, suggestedBrand, refresh, refreshing };
}

// ─── Context + Provider + Public hook ────────────────────────────────────────

const defaultState: WearableMetricsState = {
  metrics: { recovery: null, sleep: null, strain: null, kcalBurned: null, hrv: 0, restingHr: 0 },
  loading: true, lastUpdated: null, needsReconnect: false,
  connectionState: 'loading', cycleDateKey: undefined,
  cycleDateKeyConfirmed: false, cycleStart: null, cycleEnd: null,
  calorieCompleteness: 'complete', originConflict: null, brandNotWriting: false, suggestedBrand: null,
  refresh: async () => 'failed', refreshing: false,
};

const WearableMetricsContext = createContext<WearableMetricsState>(defaultState);

export function WearableMetricsProvider({ children }: { children: React.ReactNode }) {
  const value = useWearableMetricsInternal();
  return React.createElement(WearableMetricsContext.Provider, { value }, children);
}

export function useWearableMetrics(): WearableMetricsState {
  return useContext(WearableMetricsContext);
}

/**
 * Persist a CLOSED Whoop cycle.
 * - If row exists and is already closed: do nothing.
 * - If row exists but not closed: update with final value and mark closed.
 * - If row does NOT exist: create it (recovers days when app wasn't opened).
 *   Only creates rows with metric_date >= user's account creation date.
 */
async function persistClosedCycle(
  userId: string,
  dateKey: string,
  kcalBurned: number,
  cycle: WhoopCycle,
  accountStartDate: string,
) {
  // Don't create rows for dates before the user's account was created
  if (dateKey < accountStartDate) return;

  // Check if row exists and its closed state
  const { data: existing } = await supabase
    .from('wearable_daily_metrics')
    .select('cycle_ended_at, whoop_cycle_id, frozen_at, calories_burned, last_cycle_updated_at, whoop_update_count')
    .eq('user_id', userId)
    .eq('provider', 'whoop')
    .eq('metric_date', dateKey)
    .maybeSingle();

  if (existing?.cycle_ended_at) {
    // Already has cycle_ended_at — check if still in consolidation window (updatable)
    if (existing.frozen_at) {
      // Frozen: fully immutable, skip
      return;
    }
    // In consolidation window: update calories_burned with latest value from API
    const cycleEndedTime = new Date(existing.cycle_ended_at).getTime();
    const elapsed = Date.now() - cycleEndedTime;
    if (elapsed < WHOOP_CONSOLIDATION_GRACE_MS) {
      // Still within grace window — update value
      const prevKcal = existing.calories_burned ? Math.round(Number(existing.calories_burned)) : 0;
      const newKcal = kcalBurned || null;
      // Instrumentación updated_at (sin histórico): guardar el updated_at de Whoop de ESTE sync y
      // subir el contador solo si cambió respecto al guardado. Con esto medimos cuándo Whoop deja
      // de tocar el ciclo (last_cycle_updated_at estable + count deja de subir).
      const cycleUpdatedAt = cycle.updated_at ?? null;
      const updatedAtChanged = cycleUpdatedAt != null && cycleUpdatedAt !== existing.last_cycle_updated_at;
      const nextCount = (existing.whoop_update_count ?? 0) + (updatedAtChanged ? 1 : 0);
      const { error: updateErr } = await supabase
        .from('wearable_daily_metrics')
        .update({
          calories_burned: newKcal,
          last_cycle_updated_at: cycleUpdatedAt ?? existing.last_cycle_updated_at,
          whoop_update_count: nextCount,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', userId)
        .eq('provider', 'whoop')
        .eq('metric_date', dateKey);
      if (!updateErr && (newKcal ?? 0) !== prevKcal) {
        crumb('sync', `[consolidation] Updated ${dateKey}: ${prevKcal} → ${newKcal} (${Math.round(elapsed / 60000)}min post-close)`);
        // Evento de corrección: un día YA MOSTRADO cambió de valor. Con el cierre temprano, esto es
        // lo que el usuario puede llegar a ver moverse. old/new/delta + minutos desde cycle_ended_at
        // para saber si las correcciones son frecuentes y de qué tamaño (decide si el número basta).
        reportEvent({
          flow: 'sync', level: 'warning',
          title: `[SYNC] cycle correction ${dateKey}: ${prevKcal} → ${newKcal}`,
          provider: 'whoop', outcome: 'no_change',
          fingerprint: ['cycle-correction', 'whoop'],
          extra: { date: dateKey, oldKcal: prevKcal, newKcal, deltaKcal: (newKcal ?? 0) - prevKcal, minSinceCycleEnd: Math.round(elapsed / 60000) },
        });
      }
    } else {
      // Grace window expired — freeze the row
      await supabase
        .from('wearable_daily_metrics')
        .update({ frozen_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('provider', 'whoop')
        .eq('metric_date', dateKey);
      crumb('sync', `[consolidation] Frozen ${dateKey}: ${kcalBurned} kcal (${Math.round(elapsed / 60000)}min post-close)`);
    }
    return;
  }

  // Don't overwrite a different active cycle's data (prevents date-key collision between cycles)
  if (existing && existing.whoop_cycle_id && existing.whoop_cycle_id !== cycle.id) {
    return;
  }

  const payload = {
    user_id: userId,
    provider: 'whoop',
    metric_date: dateKey,
    calories_burned: kcalBurned || null,
    calories_source: kcalBurned ? 'official' : null,
    calories_available: kcalBurned > 0,
    strain_value: cycle.score?.strain ? Math.round(cycle.score.strain * 10) / 10 : null,
    strain_source: cycle.score?.strain ? 'official' : null,
    strain_available: (cycle.score?.strain ?? 0) > 0,
    cycle_ended_at: cycle.end,
    whoop_cycle_id: cycle.id,
    raw_payload: { cycle_id: cycle.id, start: cycle.start, end: cycle.end, kilojoule: cycle.score?.kilojoule, score_state: cycle.score_state ?? null },
    // Write-once measurement: this branch runs only the FIRST time we persist the
    // cycle as closed (the already-closed branch above returns early and never
    // reaches here). Records WHEN we first saw it closed and its score_state then.
    // Never overwritten — consolidation/freeze updates target the other branch.
    first_closed_seen_at: new Date().toISOString(),
    first_closed_score_state: cycle.score_state ?? null,
    // Whoop's own updated_at for the cycle: separates "when WHOOP scored/touched
    // it" from first_closed_seen_at ("when WE looked"). Corrects the open-late
    // bias — even if we observe late, this tells us when Whoop actually scored.
    first_closed_cycle_updated_at: cycle.updated_at ?? null,
    // Instrumentación updated_at (NO write-once, se sobrescribe en cada sync de consolidación):
    // baseline en la primera vez que vemos el ciclo cerrado. whoop_update_count arranca en 0.
    last_cycle_updated_at: cycle.updated_at ?? null,
    whoop_update_count: 0,
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    // Row exists but not closed — update with final value
    const { error: updateErr } = await supabase
      .from('wearable_daily_metrics')
      .update(payload)
      .eq('user_id', userId)
      .eq('provider', 'whoop')
      .eq('metric_date', dateKey);
    if (updateErr) {
      if (__DEV__) console.error(`[wearable-sync] persistClosedCycle UPDATE FAILED:`, updateErr);
      captureError(new Error(`persistClosedCycle update failed: ${updateErr.message}`), {
        level: 'error',
        tags: { source: 'wearable_sync', provider: 'whoop', action: 'persist_closed_update' },
        extra: { dateKey, code: updateErr.code },
      });
    }
  } else {
    // No row — create it (day recovered from API)
    const { error: insertErr } = await supabase
      .from('wearable_daily_metrics')
      .insert(payload);
    if (insertErr) {
      if (__DEV__) console.error(`[wearable-sync] persistClosedCycle INSERT FAILED:`, insertErr);
      captureError(new Error(`persistClosedCycle insert failed: ${insertErr.message}`), {
        level: 'error',
        tags: { source: 'wearable_sync', provider: 'whoop', action: 'persist_closed_insert' },
        extra: { dateKey, code: insertErr.code },
      });
    }
  }
}

/**
 * Persist an ACTIVE Whoop cycle (provisional value, updates freely).
 * Does NOT write if the row is already closed (prevents overwriting final value).
 */
async function persistActiveCycle(
  userId: string,
  dateKey: string,
  metrics: WhoopData,
  cycle: WhoopCycle,
): Promise<boolean> { // returns true if data was written
  const { data: existing } = await supabase
    .from('wearable_daily_metrics')
    .select('cycle_ended_at')
    .eq('user_id', userId)
    .eq('provider', 'whoop')
    .eq('metric_date', dateKey)
    .maybeSingle();

  if (existing?.cycle_ended_at) {
    if (__DEV__) console.log(`[wearable-sync] persistActiveCycle SKIPPED: ${dateKey} already closed (cycle_ended_at=${existing.cycle_ended_at})`);
    addBreadcrumb({ category: 'wearable-sync', message: `persistActiveCycle SKIPPED: ${dateKey} already has cycle_ended_at=${existing.cycle_ended_at}`, level: 'warning' });
    captureError(`persistActiveCycle: skipping write for ${dateKey} — cycle_ended_at already set but cycle is active`, {
      level: 'warning',
      tags: { source: 'wearable_sync', action: 'persist_active_skipped' },
      extra: { dateKey, cycle_ended_at: existing.cycle_ended_at, cycle_id: cycle.id },
    });
    return false;
  }

  const payload = {
    user_id: userId,
    provider: 'whoop',
    metric_date: dateKey,
    recovery_value: metrics.recovery || null,
    recovery_source: metrics.recovery ? 'official' : null,
    recovery_available: (metrics.recovery ?? 0) > 0,
    sleep_value: metrics.sleep || null,
    sleep_source: metrics.sleep ? 'official' : null,
    sleep_available: (metrics.sleep ?? 0) > 0,
    strain_value: metrics.strain || null,
    strain_source: metrics.strain ? 'official' : null,
    strain_available: (metrics.strain ?? 0) > 0,
    calories_burned: metrics.kcalBurned || null,
    calories_source: metrics.kcalBurned ? 'official' : null,
    calories_available: (metrics.kcalBurned ?? 0) > 0,
    cycle_ended_at: null,              // Still active
    whoop_cycle_id: cycle.id,
    raw_payload: { cycle_id: cycle.id, start: cycle.start, end: cycle.end, kilojoule: cycle.score?.kilojoule, score_state: cycle.score_state ?? null },
    updated_at: new Date().toISOString(),
  };

  const { error: upsertErr } = await supabase
    .from('wearable_daily_metrics')
    .upsert(payload, { onConflict: 'user_id,provider,metric_date' });

  if (upsertErr) {
    // Network errors right after foreground return: retry once after 1.5s
    const isNetworkErr = upsertErr.message?.includes('fetch failed') || upsertErr.message?.includes('network') || upsertErr.message?.includes('Network');
    if (isNetworkErr) {
      crumb('sync', `persistActiveCycle: network error, retrying in 1.5s...`);
      await new Promise(r => setTimeout(r, 1500));
      const { error: retryErr } = await supabase
        .from('wearable_daily_metrics')
        .upsert(payload, { onConflict: 'user_id,provider,metric_date' });
      if (!retryErr) {
        if (__DEV__) console.log(`[wearable-sync] persistActiveCycle OK (retry): ${dateKey}`);
        return true;
      }
      // Retry also failed — report as error
      captureError(new Error(`persistActiveCycle upsert failed after retry: ${retryErr.message}`), {
        level: 'error',
        tags: { source: 'wearable_sync', provider: 'whoop', action: 'persist_active' },
        extra: { dateKey, kcalBurned: metrics.kcalBurned, code: retryErr.code, retried: true },
      });
      return false;
    }

    if (__DEV__) console.error(`[wearable-sync] persistActiveCycle FAILED:`, upsertErr);
    captureError(new Error(`persistActiveCycle upsert failed: ${upsertErr.message}`), {
      level: 'error',
      tags: { source: 'wearable_sync', provider: 'whoop', action: 'persist_active' },
      extra: { dateKey, kcalBurned: metrics.kcalBurned, code: upsertErr.code },
    });
    return false;
  } else {
    if (__DEV__) console.log(`[wearable-sync] persistActiveCycle OK: ${dateKey}, kcal=${metrics.kcalBurned}`);
    return true;
  }
}

/**
 * Persiste métricas en wearable_daily_metrics (Apple Health / Health Connect only).
 * ALWAYS writes — even when calories_burned = 0 (null). A read that found nothing
 * is diagnostic information, not absence of information.
 */
async function persistMetrics(
  userId: string,
  provider: 'whoop' | 'apple' | 'health_connect',
  dateKey: string,
  metrics: WhoopData,
  rawPayload: any,
  readDiagnostics?: Record<string, any> | null,
) {
  const payload: Record<string, any> = {
    user_id: userId,
    provider,
    metric_date: dateKey,
    recovery_value: metrics.recovery || null,
    recovery_source: metrics.recovery ? 'official' : null,
    recovery_available: (metrics.recovery ?? 0) > 0,
    sleep_value: metrics.sleep || null,
    sleep_source: metrics.sleep ? 'official' : null,
    sleep_available: (metrics.sleep ?? 0) > 0,
    strain_value: metrics.strain || null,
    strain_source: metrics.strain ? 'official' : null,
    strain_available: (metrics.strain ?? 0) > 0,
    calories_burned: metrics.kcalBurned || null,
    calories_source: metrics.kcalBurned ? 'official' : null,
    calories_available: (metrics.kcalBurned ?? 0) > 0,
    raw_payload: rawPayload,
    updated_at: new Date().toISOString(),
  };

  if (readDiagnostics !== undefined) payload.read_diagnostics = readDiagnostics;

  const { error: upsertErr } = await supabase
    .from('wearable_daily_metrics')
    .upsert(payload, { onConflict: 'user_id,provider,metric_date' });

  if (upsertErr) {
    reportEvent({
      flow: 'sync', level: 'error',
      title: '[SYNC FAIL] persistMetrics upsert error',
      provider, outcome: 'failed',
      fingerprint: ['persist-metrics-failed', provider],
      extra: { dateKey, kcalBurned: metrics.kcalBurned, code: upsertErr.code, message: upsertErr.message },
    });
  }
}
