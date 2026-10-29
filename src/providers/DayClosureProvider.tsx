/**
 * DayClosureProvider — singleton context that runs the Day Closure Engine.
 *
 * Responsibilities:
 * - Maintains the current (open) day as a live DailyEnergySummary in context.
 * - Runs closure sweeps on: mount, foreground, sync completion, config change.
 * - Closes eligible past days with their stored config (immutable after closure).
 * - Exposes runClosureSweep() for config-change integration.
 *
 * IMPORTANT — WINDOW USAGE NOTE:
 * Today, window_start and window_end are persisted for future use but do NOT
 * drive aggregation. The actual aggregation uses:
 *   - Gasto: wearable_daily_metrics.calories_burned matched by metric_date
 *   - Consumo: food_logs.date matched by derived_date
 *
 * TECH DEBT — consumed_at:
 * food_logs needs a consumed_at TIMESTAMPTZ column so the log's date derives
 * from the active day's window rather than the calendar. This would correctly
 * attribute a 00:15 food log to the Whoop cycle that's still open, without
 * requiring a sleep-derived cycle for HC/Apple (which isn't viable — see
 * useWearableMetrics.ts comment on why HC/Apple use calendar day).
 * Until consumed_at exists, the window is informational/auditable only.
 *
 * Placement: inside WearableMetricsProvider and SubscriptionProvider, above AppInner.
 */
import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../hooks/useAuth';
import { useAppStorage } from '../hooks/useAppStorage';
import { useWearableMetrics, PACKAGE_BY_BRAND } from '../hooks/useWearableMetrics';
import { mergeRereadBurned, isWithinCorrectionWindow } from '../domain/energySummary/rereadMerge';
import { authFetch } from '../lib/authFetch';
import { useFoodLogProvider } from './FoodLogProvider';
import { todayKey, utcToLocalDateKey } from '../utils/dateKeys';
import { useSummaryService } from '../hooks/useSummaryService';
import { useHealthKitShared } from '../hooks/useHealthKit';
import { calculateDerivedDate } from '../domain/energySummary/derivedDate';
import { resolveProvider } from '../domain/energySummary/resolveProvider';
import { computeCurrentDayFields } from '../domain/energySummary/currentDayFields';
import { isManualDayClosable, manualWindowEndNeedsFix } from '../domain/energySummary/manualClosure';
import { CLOSURE_GRACE_MS, WHOOP_CONSOLIDATION_GRACE_MS } from '../constants/sync';
import { getActiveCalories, getBasalCalories } from '../services/healthKitService';
import { getTotalCaloriesBurned as getHCTotalCalories } from '../services/healthConnectService';
import { supabase } from '../lib/supabaseClient';
import { Sentry, addBreadcrumb, captureError } from '../lib/sentry';
import { reportEvent } from '../lib/sentryReport';
import type { DailyEnergySummary, DailyEnergySummaryRow } from '../domain/energySummary/types';
import { rowToSummary } from '../domain/energySummary/types';

// ─── Context ─────────────────────────────────────────────────────────────────

export interface DayClosureContextValue {
  /** The current open day (live values, rebuilt from hooks each render) */
  currentDay: DailyEnergySummary | null;
  /** Whether a closure sweep is in progress */
  isClosing: boolean;
  /** Evidence-based: the last closure sweep threw (e.g. offline). Cleared on next sweep start
   *  and on success. Consumers use this to exit a "resolving" state by evidence, not by clock. */
  sweepFailed: boolean;
  /** Force a closure sweep (e.g., before config change) */
  runClosureSweep: () => Promise<void>;
  /** Last sweep timestamp */
  lastSweepAt: Date | null;
  /** Instrumentación (temporal): ms epoch de inicio/fin del sweep real y el kcal_burned que el
   *  último closeDay escribió. Para medir msSweep vs msIndicator y detectar el reajuste post-apagado. */
  sweepStartedAt: number | null;
  sweepEndedAt: number | null;
  lastClosedBurned: number | null;
}

const DayClosureContext = createContext<DayClosureContextValue>({
  currentDay: null,
  isClosing: false,
  sweepFailed: false,
  runClosureSweep: async () => {},
  lastSweepAt: null,
  sweepStartedAt: null,
  sweepEndedAt: null,
  lastClosedBurned: null,
});

export function useDayClosure(): DayClosureContextValue {
  return useContext(DayClosureContext);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Re-read the FULL-DAY gasto from HealthKit / Health Connect for an Apple/HC day, right before
 * closing it. WHY: the live sync only ever reads the day IN PROGRESS (midnight→now) and writes
 * today's metric_date; once midnight passes it never re-reads yesterday. So the stored value is
 * whatever the last sync of that day happened to see — often partial (the watch writes calories,
 * especially basal, with delay). Reading the full window at close time (after the 48h grace, when
 * the watch has finished writing) recovers the complete total.
 *
 * Window: uses the row's ABSOLUTE window_start/window_end (UTC timestamps), NOT a recomputed
 * local-midnight — so a timezone change between row creation and close still asks for the correct
 * calendar day the user actually lived (the absolute range already represents it).
 *
 * Merge criterion DIFFERS BY PROVIDER (item 8), because "a smaller re-read" means opposite things:
 *   · APPLE → max(reread, stored). HealthKit delivers active+basal that only accrues; a smaller
 *     re-read is an incomplete/transient read, never a real downward correction. Keep the greater.
 *   · HEALTH_CONNECT → the RE-READ WINS, even if smaller. HC's live value can be INFLATED by
 *     duplicate origins / partial-window aggregation of a 24h block; the full-window re-read
 *     filtered by the brand's package is the deduplicated truth, so a smaller re-read is a
 *     CORRECTION (fewer duplicates), not an incomplete read. Trust it.
 * Fallback for BOTH: if the re-read fails (throws) or is <= 0 (empty), return the stored value
 * unchanged — a failed read never worsens what we already had. Whoop is not handled here.
 */
async function rereadFullDayBurned(
  provider: string,
  windowStartISO: string | null,
  windowEndISO: string | null,
  storedBurned: number | null,
  dataOriginFilter?: string[],
): Promise<number | null> {
  if (!windowStartISO || !windowEndISO) return storedBurned; // no window → can't re-read
  const start = new Date(windowStartISO);
  const end = new Date(windowEndISO);
  try {
    let reread: number;
    if (provider === 'apple') {
      const [active, basal] = await Promise.all([
        getActiveCalories(start, end),
        getBasalCalories(start, end),
      ]);
      reread = (active || 0) + (basal || 0);
    } else if (provider === 'health_connect') {
      const res = await getHCTotalCalories(start, end, dataOriginFilter);
      reread = res.total || 0;
    } else {
      return storedBurned; // not an Apple/HC provider — leave as is
    }
    // Merge rule is pure + unit-tested (mergeRereadBurned): Apple max, HC re-read wins, <=0/null
    // falls back to stored.
    return mergeRereadBurned(provider, reread, storedBurned);
  } catch {
    return storedBurned; // read threw → keep stored, never worsen
  }
}

/**
 * Re-aggregate food totals from food_logs for a given day.
 * Used by closure paths to get the definitive values at close time.
 *
 * Returns:
 * - { kcal: number, prot: number, carb: number } on success (0 when there are no logs)
 * - { kcal: undefined, prot: undefined, carb: undefined } on network/query failure
 *   → callers pass undefined to closeDay → closeDay omits those fields → DB retains previous value
 *
 * ITEM 5 — SINGLE REPRESENTATION FOR "day without food": a day with zero food_logs returns 0,
 * NOT null. A materialized/closed day whose foods are known to be empty genuinely INGESTED 0 —
 * null would mean "unknown". This matches ensureCurrentDayRow's upsertCurrentDay, which computes
 * `foods.reduce(...)` = 0 for an empty day. Progreso's classifiers count a 0 day (it's a real
 * day, just without intake) and EXCLUDE null (unknown) — so unifying empty → 0 makes the day
 * COUNT regardless of which route created/closed the row (decision: the day counts). `undefined`
 * is reserved strictly for query failure (field omitted → prior DB value preserved).
 */
async function fetchFinalFoodTotals(userId: string, date: string): Promise<{
  kcal: number | null | undefined;
  prot: number | null | undefined;
  carb: number | null | undefined;
}> {
  try {
    const { data, error } = await supabase
      .from('food_logs')
      .select('kcal, prot, carb')
      .eq('user_id', userId)
      .eq('date', date);

    if (error) return { kcal: undefined, prot: undefined, carb: undefined };
    if (!data || data.length === 0) return { kcal: 0, prot: 0, carb: 0 };

    return {
      kcal: data.reduce((s: number, f: any) => s + (f.kcal || 0), 0),
      prot: data.reduce((s: number, f: any) => s + (f.prot || 0), 0),
      carb: data.reduce((s: number, f: any) => s + (f.carb || 0), 0),
    };
  } catch {
    return { kcal: undefined, prot: undefined, carb: undefined };
  }
}

// ─── Provider ────────────────────────────────────────────────────────────────

export function DayClosureProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { profile } = useAppStorage();
  const { metrics, connectionState, cycleDateKey, cycleDateKeyConfirmed, cycleStart, cycleEnd, calorieCompleteness } = useWearableMetrics();
  const { foods, foodsLoaded, foodsLoadFailed, dateKey: foodDateKey } = useFoodLogProvider();
  const { source } = useHealthKitShared();
  const summaryService = useSummaryService();

  const [isClosing, setIsClosing] = useState(false);
  const [lastSweepAt, setLastSweepAt] = useState<Date | null>(null);
  // Evidencia de fallo del sweep (no un reloj). Progreso usa esto para salir de "actualizando":
  // sweep OK → false; sweep falló → true. Se limpia al iniciar el próximo sweep y al éxito.
  const [sweepFailed, setSweepFailed] = useState(false);
  // Instrumentación (temporal): timestamps del sweep real y el finalBurned que escribió el último
  // closeDay. Progreso los lee para medir msSweep vs msIndicator y comparar el kcal de la vista
  // (cache) contra el finalBurned real, y detectar el reajuste post-apagado del indicador.
  const [sweepStartedAt, setSweepStartedAt] = useState<number | null>(null);
  const [sweepEndedAt, setSweepEndedAt] = useState<number | null>(null);
  const [lastClosedBurned, setLastClosedBurned] = useState<number | null>(null);
  const closureLockRef = useRef(false);
  // Re-encole del sweep: si se solicita un sweep mientras otro está en vuelo (lock tomado), NO se
  // pierde — se marca pendiente y el finally del sweep en curso lo vuelve a correr UNA vez. Es una
  // solicitud pendiente chequeada en el finally, NO un reintento por timer. Caso que resuelve: el
  // sweep de mount corre al abrir la app y la confirmación del ciclo llega segundos después con el
  // lock aún tomado → sin esto, el trigger de confirmación (donde ocurre el cierre temprano) se
  // auto-saltea y el cierre vuelve a esperar otro trigger.
  const pendingSweepRef = useRef(false);
  // Ref a la última versión de runClosureSweep — para el re-encole del finally sin auto-referencia
  // dentro del propio useCallback (que no puede nombrarse a sí mismo antes de estar definido).
  const runClosureSweepRef = useRef<(() => Promise<void>) | null>(null);

  // Fallback: if cycleStart is null but the day's row exists in DB, use its window_start
  const [fallbackWindowStart, setFallbackWindowStart] = useState<string | null>(null);
  useEffect(() => {
    if (cycleStart || !user || !cycleDateKey) {
      setFallbackWindowStart(null); // Not needed or can't fetch
      return;
    }
    // cycleStart is null — try to recover from the existing summary row
    supabase
      .from('daily_energy_summaries')
      .select('window_start')
      .eq('user_id', user.id)
      .eq('derived_date', cycleDateKey)
      .eq('is_closed', false)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.window_start) setFallbackWindowStart(data.window_start);
      });
  }, [cycleStart, user, cycleDateKey]);

  // ─── Derive current day from live hooks (memoized for stable identity) ───────
  const currentDay: DailyEnergySummary | null = useMemo(() => {
    if (!user || !profile || !cycleDateKey) return null;

    const provider = resolveProvider(source, profile.trackingMode);
    if (!provider) return null; // Source not resolved yet — don't expose incomplete data

    // MODO OBJETIVO (provider 'manual'): sin wearable, sigue un objetivo de calorías. Requiere
    // caloricTarget definido; si no, no hay denominador → no exponer día (el usuario aún no definió
    // el objetivo). goal/balanceMin/max NO aplican al modo target pero igual existen (defaults).
    const isTargetMode = provider === 'manual';
    if (isTargetMode && !profile.caloricTarget) return null;

    // Require real window and complete profile — no defaults
    // cycleStart preferred; fallbackWindowStart from DB if cycleStart not yet available
    const effectiveCycleStart = cycleStart || fallbackWindowStart;
    if (!effectiveCycleStart) return null;
    if (!profile.goal || profile.balanceMin == null || profile.balanceMax == null) return null;

    const foodReady = foodsLoaded && !foodsLoadFailed;
    const totalIngested = foodReady ? foods.reduce((s, f) => s + f.kcal, 0) : null;
    const totalProt = foodReady ? foods.reduce((s, f) => s + f.prot, 0) : null;
    const totalCarb = foodReady ? foods.reduce((s, f) => s + f.carb, 0) : null;
    const protGoal = profile.protGoal ? parseInt(profile.protGoal) : null;
    const carbGoal = profile.carbGoal ? parseInt(profile.carbGoal) : null;

    const windowStart = new Date(effectiveCycleStart);
    // Fuente ÚNICA del windowEnd + snapshots de rango/objetivo (compartida con ensureCurrentDayRow
    // para que el DÍA EN CURSO que se MUESTRA y el que se ESCRIBE no vuelvan a divergir).
    const fields = computeCurrentDayFields(
      provider,
      windowStart,
      cycleEnd ? new Date(cycleEnd) : null,
      profile,
    );

    return {
      id: 'current',
      userId: user.id,
      provider,
      windowStart,
      windowEnd: fields.windowEnd,
      isClosed: false,
      derivedDate: cycleDateKey,
      kcalBurned: (metrics.kcalBurned ?? 0) > 0 ? metrics.kcalBurned : null,
      kcalIngested: totalIngested,
      protIngested: totalProt,
      carbIngested: totalCarb,
      protGoal,
      carbGoal,
      protRangeMin: parseInt(profile.protRangeMin || '90'),
      protRangeMax: parseInt(profile.protRangeMax || '100'),
      carbRangeMin: parseInt(profile.carbRangeMin || '90'),
      carbRangeMax: parseInt(profile.carbRangeMax || '100'),
      goal: profile.goal as DailyEnergySummary['goal'],
      // Snapshot del rango por día (manual → rango del objetivo; wearable → rango sobre el gasto).
      balanceMin: fields.balanceMin,
      balanceMax: fields.balanceMax,
      // caloric_target: en modo target es el objetivo del USUARIO; si no, la referencia del nutri.
      caloricTarget: fields.caloricTarget,
      caloriesCompleteness: calorieCompleteness ?? null,
      closedAt: null,
      origin: 'live' as const,
      createdAt: windowStart,
      updatedAt: new Date(),
    };
  }, [
    user?.id, profile?.goal, profile?.balanceMin, profile?.balanceMax,
    profile?.protGoal, profile?.carbGoal,
    profile?.trackingMode, profile?.caloricTarget, profile?.targetRangeMin, profile?.targetRangeMax,
    cycleDateKey, cycleStart, cycleEnd, source, fallbackWindowStart,
    metrics.kcalBurned, foodsLoaded, foodsLoadFailed, foods.length,
    calorieCompleteness,
  ]);

  // Visibility: log when currentDay is null so the failure isn't silent
  useEffect(() => {
    if (user && profile && cycleDateKey && !currentDay) {
      const effectiveCycleStart = cycleStart || fallbackWindowStart;
      const failedGuard = !resolveProvider(source, profile.trackingMode) ? `source=${source}`
        : !effectiveCycleStart ? 'cycleStart=null+noFallback'
        : !profile.goal ? 'goal=null'
        : profile.balanceMin == null ? 'balanceMin=null'
        : profile.balanceMax == null ? 'balanceMax=null'
        : 'unknown';
      addBreadcrumb({ category: 'day-closure', message: `currentDay is NULL. Failed guard: ${failedGuard}`, level: 'warning' });
    }
  }, [currentDay, user, profile, cycleDateKey, cycleStart, fallbackWindowStart, source]);

  // ─── Closure sweep logic ────────────────────────────────────────────────────

  const runClosureSweep = useCallback(async () => {
    if (!user || !profile) {
      addBreadcrumb({ category: 'day-closure', message: `runClosureSweep SKIPPED: user=${!!user}, profile=${!!profile}`, level: 'info' });
      return;
    }
    if (closureLockRef.current) {
      // Otro sweep en vuelo → marcar solicitud pendiente (el finally lo re-correrá). No perder el disparo.
      pendingSweepRef.current = true;
      addBreadcrumb({ category: 'day-closure', message: 'runClosureSweep DEFERRED: lock held, marked pending', level: 'info' });
      return;
    }
    closureLockRef.current = true;
    const sweepStartMs = Date.now(); // local: para medir msSweep en el finally (los setState son async)
    // Instrumentación del cierre (evento 'day-closure-sweep'): días efectivamente cerrados en
    // ESTA pasada + el kcal final escrito por cada uno. Se emite SIEMPRE al terminar el sweep,
    // esté o no montada Progreso — el cierre real ocurre en background y ahí es donde importa.
    const closedThisSweep: { date: string; kcalBurned: number | null }[] = [];
    setIsClosing(true);
    setSweepStartedAt(sweepStartMs); // instrumentación: inicio del sweep real
    setSweepEndedAt(null);
    setSweepFailed(false); // limpiar evidencia de fallo previo al iniciar un sweep nuevo
    addBreadcrumb({ category: 'day-closure', message: `runClosureSweep STARTED: cycleDateKey=${cycleDateKey}, cycleDateKeyConfirmed=${cycleDateKeyConfirmed}, cycleStart=${cycleStart}, source=${source}`, level: 'info' });

    try {
      // 1. Fetch all unclosed rows for this user, oldest first
      const { data: openRows } = await supabase
        .from('daily_energy_summaries')
        .select('*')
        .eq('user_id', user.id)
        .eq('is_closed', false)
        .order('derived_date', { ascending: true });

      if (!openRows || openRows.length === 0) {
        // No open rows — ensure current day exists
        await ensureCurrentDayRow();
        setLastSweepAt(new Date());
        return;
      }

      // Día VIGENTE. SOLO modo objetivo usa cycleDateKey (corte 04:00): entre 00:00 y 04:00 el día
      // vigente es el de AYER-calendario, y todayKey() lo trataría como pasado cerrándolo antes de
      // tiempo. Whoop, Apple y Health Connect vuelven EXACTAMENTE a todayKey() como antes de
      // d6d615c (su día vigente a medianoche; no se toca su comportamiento).
      const isTargetMode = source == null && profile?.trackingMode === 'target';
      const today = isTargetMode ? (cycleDateKey ?? todayKey()) : todayKey();

      // 2. Process each open row chronologically
      for (const row of openRows as DailyEnergySummaryRow[]) {
        // MIGRACIÓN EN EL LUGAR (fix window_end manual): filas manual abiertas escritas ANTES del
        // fix tienen window_end a medianoche (23:59:59) en vez de 04:00 del día siguiente. Corregir
        // ANTES de evaluar elegibilidad — si no, la fila vieja cerraría temprano igual (la
        // elegibilidad lee row.window_end). Aplica tanto al día en curso (que NO debe cerrarse) como
        // a días pasados. Solo 'manual'; Whoop/Apple/HC no se tocan.
        if (row.provider === 'manual') {
          const fixedEnd = manualWindowEndNeedsFix(row.window_start, row.window_end);
          if (fixedEnd) {
            await supabase
              .from('daily_energy_summaries')
              .update({ window_end: fixedEnd })
              .eq('user_id', user.id)
              .eq('derived_date', row.derived_date)
              .eq('is_closed', false);
            row.window_end = fixedEnd; // in-memory: la elegibilidad de abajo usa el valor corregido
            addBreadcrumb({ category: 'day-closure', message: `manual window_end migrado ${row.derived_date}: -> ${fixedEnd}`, level: 'info' });
          }
        }

        if (row.derived_date >= today) continue; // Current day — don't close

        let eligible = false;

        if (row.provider === 'whoop') {
          // Whoop: PRIMARY check — has the cycle been confirmed closed AND consolidated?
          const { data: wMetric } = await supabase
            .from('wearable_daily_metrics')
            .select('cycle_ended_at, frozen_at')
            .eq('user_id', user.id)
            .eq('provider', 'whoop')
            .eq('metric_date', row.derived_date)
            .maybeSingle();

          if (wMetric?.cycle_ended_at) {
            // CIERRE TEMPRANO: apenas Whoop entrega el ciclo terminado (cycle_ended_at no nulo),
            // el día es elegible — se cierra y se muestra en el primer sweep que lo vea, sin esperar
            // la ventana de consolidación. Esa ventana ya NO decide CUÁNDO cerrar; su único trabajo
            // pasa a ser corregir el valor si un sync posterior trae un gasto distinto (paso 2b +
            // persistClosedCycle dentro de la gracia). frozen_at (que también implica ciclo cerrado)
            // entra por esta misma rama.
            eligible = true;
          } else {
            // FALLBACK: force-close after 36h if API hasn't confirmed cycle_ended_at
            // (offline, app not opened, ciclo aún activo del lado de Whoop).
            const dayAgeMs = Date.now() - new Date(row.window_start).getTime();
            eligible = dayAgeMs > 36 * 60 * 60 * 1000;
          }
        } else if (row.provider === 'manual' && source != null) {
          // CAMBIO DE MODO (requisito 4): había un día manual (modo objetivo) abierto y el usuario
          // conectó un wearable (source dejó de ser null). Regla simple: cerrar ese día manual
          // vigente ANTES de seguir con el wearable, sin esperar su corte de 04:00 → elegible YA.
          // Evita un día manual huérfano a medio camino entre los dos modos.
          eligible = true;
        } else {
          eligible = isEligibleForClosure(row, Date.now());
        }

        if (eligible) {
          // Get final food totals (kcal, prot, carb) from food_logs
          const foodTotals = await fetchFinalFoodTotals(user.id, row.derived_date);

          // Get final kcal_burned from wearable_daily_metrics
          const { data: wearableData } = await supabase
            .from('wearable_daily_metrics')
            .select('calories_burned')
            .eq('user_id', user.id)
            .eq('metric_date', row.derived_date)
            .eq('provider', row.provider)
            .maybeSingle();

          // Log if filtered query returns null for a wearable provider (indicates missing data, not expected)
          if (!wearableData && row.provider !== 'manual') {
            addBreadcrumb({ category: 'day-closure', message: `closeDay: no wearable_daily_metrics for provider=${row.provider}, date=${row.derived_date}`, level: 'warning' });
          }

          let finalBurned = wearableData?.calories_burned ?? row.kcal_burned;

          // ─── Pre-close re-read (Apple / Health Connect) ───────────────────────
          // The stored value is whatever the LAST live sync of that day saw (midnight→that
          // moment) — usually partial, since the watch writes calories (esp. basal) with delay
          // and the day is never re-read once it stops being "today". Re-read the FULL window at
          // close time (after the 48h grace, watch finished writing) and keep the greater value.
          // Whoop is NOT handled here — its value is the accumulated cycle + post-close correction.
          if (row.provider === 'apple' || row.provider === 'health_connect') {
            let hcOriginFilter: string[] | undefined;
            if (row.provider === 'health_connect') {
              // SAME filter criterion as the live sync: the CHOSEN BRAND's package
              // (PACKAGE_BY_BRAND[wearable_model]), NOT wearable_data_origin (auto-discovery).
              // Keeping them aligned means the value frozen at close comes from the SAME source
              // the user saw all day. Two paths, like the sync:
              //   · Mapped brand (Samsung/Garmin/Fitbit/Oura) → filter by its package.
              //   · "Otro wearable" / Polar (no known package) → no filter (discovery), the only
              //     option when we don't know the package.
              try {
                const { data: profRow } = await supabase
                  .from('profiles').select('wearable_model').eq('id', user.id).maybeSingle();
                const brandPkg = profRow?.wearable_model ? PACKAGE_BY_BRAND[profRow.wearable_model] : undefined;
                if (brandPkg) hcOriginFilter = [brandPkg];
              } catch {}
            }
            const stored = finalBurned != null ? Number(finalBurned) : null;
            const reread = await rereadFullDayBurned(row.provider, row.window_start, row.window_end, stored, hcOriginFilter);
            if (reread != null && reread !== stored) {
              // Keep both tables consistent: write the recovered total to wearable_daily_metrics
              // too, so the summary and the metrics row agree.
              await supabase
                .from('wearable_daily_metrics')
                .update({ calories_burned: reread, updated_at: new Date().toISOString() })
                .eq('user_id', user.id).eq('metric_date', row.derived_date).eq('provider', row.provider);
              addBreadcrumb({ category: 'day-closure', message: `pre-close re-read ${row.provider} ${row.derived_date}: ${stored} -> ${reread} kcal`, level: 'info' });
            }
            finalBurned = reread;
          }
          const finalBurnedRounded = finalBurned != null ? Math.round(finalBurned) : null;
          setLastClosedBurned(finalBurnedRounded); // instrumentación: kcal real escrito al cerrar
          closedThisSweep.push({ date: row.derived_date, kcalBurned: finalBurnedRounded }); // instrumentación: día cerrado en esta pasada

          await summaryService.closeDay(row.derived_date, {
            kcalBurned: finalBurned != null ? Math.round(finalBurned) : null,
            kcalIngested: foodTotals.kcal,
            protIngested: foodTotals.prot,
            carbIngested: foodTotals.carb,
            windowEnd: row.window_end ? new Date(row.window_end) : new Date(),
            // Fill ranges from the row if present; otherwise fall back to current profile.
            // This covers the "user offline 2+ days" case where ensureCurrentDayRow never ran.
            protRangeMin: row.prot_range_min ?? (profile ? parseInt(profile.protRangeMin || '90') : 90),
            protRangeMax: row.prot_range_max ?? (profile ? parseInt(profile.protRangeMax || '100') : 100),
            carbRangeMin: row.carb_range_min ?? (profile ? parseInt(profile.carbRangeMin || '90') : 90),
            carbRangeMax: row.carb_range_max ?? (profile ? parseInt(profile.carbRangeMax || '100') : 100),
            carbGoal: row.carb_goal ?? (profile?.carbGoal ? parseInt(profile.carbGoal) : null),
            protGoal: row.prot_goal ?? (profile?.protGoal ? parseInt(profile.protGoal) : null),
            // Preserve calorie completeness from the row (written during the live day by upsert)
            caloriesCompleteness: row.calories_completeness ?? null,
          });
        }
      }

      // 2b. Corrección post-cierre (Whoop): con el cierre temprano, un día se cierra apenas hay
      // cycle_ended_at con el valor provisorio. Si un sync posterior trajo un gasto distinto (dentro
      // de la ventana de corrección), wearable_daily_metrics ya tiene el valor nuevo pero el summary
      // cerrado quedó con el viejo. Acá se reconcilia. ACOTADO: solo días Whoop cerrados cuyo ciclo
      // terminó hace MENOS de la ventana de corrección (cycle_ended_at > now - GRACE) — NO todo el
      // histórico. Pasada la ventana, frozen_at y no se corrige más.
      // Las correcciones de días CERRADOS ya NO se escriben desde el cliente (el trigger
      // trg_prevent_closed_update las rechaza — solo service_role bypassa). Se juntan acá y se
      // mandan en UNA llamada a la edge function `correct-closed-day`, que valida pertenencia/
      // cierre/ventana server-side, hace el merge (Apple max / HC relectura manda / Whoop usa el
      // valor de la base) y escribe las dos tablas en una transacción. `corrections` acumula 2b
      // (Whoop) + 2c (Apple/HC); el envío es al final.
      const corrections: { derivedDate: string; reread?: number | null }[] = [];

      // 2b. Whoop — candidatos: días cerrados dentro de la ventana (frozen_at null + cycle_ended_at
      // > now - 8h) cuyo wearable_daily_metrics difiere del summary. El cliente NO manda valor: el
      // servidor lee calories_burned de la base y lo aplica (regla de ventana Whoop = la de 2b).
      const correctionWindowStart = new Date(Date.now() - WHOOP_CONSOLIDATION_GRACE_MS).toISOString();
      const { data: recentClosed } = await supabase
        .from('wearable_daily_metrics')
        .select('metric_date, calories_burned')
        .eq('user_id', user.id)
        .eq('provider', 'whoop')
        .is('frozen_at', null)                       // aún dentro de la ventana (no congelado)
        .gt('cycle_ended_at', correctionWindowStart) // ciclo terminó dentro de la ventana de corrección
        .lt('metric_date', today);                   // nunca el día en curso
      if (recentClosed && recentClosed.length > 0) {
        for (const wm of recentClosed as { metric_date: string; calories_burned: number | null }[]) {
          const { data: summaryRow } = await supabase
            .from('daily_energy_summaries')
            .select('kcal_burned')
            .eq('user_id', user.id)
            .eq('derived_date', wm.metric_date)
            .eq('is_closed', true)                   // solo días YA cerrados (los abiertos los cierra el loop de arriba)
            .maybeSingle();
          if (summaryRow) {
            const newBurned = wm.calories_burned != null ? Math.round(Number(wm.calories_burned)) : null;
            const oldBurned = summaryRow.kcal_burned != null ? Math.round(Number(summaryRow.kcal_burned)) : null;
            if (newBurned !== oldBurned) corrections.push({ derivedDate: wm.metric_date }); // Whoop: sin reread
          }
        }
      }

      // 2c. Apple / Health Connect — item 8. Caso: el usuario abre la app ANTES de sincronizar el
      // reloj; el día se cierra con un gasto parcial, y el reloj sincroniza DESPUÉS. Dentro de la
      // ventana de 48h (now < window_end + CLOSURE_GRACE_MS), releemos el día completo ON-DEVICE
      // (HealthKit/HC no se pueden leer en el servidor) y mandamos el `reread` crudo; el SERVIDOR
      // hace el merge (Apple max / HC relectura manda) contra el valor guardado autoritativo.
      const activeProv = resolveProvider(source, profile?.trackingMode);
      if (activeProv === 'apple' || activeProv === 'health_connect') {
        const nowMs = Date.now();
        const { data: recentClosedHealth } = await supabase
          .from('daily_energy_summaries')
          .select('derived_date, kcal_burned, window_start, window_end')
          .eq('user_id', user.id)
          .eq('provider', activeProv)
          .eq('is_closed', true)
          .lt('derived_date', today)        // nunca el día en curso
          .order('derived_date', { ascending: false })
          .limit(5);                        // acota: solo los días recientes, no todo el histórico
        if (recentClosedHealth && recentClosedHealth.length > 0) {
          // HC: filtro por la marca elegida (mismo criterio que el sync/cierre). Apple: sin filtro.
          let hcOriginFilter: string[] | undefined;
          if (activeProv === 'health_connect') {
            const brandPkg = profile?.wearableModel ? PACKAGE_BY_BRAND[profile.wearableModel] : undefined;
            if (brandPkg) hcOriginFilter = [brandPkg];
          }
          for (const r of recentClosedHealth as { derived_date: string; kcal_burned: number | null; window_start: string | null; window_end: string | null }[]) {
            // Solo dentro de la ventana de corrección: now < window_end + 48h (pure + testeado).
            if (!isWithinCorrectionWindow(r.window_end, nowMs, CLOSURE_GRACE_MS)) continue;
            const stored = r.kcal_burned != null ? Math.round(Number(r.kcal_burned)) : null;
            // Relectura on-device del día completo (cruda; el merge lo decide el servidor).
            const reread = await rereadFullDayBurned(activeProv, r.window_start, r.window_end, stored, hcOriginFilter);
            const rereadRounded = reread != null ? Math.round(reread) : null;
            if (rereadRounded !== stored) corrections.push({ derivedDate: r.derived_date, reread: rereadRounded });
          }
        }
      }

      // Envío único: corregir los días cerrados vía edge function service_role (bypassa el trigger).
      if (corrections.length > 0) {
        try {
          const res = await authFetch('/functions/v1/correct-closed-day', { body: { corrections } });
          if (!res) {
            addBreadcrumb({ category: 'day-closure', message: `post-close correction: sesión expirada (no se corrigieron ${corrections.length} días)`, level: 'warning' });
          } else if (!res.ok) {
            captureError(`correct-closed-day HTTP ${res.status}`, {
              level: 'warning', tags: { source: 'day_closure', action: 'post_close_correction' },
              extra: { count: corrections.length, status: res.status },
            });
          } else {
            const data = await res.json().catch(() => null);
            const results: { derivedDate: string; applied: boolean; reason?: string; final?: number | null }[] = data?.results ?? [];
            // Item 5 breadcrumb: resultado REAL por día (applied/reason/final), no "corregido" a ciegas.
            for (const out of results) {
              addBreadcrumb({
                category: 'day-closure',
                message: `post-close correction ${out.derivedDate}: applied=${out.applied}${out.reason ? ` reason=${out.reason}` : ''} final=${out.final ?? '—'}`,
                level: out.applied ? 'info' : 'warning',
                data: { date: out.derivedDate, applied: out.applied, reason: out.reason ?? null, final: out.final ?? null },
              });
            }
          }
        } catch (e) {
          captureError(e instanceof Error ? e : new Error(`correct-closed-day call failed: ${String(e)}`), {
            level: 'warning', tags: { source: 'day_closure', action: 'post_close_correction' },
            extra: { count: corrections.length },
          });
        }
      }

      // 3. Ensure current day has a row
      await ensureCurrentDayRow();
      setLastSweepAt(new Date());
      setSweepFailed(false); // éxito → limpiar evidencia de fallo
    } catch (e) {
      // Sweep failed (likely offline). Registrar evidencia observable (sweepFailed) para que
      // Progreso salga de "actualizando" y avise + reintento — NO por reloj. Reintenta en el
      // próximo trigger (mount/foreground/sync). Antes era silencioso: no llegaba a Sentry.
      setSweepFailed(true);
      captureError(e instanceof Error ? e : new Error(`runClosureSweep failed: ${String(e)}`), {
        level: 'warning',
        tags: { source: 'day_closure', action: 'sweep_failed' },
        extra: { cycleDateKey, cycleDateKeyConfirmed, source },
      });
    } finally {
      closureLockRef.current = false;
      // Re-encole: si se solicitó un sweep mientras el lock estaba tomado, correrlo UNA vez ahora
      // (el lock ya está libre). No es un timer; es la solicitud pendiente atendida en el finally.
      if (pendingSweepRef.current) {
        pendingSweepRef.current = false;
        addBreadcrumb({ category: 'day-closure', message: 'runClosureSweep RE-RUN: pending request after lock release', level: 'info' });
        // Fire-and-forget: no await (evita recursión en la misma pila del finally).
        setTimeout(() => { runClosureSweepRef.current?.(); }, 0);
      }
      setIsClosing(false);
      const sweepEndMs = Date.now();
      setSweepEndedAt(sweepEndMs); // instrumentación: fin del sweep real (cierre honesto del ciclo)
      // Evento del cierre — SIEMPRE, esté o no montada Progreso. daysClosed=0 distingue una pasada
      // vacía (bloqueada por Guard1 / sin days elegibles) de una real. closedDays trae el kcal final
      // escrito por cada día cerrado, para ver el valor consolidado en background.
      reportEvent({
        flow: 'day_closure',
        level: 'warning',
        title: '[DAY-CLOSURE] sweep terminado',
        outcome: closedThisSweep.length > 0 ? 'ok' : 'skipped',
        fingerprint: ['day-closure-sweep'],
        extra: {
          msSweep: sweepEndMs - sweepStartMs,
          daysClosed: closedThisSweep.length,
          closedDays: closedThisSweep, // [{ date, kcalBurned }] por cada día cerrado
          cycleDateKey,
          cycleDateKeyConfirmed,
          source,
          ts: new Date().toISOString(),
        },
      });
    }
  }, [user, profile, source, cycleDateKey, cycleDateKeyConfirmed, summaryService]);
  runClosureSweepRef.current = runClosureSweep;

  /** Check if a row is eligible for closure based on provider rules.
   * NOTE: Whoop is handled inline in the sweep loop (checks cycle_ended_at first).
   * This function is used for Apple Health, Health Connect, and other providers. */
  function isEligibleForClosure(row: DailyEnergySummaryRow, nowMs: number): boolean {
    switch (row.provider) {
      case 'whoop':
        // Fallback only — primary Whoop closure uses cycle_ended_at check in the sweep loop
        const dayAgeMs = nowMs - new Date(row.window_start).getTime();
        return dayAgeMs > 36 * 60 * 60 * 1000;

      case 'apple':
      case 'health_connect':
        // Eligible after window_end + CLOSURE_GRACE_MS
        if (!row.window_end) return false;
        return nowMs > new Date(row.window_end).getTime() + CLOSURE_GRACE_MS;

      case 'manual':
        // MODO OBJETIVO: elegible SOLO cuando ya pasó el fin del bloque (04:00 del día siguiente).
        // Regla PURA compartida con el force-close (isManualDayClosable) para respetar el corte 04:00
        // por igual en ambos caminos.
        return isManualDayClosable(row.window_end, nowMs);

      default:
        addBreadcrumb({ category: 'day-closure', message: `isEligibleForClosure: UNKNOWN provider '${row.provider}' for user=${row.user_id}, date=${row.derived_date}. Day will NOT be closed.`, level: 'warning' });
        captureError(`Unknown provider in isEligibleForClosure: '${row.provider}'`, {
          level: 'warning',
          tags: { source: 'day_closure', provider: row.provider },
          extra: { user_id: row.user_id, derived_date: row.derived_date, window_start: row.window_start },
        });
        return false;
    }
  }

  /** Ensure the current day has an open summary row.
   * GUARDS (all must pass before writing):
   * 1. cycleDateKey confirmed — either by API sync OR by existing open row in DB (fallbackWindowStart)
   * 2. provider resolved — source maps to an explicit provider
   * 3. cycleStart available — real window, never fabricated
   * 4. profile complete — goal/ranges/protGoal are real values
   * If any guard fails: breadcrumb + abort. Retry on next trigger. */
  async function ensureCurrentDayRow() {
    if (!user || !profile || !cycleDateKey) {
      addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow EARLY EXIT: user=${!!user}, profile=${!!profile}, cycleDateKey=${cycleDateKey}`, level: 'info' });
      return;
    }

    // Guard 0: don't create summaries for dates before the user's account was created
    // Convert created_at (UTC) to local date for correct comparison with cycleDateKey (local)
    const accountStart = user.created_at ? utcToLocalDateKey(user.created_at) : null;
    // DIAGNOSTIC: log the guard values regardless of result
    addBreadcrumb({
      category: 'day-closure',
      message: `ensureCurrentDayRow Guard0: created_at_raw=${user.created_at}, accountStart=${accountStart}, cycleDateKey=${cycleDateKey}, comparison=${accountStart ? (cycleDateKey < accountStart ? 'BLOCKED' : 'PASS') : 'NO_CREATED_AT'}`,
      level: 'info',
    });
    if (accountStart && cycleDateKey < accountStart) {
      if (__DEV__) console.warn(`[day-closure] BLOCKED by Guard0: cycleDateKey=${cycleDateKey} < accountStart=${accountStart} (created_at=${user.created_at})`);
      Sentry.captureMessage(`ensureCurrentDayRow BLOCKED by Guard0: cycleDateKey=${cycleDateKey} < accountStart=${accountStart} (created_at=${user.created_at})`, 'warning');
      return;
    }

    // Guard 1: cycleDateKey confirmed by API OR by existing open row in DB
    // If fallbackWindowStart resolved, it means there's an open row in DB with this exact
    // derived_date — the date was already confirmed by a previous sync. No need to wait.
    if (!cycleDateKeyConfirmed && !fallbackWindowStart) {
      addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow BLOCKED by Guard1: cycleDateKey=${cycleDateKey} not confirmed by API and no fallback row in DB`, level: 'warning' });
      return;
    }

    // Guard 2: provider resolved
    const provider = resolveProvider(source, profile.trackingMode);
    if (!provider) {
      addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow BLOCKED by Guard2: source=${source} does not resolve to a valid provider`, level: 'warning' });
      return;
    }

    // Guard 3: cycleStart available (real window, never new Date())
    // Fallback: use window_start from existing DB row if cycleStart not available
    const effectiveStart = cycleStart || fallbackWindowStart;
    if (!effectiveStart) {
      addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow BLOCKED by Guard3: cycleStart=${cycleStart}, fallbackWindowStart=${fallbackWindowStart}`, level: 'warning' });
      return;
    }

    // Guard 4: profile has required fields (no defaults that would freeze forever)
    if (!profile.goal || profile.balanceMin == null || profile.balanceMax == null) {
      addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow BLOCKED by Guard4: profile incomplete (goal=${profile.goal}, min=${profile.balanceMin}, max=${profile.balanceMax})`, level: 'warning' });
      return;
    }

    // DIAGNOSTIC: all guards passed
    addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow ALL GUARDS PASSED: cycleDateKey=${cycleDateKey}, provider=${provider}, effectiveStart=${effectiveStart}, goal=${profile.goal}, min=${profile.balanceMin}, max=${profile.balanceMax}`, level: 'info' });

    // Validate: check for conflicting open row with different derived_date
    const { data: existingOpen } = await supabase
      .from('daily_energy_summaries')
      .select('id, derived_date, provider, kcal_burned, kcal_ingested, window_start, window_end, calories_completeness')
      .eq('user_id', user.id)
      .eq('is_closed', false)
      .neq('derived_date', cycleDateKey)
      .limit(1);

    if (existingOpen && existingOpen.length > 0) {
      // Anomaly: a previous day is still open. Check if it's safe to close.
      const stale = existingOpen[0];
      const today = todayKey();

      // ─── PART 2: Guard — never force-close the local current day ───────────
      if (stale.derived_date >= today) {
        addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow: NOT force-closing ${stale.derived_date} — is today or future (today=${today}, cycleDateKey=${cycleDateKey})`, level: 'info' });
      } else {
        // ─── PART 1: Inverted default — canForceClose = false unless confirmed safe ─
        let canForceClose = false;
        let blockReason = 'default_blocked';

        if (source === 'whoop') {
          const { data: wMetric } = await supabase
            .from('wearable_daily_metrics')
            .select('cycle_ended_at, frozen_at, created_at')
            .eq('user_id', user.id)
            .eq('provider', 'whoop')
            .eq('metric_date', stale.derived_date)
            .maybeSingle();

          if (!wMetric) {
            // No wearable metric row for this date → cannot confirm cycle state → block
            blockReason = 'no_wearable_metric_row';
          } else if (!wMetric.cycle_ended_at) {
            // Cycle still running (not ended) → block
            blockReason = 'cycle_still_running';
          } else {
            // Cycle ended — check elapsed time since cycle_ended_at (NOT frozen_at)
            const elapsed = Date.now() - new Date(wMetric.cycle_ended_at).getTime();
            if (elapsed > WHOOP_CONSOLIDATION_GRACE_MS) {
              // Cycle ended AND 8h+ have passed → safe to close
              canForceClose = true;
            } else {
              blockReason = `consolidation_window (${Math.round(elapsed / 60000)}min of ${Math.round(WHOOP_CONSOLIDATION_GRACE_MS / 60000)}min)`;
            }
          }

          // Fallback absolute: if the row is older than 36h, force-close regardless
          // (prevents rows stuck open forever if wearable data never arrives)
          if (!canForceClose) {
            const rowAge = Date.now() - new Date(stale.derived_date + 'T00:00:00').getTime();
            if (rowAge > 36 * 60 * 60 * 1000) {
              canForceClose = true;
              blockReason = 'overridden_by_36h_fallback';
            }
          }
        } else if (stale.provider === 'manual') {
          // MODO OBJETIVO: respetar el corte de las 04:00 también en el force-close (misma regla pura
          // que el sweep, isManualDayClosable). Sin esto, el force-close cerraba un día manual apenas
          // aparecía un conflicto de derived_date (p. ej. a las 00:06), ignorando el corte.
          canForceClose = isManualDayClosable(stale.window_end, Date.now());
          if (!canForceClose) blockReason = 'manual_before_0400_cutoff';
        } else {
          // Apple/HC: use the existing eligibility check (no consolidation issue como Whoop).
          canForceClose = true;
        }

        // Item 4: never force-close with an unresolved source. The fresh-metric read below must
        // filter by the REAL provider; the old `|| 'whoop'` fallback would read the wrong
        // provider's row (e.g. an HC user reading a 'whoop' row) when source was still null.
        // If source hasn't resolved, abort the force-close and wait for the next trigger (mount/
        // foreground/confirmed-flank) once source is known — the day stays open, nothing is frozen
        // against the wrong provider. Guard2 above already returns earlier when provider is null,
        // so this is defense-in-depth for any path that reaches here with source null.
        const forceCloseProvider = resolveProvider(source, profile.trackingMode);
        if (canForceClose && !forceCloseProvider) {
          addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow: SKIP force-close of ${stale.derived_date} — source unresolved (source=${source}); will retry when resolved`, level: 'warning' });
        } else if (canForceClose) {
          if (__DEV__) console.warn(`[day-closure] Force-closing stale open row: ${stale.derived_date} (today=${today}, cycleDateKey=${cycleDateKey})`);
          captureError(`ensureCurrentDayRow: force-closing stale open day ${stale.derived_date} to unblock ${cycleDateKey}`, {
            level: 'warning',
            tags: { source: 'day_closure', action: 'force_close_stale' },
            extra: { stale_date: stale.derived_date, today, cycleDateKey, kcal_burned: stale.kcal_burned },
          });

          // Read the latest STORED value from wearable_daily_metrics (may have changed during
          // consolidation), then RE-READ the full day (item 8) so the force-close freezes the
          // complete/deduplicated total, not whatever the last live sync happened to see.
          const { data: freshMetric } = await supabase
            .from('wearable_daily_metrics')
            .select('calories_burned')
            .eq('user_id', user.id)
            .eq('metric_date', stale.derived_date)
            .eq('provider', forceCloseProvider)
            .maybeSingle();
          const storedBurned = freshMetric?.calories_burned != null ? Math.round(Number(freshMetric.calories_burned)) : (stale.kcal_burned != null ? Math.round(stale.kcal_burned) : null);

          // Re-read the full day. HC: filter by the chosen brand's package (same criterion as the
          // sweep/live sync); Apple: no filter. Merge rule lives in rereadFullDayBurned (Apple max,
          // HC re-read wins). Fallback to stored on failure/empty.
          let hcOriginFilter: string[] | undefined;
          if (forceCloseProvider === 'health_connect') {
            const brandPkg = profile?.wearableModel ? PACKAGE_BY_BRAND[profile.wearableModel] : undefined;
            if (brandPkg) hcOriginFilter = [brandPkg];
          }
          const rereadBurned = (forceCloseProvider === 'apple' || forceCloseProvider === 'health_connect')
            ? await rereadFullDayBurned(forceCloseProvider, stale.window_start, stale.window_end, storedBurned, hcOriginFilter)
            : storedBurned;
          const finalBurned = rereadBurned;

          // If the re-read changed the stored value, keep wearable_daily_metrics consistent too.
          if (rereadBurned != null && rereadBurned !== storedBurned) {
            await supabase
              .from('wearable_daily_metrics')
              .update({ calories_burned: rereadBurned, updated_at: new Date().toISOString() })
              .eq('user_id', user.id).eq('metric_date', stale.derived_date).eq('provider', forceCloseProvider);
          }

          // Item 5 breadcrumb: provider, stored, re-read and final value of the force-close.
          addBreadcrumb({
            category: 'day-closure',
            message: `force-close re-read ${forceCloseProvider} ${stale.derived_date}: stored=${storedBurned} reread=${rereadBurned} final=${finalBurned}`,
            level: 'info',
            data: { provider: forceCloseProvider, date: stale.derived_date, stored: storedBurned, reread: rereadBurned, final: finalBurned },
          });

          // Re-aggregate food totals from food_logs (same as sweep normal)
          const foodTotals = await fetchFinalFoodTotals(user.id, stale.derived_date);

          await summaryService.closeDay(stale.derived_date, {
            kcalBurned: finalBurned,
            kcalIngested: foodTotals.kcal,
            protIngested: foodTotals.prot,
            carbIngested: foodTotals.carb,
            windowEnd: stale.window_end ? new Date(stale.window_end) : new Date(),
            // Preserve calorie completeness from the stale row
            caloriesCompleteness: stale.calories_completeness ?? null,
          });
        } else {
          addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow: BLOCKED force-close of ${stale.derived_date}. reason=${blockReason}, today=${today}, cycleDateKey=${cycleDateKey}`, level: 'warning' });
        }
      }
    }

    // All guards passed — compute values
    const foodReady = foodsLoaded && !foodsLoadFailed;
    if (!foodReady) {
      addBreadcrumb({ category: 'day-closure', message: `ensureCurrentDayRow: foodReady=false, SKIPPING food fields. foodsLoaded=${foodsLoaded}, foodsLoadFailed=${foodsLoadFailed}, derivedDate=${cycleDateKey}`, level: 'warning' });
    }
    const totalIngested = foodReady ? foods.reduce((s, f) => s + f.kcal, 0) : null;
    const totalProt = foodReady ? foods.reduce((s, f) => s + f.prot, 0) : null;
    const totalCarb = foodReady ? foods.reduce((s, f) => s + f.carb, 0) : null;
    const protGoal = profile.protGoal ? parseInt(profile.protGoal) : null;
    const carbGoal = profile.carbGoal ? parseInt(profile.carbGoal) : null;

    const windowStart = new Date(effectiveStart);
    // Fuente ÚNICA (misma que el memo currentDay): windowEnd 04:00 en modo objetivo, caloricTarget
    // del usuario y balanceMin/Max = rango del objetivo. Antes acá se escribía window_end a
    // medianoche (cerraba antes del corte 04:00) y caloric_target = nutriCaloricRef (null) → la fila
    // persistida divergía de lo que mostraba HOY. Whoop/Apple/HC no cambian (ver computeCurrentDayFields).
    const fields = computeCurrentDayFields(
      provider,
      windowStart,
      cycleEnd ? new Date(cycleEnd) : null,
      profile,
    );

    await summaryService.upsertCurrentDay({
      provider,
      windowStart,
      windowEnd: fields.windowEnd,
      derivedDate: cycleDateKey,
      kcalBurned: (metrics.kcalBurned ?? 0) > 0 ? metrics.kcalBurned : null,
      kcalIngested: totalIngested,
      protIngested: totalProt,
      carbIngested: totalCarb,
      protGoal,
      carbGoal,
      protRangeMin: parseInt(profile.protRangeMin || '90'),
      protRangeMax: parseInt(profile.protRangeMax || '100'),
      carbRangeMin: parseInt(profile.carbRangeMin || '90'),
      carbRangeMax: parseInt(profile.carbRangeMax || '100'),
      goal: profile.goal,
      balanceMin: fields.balanceMin,
      balanceMax: fields.balanceMax,
      caloricTarget: fields.caloricTarget,
      caloriesCompleteness: calorieCompleteness ?? null,
    });
  }

  // ─── Triggers ──────────────────────────────────────────────────────────────

  // Debounce: collapse rapid calls into one execution at the end of the window.
  // Multiple triggers within 2s produce a single write with the latest values.
  //
  // WHY 2 SECONDS: The sync produces at most 1 kcalBurned update per cycle, so
  // there's no real "storm" of writes to prevent. The debounce exists to collapse
  // the case where a user registers 3 foods in rapid succession (1-2s apart) into
  // 1-2 writes instead of 3. A shorter window (2s) keeps Progreso responsive —
  // the summary reflects registered food within 2s of the last tap.
  //
  // Previous value was 10s which DISCARDED writes during the window, causing
  // kcal_ingested=0 when food was registered shortly after sync.
  const lastEnsureRef = useRef(0);
  const deferredTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const DEBOUNCE_MS = 2_000;

  const ensureWithCooldown = useCallback(async () => {
    const now = Date.now();
    const elapsed = now - lastEnsureRef.current;

    if (elapsed >= DEBOUNCE_MS) {
      // Outside window — execute immediately
      lastEnsureRef.current = now;
      if (deferredTimerRef.current) { clearTimeout(deferredTimerRef.current); deferredTimerRef.current = null; }
      await ensureCurrentDayRow();
    } else {
      // Inside window — defer to end of window (latest call wins)
      if (deferredTimerRef.current) clearTimeout(deferredTimerRef.current);
      const remaining = DEBOUNCE_MS - elapsed;
      deferredTimerRef.current = setTimeout(() => {
        deferredTimerRef.current = null;
        lastEnsureRef.current = Date.now();
        ensureCurrentDayRow();
      }, remaining);
    }
  }, [user, profile, cycleDateKey, cycleDateKeyConfirmed, fallbackWindowStart, source, cycleStart, cycleEnd, metrics.kcalBurned, foodsLoaded, foodsLoadFailed, foods.length]);

  // On mount and foreground
  useEffect(() => {
    if (!user || !profile) return;
    runClosureSweep();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') runClosureSweep();
    });
    return () => sub.remove();
  }, [user?.id, profile?.goal]);

  // Cleanup deferred timer on unmount
  useEffect(() => {
    return () => { if (deferredTimerRef.current) clearTimeout(deferredTimerRef.current); };
  }, []);

  // On cycleDateKeyConfirmed becoming true — critical trigger for day creation
  // This fires AFTER the sync completes and unblocks Guard 1
  const prevConfirmedRef = useRef(cycleDateKeyConfirmed);
  useEffect(() => {
    if (cycleDateKeyConfirmed && !prevConfirmedRef.current) {
      // Just became confirmed — bypass cooldown and ensure the day row exists
      lastEnsureRef.current = 0; // Reset cooldown
      ensureCurrentDayRow();
      // CIERRE TEMPRANO: además de materializar HOY, disparar el sweep para CERRAR AYER. En este
      // sync ya se escribió cycle_ended_at de ayer (persistClosedCycle corre antes de confirmar el
      // ciclo), así que el sweep lo ve elegible y cierra en la primera pasada de la mañana. Antes
      // solo se llamaba ensureCurrentDayRow → el cierre de ayer esperaba un foreground posterior.
      // Si el sweep de mount aún tiene el lock, el re-encole (pendingSweepRef) no pierde este disparo.
      runClosureSweep();
    }
    prevConfirmedRef.current = cycleDateKeyConfirmed;
  }, [cycleDateKeyConfirmed]);

  // On cycleDateKey CHANGING while already confirmed — turnover del día (sin pasar por false→true).
  // SOLO MODO OBJETIVO: el rollover de las 04:00 cambia cycleDateKey pero cycleDateKeyConfirmed ya
  // es true (no hay flank), así que el effect de arriba no dispara → acá cerramos el día anterior
  // (runClosureSweep ve el día viejo elegible: now >= su windowEnd de 04:00) y materializamos el
  // nuevo (ensureCurrentDayRow). Whoop/Apple/HC NO montan este effect (gate isTargetMode): su
  // turnover sigue gobernado por los triggers de siempre (flank de confirmación, mount, foreground)
  // → comportamiento idéntico a antes de d6d615c.
  const prevCycleDateKeyRef = useRef(cycleDateKey);
  useEffect(() => {
    const isTargetMode = source == null && profile?.trackingMode === 'target';
    const prev = prevCycleDateKeyRef.current;
    prevCycleDateKeyRef.current = cycleDateKey;
    if (!isTargetMode) return;
    if (!user || !profile) return;
    if (prev !== undefined && cycleDateKey !== undefined && prev !== cycleDateKey && cycleDateKeyConfirmed) {
      lastEnsureRef.current = 0; // bypass cooldown
      ensureCurrentDayRow();
      runClosureSweep();
    }
  }, [cycleDateKey, cycleDateKeyConfirmed, source, profile?.trackingMode]);

  // On wearable sync completion (metrics updated)
  const lastBurnedRef = useRef(metrics.kcalBurned);
  useEffect(() => {
    if (metrics.kcalBurned !== lastBurnedRef.current && (metrics.kcalBurned ?? 0) > 0) {
      lastBurnedRef.current = metrics.kcalBurned;
      ensureWithCooldown();
    }
  }, [metrics.kcalBurned]);

  // On food change (kcal_ingested needs updating)
  const lastFoodCountRef = useRef(foods.length);
  useEffect(() => {
    if (foods.length !== lastFoodCountRef.current && foodsLoaded) {
      lastFoodCountRef.current = foods.length;
      ensureWithCooldown();
    }
  }, [foods.length, foodsLoaded]);

  // ─── Monitoring: dateKey divergence (paso 5 en espera) ─────────────────────
  useEffect(() => {
    if (foodDateKey && cycleDateKey && foodDateKey !== cycleDateKey) {
      addBreadcrumb({ category: 'day-closure', message: `dateKey DIVERGENCE: foodDateKey=${foodDateKey}, cycleDateKey=${cycleDateKey}, time=${new Date().toISOString()}`, level: 'warning' });
    }
  }, [foodDateKey, cycleDateKey]);

  // ─── Render ─────────────────────────────────────────────────────────────────

  const value: DayClosureContextValue = {
    currentDay,
    isClosing,
    sweepFailed,
    runClosureSweep,
    lastSweepAt,
    sweepStartedAt,
    sweepEndedAt,
    lastClosedBurned,
  };

  return React.createElement(DayClosureContext.Provider, { value }, children);
}
