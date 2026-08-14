/**
 * Escala tipográfica de Crescen.
 *
 * Criterio de uso:
 * - display (34)  → Números hero de pantalla completa (balance calórico, recovery).
 * - title (22)    → Títulos de pantalla o sección principal.
 * - section (18)  → Subtítulos dentro de una pantalla (ej. "Composición corporal").
 * - body (15)     → Todo contenido legible: texto, macros, fechas, items de menú.
 * - caption (13)  → Metadatos, contexto secundario, timestamps, mensajes de estado.
 * - label (10-11) → Etiquetas uppercase sobre secciones o columnas.
 *
 * Mono (JetBrains Mono) solo para:
 * - Cifras que se comparan entre filas (adherencia, scores, calorías).
 * - Labels uppercase (secciones, encabezados de tabla).
 * No mezclar mono con Inter dentro del mismo bloque de texto corrido.
 */

export const font = {
  sans: 'Inter',
  mono: 'JetBrains Mono',
};

// Escala tipográfica
export const type = {
  // ─── Inter (UI y contenido) ────────────────────────────────────────────────
  display: { fontSize: 34, fontWeight: '800' as const, fontFamily: 'Inter' },
  title:   { fontSize: 22, fontWeight: '800' as const, fontFamily: 'Inter', letterSpacing: -0.4 },
  section: { fontSize: 18, fontWeight: '700' as const, fontFamily: 'Inter' },
  body:    { fontSize: 15, fontWeight: '400' as const, fontFamily: 'Inter' },
  bodyMed: { fontSize: 15, fontWeight: '500' as const, fontFamily: 'Inter' },
  bodySem: { fontSize: 15, fontWeight: '600' as const, fontFamily: 'Inter' },
  caption: { fontSize: 13, fontWeight: '400' as const, fontFamily: 'Inter' },

  // ─── JetBrains Mono (números y labels) ─────────────────────────────────────
  numLarge:  { fontSize: 34, fontFamily: 'JetBrains Mono', fontWeight: '700' as const },
  numMid:    { fontSize: 19, fontFamily: 'JetBrains Mono', fontWeight: '700' as const },
  numSmall:  { fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700' as const },
  label:     { fontSize: 10, fontFamily: 'JetBrains Mono', fontWeight: '700' as const, letterSpacing: 0.8, textTransform: 'uppercase' as const },
  labelMd:   { fontSize: 11, fontFamily: 'JetBrains Mono', fontWeight: '700' as const, letterSpacing: 0.8, textTransform: 'uppercase' as const },
};
