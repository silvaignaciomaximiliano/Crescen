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
 * Rationale:
 * - The parent SafeAreaView is from `react-native` (not `react-native-safe-area-context`).
 * - On iOS, RN's SafeAreaView applies insets as padding. A child with
 *   `position: absolute, bottom: 0` sits at the bottom of the padded area — already safe.
 * - On Android, RN's SafeAreaView is a no-op. Without explicit insets, content at
 *   `bottom: 0` goes behind the system navigation bar.
 * - On web, there are no system insets.
 *
 * Therefore: apply `insets.bottom` only on Android.
 * The design padding (visual space from the edge) is always applied.
 *
 * ⚠️  SUPUESTO: en iOS este componente devuelve 0 de inset porque asume que el
 * padre está envuelto en SafeAreaView (de react-native), que ya reserva el
 * espacio del home indicator. Si una pantalla futura renderiza FixedFooter SIN
 * estar dentro de un SafeAreaView, el footer quedará pegado al borde inferior
 * en iOS sin protección. En ese caso, cambiar la condición a:
 *   const systemInset = Platform.OS === 'web' ? 0 : insets.bottom;
 * o envolver la pantalla en SafeAreaView.
 */
export function FixedFooter({
  children,
  paddingTop = 22,
  paddingHorizontal = 22,
  backgroundColor = colors.bgScreen,
  style,
}: Props) {
  const insets = useSafeAreaInsets();

  // Only Android needs the system inset — iOS SafeAreaView already accounts for it,
  // and web has no system navigation bar.
  const systemInset = Platform.OS === 'android' ? insets.bottom : 0;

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
