import React from 'react';
import { Pressable, Text, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import { colors, radius, shadowBrand } from '../theme';

interface Props {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  icon?: string;
  style?: ViewStyle;
}

export function PrimaryButton({ label, onPress, disabled, icon, style }: Props) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.btn,
        shadowBrand,
        // 0.6 matches the app-wide Touchable press feedback; 0.85 was imperceptible on
        // the large red button. disabled (0.5) sits below 0.6 so a disabled press never
        // looks more active than an enabled one.
        pressed && { opacity: 0.6 },
        disabled && { opacity: 0.5 },
        style,
      ]}
    >
      {icon && <Text style={s.icon}>{icon}</Text>}
      <Text style={s.text} maxFontSizeMultiplier={1.2} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  btn: {
    height: 52,
    backgroundColor: colors.brand,
    borderRadius: radius.button,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  text: {
    color: colors.white,
    fontSize: 16,
    fontWeight: '700',
    fontFamily: 'Inter',
  },
  icon: {
    color: colors.white,
    fontSize: 22,
    fontWeight: '400',
    lineHeight: 22,
  },
});
