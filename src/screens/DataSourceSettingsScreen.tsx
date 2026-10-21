import React from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Platform } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { HealthPerms, MetricStatus } from '../hooks/useHealthKit';

interface Props {
  source: 'whoop' | 'apple' | 'health_connect' | null;
  wearableModel?: string;
  perms: HealthPerms;
  activeCount: number;
  onBack: () => void;
  onSyncNow: () => void;
  onDisconnect: () => void;
}

const WHOOP_METRICS = [
  { id: 'recovery', label: 'Recovery' },
  { id: 'sleep', label: 'Sueño' },
  { id: 'strain', label: 'Strain' },
  { id: 'kcal', label: 'Calorías quemadas' },
  { id: 'hrv', label: 'HRV' },
  { id: 'hr', label: 'Frecuencia cardíaca' },
];

const APPLE_METRICS: { id: keyof HealthPerms; label: string }[] = [
  { id: 'sleep', label: 'Sueño' },
  { id: 'active', label: 'Calorías activas' },
  { id: 'basal', label: 'Calorías basales' },
];

export function DataSourceSettingsScreen({ source, wearableModel, perms, activeCount, onBack, onSyncNow, onDisconnect }: Props) {
  const brandName = source === 'apple' ? 'Apple Watch' : source === 'health_connect' ? 'Health Connect' : source === 'whoop' ? 'Whoop' : 'Sin conexión';
  const metrics = (source === 'apple' || source === 'health_connect') ? APPLE_METRICS : WHOOP_METRICS;
  const metricsCount = source === 'whoop' ? 6 : activeCount;

  return (
    <View style={st.container}>
      {/* Header */}
      <View style={st.header}>
        {Platform.OS !== 'android' && (
          <Pressable onPress={onBack} hitSlop={12} style={st.backBtn}>
            <Svg width={10} height={16} viewBox="0 0 10 16"><Path d="M9 1L1 8l8 7" fill="none" stroke={colors.textSecondary} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
          </Pressable>
        )}
        {Platform.OS === 'android' && <View style={{ width: 32 }} />}
        <Text style={st.headerTitle}>Datos</Text>
        <View style={{ width: 32 }} />
      </View>

      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        {/* Active source card */}
        <Text style={st.sectionLabel}>FUENTE ACTIVA</Text>
        <View style={st.sourceCard}>
          <View style={st.sourceRow}>
            <View style={{ flex: 1 }}>
              {/* Show "· {model}" only for a real brand; "Otro wearable" is a generic label that
                  adds nothing after the source name (would read "Health Connect · Otro wearable"). */}
              <Text style={st.sourceName}>{brandName}{wearableModel && wearableModel !== 'Otro wearable' ? ` · ${wearableModel}` : ''}</Text>
              <Text style={st.sourceSub}>{source ? '✓ Conectado' : 'Sin conexión'}</Text>
            </View>
          </View>
        </View>

        {/* Shared data */}
        <Text style={st.sectionLabel}>DATOS COMPARTIDOS · {metricsCount} DE {metrics.length}</Text>
        <View style={st.card}>
          {metrics.map((m, i) => {
            // For Whoop all are always ON when connected
            const isActive = source === 'whoop' ? true : perms[m.id as keyof HealthPerms] === 'active';
            return (
              <View key={m.id} style={[st.metricRow, i < metrics.length - 1 && st.metricBorder]}>
                <Text style={st.metricLabel}>{m.label}</Text>
                <Text style={[st.metricStatus, isActive ? { color: colors.ok } : { color: colors.textMuted }]}>
                  {isActive ? 'ON' : 'SIN DATOS'}
                </Text>
              </View>
            );
          })}
        </View>
        {(source === 'apple' || source === 'health_connect') && (
          <Text style={st.caption}>
            {source === 'apple'
              ? 'Estos permisos los controla iOS. Para cambiarlos: Ajustes › Salud › Crescen.'
              : 'Estos permisos los controla Health Connect. Para cambiarlos: Ajustes › Health Connect › Crescen.'}
          </Text>
        )}

        {/* Actions */}
        <Text style={st.sectionLabel}>ACCIONES</Text>
        <View style={st.card}>
          <Pressable style={[st.actionRow, st.actionBorder]} onPress={onSyncNow}>
            <Text style={st.actionText}>Sincronizar</Text>
            <Text style={st.actionChevron}>›</Text>
          </Pressable>
          <Pressable style={st.actionRow} onPress={onDisconnect}>
            <Text style={[st.actionText, { color: colors.brand }]}>Desconectar</Text>
            <Text style={[st.actionChevron, { color: colors.brand }]}>›</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border },
  backBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' },
  content: { padding: space.xl, gap: 8 },
  sectionLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase', marginTop: 16, marginBottom: 8 },
  sourceCard: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.brand, borderRadius: radius.card, padding: 16 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sourceName: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' },
  sourceSub: { fontSize: 12, color: colors.ok, marginTop: 2, fontFamily: 'Inter' },
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card },
  metricRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14 },
  metricBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  metricLabel: { fontSize: 14, color: colors.textPrimary, fontFamily: 'Inter' },
  metricStatus: { fontSize: 11, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5 },
  caption: { fontSize: 11, color: colors.textFaint, lineHeight: 17, marginTop: 4, fontFamily: 'Inter' },
  actionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14 },
  actionBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  actionText: { fontSize: 15, color: colors.textPrimary, fontFamily: 'Inter' },
  actionChevron: { fontSize: 18, color: colors.textFaint },
});
