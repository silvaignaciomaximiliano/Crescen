/**
 * Telemetry Config — remote control of instrumentation levels.
 *
 * Reads from Supabase `telemetry_config` table at:
 * - App launch
 * - Return from background (AppState → active)
 * - Every 15 minutes (periodic refresh)
 *
 * Falls back to 'error' (report only errors) if table is unreachable or missing.
 * Events with level 'error' ALWAYS bypass the config — cannot be silenced.
 */
import { Platform, AppState } from 'react-native';
import { supabase } from './supabaseClient';

export type TelemetryFlow = 'sync' | 'day_closure' | 'auth' | 'food' | 'nutri' | 'classify';
export type TelemetryLevel = 'info' | 'warning' | 'error';

interface FlowConfig {
  min_level: 'info' | 'warning' | 'error' | 'off';
  sample_rate: number;
}

const LEVEL_PRIORITY: Record<string, number> = { off: -1, info: 0, warning: 1, error: 2 };
const DEFAULT_CONFIG: FlowConfig = { min_level: 'error', sample_rate: 1.0 };
const REFRESH_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes

let configMap: Record<string, FlowConfig> = {};
let loaded = false;
let currentUserId: string | null = null;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let appStateSubscription: any = null;

// ─── Cache (AsyncStorage / localStorage) ─────────────────────────────────────

async function readCache(): Promise<Record<string, FlowConfig> | null> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem('crescen_telemetry_config');
      return raw ? JSON.parse(raw) : null;
    }
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const raw = await AsyncStorage.getItem('crescen_telemetry_config');
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

async function writeCache(config: Record<string, FlowConfig>) {
  try {
    const json = JSON.stringify(config);
    if (Platform.OS === 'web') {
      localStorage.setItem('crescen_telemetry_config', json);
    } else {
      const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
      await AsyncStorage.setItem('crescen_telemetry_config', json);
    }
  } catch {}
}

// ─── Load from Supabase ──────────────────────────────────────────────────────

async function fetchFromSupabase(): Promise<Record<string, FlowConfig> | null> {
  try {
    // Query: get global rows + user-specific overrides (if user is set)
    let query = supabase.from('telemetry_config').select('flow, min_level, sample_rate, user_id');

    const { data, error } = await query;
    if (error || !data || data.length === 0) return null;

    // Build map: user-specific overrides global
    const result: Record<string, FlowConfig> = {};
    const globalRows = data.filter((r: any) => r.user_id === null);
    const userRows = currentUserId ? data.filter((r: any) => r.user_id === currentUserId) : [];

    for (const row of globalRows) {
      result[row.flow] = { min_level: row.min_level, sample_rate: Number(row.sample_rate) };
    }
    // User-specific overrides
    for (const row of userRows) {
      result[row.flow] = { min_level: row.min_level, sample_rate: Number(row.sample_rate) };
    }

    return result;
  } catch { return null; }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Load telemetry config. Call at app startup.
 * Reads from Supabase, falls back to local cache, falls back to defaults.
 */
export async function loadTelemetryConfig(userId?: string) {
  if (userId) currentUserId = userId;

  // Try Supabase first
  const remote = await fetchFromSupabase();
  if (remote && Object.keys(remote).length > 0) {
    configMap = remote;
    loaded = true;
    await writeCache(remote);
    return;
  }

  // Fallback to local cache
  const cached = await readCache();
  if (cached && Object.keys(cached).length > 0) {
    configMap = cached;
    loaded = true;
    return;
  }

  // Final fallback: empty map → getConfig returns DEFAULT_CONFIG for each flow
  loaded = true;
}

/**
 * Start periodic refresh (call once after initial load).
 * Refreshes every 15min + on AppState → active.
 */
export function startTelemetryRefresh() {
  // Periodic
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(async () => {
    const remote = await fetchFromSupabase();
    if (remote && Object.keys(remote).length > 0) {
      configMap = remote;
      await writeCache(remote);
    }
  }, REFRESH_INTERVAL_MS);

  // AppState
  if (appStateSubscription) appStateSubscription.remove();
  appStateSubscription = AppState.addEventListener('change', async (state) => {
    if (state === 'active') {
      const remote = await fetchFromSupabase();
      if (remote && Object.keys(remote).length > 0) {
        configMap = remote;
        await writeCache(remote);
      }
    }
  });
}

/**
 * Stop periodic refresh (call on logout/cleanup).
 */
export function stopTelemetryRefresh() {
  if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
  if (appStateSubscription) { appStateSubscription.remove(); appStateSubscription = null; }
}

/**
 * Get config for a flow (synchronous, from cache).
 */
export function getFlowConfig(flow: TelemetryFlow): FlowConfig {
  return configMap[flow] || DEFAULT_CONFIG;
}

/**
 * Decide whether an event should be reported to Sentry.
 *
 * Rules:
 * - level 'error' → ALWAYS (cannot be silenced)
 * - config min_level 'off' + level not error → never
 * - level below min_level → no
 * - level is 'info' → subject to sample_rate
 */
export function shouldReport(flow: TelemetryFlow, level: TelemetryLevel): boolean {
  // CRITICAL: errors ALWAYS report, regardless of config
  if (level === 'error') return true;

  const config = getFlowConfig(flow);

  // 'off' silences everything except errors (handled above)
  if (config.min_level === 'off') return false;

  // Check level priority
  const eventPriority = LEVEL_PRIORITY[level] ?? 0;
  const minPriority = LEVEL_PRIORITY[config.min_level] ?? 2;
  if (eventPriority < minPriority) return false;

  // Sample rate applies only to 'info' level
  if (level === 'info' && config.sample_rate < 1.0) {
    return Math.random() < config.sample_rate;
  }

  return true;
}

/**
 * Update userId (call when user logs in, so user-specific overrides apply).
 */
export function setTelemetryUserId(userId: string | null) {
  currentUserId = userId;
}
