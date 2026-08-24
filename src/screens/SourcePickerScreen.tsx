import React from 'react';
import { View, Text, Pressable, StyleSheet, Platform, ScrollView, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import Svg, { Path, Circle } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { HealthSource } from '../hooks/useHealthKit';
import { useAuth } from '../hooks/useAuth';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { getHealthConnectAvailability, HCAvailability } from '../services/healthConnectService';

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
}

type Option = { id: HealthSource; label: string; sub: string; available: boolean };

const OPTIONS_IOS: Option[] = [
  // ABANDONMENT NOTE: Two organic users (Aug 2026) chose Whoop, then cancelled at 13s.
  // Whoop is the only option that requires leaving the app to authorize on an external site.
  // The selector doesn't communicate this — consider adding a subtitle like "Requiere cuenta
  // Whoop y autorización externa" or reordering so the simpler options appear first.
  { id: 'whoop', label: 'Whoop', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Apple Watch', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Garmin', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Samsung Galaxy Watch', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Fitbit', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Oura', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Xiaomi / Amazfit', sub: 'Disponible', available: true },
];

// ─── DESIGN NOTE: BRAND SELECTOR SHOULD BE ELIMINATED ────────────────────────
// All Health Connect options read from the same source. The brand selection does
// NOT verify against reality — user can pick "Samsung" with a Huawei watch and
// the app accepts it. Health Connect exposes dataOrigin.packageName on every
// record, which identifies the actual writing app (e.g. com.huawei.health).
// The correct approach: remove brand selection, detect brand from the packageName
// of the first record in the initial sync, and store it in profile.wearableModel.
// Until then, the selector provides a cosmetic label with no verification.
// See read_diagnostics.dataOriginPackage for detection data.
// ─────────────────────────────────────────────────────────────────────────────
const OPTIONS_ANDROID: Option[] = [
  { id: 'whoop', label: 'Whoop', sub: 'Disponible', available: true },
  { id: 'health_connect', label: 'Samsung Galaxy Watch', sub: 'Vía Health Connect', available: true },
  { id: 'health_connect', label: 'Garmin', sub: 'Vía Health Connect', available: true },
  { id: 'health_connect', label: 'Huawei Watch', sub: 'Vía Health Connect', available: true },
  { id: 'health_connect', label: 'Fitbit', sub: 'Vía Health Connect', available: true },
  { id: 'health_connect', label: 'Xiaomi / Amazfit', sub: 'Vía Health Connect', available: true },
  { id: 'health_connect', label: 'Oura', sub: 'Vía Health Connect', available: true },
];

const HC_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata';

export function SourcePickerScreen({ onSelect, onBack, extraFooter, onWhoopConnected, onDisconnect, activeSource, activeBrand }: Props) {
  const { user } = useAuth();
  const { status: whoopStatus } = useWhoopAuth();
  const insets = useSafeAreaInsets();
  const [hcAvailability, setHcAvailability] = React.useState<HCAvailability | null>(null);

  // Check Health Connect availability on Android
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    getHealthConnectAvailability().then(setHcAvailability);
  }, []);

  // Read last-data timestamp from SecureStore for the evidence-based badge.
  // Reads ALL source keys and picks the relevant one based on activeSource.
  const [lastDataAgeHours, setLastDataAgeHours] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!user) return;
    // Determine which key to check based on active source
    let key: string;
    if (activeSource === 'whoop') {
      key = `crescen_whoop_last_data_${user.id}`;
    } else if (Platform.OS === 'ios') {
      key = `crescen_hk_last_data_${user.id}`;
    } else {
      key = `crescen_hc_last_data_${user.id}`;
    }
    SecureStore.getItemAsync(key).then(val => {
      if (val) {
        const age = (Date.now() - new Date(val).getTime()) / 3600_000;
        setLastDataAgeHours(age);
      } else {
        setLastDataAgeHours(null); // Never had a successful read
      }
    }).catch(() => setLastDataAgeHours(null));
  }, [user, activeSource]);

  // When Whoop connects, notify parent
  React.useEffect(() => {
    if (whoopStatus === 'connected' && onWhoopConnected) {
      onWhoopConnected();
    }
  }, [whoopStatus]);

  // Determine if HC options should be blocked
  const hcBlocked = Platform.OS === 'android' && hcAvailability !== null && hcAvailability !== 'available';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgScreen }}>
      {onBack && (
        <Pressable onPress={onBack} style={{ position: 'absolute', top: 20, left: 22, zIndex: 1, paddingVertical: 8, paddingHorizontal: 4 }}>
          <Text style={{ fontSize: 22, color: colors.textMuted, fontFamily: 'Inter' }}>‹</Text>
        </Pressable>
      )}
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.xl, paddingTop: onBack ? 64 : 56, paddingBottom: (Platform.OS === 'android' ? insets.bottom : 0) + 80 }} showsVerticalScrollIndicator={false}>
        <Text style={st.title}>¿Qué usas para medir tu recuperación?</Text>
        <Text style={st.subtitle}>Sincronizamos tu gasto calórico, sueño y métricas de recuperación.</Text>

      {/* Health Connect not available banner (Android only) */}
      {hcBlocked && (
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
          const isActive = (() => {
            if (opt.id === 'whoop') return activeSource === 'whoop';
            // Non-Whoop: active if source matches AND brand matches label
            return activeSource === opt.id && activeBrand?.toLowerCase() === opt.label.toLowerCase();
          })();
          const hasSavedCreds = (() => {
            if (isActive) return false; // Active takes priority
            if (opt.id === 'whoop') return whoopStatus === 'connected';
            // For health sources: if active source is this type but brand differs, it means
            // the platform has perms but another brand is active — show as "Guardado"
            if (activeSource === opt.id && activeBrand?.toLowerCase() !== opt.label.toLowerCase()) return false;
            return false;
          })();
          const isHcOption = opt.id === 'health_connect';
          const disabled = !opt.available || (isHcOption && hcBlocked);

          // Evidence-based status: "Activo" only with recent data evidence
          let statusText: string;
          let statusColor: string | undefined;
          let borderHighlight: string | undefined;

          if (isActive) {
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
            statusText = opt.sub;
            statusColor = undefined;
            borderHighlight = undefined;
          }
          return (
            <Pressable
              key={idx}
              style={[st.row, disabled && { opacity: 0.5 }, borderHighlight ? { borderColor: borderHighlight } : undefined]}
              onPress={() => !disabled && opt.id && onSelect(opt.id, opt.label)}
              disabled={disabled}
            >
              <View style={st.iconWrap}>
                {opt.label === 'Whoop' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M13 2L3 14h9l-1 8 10-12h-9l1-8" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>}
                {opt.label === 'Apple Watch' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M12 2a7 7 0 00-7 7v6a7 7 0 0014 0V9a7 7 0 00-7-7z" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /><Path d="M12 8v4l2 2" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={1.5} strokeLinecap="round" /></Svg>}
                {opt.label === 'Garmin' && <Svg width={22} height={22} viewBox="0 0 24 24"><Circle cx={12} cy={12} r={9} fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} /><Path d="M12 7v5l3 3" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={1.5} strokeLinecap="round" /></Svg>}
                {opt.label === 'Samsung Galaxy Watch' && <Svg width={22} height={22} viewBox="0 0 24 24"><Circle cx={12} cy={12} r={9} fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} /><Path d="M8 12h8M12 8v8" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={1.5} strokeLinecap="round" /></Svg>}
                {opt.label === 'Fitbit' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M4 14l4-6 4 4 6-8" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /><Circle cx={18} cy={4} r={1.5} fill={isActive ? colors.ok : colors.textMuted} /></Svg>}
                {opt.label === 'Oura' && <Svg width={22} height={22} viewBox="0 0 24 24"><Circle cx={12} cy={12} r={9} fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} /><Circle cx={12} cy={12} r={4} fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={1.5} /></Svg>}
                {opt.label === 'Xiaomi / Amazfit' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>}
                {opt.label === 'Huawei Watch' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M12 2v20M2 12h20" fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" /><Circle cx={12} cy={12} r={3} fill="none" stroke={isActive ? colors.ok : colors.textMuted} strokeWidth={1.5} /></Svg>}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={st.optLabel}>{opt.label}</Text>
                <Text style={[st.optSub, statusColor ? { color: statusColor } : undefined]}>{statusText}</Text>
              </View>
              <Text style={{ fontSize: 16, color: !disabled ? colors.textFaint : 'transparent' }}>›</Text>
            </Pressable>
          );
        })}
      </View>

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
});
