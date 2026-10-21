import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Platform, Pressable, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect, Line, Circle } from 'react-native-svg';
import { colors, radius, space } from '../theme';

interface Props {
  onAllow: () => void;
  brand?: string;
  onBack?: () => void;
}

// Metric labels: neutral description + platform-specific hint where verified.
// Android hints: confirmed on Samsung Android 15 (build 48 capture).
// iOS hints: PENDING verification — left without hint until confirmed in device.
const METRICS = [
  { icon: 'sleep', label: 'Sueño', desc: 'Horas y calidad', hintAndroid: 'Sueño' },
  { icon: 'active', label: 'Gasto por movimiento', desc: 'Calorías de actividad', hintAndroid: 'Calorías activas quemadas' },
  { icon: 'basal', label: 'Gasto en reposo', desc: 'Metabolismo basal', hintAndroid: 'Total de calorías quemadas' },
];

function MetricIcon({ type }: { type: string }) {
  const s = colors.textSecondary;
  switch (type) {
    case 'heart': return <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="none" stroke={s} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
    case 'hrv': return <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M22 12h-4l-3 9L9 3l-3 9H2" fill="none" stroke={s} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
    case 'sleep': return <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" fill="none" stroke={s} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
    case 'active': return <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M13 2L3 14h9l-1 8 10-12h-9l1-8" fill="none" stroke={s} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
    case 'basal': return <Svg width={20} height={20} viewBox="0 0 24 24"><Circle cx={12} cy={12} r={10} fill="none" stroke={s} strokeWidth={2} /><Path d="M12 6v6l4 2" fill="none" stroke={s} strokeWidth={2} strokeLinecap="round" /></Svg>;
    case 'spo2': return <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0L12 2.69z" fill="none" stroke={s} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
    default: return null;
  }
}

export function HealthPrePermissionScreen({ onAllow, brand, onBack }: Props) {
  // Title fallback talks about the DEVICE the user recognizes ("Apple Watch"), not the
  // Health app. Body/label/privacy below keep "Apple Salud" (literal) — those name the
  // data source / permission, which is the real app name in iOS Settings.
  const displayBrand = brand || 'Apple Watch';
  const isAndroid = Platform.OS === 'android';
  const [showHelp, setShowHelp] = useState(false);
  const insets = useSafeAreaInsets();
  // iOS removes the "Sincronizando" screen: the native dialog + local reads run inside
  // onAllow while we stay on THIS screen. Without feedback the screen looks frozen on a
  // phone with lots of history, so the button shows a spinner until onAllow resolves.
  const [authorizing, setAuthorizing] = useState(false);
  const handleAllow = async () => {
    if (authorizing) return;
    setAuthorizing(true);
    try { await onAllow(); } finally { setAuthorizing(false); }
  };
  // Maps the short brand label from the selector (Samsung, Garmin, Fitbit, Xiaomi, Otro wearable)
  // to the companion app the user must have syncing to Health Connect. Keeps the row label and
  // this copy consistent. Unknown/"Otro wearable" → generic fallback.
  const wearableApp = displayBrand === 'Samsung' ? 'Samsung Health'
    : displayBrand === 'Garmin' ? 'Garmin Connect'
    : displayBrand === 'Fitbit' ? 'Fitbit'
    : displayBrand === 'Xiaomi' ? 'Zepp / Mi Fitness'
    : 'la app de tu wearable';
  return (
    <View style={st.container}>
      {onBack && (
        <Pressable onPress={onBack} style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4 }} hitSlop={12}>
          <Text style={{ fontSize: 22, color: '#8A93A2', lineHeight: 22 }}>‹</Text>
        </Pressable>
      )}
      <ScrollView contentContainerStyle={[st.content, { paddingBottom: 22 + 52 + 16 + (Platform.OS === 'web' ? 0 : insets.bottom) }]} showsVerticalScrollIndicator={false}>
        {/* Hero tile */}
        <View style={st.tile}>
          <Svg width={30} height={30} viewBox="0 0 24 24"><Path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </View>

        <Text style={st.title}>{displayBrand === 'Otro wearable' ? 'Conecta tu wearable' : `Conecta ${displayBrand}`}</Text>
        <Text style={st.body}>
          Crescen lee tu actividad{isAndroid ? ' vía Health Connect' : ' desde Apple Salud'} para cruzar tu gasto con lo que comes.{' '}
          <Text style={{ fontWeight: '700' }}>Solo lectura.</Text>
        </Text>

        {/* Android: requisito Health Connect */}
        {isAndroid && (
          <View style={st.requirementBanner}>
            <Text style={st.requirementTitle}>Antes de continuar</Text>
            <Text style={st.requirementText}>1. Instala Health Connect desde Google Play (Android 14+ lo trae por defecto)</Text>
            <Text style={st.requirementText}>2. Instala la app de tu wearable ({wearableApp})</Text>
            <Text style={st.requirementText}>3. Activa la sincronización con Health Connect desde esa app</Text>
          </View>
        )}

        {/* Help link (Android only) */}
        {isAndroid && (
          <Pressable onPress={() => setShowHelp(!showHelp)} style={st.helpLink}>
            <Text style={st.helpLinkText}>{showHelp ? '▾ Cerrar ayuda' : '¿Necesitas ayuda con estos pasos?'}</Text>
          </Pressable>
        )}

        {isAndroid && showHelp && (
          <View style={st.helpBox}>
            <Text style={st.helpStep}>Paso 1 · Health Connect</Text>
            <Text style={st.helpDetail}>Abre Google Play Store → busca "Health Connect" → Instalar. Si tienes Android 14 o superior, ya lo tienes instalado.</Text>
            <Text style={st.helpStep}>Paso 2 · App del wearable</Text>
            <Text style={st.helpDetail}>Abre Google Play Store → busca "{wearableApp}" → Instalar (si no la tienes). Conecta tu reloj/banda desde esa app.</Text>
            <Text style={st.helpStep}>Paso 3 · Activar sincronización</Text>
            <Text style={st.helpDetail}>Abre {wearableApp} → Configuración (o Perfil) → busca "Health Connect" → Activa los permisos de lectura (calorías, sueño, frecuencia cardíaca).</Text>
            <Text style={st.helpStep}>Paso 4 · Vuelve aquí</Text>
            <Text style={st.helpDetail}>Toca "Continuar" abajo y acepta los permisos que te muestre Android.</Text>
          </View>
        )}

        {/* Metrics list — the three we read, shown directly (hiding one metric behind a
            "ver todas" toggle added nothing). */}
        <Text style={st.sectionLabel}>{Platform.OS === 'ios' ? 'QUÉ LEEMOS DE APPLE SALUD' : 'QUÉ LEEMOS'}</Text>
        <View style={st.metricsList}>
          {METRICS.map((m, i, arr) => {
            // Only show hint if it differs from the label (avoids "Sueño (Sueño)")
            const showHint = isAndroid && m.hintAndroid && m.hintAndroid.toLowerCase() !== m.label.toLowerCase();
            return (
              <View key={m.icon} style={[st.metricRow, i < arr.length - 1 && st.metricBorder]}>
                <View style={st.metricIcon}><MetricIcon type={m.icon} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={st.metricLabel}>{m.label}{showHint ? ` (${m.hintAndroid})` : ''}</Text>
                  <Text style={st.metricDesc}>{m.desc}</Text>
                </View>
              </View>
            );
          })}
        </View>

        {/* Privacy banner */}
        <View style={st.privacyBanner}>
          <Svg width={16} height={16} viewBox="0 0 24 24"><Rect x={3} y={11} width={18} height={11} rx={2} fill="none" stroke={colors.ok} strokeWidth={2} /><Path d="M7 11V7a5 5 0 0110 0v4" fill="none" stroke={colors.ok} strokeWidth={2} /></Svg>
          <Text style={st.privacyText}>{Platform.OS === 'ios' ? 'Solo lectura · vía Apple Salud · tus datos no salen de tu dispositivo.' : 'Solo lectura · tus datos no salen de tu dispositivo.'}</Text>
        </View>
      </ScrollView>

      <View style={[st.footer, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        <Pressable style={[st.allowBtn, authorizing && { opacity: 0.6 }]} onPress={handleAllow} disabled={authorizing}>
          {authorizing
            ? <ActivityIndicator size="small" color="#fff" />
            : <Text style={st.allowBtnText}>Continuar</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: space.xl, paddingBottom: space.xl },
  tile: { width: 62, height: 62, borderRadius: 18, backgroundColor: 'rgba(226,35,26,0.1)', alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  title: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  body: { fontSize: 15, color: colors.textSecondary, lineHeight: 22, marginBottom: 28, fontFamily: 'Inter' },
  sectionLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase', marginBottom: 12 },
  metricsList: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, marginBottom: 20 },
  metricRow: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14 },
  metricBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  metricIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.04)', alignItems: 'center', justifyContent: 'center' },
  metricLabel: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' },
  metricDesc: { fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' },
  privacyBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(47,191,113,0.07)', borderRadius: 12, padding: 14 },
  privacyText: { fontSize: 13, color: colors.ok, flex: 1, fontFamily: 'Inter' },
  requirementBanner: { backgroundColor: 'rgba(46,123,232,0.08)', borderWidth: 1, borderColor: 'rgba(46,123,232,0.2)', borderRadius: 12, padding: 14, marginBottom: 12, gap: 6 },
  requirementTitle: { fontSize: 12, fontWeight: '700', color: colors.brandBlue, fontFamily: 'JetBrains Mono', letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 4 },
  requirementText: { fontSize: 13, color: colors.textSecondary, lineHeight: 19, fontFamily: 'Inter' },
  helpLink: { marginBottom: 20, paddingVertical: 4 },
  helpLinkText: { fontSize: 13, color: colors.brandBlue, fontWeight: '600', fontFamily: 'Inter' },
  helpBox: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 16, marginBottom: 20, gap: 8 },
  helpStep: { fontSize: 12, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono', letterSpacing: 0.3 },
  helpDetail: { fontSize: 13, color: colors.textMuted, lineHeight: 19, fontFamily: 'Inter', marginBottom: 8 },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: space.xl, backgroundColor: colors.bgScreen },
  allowBtn: { height: 54, backgroundColor: colors.brand, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center' },
  allowBtnText: { fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
});
