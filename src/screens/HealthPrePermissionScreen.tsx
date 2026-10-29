import React, { useState, useRef, useEffect } from 'react';
import { View, Text, ScrollView, StyleSheet, Platform, Pressable, ActivityIndicator, AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect, Line, Circle } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { trackEvent } from '../lib/analytics';

/** Health Connect availability on the device (Android). null = still probing. */
type HCAvail = 'available' | 'not_installed' | 'update_required' | 'unavailable' | null;

interface Props {
  onAllow: () => void;
  brand?: string;
  onBack?: () => void;
  /** Where the flow runs — distinguishes an abandon during first-time onboarding (worse: never
   *  reached the app) from reconnecting in Config. Used only for the abandonment telemetry. */
  context?: 'onboarding' | 'config';
  /** Opens the Health Connect Play Store page. Used by the "Instalar/Actualizar" button when HC
   *  is missing/outdated. URL lives in App.tsx (shared with the hc-unavailable screen). */
  onOpenPlayStore?: () => void;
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

export function HealthPrePermissionScreen({ onAllow, brand, onBack, context, onOpenPlayStore }: Props) {
  // Title fallback talks about the DEVICE the user recognizes ("Apple Watch"), not the
  // Health app. Body/label/privacy below keep "Apple Salud" (literal) — those name the
  // data source / permission, which is the real app name in iOS Settings.
  const displayBrand = brand || 'Apple Watch';
  const isAndroid = Platform.OS === 'android';
  const insets = useSafeAreaInsets();

  // Health Connect availability drives which requirements block shows:
  //   available        → "activate sync in your brand app" (most users land here)
  //   not_installed /  → "install Health Connect first" (Play Store button)
  //     update_required
  //   unavailable      → device can't run HC — shown here, no store button (no navigation away)
  // Probed on mount and RE-PROBED on foreground, so a user who leaves to install HC and comes
  // back sees the screen advance to the "activate sync" variant on its own — the copy
  // "lo detectamos solo, no tienes que tocar nada" depends on this listener actually firing.
  const [hcAvail, setHcAvail] = useState<HCAvail>(null);
  const probeAvailability = async () => {
    if (!isAndroid) return;
    try {
      const { getHealthConnectAvailability } = require('../services/healthConnectService');
      const a = await getHealthConnectAvailability();
      setHcAvail(a);
    } catch {
      setHcAvail('unavailable');
    }
  };
  useEffect(() => { probeAvailability(); }, []);
  // Foreground re-probe: came back from Play Store / Settings → refresh availability so the
  // screen updates itself. Guarded against overlapping runs; listener removed on unmount.
  // Same pattern as HealthDeniedScreen.onForeground.
  const probingRef = useRef(false);
  useEffect(() => {
    if (!isAndroid) return;
    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active' || probingRef.current) return;
      probingRef.current = true;
      try { await probeAvailability(); } finally { probingRef.current = false; }
    });
    return () => sub.remove();
  }, [isAndroid]);

  const hcNeedsInstall = hcAvail === 'not_installed';
  const hcNeedsUpdate = hcAvail === 'update_required';
  const hcUnsupported = hcAvail === 'unavailable';
  // "Install first" state: HC is the blocker (missing/outdated/unsupported). The footer button
  // becomes a Play Store CTA (except unsupported, where a store link would do nothing → it
  // falls back to onAllow, which re-checks and routes to the proper dead-end if still blocked).
  const hcIsBlocker = isAndroid && (hcNeedsInstall || hcNeedsUpdate || hcUnsupported);

  // Abandonment telemetry: we can't detect if the user lacks the companion app (no package
  // detection yet), so we're blind to people who leave because they didn't know they needed it.
  // Emit on UNMOUNT if they left without tapping "Continuar" — covers every exit path (the ‹,
  // Android back, or any navigation) in one place. continuedRef flips true on Continuar → no event.
  const continuedRef = useRef(false);
  const mountedAtRef = useRef(Date.now());
  // Snapshot the availability variant the user saw, read on unmount. The old 4-step expander
  // (opened_help) is gone; this replaces it with something more useful for diagnosing abandons:
  // did they bail on "install HC first" vs "activate sync"? Updated whenever hcAvail resolves.
  const hcAvailRef = useRef<HCAvail>(null);
  hcAvailRef.current = hcAvail;
  useEffect(() => {
    return () => {
      if (continuedRef.current) return; // advanced to permissions — not an abandon
      trackEvent('prepermission_abandoned', 'onboarding', {
        brand: brand || null,
        hc_availability: hcAvailRef.current,
        seconds_on_screen: Math.round((Date.now() - mountedAtRef.current) / 1000),
        platform: Platform.OS,
        context: context || null,
      });
    };
  }, []);
  // iOS removes the "Sincronizando" screen: the native dialog + local reads run inside
  // onAllow while we stay on THIS screen. Without feedback the screen looks frozen on a
  // phone with lots of history, so the button shows a spinner until onAllow resolves.
  const [authorizing, setAuthorizing] = useState(false);
  const handleAllow = async () => {
    if (authorizing) return;
    continuedRef.current = true; // tapped Continuar → not an abandon
    setAuthorizing(true);
    try { await onAllow(); } finally { setAuthorizing(false); }
  };
  // Maps the short brand label from the selector (Samsung, Garmin, Fitbit, Xiaomi, Otro wearable)
  // to the companion app the user must have syncing to Health Connect. Keeps the row label and
  // this copy consistent. Unknown/"Otro wearable" → generic fallback.
  const wearableApp = displayBrand === 'Samsung' ? 'Samsung Health'
    : displayBrand === 'Garmin' ? 'Garmin Connect'
    : displayBrand === 'Fitbit' ? 'Fitbit'
    : displayBrand === 'Polar' ? 'Polar Flow'
    : displayBrand === 'Oura' ? 'Oura'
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
        {isAndroid ? (
          // Explain what Health Connect IS — the user tapped their brand and has never heard of
          // this Google app. Bold on first mention to anchor the new term.
          <Text style={st.body}>
            Crescen lee tu actividad desde <Text style={{ fontWeight: '700' }}>Health Connect</Text>, la app de Google que conecta tu reloj con otras apps. Así cruzamos tu gasto con lo que comes.{' '}
            <Text style={{ fontWeight: '700' }}>Solo lectura.</Text>
          </Text>
        ) : (
          <Text style={st.body}>
            Crescen lee tu actividad desde Apple Salud para cruzar tu gasto con lo que comes.{' '}
            <Text style={{ fontWeight: '700' }}>Solo lectura.</Text>
          </Text>
        )}

        {/* Requirements block (Android only) — replaces the old "¿Cómo conecto mi wearable?"
            4-step expander. ONE thing on screen, picked by HC availability. Hidden until the
            availability probe resolves (hcAvail !== null) to avoid a flash of the wrong variant. */}
        {isAndroid && hcAvail !== null && (
          hcIsBlocker ? (
            // ── HC not installed / outdated / unsupported: install first. Nothing about sync. ──
            <View style={st.reqBox}>
              <Text style={st.reqLabel}>
                {hcNeedsUpdate ? 'ACTUALIZA HEALTH CONNECT'
                  : hcUnsupported ? 'HEALTH CONNECT NO DISPONIBLE'
                  : 'PRIMERO, INSTALA HEALTH CONNECT'}
              </Text>
              <Text style={st.reqPrimary}>
                {hcNeedsUpdate
                  ? 'Tu versión de Health Connect está desactualizada. Actualízala desde Google Play para continuar.'
                  : hcUnsupported
                    ? 'Tu teléfono no puede ejecutar Health Connect, así que no podemos leer tu wearable en este dispositivo.'
                    : 'Health Connect es la app de Google que conecta tu reloj con Crescen. Instálala desde Google Play para continuar.'}
              </Text>
              {!hcUnsupported && (
                <Text style={st.reqSecondary}>Cuando termines, vuelve a Crescen. Lo detectamos solo, no tienes que tocar nada.</Text>
              )}
            </View>
          ) : (
            // ── HC available: activate the sync in the brand app. Most users land here. ──
            <View style={st.reqBox}>
              <Text style={st.reqLabel}>ACTIVA LA SINCRONIZACIÓN</Text>
              <Text style={st.reqPrimary}>
                Abre <Text style={{ fontWeight: '700' }}>{wearableApp}</Text> y activa ahí la sincronización con Health Connect.
              </Text>
              <Text style={st.reqSecondary}>
                Tu reloj o banda debe estar sincronizado con {wearableApp === 'la app de tu wearable' ? 'esa app' : wearableApp}.
              </Text>
              {/* CONSECUENCIA de no activar la sync: enmarcada como requisito (no advertencia
                  legal). Sin la sincronización {app} no comparte el gasto con Crescen y el balance
                  —la función central— no se puede calcular. */}
              <Text style={[st.reqSecondary, { marginTop: 8 }]}>
                Sin esa sincronización, {wearableApp === 'la app de tu wearable' ? 'esa app' : wearableApp} no comparte tu gasto con Crescen y no podemos calcular tu balance —que es para lo que sirve la app.
              </Text>
            </View>
          )
        )}

        {/* iOS — requisitos específicos de Garmin (marca de terceros vía Apple Salud). Apple Watch
            NO muestra esto (es la fuente nativa, no hay nada que activar ni ordenar). Dos pasos en
            lenguaje simple: (1) activar las dos energías para Garmin Connect en Salud; (2) poner
            Garmin Connect primero en el orden de fuentes de "Energía de actividad" (anti-duplicados:
            cumulativeSum respeta la prioridad de Salud, si el iPhone/Zwift quedan arriba el total no
            es el de Garmin). */}
        {!isAndroid && brand === 'Garmin' && (
          <View style={st.reqBox}>
            <Text style={st.reqLabel}>ACTIVA GARMIN EN SALUD</Text>
            <Text style={st.reqPrimary}>
              En <Text style={{ fontWeight: '700' }}>Salud</Text> abre tu perfil (arriba a la derecha) → <Text style={{ fontWeight: '700' }}>Apps</Text> → <Text style={{ fontWeight: '700' }}>Garmin Connect</Text> y activa <Text style={{ fontWeight: '700' }}>Energía de actividad</Text> y <Text style={{ fontWeight: '700' }}>Energía en reposo</Text>.
            </Text>
            <Text style={[st.reqSecondary, { marginTop: 8 }]}>
              Luego, en Salud → <Text style={{ fontWeight: '600' }}>Energía de actividad</Text> → <Text style={{ fontWeight: '600' }}>Fuentes de datos y acceso</Text>, deja Garmin Connect primero, por encima del iPhone y de apps como Zwift. Así evitamos contar las calorías dos veces.
            </Text>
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
          <Text style={st.privacyText}>{Platform.OS === 'ios' ? 'Solo lectura · vía Apple Salud · Crescen no modifica los datos de tu reloj.' : 'Solo lectura · Crescen no modifica los datos de tu reloj.'}</Text>
        </View>
      </ScrollView>

      <View style={[st.footer, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        {(hcNeedsInstall || hcNeedsUpdate) ? (
          // HC missing/outdated → the primary action is installing it, not requesting permissions.
          // Opens Play Store; on return the foreground probe advances the screen to the sync variant.
          <Pressable style={st.allowBtn} onPress={() => onOpenPlayStore?.()}>
            <Text style={st.allowBtnText}>{hcNeedsUpdate ? 'Actualizar Health Connect' : 'Instalar Health Connect'}</Text>
          </Pressable>
        ) : (
          <Pressable style={[st.allowBtn, authorizing && { opacity: 0.6 }]} onPress={handleAllow} disabled={authorizing}>
            {authorizing
              ? <ActivityIndicator size="small" color="#fff" />
              : <Text style={st.allowBtnText}>Continuar</Text>}
          </Pressable>
        )}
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
  // Requirements block (replaces the old help expander). One card, bold primary instruction +
  // muted secondary line. Reuses the card look of metricsList.
  reqBox: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, padding: 16, marginBottom: 20 },
  reqLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase', marginBottom: 10 },
  reqPrimary: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, lineHeight: 22, fontFamily: 'Inter' },
  reqSecondary: { fontSize: 13, color: colors.textMuted, lineHeight: 19, fontFamily: 'Inter', marginTop: 8 },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: space.xl, backgroundColor: colors.bgScreen },
  allowBtn: { height: 54, backgroundColor: colors.brand, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center' },
  allowBtnText: { fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
});
