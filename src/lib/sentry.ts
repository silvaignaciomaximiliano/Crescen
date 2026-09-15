/**
 * Sentry initialization — crash reporting & error tracking.
 *
 * DSN is injected via EAS secrets as EXPO_PUBLIC_SENTRY_DSN environment variable.
 * Source maps are uploaded automatically by the Sentry Expo plugin during EAS builds.
 *
 * Privacy:
 * - sendDefaultPii: false (no emails, IPs, or personal data)
 * - No health data, tokens, or credentials are ever attached to events
 * - User identified by anonymous Supabase user ID only
 */
import * as Sentry from '@sentry/react-native';
import { Platform } from 'react-native';
import Constants from 'expo-constants';

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN || 'https://7bf05e2b68df2f97b484ab4ac59d26cd@o4511833391890432.ingest.de.sentry.io/4511833435603024';

const appVersion = Constants.expoConfig?.version ?? '1.0.1';
const buildNumber = Platform.OS === 'ios'
  ? Constants.expoConfig?.ios?.buildNumber ?? '0'
  : String(Constants.expoConfig?.android?.versionCode ?? 0);

export function initSentry() {
  if (!DSN) {
    if (__DEV__) console.log('[Sentry] No DSN configured, skipping init');
    // Also log in production so we can detect misconfiguration via native crash logs
    console.warn('[Sentry] DSN not configured — crash reporting disabled');
    return;
  }
  console.log('[Sentry] Initializing with DSN (first 20 chars):', DSN.slice(0, 20) + '...');

  Sentry.init({
    dsn: DSN,
    release: `app.crescen@${appVersion}+${buildNumber}`,
    dist: buildNumber,
    environment: __DEV__ ? 'development' : 'production',

    // Ring buffer de breadcrumbs (default 100). Subido a 200 para no evictar el contexto
    // temprano de la sesión (auth/initial-load/wearable-debug) antes de que un evento lo arrastre.
    maxBreadcrumbs: 200,

    // Privacy: never send PII automatically
    sendDefaultPii: false,

    // Native frames tracking (iOS/Android only)
    enableNativeFramesTracking: Platform.OS !== 'web',

    // Performance — light sampling for production
    tracesSampleRate: __DEV__ ? 1.0 : 0.1,

    // Filter breadcrumbs: remove text input content
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.category === 'ui.input' || breadcrumb.category === 'ui.click') {
        if (breadcrumb.data) {
          delete breadcrumb.data.value;
          delete breadcrumb.data.text;
        }
      }
      return breadcrumb;
    },

    // Filter events: remove any accidentally attached sensitive data
    beforeSend(event) {
      if (event.request?.url) {
        event.request.url = event.request.url.split('?')[0];
      }
      return event;
    },
  });
}

/**
 * Set user context (anonymous identifier only).
 * Call after successful authentication.
 */
export function setSentryUser(userId: string, isNutri: boolean, wearableSource: string | null) {
  Sentry.setUser({ id: userId });
  Sentry.setTag('user.role', isNutri ? 'nutri' : 'individual');
  Sentry.setTag('wearable.source', wearableSource ?? 'none');
}

/**
 * Clear user context on logout.
 */
export function clearSentryUser() {
  Sentry.setUser(null);
}

/**
 * Capture an error with appropriate level and context.
 * Use for manual error reporting in critical paths.
 */
export function captureError(
  error: Error | string,
  context?: { level?: 'error' | 'warning'; tags?: Record<string, string>; extra?: Record<string, any> }
) {
  const { level = 'error', tags, extra } = context ?? {};

  if (__DEV__) {
    const prefix = level === 'warning' ? '[WARN]' : '[ERROR]';
    console.log(`${prefix} captureError:`, typeof error === 'string' ? error : error.message, tags ? tags : '', extra ? extra : '');
  }

  Sentry.withScope((scope) => {
    scope.setLevel(level);
    if (tags) Object.entries(tags).forEach(([k, v]) => scope.setTag(k, v));
    if (extra) Object.entries(extra).forEach(([k, v]) => scope.setExtra(k, v));

    if (typeof error === 'string') {
      Sentry.captureMessage(error, level);
    } else {
      Sentry.captureException(error);
    }
  });
}

/**
 * addBreadcrumb wrapper — logs to console in __DEV__ so breadcrumbs are
 * visible in the browser without a Sentry DSN configured.
 */
export function addBreadcrumb(crumb: { category?: string; message?: string; level?: string; data?: Record<string, any> }) {
  if (__DEV__) {
    const tag = crumb.category ? `[${crumb.category}]` : '[breadcrumb]';
    console.log(tag, crumb.message, crumb.data ? crumb.data : '');
  }
  Sentry.addBreadcrumb(crumb as any);
}

export { Sentry };
