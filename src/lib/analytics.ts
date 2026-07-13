import { supabase } from './supabaseClient';

let currentUserId: string | null = null;
let currentScreen: string | null = null;
let screenEnteredAt: number | null = null;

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
 */
export function trackEvent(event: string, screen?: string, metadata?: Record<string, any>) {
  if (!currentUserId) return;

  // Fire-and-forget — no await, no blocking
  supabase.from('app_events').insert({
    user_id: currentUserId,
    event,
    screen: screen || currentScreen,
    metadata: metadata || null,
  }).then(() => {}).catch(() => {});
}
