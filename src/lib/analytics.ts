import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { supabase } from './supabaseClient';

// Contexto de plataforma inyectado en TODOS los eventos. Se calcula una sola vez.
const PLATFORM = Platform.OS as string;
// Application.nativeBuildVersion lee el binario instalado (no el app.json del EAS Update).
// Fallback a Constants para web (expo-application no tiene nativeBuildVersion en web).
const BUILD = Application.nativeBuildVersion
  ?? (Platform.OS === 'ios'
    ? Constants.expoConfig?.ios?.buildNumber ?? '0'
    : String(Constants.expoConfig?.android?.versionCode ?? 0));
// update_id: el ID del EAS Update aplicado, o 'embedded' si corre el bundle original del build.
const UPDATE_ID = Updates.updateId ?? 'embedded';

let currentUserId: string | null = null;
let currentScreen: string | null = null;
let screenEnteredAt: number | null = null;
let appOpenTracked = false;

/**
 * Set the current user for analytics. Call after login.
 */
export function identifyUser(userId: string) {
  currentUserId = userId;
}

/**
 * Clear user identity. Call on logout.
 */
export function resetAnalytics() {
  // Flush last screen time before reset
  if (currentScreen && screenEnteredAt) {
    const duration = Math.round((Date.now() - screenEnteredAt) / 1000);
    trackEvent('screen_leave', currentScreen, { duration_seconds: duration });
  }
  currentUserId = null;
  currentScreen = null;
  screenEnteredAt = null;
}

/**
 * Track app_opened event.
 * cold_start=true: always emits (first mount).
 * cold_start=false: debounced — ignores if last emit was <60s ago.
 * This prevents inflated counts from Android AppState oscillations
 * (system overlays, permission dialogs, battery warnings).
 */
let lastAppOpenedAt = 0;
const APP_OPENED_COOLDOWN_MS = 60_000;

export function trackAppOpened(coldStart: boolean) {
  if (!currentUserId) return;
  if (!coldStart) {
    const now = Date.now();
    if (now - lastAppOpenedAt < APP_OPENED_COOLDOWN_MS) return;
    lastAppOpenedAt = now;
  } else {
    lastAppOpenedAt = Date.now();
  }
  trackEvent('app_opened', currentScreen ?? 'unknown', { cold_start: coldStart });
}

/**
 * Mark that the initial cold start has been tracked.
 * Returns true if this is the first call (i.e., it IS the cold start).
 */
export function markColdStartTracked(): boolean {
  if (appOpenTracked) return false;
  appOpenTracked = true;
  return true;
}

/**
 * Track a screen view. Automatically calculates time on previous screen.
 */
export function trackScreen(screen: string) {
  const now = Date.now();

  // Calculate time on previous screen
  if (currentScreen && screenEnteredAt && currentScreen !== screen) {
    const duration = Math.round((now - screenEnteredAt) / 1000);
    trackEvent('screen_leave', currentScreen, { duration_seconds: duration });
  }

  currentScreen = screen;
  screenEnteredAt = now;
  trackEvent('screen_view', screen);
}

/**
 * Track a custom event. Fire-and-forget (never blocks UI).
 * TODOS los eventos incluyen platform y build en metadata (sin pisar la metadata del caller).
 */
export function trackEvent(event: string, screen?: string, metadata?: Record<string, any>) {
  if (!currentUserId) return;

  // Merge: la metadata del caller se preserva; platform, build y update_id se agregan (no pisar).
  const enrichedMetadata = { ...metadata, platform: PLATFORM, build: BUILD, update_id: UPDATE_ID };

  // Fire-and-forget — no await, no blocking
  Promise.resolve(
    supabase.from('app_events').insert({
      user_id: currentUserId,
      event,
      screen: screen || currentScreen,
      metadata: enrichedMetadata,
    })
  ).catch(() => {});
}
