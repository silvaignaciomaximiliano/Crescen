import { SUPABASE_URL } from '../lib/supabaseClient';

const PROXY = `${SUPABASE_URL}/functions/v1/whoop-token`;

export class WhoopAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhoopAuthError';
  }
}

async function whoopGet(path: string, token: string) {
  const res = await fetch(`${PROXY}?action=api&path=${encodeURIComponent(path)}`, {
    headers: { 'x-whoop-token': token },
  });
  if (res.status === 401 || res.status === 403) {
    throw new WhoopAuthError(`Whoop auth invalid (${res.status})`);
  }
  if (!res.ok) throw new Error(`Whoop API ${res.status}: ${path}`);
  return res.json();
}

export interface WhoopCycle {
  id:    number;
  start: string;
  end:   string | null;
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
    recovery:   Math.round(recovery?.score?.recovery_score            ?? 0),
    sleep:      Math.round(sleep?.score?.sleep_performance_percentage ?? 0),
    strain:     Math.round((cycle?.score?.strain ?? 0) * 10) / 10,
    kcalBurned: cycle?.score?.kilojoule
      ? Math.round(cycle.score.kilojoule / 4.184)
      : 0,
    hrv:        Math.round(recovery?.score?.hrv_rmssd_milli    ?? 0),
    restingHr:  Math.round(recovery?.score?.resting_heart_rate ?? 0),
  };
}
