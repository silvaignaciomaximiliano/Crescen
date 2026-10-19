import React from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { MetricId } from '../services/healthKitService';
import { SyncProgress } from '../hooks/useHealthKit';

interface Props {
  syncProgress: SyncProgress;
  /** Brand selected by user (e.g. "Garmin", "Apple Watch") */
  brand?: string;
}

const METRIC_LABELS: Record<MetricId, string> = {
  hr: 'Frecuencia cardíaca',
  hrv: 'Variabilidad cardíaca',
  sleep: 'Sueño',
  active: 'Gasto por movimiento',
  basal: 'Gasto en reposo',
  spo2: 'SpO\u2082',
};

/** Only show the metrics that startSync actually processes (iOS: 3, Android: varies) */
const SYNCED_METRICS: MetricId[] = ['sleep', 'active', 'basal'];

export function HealthSyncingScreen({ syncProgress, brand }: Props) {
  const pct = Math.round((syncProgress.completed.length / syncProgress.total) * 100);
  // iOS fallback names the DEVICE ("Apple Watch"), consistent with the other screens.
  // (This screen no longer renders in the iOS flow, but keep the naming aligned.)
  const sourceName = Platform.OS === 'android' ? 'Health Connect' : 'Apple Watch';
  const displayBrand = brand || sourceName;

  return (
    <View style={st.container}>
      {/* Spinner */}
      <View style={st.spinnerWrap}>
        <ActivityIndicator size="large" color={colors.brand} />
        <View style={st.heartOverlay}>
          <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </View>
      </View>

      <Text style={st.title}>Sincronizando tu salud...</Text>
      <Text style={st.subtitle}>Sincronizando tus últimos 30 días desde {displayBrand}.</Text>

      {/* Checklist */}
      <View style={st.card}>
        {SYNCED_METRICS.map((id, i) => {
          const done = syncProgress.completed.includes(id);
          return (
            <View key={id} style={[st.row, i < SYNCED_METRICS.length - 1 && st.rowBorder]}>
              <View style={[st.badge, done && st.badgeDone]}>
                {done ? <Text style={st.badgeCheck}>✓</Text> : <View style={st.badgeRing} />}
              </View>
              <Text style={[st.metricName, done && { color: colors.textPrimary }]}>{METRIC_LABELS[id]}</Text>
            </View>
          );
        })}
      </View>

      {/* Progress bar */}
      <View style={st.progressTrack}>
        <View style={[st.progressFill, { width: `${pct}%` }]} />
      </View>
      <Text style={st.caption}>No cierres la app</Text>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen, padding: space.xl, justifyContent: 'center', alignItems: 'center' },
  spinnerWrap: { width: 80, height: 80, alignItems: 'center', justifyContent: 'center', marginBottom: 24 },
  heartOverlay: { position: 'absolute' },
  title: { fontSize: 20, fontWeight: '700', color: colors.textPrimary, marginBottom: 8, textAlign: 'center', fontFamily: 'Inter' },
  subtitle: { fontSize: 14, color: colors.textMuted, marginBottom: 28, textAlign: 'center', fontFamily: 'Inter' },
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, width: '100%', marginBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  badge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.05)' },
  badgeDone: { backgroundColor: 'rgba(47,191,113,0.16)' },
  badgeCheck: { fontSize: 13, color: colors.ok, fontWeight: '700' },
  badgeRing: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors.borderStrong },
  metricName: { fontSize: 14, color: colors.textFaint, fontFamily: 'Inter' },
  progressTrack: { width: '100%', height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginBottom: 10 },
  progressFill: { height: '100%', backgroundColor: colors.brand, borderRadius: 2 },
  caption: { fontSize: 10, fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase' },
});
