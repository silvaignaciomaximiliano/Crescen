import { useState, useEffect, useCallback } from 'react';
import { Platform } from 'react-native';
import { getSleep, SleepSample } from '../services/healthKitService';
import { NON_WHOOP_SOURCES_ENABLED } from '../config/featureFlags';

export interface AppleSleepData {
  todayMinutes: number | null;
  last7: (number | null)[];  // 7 values, index 6 = most recent night
  avgMinutes: number | null;
  loading: boolean;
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
      // Only count Asleep/InBed (value contains "Asleep" or "InBed" in react-native-health)
      const isAsleep = s.value === 'ASLEEP' || s.value === 'INBED' || s.value === 'asleep' || s.value === 'inBed' || s.value === 'InBed';
      if (!isAsleep && s.value !== 'ASLEEP') continue;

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
  const [data, setData] = useState<AppleSleepData>({
    todayMinutes: null,
    last7: Array(7).fill(null),
    avgMinutes: null,
    loading: true,
  });

  useEffect(() => {
    // Gate: solo iOS + fuente Apple + feature flag encendido. Si no aplica, no-op silencioso.
    if (Platform.OS !== 'ios' || !NON_WHOOP_SOURCES_ENABLED || source !== 'apple') {
      setData(prev => ({ ...prev, loading: false }));
      return;
    }

    async function load() {
      try {
        const now = new Date();
        const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
        const samples = await getSleep(sevenDaysAgo, now);

        const nights = groupByNight(samples, 7);
        const todayMinutes = nights[6]; // most recent night

        // Calculate average (excluding null)
        const validNights = nights.filter((n): n is number => n !== null && n > 0);
        const avgMinutes = validNights.length > 0
          ? Math.round(validNights.reduce((s, n) => s + n, 0) / validNights.length)
          : null;

        setData({ todayMinutes, last7: nights, avgMinutes, loading: false });
      } catch {
        setData(prev => ({ ...prev, loading: false }));
      }
    }

    load();
  }, [source]);

  return data;
}
