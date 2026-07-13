import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

interface Props {
  size?: number;
  theme?: 'dark' | 'light';
  showTagline?: boolean;
}

const RED = '#E2231A';
const BLUE = '#0B5FBF';

/**
 * BrandLogo — Lockup: anillo bicolor + wordmark centrados, leyenda debajo.
 */
export function CrescenLogo({ size = 28, theme = 'dark', showTagline = true }: Props) {
  const ringSize = size * 1.2;
  const r = (ringSize - 5) / 2;
  const cx = ringSize / 2;
  const cy = ringSize / 2;
  const textColor = theme === 'dark' ? '#EEF1F5' : '#16181d';

  const topArc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const bottomArc = `M ${cx + r} ${cy} A ${r} ${r} 0 0 1 ${cx - r} ${cy}`;

  return (
    <View style={st.container}>
      {/* Fila: anillo + wordmark */}
      <View style={st.row}>
        <Svg width={ringSize} height={ringSize} viewBox={`0 0 ${ringSize} ${ringSize}`}>
          <G transform={`rotate(-45, ${cx}, ${cy})`}>
            <Path d={topArc} fill="none" stroke={RED} strokeWidth={5} strokeLinecap="round" />
            <Path d={bottomArc} fill="none" stroke={BLUE} strokeWidth={5} strokeLinecap="round" />
          </G>
        </Svg>
        <Text style={[st.wordmark, { fontSize: size, color: textColor }]}>CRESCEN</Text>
      </View>
      {/* Leyenda centrada debajo */}
      {showTagline && (
        <Text style={st.tagline}>Know your real energy balance</Text>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  container: { alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wordmark: {
    fontFamily: 'Inter',
    fontWeight: '800',
    letterSpacing: 1.8,
  },
  tagline: {
    fontFamily: 'JetBrains Mono',
    fontSize: 10,
    color: '#565E6E',
    marginTop: 10,
  },
});
