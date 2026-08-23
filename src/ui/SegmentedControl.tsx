import React from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import { colors, radius, space } from '../theme';
import { Sentry } from '../lib/sentry';

interface Props {
  segments: string[];
  active: number;
  onChange: (index: number) => void;
}

export function SegmentedControl({ segments, active, onChange }: Props) {
  return (
    <View style={s.container}>
      {segments.map((label, i) => (
        <Pressable
          key={label}
          style={[s.segment, i === active && s.segmentActive]}
          onPress={() => onChange(i)}
          onLayout={Platform.OS === 'android' ? (e) => {
            Sentry.captureMessage(`[seg-layout] label="${label}" active=${i === active} w=${Math.round(e.nativeEvent.layout.width)}`, 'info');
          } : undefined}
        >
          <Text style={[s.text, i === active && s.textActive]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{label}</Text>
        </Pressable>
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
