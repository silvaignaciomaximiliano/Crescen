import React from 'react';
import { View, StyleSheet, Platform, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme';

interface Props {
  children: React.ReactNode;
  /** Extra design padding above the content (default: 22) */
  paddingTop?: number;
  /** Extra design padding horizontal (default: 22) */
  paddingHorizontal?: number;
  /** Background color (default: bgScreen) */
  backgroundColor?: string;
  /** Additional style overrides */
  style?: ViewStyle;
}

/**
 * FixedFooter — anchors content at the bottom of the screen, above the system
 * navigation bar (Android) or home indicator (iOS).
 *
 * ⚠️  NO reintroducir el gate `Platform.OS === 'android' ? insets.bottom : 0`.
 * Esa premisa ("en iOS el SafeAreaView ya reserva el home indicator") es FALSA en
 * esta app: TODOS los SafeAreaView de App.tsx usan `edges={['top']}` → nunca aplican
 * el inset inferior en iOS. Con el gate por plataforma, en iOS el footer queda pegado
 * al borde y el home indicator tapa el botón (verificado en build 125, cuenta nueva iOS).
 * El bug era sistémico: el gate estaba copiado a mano en 8 pantallas full-screen.
 *
 * Regla correcta: el inset del sistema aplica en iOS Y Android; solo web es 0.
 * - iOS: home indicator → insets.bottom.
 * - Android: barra de navegación → insets.bottom.
 * - Web: sin insets del sistema → 0.
 * La design padding (espacio visual desde el borde) siempre se suma.
 */
export function FixedFooter({
  children,
  paddingTop = 22,
  paddingHorizontal = 22,
  backgroundColor = colors.bgScreen,
  style,
}: Props) {
  const insets = useSafeAreaInsets();

  // Inset del sistema en iOS (home indicator) Y Android (barra de nav). Solo web es 0.
  // NO gatear por Android: los SafeAreaView de la app son edges={['top']} y no protegen abajo.
  const systemInset = Platform.OS === 'web' ? 0 : insets.bottom;

  // Design padding: minimum visual space between the button and the screen edge.
  // This is additive to the system inset.
  const DESIGN_PADDING_BOTTOM = 16;

  return (
    <View
      style={[
        styles.container,
        {
          paddingBottom: systemInset + DESIGN_PADDING_BOTTOM,
          paddingTop,
          paddingHorizontal,
          backgroundColor,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
});
