/**
 * Resolve the provider for daily_energy_summaries from the active health source.
 *
 * This is the SINGLE source of truth for mapping HealthSource → summary provider.
 * Returns null if the source is not resolved yet — callers MUST NOT write to the
 * table when this returns null.
 *
 * Explicit mapping, no fallback defaults:
 * - 'whoop'          → 'whoop'
 * - 'apple'          → 'apple'           (iOS HealthKit)
 * - 'health_connect' → 'health_connect'  (Android Health Connect)
 * - null or any other value → null (not resolved, do NOT write)
 */
import type { HealthSource } from '../../hooks/useHealthKit';
import type { ActiveDay } from './types';

export function resolveProvider(source: HealthSource): ActiveDay['provider'] | null {
  if (source === 'whoop') return 'whoop';
  if (source === 'apple') return 'apple';
  if (source === 'health_connect') return 'health_connect';
  // source is null or an unexpected value → not resolved
  return null;
}
