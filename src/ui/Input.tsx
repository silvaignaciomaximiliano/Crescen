import React, { useState } from 'react';
import { TextInput, StyleSheet, TextInputProps, View, Text } from 'react-native';
import { colors, radius } from '../theme';

interface Props extends TextInputProps {
  label?: string;
}

export function Input({ label, style, ...props }: Props) {
  const [focused, setFocused] = useState(false);

  return (
    <View>
      {label && <Text style={s.label}>{label}</Text>}
      <TextInput
        style={[s.input, focused && s.focused, style]}
        placeholderTextColor={colors.textFaint}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardAppearance="dark"
        {...props}
      />
    </View>
  );
}

const s = StyleSheet.create({
  label: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: 'JetBrains Mono',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: colors.textFaint,
    marginBottom: 6,
  },
  input: {
    height: 52,
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.input,
    color: colors.textPrimary,
    fontSize: 15,
    fontFamily: 'Inter',
    paddingHorizontal: 16,
  },
  focused: {
    borderColor: colors.brandBlue,
  },
});
