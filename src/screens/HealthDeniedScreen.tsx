import React from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Polygon, Path } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { PrimaryButton } from '../ui/PrimaryButton';

interface Props {
  onOpenSettings: () => void;
  onUseWhoop: () => void;
  onRetry: () => void;
  onBack?: () => void;
  onSkip?: () => void;
  noDevice?: boolean;
}

export function HealthDeniedScreen({ onOpenSettings, onUseWhoop, onRetry, onBack, onSkip, noDevice }: Props) {
  const insets = useSafeAreaInsets();
  const isAndroid = Platform.OS === 'android';

  const title = noDevice
    ? 'Sin datos de wearable'
    : isAndroid
      ? 'Sin acceso a Health Connect'
      : 'No pudimos leer tus datos de Apple Salud';

  return (
    <View style={[st.container, Platform.OS !== 'web' && { paddingBottom: insets.bottom + space.xl }]}>
      {onBack && (
        <Pressable onPress={onBack} style={{ position: 'absolute', top: 56, left: 20 }} hitSlop={12}>
          <Text style={{ fontSize: 22, color: '#8A93A2' }}>‹</Text>
        </Pressable>
      )}
      <View style={st.tile}>
        <Svg width={28} height={28} viewBox="0 0 24 24">
          <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" />
        </Svg>
        <Text style={st.tileExcl}>!</Text>
      </View>

      <Text style={st.title}>{title}</Text>

      <View style={st.card}>
        <Text style={st.cardLabel}>{noDevice ? 'QUÉ NECESITAS' : isAndroid ? 'CÓMO ACTIVARLO' : 'QUÉ REVISAR'}</Text>
        {noDevice ? (
          <>
            <Text style={st.cardBody}>
              Crescen necesita al menos <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Sueño, Gasto por movimiento y Gasto en reposo</Text> para calcular tu balance diario.
            </Text>
            <Text style={[st.cardBody, { marginTop: 8 }]}>
              {isAndroid
                ? 'Tu wearable no reportó esas métricas a Health Connect. Verifica que esté sincronizando correctamente, o vuelve atrás para conectar otro wearable.'
                : 'Tu wearable no reportó esas métricas a Apple Salud. Verifica que esté sincronizando correctamente, o vuelve atrás para conectar otro wearable.'}
            </Text>
          </>
        ) : isAndroid ? (
          <>
            <Text style={st.cardBody}>
              Health Connect denegó el acceso. Puede que hayas rechazado los permisos. Actívalos en:
            </Text>
            <Text style={st.cardPath}>Ajustes › Apps › Health Connect › Permisos › Crescen</Text>
          </>
        ) : (
          <>
            <Text style={st.cardBody}>
              Puede ser que no concediste el permiso, o que lo concediste pero tu reloj aún no sincronizó datos con Apple Salud. Si no diste el permiso, actívalo en:
            </Text>
            <Text style={st.cardPath}>Ajustes › Salud › Acceso de apps › Crescen</Text>
            <Text style={[st.cardBody, { marginTop: 12, marginBottom: 0 }]}>
              Si ya lo diste, espera unos minutos y toca "Reintentar".
            </Text>
          </>
        )}
      </View>

      <View style={st.actions}>
        {!noDevice && (
          <PrimaryButton
            label={isAndroid ? 'Abrir Ajustes' : 'Abrir Ajustes de Salud'}
            onPress={onOpenSettings}
          />
        )}
        {/* iOS shows the native permission dialog only ONCE, so "Reintentar" can't re-prompt.
            The copy says what the button actually does: re-check after the user enabled it in
            Settings (also covers "permission granted but watch hasn't synced yet"). Android's
            getGrantedPermissions reflects changes without a dialog, so "Reintentar" is literal. */}
        <Pressable style={st.retryBtn} onPress={onRetry}>
          <Text style={st.retryText}>{isAndroid ? 'Reintentar' : 'Ya lo activé, verificar de nuevo'}</Text>
        </Pressable>
        {onSkip && (
          <Pressable style={st.secondaryBtn} onPress={onSkip}>
            <Text style={st.secondaryText}>Continuar sin wearable</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen, padding: space.xl, justifyContent: 'center' },
  tile: { width: 62, height: 62, borderRadius: 18, backgroundColor: 'rgba(245,165,36,0.1)', alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  tileExcl: { position: 'absolute', fontSize: 18, fontWeight: '800', color: colors.warn },
  title: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  subtitle: { fontSize: 15, color: colors.textMuted, lineHeight: 22, marginBottom: 24, fontFamily: 'Inter' },
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, padding: 18, marginBottom: 28 },
  cardLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase', marginBottom: 10 },
  cardBody: { fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 12, fontFamily: 'Inter' },
  cardPath: { fontSize: 13, fontFamily: 'JetBrains Mono', color: colors.textPrimary, backgroundColor: colors.bgInput, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, padding: 10, overflow: 'hidden' },
  actions: { gap: 12 },
  retryBtn: { alignItems: 'center', paddingVertical: 12 },
  retryText: { fontSize: 14, fontWeight: '600', color: colors.brandBlue },
  secondaryBtn: { alignItems: 'center', paddingVertical: 8 },
  secondaryText: { fontSize: 13, color: colors.textMuted },
});
