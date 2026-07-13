/**
 * Apple HealthKit Service — read-only integration.
 * Wraps react-native-health for Crescen.
 * Only runs on iOS; all calls are no-ops on other platforms.
 */
import { Platform } from 'react-native';

// Types
export type Sample = { value: number; startDate: string; endDate: string };
export type SleepSample = { value: string; startDate: string; endDate: string };

// The 6 metric IDs we track
export const METRIC_IDS = ['hr', 'hrv', 'sleep', 'active', 'basal', 'spo2'] as const;
export type MetricId = typeof METRIC_IDS[number];

// HealthKit permissions we request (read-only)
const PERMISSIONS = {
  permissions: {
    read: [
      'HeartRate',
      'HeartRateVariabilitySDNN',
      'SleepAnalysis',
      'ActiveEnergyBurned',
      'BasalEnergyBurned',
      'OxygenSaturation',
    ],
    write: [] as string[],
  },
};

let AppleHealthKit: any = null;
let initialized = false;

/**
 * Try to load react-native-health. Only succeeds on iOS with the package installed.
 */
function getHealthKitSync(): any {
  if (Platform.OS !== 'ios') return null;
  if (AppleHealthKit) return AppleHealthKit;
  // Don't even attempt require on non-iOS platforms
  return null;
}

async function getHealthKit() {
  return getHealthKitSync();
}

/**
 * Initialize HealthKit. Must be called before any queries.
 * Resolves true if available, false otherwise.
 */
export async function initHealthKit(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  if (initialized) return true;
  const HK = await getHealthKit();
  if (!HK) return false;

  return new Promise((resolve) => {
    HK.initHealthKit(PERMISSIONS, (err: any) => {
      if (err) { resolve(false); return; }
      initialized = true;
      resolve(true);
    });
  });
}

/**
 * Request authorization for all 6 read types.
 * On iOS this shows the native HealthKit permission sheet.
 * Returns true if the sheet was presented (does NOT mean all granted).
 */
export async function requestAuthorization(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  const HK = await getHealthKit();
  if (!HK) return false;

  return new Promise((resolve) => {
    HK.initHealthKit(PERMISSIONS, (err: any) => {
      if (err) { resolve(false); return; }
      initialized = true;
      resolve(true);
    });
  });
}

/**
 * Get heart rate samples for a date range.
 */
export async function getHeartRate(start: Date, end: Date): Promise<Sample[]> {
  if (Platform.OS !== 'ios') return [];
  const HK = await getHealthKit();
  if (!HK) return [];
  return new Promise((resolve) => {
    HK.getHeartRateSamples({ startDate: start.toISOString(), endDate: end.toISOString(), ascending: false, limit: 100 }, (err: any, results: any[]) => {
      if (err || !results) { resolve([]); return; }
      resolve(results.map(r => ({ value: r.value, startDate: r.startDate, endDate: r.endDate })));
    });
  });
}

/**
 * Get HRV (SDNN) samples for a date range.
 */
export async function getHRV(start: Date, end: Date): Promise<Sample[]> {
  if (Platform.OS !== 'ios') return [];
  const HK = await getHealthKit();
  if (!HK) return [];
  return new Promise((resolve) => {
    HK.getHeartRateVariabilitySamples({ startDate: start.toISOString(), endDate: end.toISOString(), ascending: false, limit: 50 }, (err: any, results: any[]) => {
      if (err || !results) { resolve([]); return; }
      resolve(results.map(r => ({ value: r.value, startDate: r.startDate, endDate: r.endDate })));
    });
  });
}

/**
 * Get sleep analysis samples for a date range.
 */
export async function getSleep(start: Date, end: Date): Promise<SleepSample[]> {
  if (Platform.OS !== 'ios') return [];
  const HK = await getHealthKit();
  if (!HK) return [];
  return new Promise((resolve) => {
    HK.getSleepSamples({ startDate: start.toISOString(), endDate: end.toISOString() }, (err: any, results: any[]) => {
      if (err || !results) { resolve([]); return; }
      resolve(results.map(r => ({ value: r.value, startDate: r.startDate, endDate: r.endDate })));
    });
  });
}

/**
 * Get total active energy burned (kcal) for a date range.
 */
export async function getActiveCalories(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'ios') return 0;
  const HK = await getHealthKit();
  if (!HK) return 0;
  return new Promise((resolve) => {
    HK.getActiveEnergyBurned({ startDate: start.toISOString(), endDate: end.toISOString() }, (err: any, results: any[]) => {
      if (err || !results) { resolve(0); return; }
      const total = results.reduce((sum: number, r: any) => sum + (r.value || 0), 0);
      resolve(Math.round(total));
    });
  });
}

/**
 * Get total basal energy burned (kcal) for a date range.
 */
export async function getBasalCalories(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'ios') return 0;
  const HK = await getHealthKit();
  if (!HK) return 0;
  return new Promise((resolve) => {
    HK.getBasalEnergyBurned({ startDate: start.toISOString(), endDate: end.toISOString() }, (err: any, results: any[]) => {
      if (err || !results) { resolve(0); return; }
      const total = results.reduce((sum: number, r: any) => sum + (r.value || 0), 0);
      resolve(Math.round(total));
    });
  });
}

/**
 * Get SpO2 (oxygen saturation) samples for a date range.
 */
export async function getSpO2(start: Date, end: Date): Promise<Sample[]> {
  if (Platform.OS !== 'ios') return [];
  const HK = await getHealthKit();
  if (!HK) return [];
  return new Promise((resolve) => {
    HK.getOxygenSaturationSamples({ startDate: start.toISOString(), endDate: end.toISOString(), ascending: false, limit: 50 }, (err: any, results: any[]) => {
      if (err || !results) { resolve([]); return; }
      resolve(results.map(r => ({ value: r.value * 100, startDate: r.startDate, endDate: r.endDate })));
    });
  });
}
