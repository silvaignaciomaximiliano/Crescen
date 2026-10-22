import { useState, useCallback, useEffect } from 'react';
import { Platform, Linking } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  initHealthKit, requestAuthorization,
  getHeartRate, getHRV, getSleep,
  getActiveCalories, getBasalCalories, getSpO2,
  MetricId, METRIC_IDS,
} from '../services/healthKitService';
import { useAuth } from './useAuth';

// ─── Types ───────────────────────────────────────────────────────────────────
export type HealthSource = 'whoop' | 'apple' | 'health_connect' | null;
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

/**
 * Open the platform's health settings — SINGLE shared implementation.
 *
 * iOS: deep-links to the Apple Health app.
 * Android: uses the library's openHealthConnectSettings(), which fires the system intent
 *   ACTION_HEALTH_CONNECT_SETTINGS. Do NOT use a raw `content://` URL — Android can't resolve
 *   it to a specific activity and shows the "Open with" chooser (Google/Messages) instead of
 *   Health Connect. Both onboarding (via the useHealthKit hook) and Config call THIS function,
 *   so there is exactly one path.
 */
export function openHealthSettings() {
  if (Platform.OS === 'ios') {
    Linking.openURL('x-apple-health://');
  } else if (Platform.OS === 'android') {
    try { require('react-native-health-connect').openHealthConnectSettings(); } catch {}
  }
}

// Persist source selection
async function loadSource(userId?: string): Promise<HealthSource> {
  try {
    let v: string | null = null;
    const userKey = userId ? `crescen_wearable_source_${userId}` : 'crescen_wearable_source';
    if (Platform.OS === 'web') {
      v = localStorage.getItem(userKey);
      // Migration: try old key if user-specific not found
      if (!v && userId) v = localStorage.getItem('crescen_wearable_source');
    } else {
      v = await SecureStore.getItemAsync(userKey);
      // Migration: try old key if user-specific not found
      if (!v && userId) v = await SecureStore.getItemAsync('crescen_wearable_source');
    }
    if (v === 'whoop') return 'whoop';
    if (v === 'health_connect') return 'health_connect';
    if (v === 'apple') {
      // Migration: Android users stored 'apple' in previous versions — normalize to 'health_connect'
      if (Platform.OS === 'android') {
        await saveSource('health_connect', userId);
        return 'health_connect';
      }
      return 'apple';
    }
    return null;
  } catch { return null; }
}

async function saveSource(source: HealthSource, userId?: string) {
  try {
    const userKey = userId ? `crescen_wearable_source_${userId}` : 'crescen_wearable_source';
    if (Platform.OS === 'web') {
      if (source) localStorage.setItem(userKey, source);
      else localStorage.removeItem(userKey);
      return;
    }
    if (source) await SecureStore.setItemAsync(userKey, source);
    else await SecureStore.deleteItemAsync(userKey);
  } catch {}
}

// Persist brand selection (Garmin, Apple Watch, Oura, etc.)
async function loadBrand(userId?: string): Promise<string | null> {
  try {
    const userKey = userId ? `crescen_wearable_brand_${userId}` : 'crescen_wearable_brand';
    if (Platform.OS === 'web') {
      let v = localStorage.getItem(userKey);
      if (!v && userId) v = localStorage.getItem('crescen_wearable_brand');
      return v || null;
    }
    let v = await SecureStore.getItemAsync(userKey);
    if (!v && userId) v = await SecureStore.getItemAsync('crescen_wearable_brand');
    return v || null;
  } catch { return null; }
}

async function saveBrand(brand: string | null, userId?: string) {
  try {
    const userKey = userId ? `crescen_wearable_brand_${userId}` : 'crescen_wearable_brand';
    if (Platform.OS === 'web') {
      if (brand) localStorage.setItem(userKey, brand);
      else localStorage.removeItem(userKey);
      return;
    }
    if (brand) await SecureStore.setItemAsync(userKey, brand);
    else await SecureStore.deleteItemAsync(userKey);
  } catch {}
}

// ─── Hook ────────────────────────────────────────────────────────────────────
export function useHealthKit() {
  const { user } = useAuth();
  const [source, _setSource] = useState<HealthSource>(null);
  // sourceLoaded distingue "todavía cargando el source de storage" de "source resuelto a null
  // (sin wearable)". source:null es ambiguo entre ambos; sin este flag, la UI afirma "sin
  // wearable" durante la ventana de carga async, mostrando "Sin wearable conectado" con datos
  // reales en pantalla en la primera hora de una cuenta nueva.
  const [sourceLoaded, setSourceLoaded] = useState(false);
  const [brand, _setBrand] = useState<string | null>(null);
  const [perms, setPerms] = useState<HealthPerms>(DEFAULT_PERMS);
  const [syncProgress, setSyncProgress] = useState<SyncProgress>({ phase: 'idle', completed: [], total: 6 });

  // Load persisted source + brand on mount (or when user changes)
  useEffect(() => {
    setSourceLoaded(false);
    loadSource(user?.id).then(s => { if (s) _setSource(s); else _setSource(null); }).finally(() => setSourceLoaded(true));
    loadBrand(user?.id).then(b => { _setBrand(b); });
  }, [user?.id]);

  // Wrapper that persists
  const setSource = useCallback((s: HealthSource) => {
    _setSource(s);
    saveSource(s, user?.id);
  }, [user?.id]);

  const setBrand = useCallback((b: string | null) => {
    _setBrand(b);
    saveBrand(b, user?.id);
  }, [user?.id]);

  /**
   * Request/verify health permissions.
   * iOS: Shows native HealthKit sheet (only first time), then probes data.
   * Android: Uses getGrantedPermissions() (never shows dialog), then probes data.
   * Returns 'granted_all' | 'core_met' | 'granted_some' | 'denied' | 'unavailable'
   */
  const requestPerms = useCallback(async (): Promise<'granted_all' | 'core_met' | 'granted_some' | 'denied' | 'unavailable'> => {
    if (Platform.OS === 'android') {
      // ─── Android: Health Connect ──────────────────────────────────────────
      // MUST initialize the client before any HC operation. Without this, getGrantedPermissions
      // throws "Health Connect client is not initialized" after a suspend/resume (the client
      // is not preserved across process suspensions). That throw used to land in the catch
      // which returned 'denied' — sending the user to "Sin acceso" even though nothing was
      // wrong. Same fix as requestHealthConnectPermissions (the service): init first, and if
      // it fails, return 'unavailable' (not 'denied') so the caller routes to the right screen.
      const { initHealthConnect } = require('../services/healthConnectService');
      const initialized = await initHealthConnect();
      if (!initialized) return 'unavailable';

      try {
        const HC = require('react-native-health-connect');
        const granted: { accessType: string; recordType: string }[] = await HC.getGrantedPermissions();

        // Map HC record types to our metric IDs
        // EQUIVALENCE NOTE: Health Connect provides TotalCaloriesBurned which combines
        // active + basal energy. When TotalCaloriesBurned is granted and has data,
        // we mark BOTH 'active' and 'basal' as active because that's what the sync
        // reads (single combined value). The HealthPartialScreen shows them as two
        // separate items for clarity, but they come from one HC permission.
        const hasTotal = granted.some(p => p.recordType === 'TotalCaloriesBurned' && p.accessType === 'read');
        const hasActive = granted.some(p => p.recordType === 'ActiveCaloriesBurned' && p.accessType === 'read');
        const hasSleep = granted.some(p => p.recordType === 'SleepSession' && p.accessType === 'read');

        // Probe for data (last 7 days) — same criterion as iOS
        const now = new Date();
        const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
        const results: HealthPerms = { ...DEFAULT_PERMS };

        const { getTotalCaloriesBurned, getSleepMinutes } = require('../services/healthConnectService');

        const [totalCal, sleepMin] = await Promise.all([
          (hasTotal || hasActive) ? getTotalCaloriesBurned(sevenDaysAgo, now) : Promise.resolve(0),
          hasSleep ? getSleepMinutes(sevenDaysAgo, now) : Promise.resolve(0),
        ]);

        // TotalCaloriesBurned > 0 means both active and basal are working
        results.active = totalCal > 0 ? 'active' : (hasTotal || hasActive) ? 'no_data' : 'off';
        results.basal = results.active; // Same source — TotalCaloriesBurned is the combined value
        results.sleep = sleepMin > 0 ? 'active' : hasSleep ? 'no_data' : 'off';
        // hr/hrv/spo2 are no longer requested (not used by the balance): left 'off' (DEFAULT_PERMS).
        results.hr = 'off';
        results.hrv = 'off';
        results.spo2 = 'off';

        setPerms(results);

        // Only 3 metrics are reachable now (sleep, active, basal). granted_all required all 6
        // and was already unreachable on Android (hrv/spo2 never 'active') — the decision that
        // matters is core_met (active+basal). Keep the 0 → denied and core → connected logic.
        const activeCount = Object.values(results).filter(v => v === 'active').length;
        if (activeCount === 0) return 'denied';
        if (results.active === 'active' && results.basal === 'active') return 'core_met';
        return 'granted_some';
      } catch {
        // getGrantedPermissions or data probe failed — not an init failure (that's handled
        // above as 'unavailable'). Could be a transient HC error. Return 'denied' is still
        // imprecise but the init case (the one that caused the false "Sin acceso" on resume)
        // is now caught before this try block. If this catch fires often, add telemetry.
        return 'denied';
      }
    }

    if (Platform.OS !== 'ios') return 'unavailable';

    // ─── iOS: HealthKit ───────────────────────────────────────────────────────
    const ok = await requestAuthorization();
    if (!ok) return 'denied';

    // After authorization, probe each metric for ANY data (limit: 1, last 7 days)
    // Using 7 days instead of 30 to be faster; 1 sample is enough to confirm access
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
    const results: HealthPerms = { ...DEFAULT_PERMS };

    const [hr, hrv, sleep, active, basal, spo2] = await Promise.all([
      getHeartRate(sevenDaysAgo, now),
      getHRV(sevenDaysAgo, now),
      getSleep(sevenDaysAgo, now),
      getActiveCalories(sevenDaysAgo, now),
      getBasalCalories(sevenDaysAgo, now),
      getSpO2(sevenDaysAgo, now),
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
    // Core met: both required calories are active (enough to function)
    if (results.active === 'active' && results.basal === 'active') return 'core_met';
    return 'granted_some';
  }, []);

  /**
   * Run a full sync (pull last 30 days per metric, updating progress).
   */
  const startSync = useCallback(async () => {
    if (Platform.OS !== 'ios') return;
    setSyncProgress({ phase: 'syncing', completed: [], total: 3 });

    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);
    const completed: MetricId[] = [];
    const newPerms: HealthPerms = { ...DEFAULT_PERMS };

    try {
      // Sleep
      const sleep = await getSleep(thirtyDaysAgo, now);
      newPerms.sleep = sleep.length > 0 ? 'active' : 'no_data';
      completed.push('sleep');
      setSyncProgress({ phase: 'syncing', completed: [...completed], total: 3 });

      // Active calories
      const active = await getActiveCalories(thirtyDaysAgo, now);
      newPerms.active = active > 0 ? 'active' : 'no_data';
      completed.push('active');
      setSyncProgress({ phase: 'syncing', completed: [...completed], total: 3 });

      // Basal calories
      const basal = await getBasalCalories(thirtyDaysAgo, now);
      newPerms.basal = basal > 0 ? 'active' : 'no_data';
      completed.push('basal');
      setSyncProgress({ phase: 'done', completed: [...completed], total: 3 });

      setPerms(newPerms);
    } catch {
      setSyncProgress(prev => ({ ...prev, phase: 'error' }));
    }
  }, []);

  /**
   * Open the platform's health settings. Delegates to the single shared implementation
   * (openHealthSettings) so onboarding and Config use ONE path.
   */
  const openHealthSettingsCb = useCallback(() => { openHealthSettings(); }, []);

  // Derived
  const activeCount = Object.values(perms).filter(v => v === 'active').length;

  return {
    source, setSource, sourceLoaded,
    brand, setBrand,
    perms, activeCount,
    syncProgress,
    requestPerms,
    startSync,
    openHealthSettings: openHealthSettingsCb,
  };
}

// ─── Context + Provider (singleton — all consumers share same source state) ───

import { createContext, useContext } from 'react';
import React from 'react';

type HealthKitState = ReturnType<typeof useHealthKit>;

const defaultHealthKitState: HealthKitState = {
  source: null, setSource: () => {}, sourceLoaded: false,
  brand: null, setBrand: () => {},
  perms: DEFAULT_PERMS, activeCount: 0,
  syncProgress: { phase: 'idle', completed: [], total: 6 },
  requestPerms: async () => 'unavailable' as const,
  startSync: async () => {},
  openHealthSettings: () => {},
};

const HealthKitContext = createContext<HealthKitState>(defaultHealthKitState);

export function HealthKitProvider({ children }: { children: React.ReactNode }) {
  const value = useHealthKit();
  return React.createElement(HealthKitContext.Provider, { value }, children);
}

/**
 * Singleton access to health kit state. All consumers share the same instance
 * via HealthKitProvider. Must be called inside the provider tree.
 */
export function useHealthKitShared(): HealthKitState {
  return useContext(HealthKitContext);
}
