import { useState, useEffect } from 'react';
import { Platform } from 'react-native';
import { getSleepMinutes, getSleepLast7Nights } from '../services/healthConnectService';
import { NON_WHOOP_SOURCES_ENABLED } from '../config/featureFlags';

export interface HealthConnectSleepData {
  todayMinutes: number | null;
  last7: (number | null)[];
  avgMinutes: number | null;
  loading: boolean;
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
  const [data, setData] = useState<HealthConnectSleepData>({
    todayMinutes: null,
    last7: Array(7).fill(null),
    avgMinutes: null,
    loading: true,
  });

  useEffect(() => {
    // Gate: solo Android + fuente Health Connect + feature flag encendido.
    // Si no aplica, no-op silencioso (no consulta HC, no reporta a Sentry).
    if (Platform.OS !== 'android' || !NON_WHOOP_SOURCES_ENABLED || source !== 'health_connect') {
      setData(prev => ({ ...prev, loading: false }));
      return;
    }

    async function load() {
      try {
        // Today's sleep: from yesterday 18:00 to now
        const now = new Date();
        const yesterdayEvening = new Date(now);
        yesterdayEvening.setDate(yesterdayEvening.getDate() - 1);
        yesterdayEvening.setHours(18, 0, 0, 0);

        const todayMinutes = await getSleepMinutes(yesterdayEvening, now);

        // Last 7 nights sparkline
        const last7 = await getSleepLast7Nights();

        // Average (excluding null/0)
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
      }
    }

    load();
  }, [source]);

  return data;
}
