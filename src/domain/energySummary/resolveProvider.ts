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
 * - source null + trackingMode 'target' → 'manual'  (modo objetivo, sin wearable)
 * - null or any other value → null (not resolved, do NOT write)
 *
 * MODO OBJETIVO (trackingMode='target'): un usuario sin wearable que sigue un objetivo de calorías
 * NO tiene source de salud (source null), pero SÍ debe tener días (modelo calendario) → provider
 * 'manual'. Esto es lo que lo saca del Guard2 de ensureCurrentDayRow (antes source null → null →
 * bloqueado, sin días). Whoop/Apple/HC NO dependen de trackingMode: su source gobierna, el
 * trackingMode solo decide el caso "source null".
 */
import type { HealthSource } from '../../hooks/useHealthKit';
import type { ActiveDay } from './types';

export function resolveProvider(
  source: HealthSource,
  trackingMode?: 'wearable' | 'target',
): ActiveDay['provider'] | null {
  if (source === 'whoop') return 'whoop';
  if (source === 'apple') return 'apple';
  if (source === 'health_connect') return 'health_connect';
  // source null: solo en modo objetivo resuelve a 'manual' (calendario, sin wearable).
  if (source == null && trackingMode === 'target') return 'manual';
  // source is null (modo wearable, aún sin elegir) or an unexpected value → not resolved
  return null;
}
