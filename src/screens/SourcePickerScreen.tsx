import React from 'react';
import { View, Text, Pressable, StyleSheet, Platform, ScrollView, Linking, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Touchable } from '../ui/Touchable';
import * as SecureStore from 'expo-secure-store';
import Svg, { Path, Circle } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { HealthSource } from '../hooks/useHealthKit';
import { useAuth } from '../hooks/useAuth';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { getHealthConnectAvailability, HCAvailability } from '../services/healthConnectService';
import { APPLE_HEALTH_ENABLED, HEALTH_CONNECT_ENABLED, HC_BRAND_ENABLED, IOS_BRAND_ENABLED } from '../config/featureFlags';

interface Props {
  onSelect: (source: HealthSource, label?: string) => void;
  onBack?: () => void;
  extraFooter?: React.ReactNode;
  onWhoopConnected?: () => void;
  onDisconnect?: () => void;
  /** Current active source (single source of truth from useHealthKit) */
  activeSource?: HealthSource;
  /** Brand label of the active source (e.g. "Garmin", "Whoop") */
  activeBrand?: string | null;
  /** Entrar al MODO OBJETIVO (sin wearable). Lo disparan las dos filas secundarias del final:
   *  "Huawei, Xiaomi u otro" (tras el aviso) y "Sin wearable". Si no se pasa, esas filas no se
   *  muestran (ej. reconexión desde Config donde no aplica). */
  onUseTarget?: () => void;
}

// `label` = lo que VE el usuario. `brandKey` = clave interna (PACKAGE_BY_BRAND / wearable_model);
// solo difiere en Samsung (se muestra "Samsung Galaxy Watch", clave interna 'Samsung'). Para Whoop/
// Apple no aplica (brandKey undefined). `sub` ya NO se usa para filas HC habilitadas (sin "Disponible").
type Option = { id: HealthSource; label: string; brandKey?: string; sub: string; available: boolean };

// Non-Whoop sources are gated per platform: Apple on iOS (APPLE_HEALTH_ENABLED),
// Health Connect on Android (HEALTH_CONNECT_ENABLED). Shown but disabled with "Pronto"
// until re-enabled. Whoop is always available.
const APPLE_SUB = APPLE_HEALTH_ENABLED ? 'Disponible' : 'Pronto';
const HC_SUB = HEALTH_CONNECT_ENABLED ? 'Disponible' : 'Pronto';

// Fila de MARCA de terceros vía Apple Salud (iOS). Misma idea que hcBrand pero con id 'apple':
// enruta al flujo de Apple Salud (source 'apple') pasando brandKey como selectedBrand → se guarda
// en wearable_model. Apple Watch NO usa esto (es la fila nativa, sin brandKey). Gated por
// IOS_BRAND_ENABLED[brandKey] además del flag de plataforma.
const iosBrand = (label: string, brandKey: string): Option => ({
  id: 'apple',
  label,
  brandKey,
  sub: APPLE_SUB,
  available: APPLE_HEALTH_ENABLED && IOS_BRAND_ENABLED[brandKey] === true,
});
const OPTIONS_IOS: Option[] = [
  // ABANDONMENT NOTE: Two organic users (Aug 2026) chose Whoop, then cancelled at 13s.
  // Whoop is the only option that requires leaving the app to authorize on an external site.
  // The selector doesn't communicate this — consider adding a subtitle like "Requiere cuenta
  // Whoop y autorización externa" or reordering so the simpler options appear first.
  { id: 'whoop', label: 'Whoop', sub: 'Disponible', available: true },
  // Label names the DEVICE the user recognizes ("Apple Watch"), not the Health app. SIN brandKey:
  // selectedBrand queda "Apple Watch" (comportamiento actual, sin cambios).
  { id: 'apple', label: 'Apple Watch', sub: APPLE_SUB, available: APPLE_HEALTH_ENABLED },
  // Garmin vía Apple Salud (Garmin Connect escribe energía a Salud). Mismo flujo 'apple',
  // wearable_model 'Garmin'. Detrás de IOS_BRAND_ENABLED.Garmin (si false → "Pronto", no tocable).
  iosBrand('Garmin', 'Garmin'),
];

// ─── BRAND DETECTION IS NOW AUTOMATIC ─────────────────────────────────────────
// The brand is detected from dataOrigin.packageName in the first sync with data.
// The selector only needs one "Health Connect" option — the specific wearable app
// is identified automatically and stored in profile.wearable_data_origin.
// See healthConnectService.ts for why dataOriginFilter exists (deduplication).
// ─────────────────────────────────────────────────────────────────────────────
// Users recognize their brand, not "Health Connect" (a Google app they likely never opened).
// All brand rows route to the SAME Health Connect flow (id 'health_connect'); the label is
// passed as selectedBrand and personalizes the pre-permission copy. No brand logos — the shared
// monoline icon from the design system. Huawei is NOT listed on purpose: its HC calorie write is
// incomplete (partial_no_basal), so promoting it would promise something that doesn't work well;
// it's covered by "Otro wearable". "Otro wearable" catches any other app that writes to HC.
// Cada fila HC se habilita por marca (HC_BRAND_ENABLED), además del flag de plataforma. Las
// deshabilitadas se muestran con "Pronto" (no tocables). "Otro wearable" se quitó: sin paquete
// conocido no podemos filtrar por marca ni diagnosticar; solo ofrecemos marcas verificadas.
// Samsung: label de display "Samsung Galaxy Watch", clave interna 'Samsung' (PACKAGE_BY_BRAND).
const hcBrand = (label: string, brandKey: string): Option => ({
  id: 'health_connect',
  label,
  brandKey,
  sub: HC_SUB,
  available: HEALTH_CONNECT_ENABLED && HC_BRAND_ENABLED[brandKey] === true,
});
const OPTIONS_ANDROID: Option[] = [
  { id: 'whoop', label: 'Whoop', sub: 'Disponible', available: true },
  hcBrand('Garmin', 'Garmin'),
  // Samsung se QUITÓ del selector (build 98): su fila pasó al aviso "Huawei, Xiaomi, Samsung u
  // otro" → modo objetivo. El SOPORTE de Samsung en el código (PACKAGE_BY_BRAND['Samsung'], sync,
  // deviceNameFor, HC_BRAND_ENABLED) NO se tocó: un usuario con wearable_model='Samsung' guardado
  // sigue sincronizando igual; solo no se puede re-SELECCIONAR desde acá.
  hcBrand('Fitbit', 'Fitbit'),
  hcBrand('Oura', 'Oura'),
  hcBrand('Polar', 'Polar'),
];

const HC_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata';

export function SourcePickerScreen({ onSelect, onBack, extraFooter, onWhoopConnected, onDisconnect, activeSource, activeBrand, onUseTarget }: Props) {
  // Aviso "Huawei, Xiaomi u otro": su reloj no comparte el gasto con Crescen → ofrecer modo objetivo.
  const [showIncompatible, setShowIncompatible] = React.useState(false);
  // B1: confirmación antes de pasar a modo objetivo cuando YA hay un wearable conectado
  // ("se desconectará {dispositivo}"). El padre (onUseTarget) hace la desconexión real.
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);
  // Per-platform gate: the user is on a concrete device, so the title/subtitle and HC
  // banner reflect what THIS platform can do — iOS reads APPLE_HEALTH_ENABLED, Android
  // reads HEALTH_CONNECT_ENABLED.
  const platformSourceEnabled = Platform.OS === 'ios' ? APPLE_HEALTH_ENABLED : HEALTH_CONNECT_ENABLED;
  const { user } = useAuth();
  const { status: whoopStatus } = useWhoopAuth();
  const { connectionState, lastUpdated } = useWearableMetrics();
  const insets = useSafeAreaInsets();
  const [hcAvailability, setHcAvailability] = React.useState<HCAvailability | null>(null);
  // Instant per-row feedback while the parent opens the OAuth browser (which is slow to
  // appear). Set on tap, cleared if whoop auth resolves/errors — so the tapped row shows a
  // spinner instead of looking like nothing happened.
  const [pendingId, setPendingId] = React.useState<HealthSource>(null);

  // Clear the pending spinner once Whoop auth resolves (connected) or fails (error/idle):
  // the row then reflects the real status, or the user is back to being able to retry.
  React.useEffect(() => {
    if (whoopStatus === 'connected' || whoopStatus === 'error' || whoopStatus === 'idle') {
      setPendingId(null);
    }
  }, [whoopStatus]);

  // Check Health Connect availability on Android
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    getHealthConnectAvailability().then(setHcAvailability);
  }, []);

  // Read last-data timestamp from SecureStore for the evidence-based badge.
  // Age (hours) of the last successful sync, for the evidence-based "✓ Activo" badge.
  //
  // OBSERVABLE-first: `lastUpdated` from useWearableMetrics is React state, set on every
  // successful sync (same moment the SecureStore timestamp is written). Deriving from it
  // makes the badge REACTIVE — it flips to "✓ Activo" as soon as a sync lands, without
  // remounting the screen. The old code read SecureStore once on mount and never re-read,
  // so a sync after mount left the badge stale ("Vinculado" despite live data).
  //
  // SecureStore is only a COLD-START fallback: when the app just opened and no sync has
  // run yet (lastUpdated === null), read the persisted timestamp so someone who synced
  // yesterday doesn't see "Configurado". Precedence: lastUpdated wins when present (it's
  // the most recent, in-memory truth); SecureStore fills the gap before the first sync.
  const [coldStartAgeHours, setColdStartAgeHours] = React.useState<number | null>(null);

  React.useEffect(() => {
    // Only needed as a fallback: if lastUpdated already has a value, skip the disk read.
    if (!user || lastUpdated) return;
    const key = activeSource === 'whoop'
      ? `crescen_whoop_last_data_${user.id}`
      : Platform.OS === 'ios'
        ? `crescen_hk_last_data_${user.id}`
        : `crescen_hc_last_data_${user.id}`;
    SecureStore.getItemAsync(key).then(val => {
      setColdStartAgeHours(val ? (Date.now() - new Date(val).getTime()) / 3600_000 : null);
    }).catch(() => setColdStartAgeHours(null));
  }, [user, activeSource, lastUpdated]);

  // lastUpdated (reactive, most recent) wins; SecureStore cold-start value is the fallback.
  const lastDataAgeHours: number | null = lastUpdated
    ? (Date.now() - lastUpdated.getTime()) / 3600_000
    : coldStartAgeHours;

  // When Whoop connects, notify parent
  React.useEffect(() => {
    if (whoopStatus === 'connected' && onWhoopConnected) {
      onWhoopConnected();
    }
  }, [whoopStatus]);

  // Determine if HC options should be blocked
  const hcBlocked = Platform.OS === 'android' && hcAvailability !== null && hcAvailability !== 'available';

  // B1: ¿hay un wearable conectado AHORA? (source resuelto, o Whoop con tokens vivos). Si lo hay,
  // pasar a modo objetivo debe confirmarse ("se desconectará {dispositivo}").
  const hasConnectedWearable = activeSource != null || whoopStatus === 'connected';
  // Nombre del dispositivo conectado para el texto de confirmación. activeBrand es el label de
  // display ("Garmin"/"Samsung Galaxy"/"Whoop"); si falta, nombre genérico por source.
  const connectedDeviceName = activeBrand
    || (activeSource === 'whoop' || whoopStatus === 'connected' ? 'Whoop'
      : activeSource === 'apple' ? 'Apple Salud'
      : activeSource === 'health_connect' ? 'tu wearable'
      : 'tu wearable');
  // Pedir modo objetivo: con wearable conectado → confirmar; sin wearable → directo.
  const requestTarget = () => {
    if (!onUseTarget) return;
    if (hasConnectedWearable) setConfirmDisconnect(true);
    else onUseTarget();
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgScreen }}>
      {onBack && (
        <Pressable onPress={onBack} style={{ position: 'absolute', top: 20, left: 22, zIndex: 1, paddingVertical: 8, paddingHorizontal: 4 }}>
          <Text style={{ fontSize: 22, color: colors.textMuted, fontFamily: 'Inter' }}>‹</Text>
        </Pressable>
      )}
      {/* paddingBottom: la nota de privacidad es el último contenido y en Android quedaba bajo la
          barra de navegación. insets.bottom en algunos dispositivos con barra de gestos reporta
          menos del alto real → usamos un piso de 24 además del inset, más el espacio del contenido. */}
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.xl, paddingTop: onBack ? 64 : 56, paddingBottom: (Platform.OS === 'web' ? 0 : Math.max(insets.bottom, 24)) + 80 }} showsVerticalScrollIndicator={false}>
        <Text style={st.title}>{platformSourceEnabled ? '¿Qué wearable usas?' : 'Conecta tu Whoop'}</Text>
        <Text style={st.subtitle}>
          {platformSourceEnabled
            ? 'Leemos tu gasto calórico para calcular tu balance diario.'
            : 'Hoy leemos el gasto calórico desde Whoop. Más wearables, muy pronto.'}
        </Text>

      {/* Health Connect not available banner (Android only) — suppressed while HC is
          gated as "Pronto"; it would be confusing to prompt installing HC for a
          source the user can't pick yet. */}
      {hcBlocked && platformSourceEnabled && (
        <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 12, padding: 14, marginBottom: 16, gap: 8 }}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: colors.warn, fontFamily: 'JetBrains Mono', letterSpacing: 0.5, textTransform: 'uppercase' }}>
            {hcAvailability === 'not_installed' ? 'HEALTH CONNECT NO INSTALADO' : hcAvailability === 'update_required' ? 'HEALTH CONNECT REQUIERE ACTUALIZACIÓN' : 'HEALTH CONNECT NO DISPONIBLE'}
          </Text>
          <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 19, fontFamily: 'Inter' }}>
            {hcAvailability === 'not_installed'
              ? 'Los wearables de la lista necesitan Health Connect para sincronizar. Instálalo desde Google Play Store.'
              : hcAvailability === 'update_required'
                ? 'Health Connect necesita una actualización para funcionar. Actualízalo desde Google Play Store.'
                : 'Health Connect no está disponible en este dispositivo. Solo puedes conectar Whoop directamente.'}
          </Text>
          {hcAvailability !== 'unavailable' && (
            <Pressable onPress={() => Linking.openURL(HC_PLAY_STORE_URL)} style={{ alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 12, backgroundColor: 'rgba(46,123,232,0.12)', borderRadius: 8, marginTop: 4 }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.brandBlue, fontFamily: 'Inter' }}>
                {hcAvailability === 'not_installed' ? 'Instalar Health Connect' : 'Actualizar Health Connect'}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      <View style={st.list}>
        {(Platform.OS === 'android' ? OPTIONS_ANDROID : OPTIONS_IOS).map((opt, idx) => {
          // Three-state: active > saved > available
          // Comparar contra la CLAVE INTERNA (brandKey), no el label de display: el wearable_model
          // guardado es la clave ('Samsung'), mientras el label puede ser 'Samsung Galaxy Watch'.
          const optKey = (opt.brandKey ?? opt.label).toLowerCase();
          const isActive = (() => {
            if (opt.id === 'whoop') return activeSource === 'whoop';
            // Non-Whoop: active if source matches AND brand matches the internal key
            return activeSource === opt.id && activeBrand?.toLowerCase() === optKey;
          })();
          const hasSavedCreds = (() => {
            if (isActive) return false; // Active takes priority
            if (opt.id === 'whoop') return whoopStatus === 'connected';
            if (activeSource === opt.id && activeBrand?.toLowerCase() !== optKey) return false;
            return false;
          })();
          const isHcOption = opt.id === 'health_connect';
          const disabled = !opt.available || (isHcOption && hcBlocked);

          // Evidence-based status: "Activo" only with recent data evidence
          let statusText: string;
          let statusColor: string | undefined;
          let borderHighlight: string | undefined;

          // Credential/token validity OVERRIDES data recency. A dead token or
          // revoked permission can never read "Activo" no matter how recent the
          // last data was — that was the bug: recent data + dead token showed "Activo".
          //   - Whoop: dead token → whoopStatus 'error'
          //   - Apple / Health Connect: permissions revoked → connectionState 'disconnected'
          const credentialInvalid = isActive && (
            (opt.id === 'whoop' && whoopStatus === 'error') ||
            (opt.id !== 'whoop' && connectionState === 'disconnected')
          );

          if (credentialInvalid) {
            statusText = 'Desconectado · reconecta';
            statusColor = colors.brand;
            borderHighlight = 'rgba(226,35,26,0.3)';
          } else if (isActive && connectionState === 'connecting') {
            // First sync in flight (evidence-based, no clock). Shown as "Conectando…"
            // instead of "Configurado"/"Vinculado", which read like "no data ever".
            statusText = 'Conectando…';
            statusColor = colors.textMuted;
            borderHighlight = 'rgba(255,255,255,0.12)';
          } else if (isActive) {
            // Source is configured — check evidence via last-data timestamp.
            // All sources (Whoop, Apple, HC) use the same criteria.
            if (lastDataAgeHours !== null && lastDataAgeHours < 24) {
              statusText = '✓ Activo';
              statusColor = colors.ok;
              borderHighlight = colors.ok;
            } else if (lastDataAgeHours !== null && lastDataAgeHours < 72) {
              statusText = 'Vinculado · sin datos recientes';
              statusColor = colors.warn;
              borderHighlight = 'rgba(245,165,36,0.3)';
            } else if (lastDataAgeHours !== null) {
              statusText = 'Vinculado · sin sincronización hace 3+ días';
              statusColor = colors.textMuted;
              borderHighlight = 'rgba(255,255,255,0.12)';
            } else {
              // No timestamp at all — never had a successful read
              statusText = 'Configurado';
              statusColor = colors.textMuted;
              borderHighlight = 'rgba(255,255,255,0.12)';
            }
          } else if (hasSavedCreds) {
            statusText = 'Vinculado';
            statusColor = colors.textMuted;
            borderHighlight = 'rgba(255,255,255,0.12)';
          } else {
            // Fila habilitada no-activa: SIN subtítulo (se quitó "Disponible" — no contrastaba con
            // nada). Fila deshabilitada: "Pronto". (opt.sub es 'Pronto' cuando !available.)
            statusText = opt.available ? '' : 'Pronto';
            statusColor = undefined;
            borderHighlight = undefined;
          }
          const isPending = pendingId != null && pendingId === opt.id;
          return (
            <Touchable
              key={idx}
              style={[st.row, disabled && { opacity: 0.5 }, borderHighlight ? { borderColor: borderHighlight } : undefined]}
              onPress={() => {
                if (disabled || !opt.id) return;
                // Whoop opens an external browser (slow) — show instant row feedback.
                if (opt.id === 'whoop') setPendingId(opt.id);
                // Pasar la CLAVE INTERNA como selectedBrand (lo que se guarda en wearable_model y
                // alimenta PACKAGE_BY_BRAND). Para Samsung eso es 'Samsung', no el label de display.
                onSelect(opt.id, opt.brandKey ?? opt.label);
              }}
              disabled={disabled || isPending}
            >
              <View style={st.iconWrap}>
                {opt.label === 'Whoop' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M13 2L3 14h9l-1 8 10-12h-9l1-8" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>}
                {(opt.id === 'apple' || opt.id === 'health_connect') && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={st.optLabel}>{opt.label}</Text>
                <Text style={[st.optSub, statusColor ? { color: statusColor } : undefined]}>{isPending ? 'Abriendo Whoop…' : statusText}</Text>
              </View>
              {isPending
                ? <ActivityIndicator size="small" color={colors.textMuted} />
                : <Text style={{ fontSize: 16, color: !disabled ? colors.textFaint : 'transparent' }}>›</Text>}
            </Touchable>
          );
        })}
      </View>

      {/* ─── Filas secundarias al final: sin wearable compatible (modo objetivo) ───
          Las marcas COMPATIBLES van arriba (la lista de OPTIONS). Estas dos filas van al final,
          con estilo secundario (fondo más tenue, sin ícono de marca). Solo se muestran si el
          padre pasó onUseTarget (onboarding; en reconexión desde Config no aplica). */}
      {onUseTarget && (
        <View style={st.secondaryList}>
          {/* (b) Huawei/Xiaomi u otro: su reloj NO comparte el gasto con Crescen → aviso + modo
              objetivo. Va ANTES de "Sin wearable". */}
          <Touchable style={st.secondaryRow} onPress={() => setShowIncompatible(true)}>
            <View style={{ flex: 1 }}>
              {/* Android incluye Samsung en el listado (su fila se quitó del selector, build 98);
                  iOS no (Samsung no entra por Apple Salud de forma verificada). El aviso y la acción
                  (requestTarget → modo objetivo) son iguales. */}
              <Text style={st.secondaryLabel}>{Platform.OS === 'android' ? 'Huawei, Xiaomi, Samsung u otro' : 'Huawei, Xiaomi u otro'}</Text>
              <Text style={st.secondarySub}>Marcas que no comparten el gasto con Crescen</Text>
            </View>
            <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
          </Touchable>
          {/* (a) Sin wearable: directo al modo objetivo (con confirmación si hay wearable conectado). */}
          <Touchable style={st.secondaryRow} onPress={requestTarget}>
            <View style={{ flex: 1 }}>
              <Text style={st.secondaryLabel}>Sin wearable</Text>
              <Text style={st.secondarySub}>Define cuántas calorías quieres comer y sigue tu objetivo.</Text>
            </View>
            <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
          </Touchable>
        </View>
      )}

      {/* Aviso Huawei/Xiaomi → modo objetivo. "Usar sin reloj" pasa por requestTarget (confirma si
          hay wearable conectado, raro en este camino pero posible al cambiar desde Config). */}
      {showIncompatible && (
        <View style={st.modalOverlay}>
          <View style={st.modalCard}>
            <Text style={st.modalTitle}>Tu reloj no es compatible con Crescen</Text>
            <Text style={st.modalBody}>Igual puedes usar Crescen: define cuántas calorías quieres comer al día y te ayudamos a cumplirlo.</Text>
            <Touchable style={st.modalBtn} onPress={() => { setShowIncompatible(false); requestTarget(); }}>
              <Text style={st.modalBtnText}>Usar sin reloj</Text>
            </Touchable>
            <Touchable style={{ alignItems: 'center', paddingVertical: 10 }} onPress={() => setShowIncompatible(false)}>
              <Text style={{ fontSize: 14, color: colors.textMuted, fontFamily: 'Inter' }}>Volver</Text>
            </Touchable>
          </View>
        </View>
      )}

      {/* B1: confirmación de desconexión al pasar a modo objetivo con un wearable ya conectado. */}
      {confirmDisconnect && (
        <View style={st.modalOverlay}>
          <View style={st.modalCard}>
            <Text style={st.modalTitle}>¿Usar sin wearable?</Text>
            <Text style={st.modalBody}>{`Si eliges Sin wearable, se desconectará ${connectedDeviceName}. ¿Continuar?`}</Text>
            <Touchable style={st.modalBtn} onPress={() => { setConfirmDisconnect(false); onUseTarget?.(); }}>
              <Text style={st.modalBtnText}>Continuar</Text>
            </Touchable>
            <Touchable style={{ alignItems: 'center', paddingVertical: 10 }} onPress={() => setConfirmDisconnect(false)}>
              <Text style={{ fontSize: 14, color: colors.textMuted, fontFamily: 'Inter' }}>Cancelar</Text>
            </Touchable>
          </View>
        </View>
      )}

      {/* Privacy note */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: 'rgba(47,191,113,0.08)', borderWidth: 1, borderColor: 'rgba(47,191,113,0.25)', borderRadius: 14, padding: 14, marginBottom: 16 }}>
        <Svg width={18} height={18} viewBox="0 0 24 24"><Path d="M19 11H5V21H19V11Z" fill="none" stroke="#2FBF71" strokeWidth={2} strokeLinejoin="round" /><Path d="M17 11V7A5 5 0 007 7v4" fill="none" stroke="#2FBF71" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        <Text style={{ flex: 1, fontSize: 13, color: '#2FBF71', lineHeight: 19, fontFamily: 'Inter' }}>Solo lectura · tus datos no salen de tu dispositivo.</Text>
      </View>

      {extraFooter}

      {onDisconnect && (
        <Pressable style={{ alignItems: 'center', paddingVertical: 14, marginTop: 8 }} onPress={onDisconnect}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>Desconectar wearable</Text>
        </Pressable>
      )}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen, padding: space.xl, justifyContent: 'center' },
  title: { fontSize: 25, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  subtitle: { fontSize: 15, color: colors.textMuted, marginBottom: 32, lineHeight: 22, fontFamily: 'Inter' },
  list: { gap: 10, marginBottom: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.card },
  iconWrap: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.04)', alignItems: 'center', justifyContent: 'center' },
  optLabel: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' },
  optSub: { fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' },
  // Filas secundarias (sin wearable compatible). Estilo más tenue que las marcas: sin ícono,
  // fondo transparente, borde sutil — van al final y no compiten con las opciones principales.
  secondaryList: { gap: 10, marginTop: -16, marginBottom: 24 },
  secondaryRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 16, backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border, borderRadius: radius.card },
  secondaryLabel: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, fontFamily: 'Inter' },
  secondarySub: { fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' },
  // Aviso Huawei/Xiaomi (overlay simple, sin depender de Modal nativo para consistencia web).
  modalOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: space.xl },
  modalCard: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.card, padding: 22, width: '100%', maxWidth: 360 },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  modalBody: { fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 20, fontFamily: 'Inter' },
  modalBtn: { height: 52, backgroundColor: colors.brand, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center' },
  modalBtnText: { fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
});
