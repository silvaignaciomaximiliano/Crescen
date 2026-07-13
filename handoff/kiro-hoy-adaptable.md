# Kiro — Pantalla "Hoy" adaptable según wearable

> Va junto a `.kiro/steering/design-system.md` (tokens, componentes, reglas). RN + Expo + TS. Nunca CSS/className: `View`/`Text`/`Pressable`/`ScrollView` + `StyleSheet`. SVG con `react-native-svg`. Mockup de referencia: `Hoy adaptable - propuestas.dc.html` (Dirección A).

## Contexto
En "Hoy", la franja inferior hoy muestra 3 métricas de Whoop: **Recovery · Sueño · Strain**. Apple Health, Garmin y Huawei **no** entregan Recovery ni Strain (son scores propietarios de Whoop) y decidimos **no estimarlos**. Solo entregan **Calorías totales** y **Sueño**.

Filosofía: "Si una métrica no existe, no la inventamos." Nada de estados vacíos, placeholders, "no disponible", ni tarjetas bloqueadas.

## Tarea
Hacé la pantalla "Hoy" **source-aware**: el bloque inferior se reorganiza según el wearable conectado. Todo lo de arriba es universal.

### Alcance (por ahora)
- Implementá las dos variantes del bloque inferior: **Whoop** (3 métricas, como está) y **Apple Salud** (tarjeta de Sueño — Dirección A).
- Garmin y Huawei: **NO** en esta etapa. Reusarán el mismo componente de tarjeta de Sueño cuando se conecten (dejá la variante preparada, sin construir sus pantallas).

### Universal (no cambia entre fuentes)
- **Balance**: misma tarjeta. Importante: la etiqueta del gasto pasa de "GASTO WHOOP" a solo **"GASTO"** (genérica).
- **Proteína**, **Registro del día**, footer "Registrar", tab bar: igual.

### Bloque inferior · variante por fuente
Un **único componente** `TodayContextBlock` que recibe `source` y renderiza:

**`source === 'whoop'`** → franja de 3 columnas, igual a la actual:
`RECOVERY 37%` (rojo si bajo) · `SUEÑO 79%` · `STRAIN 4.0`. Label "WHOOP · HOY".

**`source === 'apple'`** → **tarjeta de Sueño** (Dirección A):
- Label mono: `SUEÑO · APPLE SALUD`.
- Duración grande (JetBrains Mono, ~34px, `textPrimary`): ej. **"7h 20"** + "dormido" en `textMuted`.
- **Sparkline de las últimas 7 noches**: 7 barras verticales (duración por noche), la de hoy resaltada en indigo `#6B72A6`, las otras en `rgba(107,114,166,.35)`.
- Pie: `ÚLTIMAS 7 NOCHES` (izq) · `media 7h 05` (der), mono `textMuted`.
- **Sin "Calidad %" y sin barra de calidad** (se eliminaron: no rotular un score = ruido).
- Mismo alto aproximado que la franja Whoop → el layout no se desbalancea.

> El indigo `#6B72A6` es un acento neutro de "sueño/noche", distinto del azul de dato Whoop. No es semántico de estado (no verde/ámbar/rojo).

### Datos (reales, nunca estimados)
- Sueño Apple: de `healthKitService` (`SleepAnalysis`) → duración de hoy + las 6 noches previas para el sparkline y la media.
- Whoop: recovery/sueño/strain de su API, como hoy.
- Si la fuente Apple aún no devolvió sueño (usuario nuevo / sin muestras): mostrá el estado **"sin datos aún"** dentro de la misma tarjeta (no la ocultes, no rompas el layout). Ver regla de detección de permisos en `apple-health-integration.md` Parte C.

## Reglas
- Tokens y componentes de `design-system.md`. Sin emoji; iconos monoline stroke 2.
- Color solo como estado, siempre con número/palabra al lado.
- Selección de fuente y conexión: ya cubiertas en `apple-health-integration.md` (no las re-implementes acá).

## Antes de codear
Devolveme un plan corto: dónde vive `source` (estado/contexto), la firma de `TodayContextBlock` y de la tarjeta de Sueño, y de dónde sale el array de 7 noches. No generes UI hasta que confirme.
