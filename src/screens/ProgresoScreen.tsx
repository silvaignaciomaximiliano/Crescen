import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, ScrollView, TextInput, StyleSheet, ActivityIndicator, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import { colors, radius, space } from '../theme';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Touchable } from '../ui/Touchable';
import { Card } from '../ui/Card';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabaseClient';
import { useAppStorage } from '../hooks/useAppStorage';
import { useFoodLogProvider } from '../providers/FoodLogProvider';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { useSummaryService } from '../hooks/useSummaryService';
import { useDayClosure } from '../providers/DayClosureProvider';
import { fmtNum } from '../utils/format';
import Svg, { Path } from 'react-native-svg';
import { classifyEnergyBalance, parseUserRanges } from '../domain/energyBalance/classifyEnergyBalance';
import { classifyTargetDay } from '../domain/targetMode/classifyTargetDay';
import { isOpenManualDayForStats, classifyManualDayStatus } from '../domain/targetMode/monthStatsTarget';
import { classifyProtein, classifyCarbs } from '../domain/nutrition/macroThresholds';
import {
  computeCalBreakdown, computeMacroBreakdown, classifyProtDay, classifyCarbDay,
  type CalBreakdown, type MacroBreakdown,
} from '../domain/progreso/dayBreakdown';
import { classifyMonthPct } from '../domain/nutrition/monthThreshold';
import { Sentry } from '../lib/sentry';
import { reportEvent } from '../lib/sentryReport';
import { SyncBanner } from '../ui/SyncBanner';
import { utcToLocalDateKey } from '../utils/dateKeys';

// ─── Constants ────────────────────────────────────────────────────────────────

const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTH_NAMES_UPPER = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const MONTH_NAMES_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const TABS = ['Semana', 'Mensual', 'Histórico'];

// ─── Types ────────────────────────────────────────────────────────────────────

interface Props {
  onOpenConfig: () => void;
  initialSection?: 'calorias' | 'proteina' | null;
  onSectionViewed?: () => void;
}

interface DayMetric {
  date: string;
  kcalIng: number | null;
  kcalBurned: number | null;
  prot: number | null;
  carb: number | null;
  _balanceMin?: number;
  _balanceMax?: number;
  _goal?: string;
  _isClosed?: boolean;
  _protGoal?: number | null;
  _carbGoal?: number | null;
  _protRangeMin?: number | null;
  _protRangeMax?: number | null;
  _carbRangeMin?: number | null;
  _carbRangeMax?: number | null;
  /** Calorie completeness flag: 'partial_no_basal' means kcalBurned is unreliable (underestimates ~60%) */
  _caloriesCompleteness?: string | null;
  /** Provider del día: 'manual' = modo objetivo (sin wearable) → clasificar contra caloric_target. */
  _provider?: string;
  /** Objetivo de calorías del día (modo manual). Denominador en vez de kcalBurned. */
  _caloricTarget?: number | null;
}

interface WeekSlice {
  label: string;       // "1 – 2 ago"
  fromDate: string;    // YYYY-MM-DD
  toDate: string;
  days: DayMetric[];
  isCurrent: boolean;
}

interface MonthStats {
  inGoal: number;
  outOfGoal: number;
  noData: number;
  total: number;      // all calendar days (for breakdown display)
  denom: number;      // days with data = inGoal + outOfGoal (denominator for %)
  pct: number;        // inGoal / denom * 100
  weeks: WeekSlice[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function localDateKey(offset = 0) {
  const d = new Date();
  const o = d.getTimezoneOffset();
  const local = new Date(d.getTime() - o * 60 * 1000 - offset * 86400 * 1000);
  return local.toISOString().split('T')[0];
}

function getMonday(d: Date): Date {
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + diff);
}

/** Get the current month's range: 1st to today */
function getCurrentMonthRange(): { from: string; to: string } {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  const today = local.toISOString().split('T')[0];
  const from = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-01`;
  return { from, to: today };
}

/** Get current ISO week range: Monday to today */
function getCurrentWeekRange(): { from: string; to: string } {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  const today = local.toISOString().split('T')[0];
  const monday = getMonday(new Date(local.getFullYear(), local.getMonth(), local.getDate()));
  const from = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
  return { from, to: today };
}

// ─── Classification helpers ───────────────────────────────────────────────────

function dayCalInGoal(d: DayMetric, profileGoal: string, profileRanges: ReturnType<typeof parseUserRanges>): boolean {
  if (d.kcalIng == null || !d.kcalBurned || d.kcalBurned <= 0) return false;
  // Partial calories → balance unreliable → not "in goal"
  if (d._caloriesCompleteness === 'partial_no_basal' || d._caloriesCompleteness === 'partial_no_active') return false;
  const dayGoal = d._goal || profileGoal;
  const dayRanges = (d._balanceMin != null && d._balanceMax != null)
    ? parseUserRanges(String(d._balanceMin), String(d._balanceMax))
    : profileRanges;
  if (!dayRanges) return false;
  const pct = (d.kcalIng / d.kcalBurned) * 100;
  const result = classifyEnergyBalance(pct, dayRanges);
  if (dayGoal === 'deficit') return result.zone === 'deficit';
  if (dayGoal === 'super') return result.zone === 'surplus';
  return result.zone === 'maintenance';
}

/** Resolve goal and range for a day, using snapshot if available, profile as fallback.
 *  Rule: closed days use snapshot; open/current day falls through to profile. */
function resolveDayGoals(d: DayMetric, pProtGoal: number, pProtMin: number, pProtMax: number, pCarbGoal: number, pCarbMin: number, pCarbMax: number) {
  return {
    protGoal: d._protGoal ?? pProtGoal,
    protMin: d._protRangeMin ?? pProtMin,
    protMax: d._protRangeMax ?? pProtMax,
    carbGoal: d._carbGoal ?? pCarbGoal,
    carbMin: d._carbRangeMin ?? pCarbMin,
    carbMax: d._carbRangeMax ?? pCarbMax,
  };
}

function dayProtInGoal(d: DayMetric, profileProtGoal: number, profileRangeMin: number, profileRangeMax: number): boolean {
  if (d.prot == null) return false;
  const dayProtGoal = d._protGoal ?? profileProtGoal;
  if (!dayProtGoal || dayProtGoal <= 0) return false;
  const dayRangeMin = d._protRangeMin ?? profileRangeMin;
  const dayRangeMax = d._protRangeMax ?? profileRangeMax;
  const pct = Math.round(d.prot / dayProtGoal * 100);
  const cls = classifyProtein(pct, dayRangeMin, dayRangeMax);
  return cls?.inCompliance ?? false;
}

function dayCarbInGoal(d: DayMetric, profileCarbGoal: number, profileRangeMin: number, profileRangeMax: number): boolean {
  if (d.carb == null) return false;
  const dayCarbGoal = d._carbGoal ?? profileCarbGoal;
  if (!dayCarbGoal || dayCarbGoal <= 0) return false;
  const dayRangeMin = d._carbRangeMin ?? profileRangeMin;
  const dayRangeMax = d._carbRangeMax ?? profileRangeMax;
  const pct = Math.round(d.carb / dayCarbGoal * 100);
  const cls = classifyCarbs(pct, dayRangeMin, dayRangeMax);
  return cls?.inCompliance ?? false;
}

/** Compute day status: 'goal' | 'out' | 'nodata' */
type DayStatus = 'goal' | 'out' | 'nodata';

function classifyDayCal(d: DayMetric, profileGoal: string, profileRanges: ReturnType<typeof parseUserRanges>): DayStatus {
  if (d.kcalIng == null) return 'nodata';
  // MODO OBJETIVO (provider 'manual'): clasificar contra caloric_target + rango (snapshot en
  // _balanceMin/_balanceMax), NO contra el gasto (no hay). Días sin objetivo → nodata.
  if (d._provider === 'manual') {
    const rMin = d._balanceMin ?? 90;
    const rMax = d._balanceMax ?? 110;
    return classifyManualDayStatus(d.kcalIng, d._caloricTarget, rMin, rMax);
  }
  if (!d.kcalBurned || d.kcalBurned <= 0) return 'nodata';
  // Partial calories (e.g. only active, no basal) → balance unreliable → treat as no data
  if (d._caloriesCompleteness === 'partial_no_basal' || d._caloriesCompleteness === 'partial_no_active') return 'nodata';
  return dayCalInGoal(d, profileGoal, profileRanges) ? 'goal' : 'out';
}

function classifyDayProt(d: DayMetric, profileProtGoal: number, profileRangeMin: number, profileRangeMax: number): DayStatus {
  if (d.prot == null) return 'nodata';
  const dayProtGoal = d._protGoal ?? profileProtGoal;
  if (!dayProtGoal || dayProtGoal <= 0) return 'nodata';
  return dayProtInGoal(d, profileProtGoal, profileRangeMin, profileRangeMax) ? 'goal' : 'out';
}

function classifyDayCarb(d: DayMetric, profileCarbGoal: number, profileRangeMin: number, profileRangeMax: number): DayStatus {
  if (d.carb == null) return 'nodata';
  const dayCarbGoal = d._carbGoal ?? profileCarbGoal;
  if (!dayCarbGoal || dayCarbGoal <= 0) return 'nodata';
  return dayCarbInGoal(d, profileCarbGoal, profileRangeMin, profileRangeMax) ? 'goal' : 'out';
}

// ─── Month grouping: split days into calendar weeks clipped to the month ──────

function buildMonthWeeks(days: DayMetric[], monthYear: number, monthIdx: number, todayKey: string): WeekSlice[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return [];

  const firstOfMonth = new Date(monthYear, monthIdx, 1);
  const lastOfMonth = new Date(monthYear, monthIdx + 1, 0);

  // Group days into ISO weeks, clipped to month boundaries
  const weekMap: Map<string, DayMetric[]> = new Map();
  const weekOrder: string[] = [];

  for (const d of sorted) {
    const dateObj = new Date(d.date + 'T12:00:00');
    const monday = getMonday(dateObj);
    const mondayKey = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
    if (!weekMap.has(mondayKey)) { weekMap.set(mondayKey, []); weekOrder.push(mondayKey); }
    weekMap.get(mondayKey)!.push(d);
  }

  const todayMonday = getMonday(new Date(todayKey + 'T12:00:00'));
  const todayMondayKey = `${todayMonday.getFullYear()}-${String(todayMonday.getMonth() + 1).padStart(2, '0')}-${String(todayMonday.getDate()).padStart(2, '0')}`;

  return weekOrder.map(mondayKey => {
    const wDays = weekMap.get(mondayKey)!;
    const monday = new Date(mondayKey + 'T12:00:00');
    const sunday = new Date(monday.getTime() + 6 * 86400000);

    // Clip to month boundaries
    const clippedFrom = monday < firstOfMonth ? firstOfMonth : monday;
    const clippedTo = sunday > lastOfMonth ? lastOfMonth : sunday;

    const fromDay = clippedFrom.getDate();
    const toDay = clippedTo.getDate();
    const fromMonth = MONTH_NAMES_SHORT[clippedFrom.getMonth()];
    const toMonth = MONTH_NAMES_SHORT[clippedTo.getMonth()];

    let label: string;
    if (fromDay === toDay) {
      label = `${fromDay} ${fromMonth}`;
    } else if (clippedFrom.getMonth() !== clippedTo.getMonth()) {
      label = `${fromDay} ${fromMonth} – ${toDay} ${toMonth}`;
    } else {
      label = `${fromDay} – ${toDay} ${fromMonth}`;
    }

    const isCurrent = mondayKey === todayMondayKey;
    const fromDateStr = `${clippedFrom.getFullYear()}-${String(clippedFrom.getMonth() + 1).padStart(2, '0')}-${String(clippedFrom.getDate()).padStart(2, '0')}`;
    const toDateStr = `${clippedTo.getFullYear()}-${String(clippedTo.getMonth() + 1).padStart(2, '0')}-${String(clippedTo.getDate()).padStart(2, '0')}`;

    return { label, fromDate: fromDateStr, toDate: toDateStr, days: wDays, isCurrent };
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════════

export function ProgresoScreen({ onOpenConfig, initialSection, onSectionViewed }: Props) {
  const { user } = useAuth();
  const { getHistory } = useFoodLogProvider();
  const { profile } = useAppStorage();
  // Modo objetivo: en Calorías NO mostramos la barra expandible (fine breakdown). Esa barra usa
  // computeCalBreakdown, que clasifica por gasto; en modo objetivo los días manual caen a "sin
  // registro" (no hay gasto) → es visualmente erróneo. El % y "N en objetivo · N fuera" de la
  // tarjeta (que SÍ salen de calMonthStats, correctos para target) se mantienen. No se toca
  // computeCalBreakdown. (A) del build 98.
  const isTargetMode = profile?.trackingMode === 'target';
  const { metrics: _wMetrics, loading: wearableLoading } = useWearableMetrics();
  const { getSummaries } = useSummaryService();
  const { currentDay, isClosing, sweepFailed, lastSweepAt, sweepStartedAt, sweepEndedAt, lastClosedBurned } = useDayClosure();
  const currentDayRef = React.useRef(currentDay);
  currentDayRef.current = currentDay;

  const [subTab, setSubTab] = useState(0); // 0=Nutrición, 1=Composición
  const [tab, setTab] = useState(0);       // 0=Semana, 1=Mensual
  const [data, setData] = useState<DayMetric[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncBanner, setSyncBanner] = useState<{ type: 'success' | 'error'; time?: Date; message?: string } | null>(null);

  // Drill-down state: which week is expanded (by label)
  const [expandedWeekCal, setExpandedWeekCal] = useState<string | null>(null);
  const [expandedWeekProt, setExpandedWeekProt] = useState<string | null>(null);
  const [expandedWeekCarb, setExpandedWeekCarb] = useState<string | null>(null);

  // Navigate to specific section from Hoy
  React.useEffect(() => {
    if (initialSection === 'calorias' || initialSection === 'proteina') {
      setSubTab(0);
      onSectionViewed?.();
    }
  }, [initialSection]);

  // User profile config
  const protGoal = profile?.protGoal ? parseInt(profile.protGoal) : 0;
  const carbGoal = profile?.carbGoal ? parseInt(profile.carbGoal) : 0;
  const protRangeMin = parseInt(profile?.protRangeMin || '90');
  const protRangeMax = parseInt(profile?.protRangeMax || '100');
  const carbRangeMin = parseInt(profile?.carbRangeMin || '90');
  const carbRangeMax = parseInt(profile?.carbRangeMax || '100');
  const protMonthThreshold = profile?.protMonthThreshold ? parseInt(profile.protMonthThreshold) : null;
  const carbMonthThreshold = profile?.carbMonthThreshold ? parseInt(profile.carbMonthThreshold) : null;
  const goal = profile?.goal ?? 'deficit';
  const userRanges = parseUserRanges(profile?.balanceMin, profile?.balanceMax);

  // ─── Data loading ───────────────────────────────────────────────────────────

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    try {
      // Determine range based on active tab
      const { from: weekFrom, to: weekTo } = getCurrentWeekRange();
      const { from: monthFrom, to: monthTo } = getCurrentMonthRange();

      // Fetch the widest range needed. The Histórico tab needs ALL closed months,
      // so fetch from account creation (bounded) rather than just the current month.
      const monthOrWeekFrom = monthFrom < weekFrom ? monthFrom : weekFrom;
      const accountStart = user?.created_at ? utcToLocalDateKey(user.created_at) : null;
      const fromKey = accountStart && accountStart < monthOrWeekFrom ? accountStart : monthOrWeekFrom;
      const today = localDateKey();

      const summaries = await getSummaries(fromKey, today);

      // Comidas de food_logs por fecha (DESACOPLE del cierre): el ingerido es nuestro y está
      // completo desde que el usuario lo registró. Para días pasados NO cerrados cuyo summary
      // aún no tiene kcalIngested (el sweep no cerró todavía), rellenamos ingerido desde acá,
      // sin esperar a Whoop ni al cierre. Nunca pisa un día cerrado (esos ya traen su valor y
      // _isClosed=true). El gasto (kcalBurned) sigue pendiente del cierre — solo el ingerido se
      // desacopla.
      const foodByDate: Record<string, { kcal: number; prot: number; carb: number }> = {};
      try {
        const daysSpan = Math.ceil((new Date(today + 'T12:00:00').getTime() - new Date(fromKey + 'T12:00:00').getTime()) / 86400000) + 1;
        const history = await getHistory(daysSpan);
        for (const day of history) {
          if (day.foods.length === 0) continue;
          foodByDate[day.date] = {
            kcal: day.foods.reduce((s, f) => s + f.kcal, 0),
            prot: day.foods.reduce((s, f) => s + f.prot, 0),
            carb: day.foods.reduce((s, f) => s + f.carb, 0),
          };
        }
      } catch { /* si falla, se cae al summary como antes — no rompe */ }

      let mapped: DayMetric[];

      if (summaries && summaries.length > 0) {
        Sentry.addBreadcrumb({ category: 'progreso', message: `Using summaries: ${summaries.length} rows`, level: 'info' });

        const cd = currentDayRef.current;
        mapped = summaries.map(s => {
          if (!s.isClosed && cd && cd.derivedDate === s.derivedDate) {
            // Non-destructive: prefer currentDay's live value, fall back to the summary's
            // stored value when currentDay hasn't loaded foods yet (?? chain). Previously
            // this used cd.kcalIngested directly, so a null (foods not ready) erased the
            // summary's real value (e.g. 448) → "sin registro" on cold start.
            return {
              date: cd.derivedDate,
              kcalIng: cd.kcalIngested ?? s.kcalIngested,
              kcalBurned: cd.kcalBurned ?? s.kcalBurned ?? null,
              prot: cd.protIngested ?? s.protIngested ?? null,
              carb: cd.carbIngested ?? s.carbIngested ?? null,
              _balanceMin: cd.balanceMin,
              _balanceMax: cd.balanceMax,
              _goal: cd.goal,
              _isClosed: false,
              _protGoal: cd.protGoal,
              _carbGoal: cd.carbGoal,
              _protRangeMin: cd.protRangeMin,
              _protRangeMax: cd.protRangeMax,
              _carbRangeMin: cd.carbRangeMin,
              _carbRangeMax: cd.carbRangeMax,
              _caloriesCompleteness: cd.caloriesCompleteness,
              _provider: cd.provider,
              _caloricTarget: cd.caloricTarget,
            };
          }
          // DESACOPLE: día pasado NO cerrado sin ingerido en el summary → rellenar desde food_logs.
          // Solo cuando !s.isClosed (un día cerrado ya tiene su valor definitivo y NO se toca) y
          // el summary no aporta el dato (?? ). El gasto (kcalBurned) NO se rellena: sigue pendiente
          // del cierre, así el balance queda incompleto (no un déficit/superávit falso).
          const fb = !s.isClosed ? foodByDate[s.derivedDate] : undefined;
          return {
            date: s.derivedDate,
            kcalIng: s.kcalIngested ?? fb?.kcal ?? null,
            kcalBurned: s.kcalBurned ?? null,
            prot: s.protIngested ?? fb?.prot ?? null,
            carb: s.carbIngested ?? fb?.carb ?? null,
            _balanceMin: s.balanceMin,
            _balanceMax: s.balanceMax,
            _goal: s.goal,
            _isClosed: s.isClosed,
            _protGoal: s.protGoal,
            _carbGoal: s.carbGoal,
            _protRangeMin: s.protRangeMin,
            _protRangeMax: s.protRangeMax,
            _carbRangeMin: s.carbRangeMin,
            _carbRangeMax: s.carbRangeMax,
            _caloriesCompleteness: s.caloriesCompleteness,
            _provider: s.provider,
            _caloricTarget: s.caloricTarget,
          };
        });

      } else {
        // Fallback: crude recalculation (pre-backfill)
        Sentry.addBreadcrumb({ category: 'progreso', message: 'FALLBACK: crude recalculation', level: 'warning' });
        const daysDiff = Math.ceil((new Date(today + 'T12:00:00').getTime() - new Date(fromKey + 'T12:00:00').getTime()) / 86400000) + 1;
        const foodHistory = await getHistory(daysDiff);

        let wearableData: Record<string, number | null> = {};
        if (user) {
          const { data: wData } = await supabase
            .from('wearable_daily_metrics')
            .select('metric_date, calories_burned')
            .eq('user_id', user.id)
            .gte('metric_date', fromKey);
          if (wData) {
            wData.forEach((r: any) => { wearableData[r.metric_date] = r.calories_burned != null ? Math.round(r.calories_burned) : null; });
          }
        }

        mapped = foodHistory.map(day => ({
          date: day.date,
          kcalIng: day.foods.reduce((s, f) => s + f.kcal, 0),
          kcalBurned: wearableData[day.date] || null,
          prot: day.foods.reduce((s, f) => s + f.prot, 0),
          carb: day.foods.reduce((s, f) => s + f.carb, 0),
        }));
      }

      // ─── OPCIÓN A: garantizar el día en curso en la LISTA, independiente del sync ──
      // El día en curso vive en `currentDay` (deriva de food_logs vía FoodLogProvider,
      // los MISMOS valores que HOY). Antes solo se agregaba si venía en `summaries`, así
      // que en una cuenta nueva —donde el summary lo escribe recién el sync de Whoop tras
      // pasar 5 guardas— el día registrado no aparecía hasta que ese sync corría. Esto lo
      // desacopla: si el usuario registró comida, el día existe para él ya.
      //   - NO duplica: si `mapped` ya tiene la fila de hoy (summary), la ACTUALIZA en su
      //     lugar; si no, la agrega.
      //   - NO destructivo: solo pisa un valor de summary cuando currentDay APORTA dato
      //     (kcalIngested != null). Si currentDay aún no tiene foods, se conserva el summary.
      //   - NO toca el porcentaje: solo modifica la lista `mapped`. El día abierto sigue
      //     _isClosed:false y closedMonthDays lo excluye del cálculo de adherencia.
      const cdMerge = currentDayRef.current;
      if (cdMerge && cdMerge.derivedDate >= fromKey) {
        const idx = mapped.findIndex(m => m.date === cdMerge.derivedDate);
        const cdRow = (existing?: DayMetric): DayMetric => ({
          date: cdMerge.derivedDate,
          // Prefer currentDay's live value; fall back to the existing summary value when
          // currentDay hasn't loaded foods yet (kcalIngested null) — non-destructive.
          kcalIng: cdMerge.kcalIngested ?? existing?.kcalIng ?? null,
          kcalBurned: cdMerge.kcalBurned ?? existing?.kcalBurned ?? null,
          prot: cdMerge.protIngested ?? existing?.prot ?? null,
          carb: cdMerge.carbIngested ?? existing?.carb ?? null,
          _balanceMin: cdMerge.balanceMin,
          _balanceMax: cdMerge.balanceMax,
          _goal: cdMerge.goal,
          _isClosed: false,
          _protGoal: cdMerge.protGoal,
          _carbGoal: cdMerge.carbGoal,
          _protRangeMin: cdMerge.protRangeMin,
          _protRangeMax: cdMerge.protRangeMax,
          _carbRangeMin: cdMerge.carbRangeMin,
          _carbRangeMax: cdMerge.carbRangeMax,
          _caloriesCompleteness: cdMerge.caloriesCompleteness,
          _provider: cdMerge.provider,
          _caloricTarget: cdMerge.caloricTarget,
        });
        if (idx >= 0) {
          // Only overwrite a closed row would be wrong; the current day is never closed.
          if (mapped[idx]._isClosed !== true) mapped[idx] = cdRow(mapped[idx]);
        } else {
          mapped.push(cdRow());
        }
        mapped.sort((a, b) => a.date.localeCompare(b.date));
      }

      // Filter by account creation (UTC → local conversion to match derived_date)
      const accountCreated = user?.created_at ? utcToLocalDateKey(user.created_at) : null;
      const filtered = mapped.filter(d => !accountCreated || d.date >= accountCreated);

      // Split into current month
      const currentMonthDays = filtered.filter(d => d.date >= monthFrom && d.date <= monthTo);

      setData(filtered);
    } catch (e) {
      Sentry.addBreadcrumb({ category: 'progreso', message: `loadData error: ${e}`, level: 'error' });
    }
    setLoading(false);
    setRefreshing(false);
  }, [getHistory, user, getSummaries]);

  // Initial load + reload after wearable sync
  const [initialLoaded, setInitialLoaded] = useState(false);
  useEffect(() => {
    if (!initialLoaded) { loadData(); setInitialLoaded(true); }
    else if (!wearableLoading) { loadData(); }
  }, [wearableLoading, loadData, initialLoaded]);

  // Re-render with fresh currentDay data (live values for open day) — no re-fetch needed
  useEffect(() => {
    if (!currentDay || !data.length) return;
    setData(prev => prev.map(d => {
      if (d.date === currentDay.derivedDate && !d._isClosed) {
        // Non-destructive: keep the previously-loaded value when currentDay's live value
        // is null (foods not loaded yet). Prevents erasing a real value from the summary.
        return {
          ...d,
          kcalIng: currentDay.kcalIngested ?? d.kcalIng,
          kcalBurned: currentDay.kcalBurned ?? d.kcalBurned ?? null,
          prot: currentDay.protIngested ?? d.prot ?? null,
          carb: currentDay.carbIngested ?? d.carb ?? null,
          _caloriesCompleteness: currentDay.caloriesCompleteness,
        };
      }
      return d;
    }));
  }, [currentDay?.kcalIngested, currentDay?.kcalBurned, currentDay?.protIngested, currentDay?.carbIngested, currentDay?.caloriesCompleteness]);

  // Reload when the active day changes (day closed → new day started)
  const prevDayRef = React.useRef(currentDay?.derivedDate);
  useEffect(() => {
    if (!currentDay?.derivedDate || currentDay.derivedDate === prevDayRef.current) return;
    prevDayRef.current = currentDay.derivedDate;
    if (initialLoaded) loadData();
  }, [currentDay?.derivedDate]);

  // Reset drill-down when switching tabs
  useEffect(() => { setExpandedWeekCal(null); setExpandedWeekProt(null); setExpandedWeekCarb(null); }, [tab]);

  // ─── Día en transición (giro de ciclo en la mañana) ─────────────────────────
  // El estado async giró (currentDay ya es hoy) pero el sweep aún no cerró ayer / no
  // materializó hoy. En vez de mostrar ese intermedio, marcamos "Actualizando…" y mantenemos
  // la data previa visible. La señal se deriva de EVIDENCIA observable (no de un reloj):
  //   - isClosing: el sweep está corriendo, O
  //   - hay una fila de AYER todavía abierta (derivedDate < hoy) → sweep pendiente/en vuelo, O
  //   - currentDay ya es hoy pero todavía no hay fila de hoy en data → materialización pendiente.
  // Se SALE de "actualizando" por evidencia, no por tiempo:
  //   - sweepFailed=true → el sweep falló → NO seguir en "actualizando"; mostrar dato real + aviso.
  // Si el sweep se colgara sin resolver ni fallar, ese es un problema de la capa de red
  // (timeout de request), NO un grace en la UI. Mismo criterio que useWearableMetrics.
  const dayInTransition = (() => {
    if (sweepFailed) return false; // evidencia de fallo → salir de "actualizando"
    if (isClosing) return true;    // sweep corriendo → siempre en transición
    const cd = currentDay;
    if (!cd) return false;
    const yesterdayStillOpen = data.some(d => d._isClosed === false && d.date < cd.derivedDate);
    // FLASH FIX: todayMissing distingue "hoy sin materializar" SOLO si ya hubo un sweep que
    // pudo materializarlo. Antes del primer sweep (lastSweepAt null) o durante la carga inicial
    // (loading / !initialLoaded), "hoy no está en data" es "todavía no sé", NO "en transición".
    // Mismo patrón que 'source null ambiguo': no afirmar transición antes de tener evidencia.
    // isClosing y yesterdayStillOpen NO se tocan — solo se gatea el todayMissing.
    const settled = initialLoaded && !loading && lastSweepAt != null;
    const todayMissing = settled && !data.some(d => d.date === cd.derivedDate);
    return yesterdayStillOpen || todayMissing;
  })();

  // Fecha del día que se está cerrando (para mostrar el indicador EN SU FILA, no como banner
  // global). Es el día abierto anterior al día en curso; si hay varios, el más reciente.
  // Solo cuando hay transición. Null si no aplica.
  const closingDate: string | null = (() => {
    if (!dayInTransition) return null;
    const cd = currentDay;
    if (!cd) return null;
    const openPrior = data
      .filter(d => d._isClosed === false && d.date < cd.derivedDate)
      .sort((a, b) => b.date.localeCompare(a.date));
    return openPrior[0]?.date ?? null;
  })();

  // ─── Instrumentación: indicador vs sweep real (flow day_closure, warning) ────────────────
  // El indicador (dayInTransition) y el sweep real (runClosureSweep) son DOS momentos distintos:
  // el indicador se apaga cuando la vista se da por satisfecha (isClosing=false + data sin
  // ayer-abierto), que puede ocurrir con datos de CACHE que el sweep después reajusta con el
  // finalBurned real. Medimos ambos y comparamos el kcal para VER si ese reajuste pasa de verdad.
  // Un solo reportEvent, emitido cuando YA terminaron el indicador Y el sweep.
  //   msIndicator: cuánto duró el indicador visible (flanco true→false).
  //   msSweep: duración real del sweep (sweepStartedAt→sweepEndedAt del provider).
  //   indicatorEndedBeforeSweep: el indicador se apagó antes de que el sweep terminara.
  //   viewKcalAtIndicatorEnd: kcal_burned del día que se cerraba, como lo veía la vista al apagarse.
  //   finalBurned: kcal_burned que el sweep terminó escribiendo (lastClosedBurned del provider).
  const transitionStartRef = React.useRef<number | null>(null);
  const prevInTransitionRef = React.useRef(false);
  // Snapshot pendiente al apagarse el indicador; se emite cuando el sweep también terminó.
  const pendingRef = React.useRef<{ startedAt: number; endedAt: number; viewKcal: number | null; endedBecauseFailed: boolean } | null>(null);
  React.useEffect(() => {
    const prev = prevInTransitionRef.current;
    if (dayInTransition && !prev) {
      transitionStartRef.current = Date.now(); // flanco de subida
    } else if (!dayInTransition && prev && transitionStartRef.current != null) {
      // flanco de bajada: capturar el kcal del día que se cerraba, tal como lo mostraba la vista.
      const cd = currentDayRef.current;
      const closingRow = cd ? data.find(d => d.date < cd.derivedDate && d._isClosed === false)
        ?? data.filter(d => cd && d.date < cd.derivedDate).sort((a, b) => b.date.localeCompare(a.date))[0]
        : undefined;
      pendingRef.current = {
        startedAt: transitionStartRef.current,
        endedAt: Date.now(),
        viewKcal: closingRow?.kcalBurned ?? null,
        endedBecauseFailed: sweepFailed,
      };
      transitionStartRef.current = null;
    }
    prevInTransitionRef.current = dayInTransition;
  }, [dayInTransition, sweepFailed]);

  // Emisor: cuando hay snapshot pendiente Y el sweep terminó (sweepEndedAt ≥ el fin del indicador
  // o simplemente ya hay un sweepEndedAt posterior al inicio), arma el evento único.
  React.useEffect(() => {
    const p = pendingRef.current;
    if (!p) return;
    if (sweepStartedAt == null || sweepEndedAt == null || sweepEndedAt < sweepStartedAt) return;
    pendingRef.current = null;
    const msIndicator = p.endedAt - p.startedAt;
    const msSweep = sweepEndedAt - sweepStartedAt;
    reportEvent({
      flow: 'day_closure',
      level: 'warning',
      title: '[DAY-TRANSITION] indicador vs sweep real en Progreso',
      outcome: 'ok',
      fingerprint: ['progreso-day-transition-duration'],
      extra: {
        msIndicator,
        msSweep,
        indicatorEndedBeforeSweep: p.endedAt < sweepEndedAt,
        viewKcalAtIndicatorEnd: p.viewKcal,
        finalBurned: lastClosedBurned,
        // null cuando no hay con qué comparar (sin finalBurned / sin viewKcal): "no medido",
        // NUNCA false. Un false que en realidad es "no medido" es dato que nadie sabe de dónde salió.
        kcalChangedAfterIndicator: (p.viewKcal != null && lastClosedBurned != null)
          ? p.viewKcal !== lastClosedBurned
          : null,
        endedBecauseFailed: p.endedBecauseFailed,
        ts: new Date().toISOString(),
      },
    });
  }, [sweepEndedAt, sweepStartedAt, lastClosedBurned]);

  // ─── Derived data ───────────────────────────────────────────────────────────

  const todayDate = localDateKey();
  const now = new Date();
  const localNow = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  const currentMonthIdx = localNow.getMonth();
  const currentYear = localNow.getFullYear();
  const monthName = MONTH_NAMES_UPPER[currentMonthIdx];

  const { from: weekFrom } = getCurrentWeekRange();
  const { from: monthFrom, to: monthTo } = getCurrentMonthRange();

  // Week data: days in current ISO week
  const weekDays = data.filter(d => d.date >= weekFrom && d.date <= todayDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Month data: days in current calendar month
  const monthDays = data.filter(d => d.date >= monthFrom && d.date <= monthTo)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Only evaluate closed days for monthly stats (today is open)
  const closedMonthDays = monthDays.filter(d => d._isClosed !== false);

  // Resumen mensual: excluir el DÍA EN CURSO SOLO en modo objetivo (provider 'manual'). Un día
  // manual abierto con ingesta parcial (o 0) cae a 'below' en classifyTargetDay → classifyDayCal lo
  // marcaría 'out' ("fuera"), contando un día que todavía no terminó. Acotado a 'manual' A PROPÓSITO:
  // en modo wearable (Whoop/Apple/HC) el día en curso SÍ cuenta como hasta ahora (no cambiamos su
  // comportamiento). El resto del mes (días cerrados) se evalúa igual en ambos modos.
  const monthDaysForStats = monthDays.filter(d => !isOpenManualDayForStats(d._isClosed ?? true, d._provider));

  // Build month weeks
  const monthWeeks = buildMonthWeeks(monthDays, currentYear, currentMonthIdx, todayDate);

  // ─── Monthly stats computation ─────────────────────────────────────────────

  function computeMonthStats(
    days: DayMetric[],
    classifyFn: (d: DayMetric) => DayStatus,
  ): MonthStats {
    let inGoal = 0, outOfGoal = 0, noData = 0;
    for (const d of days) {
      const status = classifyFn(d);
      if (status === 'goal') inGoal++;
      else if (status === 'out') outOfGoal++;
      else noData++;
    }
    // Denominator = days WITH data (in objetivo + fuera). "sin registro" excluded.
    const denom = inGoal + outOfGoal;
    const total = days.length; // total calendar days (for breakdown display)
    const pct = denom > 0 ? Math.round(inGoal / denom * 100) : 0;

    return { inGoal, outOfGoal, noData, total, denom, pct, weeks: monthWeeks };
  }

  // Calorías stats
  const calClassify = (d: DayMetric) => classifyDayCal(d, goal, userRanges);
  const calMonthStats = computeMonthStats(monthDaysForStats, calClassify);

  // Celda de un día en la sección Calorías (semana y mensual comparten esto). MODO OBJETIVO
  // (provider 'manual'): NO hay gasto ni déficit/superávit — clasificar contra el OBJETIVO con
  // classifyTargetDay y mostrar estados del modo objetivo ("En objetivo"/"Bajo tu objetivo"/
  // "Sobre tu objetivo"), nunca "Déficit"/"Déficit agresivo" (que son de classifyEnergyBalance).
  // Devuelve null para que el caller use su lógica wearable existente (Whoop/Apple/HC con gasto).
  const renderCalTargetDay = (d: DayMetric): { value: string; status: string; statusColor: string; badge?: string; badgeColor?: string } | null => {
    if (d._provider !== 'manual') return null;
    if (d.kcalIng == null) return { value: '—', status: 'sin registro', statusColor: colors.textFaint };
    const target = d._caloricTarget ?? null;
    if (!target || target <= 0) return { value: `${fmtNum(d.kcalIng)} ingeridas`, status: 'sin objetivo', statusColor: colors.textFaint };
    const rMin = d._balanceMin ?? 90;
    const rMax = d._balanceMax ?? 110;
    const res = classifyTargetDay(d.kcalIng, target, rMin, rMax);
    const inGoal = res.zone === 'in_goal';
    const statusColor = inGoal ? colors.ok : colors.warn;
    // Estados del modo objetivo (día cerrado en Progreso): "Bajo tu objetivo" SÍ aplica acá.
    const status = inGoal ? 'En objetivo' : res.zone === 'over' ? 'Sobre tu objetivo' : 'Bajo tu objetivo';
    return {
      value: `${fmtNum(d.kcalIng)} / ${fmtNum(target)}`,
      status,
      statusColor,
      badge: `${res.deltaKcal < 0 ? '−' : '+'}${fmtNum(Math.abs(res.deltaKcal))}`,
      badgeColor: statusColor,
    };
  };

  // Proteína stats
  const protClassify = (d: DayMetric) => classifyDayProt(d, protGoal, protRangeMin, protRangeMax);
  const protMonthStats = computeMonthStats(monthDaysForStats, protClassify);

  // Carbohidratos stats
  const carbClassify = (d: DayMetric) => classifyDayCarb(d, carbGoal, carbRangeMin, carbRangeMax);
  const carbMonthStats = computeMonthStats(monthDaysForStats, carbClassify);

  // ─── Fine-grained breakdowns (uses per-day snapshot goal/ranges) ──────────────
  const calBreakdownFor = (days: DayMetric[]) => computeCalBreakdown(days.map(d => ({
    kcalIng: d.kcalIng, kcalBurned: d.kcalBurned,
    goal: d._goal || goal,
    ranges: (d._balanceMin != null && d._balanceMax != null)
      ? parseUserRanges(String(d._balanceMin), String(d._balanceMax)) : userRanges,
    completeness: d._caloriesCompleteness,
  })));
  const protBreakdownFor = (days: DayMetric[]) => computeMacroBreakdown(days.map(d => ({
    value: d.prot, goalG: d._protGoal ?? protGoal,
    rangeMin: d._protRangeMin ?? protRangeMin, rangeMax: d._protRangeMax ?? protRangeMax,
  })), classifyProtDay, true);
  const carbBreakdownFor = (days: DayMetric[]) => computeMacroBreakdown(days.map(d => ({
    value: d.carb, goalG: d._carbGoal ?? carbGoal,
    rangeMin: d._carbRangeMin ?? carbRangeMin, rangeMax: d._carbRangeMax ?? carbRangeMax,
  })), classifyCarbDay, false);

  // ─── Histórico: past months with ≥1 closed day, current month excluded ───────
  const currentMonthKey = `${currentYear}-${String(currentMonthIdx + 1).padStart(2, '0')}`;
  const histMonths = React.useMemo(() => {
    const byMonth = new Map<string, DayMetric[]>();
    for (const d of data) {
      const mk = d.date.slice(0, 7); // YYYY-MM
      if (mk === currentMonthKey) continue;          // current month lives in Mensual
      if (!byMonth.has(mk)) byMonth.set(mk, []);
      byMonth.get(mk)!.push(d);
    }
    return Array.from(byMonth.entries())
      .filter(([, days]) => days.some(d => d._isClosed !== false)) // ≥1 closed day
      .map(([mk, days]) => {
        const [y, m] = mk.split('-').map(Number);
        // Partial = the days present do NOT span the full calendar month. Verifiable
        // fact (coverage), not an invented day threshold: if the first day > 01 or the
        // last day < the month's last day, the month didn't cover the whole calendar
        // (e.g. account created mid-month). The "N de M días" already shows the count;
        // this flag lets the % be read with that context instead of at face value.
        const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
        const firstDay = Number(sorted[0].date.slice(8, 10));
        const lastDay = Number(sorted[sorted.length - 1].date.slice(8, 10));
        const daysInMonth = new Date(y, m, 0).getDate();
        const isPartial = firstDay > 1 || lastDay < daysInMonth;
        return { key: mk, year: y, monthIdx: m - 1, label: `${MONTH_NAMES_UPPER[m - 1]} ${y}`, days, isPartial };
      })
      .sort((a, b) => b.key.localeCompare(a.key)); // newest first
  }, [data, currentMonthKey]);

  // Week-level helper: compute "X/Y" for a week slice (denominator excludes nodata)
  function weekRatio(week: WeekSlice, classifyFn: (d: DayMetric) => DayStatus): { inGoal: number; denom: number } {
    let inGoal = 0, withData = 0;
    for (const d of week.days) {
      const status = classifyFn(d);
      if (status === 'goal') { inGoal++; withData++; }
      else if (status === 'out') { withData++; }
      // 'nodata' → excluded from denominator
    }
    return { inGoal, denom: withData };
  }

  // ─── Color for monthly calorie percentage ───────────────────────────────────
  function calPctColor(pct: number): string {
    if (!userRanges) return colors.textMuted;
    // Use user's configured range to determine if pct is in goal
    // The user's deficitMin is the lower bound of "acceptable"
    // We use a simplified heuristic: if pct >= 60 → ok, else warn
    // But actually: the spec says color based on user's range
    // Since this is a proportion of DAYS in goal, interpret: >=60% of days = ok
    return pct >= 60 ? colors.ok : pct > 0 ? colors.warn : colors.textMuted;
  }

  // ═══════════════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════════════

  if (loading) return (
    <View style={[st.container, { alignItems: 'center', justifyContent: 'center' }]}>
      <ActivityIndicator color={colors.brand} size="large" />
    </View>
  );

  return (
    <View style={st.container}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={st.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => { await loadData(true); setSyncBanner({ type: 'success', time: new Date() }); }}
            tintColor={colors.brand}
          />
        }
      >
        {syncBanner && <SyncBanner type={syncBanner.type} syncTime={syncBanner.time} message={syncBanner.message} onDismiss={() => setSyncBanner(null)} />}

        {/* El indicador de "cerrando el día anterior" ya NO es un banner global: se muestra en la
            FILA del día que se está cerrando, dentro de cada tarjeta (ver closingDate en WeekCard/
            MonthCard). El banner global daba a entender que se actualizaba todo. */}
        {/* Evidencia de fallo del sweep (no reloj): el cierre del día no pudo completarse.
            Mostramos el dato real (que sigue visible) + aviso con acción de reintento. */}
        {sweepFailed && !dayInTransition && (
          <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 14, padding: 12, marginBottom: 14 }}>
            <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 12, color: colors.warn, lineHeight: 17 }}>No pudimos actualizar tu día. Desliza hacia abajo para reintentar.</Text>
          </View>
        )}

        <View style={st.header}>
          <Text style={st.headerTitle} maxFontSizeMultiplier={1.2}>Progreso</Text>
          <Touchable style={st.cfgBtn} onPress={onOpenConfig}><View style={st.cfgIcon} /></Touchable>
        </View>

        {/* Nutrición / Composición */}
        <SegmentedControl segments={['Nutrición', 'Composición']} active={subTab} onChange={setSubTab} />

        {subTab === 0 && (
          <>
            {/* Semana / Mensual tabs */}
            <View style={st.tabRow}>
              {TABS.map((t, i) => (
                <Touchable key={t} style={[st.tabPill, i === tab && st.tabActive]} onPress={() => setTab(i)}>
                  <Text style={[st.tabText, i === tab && st.tabTextActive]} maxFontSizeMultiplier={1.2}>{t}</Text>
                </Touchable>
              ))}
            </View>

            {/* ═══ TAB SEMANA ═══ */}
            {tab === 0 && (
              <>
                {/* Calorías — Semana */}
                <WeekCard
                  title="Calorías"
                  days={weekDays}
                  todayDate={todayDate}
                  closingDate={closingDate}
                  renderDay={(d) => {
                    // MODO OBJETIVO primero: estados del objetivo, sin gasto ni déficit.
                    const t = renderCalTargetDay(d);
                    if (t) return t;
                    if (d.kcalIng == null) return { value: d.kcalBurned != null && d.kcalBurned > 0 ? `gasto ${fmtNum(d.kcalBurned)}` : '—', status: 'sin registro', statusColor: colors.textFaint };
                    const burned = d.kcalBurned;
                    // null = gasto todavía no llegó (pendiente de Whoop) → "gasto en camino".
                    // <= 0 = gasto conocido y es cero → "sin gasto". No confundir ambos.
                    if (burned == null) return { value: `${fmtNum(d.kcalIng)} ingeridas`, status: 'gasto en camino', statusColor: colors.textFaint };
                    if (burned <= 0) return { value: `${fmtNum(d.kcalIng)} ingeridas`, status: 'sin gasto', statusColor: colors.textFaint };
                    // Partial calories: balance unreliable → show ingested only + warning
                    if (d._caloriesCompleteness === 'partial_no_basal' || d._caloriesCompleteness === 'partial_no_active') {
                      return { value: `${fmtNum(d.kcalIng)} ingeridas`, status: 'gasto parcial', statusColor: colors.warn };
                    }
                    // After guards: kcalIng is number, burned is number (TS narrowed)
                    const bal = d.kcalIng - burned;
                    const dayGoal = d._goal || goal;
                    const dayRanges = (d._balanceMin != null && d._balanceMax != null) ? parseUserRanges(String(d._balanceMin), String(d._balanceMax)) : userRanges;
                    const classified = dayRanges ? classifyEnergyBalance((d.kcalIng / burned) * 100, dayRanges) : null;
                    const inGoal = dayCalInGoal(d, goal, userRanges);
                    const statusColor = inGoal ? colors.ok : colors.warn;
                    return {
                      value: `${fmtNum(d.kcalIng)} / ${fmtNum(burned)}`,
                      status: classified?.label ?? '—',
                      statusColor,
                      badge: `${bal < 0 ? '−' : '+'}${fmtNum(Math.abs(bal))}`,
                      badgeColor: statusColor,
                    };
                  }}
                />

                {/* Proteína — Semana */}
                {protGoal > 0 ? (
                  <WeekCard
                    title="Proteína"
                    days={weekDays}
                    todayDate={todayDate}
                    /* Sin closingDate: proteína es INGESTA (food_logs), no depende del wearable.
                       Debe mostrar su valor normal mientras se cierra el día. El indicador de cierre
                       solo va en Calorías, cuyo balance necesita el gasto de Whoop. */
                    renderDay={(d) => {
                      if (d.prot == null) {
                        const label = d.kcalIng != null ? 'sin dato' : 'sin registro';
                        return { value: '—', status: label, statusColor: colors.textFaint };
                      }
                      const g = resolveDayGoals(d, protGoal, protRangeMin, protRangeMax, carbGoal, carbRangeMin, carbRangeMax);
                      const pct = Math.round(d.prot / g.protGoal * 100);
                      const cls = classifyProtein(pct, g.protMin, g.protMax);
                      if (!cls) return { value: `${fmtNum(d.prot)}g`, status: 'rango inválido', statusColor: colors.textFaint };
                      const color = cls.inCompliance ? colors.ok : pct >= 50 ? colors.warn : colors.alert;
                      return { value: `${fmtNum(d.prot)}g / ${fmtNum(g.protGoal)}g`, status: cls.label, statusColor: color, badge: `${pct}%`, badgeColor: color };
                    }}
                  />
                ) : (
                  <NoGoalCard title="Proteína" onOpenConfig={onOpenConfig} />
                )}

                {/* Carbohidratos — Semana */}
                {carbGoal > 0 ? (
                  <WeekCard
                    title="Carbohidratos"
                    days={weekDays}
                    todayDate={todayDate}
                    /* Sin closingDate: carbos es INGESTA, no depende del wearable (ver Proteína). */
                    renderDay={(d) => {
                      if (d.carb == null) {
                        const label = d.kcalIng != null ? 'sin dato' : 'sin registro';
                        return { value: '—', status: label, statusColor: colors.textFaint };
                      }
                      const g = resolveDayGoals(d, protGoal, protRangeMin, protRangeMax, carbGoal, carbRangeMin, carbRangeMax);
                      const pct = Math.round(d.carb / g.carbGoal * 100);
                      const cls = classifyCarbs(pct, g.carbMin, g.carbMax);
                      if (!cls) return { value: `${fmtNum(d.carb)}g`, status: 'rango inválido', statusColor: colors.textFaint };
                      const color = cls.inCompliance ? colors.ok : pct >= 50 ? colors.warn : colors.alert;
                      return { value: `${fmtNum(d.carb)}g / ${fmtNum(g.carbGoal)}g`, status: cls.label, statusColor: color, badge: `${pct}%`, badgeColor: color };
                    }}
                  />
                ) : (
                  <NoGoalCard title="Carbohidratos" onOpenConfig={onOpenConfig} />
                )}
              </>
            )}

            {/* ═══ TAB MENSUAL ═══ */}
            {tab === 1 && (
              <>
                {/* Calorías — Mensual */}
                <MonthCard
                  title="Calorías"
                  monthName={monthName}
                  stats={calMonthStats}
                  // (A) modo objetivo: sin barra de zonas (déficit/mantención/superávit) — no aplica
                  // sin gasto. Sin fineBreakdown, MonthCard cae al desglose 3-way (en objetivo/fuera/
                  // sin registro) que sale de calMonthStats (correcto para target).
                  fineBreakdown={isTargetMode ? undefined : { kind: 'cal', data: calBreakdownFor(monthDays) }}
                  pctColor={calPctColor(calMonthStats.pct)}
                  showBar={true}
                  expandedWeek={expandedWeekCal}
                  onToggleWeek={(label) => setExpandedWeekCal(expandedWeekCal === label ? null : label)}
                  weekRatioFn={(week) => weekRatio(week, calClassify)}
                  renderDayDetail={(d) => {
                    // MODO OBJETIVO primero: estados del objetivo, sin gasto ni déficit.
                    const t = renderCalTargetDay(d);
                    if (t) return t;
                    if (d.kcalIng == null) return { value: d.kcalBurned != null && d.kcalBurned > 0 ? `gasto ${fmtNum(d.kcalBurned)}` : '—', status: 'sin registro', statusColor: colors.textFaint };
                        const burned = d.kcalBurned;
                        // null = gasto pendiente de Whoop → "gasto en camino"; <= 0 = cero conocido → "sin gasto".
                        if (burned == null) return { value: `${fmtNum(d.kcalIng)} ingeridas`, status: 'gasto en camino', statusColor: colors.textFaint };
                        if (burned <= 0) return { value: `${fmtNum(d.kcalIng)} ingeridas`, status: 'sin gasto', statusColor: colors.textFaint };
                        // Partial calories: balance unreliable → show ingested only + warning
                        if (d._caloriesCompleteness === 'partial_no_basal' || d._caloriesCompleteness === 'partial_no_active') {
                          return { value: `${fmtNum(d.kcalIng)} ingeridas`, status: 'gasto parcial', statusColor: colors.warn };
                        }
                        const bal = d.kcalIng - burned;
                        const dayRanges = (d._balanceMin != null && d._balanceMax != null) ? parseUserRanges(String(d._balanceMin), String(d._balanceMax)) : userRanges;
                        const classified = dayRanges ? classifyEnergyBalance((d.kcalIng / burned) * 100, dayRanges) : null;
                        const inGoal = dayCalInGoal(d, goal, userRanges);
                        const c = inGoal ? colors.ok : colors.warn;
                        return { value: `${fmtNum(d.kcalIng)} / ${fmtNum(burned)}`, status: classified?.label ?? '—', statusColor: c, badge: `${bal < 0 ? '−' : '+'}${fmtNum(Math.abs(bal))}`, badgeColor: c };
                      }}
                      todayDate={todayDate}
                      closingDate={closingDate}
                    />

                    {/* Proteína — Mensual */}
                    {protGoal > 0 ? (
                      <MonthCard
                        title="Proteína"
                        monthName={monthName}
                        stats={protMonthStats}
                        fineBreakdown={{ kind: 'macro', data: protBreakdownFor(monthDays) }}
                        pctColor={(() => { const r = classifyMonthPct(protMonthStats.pct, protMonthThreshold, protMonthStats.denom); return r.isGoodMonth === true ? colors.ok : r.isGoodMonth === false ? colors.warn : colors.textSecondary; })()}
                        showBar={true}
                        expandedWeek={expandedWeekProt}
                        onToggleWeek={(label) => setExpandedWeekProt(expandedWeekProt === label ? null : label)}
                        weekRatioFn={(week) => weekRatio(week, protClassify)}
                        renderDayDetail={(d) => {
                          if (d.prot == null) return { value: '—', status: d.kcalIng != null ? 'sin dato' : 'sin registro', statusColor: colors.textFaint };
                          const g = resolveDayGoals(d, protGoal, protRangeMin, protRangeMax, carbGoal, carbRangeMin, carbRangeMax);
                          const pct = Math.round(d.prot / g.protGoal * 100);
                          const cls = classifyProtein(pct, g.protMin, g.protMax);
                          if (!cls) return { value: `${fmtNum(d.prot)}g`, status: 'rango inválido', statusColor: colors.textFaint };
                          const color = cls.inCompliance ? colors.ok : pct >= 50 ? colors.warn : colors.alert;
                          return { value: `${fmtNum(d.prot)}g / ${fmtNum(g.protGoal)}g`, status: cls.label, statusColor: color, badge: `${pct}%`, badgeColor: color };
                        }}
                        todayDate={todayDate}
                        /* Sin closingDate: proteína es ingesta, no depende del wearable (ver Semana). */
                      />
                    ) : (
                      <NoGoalCard title="Proteína" onOpenConfig={onOpenConfig} />
                    )}

                    {/* Carbohidratos — Mensual */}
                    {carbGoal > 0 ? (
                      <MonthCard
                        title="Carbohidratos"
                        monthName={monthName}
                        stats={carbMonthStats}
                        fineBreakdown={{ kind: 'macro', data: carbBreakdownFor(monthDays) }}
                        pctColor={(() => { const r = classifyMonthPct(carbMonthStats.pct, carbMonthThreshold, carbMonthStats.denom); return r.isGoodMonth === true ? colors.ok : r.isGoodMonth === false ? colors.warn : colors.textSecondary; })()}
                        showBar={true}
                        expandedWeek={expandedWeekCarb}
                        onToggleWeek={(label) => setExpandedWeekCarb(expandedWeekCarb === label ? null : label)}
                        weekRatioFn={(week) => weekRatio(week, carbClassify)}
                        renderDayDetail={(d) => {
                          if (d.carb == null) return { value: '—', status: d.kcalIng != null ? 'sin dato' : 'sin registro', statusColor: colors.textFaint };
                          const g = resolveDayGoals(d, protGoal, protRangeMin, protRangeMax, carbGoal, carbRangeMin, carbRangeMax);
                          const pct = Math.round(d.carb / g.carbGoal * 100);
                          const cls = classifyCarbs(pct, g.carbMin, g.carbMax);
                          if (!cls) return { value: `${fmtNum(d.carb)}g`, status: 'rango inválido', statusColor: colors.textFaint };
                          const color = cls.inCompliance ? colors.ok : pct >= 50 ? colors.warn : colors.alert;
                          return { value: `${fmtNum(d.carb)}g / ${fmtNum(g.carbGoal)}g`, status: cls.label, statusColor: color, badge: `${pct}%`, badgeColor: color };
                        }}
                        todayDate={todayDate}
                        /* Sin closingDate: carbos es ingesta, no depende del wearable (ver Semana). */
                      />
                    ) : (
                      <NoGoalCard title="Carbohidratos" onOpenConfig={onOpenConfig} />
                    )}
              </>
            )}

            {/* ═══ TAB HISTÓRICO ═══ */}
            {tab === 2 && (
              histMonths.length === 0 ? (
                <Card style={{ padding: 0 }}>
                  <View style={[st.cardBody, { alignItems: 'center', paddingVertical: 24 }]}>
                    <Text style={{ fontSize: 13, color: colors.textFaint }} maxFontSizeMultiplier={1.2}>
                      Cuando cierre tu primer mes, lo verás acá.
                    </Text>
                  </View>
                </Card>
              ) : (
                histMonths.map((hm) => {
                  const hmDays = hm.days;
                  // Same % source as Mensual (computeMonthStats + the shared classifiers).
                  const calStats = computeMonthStats(hmDays, calClassify);
                  const protStats = computeMonthStats(hmDays, protClassify);
                  const carbStats = computeMonthStats(hmDays, carbClassify);
                  // Fine breakdowns — SAME functions Mensual uses. Only feed the bar +
                  // legend; the % still comes from stats (invariant).
                  const rows: HistMetricRow[] = [
                    { title: 'Calorías', stats: calStats, pctColor: calPctColor(calStats.pct), fineBreakdown: isTargetMode ? undefined : { kind: 'cal', data: calBreakdownFor(hmDays) } },
                  ];
                  if (protGoal > 0) {
                    const r = classifyMonthPct(protStats.pct, protMonthThreshold, protStats.denom);
                    rows.push({ title: 'Proteína', stats: protStats, pctColor: r.isGoodMonth === true ? colors.ok : r.isGoodMonth === false ? colors.warn : colors.textSecondary, fineBreakdown: { kind: 'macro', data: protBreakdownFor(hmDays) } });
                  }
                  if (carbGoal > 0) {
                    const r = classifyMonthPct(carbStats.pct, carbMonthThreshold, carbStats.denom);
                    rows.push({ title: 'Carbohidratos', stats: carbStats, pctColor: r.isGoodMonth === true ? colors.ok : r.isGoodMonth === false ? colors.warn : colors.textSecondary, fineBreakdown: { kind: 'macro', data: carbBreakdownFor(hmDays) } });
                  }
                  return (
                    <HistoryMonthCard key={hm.key} label={hm.label} isPartial={hm.isPartial} rows={rows} />
                  );
                })
              )
            )}
          </>
        )}

        {subTab === 1 && <ComposicionTab onOpenConfig={onOpenConfig} />}

        <View style={{ height: 20 }} />
      </ScrollView>
    </View>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// WEEK CARD (Tab Semana — day-by-day detail)
// ═══════════════════════════════════════════════════════════════════════════════

interface DayRender {
  value: string;
  status: string;
  statusColor: string;
  badge?: string;
  badgeColor?: string;
}

interface WeekCardProps {
  title: string;
  days: DayMetric[];
  todayDate: string;
  renderDay: (d: DayMetric) => DayRender;
  /** Fecha del día que se está cerrando: su fila muestra "Cerrando el día…" en vez del valor.
   *  Solo se pasa a la tarjeta de Calorías (balance depende del gasto); proteína/carbos no la reciben. */
  closingDate?: string | null;
}

function WeekCard({ title, days, todayDate, renderDay, closingDate }: WeekCardProps) {
  const [expanded, setExpanded] = useState(false);

  // Empty state: no days at all (account too new or no wearable data yet)
  if (days.length === 0) {
    return (
      <Card style={{ padding: 0 }}>
        <View style={st.cardHeader}>
          <Text style={st.cardTitle} maxFontSizeMultiplier={1.2}>{title}</Text>
        </View>
        <View style={[st.cardBody, { alignItems: 'center', paddingVertical: 20 }]}>
          <Text style={{ fontSize: 13, color: colors.textFaint }} maxFontSizeMultiplier={1.2}>
            Tu primer día aparecerá aquí
          </Text>
        </View>
      </Card>
    );
  }

  // Compute summary: inGoal / daysWithData
  let inGoal = 0, withData = 0;
  for (const d of days) {
    const r = renderDay(d);
    if (r.statusColor === colors.textFaint) continue; // nodata/sin registro
    withData++;
    if (r.statusColor === colors.ok) inGoal++;
  }

  return (
    <Card style={{ padding: 0 }}>
      <Touchable style={st.cardHeader} onPress={() => setExpanded(v => !v)}>
        <Text style={st.cardTitle} maxFontSizeMultiplier={1.2}>{title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {withData > 0 && (
            <Text style={st.weekSummary} maxFontSizeMultiplier={1.2}>{inGoal}/{withData}</Text>
          )}
          <Svg width={14} height={14} viewBox="0 0 16 16">
            <Path d={expanded ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </View>
      </Touchable>
      {expanded && (
        <View style={st.cardBody}>
          {days.map((d, i) => {
            const dateObj = new Date(d.date + 'T12:00:00');
            const label = d.date === todayDate ? 'Hoy' : `${DAY_NAMES[dateObj.getDay()]} ${dateObj.getDate()}`;
            const isClosingRow = closingDate != null && d.date === closingDate;
            const r = renderDay(d);
            return (
              <View key={d.date} style={[st.dayRow, i < days.length - 1 && st.dayBorder]}>
                <Text style={[st.dayLabel, (r.statusColor === colors.textFaint || isClosingRow) && { color: colors.textFaint }]} maxFontSizeMultiplier={1.2}>{label}</Text>
                {isClosingRow ? (
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {/* Color = colors.textFaint: el mismo que toma la FECHA de esta fila mientras se
                        cierra (dayLabel se atenúa a textFaint en isClosingRow). Se integra en vez de
                        destacar en azul. Spinner igual. */}
                    <ActivityIndicator size="small" color={colors.textFaint} />
                    <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 12, color: colors.textFaint }} maxFontSizeMultiplier={1.2}>Cerrando el día…</Text>
                  </View>
                ) : (
                  <>
                    <Text style={st.dayVals} maxFontSizeMultiplier={1.2}>{r.value}</Text>
                    <View style={st.dayRight}>
                      {r.badge && <Text style={[st.dayBadge, { color: r.badgeColor || colors.textMuted }]} maxFontSizeMultiplier={1.2}>{r.badge}</Text>}
                      <Text style={[st.dayStatus, { color: r.statusColor }]} maxFontSizeMultiplier={1.2}>{r.status}</Text>
                    </View>
                  </>
                )}
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MONTH CARD (Tab Mensual — aggregate + week list with drill-down)
// ═══════════════════════════════════════════════════════════════════════════════

interface MonthCardProps {
  title: string;
  monthName: string;
  stats: MonthStats;
  pctColor: string;
  showBar: boolean;
  expandedWeek: string | null;
  onToggleWeek: (label: string) => void;
  weekRatioFn: (week: WeekSlice) => { inGoal: number; denom: number };
  renderDayDetail: (d: DayMetric) => DayRender;
  todayDate: string;
  /** Fine-grained breakdown (calories or macro). When present, renders the
   *  detailed segmented bar + breakdown line instead of the 3-way one. */
  fineBreakdown?: FineBreakdown;
  /** Fecha del día que se está cerrando: su fila de detalle muestra "Cerrando el día…".
   *  Solo Calorías la recibe (ver WeekCardProps). */
  closingDate?: string | null;
}

/** Discriminated breakdown passed to MonthCard for the detailed line. */
type FineBreakdown =
  | { kind: 'cal'; data: CalBreakdown }
  | { kind: 'macro'; data: MacroBreakdown };

/**
 * Renders the detailed segmented bar + breakdown line for a fine breakdown.
 * - Calories: en objetivo (ok) · por encima (warn) · bajo (warn) · muy bajo (alert)
 *   · gasto parcial (faint, its own line) · sin registro (faint).
 * - Protein: "por encima" is COMPLIANT → shown with the ok/positive treatment,
 *   grouped with "en objetivo", never as a failure.
 * - Carbs: "por encima" invalidates → shown as warn (out of goal).
 */
/** A breakdown category: count, its bar color, and its label. */
interface LegendItem { n: number; color: string; label: string; }

/**
 * Segmented bar + a color-dotted legend + an optional critical-alert line.
 *
 * Layout decision: 4 categories with dots + counts don't fit on one line at 280dp
 * (~405dp needed vs ~244dp available), and carbs overflowed too. Fix: the CRITICAL
 * state (déficit agresivo for calories, muy bajo for macros — same threshold,
 * flagged red on HOY) leaves the legend and becomes a separate ⚠ alert line below,
 * shown ONLY when its count > 0. The legend keeps the 3 non-critical categories with
 * their color dots and full names → fits one line. The critical bar tramo keeps its
 * red color unchanged; only its TEXT position moved.
 *
 * The dot before each label uses the EXACT color of its bar segment. Categories with
 * n===0 are dropped. Used by BOTH tabs (Mensual + Histórico) so reading is identical.
 *
 * @param items    non-critical categories for the inline legend (already n>0-filtered upstream is fine)
 * @param critical the critical category: its count, red color, and the alert phrase
 *                 (e.g. "en déficit agresivo" / "muy por debajo de proteína").
 */
interface CriticalAlert { n: number; color: string; phrase: string; }

function BreakdownBarAndLegend({ items, critical }: { items: LegendItem[]; critical: CriticalAlert }) {
  const shown = items.filter(it => it.n > 0);
  return (
    <>
      <View style={st.segBar}>
        {/* Bar still includes the critical tramo (red), in its zone order. */}
        {shown.map((it, i) => <View key={i} style={[st.segBarSlice, { flex: it.n, backgroundColor: it.color }]} />)}
        {critical.n > 0 && <View style={[st.segBarSlice, { flex: critical.n, backgroundColor: critical.color }]} />}
      </View>
      <View style={st.legendWrap}>
        {shown.map((it, i) => (
          <View key={i} style={st.legendItem}>
            <View style={[st.legendDot, { backgroundColor: it.color }]} />
            <Text style={st.legendText} maxFontSizeMultiplier={1.2}>{it.n} {it.label}</Text>
          </View>
        ))}
      </View>
      {critical.n > 0 && (
        <View style={st.critAlertRow}>
          <Svg width={14} height={14} viewBox="0 0 24 24">
            <Path d="M12 3 L22 20 L2 20 Z" fill="none" stroke={critical.color} strokeWidth={2} strokeLinejoin="round" />
            <Path d="M12 10 L12 15" stroke={critical.color} strokeWidth={2} strokeLinecap="round" />
            <Path d="M12 17.5 L12 17.6" stroke={critical.color} strokeWidth={2} strokeLinecap="round" />
          </Svg>
          <Text style={st.critAlertText} maxFontSizeMultiplier={1.2}>
            <Text style={st.critAlertNum}>{critical.n}</Text> {critical.n === 1 ? 'día' : 'días'} {critical.phrase}
          </Text>
        </View>
      )}
    </>
  );
}

function FineBreakdownView({ fb }: { fb: FineBreakdown }) {
  if (fb.kind === 'cal') {
    const b = fb.data;
    // ABSOLUTE zones (point 1): real classifier labels, not a translation to macro
    // categories. A surplus day reads "Superávit" even if the goal was deficit.
    // Colors communicate STATE, in 4 distinct tones:
    //   Déficit agresivo → alert (RED): distinct warning weight — the state the app
    //     flags on HOY (eating too little). Must NOT read as a generic "out of range".
    //   Superávit → burn (orange), Mantención → warn (amber), Déficit → ok (green).
    // "gasto parcial" and "sin registro" carry their own faint dot (same as their bar
    // tramo) so they read as categories of the same breakdown, not visual exceptions.
    // The % measures adherence to the goal (inGoal/denom), a separate reading. The
    // "tu objetivo: X" footnote was removed — the user knows their own goal.
    // Critical (below_range = "Déficit agresivo") leaves the legend → alert line.
    const items: LegendItem[] = [
      { n: b.zoneDeficit, color: colors.ok, label: 'Déficit' },
      { n: b.zoneManten, color: colors.warn, label: 'Mantención' },
      { n: b.zoneSuper, color: colors.burn, label: 'Superávit' },
      { n: b.partial, color: colors.textFaint, label: 'gasto parcial' },
      { n: b.noData, color: 'rgba(255,255,255,0.08)', label: 'sin registro' },
    ];
    return <BreakdownBarAndLegend items={items} critical={{ n: b.zoneAggressive, color: colors.alert, phrase: 'en déficit agresivo' }} />;
  }
  // Macro
  const b = fb.data;
  if (b.aboveIsCompliant) {
    // PROTEIN: "above" is compliant → merged into one "objetivo" (ok). Critical
    // (criticalLow = <50% of goal) leaves the legend → alert line. Does not change the
    // % (computeMacroBreakdown already counts inGoal+above as compliant).
    const enObjetivo = b.inGoal + b.above;
    const items: LegendItem[] = [
      { n: enObjetivo, color: colors.ok, label: 'objetivo' },
      { n: b.low, color: colors.warn, label: 'bajo' },
      { n: b.noData, color: 'rgba(255,255,255,0.08)', label: 'sin registro' },
    ];
    return <BreakdownBarAndLegend items={items} critical={{ n: b.criticalLow, color: colors.alert, phrase: 'muy por debajo de proteína' }} />;
  }
  // CARBS: "above" invalidates → stays a separate category. Critical (criticalLow)
  // leaves the legend → alert line.
  const items: LegendItem[] = [
    { n: b.inGoal, color: colors.ok, label: 'objetivo' },
    { n: b.above, color: colors.burn, label: 'por encima' },
    { n: b.low, color: colors.warn, label: 'bajo' },
    { n: b.noData, color: 'rgba(255,255,255,0.08)', label: 'sin registro' },
  ];
  return <BreakdownBarAndLegend items={items} critical={{ n: b.criticalLow, color: colors.alert, phrase: 'muy por debajo de carbohidratos' }} />;
}

function MonthCard({ title, monthName, stats, pctColor, showBar, expandedWeek, onToggleWeek, weekRatioFn, renderDayDetail, todayDate, fineBreakdown, closingDate }: MonthCardProps) {
  const [expanded, setExpanded] = useState(false);
  const { inGoal, outOfGoal, noData, total, denom, pct, weeks } = stats;

  // Empty state
  if (total === 0 || denom === 0) {
    return (
      <Card style={{ padding: 0 }}>
        <View style={st.cardHeader}>
          <Text style={st.cardTitle} maxFontSizeMultiplier={1.2}>{title}</Text>
        </View>
        <View style={[st.cardBody, { alignItems: 'center', paddingVertical: 20 }]}>
          <Text style={{ fontSize: 13, color: colors.textFaint }} maxFontSizeMultiplier={1.2}>
            {total === 0 ? 'Tu primer día cerrado aparecerá aquí' : `Aún sin días cerrados con ${title.toLowerCase()}`}
          </Text>
        </View>
      </Card>
    );
  }

  return (
    <Card style={{ padding: 0 }}>
      {/* Collapsible header: title + ratio + chevron */}
      <Touchable style={st.cardHeader} onPress={() => setExpanded(v => !v)}>
        <Text style={st.cardTitle} maxFontSizeMultiplier={1.2}>{title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={st.weekSummary} maxFontSizeMultiplier={1.2}>{inGoal}/{denom}</Text>
          <Svg width={14} height={14} viewBox="0 0 16 16">
            <Path d={expanded ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </View>
      </Touchable>

      {expanded && (
        <View style={st.monthBody}>
          {/* Month name */}
          <View style={st.monthSubHeader}>
            <Text style={st.monthName} maxFontSizeMultiplier={1.2}>{monthName}</Text>
          </View>

          {/* Percentage + count */}
          <View style={st.monthStatsRow}>
            <Text style={[st.monthPct, { color: pctColor }]} maxFontSizeMultiplier={1.2}>{pct} %</Text>
            <Text style={st.monthCount} maxFontSizeMultiplier={1.2}>  {inGoal} de {denom} días</Text>
          </View>

          {/* Detailed breakdown (fine) when provided; otherwise the legacy 3-way. */}
          {fineBreakdown ? (
            <FineBreakdownView fb={fineBreakdown} />
          ) : (
            <>
              {showBar && total > 0 && (
                <View style={st.segBar}>
                  {inGoal > 0 && <View style={[st.segBarSlice, { flex: inGoal, backgroundColor: colors.ok }]} />}
                  {outOfGoal > 0 && <View style={[st.segBarSlice, { flex: outOfGoal, backgroundColor: colors.warn }]} />}
                  {noData > 0 && <View style={[st.segBarSlice, { flex: noData, backgroundColor: 'rgba(255,255,255,0.08)' }]} />}
                </View>
              )}
              <Text style={st.monthBreakdown} maxFontSizeMultiplier={1.2}>
                {inGoal} en objetivo · {outOfGoal} fuera · {noData} sin registro
              </Text>
            </>
          )}

          {/* Separator */}
          <View style={st.monthSep} />

          {/* Week list */}
          {weeks.map((w, i) => {
            const { inGoal: wIn, denom: wDenom } = weekRatioFn(w);
            const isExpanded = expandedWeek === w.label;
            return (
              <View key={w.label}>
                <Touchable style={[st.weekRow, i < weeks.length - 1 && !isExpanded && st.dayBorder]} onPress={() => onToggleWeek(w.label)}>
                  <View style={st.weekLabelCol}>
                    <Text style={st.weekLabel} maxFontSizeMultiplier={1.2}>{w.label}</Text>
                    {w.isCurrent && <Text style={st.weekCurrent} maxFontSizeMultiplier={1.2}>en curso</Text>}
                  </View>
                  <View style={st.weekRightCol}>
                    <Text style={st.weekRatio} maxFontSizeMultiplier={1.2}>{wIn}/{wDenom}</Text>
                    <Text style={st.weekChevron} maxFontSizeMultiplier={1.2}>{isExpanded ? '‹' : '›'}</Text>
                  </View>
                </Touchable>
                {/* Drill-down: day rows */}
                {isExpanded && (
                  <View style={st.drillDown}>
                    {w.days.sort((a, b) => a.date.localeCompare(b.date)).map((d, di) => {
                      const dateObj = new Date(d.date + 'T12:00:00');
                      const dayLabel = d.date === todayDate ? 'Hoy' : `${DAY_NAMES[dateObj.getDay()]} ${dateObj.getDate()}`;
                      const isClosingRow = closingDate != null && d.date === closingDate;
                      const r = renderDayDetail(d);
                      return (
                        <View key={d.date} style={[st.dayRow, di < w.days.length - 1 && st.dayBorder]}>
                          <Text style={[st.dayLabel, (r.statusColor === colors.textFaint || isClosingRow) && { color: colors.textFaint }]} maxFontSizeMultiplier={1.2}>{dayLabel}</Text>
                          {isClosingRow ? (
                            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              {/* Color = colors.textFaint: el mismo que toma la fecha de esta fila al
                                  cerrarse (ver WeekCard). Integrado, no azul. */}
                              <ActivityIndicator size="small" color={colors.textFaint} />
                              <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 12, color: colors.textFaint }} maxFontSizeMultiplier={1.2}>Cerrando el día…</Text>
                            </View>
                          ) : (
                            <>
                              <Text style={st.dayVals} maxFontSizeMultiplier={1.2}>{r.value}</Text>
                              <View style={st.dayRight}>
                                {r.badge && <Text style={[st.dayBadge, { color: r.badgeColor || colors.textMuted }]} maxFontSizeMultiplier={1.2}>{r.badge}</Text>}
                                <Text style={[st.dayStatus, { color: r.statusColor }]} maxFontSizeMultiplier={1.2}>{r.status}</Text>
                              </View>
                            </>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// HISTORY MONTH CARD (Histórico tab)
// ═══════════════════════════════════════════════════════════════════════════════

/** One metric row inside the expanded history card: title + % + count + simple bar. */
interface HistMetricRow {
  title: string;
  stats: MonthStats;          // inGoal / denom / pct — SAME source as Mensual (computeMonthStats)
  pctColor: string;
  // fineBreakdown opcional: en modo objetivo la fila Calorías NO lo lleva (barra de zonas por gasto
  // no aplica); sin él se muestra solo el % + "N de M días" (de stats, correcto). (A) build 98.
  fineBreakdown?: FineBreakdown; // fine bar + legend, same component Mensual uses
}

interface HistoryMonthCardProps {
  label: string;            // "SEPTIEMBRE 2026"
  isPartial: boolean;
  rows: HistMetricRow[];    // cal / prot / carb (carb/prot omitted upstream when goal is 0)
}

/**
 * Collapsed-by-month view for the Histórico tab. A single accordion at the MONTH
 * level (not per metric). Expanded → ONE card with a row per metric that renders
 * the SAME format as the Mensual tab: big % + "N de M días" + the fine segmented
 * bar with color-dotted legend (FineBreakdownView). So switching tabs never means
 * relearning the reading. The "mes parcial" tag sits in the collapsed header.
 *
 * INVARIANT: the % and count come from stats (computeMonthStats — the SAME source
 * Mensual uses), NOT from the fineBreakdown's internal pct. A given month shows the
 * same number in both tabs. See the test "Histórico % equals Mensual %".
 */
function HistoryMonthCard({ label, isPartial, rows }: HistoryMonthCardProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Card style={{ padding: 0, marginBottom: 8 }}>
      <Touchable style={st.cardHeader} onPress={() => setExpanded(v => !v)}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
          <Text style={st.histMonthLabel} maxFontSizeMultiplier={1.2}>{label}</Text>
          {isPartial && <Text style={st.histPartialTag} maxFontSizeMultiplier={1.2}>mes parcial</Text>}
        </View>
        <Svg width={14} height={14} viewBox="0 0 16 16">
          <Path d={expanded ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Touchable>

      {expanded && (
        <View style={st.monthBody}>
          {rows.map((r, i) => (
            <View key={r.title} style={i < rows.length - 1 ? { marginBottom: 18 } : undefined}>
              {/* Metric title */}
              <Text style={[st.cardTitle, { marginBottom: 6 }]} maxFontSizeMultiplier={1.2}>{r.title}</Text>
              {/* Big % + "N de M días" — SAME layout as Mensual. From stats (invariant). */}
              <View style={st.monthStatsRow}>
                <Text style={[st.monthPct, { color: r.pctColor }]} maxFontSizeMultiplier={1.2}>{r.stats.pct} %</Text>
                <Text style={st.monthCount} maxFontSizeMultiplier={1.2}>  {r.stats.inGoal} de {r.stats.denom} días</Text>
              </View>
              {/* Fine bar + color-dotted legend — SAME component as Mensual. Ausente en modo
                  objetivo para Calorías (fineBreakdown undefined). */}
              {r.fineBreakdown && <FineBreakdownView fb={r.fineBreakdown} />}
            </View>
          ))}
        </View>
      )}
    </Card>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// NO GOAL CARD
// ═══════════════════════════════════════════════════════════════════════════════

function NoGoalCard({ title, onOpenConfig }: { title: string; onOpenConfig: () => void }) {
  return (
    <Card style={{ padding: 0 }}>
      <Touchable style={st.cardHeader} onPress={onOpenConfig}>
        <View>
          <Text style={st.cardTitle} maxFontSizeMultiplier={1.2}>{title}</Text>
          <Text style={[st.cardSubtitle, { color: colors.textFaint }]} maxFontSizeMultiplier={1.2}>SIN OBJETIVO DEFINIDO</Text>
        </View>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }} maxFontSizeMultiplier={1.2}>Definir →</Text>
      </Touchable>
    </Card>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPOSICIÓN TAB (preserved from old code)
// ═══════════════════════════════════════════════════════════════════════════════

function ComposicionTab({ onOpenConfig }: { onOpenConfig?: () => void }) {
  const { user } = useAuth();
  const [reports, setReports] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fDate, setFDate] = useState('');
  const [fPeso, setFPeso] = useState('');
  const [fGrasa, setFGrasa] = useState('');
  const [fMusc, setFMusc] = useState('');
  const [fEsq, setFEsq] = useState('');
  const [fAgua, setFAgua] = useState('');
  const [fProt, setFProt] = useState('');

  useEffect(() => {
    if (!user) return;
    supabase
      .from('body_composition')
      .select('id, date, weight, fat_pct, muscle_kg, skeletal_kg, water_pct, protein_kg')
      .eq('user_id', user.id)
      .order('date', { ascending: false })
      .limit(10)
      .then(({ data }) => { if (data) setReports(data); setLoading(false); });
  }, [user?.id]);

  const openNew = () => {
    const today = new Date();
    const offset = today.getTimezoneOffset();
    const local = new Date(today.getTime() - offset * 60 * 1000);
    setEditingId(null);
    setFDate(local.toISOString().split('T')[0]);
    setFPeso(''); setFGrasa(''); setFMusc(''); setFEsq(''); setFAgua(''); setFProt('');
    setShowForm(true);
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setFDate(r.date || '');
    setFPeso(String(r.weight ?? '')); setFGrasa(String(r.fat_pct ?? ''));
    setFMusc(String(r.muscle_kg ?? '')); setFEsq(String(r.skeletal_kg ?? ''));
    setFAgua(String(r.water_pct ?? '')); setFProt(String(r.protein_kg ?? ''));
    setShowForm(true);
  };

  const saveReport = async () => {
    if (!fDate.trim() || !fPeso.trim() || !user) return;
    const payload = {
      user_id: user.id, date: fDate,
      weight: parseFloat(fPeso.replace(',', '.')) || null,
      fat_pct: parseFloat(fGrasa.replace(',', '.')) || null,
      muscle_kg: parseFloat(fMusc.replace(',', '.')) || null,
      skeletal_kg: parseFloat(fEsq.replace(',', '.')) || null,
      water_pct: parseFloat(fAgua.replace(',', '.')) || null,
      protein_kg: parseFloat(fProt.replace(',', '.')) || null,
    };
    if (editingId) {
      await supabase.from('body_composition').update(payload).eq('id', editingId);
      setReports(prev => prev.map(r => r.id === editingId ? { ...r, ...payload } : r));
    } else {
      const { data } = await supabase.from('body_composition').insert(payload).select('id').single();
      if (data) setReports(prev => [{ ...payload, id: data.id }, ...prev].sort((a, b) => b.date.localeCompare(a.date)));
    }
    setShowForm(false);
  };

  if (loading) return <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} />;

  if (showForm) {
    return (
      // KAV so the lower fields (Músculo/Proteína/Agua/Guardar) rise above the keyboard.
      // iOS 'padding' (KAV pads the scroll by the keyboard height → the Guardar button
      // rises), Android 'height'. Same pattern as NutriPatientDetail.
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 16, paddingBottom: 120 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Touchable onPress={() => setShowForm(false)}><Text style={{ fontSize: 15, color: colors.brand, fontWeight: '600' }}>‹</Text></Touchable>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{editingId ? 'Editar medición' : 'Nueva medición'}</Text>
          {editingId ? <Touchable onPress={async () => { if (!user) return; await supabase.from('body_composition').delete().eq('id', editingId); setReports(prev => prev.filter(r => r.id !== editingId)); setShowForm(false); }}><Text style={{ fontSize: 13, color: colors.textMuted }}>Eliminar</Text></Touchable> : <View style={{ width: 60 }} />}
        </View>
        <View><Text style={ct.heroLabel}>FECHA</Text><TextInput style={ct.formInput} value={fDate} onChangeText={(v) => {
          const clean = v.replace(/[^0-9]/g, '');
          if (clean.length <= 4) setFDate(clean);
          else if (clean.length <= 6) setFDate(clean.slice(0, 4) + '-' + clean.slice(4));
          else setFDate(clean.slice(0, 4) + '-' + clean.slice(4, 6) + '-' + clean.slice(6, 8));
        }} placeholder={new Date().toISOString().split('T')[0]} placeholderTextColor={colors.textFaint} keyboardType="numeric" maxLength={10} /></View>
        <Text style={ct.heroLabel}>VALORES · kg</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Peso</Text><TextInput style={ct.formInput} value={fPeso} onChangeText={setFPeso} keyboardType="decimal-pad" placeholder="73.5" placeholderTextColor={colors.textFaint} /></View>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Grasa</Text><TextInput style={ct.formInput} value={fGrasa} onChangeText={setFGrasa} keyboardType="decimal-pad" placeholder="16.2" placeholderTextColor={colors.textFaint} /></View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Músculo</Text><TextInput style={ct.formInput} value={fMusc} onChangeText={setFMusc} keyboardType="decimal-pad" placeholder="52.8" placeholderTextColor={colors.textFaint} /></View>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Músculo esquelético</Text><TextInput style={ct.formInput} value={fEsq} onChangeText={setFEsq} keyboardType="decimal-pad" placeholder="3.8" placeholderTextColor={colors.textFaint} /></View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Proteína</Text><TextInput style={ct.formInput} value={fProt} onChangeText={setFProt} keyboardType="decimal-pad" placeholder="11.3" placeholderTextColor={colors.textFaint} /></View>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Agua</Text><TextInput style={ct.formInput} value={fAgua} onChangeText={setFAgua} keyboardType="decimal-pad" placeholder="41.5" placeholderTextColor={colors.textFaint} /></View>
        </View>
        <Touchable style={ct.primaryBtn} onPress={saveReport}><Text style={ct.primaryBtnText}>{editingId ? 'Guardar cambios' : 'Guardar medición'}</Text></Touchable>
      </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  const latest = reports[0];
  const prev = reports[1];

  const delta = (curr: number | null, prv: number | null): { arrow: string; text: string } => {
    if (!curr || !prv || prv === 0) return { arrow: '–', text: '' };
    const diff = curr - prv;
    const pct = Math.abs((diff / prv) * 100).toFixed(1);
    if (Math.abs(diff) < 0.05) return { arrow: '–', text: '' };
    return { arrow: diff < 0 ? '▼' : '▲', text: `${Math.abs(diff).toFixed(1)} kg · ${pct}%` };
  };

  const fatD = delta(latest?.fat_pct, prev?.fat_pct);
  const muscD = delta(latest?.muscle_kg, prev?.muscle_kg);

  return (
    <View style={{ gap: 14 }}>
      <View>
        <Touchable style={ct.primaryBtn} onPress={openNew}>
          <Text style={ct.primaryBtnIcon}>+</Text>
          <Text style={ct.primaryBtnText}>Nueva medición</Text>
        </Touchable>
        {latest && <Text style={ct.lastDate}>Última · {latest.date}</Text>}
      </View>

      {latest && (
        <Card style={ct.heroCard}>
          <View style={ct.heroHeader}>
            <Text style={ct.heroLabel}>GRASA</Text>
            {fatD.text ? <Text style={ct.heroTrend}>{fatD.arrow} {fatD.text}</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={ct.heroNum}>{latest.fat_pct ?? '—'}<Text style={ct.heroUnit}> kg</Text></Text>
            {reports.length >= 2 && (() => {
              const vals = reports.slice(0, 6).map(r => r.fat_pct ?? 0).reverse();
              const min = Math.min(...vals); const max = Math.max(...vals);
              const range = max - min || 1;
              const w = 120; const h = 36;
              const path = vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / (vals.length - 1)) * w},${h - ((v - min) / range) * h}`).join(' ');
              return <Svg width={w} height={h}><Path d={path} fill="none" stroke={colors.textPrimary} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
            })()}
          </View>
        </Card>
      )}

      {latest && (
        <Card style={ct.heroCard}>
          <View style={ct.heroHeader}>
            <Text style={ct.heroLabel}>MÚSCULO</Text>
            {muscD.text ? <Text style={ct.heroTrend}>{muscD.arrow} {muscD.text}</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={ct.heroNum}>{latest.muscle_kg ?? '—'}<Text style={ct.heroUnit}> kg</Text></Text>
            {reports.length >= 2 && (() => {
              const vals = reports.slice(0, 6).map(r => r.muscle_kg ?? 0).reverse();
              const min = Math.min(...vals); const max = Math.max(...vals);
              const range = max - min || 1;
              const w = 120; const h = 36;
              const path = vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / (vals.length - 1)) * w},${h - ((v - min) / range) * h}`).join(' ');
              return <Svg width={w} height={h}><Path d={path} fill="none" stroke={colors.textPrimary} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
            })()}
          </View>
        </Card>
      )}

      {latest && (
        <Card style={ct.stripCard}>
          <View style={ct.stripRow}>
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.weight ?? '—'}</Text><Text style={ct.stripLabel}>PESO kg</Text></View>
            <View style={ct.stripSep} />
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.skeletal_kg ?? '—'}</Text><Text style={ct.stripLabel}>MÚSC. ESQ. kg</Text></View>
            <View style={ct.stripSep} />
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.protein_kg ?? '—'}</Text><Text style={ct.stripLabel}>PROTEÍNA kg</Text></View>
            <View style={ct.stripSep} />
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.water_pct ?? '—'}</Text><Text style={ct.stripLabel}>AGUA kg</Text></View>
          </View>
        </Card>
      )}

      {reports.length > 0 && (
        <>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.textPrimary }}>Historial de mediciones</Text>
          <Card style={{ padding: 2, paddingHorizontal: 18 }}>
            <View style={ct.histHeader}>
              <Text style={[ct.histCol, { flex: 1, textAlign: 'left' }]}>FECHA</Text>
              <Text style={ct.histCol}>PESO</Text>
              <Text style={ct.histCol}>GRASA</Text>
              <Text style={ct.histCol}>MÚSC</Text>
              <View style={{ width: 20 }} />
            </View>
            {reports.map((r, i) => (
              <Touchable key={r.id} onPress={() => openEdit(r)} style={[ct.histRow, i < reports.length - 1 && { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' }]}>
                <Text style={[ct.histDate, { flex: 1 }]}>{r.date}</Text>
                <Text style={ct.histVal}>{r.weight ?? '—'}</Text>
                <Text style={ct.histValSec}>{r.fat_pct ?? '—'}</Text>
                <Text style={ct.histValSec}>{r.muscle_kg ?? '—'}</Text>
                <Text style={{ width: 20, textAlign: 'right', fontSize: 14, color: colors.textFaint }}>›</Text>
              </Touchable>
            ))}
          </Card>
        </>
      )}

      {!latest && (
        <View style={{ alignItems: 'center', paddingVertical: 40 }}>
          <Text style={{ fontSize: 15, color: colors.textMuted }}>Sin mediciones aún</Text>
          <Text style={{ fontSize: 13, color: colors.textFaint, marginTop: 6 }}>Toca "Nueva medición" para registrar tu primera</Text>
        </View>
      )}
    </View>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// STYLES
// ═══════════════════════════════════════════════════════════════════════════════

const ct = StyleSheet.create({
  primaryBtn: { height: 52, backgroundColor: colors.brand, borderRadius: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 } },
  primaryBtnIcon: { fontSize: 21, fontWeight: '300', color: colors.white, lineHeight: 22 },
  primaryBtnText: { fontSize: 16, fontWeight: '700', color: colors.white },
  lastDate: { textAlign: 'center', fontSize: 12, color: colors.textMuted, marginTop: 9 },

  heroCard: { padding: 16, paddingHorizontal: 18 },
  heroHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  heroLabel: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  heroTrend: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  heroNum: { fontSize: 34, color: colors.textPrimary, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  heroUnit: { fontSize: 15, fontWeight: '400', color: colors.textMuted },

  stripCard: { padding: 15, paddingHorizontal: 10 },
  stripRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  stripItem: { flex: 1, alignItems: 'center' },
  stripSep: { width: 1, height: 30, backgroundColor: 'rgba(255,255,255,0.06)' },
  stripNum: { fontSize: 18, color: colors.textPrimary, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  stripLabel: { fontSize: 9, letterSpacing: 0.4, color: colors.textFaint, marginTop: 5, fontFamily: 'JetBrains Mono', fontWeight: '700' },

  histHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' },
  histCol: { width: 54, textAlign: 'right', fontSize: 10, letterSpacing: 0.6, color: colors.textFaint },
  histRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  histDate: { fontSize: 14, fontWeight: '500', color: colors.textPrimary },
  histVal: { width: 54, textAlign: 'right', fontSize: 13, color: colors.textPrimary, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  histValSec: { width: 54, textAlign: 'right', fontSize: 13, color: colors.textSecondary, fontFamily: 'JetBrains Mono', fontWeight: '400' },

  formInput: { backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, color: colors.textPrimary, fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700', padding: 14, height: 52 },
  miniLbl: { fontSize: 11, color: colors.textMuted, marginBottom: 5 },
});

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: space.md, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 10 },
  headerTitle: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, letterSpacing: -0.4 },
  cfgBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  cfgIcon: { width: 16, height: 16, borderRadius: 999, borderWidth: 2, borderColor: colors.textMuted },

  // Tabs (Semana / Mensual)
  tabRow: { flexDirection: 'row', gap: 6 },
  tabPill: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border },
  tabActive: { borderColor: colors.brand },
  tabText: { fontSize: 12, fontFamily: 'JetBrains Mono', fontWeight: '700', color: colors.textMuted },
  tabTextActive: { color: colors.textPrimary },

  // Card structure
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, paddingHorizontal: 18 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  cardSubtitle: { fontSize: 10, letterSpacing: 0.8, marginTop: 3, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase' },
  cardBody: { paddingHorizontal: 18, paddingBottom: 10, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' },

  // Day rows (Week tab detail)
  dayRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  dayBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  dayLabel: { width: 64, fontSize: 13, fontWeight: '500', color: colors.textPrimary, flexShrink: 0 },
  dayVals: { flex: 1, fontSize: 12, color: colors.textMuted, fontFamily: 'JetBrains Mono', fontWeight: '400' },
  dayRight: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  dayBadge: { fontSize: 13, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  dayStatus: { fontSize: 11, fontWeight: '500' },

  // Monthly card
  monthHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, paddingHorizontal: 18 },
  monthSubHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  monthName: { fontSize: 14, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: 0.6, color: colors.textPrimary },
  histMonthLabel: { fontSize: 11, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase' },
  histPartialTag: { fontSize: 10, fontFamily: 'Inter', color: colors.warn, backgroundColor: 'rgba(245,165,36,0.10)', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  // Breakdown legend: color dot + label. Dot color === bar segment color.
  // 3 non-critical items → fits one line at 280dp (critical moved to the alert row).
  legendWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', marginRight: 10, marginBottom: 2 },
  legendDot: { width: 8, height: 8, borderRadius: 4, marginRight: 5 },
  legendText: { fontSize: 12, color: colors.textMuted, fontFamily: 'Inter' },
  // Critical-state alert line (only rendered when count > 0).
  critAlertRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 7 },
  critAlertText: { fontSize: 12, color: colors.textMuted, fontFamily: 'Inter', flexShrink: 1 },
  critAlertNum: { fontFamily: 'JetBrains Mono', fontWeight: '700', color: colors.textPrimary },
  monthBody: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 14, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' },
  monthStatsRow: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 8 },
  monthPct: { fontSize: 28, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  monthCount: { fontSize: 13, color: colors.textMuted },

  // Segmented bar
  segBar: { flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', marginBottom: 10 },
  segBarSlice: { height: '100%' },

  monthBreakdown: { fontSize: 12, color: colors.textMuted, marginBottom: 12 },
  monthSep: { height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginBottom: 8 },

  // Week rows in monthly view
  weekRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12 },
  weekLabelCol: { flex: 1 },
  weekLabel: { fontSize: 13, fontWeight: '500', color: colors.textSecondary },
  weekCurrent: { fontSize: 10, color: colors.textFaint, marginTop: 2 },
  weekRightCol: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  weekRatio: { fontSize: 13, fontFamily: 'JetBrains Mono', fontWeight: '500', color: colors.textMuted },
  weekChevron: { fontSize: 14, color: colors.textFaint },
  weekSummary: { fontSize: 15, fontFamily: 'JetBrains Mono', fontWeight: '700', color: colors.textMuted },

  // Drill-down (expanded week)
  drillDown: { paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: 'rgba(255,255,255,0.04)', marginLeft: 4, marginBottom: 8 },
});
