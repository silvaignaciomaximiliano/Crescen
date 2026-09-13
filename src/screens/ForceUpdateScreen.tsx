import React from 'react';
import { View, Text, StyleSheet, Linking, Pressable } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors, radius, space } from '../theme';

interface Props {
  /** URL de la tienda (App Store / Play Store) para esta plataforma. */
  storeUrl: string | null;
  /** Copy override opcional desde la tabla (null = copy por defecto). */
  message?: string | null;
}

/**
 * Pantalla bloqueante de actualización obligatoria. Sin escape: el build
 * instalado está por debajo del mínimo. El único camino es actualizar.
 * El copy explica el PORQUÉ ("ya no es compatible") sin alarmar.
 */
export function ForceUpdateScreen({ storeUrl, message }: Props) {
  const openStore = () => {
    if (storeUrl) Linking.openURL(storeUrl).catch(() => {});
  };

  return (
    <View style={st.container}>
      {/* Icono flecha hacia arriba (monoline) */}
      <View style={st.iconWrap}>
        <Svg width={30} height={30} viewBox="0 0 24 24">
          <Path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </View>

      <Text style={st.title}>Actualiza para continuar</Text>
      <Text style={st.body}>
        {message ||
          'Esta versión de Crescen ya no es compatible. Instala la última versión para seguir usando la app con tus datos al día.'}
      </Text>

      <Pressable
        style={({ pressed }) => [st.button, pressed && { opacity: 0.85 }, !storeUrl && { opacity: 0.5 }]}
        onPress={openStore}
        disabled={!storeUrl}
      >
        <Text style={st.buttonText}>Actualizar</Text>
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen, padding: space.xl, justifyContent: 'center', alignItems: 'center' },
  iconWrap: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(226,35,26,0.12)', marginBottom: 24 },
  title: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, marginBottom: 12, textAlign: 'center', fontFamily: 'Inter' },
  body: { fontSize: 15, color: colors.textSecondary, marginBottom: 32, textAlign: 'center', lineHeight: 22, fontFamily: 'Inter', maxWidth: 320 },
  button: { backgroundColor: colors.brand, height: 54, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 48, shadowColor: colors.brand, shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  buttonText: { fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
});
