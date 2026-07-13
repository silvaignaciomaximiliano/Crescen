import { useState, useCallback, useEffect } from 'react';
import { Platform, Linking } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  initHealthKit, requestAuthorization,
  getHeartRate, getHRV, getSleep,
  getActiveCalories, getBasalCalories, getSpO2,
  MetricId, METRIC_IDS,
} from '../services/healthKitService';

// ─── Types ───────────────────────────────────────────────────────────────────
export type HealthSource = 'whoop' | 'apple' | null;
export type MetricStatus = 'active' | 'no_data' | 'off';

export interface HealthPerms {
  hr: MetricStatus;
  hrv: MetricStatus;
  sleep: MetricStatus;
  active: MetricStatus;
  basal: MetricStatus;
  spo2: MetricStatus;
}

export interface SyncProgress {
  phase: 'idle' | 'syncing' | 'done' | 'error';
  completed: MetricId[];
  total: number;
}

const DEFAULT_PERMS: HealthPerms = { hr: 'off', hrv: 'off', sleep: 'off', active: 'off', basal: 'off', spo2: 'off' };

// Persist source selection
async function loadSource(): Promise<HealthSource> {
  try {
    if (Platform.OS === 'web') {
      const v = localStorage.getItem('crescen_wearable_source');
      return (v === 'whoop' || v === 'apple') ? v : null;
    }
    const v = await SecureStore.getItemAsync('crescen_wearable_source');
    return (v === 'whoop' || v === 'apple') ? v : null;
  } catch { return null; }
}

async function saveSource(source: HealthSource) {
  try {
    if (Platform.OS === 'web') {
      if (source) localStorage.setItem('crescen_wearable_source', source);
      else localStorage.removeItem('crescen_wearable_source');
      return;
    }
    if (source) await SecureStore.setItemAsync('crescen_wearable_source', source);
    else await SecureStore.deleteItemAsync('crescen_wearable_source');
  } catch {}
}

// ─── Hook ────────────────────────────────────────────────────────────────────
export function useHealthKit() {
  const [source, _setSource] = useState<HealthSource>(null);
  const [perms, setPerms] = useState<HealthPerms>(DEFAULT_PERMS);
  const [syncProgress, setSyncProgress] = useState<SyncProgress>({ phase: 'idle', completed: [], total: 6 });

  // Load persisted source on mount
  useEffect(() => {
    loadSource().then(s => { if (s) _setSource(s); });
  }, []);

  // Wrapper that persists
  const setSource = useCallback((s: HealthSource) => {
    _setSource(s);
    saveSource(s);
  }, []);

  /**
   * Request HealthKit permissions (shows native iOS sheet).
   * Returns 'granted_all' | 'granted_some' | 'denied' | 'unavailable'
   */
  const requestPerms = useCallback(async (): Promise<'granted_all' | 'granted_some' | 'denied' | 'unavailable'> => {
    if (Platform.OS !== 'ios') return 'unavailable';

    const ok = await requestAuthorization();
    if (!ok) return 'denied';

    // After authorization, probe each metric for data in last 30 days
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);
    const results: HealthPerms = { ...DEFAULT_PERMS };

    const [hr, hrv, sleep, active, basal, spo2] = await Promise.all([
      getHeartRate(thirtyDaysAgo, now),
      getHRV(thirtyDaysAgo, now),
      getSleep(thirtyDaysAgo, now),
      getActiveCalories(thirtyDaysAgo, now),
      getBasalCalories(thirtyDaysAgo, now),
      getSpO2(thirtyDaysAgo, now),
    ]);

    results.hr = hr.length > 0 ? 'active' : 'no_data';
    results.hrv = hrv.length > 0 ? 'active' : 'no_data';
    results.sleep = sleep.length > 0 ? 'active' : 'no_data';
    results.active = (active as number) > 0 ? 'active' : 'no_data';
    results.basal = (basal as number) > 0 ? 'active' : 'no_data';
    results.spo2 = spo2.length > 0 ? 'active' : 'no_data';

    setPerms(results);

    const activeCount = Object.values(results).filter(v => v === 'active').length;
    if (activeCount === 0) return 'denied';
    if (activeCount === 6) return 'granted_all';
    return 'granted_some';
  }, []);

  /**
   * Run a full sync (pull last 30 days per metric, updating progress).
   */
  const startSync = useCallback(async () => {
    if (Platform.OS !== 'ios') return;
    setSyncProgress({ phase: 'syncing', completed: [], total: 6 });

    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);
    const completed: MetricId[] = [];
    const newPerms: HealthPerms = { ...DEFAULT_PERMS };

    try {
      // Heart Rate
      const hr = await getHeartRate(thirtyDaysAgo, now);
      newPerms.hr = hr.length > 0 ? 'active' : 'no_data';
      completed.push('hr');
      setSyncProgress({ phase: 'syncing', completed: [...completed], total: 6 });

      // HRV
      const hrv = await getHRV(thirtyDaysAgo, now);
      newPerms.hrv = hrv.length > 0 ? 'active' : 'no_data';
      completed.push('hrv');
      setSyncProgress({ phase: 'syncing', completed: [...completed], total: 6 });

      // Sleep
      const sleep = await getSleep(thirtyDaysAgo, now);
      newPerms.sleep = sleep.length > 0 ? 'active' : 'no_data';
      completed.push('sleep');
      setSyncProgress({ phase: 'syncing', completed: [...completed], total: 6 });

      // Active calories
      const active = await getActiveCalories(thirtyDaysAgo, now);
      newPerms.active = active > 0 ? 'active' : 'no_data';
      completed.push('active');
      setSyncProgress({ phase: 'syncing', completed: [...completed], total: 6 });

      // Basal calories
      const basal = await getBasalCalories(thirtyDaysAgo, now);
      newPerms.basal = basal > 0 ? 'active' : 'no_data';
      completed.push('basal');
      setSyncProgress({ phase: 'syncing', completed: [...completed], total: 6 });

      // SpO2
      const spo2 = await getSpO2(thirtyDaysAgo, now);
      newPerms.spo2 = spo2.length > 0 ? 'active' : 'no_data';
      completed.push('spo2');
      setSyncProgress({ phase: 'done', completed: [...completed], total: 6 });

      setPerms(newPerms);
    } catch {
      setSyncProgress(prev => ({ ...prev, phase: 'error' }));
    }
  }, []);

  /**
   * Open iOS Health Settings (for enabling denied permissions).
   */
  const openHealthSettings = useCallback(() => {
    if (Platform.OS === 'ios') {
      Linking.openURL('x-apple-health://');
    }
  }, []);

  // Derived
  const activeCount = Object.values(perms).filter(v => v === 'active').length;

  return {
    source, setSource,
    perms, activeCount,
    syncProgress,
    requestPerms,
    startSync,
    openHealthSettings,
  };
}
