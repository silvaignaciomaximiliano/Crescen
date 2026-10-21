import { useState, useEffect, useCallback, useRef } from 'react';
import { Platform, AppState } from 'react-native';
import { getSleepMinutes, getSleepLast7Nights } from '../services/healthConnectService';
import { HEALTH_CONNECT_ENABLED } from '../config/featureFlags';

export interface HealthConnectSleepData {
  todayMinutes: number | null;
  last7: (number | null)[];
  avgMinutes: number | null;
  loading: boolean;
  /**
   * Re-read sleep from Health Connect on demand (pull-to-refresh / foreground). Does NOT flip
   * `loading` — refreshes values in place so the sleep banner doesn't blink. Same as the Apple
   * hook; the "read once at mount and nothing refreshes it" bug was identical here.
   */
  reload: () => Promise<void>;
}

/**
 * Hook for Health Connect sleep data on Android.
 * Returns today's sleep minutes + last 7 nights sparkline.
 * No-op on non-Android platforms.
 */
/**
 * @param source active wearable source. Health Connect solo se consulta si la fuente
 *   ES health_connect (y con el flag encendido). Con Whoop (o el flag apagado) es no-op:
 *   no tiene sentido leer HC ni ensuciar Sentry con fallos de una fuente que no se usa.
 */
export function useHealthConnectSleep(source?: string | null): HealthConnectSleepData {
  const [data, setData] = useState<Omit<HealthConnectSleepData, 'reload'>>({
    todayMinutes: null,
    last7: Array(7).fill(null),
    avgMinutes: null,
    loading: true,
  });
  // Prevents overlapping reads (foreground + pull-to-refresh). getSleepMinutes + 7-night
  // sparkline aren't free to double-run.
  const loadingRef = useRef(false);

  // Stable loader. Updates values in place; never sets loading:true (would blink the banner).
  const reload = useCallback(async () => {
    if (Platform.OS !== 'android' || !HEALTH_CONNECT_ENABLED || source !== 'health_connect') {
      setData(prev => ({ ...prev, loading: false }));
      return;
    }
    if (loadingRef.current) return; // read already in flight — skip
    loadingRef.current = true;
    try {
      // Today's sleep: from yesterday 18:00 to now
      const now = new Date();
      const yesterdayEvening = new Date(now);
      yesterdayEvening.setDate(yesterdayEvening.getDate() - 1);
      yesterdayEvening.setHours(18, 0, 0, 0);

      const todayMinutes = await getSleepMinutes(yesterdayEvening, now);
      const last7 = await getSleepLast7Nights();

      const validNights = last7.filter((n): n is number => n !== null && n > 0);
      const avgMinutes = validNights.length > 0
        ? Math.round(validNights.reduce((s, n) => s + n, 0) / validNights.length)
        : null;

      setData({
        todayMinutes: todayMinutes > 0 ? todayMinutes : null,
        last7,
        avgMinutes,
        loading: false,
      });
    } catch {
      setData(prev => ({ ...prev, loading: false }));
    } finally {
      loadingRef.current = false;
    }
  }, [source]);

  // Initial read when the source becomes Health Connect (or re-runs if source changes).
  useEffect(() => { reload(); }, [reload]);

  // Re-read on foreground: the user may have granted/adjusted the sleep permission in Settings
  // and come back. Encapsulated here; cleaned up on unmount. loadingRef avoids doubling.
  useEffect(() => {
    if (Platform.OS !== 'android' || !HEALTH_CONNECT_ENABLED || source !== 'health_connect') return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload();
    });
    return () => sub.remove();
  }, [source, reload]);

  return { ...data, reload };
}
