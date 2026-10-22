import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, AppState } from 'react-native';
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
  /**
   * Android only — when Health Connect itself is the blocker (not a denied permission):
   *   'not_installed'   → HC app missing → CTA to Play Store
   *   'update_required' → HC too old → CTA to Play Store
   *   'unavailable'     → device can't run HC → no Play Store / Settings (they'd do nothing),
   *                       only "Continuar sin wearable"
   * When absent, the screen behaves as before (permission-denied / no-data variants).
   */
  hcAvailability?: 'not_installed' | 'update_required' | 'unavailable';
  /** Opens the Health Connect Play Store page (for not_installed / update_required). */
  onOpenPlayStore?: () => void;
  /**
   * Called when the app returns to foreground (user came back from Play Store / Settings).
   * Lets the parent re-check availability/permissions and advance the flow on its own, without
   * the user tapping "Reintentar". Same pattern as HealthPartialScreen. Guarded against
   * overlapping runs; listener is removed on unmount.
   */
  onForeground?: () => void;
}

export function HealthDeniedScreen({ onOpenSettings, onUseWhoop, onRetry, onBack, onSkip, noDevice, hcAvailability, onOpenPlayStore, onForeground }: Props) {
  const insets = useSafeAreaInsets();
  const isAndroid = Platform.OS === 'android';

  // Re-validate on foreground: the user may have installed/updated HC or toggled the permission
  // in Settings and come back. Re-check so the flow advances without a manual "Reintentar".
  // revalidatingRef prevents overlapping runs if the user flips in/out quickly.
  const revalidatingRef = useRef(false);
  useEffect(() => {
    if (!onForeground) return;
    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active' || revalidatingRef.current) return;
      revalidatingRef.current = true;
      try { await onForeground(); } finally { revalidatingRef.current = false; }
    });
    return () => sub.remove();
  }, [onForeground]);

  // HC-availability variants take precedence: the blocker is the HC app, not a permission.
  const needsInstall = hcAvailability === 'not_installed';
  const needsUpdate = hcAvailability === 'update_required';
  const unsupported = hcAvailability === 'unavailable';
  const isHcAvailabilityCase = needsInstall || needsUpdate || unsupported;

  const title = unsupported
    ? 'Health Connect no está disponible'
    : needsInstall
      ? 'Necesitas Health Connect'
      : needsUpdate
        ? 'Actualiza Health Connect'
        : noDevice
          ? 'Sin datos de wearable'
          : isAndroid
            ? 'Sin acceso a Health Connect'
            : 'No pudimos leer tus datos de Apple Salud';

  const cardLabel = isHcAvailabilityCase
    ? 'QUÉ FALTA'
    : noDevice ? 'QUÉ NECESITAS' : isAndroid ? 'CÓMO ACTIVARLO' : 'QUÉ REVISAR';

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
        <Text style={st.cardLabel}>{cardLabel}</Text>
        {unsupported ? (
          <Text style={st.cardBody}>
            Tu dispositivo no es compatible con Health Connect, así que no podemos conectar un wearable. Puedes seguir usando Crescen para registrar tus comidas y seguir tu proteína.
          </Text>
        ) : needsInstall ? (
          <Text style={st.cardBody}>
            Crescen lee tu actividad a través de Health Connect, la app de Google que conecta tu wearable. No la tienes instalada todavía.
          </Text>
        ) : needsUpdate ? (
          <Text style={st.cardBody}>
            Tu versión de Health Connect es demasiado antigua para conectar tu wearable. Actualízala desde Google Play y vuelve a intentar.
          </Text>
        ) : noDevice ? (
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
        {unsupported ? (
          // Device can't run HC: Play Store / Settings would do nothing. The only path forward
          // is continuing without a wearable — make it the primary action.
          <PrimaryButton label="Continuar sin wearable" onPress={onSkip || onRetry} />
        ) : (needsInstall || needsUpdate) ? (
          <>
            <PrimaryButton
              label={needsUpdate ? 'Actualizar Health Connect' : 'Instalar Health Connect'}
              onPress={onOpenPlayStore || onOpenSettings}
            />
            {/* After installing/updating, re-check without leaving. */}
            <Pressable style={st.retryBtn} onPress={onRetry}>
              <Text style={st.retryText}>Reintentar</Text>
            </Pressable>
            {onSkip && (
              <Pressable style={st.secondaryBtn} onPress={onSkip}>
                <Text style={st.secondaryText}>Continuar sin wearable</Text>
              </Pressable>
            )}
          </>
        ) : (
          <>
            {!noDevice && (
              <PrimaryButton
                label={isAndroid ? 'Abrir Ajustes' : 'Abrir Ajustes de Salud'}
                onPress={onOpenSettings}
              />
            )}
            {/* The button NEVER re-prompts the OS permission dialog on either platform:
                iOS shows the native sheet only once; Android's onRetry only reads
                getGrantedPermissions (no dialog). So "Reintentar" on Android promised an action
                that never happened (it looked inert if the user hadn't gone to Settings). Unified
                copy on both: it re-checks the state after the user enabled the permission in
                Settings (also covers "granted but the watch hasn't synced yet"). Kept as a manual
                re-check — the foreground auto-revalidation doesn't always fire (e.g. the user
                toggled the permission without leaving the app). */}
            <Pressable style={st.retryBtn} onPress={onRetry}>
              <Text style={st.retryText}>Ya lo activé, verificar de nuevo</Text>
            </Pressable>
            {onSkip && (
              <Pressable style={st.secondaryBtn} onPress={onSkip}>
                <Text style={st.secondaryText}>Continuar sin wearable</Text>
              </Pressable>
            )}
          </>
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
