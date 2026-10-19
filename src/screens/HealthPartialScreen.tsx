import React, { useState, useEffect, useRef } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Platform, AppState, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Polygon, Text as SvgText } from 'react-native-svg';
import { captureError } from '../lib/sentry';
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
  /** Re-run permission/data check without showing native dialog. Updates perms/activeCount via hook. */
  onRevalidate?: () => Promise<'granted_all' | 'core_met' | 'granted_some' | 'denied' | 'unavailable'>;
}

type MetricRow = { id: keyof HealthPerms; label: string; core?: boolean };

const METRICS: MetricRow[] = [
  { id: 'sleep', label: 'Sueño' },
  { id: 'active', label: 'Gasto por movimiento', core: true },
  { id: 'basal', label: 'Gasto en reposo', core: true },
];

export function HealthPartialScreen({ perms, activeCount, onOpenSettings, onContinue, onChangeWearable, onSkip, onRevalidate }: Props) {
  const insets = useSafeAreaInsets();
  const coreMetricsMissing = (
    perms.active !== 'active' ||
    perms.basal !== 'active'
  );

  // ─── Revalidation state ─────────────────────────────────────────────────────
  const [revalidating, setRevalidating] = useState(false);
  const [revalidateMsg, setRevalidateMsg] = useState<string | null>(null);
  const wentToSettingsRef = useRef(false);

  // Revalidate function — used by both foreground listener and manual button
  const doRevalidate = async () => {
    if (!onRevalidate || revalidating) return;
    setRevalidating(true);
    setRevalidateMsg(null);
    try {
      const result = await onRevalidate();
      if (result === 'granted_all') {
        setRevalidateMsg('✓ Todos los permisos activos');
      } else if (result === 'granted_some') {
        // perms prop will update via parent hook — check if core improved
        setRevalidateMsg(null); // UI will re-render with new perms from hook
      } else if (result === 'denied') {
        setRevalidateMsg('Sin cambios. Verifica que los permisos estén activos.');
      } else {
        setRevalidateMsg('No se pudo verificar.');
      }
    } catch (e) {
      captureError(e instanceof Error ? e : new Error(String(e)), { level: 'warning', tags: { source: 'health_revalidate' } });
      setRevalidateMsg('Error al verificar. Intenta de nuevo.');
    }
    setRevalidating(false);
  };

  // AppState listener: revalidate when returning from Settings
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && wentToSettingsRef.current) {
        wentToSettingsRef.current = false;
        doRevalidate();
      }
    });
    return () => sub.remove();
  }, [onRevalidate]);

  // Wrap onOpenSettings to set the flag
  const handleOpenSettings = () => {
    wentToSettingsRef.current = true;
    setRevalidateMsg(null);
    onOpenSettings();
  };

  return (
    <View style={st.container}>
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        {/* Tile amber */}
        <View style={st.tile}>
          <Svg width={28} height={28} viewBox="0 0 24 24">
            <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" />
            <SvgText x={12} y={16} textAnchor="middle" fill={colors.warn} fontSize={12} fontWeight="bold">!</SvgText>
          </Svg>
          <Text style={st.tileExcl}>!</Text>
        </View>

        <Text style={st.title}>Acceso parcial</Text>
        <Text style={st.subtitle}>
          {coreMetricsMissing
            ? 'Faltan datos de gasto por movimiento o gasto en reposo. Sin ambos, el gasto total queda incompleto y el balance no es confiable.'
            : 'Gasto por movimiento y en reposo detectados. Falta el sueño, que usamos para contabilizar el gasto en reposo de esas horas; sin él, el balance puede quedar subestimado.'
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

        {/* Note — brief, complementary to the red banner */}
        <View style={st.note}>
          <Svg width={14} height={14} viewBox="0 0 24 24">
            <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" />
          </Svg>
          <Text style={st.noteText}>
            Las métricas sin datos pueden tardar en aparecer si tu reloj no sincronizó recientemente.{' '}
            {Platform.OS === 'android'
              ? 'Abre tu app de wearable para forzar una sincronización con Health Connect.'
              : 'Abre la app Salud para confirmar que los datos existan.'}
          </Text>
        </View>

        {/* Sleep guide — core OK but sleep missing. Covers BOTH causes without asserting
            which (HealthKit can't tell permission-denied from no-data for reads): review the
            Sleep permission, and if it's on, sleep up is recorded from the device, not the app. */}
        {!coreMetricsMissing && perms.sleep !== 'active' && (
          <View style={[st.note, { marginTop: 12 }]}>
            <Svg width={14} height={14} viewBox="0 0 24 24">
              <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" />
            </Svg>
            <Text style={st.noteText}>
              <Text style={{ fontWeight: '700', color: colors.textPrimary }}>Para sumar el sueño:</Text>{'\n'}
              · Revisa que el permiso de Sueño esté activo en Ajustes › Salud › Acceso de apps › Crescen.{'\n'}
              · Si ya está activo, duerme con el reloj puesto: el sueño se registra desde el dispositivo, no desde la app.
            </Text>
          </View>
        )}

        {/* Core metrics warning — covers both causes: permission denied OR sync pending */}
        {coreMetricsMissing && (
          <View style={[st.note, { marginTop: 12, borderColor: 'rgba(226,35,26,0.3)', backgroundColor: 'rgba(226,35,26,0.07)' }]}>
            <Svg width={14} height={14} viewBox="0 0 24 24">
              <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinejoin="round" />
            </Svg>
            <Text style={[st.noteText, { color: colors.textSecondary }]}>
              Crescen necesita <Text style={{ fontWeight: '700', color: colors.textPrimary }}>Gasto por movimiento y Gasto en reposo</Text> para calcular tu gasto energético total.{'\n\n'}
              Si ya concediste los permisos, es posible que tu reloj aún no haya sincronizado datos con {Platform.OS === 'android' ? 'Health Connect' : 'Apple Salud'}. Espera unos minutos y toca "Verificar de nuevo".{'\n\n'}
              Si no los has concedido, toca "Verificar en Ajustes" y actívalos.
            </Text>
          </View>
        )}

        {/* Revalidation feedback */}
        {revalidating && (
          <View style={{ alignItems: 'center', marginTop: 16 }}>
            <ActivityIndicator size="small" color={colors.brand} />
            <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 6, fontFamily: 'Inter' }}>Verificando permisos...</Text>
          </View>
        )}
        {!revalidating && revalidateMsg && (
          <Text style={{ fontSize: 13, color: revalidateMsg.startsWith('✓') ? colors.ok : colors.warn, textAlign: 'center', marginTop: 16, fontFamily: 'Inter' }}>
            {revalidateMsg}
          </Text>
        )}
      </ScrollView>

      {/* Footer */}
      <View style={[st.footer, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        {!coreMetricsMissing ? (
          /* Core OK: primary CTA to continue with wearable connected. When sleep is still
             missing, offer a secondary path to Settings (opens the Health app — iOS can't
             deep-link to the app's exact permission sheet, so the guide text above stays). */
          <>
            <PrimaryButton label="Continuar" onPress={onContinue} />
            {perms.sleep !== 'active' && (
              <Pressable style={st.secondaryBtn} onPress={handleOpenSettings}>
                <Text style={[st.secondaryText, { color: colors.brandBlue }]}>Verificar en Ajustes de Salud</Text>
              </Pressable>
            )}
            <Pressable style={st.secondaryBtn} onPress={onChangeWearable}>
              <Text style={st.secondaryText}>Cambiar wearable</Text>
            </Pressable>
          </>
        ) : (
          /* Core missing: actions to resolve */
          <>
            <PrimaryButton label={Platform.OS === 'android' ? 'Verificar en Ajustes' : 'Verificar en Ajustes de Salud'} onPress={handleOpenSettings} />
            {onRevalidate && (
              <Pressable style={st.secondaryBtn} onPress={doRevalidate} disabled={revalidating}>
                <Text style={[st.secondaryText, { color: colors.brandBlue }]}>Verificar de nuevo</Text>
              </Pressable>
            )}
            <Pressable style={st.secondaryBtn} onPress={onChangeWearable}>
              <Text style={st.secondaryText}>Cambiar wearable</Text>
            </Pressable>
            <Pressable style={st.secondaryBtn} onPress={onSkip || onContinue}>
              <Text style={[st.secondaryText, { color: colors.textFaint }]}>Continuar sin wearable</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: space.xl, paddingBottom: 240 },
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
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: space.xl, backgroundColor: colors.bgScreen, gap: 10 },
  secondaryBtn: { alignItems: 'center', paddingVertical: 10 },
  secondaryText: { fontSize: 14, color: colors.textMuted },
});
