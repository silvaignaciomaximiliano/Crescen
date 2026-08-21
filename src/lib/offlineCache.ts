/**
 * Offline cache — read/write helpers for AsyncStorage.
 * Pattern: read local first, revalidate from Supabase, persist on success.
 * Cache is per-user: keys include user ID.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'crescen_cache_';

function key(userId: string, name: string): string {
  return `${PREFIX}${userId}_${name}`;
}

export interface CachedMetrics {
  kcalBurned: number;
  recovery: number;
  sleep: number;
  strain: number;
  lastUpdated: string; // ISO
  dateKey: string;
  cycleStart?: string; // ISO — real cycle start from Whoop API or day start for Apple/HC
  cycleEnd?: string | null; // ISO — null for active Whoop cycle
}

export interface CachedFoods {
  dateKey: string;
  foods: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number; id?: string; unit?: 'g' | 'ml' }[];
}

export interface CachedProfile {
  goal: string;
  weight: string;
  protGoal: string;
  balanceMin: string;
  balanceMax: string;
  isNutri: boolean;
}

// ─── Read ────────────────────────────────────────────────────────────────────

export async function readCachedMetrics(userId: string): Promise<CachedMetrics | null> {
  try {
    const raw = await AsyncStorage.getItem(key(userId, 'metrics'));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export async function readCachedFoods(userId: string): Promise<CachedFoods | null> {
  try {
    const raw = await AsyncStorage.getItem(key(userId, 'foods'));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export async function readCachedProfile(userId: string): Promise<CachedProfile | null> {
  try {
    const raw = await AsyncStorage.getItem(key(userId, 'profile'));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

// ─── Write ───────────────────────────────────────────────────────────────────

export async function writeCachedMetrics(userId: string, data: CachedMetrics): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId, 'metrics'), JSON.stringify(data));
  } catch {}
}

export async function writeCachedFoods(userId: string, data: CachedFoods): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId, 'foods'), JSON.stringify(data));
  } catch {}
}

export async function writeCachedProfile(userId: string, data: CachedProfile): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId, 'profile'), JSON.stringify(data));
  } catch {}
}

// ─── Clear (on logout) ───────────────────────────────────────────────────────

export async function clearUserCache(userId: string): Promise<void> {
  try {
    const keys = [
      key(userId, 'metrics'),
      key(userId, 'foods'),
      key(userId, 'profile'),
      key(userId, 'summaries'),
    ];
    await AsyncStorage.multiRemove(keys);
  } catch {}
}

// ─── Helper: today's date key ────────────────────────────────────────────────

export function todayDateKey(): string {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}

// ─── Summaries cache (for PROGRESO offline) ──────────────────────────────────

import type { DailyEnergySummaryRow } from '../domain/energySummary/types';

export interface CachedSummaries {
  summaries: DailyEnergySummaryRow[];
  fetchedAt: string; // ISO timestamp
}

export async function readCachedSummaries(userId: string): Promise<CachedSummaries | null> {
  try {
    const raw = await AsyncStorage.getItem(key(userId, 'summaries'));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export async function writeCachedSummaries(userId: string, data: CachedSummaries): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId, 'summaries'), JSON.stringify(data));
  } catch {}
}
