import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Platform, AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Circle } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { HealthPerms } from '../hooks/useHealthKit';
import { companionAppFor, deviceNameFor } from '../utils/companionApp';

interface Props {
  onContinue: () => void;
  /** Brand the user selected (e.g. "Garmin", "Apple Watch") */
  brand?: string;
  /** Actual permission state — chips reflect reality */
  perms?: HealthPerms;
  /**
   * Re-probe permissions/data when the app returns to foreground. The user can leave to
   * Settings and revoke access while on this screen; without a revalidation the screen keeps
   * claiming "conectado" with stale chips. The parent re-probes and, if the connection no
   * longer holds (core lost), routes away to the denied screen.
   */
  onRevalidate?: () => Promise<void>;
}

type MetricDef = { id: keyof HealthPerms; label: string };
const ALL_METRICS: MetricDef[] = [
  { id: 'sleep', label: 'Sueño' },
  { id: 'active', label: 'Gasto por movimiento' },
  { id: 'basal', label: 'Gasto en reposo' },
];

export function HealthConnectedScreen({ onContinue, brand, perms, onRevalidate }: Props) {
  const insets = useSafeAreaInsets();
  // iOS success copy talks about the DEVICE the user recognizes ("Apple Watch"), not the
  // Health app. Android keeps "Health Connect" (the real source there).
  const sourceName = Platform.OS === 'android' ? 'Health Connect' : 'Apple Watch';
  const displayBrand = brand || sourceName;

  // Companion app the user actually opens + the sync destination per platform. Used by the
  // "keep it syncing" note below. Punto 2: usa companionAppFor (fuente única, igual que HOY y
  // Configuración) en vez de un mapeo local duplicado. iOS = Apple Salud (no hay app de marca).
  const wearableApp = Platform.OS === 'ios' ? 'Apple Salud' : companionAppFor(brand);
  const syncDest = Platform.OS === 'ios' ? 'Apple Salud' : 'Health Connect';
  // Nombre del DISPOSITIVO para la copia (Samsung→"Samsung Galaxy", Garmin→"Garmin"). En iOS se pasa
  // displayBrand (ya resuelto a "Apple Watch"/"Garmin") a deviceNameFor: "Apple Watch" cae en el
  // pass-through del switch y "Garmin" devuelve "Garmin". Alinea iOS con Android (punto 1).
  const deviceName = Platform.OS === 'ios' ? deviceNameFor(displayBrand) : deviceNameFor(brand);

  // Revalidate on foreground: if the user left to Settings and revoked access, re-probe so we
  // don't keep showing "conectado". Guarded by a ref to avoid overlapping probes. Listener is
  // cleaned up on unmount (same pattern as HealthPartialScreen).
  const revalidatingRef = useRef(false);
  useEffect(() => {
    if (!onRevalidate) return;
    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active' || revalidatingRef.current) return;
      revalidatingRef.current = true;
      try { await onRevalidate(); } finally { revalidatingRef.current = false; }
    });
    return () => sub.remove();
  }, [onRevalidate]);

  // Filter metrics to only those actually granted (or show all if no perms provided for backward compat)
  const activeMetrics = perms
    ? ALL_METRICS.filter(m => perms[m.id] === 'active')
    : ALL_METRICS;

  return (
    <View style={st.container}>
      {/* Success check */}
      <View style={st.checkWrap}>
        <Text style={st.checkGlyph}>✓</Text>
      </View>

      <Text style={st.title}>{sourceName} conectado</Text>
      {/* Punto 1: copy HONESTO en AMBAS plataformas. NO afirmar "ya alimenta / se calcula con tu
          gasto real" (el dispositivo puede no haber sincronizado aún). iOS ahora alineado con
          Android: "Listo. Tu gasto aparecerá cuando {dispositivo} sincronice con {destino}". El
          destino en iOS es "Apple Salud"; en Android "Health Connect". Apple Watch (deviceName
          "Apple Watch") y Garmin ("Garmin") salen del mismo molde. */}
      <Text style={st.subtitle}>
        {`Listo. Tu gasto aparecerá cuando ${deviceName} sincronice con ${syncDest}.`}
      </Text>

      {/* Card */}
      <View style={st.card}>
        <View style={st.cardHeader}>
          <Svg width={16} height={16} viewBox="0 0 24 24"><Circle cx={12} cy={12} r={10} fill="none" stroke={colors.ok} strokeWidth={2} /><Path d="M12 6v6l4 2" fill="none" stroke={colors.ok} strokeWidth={2} strokeLinecap="round" /></Svg>
          <Text style={st.cardTitle}>{displayBrand}</Text>
          <Text style={st.cardBadge}>FUENTE ACTIVA</Text>
        </View>
        <View style={st.chipsWrap}>
          {activeMetrics.map(m => (
            <View key={m.id} style={st.chip}>
              <Text style={st.chipCheck}>✓</Text>
              <Text style={st.chipText}>{m.label}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* Requisito para que siga funcionando: Crescen depende de que los datos del wearable
          lleguen. DOS correcciones sobre la versión anterior (build 83):
          (1) SUJETO explícito — "Lleva puesto el reloj / el reloj o la banda", antes era "Úsalo"
              sin referente (el texto quedaba colgado).
          (2) La sincronización se pide CONFIRMAR, no se da por tranquilizadora — el inciso
              "(normalmente ya viene activada)" hacía que el usuario no revisara nada. Ahora
              "Confirma que la sincronización … esté activada": es un paso a verificar.
          "cuando te muevas: ahí registra tu actividad" se mantiene: el gasto en reposo se calcula
          igual sin el reloj (perfil 24h), pero el gasto por MOVIMIENTO solo con el reloj puesto.
          Nombre de la app (lo que el usuario abre), no la marca a secas. La batería de Android NO
          va acá (va en brandNotWriting, cuando hay síntoma). Whoop no ve esta pantalla. */}
      <Text style={st.syncNote}>
        {Platform.OS === 'ios'
          // iOS Apple Watch: sincroniza directo con Apple Salud (sin app intermedia) → no se nombra
          // una app de marca. iOS con marca de terceros (Garmin): nombrar su app (Garmin Connect),
          // que ES la que sincroniza con Apple Salud. companionAppFor('Garmin')='Garmin Connect';
          // para Apple Watch (brand sin app conocida) devuelve genérico, así que se bifurca por si
          // hay app de marca conocida.
          ? (companionAppFor(brand) !== 'la app de tu wearable'
              ? `Lleva puesto el reloj cuando te muevas: ahí registra tu actividad. Abre ${companionAppFor(brand)} y confirma que esté sincronizando con Apple Salud; Crescen lee tus datos desde ahí para mantener tu balance al día.`
              : `Lleva puesto el reloj cuando te muevas: ahí registra tu actividad. Confirma que la sincronización con Apple Salud esté activada; Crescen lee tus datos desde ahí para mantener tu balance al día.`)
          : `Lleva puesto el reloj o la banda cuando te muevas: ahí registra tu actividad. Abre ${wearableApp} y confirma que la sincronización con ${syncDest} esté activada; Crescen lee tus datos desde ahí para mantener tu balance al día.`}
      </Text>

      <View style={[st.footer, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        <PrimaryButton label="Ir al dashboard →" onPress={onContinue} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen, padding: space.xl, justifyContent: 'center', alignItems: 'center' },
  // Nota de requisito bajo la card de conexión: tono secundario, no compite con el "conectado".
  syncNote: { fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 19, fontFamily: 'Inter', maxWidth: 320, marginTop: 4 },
  checkWrap: { width: 96, height: 96, borderRadius: 48, backgroundColor: 'rgba(47,191,113,0.12)', alignItems: 'center', justifyContent: 'center', marginBottom: 24 },
  checkGlyph: { fontSize: 40, color: colors.ok, fontWeight: '700' },
  title: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, textAlign: 'center', fontFamily: 'Inter' },
  subtitle: { fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 21, marginBottom: 28, maxWidth: 300, fontFamily: 'Inter' },
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: 'rgba(47,191,113,0.28)', borderRadius: radius.card, padding: 18, width: '100%', marginBottom: 32 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  cardTitle: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, flex: 1 },
  cardBadge: { fontSize: 9, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: 0.8, color: colors.ok, textTransform: 'uppercase' },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(47,191,113,0.1)', borderRadius: 8, paddingVertical: 6, paddingHorizontal: 10 },
  chipCheck: { fontSize: 12, color: colors.ok, fontWeight: '700' },
  chipText: { fontSize: 12, color: colors.ok },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: space.xl },
});
