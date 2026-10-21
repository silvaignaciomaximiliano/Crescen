import { useState, useEffect, useCallback, useRef } from 'react';
import { Platform, AppState } from 'react-native';
import { getSleep, SleepSample } from '../services/healthKitService';
import { reportEvent } from '../lib/sentryReport';
import { APPLE_HEALTH_ENABLED } from '../config/featureFlags';

export interface AppleSleepData {
  todayMinutes: number | null;
  last7: (number | null)[];  // 7 values, index 6 = most recent night
  avgMinutes: number | null;
  loading: boolean;
  /**
   * Re-read sleep from HealthKit on demand (pull-to-refresh / foreground). Does NOT flip
   * `loading` — it refreshes the values in place so the sleep banner doesn't blink
   * (shown→loading→shown). `loading` stays meaning "first read not done yet".
   */
  reload: () => Promise<void>;
}

/**
 * Does this sleep sample count as "asleep" (or in bed)? Accepts BOTH formats, because the lib
 * version / platform can return either:
 *   - STRING: "ASLEEP", "INBED", "ASLEEP_CORE", "ASLEEP_DEEP", "ASLEEP_REM" (react-native-health
 *     style) — matched case-insensitively by substring ("asleep"/"inbed").
 *   - ENUM NUMBER (HKCategoryValueSleepAnalysis, @kingstinct v14), stringified by the service:
 *     "0"=inBed, "1"=asleepUnspecified, "3"=asleepCore, "4"=asleepDeep, "5"=asleepREM. "2"=awake
 *     is EXCLUDED. The old filter only checked the string words, so if the lib returns numbers it
 *     discarded everything → sleep never appeared. This accepts both so it works either way.
 */
const ASLEEP_ENUM = new Set(['0', '1', '3', '4', '5']); // inBed + asleep*; excludes 2 (awake)
export function isAsleepValue(value: string): boolean {
  const v = String(value).toLowerCase();
  if (v.includes('asleep') || v.includes('inbed') || v.includes('in_bed')) return true;
  return ASLEEP_ENUM.has(v);
}

/**
 * Groups sleep samples into nights (18:00 to 18:00 next day).
 * Returns total sleep minutes per night for the last 7 nights.
 */
function groupByNight(samples: SleepSample[], days: number): (number | null)[] {
  const now = new Date();
  const nights: (number | null)[] = Array(days).fill(null);

  for (let i = 0; i < days; i++) {
    // Night boundary: day (i days ago) 18:00 → next day 18:00
    const nightStart = new Date(now);
    nightStart.setDate(nightStart.getDate() - i);
    nightStart.setHours(18, 0, 0, 0);
    const prevDay = new Date(nightStart);
    prevDay.setDate(prevDay.getDate() - 1);
    prevDay.setHours(18, 0, 0, 0);

    // Find samples that overlap with this night window (prevDay 18:00 → nightStart 18:00 is actually "night i")
    // Actually: night "i days ago" means we slept from (i+1 days ago 18:00) to (i days ago 18:00)
    const windowStart = prevDay;
    const windowEnd = nightStart;

    let totalMinutes = 0;
    let hasSamples = false;

    for (const s of samples) {
      const sStart = new Date(s.startDate);
      const sEnd = new Date(s.endDate);
      if (!isAsleepValue(s.value)) continue;

      // Check overlap with window
      if (sEnd > windowStart && sStart < windowEnd) {
        const overlapStart = sStart > windowStart ? sStart : windowStart;
        const overlapEnd = sEnd < windowEnd ? sEnd : windowEnd;
        const mins = (overlapEnd.getTime() - overlapStart.getTime()) / 60000;
        if (mins > 0) {
          totalMinutes += mins;
          hasSamples = true;
        }
      }
    }

    // Store in reverse order so index 0 = oldest, index 6 = most recent
    nights[days - 1 - i] = hasSamples ? Math.round(totalMinutes) : null;
  }

  return nights;
}

/**
 * @param source active wearable source. Apple Health solo se consulta si la fuente
 *   ES apple (y con el flag encendido). Con Whoop (o el flag apagado) es no-op:
 *   no tiene sentido leer HealthKit de una fuente que no se usa.
 */
export function useAppleSleep(source?: string | null): AppleSleepData {
  const [data, setData] = useState<Omit<AppleSleepData, 'reload'>>({
    todayMinutes: null,
    last7: Array(7).fill(null),
    avgMinutes: null,
    loading: true,
  });
  // Prevents overlapping reads (foreground + pull-to-refresh near-simultaneous). A second
  // reload while one is in flight is skipped — getSleep queries 7 days, not cheap to double-run.
  const loadingRef = useRef(false);

  // Stable loader. Reads sleep and updates values in place. Does NOT set loading:true — the
  // banner reads `loading`, and flipping it mid-reload would blink the alert off and on.
  // `loading` only ever goes true→false, on the very first read.
  const reload = useCallback(async () => {
    // Gate: solo iOS + fuente Apple + feature flag encendido. Si no aplica, no-op silencioso
    // (y marcar loading:false para no quedar "cargando" para siempre con otra fuente).
    if (Platform.OS !== 'ios' || !APPLE_HEALTH_ENABLED || source !== 'apple') {
      setData(prev => ({ ...prev, loading: false }));
      return;
    }
    if (loadingRef.current) return; // read already in flight — skip
    loadingRef.current = true;
    try {
      const now = new Date();
      const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
      const samples = await getSleep(sevenDaysAgo, now);

      // DIAGNOSTIC (remove once confirmed): how many of the 7-day samples the dual-format filter
      // accepts vs discards. If `matched` jumps from 0 (old string-only filter) to >0, the enum
      // hypothesis was right and this filter fixed it. Reported once per reload.
      const matched = samples.filter(s => isAsleepValue(s.value)).length;
      reportEvent({
        flow: 'sync', level: 'info',
        title: '[HEALTH DIAG] sleep filter match',
        provider: 'apple', outcome: 'ok',
        fingerprint: ['apple-sleep-filter-diag'],
        extra: { total: samples.length, matched, discarded: samples.length - matched, firstValues: samples.slice(0, 3).map(s => s.value) },
      });

      const nights = groupByNight(samples, 7);
      const todayMinutes = nights[6]; // most recent night

      const validNights = nights.filter((n): n is number => n !== null && n > 0);
      const avgMinutes = validNights.length > 0
        ? Math.round(validNights.reduce((s, n) => s + n, 0) / validNights.length)
        : null;

      setData({ todayMinutes, last7: nights, avgMinutes, loading: false });
    } catch {
      setData(prev => ({ ...prev, loading: false }));
    } finally {
      loadingRef.current = false;
    }
  }, [source]);

  // Initial read when the source becomes Apple (or re-runs if source changes).
  useEffect(() => { reload(); }, [reload]);

  // Re-read on foreground: the user may have changed the Sleep permission (off→on, or
  // limited→full history) in Settings and come back. Encapsulated here so any consumer of the
  // hook benefits; cleaned up on unmount. The loadingRef prevents doubling with pull-to-refresh.
  useEffect(() => {
    if (Platform.OS !== 'ios' || !APPLE_HEALTH_ENABLED || source !== 'apple') return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload();
    });
    return () => sub.remove();
  }, [source, reload]);

  return { ...data, reload };
}
