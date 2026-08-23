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
 *
 * ═══ REGLAS DE ACCESIBILIDAD Y TRUNCADO ═══
 *
 * maxFontSizeMultiplier:
 * - CONTROLES (botones, segmentos, tabs, labels de filas): maxFontSizeMultiplier={1.2}
 *   Esto limita la expansión por fontScale del sistema a un 20% máximo, evitando
 *   truncado en pantallas angostas (320dp) cuando el usuario tiene fuente grande.
 * - CONTENIDO (mensajes del Coach, registro del día, copys explicativos): SIN LÍMITE.
 *   Es una app de salud — el usuario debe poder agrandar el contenido libremente.
 *
 * numberOfLines:
 * - En controles de ancho limitado (segmented, toggle, tabs): numberOfLines={1}
 *   como red de seguridad. Un texto truncado con "…" es visible y predecible;
 *   un texto que desaparece en silencio es un bug.
 * - En contenido: no aplicar (el texto debe fluir naturalmente).
 *
 * Copys de botones:
 * - Máximo ~20 caracteres en español para caber en 320dp con fontScale 1.2.
 * - Si un botón necesita más contexto, el texto explicativo va ARRIBA del botón
 *   (en un <Text> de body), no dentro del label del botón.
 *
 * ═══ REGLA DE ANCHO MÍNIMO (280dp efectivos) ═══
 *
 * El viewport mínimo es 280dp (320dp con Samsung "Zoom de pantalla" al máximo).
 * paddingHorizontal estándar: 22×2 = 44dp → ancho útil mínimo: 236dp.
 *
 * Límites por control:
 * - Segmented 3 opciones: 75dp por segmento → máx 9 chars @ fontSize 13
 * - Segmented 2 opciones: 113dp por segmento → máx 13 chars @ fontSize 15
 * - Botón (ancho completo): 236dp → máx 20 chars @ fontSize 16
 *
 * Si un copy no cabe en estas medidas, el copy es demasiado largo — acortarlo.
 * NUNCA resolver con fontWeight condicional entre estados: pesos distintos
 * producen mediciones distintas en Android y causan truncado en uno de los estados.
 * El contraste visual se logra con color y fondo, no con bold.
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
