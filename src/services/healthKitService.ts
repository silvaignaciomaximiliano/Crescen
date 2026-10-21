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
    const raw = samples || [];
    // DIAGNOSTIC (sleep-not-appearing): report the RAW shape of s.value before we stringify it.
    // Hypothesis: @kingstinct v14 returns the category value as an enum NUMBER (0=inBed,
    // 1=asleep, 3=core, 4=deep, 5=REM), so the old string filter ("ASLEEP"/"INBED") never
    // matched → all sleep discarded. This tells us the real typeof + first raw values from the
    // tester's device, without converting. Remove once confirmed.
    reportEvent({
      flow: 'sync', level: 'info',
      title: '[HEALTH DIAG] getSleep raw values',
      provider: 'apple', outcome: 'ok',
      fingerprint: ['healthkit-sleep-raw-diag'],
      extra: {
        count: raw.length,
        valueType: raw[0] !== undefined ? typeof raw[0].value : 'no-samples',
        rawValues: raw.slice(0, 3).map((s: any) => ({ value: s.value, type: typeof s.value })),
        start: start.toISOString(), end: end.toISOString(),
      },
    });
    const result = raw.map((s: any) => ({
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
