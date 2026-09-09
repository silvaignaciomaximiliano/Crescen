import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Touchable } from './Touchable';
import { colors, radius, space } from '../theme';

interface Props {
  segments: string[];
  active: number;
  onChange: (index: number) => void;
}

export function SegmentedControl({ segments, active, onChange }: Props) {
  return (
    <View style={s.container}>
      {segments.map((label, i) => (
        <Touchable
          key={label}
          style={[s.segment, i === active && s.segmentActive]}
          onPress={() => onChange(i)}
        >
          <Text style={[s.text, i === active && s.textActive]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{label}</Text>
        </Touchable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.segment,
    padding: 4,
  },
  segment: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: radius.segment - 2,
  },
  segmentActive: {
    backgroundColor: colors.brand,
  },
  text: {
    fontSize: 13,
    fontWeight: '600',
    fontFamily: 'Inter',
    color: colors.textMuted,
  },
  textActive: {
    color: colors.white,
  },
});
