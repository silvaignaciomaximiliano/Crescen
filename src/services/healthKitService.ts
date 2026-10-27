/**
 * Apple HealthKit Service — read-only integration.
 * Uses @kingstinct/react-native-healthkit (Nitro, New Architecture compatible).
 * Only runs on iOS; all calls are no-ops on other platforms.
 *
 * IMPORTANT: This library uses Nitro modules. Query parameters must follow
 * the official interface: { filter: { date: { startDate, endDate } }, limit }
 * The legacy `from`/`to` shorthand is NOT supported in this version.
 */
import { Platform } from 'react-native';
import { reportEvent, crumb } from '../lib/sentryReport';
import type { AppleEnergySourceInfo } from './healthConnectService';

export type Sample = { value: number; startDate: string; endDate: string };
export type SleepSample = { value: string; startDate: string; endDate: string };

export const METRIC_IDS = ['hr', 'hrv', 'sleep', 'active', 'basal', 'spo2'] as const;
export type MetricId = typeof METRIC_IDS[number];

// Lazy-load to avoid issues on web/android
let _hk: typeof import('@kingstinct/react-native-healthkit') | null = null;

function getHK() {
  if (Platform.OS !== 'ios') return null;
  if (_hk) return _hk;
  try {
    _hk = require('@kingstinct/react-native-healthkit');
    return _hk;
  } catch (e) {
    console.warn('[HealthKit] not available:', e);
    return null;
  }
}

export async function initHealthKit(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  const hk = getHK();
  if (!hk) return false;
  try {
    return hk.isHealthDataAvailable();
  } catch {
    return false;
  }
}

export async function requestAuthorization(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  const hk = getHK();
  if (!hk) return false;
  try {
    const result = await hk.requestAuthorization({
      toRead: [
        'HKCategoryTypeIdentifierSleepAnalysis',
        'HKQuantityTypeIdentifierActiveEnergyBurned',
        'HKQuantityTypeIdentifierBasalEnergyBurned',
      ],
      toShare: [],
    });
    return result;
  } catch (e) {
    console.warn('[HealthKit] requestAuthorization error:', e);
    return false;
  }
}

// ─── Quantity Samples (HR, HRV, SpO2) ────────────────────────────────────────

export async function getHeartRate(start: Date, end: Date): Promise<Sample[]> {
  if (Platform.OS !== 'ios') return [];
  const hk = getHK();
  if (!hk) return [];
  try {
    const samples = await hk.queryQuantitySamples('HKQuantityTypeIdentifierHeartRate', {
      filter: { date: { startDate: start, endDate: end } },
      limit: 100,
      ascending: false,
      unit: 'count/min',
    });
    const result = (samples || []).map((s: any) => ({
      value: s.quantity, startDate: s.startDate, endDate: s.endDate,
    }));
    crumb('sync', `[HealthKit] heartRate: ${result.length} samples`, {
      start: start.toISOString(), end: end.toISOString(), count: result.length,
      firstValue: result[0]?.value,
    });
    return result;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HEALTH WARN] getHeartRate failed',
      provider: 'apple', outcome: 'failed',
      fingerprint: ['healthkit-hr-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    return [];
  }
}

export async function getHRV(start: Date, end: Date): Promise<Sample[]> {
  if (Platform.OS !== 'ios') return [];
  const hk = getHK();
  if (!hk) return [];
  try {
    const samples = await hk.queryQuantitySamples('HKQuantityTypeIdentifierHeartRateVariabilitySDNN', {
      filter: { date: { startDate: start, endDate: end } },
      limit: 50,
      ascending: false,
      unit: 'ms',
    });
    const result = (samples || []).map((s: any) => ({
      value: s.quantity, startDate: s.startDate, endDate: s.endDate,
    }));
    crumb('sync', `[HealthKit] HRV: ${result.length} samples`, {
      start: start.toISOString(), end: end.toISOString(), count: result.length,
      firstValue: result[0]?.value,
    });
    return result;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HEALTH WARN] getHRV failed',
      provider: 'apple', outcome: 'failed',
      fingerprint: ['healthkit-hrv-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    return [];
  }
}

export async function getSpO2(start: Date, end: Date): Promise<Sample[]> {
  if (Platform.OS !== 'ios') return [];
  const hk = getHK();
  if (!hk) return [];
  try {
    const samples = await hk.queryQuantitySamples('HKQuantityTypeIdentifierOxygenSaturation', {
      filter: { date: { startDate: start, endDate: end } },
      limit: 50,
      ascending: false,
      unit: '%',
    });
    const result = (samples || []).map((s: any) => ({
      value: s.quantity * 100, startDate: s.startDate, endDate: s.endDate,
    }));
    crumb('sync', `[HealthKit] SpO2: ${result.length} samples`, {
      start: start.toISOString(), end: end.toISOString(), count: result.length,
      firstValue: result[0]?.value,
    });
    return result;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HEALTH WARN] getSpO2 failed',
      provider: 'apple', outcome: 'failed',
      fingerprint: ['healthkit-spo2-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    return [];
  }
}

// ─── Category Samples (Sleep) ────────────────────────────────────────────────

export async function getSleep(start: Date, end: Date): Promise<SleepSample[]> {
  if (Platform.OS !== 'ios') return [];
  const hk = getHK();
  if (!hk) return [];
  try {
    const samples = await hk.queryCategorySamples('HKCategoryTypeIdentifierSleepAnalysis', {
      filter: { date: { startDate: start, endDate: end } },
      limit: -1, // all samples in range
    });
    const result = (samples || []).map((s: any) => ({
      value: String(s.value), startDate: s.startDate, endDate: s.endDate,
    }));
    crumb('sync', `[HealthKit] sleep: ${result.length} samples`, {
      start: start.toISOString(), end: end.toISOString(), count: result.length,
      firstValue: result[0]?.value,
    });
    return result;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HEALTH WARN] getSleep failed',
      provider: 'apple', outcome: 'failed',
      fingerprint: ['healthkit-sleep-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    return [];
  }
}

// ─── Statistics (Calories) — uses cumulativeSum for deduplication ─────────────

/**
 * Get total active calories burned in the date range using HealthKit statistics.
 *
 * ─── WHY queryStatisticsForQuantity AND NOT queryQuantitySamples ──────────
 * HKStatisticsQuery with cumulativeSum DEDUPLICATES across sources automatically.
 * It respects the priority order the user configures in Settings → Health → Data
 * Sources, and discards overlapping calories from lower-priority apps.
 *
 * If we used HKSampleQuery instead, we'd get ALL samples from ALL apps
 * (Apple Watch, Garmin Connect, any third-party) and summing them would
 * INFLATE the total — the same bug we confirmed in Health Connect on Android.
 *
 * DO NOT migrate to queryQuantitySamples (raw samples) or add a manual source
 * filter. The statistics API already handles deduplication correctly, and
 * filtering manually would be redundant and could exclude valid data from
 * the user's preferred source.
 *
 * This is the OPPOSITE strategy from Android Health Connect, where readRecords
 * does NOT deduplicate and we MUST apply dataOriginFilter manually. The
 * difference exists because HealthKit's statistics layer deduplicates;
 * Health Connect's does not (not even aggregate() for TotalCaloriesBurned).
 * ─────────────────────────────────────────────────────────────────────────
 */
export async function getActiveCalories(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'ios') return 0;
  const hk = getHK();
  if (!hk) return 0;
  try {
    const result = await hk.queryStatisticsForQuantity(
      'HKQuantityTypeIdentifierActiveEnergyBurned',
      ['cumulativeSum'],
      { filter: { date: { startDate: start, endDate: end } }, unit: 'kcal' },
    );
    const kcal = result?.sumQuantity?.quantity ?? 0;

    // Instrumentation: report to Sentry for diagnosis
    crumb('sync', `[HealthKit] activeCalories: ${Math.round(kcal)} kcal`, {
      start: start.toISOString(),
      end: end.toISOString(),
      raw: kcal,
      unit: result?.sumQuantity?.unit,
    });

    return Math.round(kcal);
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HEALTH WARN] getActiveCalories failed',
      provider: 'apple', outcome: 'failed',
      fingerprint: ['healthkit-active-calories-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    return 0;
  }
}

/**
 * Get total basal calories burned in the date range using HealthKit statistics.
 * Uses cumulativeSum — see getActiveCalories doc for why this is critical.
 */
export async function getBasalCalories(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'ios') return 0;
  const hk = getHK();
  if (!hk) return 0;
  try {
    const result = await hk.queryStatisticsForQuantity(
      'HKQuantityTypeIdentifierBasalEnergyBurned',
      ['cumulativeSum'],
      { filter: { date: { startDate: start, endDate: end } }, unit: 'kcal' },
    );
    const kcal = result?.sumQuantity?.quantity ?? 0;

    crumb('sync', `[HealthKit] basalCalories: ${Math.round(kcal)} kcal`, {
      start: start.toISOString(),
      end: end.toISOString(),
      raw: kcal,
      unit: result?.sumQuantity?.unit,
    });

    return Math.round(kcal);
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HEALTH WARN] getBasalCalories failed',
      provider: 'apple', outcome: 'failed',
      fingerprint: ['healthkit-basal-calories-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    return 0;
  }
}

/**
 * SOLO DIAGNÓSTICO (prueba Garmin vía Apple Salud) — lee las MUESTRAS crudas de energía activa y
 * en reposo del día y las agrupa por FUENTE (sourceRevision.source.name) y por tipo (active/basal):
 * cantidad de muestras, suma de kcal, y start/end de la última muestra de cada fuente+tipo.
 *
 * NO alimenta el balance: el balance usa queryStatisticsForQuantity (cumulativeSum, deduplicado por
 * la prioridad de Salud) en getActive/BasalCalories — esto es una lectura APARTE, best-effort, que
 * NUNCA lanza (si falla → {}). Equivalente iOS de readDeviceByOrigin de Android.
 *
 * Confirmado en @kingstinct/react-native-healthkit v14: cada QuantitySample expone
 * sourceRevision.source.name y .bundleIdentifier (BaseSample → BaseObject.sourceRevision; SourceProxy
 * tiene name/bundleIdentifier, con toJSON()). HealthKit NO expone un "lastModifiedTime" como HC; el
 * proxy de "cuándo" es el endDate de la muestra + la fuente. Objetivo: ver si Garmin escribe muchas
 * muestras intradía (hora real) o un bloque diario, y si al sincronizar tarde caen en el día correcto.
 */
export async function readEnergySourcesDiagnostic(start: Date, end: Date): Promise<Record<string, AppleEnergySourceInfo>> {
  const out: Record<string, AppleEnergySourceInfo> = {};
  if (Platform.OS !== 'ios') return out;
  const hk = getHK();
  if (!hk) return out;

  const resolveSource = (s: any): { name: string; bundleId?: string } => {
    const src = s?.sourceRevision?.source;
    if (!src) return { name: 'unknown' };
    // SourceProxy es un HybridObject; name/bundleIdentifier son accesibles directo, y hay toJSON().
    const name = src.name ?? src.toJSON?.()?.name ?? 'unknown';
    const bundleId = src.bundleIdentifier ?? src.toJSON?.()?.bundleIdentifier ?? undefined;
    return { name: name || 'unknown', bundleId };
  };

  const ingest = (kind: 'active' | 'basal', samples: any[]) => {
    for (const s of samples) {
      const { name, bundleId } = resolveSource(s);
      const kcal = Math.round(s?.quantity || 0);
      const startIso = s?.startDate ? new Date(s.startDate).toISOString() : undefined;
      const endIso = s?.endDate ? new Date(s.endDate).toISOString() : undefined;
      const entry = (out[name] ??= { bundleId });
      if (!entry.bundleId && bundleId) entry.bundleId = bundleId;
      const bucket = (entry[kind] ??= { sampleCount: 0, kcal: 0 });
      bucket.sampleCount += 1;
      bucket.kcal += kcal;
      // "Última muestra" = la de mayor endDate (la más reciente del día).
      if (endIso && (!bucket.lastSampleEnd || endIso > bucket.lastSampleEnd)) {
        bucket.lastSampleEnd = endIso;
        bucket.lastSampleStart = startIso;
      }
    }
  };

  try {
    const [active, basal] = await Promise.all([
      hk.queryQuantitySamples('HKQuantityTypeIdentifierActiveEnergyBurned', {
        filter: { date: { startDate: start, endDate: end } }, limit: -1, unit: 'kcal',
      }).catch(() => []),
      hk.queryQuantitySamples('HKQuantityTypeIdentifierBasalEnergyBurned', {
        filter: { date: { startDate: start, endDate: end } }, limit: -1, unit: 'kcal',
      }).catch(() => []),
    ]);
    ingest('active', (active as any[]) || []);
    ingest('basal', (basal as any[]) || []);
  } catch {
    // Diagnóstico best-effort: cualquier fallo → mapa vacío, sin afectar el read principal.
  }
  return out;
}
