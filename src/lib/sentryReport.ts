/**
 * Sentry reporting layer with telemetry config gate.
 *
 * All instrumentation events pass through `reportEvent()`.
 * It checks `shouldReport(flow, level)` before sending.
 * Errors (level 'error') always bypass — cannot be silenced.
 *
 * Provides consistent tags, fingerprints, and titles for all events.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Sentry from '@sentry/react-native';
import { shouldReport, TelemetryFlow, TelemetryLevel } from './telemetryConfig';
import { addBreadcrumb } from './sentry';

const BUILD = Platform.OS === 'ios'
  ? Constants.expoConfig?.ios?.buildNumber ?? '0'
  : String(Constants.expoConfig?.android?.versionCode ?? 0);

const PLATFORM = Platform.OS as string;

export interface ReportOptions {
  flow: TelemetryFlow;
  level: TelemetryLevel;
  title: string;
  provider?: 'whoop' | 'apple' | 'health_connect' | 'ai' | 'none';
  outcome?: 'ok' | 'no_change' | 'no_data' | 'blocked' | 'failed' | 'skipped';
  fingerprint: string[];
  extra?: Record<string, any>;
  tags?: Record<string, string>;
}

/**
 * Report a telemetry event to Sentry, gated by telemetry config.
 * Always adds standard tags (flow, provider, platform, outcome, build).
 * Always respects fingerprint for grouping.
 *
 * Breadcrumbs are NOT gated — they're free and travel with the next event.
 */
export function reportEvent(opts: ReportOptions) {
  const { flow, level, title, provider = 'none', outcome = 'ok', fingerprint, extra, tags } = opts;

  // Gate: check if this event should be reported
  if (!shouldReport(flow, level)) {
    // Still log in DEV for debugging
    if (__DEV__) {
      console.log(`[telemetry-gated] SUPPRESSED: ${title} (flow=${flow}, level=${level})`);
    }
    return;
  }

  Sentry.withScope((scope) => {
    // Standard tags
    scope.setTag('flow', flow);
    scope.setTag('provider', provider);
    scope.setTag('platform', PLATFORM);
    scope.setTag('outcome', outcome);
    scope.setTag('build', BUILD);

    // Additional tags
    if (tags) Object.entries(tags).forEach(([k, v]) => scope.setTag(k, v));

    // Extra data
    if (extra) Object.entries(extra).forEach(([k, v]) => scope.setExtra(k, v));

    // Level
    scope.setLevel(level);

    // Fingerprint for grouping
    scope.setFingerprint(fingerprint);

    // Send as message (not exception) for info/warning
    Sentry.captureMessage(title, level);
  });

  if (__DEV__) {
    const prefix = level === 'error' ? '[ERROR]' : level === 'warning' ? '[WARN]' : '[INFO]';
    console.log(`[telemetry] ${prefix} ${title}`, extra || '');
  }
}

/**
 * Add a breadcrumb (always, regardless of config).
 * Breadcrumbs are free and travel with the next event.
 */
export function crumb(flow: TelemetryFlow, message: string, data?: Record<string, any>) {
  addBreadcrumb({ category: flow, message, level: 'info', data });
}
