import React from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Platform } from 'react-native';
import Svg, { Path, Polygon } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { HealthPerms, MetricStatus } from '../hooks/useHealthKit';

interface Props {
  perms: HealthPerms;
  activeCount: number;
  onOpenSettings: () => void;
  onContinue: () => void;
  onChangeWearable: () => void;
  onSkip?: () => void;
}

type MetricRow = { id: keyof HealthPerms; label: string; core?: boolean };

const METRICS: MetricRow[] = [
  { id: 'hr', label: 'Frecuencia cardíaca' },
  { id: 'hrv', label: 'Variabilidad (HRV)' },
  { id: 'sleep', label: 'Sueño' },
  { id: 'active', label: 'Calorías activas', core: true },
  { id: 'basal', label: 'Calorías basales', core: true },
  { id: 'spo2', label: 'Oxígeno en sangre' },
];

export function HealthPartialScreen({ perms, activeCount, onOpenSettings, onContinue, onChangeWearable, onSkip }: Props) {
  const coreMetricsMissing = (
    perms.active !== 'active' ||
    perms.basal !== 'active'
  );

  return (
    <View style={st.container}>
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        {/* Tile amber */}
        <View style={st.tile}>
          <Svg width={28} height={28} viewBox="0 0 24 24">
            <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" />
            <Text x={12} y={16} textAnchor="middle" fill={colors.warn} fontSize={12} fontWeight="bold">!</Text>
          </Svg>
          <Text style={st.tileExcl}>!</Text>
        </View>

        <Text style={st.title}>Acceso parcial</Text>
        <Text style={st.subtitle}>
          {coreMetricsMissing
            ? 'Faltan datos de calorías activas o basales. Sin ambas, el gasto total queda incompleto y el balance no es confiable.'
            : `Calorías activas y basales detectadas. Las demás métricas enriquecen la experiencia pero no son necesarias para el balance.`
          }
        </Text>

        {/* Metric list */}
        <View style={st.card}>
          {METRICS.map((m, i) => {
            const status = perms[m.id];
            const isActive = status === 'active';
            return (
              <View key={m.id} style={[st.row, i < METRICS.length - 1 && st.rowBorder]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={st.metricLabel}>{m.label}</Text>
                  {m.core && <Text style={{ fontSize: 9, color: colors.warn, fontFamily: 'JetBrains Mono', fontWeight: '700' }}>REQUERIDA</Text>}
                </View>
                <View style={[st.badge, isActive ? st.badgeActive : st.badgeNoData]}>
                  <Text style={[st.badgeGlyph, isActive ? st.glyphActive : st.glyphNoData]}>
                    {isActive ? '✓' : '–'}
                  </Text>
                  <Text style={[st.badgeText, isActive ? st.textActive : st.textNoData]}>
                    {isActive ? 'ACTIVO' : 'SIN DATOS'}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>

        {/* Note */}
        <View style={st.note}>
          <Svg width={14} height={14} viewBox="0 0 24 24">
            <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" />
          </Svg>
          <Text style={st.noteText}>
            No se encontraron datos para algunas métricas. Posibles causas: el permiso se concedió hace poco y aún no hay registros, tu dispositivo no mide ese tipo, o el reloj no sincronizó.{' '}
            {Platform.OS === 'android'
              ? 'Verifica en Ajustes › Apps › Health Connect que tu wearable tenga permisos de escritura activos.'
              : 'Verifica en la app Salud de iOS si los datos existen.'}
          </Text>
        </View>

        {/* Core metrics warning */}
        {coreMetricsMissing && (
          <View style={[st.note, { marginTop: 12, borderColor: 'rgba(226,35,26,0.3)', backgroundColor: 'rgba(226,35,26,0.07)' }]}>
            <Svg width={14} height={14} viewBox="0 0 24 24">
              <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinejoin="round" />
            </Svg>
            <Text style={[st.noteText, { color: colors.textSecondary }]}>
              Crescen necesita <Text style={{ fontWeight: '700', color: colors.textPrimary }}>Calorías activas y Calorías basales</Text> para calcular tu gasto energético total. Sin ambas, el balance calórico no es confiable.
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Footer — skip only, no partial connection */}
      <View style={st.footer}>
        <PrimaryButton label={Platform.OS === 'android' ? 'Verificar en Ajustes' : 'Verificar en Ajustes de Salud'} onPress={onOpenSettings} />
        <Pressable style={st.secondaryBtn} onPress={onChangeWearable}>
          <Text style={st.secondaryText}>Cambiar wearable</Text>
        </Pressable>
        <Pressable style={[st.secondaryBtn, { marginTop: 4 }]} onPress={onSkip || onContinue}>
          <Text style={[st.secondaryText, { color: colors.textFaint }]}>Continuar sin wearable</Text>
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: space.xl, paddingBottom: 200 },
  tile: { width: 62, height: 62, borderRadius: 18, backgroundColor: 'rgba(245,165,36,0.1)', alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  tileExcl: { position: 'absolute', fontSize: 18, fontWeight: '800', color: colors.warn },
  title: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  subtitle: { fontSize: 15, color: colors.textMuted, lineHeight: 22, marginBottom: 24, fontFamily: 'Inter' },
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  metricLabel: { fontSize: 14, color: colors.textPrimary, fontFamily: 'Inter' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6 },
  badgeActive: { backgroundColor: 'rgba(47,191,113,0.16)' },
  badgeNoData: { backgroundColor: 'rgba(138,147,162,0.10)' },
  badgeGlyph: { fontSize: 12, fontWeight: '700' },
  glyphActive: { color: colors.ok },
  glyphNoData: { color: colors.textMuted },
  badgeText: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5 },
  textActive: { color: colors.ok },
  textNoData: { color: colors.textMuted },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: 'rgba(245,165,36,0.07)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.2)', borderRadius: 12, padding: 14 },
  noteText: { fontSize: 13, color: colors.textSecondary, lineHeight: 20, flex: 1 },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: space.xl, backgroundColor: colors.bgScreen, gap: 12 },
  secondaryBtn: { alignItems: 'center', paddingVertical: 12 },
  secondaryText: { fontSize: 14, color: colors.textMuted },
});
