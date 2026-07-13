export const font = {
  sans: 'Inter',
  mono: 'JetBrains Mono',
};

// Escala tipográfica
export const type = {
  display: { fontSize: 34, fontWeight: '800' as const, fontFamily: 'Inter' },
  title:   { fontSize: 22, fontWeight: '800' as const, fontFamily: 'Inter', letterSpacing: -0.4 },
  section: { fontSize: 18, fontWeight: '700' as const, fontFamily: 'Inter' },
  body:    { fontSize: 15, fontWeight: '400' as const, fontFamily: 'Inter' },
  bodyMed: { fontSize: 15, fontWeight: '500' as const, fontFamily: 'Inter' },
  bodySem: { fontSize: 15, fontWeight: '600' as const, fontFamily: 'Inter' },

  // Mono (números, métricas, labels)
  numLarge:  { fontSize: 34, fontFamily: 'JetBrains Mono', fontWeight: '700' as const },
  numMid:    { fontSize: 19, fontFamily: 'JetBrains Mono', fontWeight: '700' as const },
  numSmall:  { fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700' as const },
  label:     { fontSize: 10, fontFamily: 'JetBrains Mono', fontWeight: '700' as const, letterSpacing: 0.8, textTransform: 'uppercase' as const },
  labelMd:   { fontSize: 11, fontFamily: 'JetBrains Mono', fontWeight: '700' as const, letterSpacing: 0.8, textTransform: 'uppercase' as const },
};
