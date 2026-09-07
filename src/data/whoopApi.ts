import { SUPABASE_URL } from '../lib/supabaseClient';

const PROXY = `${SUPABASE_URL}/functions/v1/whoop-token`;

export class WhoopAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhoopAuthError';
  }
}

export class WhoopServerError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string, path: string) {
    super(`Whoop API ${status}: ${path}`);
    this.name = 'WhoopServerError';
    this.status = status;
    this.body = body;
  }
}

async function whoopGet(path: string, token: string) {
  const res = await fetch(`${PROXY}?action=api&path=${encodeURIComponent(path)}`, {
    headers: { 'x-whoop-token': token },
  });
  if (res.status === 401 || res.status === 403) {
    throw new WhoopAuthError(`Whoop auth invalid (${res.status})`);
  }
  if (!res.ok) {
    let body = '';
    try { body = await res.text(); } catch {}
    throw new WhoopServerError(res.status, body.slice(0, 200), path);
  }
  return res.json();
}

export interface WhoopCycle {
  id:    number;
  start: string;
  end:   string | null;
  /**
   * When Whoop last updated the cycle (score, recalculation, etc.).
   * Documented in the cycle data model. Captured alongside score_state to
   * separate "when WHOOP scored/touched it" from "when WE first observed it"
   * (first_closed_seen_at), which corrects the open-late sampling bias.
   */
  updated_at?: string;
  /**
   * Whoop scoring state for the cycle.
   * - 'SCORED': scoring complete; `score` (incl. kilojoule) is present.
   * - 'PENDING_SCORE': Whoop still evaluating; `score` is ABSENT.
   * - 'UNSCORABLE': could not be scored (insufficient data); `score` absent.
   * Source: developer.whoop.com/docs/developing/user-data/cycle
   * Captured to measure real consolidation timing (when kilojoule stops moving)
   * instead of relying on the fixed WHOOP_CONSOLIDATION_GRACE_MS window.
   */
  score_state?: 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE';
  score?: {
    strain:             number;
    kilojoule:          number;
    average_heart_rate: number;
    max_heart_rate:     number;
  };
}

export interface WhoopRecovery {
  cycle_id: number;
  score?: {
    recovery_score:    number;
    hrv_rmssd_milli:   number;
    resting_heart_rate: number;
    spo2_percentage:   number;
  };
}

export interface WhoopSleep {
  id:    string;
  start: string;
  end:   string;
  score?: {
    sleep_performance_percentage:  number;
    sleep_consistency_percentage:  number;
    sleep_efficiency_percentage:   number;
  };
}

export async function getLatestCycle(token: string): Promise<WhoopCycle | null> {
  try {
    const data = await whoopGet('/cycle?limit=1', token);
    return data.records?.[0] ?? null;
  } catch (e) {
    if (e instanceof WhoopAuthError) throw e;
    return null;
  }
}

/**
 * Fetch multiple recent cycles (up to 10) to enable:
 * - Closing days with final values when cycles end
 * - Recovering missed days when app wasn't opened
 */
export async function getRecentCycles(token: string, limit = 10): Promise<WhoopCycle[]> {
  try {
    const data = await whoopGet(`/cycle?limit=${limit}`, token);
    return data.records ?? [];
  } catch (e) {
    if (e instanceof WhoopAuthError) throw e;
    if (e instanceof WhoopServerError) throw e; // Server errors must propagate — not the same as empty
    return [];
  }
}

export async function getLatestRecovery(token: string): Promise<WhoopRecovery | null> {
  try {
    const data = await whoopGet('/recovery?limit=1', token);
    return data.records?.[0] ?? null;
  } catch (e) {
    if (e instanceof WhoopAuthError) throw e;
    return null;
  }
}

export async function getLatestSleep(token: string): Promise<WhoopSleep | null> {
  try {
    const data = await whoopGet('/activity/sleep?limit=1', token);
    return data.records?.[0] ?? null;
  } catch (e) {
    if (e instanceof WhoopAuthError) throw e;
    return null;
  }
}

export async function getUserProfile(token: string) {
  try {
    return await whoopGet('/user/profile/basic', token);
  } catch (e) {
    if (e instanceof WhoopAuthError) throw e;
    return null;
  }
}

export function buildWhoopMetrics(
  cycle:    WhoopCycle    | null,
  recovery: WhoopRecovery | null,
  sleep:    WhoopSleep    | null,
) {
  return {
    recovery:   recovery?.score?.recovery_score != null ? Math.round(recovery.score.recovery_score) : null,
    sleep:      sleep?.score?.sleep_performance_percentage != null ? Math.round(sleep.score.sleep_performance_percentage) : null,
    strain:     cycle?.score?.strain != null ? Math.round(cycle.score.strain * 10) / 10 : null,
    kcalBurned: cycle?.score?.kilojoule
      ? Math.round(cycle.score.kilojoule / 4.184)
      : 0,
    hrv:        Math.round(recovery?.score?.hrv_rmssd_milli    ?? 0),
    restingHr:  Math.round(recovery?.score?.resting_heart_rate ?? 0),
  };
}
