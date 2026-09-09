import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Touchable } from './Touchable';
import { colors } from '../theme';

interface Props {
  label: string;
  value?: string;
  valueColor?: string;
  onPress?: () => void;
  last?: boolean;
  right?: React.ReactNode;
}

export function ListRow({ label, value, valueColor, onPress, last, right }: Props) {
  const Wrapper = onPress ? Touchable : View;

  return (
    <Wrapper onPress={onPress} style={[s.row, !last && s.border]}>
      <Text style={s.label}>{label}</Text>
      {right || (value !== undefined && (
        <Text style={[s.value, valueColor ? { color: valueColor } : null]}>{value}</Text>
      ))}
    </Wrapper>
  );
}

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
  },
  border: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  label: {
    fontSize: 15,
    color: colors.textSecondary,
    fontFamily: 'Inter',
  },
  value: {
    fontSize: 15,
    fontWeight: '500',
    fontFamily: 'JetBrains Mono',
    color: colors.textPrimary,
  },
});
