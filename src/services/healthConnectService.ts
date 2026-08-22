/**
 * Health Connect Service — Android integration.
 * Wraps react-native-health-connect for Crescen.
 * Only runs on Android; all calls are no-ops on other platforms.
 *
 * IMPORTANT: Errors are NOT silenced. Functions return null on failure
 * and report to Sentry. A null return means "query failed", distinct from
 * 0 which means "query succeeded, no calories burned".
 */
import { Platform } from 'react-native';
import { reportEvent, crumb } from '../lib/sentryReport';

let HealthConnect: any = null;

function getHC() {
  if (Platform.OS !== 'android') return null;
  if (HealthConnect) return HealthConnect;
  try {
    HealthConnect = require('react-native-health-connect');
    return HealthConnect;
  } catch { return null; }
}

/**
 * Initialize Health Connect SDK. Returns true if available.
 */
export async function initHealthConnect(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const HC = getHC();
  if (!HC) return false;
  try {
    const available = await HC.initialize();
    return available;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] initialize failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-init-error'],
      extra: { error: (e as any)?.message },
    });
    return false;
  }
}

/**
 * Request permissions for all required record types.
 * Returns true if permissions were granted.
 */
export async function requestHealthConnectPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const HC = getHC();
  if (!HC) return false;
  try {
    const permissions = [
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
      { accessType: 'read', recordType: 'BasalMetabolicRate' },
      { accessType: 'read', recordType: 'TotalCaloriesBurned' },
      { accessType: 'read', recordType: 'SleepSession' },
      { accessType: 'read', recordType: 'HeartRate' },
      { accessType: 'read', recordType: 'Steps' },
    ];
    const granted = await HC.requestPermission(permissions);
    crumb('sync', `[HC] requestPermission: granted ${granted?.length ?? 0} permissions`);
    return granted && granted.length > 0;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] requestPermission failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-permission-error'],
      extra: { error: (e as any)?.message },
    });
    return false;
  }
}

/**
 * Check if Health Connect is available on the device.
 */
export async function isHealthConnectAvailable(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const HC = getHC();
  if (!HC) return false;
  try {
    const status = await HC.getSdkStatus();
    return status === 3; // SDK_AVAILABLE = 3
  } catch { return false; }
}

/**
 * Get Health Connect SDK availability status.
 * Returns: 'available' | 'not_installed' | 'update_required' | 'unavailable'
 * - available: HC is ready to use
 * - not_installed: HC app not on device (can be installed from Play Store)
 * - update_required: HC app needs update
 * - unavailable: not Android or SDK can't load (no Google Play Services)
 */
export type HCAvailability = 'available' | 'not_installed' | 'update_required' | 'unavailable';

export async function getHealthConnectAvailability(): Promise<HCAvailability> {
  if (Platform.OS !== 'android') return 'unavailable';
  const HC = getHC();
  if (!HC) return 'unavailable';
  try {
    const status = await HC.getSdkStatus();
    // SDK statuses: 1 = UNAVAILABLE, 2 = PROVIDER_UPDATE_REQUIRED, 3 = AVAILABLE
    if (status === 3) return 'available';
    if (status === 2) return 'update_required';
    return 'not_installed';
  } catch {
    return 'unavailable';
  }
}

/**
 * Get total calories burned (active + basal) for a date range.
 *
 * Resilient read strategy:
 * 1. Try TotalCaloriesBurned (includes active + BMR) — preferred
 * 2. If NO RECORDS (not just 0 value), fallback to ActiveCaloriesBurned
 *    (partial data is better than no data — BMR will be missing but active
 *    calories from exercises will show)
 *
 * The fallback triggers on EMPTY records, not on value=0.
 * Value 0 with records present means legitimate inactivity.
 *
 * Returns the total in kcal. Throws on network/read failure.
 */
export async function getTotalCaloriesBurned(start: Date, end: Date): Promise<{ total: number; recordCount: number }> {
  if (Platform.OS !== 'android') return { total: 0, recordCount: 0 };
  const HC = getHC();
  if (!HC) return { total: 0, recordCount: 0 };
  try {
    // Primary: TotalCaloriesBurned (active + basal)
    const result = await HC.readRecords('TotalCaloriesBurned', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const records = result?.records || [];

    if (records.length > 0) {
      const total = Math.round(records.reduce((sum: number, r: any) => sum + (r.energy?.inKilocalories || 0), 0));
      crumb('sync', `[HC] TotalCaloriesBurned: ${total} kcal, ${records.length} records`, {
        start: start.toISOString(), end: end.toISOString(), count: records.length, total,
      });
      return { total, recordCount: records.length };
    }

    // Fallback: ActiveCaloriesBurned (excludes BMR but provides exercise data)
    // Only triggers when TotalCaloriesBurned has NO records at all (not written by this wearable)
    const activeResult = await HC.readRecords('ActiveCaloriesBurned', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const activeRecords = activeResult?.records || [];
    const activeTotal = Math.round(activeRecords.reduce((sum: number, r: any) => sum + (r.energy?.inKilocalories || 0), 0));

    crumb('sync', `[HC] Fallback ActiveCaloriesBurned: ${activeTotal} kcal, ${activeRecords.length} records (TotalCaloriesBurned had 0 records)`, {
      start: start.toISOString(), end: end.toISOString(), count: activeRecords.length, total: activeTotal,
    });
    return { total: activeTotal, recordCount: activeRecords.length };
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getTotalCaloriesBurned failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-total-calories-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e; // Propagate — caller handles as offline/error
  }
}

/**
 * Get total active calories burned for a date range.
 * Returns null on error.
 */
export async function getActiveCaloriesBurned(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'android') return 0;
  const HC = getHC();
  if (!HC) return 0;
  try {
    const result = await HC.readRecords('ActiveCaloriesBurned', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const records = result?.records || [];
    const total = Math.round(records.reduce((sum: number, r: any) => sum + (r.energy?.inKilocalories || 0), 0));
    crumb('sync', `[HC] ActiveCaloriesBurned: ${total} kcal, ${records.length} records`, {
      start: start.toISOString(), end: end.toISOString(), count: records.length, total,
    });
    return total;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getActiveCaloriesBurned failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-active-calories-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e;
  }
}

/**
 * Get sleep sessions for a date range.
 * Returns total sleep minutes for today.
 */
export async function getSleepMinutes(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'android') return 0;
  const HC = getHC();
  if (!HC) return 0;
  try {
    const result = await HC.readRecords('SleepSession', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const records = result?.records || [];
    let totalMinutes = 0;
    for (const session of records) {
      const s = new Date(session.startTime).getTime();
      const e = new Date(session.endTime).getTime();
      totalMinutes += (e - s) / 60000;
    }
    const rounded = Math.round(totalMinutes);
    crumb('sync', `[HC] SleepSession: ${rounded} min, ${records.length} sessions`, {
      start: start.toISOString(), end: end.toISOString(), count: records.length, minutes: rounded,
    });
    return rounded;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getSleepMinutes failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-sleep-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e;
  }
}

/**
 * Get sleep data for the last 7 nights (for sparkline).
 */
export async function getSleepLast7Nights(): Promise<(number | null)[]> {
  if (Platform.OS !== 'android') return Array(7).fill(null);
  const HC = getHC();
  if (!HC) return Array(7).fill(null);
  try {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
    const result = await HC.readRecords('SleepSession', {
      timeRangeFilter: { operator: 'between', startTime: sevenDaysAgo.toISOString(), endTime: now.toISOString() },
    });
    const records = result?.records || [];
    crumb('sync', `[HC] SleepLast7Nights: ${records.length} sessions`);

    // Group by night
    const nights: (number | null)[] = Array(7).fill(null);
    for (let i = 0; i < 7; i++) {
      const dayStart = new Date(now);
      dayStart.setDate(dayStart.getDate() - (6 - i));
      dayStart.setHours(18, 0, 0, 0);
      const prevDay = new Date(dayStart);
      prevDay.setDate(prevDay.getDate() - 1);
      prevDay.setHours(18, 0, 0, 0);

      let mins = 0;
      let hasSleep = false;
      for (const session of records) {
        const sStart = new Date(session.startTime);
        const sEnd = new Date(session.endTime);
        if (sEnd > prevDay && sStart < dayStart) {
          const overlapStart = sStart > prevDay ? sStart : prevDay;
          const overlapEnd = sEnd < dayStart ? sEnd : dayStart;
          const m = (overlapEnd.getTime() - overlapStart.getTime()) / 60000;
          if (m > 0) { mins += m; hasSleep = true; }
        }
      }
      nights[i] = hasSleep ? Math.round(mins) : null;
    }
    return nights;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getSleepLast7Nights failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-sleep-7nights-error'],
      extra: { error: (e as any)?.message },
    });
    return Array(7).fill(null);
  }
}

/**
 * Get heart rate samples.
 */
export async function getHeartRate(start: Date, end: Date): Promise<{ value: number; time: string }[]> {
  if (Platform.OS !== 'android') return [];
  const HC = getHC();
  if (!HC) return [];
  try {
    const result = await HC.readRecords('HeartRate', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const records = result?.records || [];
    const samples: { value: number; time: string }[] = [];
    for (const r of records) {
      if (r.samples) {
        for (const s of r.samples) {
          samples.push({ value: s.beatsPerMinute, time: s.time });
        }
      }
    }
    crumb('sync', `[HC] HeartRate: ${samples.length} samples from ${records.length} records`, {
      start: start.toISOString(), end: end.toISOString(), sampleCount: samples.length,
      firstValue: samples[0]?.value,
    });
    return samples;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getHeartRate failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-hr-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e;
  }
}
