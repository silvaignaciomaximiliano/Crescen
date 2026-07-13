# Crescen · Design System (steering file)

> Pegá este archivo en `.kiro/steering/design-system.md`.
> Stack: **React Native + Expo** (corre como web app, deploy en Cloudflare Pages).
> Regla de oro: **nunca CSS/className.** Todo con primitivas RN (`View`, `Text`, `Pressable`, `ScrollView`) + `StyleSheet.create`. SVG con `react-native-svg`. Fuentes con `expo-font`.

---

## 1. Color (tokens)

```ts
// theme/colors.ts
export const colors = {
  // Marca
  brand:        '#E2231A', // rojo Crescen — CTAs primarios, acción, alerta de marca
  brandBlue:    '#2E7BE8', // azul = DATO WHOOP (gasto calórico, foco de input, IA, strain)
  logoBlue:     '#0B5FBF', // solo el arco del logo

  // Fondos
  bgScreen:     '#0A0C10', // fondo de pantalla
  bgSheet:      '#06080B', // fondo detrás de modales/sheets
  bgCard:       '#14181F', // tarjetas, inputs elevados
  bgInput:      '#0A0C10', // input sobre tarjeta (con borde)
  bgNav:        '#0d1117', // barra de navegación inferior

  // Texto
  textPrimary:   '#EEF1F5',
  textSecondary: '#A8B0BD',
  textMuted:     '#8A93A2',
  textFaint:     '#565E6E', // labels mono, captions

  // Estado (semántica — NO decorar con esto)
  ok:     '#2FBF71', // en objetivo / cumplido / conectado
  warn:   '#F5A524', // corto / fuera de rango
  alert:  '#E2231A', // bajo / alerta (= brand)
  strain: '#3E78D6', // strain Whoop (carga, neutro: ni bueno ni malo)

  // Bordes (siempre blanco con alpha sobre fondo oscuro)
  border:       'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(255,255,255,0.10)',
};
```

**Semántica de color (regla dura):** el color solo comunica ESTADO, nunca decora.
- verde = en objetivo · ámbar = corto/fuera · rojo = alerta o marca · azul = dato de Whoop.
- El color nunca es la única fuente: SIEMPRE va un número o palabra al lado.
- Strain va en azul porque es carga, no tiene bueno/malo (jamás verde/rojo).

---

## 2. Tipografía

Dos familias, cargadas con `expo-font`:
- **Inter** (400, 500, 600, 700, 800) — toda la UI.
- **JetBrains Mono** (400, 500, 700) — NÚMEROS, métricas, labels en mayúscula, fechas.

```ts
// theme/type.ts
export const font = {
  sans: 'Inter',
  mono: 'JetBrainsMono',
};
// Escala usada en el mockup (tamaños en px = dp en RN)
// Display 30-34/800 · Title 22-26/800 · Section 18-20/700
// Body 15-16/400-500 · Label mono 10-12/700 letterSpacing 0.08 UPPERCASE
// Número grande mono 19-34/700-800
```
Labels de sección: `JetBrains Mono`, 10px, `letterSpacing: 0.8`, `textTransform: 'uppercase'`, color `textFaint`.

---

## 3. Radios, sombra, spacing

```ts
export const radius = { card: 18, input: 13, button: 15, pill: 999, segment: 13 };
export const space  = { xs: 6, sm: 12, md: 16, lg: 18, xl: 22 }; // padding/gap
// Sombra de botón primario (en web/iOS):
export const shadowBrand = {
  shadowColor: '#E2231A', shadowOpacity: 0.30, shadowRadius: 20,
  shadowOffset: { width: 0, height: 8 }, elevation: 6,
};
```
Layout: usar `flexDirection`, `gap` (RN ≥0.71 soporta `gap`) o márgenes. Nunca posicionar UI con whitespace.

---

## 4. Componentes base (contrato)

**PrimaryButton** — fondo `brand`, alto 52–56, `radius.button`, texto `#fff` 16/700 centrado, `shadowBrand`. Estados: presionado = opacity 0.85.

**Card** — `bgCard`, `borderWidth:1` `border`, `radius.card`, padding 16–18.

**Input** — `bgInput`, `borderWidth:1` `borderStrong`, `radius.input`, alto 50–54, texto 15. Foco: borde `brandBlue` + cursor. Placeholder color `textFaint`.

**Segmented control** — contenedor `bgCard` + borde, padding 4, `radius.segment`; segmento activo `brand` + texto blanco 700, inactivo texto `textMuted`.

**List row** — alto auto, padding vertical 12–15, separadores `borderBottom` con `border`. Label izq `textSecondary`/`textPrimary`, valor der mono.

**Bottom nav** — 3 items (Hoy · Progreso · Coach), alto 74, borde superior `border`, fondo `bgNav`. Iconos **monoline** con `react-native-svg` (stroke 2). Activo = `brand`, inactivo = `textFaint`. NUNCA emoji.

**Destructivos** (cerrar sesión, cancelar, eliminar) = texto/`›` en `brand`, separados visualmente de acciones neutras.

---

## 5. Reglas de producto (no romper)

1. **Sin emoji** en UI. Iconos monoline (react-native-svg). Glifos ✓ ✕ ↑↓→ ok como texto.
2. **Registrar** es la acción primaria de Hoy (botón rojo fijo abajo).
3. **Progreso = 2 tabs**: Nutrición · Composición. (Recovery/sueño/strain NO se replican — viven en Whoop; en Crescen solo el recovery de HOY porque acciona el día.)
4. **Coach es factual**: responde con datos del usuario ("recovery 37%, debajo de tu media"), nunca "deberías".
5. **Sin leyendas ni tour**: la UI se explica sola; el dato siempre acompaña al color.
6. Períodos de Progreso: **Semana · Mes · 3M · 6M** (sin Año).

---

## 6. Assets a cablear (no están en el mockup)

- Datos reales: Whoop (recovery, sueño, strain, gasto) + base de alimentos + IA de estimación.
- Estados que el mockup no muestra: **loading, vacío, error, sin conexión**.
- Fuentes Inter + JetBrains Mono (Google Fonts) vía `expo-font`.
