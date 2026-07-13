# Prompt para Kiro — Pantalla "Registrar" v2 (flujo completo, post-auditoría)

> **Reemplaza `kiro-prompt-registrar.md`**. Conserva todo lo de v1 más los cambios de auditoría UX marcados con `[NUEVO]`. Si ya implementaste v1, aplicá solo las secciones marcadas `[NUEVO]`.

Implementa la pantalla **Registrar** de Crescen como un **bottom sheet** sobre la pantalla anterior atenuada (scrim `rgba(0,0,0,0.55)`, tocar fuera cierra). Stack: React Native + Expo. `View`/`Text`/`Pressable`/`TextInput` + `StyleSheet` (NUNCA CSS ni className), `react-native-svg` iconos, `expo-font` (Inter + JetBrains Mono). Sin emoji. Respeta `design-system.md`.

---

## Tokens relevantes
- Fondo sheet `#14181F` · fondo inputs/cards `#0A0C10` · bordes `rgba(255,255,255,.07–.12)`
- Texto: título `#EEF1F5` · secundario `#8A93A2` · terciario `#565E6E` · label `#A8B0BD`
- Rojo CTA `#E2231A` · verde objetivo `#2FBF71` · azul dato `#2E7BE8` · ámbar ★ `#E5A23B`
- Mono labels: JetBrains Mono 10px `letterSpacing .08` MAYÚSCULAS `#565E6E`
- Radios: chips 11 · cards 14 · CTA 16 · alto CTA 54

---

## Estructura del sheet

**Handle:** pastilla 40×5 centrada, `rgba(255,255,255,.18)`, radio 3.

**Header:** fila con título "Registrar" (20px 700 `#EEF1F5`) a la izquierda + botón ✕ a la derecha (30×30, radio circular, fondo `#1B2029`).

> `[NUEVO]` **No hay ícono de carrito en el header.** El header solo tiene título + ✕.

Debajo del header: **buscador en vivo** (campo único, fondo `#0A0C10` radio 14, alto 50, lupa izquierda). Borde e ícono pasan a azul `#2E7BE8` cuando hay texto.

El cuerpo cambia según el estado del campo:

---

## Camino 1 — Rápido: "LO DE SIEMPRE" (campo vacío)

Lista de favoritos. Cada fila: `★ ámbar (rellena)` izquierda + nombre + `(kcal · Xg prot)` + botón `+` derecha.

**Botón `+` — estilo según modo bandeja:**
- Modo normal: fondo `#E2231A`, color icono `#fff`
- `[NUEVO]` Modo bandeja activo: fondo `transparent`, borde `1.5px solid rgba(226,35,26,.6)`, color icono `#E2231A`

Tocar `+` → registra al instante (sin teclado). **2 toques: Registrar → +.**
Tocar `★` → quita ese alimento de "Lo de siempre" (estrella apagada, contorno `#565E6E`).

**Orden sensible a la hora:** mañana (5–11h) suben desayuno (avena, café, huevos, yogur, fruta, pan); resto del día, platos principales. Orden estable dentro de cada grupo.

### `[NUEVO]` Botón toggle bandeja — al pie de "LO DE SIEMPRE"

Botón de ancho completo debajo de los favoritos. Dos estados:

**Inactivo:**
```
[ 🛒 Agregar varios a la vez ]
borde: 1px dashed rgba(255,255,255,.12)
fondo: transparent · color: #565E6E
```

**Activo:**
```
[ 🛒 Bandeja activa ]
borde: 1px solid rgba(226,35,26,.35)
fondo: rgba(226,35,26,.08) · color: #E2231A
```

Tocar activa/desactiva el modo bandeja. Al activar: toast `"Modo bandeja — tocá + o buscá para acumular"` (fondo `#1B2029`, borde `rgba(226,35,26,.4)`).

---

## Camino 2 — Buscar (campo con texto)

Filtra mientras se escribe. Cada fila: `★` izquierda (apagada: contorno `#565E6E` / activa: ámbar rellena) + nombre + `(porción · kcal · prot)` + `+` derecha.

El botón `+` usa el mismo estilo dinámico que en "Lo de siempre" (normal vs modo bandeja, ver Camino 1).

Tocar `+` → registra 1× con la porción default.
Tocar el nombre/fila → expande **inline** el selector de porción.

### Selector de porción

**Modo unidad** (`unitG` definido, ej. huevo `unitG:50`):
- Stepper −/+ cuenta unidades: "1 huevo", "2 huevos".
- Macros: `(unitG × qty) / 100 × kcal100`.
- Botón "Agregar" rojo confirma.

**Modo peso** (sin `unitG`):
- Chips de porciones del `food.portions` (ej. 150g / 100g) + campo "otra g" (`keyboardType="numeric"`, confirma con `returnKeyType="done"`).

### Preparación (pre-seleccionada siempre)

Para `proteina`, `plato`, `carbo`, `verdura`: chips PREP encima de la porción. **Pre-seleccionar siempre el primer modificador** (nunca estado sin selección). Activo: fondo `#E2231A` / color `#fff`.

### Ancla "¿No está? Estimar con IA"

Al pie de los resultados: botón dashed con isotipo IA. Si no hay resultados: CTA destacado (gradiente rojo-azul). Lleva al Camino 3.

---

## Camino 3 — Estimar con IA

### Spinner

Estado "Estimando…":
```
[spinner girando]
Estimando "<texto>"…
```
> `[NUEVO]` **Sin subtexto** "Calculando calorías y proteína" — es redundante.

### Preguntas de clarificación

Si la IA devuelve `needsClarification: true`, mostrar las preguntas con chips de opción cerrada. Pre-seleccionar la opción `default: true` (o la del medio si no viene marcada).

> `[NUEVO]` **Sin copy técnico** "Alimento sin variantes relevantes — estimación directa." — simplemente no mostrar ese mensaje; la UI avanza sola.

### Patrón supuestos / Ajustar (mantener de v1)

Toda estimación muestra siempre el banner de supuestos:
```
┌──────────────────────────────────────────────┐
│ ⚠  Asumí: Normal · Con aceite     Ajustar › │
└──────────────────────────────────────────────┘
```
Fondo `rgba(46,123,232,.07)`, borde `rgba(46,123,232,.22)`, ícono triángulo `#5B92E8`. Tocar "Ajustar ›" → expande las preguntas para editar.

### Tarjeta de estimación

```
PORCIÓN ESTIMADA · Xg
┌────────────┬────────────┐
│    290     │    42g     │
│   KCAL     │  PROTEÍNA  │
└────────────┴────────────┘
```

### `[NUEVO]` CTA restructurado

```
[      Agregar      ]   ← rojo, ancho completo, alto 52
  ★ Fijar en lo de siempre  ·  Cancelar   ← texto terciario #565E6E
```

- "Agregar" es el único CTA primario. Full-width. Sin botón ★ al lado.
- "★ Fijar en lo de siempre" y "Cancelar" son **links de texto** en la misma fila debajo, con `·` como separador. Font 13px `#565E6E`.
- Sin ícono ★ SVG compitiendo con el botón rojo.

---

## Camino 4 — Fijar ★

Tocar ★ en cualquier resultado → se llena ámbar y el alimento queda en "Lo de siempre". Tocar de nuevo → se quita. Mismo gesto en resultados y en Lo de siempre. Persistir lista.

---

## Camino 5 — Bandeja (modo multi-agregar)

### Activación `[NUEVO]`

**No hay ícono de carrito en el header.** La bandeja se activa exclusivamente desde el botón toggle al pie de "Lo de siempre" (ver Camino 1). Una sola entrada, siempre visible.

En modo bandeja, todos los `+` (Lo de siempre, resultados, stepper "Agregar", IA "Agregar") van a `tray[]` en vez del día. El sheet **no se cierra**. Toast breve: `"[nombre] → bandeja"` con borde `rgba(226,35,26,.4)`.

### Tray bar (barra de progreso, igual a v1)

Cuando `tray.length > 0`, mostrar barra sticky al fondo del sheet:
```
[ 3 ]  3 en bandeja          Ver →
       650 kcal · 52g prot
```
Fondo `#0A0C10`, borde `rgba(226,35,26,.5)`, radio 14. Badge rojo a la izquierda. Tocar → abre Vista Bandeja.

---

## Vista Bandeja `[NUEVO — rediseño completo]`

Sustituye el contenido del sheet. El hub vuelve con botón "← Buscar".

### Header
```
[← Buscar]   Bandeja   [🗑 Vaciar]
```

- **"← Buscar"**: radio 10, fondo `#1B2029`, borde `rgba(255,255,255,.1)`, texto 13px 600 `#8A93A2` + chevron izquierdo. Vuelve al hub con la bandeja intacta.
- **"Bandeja"**: título 18px 700 `#EEF1F5`, centrado.
- **"Vaciar"**: botón derecha, fondo `#1B2029`, borde dinámico (ver más abajo).

#### `[NUEVO]` Vaciar — doble toque para confirmar

```
Estado normal:  ícono trash + "Vaciar"   → color #565E6E, borde rgba(255,255,255,.08)
Primer toque:   ícono trash + "¿Confirmar?"  → color #E5A23B, borde rgba(229,162,59,.4)
  Si no hay 2do toque en 3s → vuelve al estado normal
Segundo toque:  vacía tray[], desactiva modo bandeja,
                toast "Bandeja vaciada", vuelve al hub
```

### Lista de items (scroll)

Cada fila: punto rojo `•` + nombre + `kcal · Xg prot` + botón ✕ (`#1B2029` radio 8).

### Total (fila fija)
```
TOTAL                    X kcal · Yg prot
```
Separador arriba, label mono `#565E6E`, valores mono `#EEF1F5` / prot `#2FBF71`.

### `[NUEVO]` Acordeón "GUARDAR EN LO DE SIEMPRE"

Fila tappable con separador arriba. No existe el botón ★ separado de v1.

```
★  GUARDAR EN LO DE SIEMPRE           ›
   Sin guardar
```

**La ★ en el header del acordeón** es un SVG 16×16:
- Cerrado (inactivo): `fill: none`, `stroke: #565E6E`
- Abierto (activo): `fill: #E5A23B`, `stroke: #E5A23B`

**Al abrir el acordeón** (un solo toque):
1. `traySaveCombo = true` — el guardado se activa automáticamente
2. Se pre-selecciona la etiqueta según la hora:
   - 5–11h → Desayuno
   - 11–15h → Almuerzo
   - 15–20h → Colación
   - resto → Cena
3. El campo nombre se pre-llena con la etiqueta (ej. "Almuerzo")

**Al cerrar el acordeón**: `traySaveCombo = false` — el guardado se cancela.

**Contenido del acordeón (5 chips + campo condicional):**

```
[Desayuno] [Almuerzo] [Colación] [Cena] [Otro]
```

Chips con `flex-wrap`. Activo: fondo `#E2231A` / texto `#fff`. Inactivo: fondo `#14181F` / borde `rgba(255,255,255,.12)` / texto `#A8B0BD`.

Seleccionar Desayuno/Almuerzo/Colación/Cena → pre-llena el nombre con esa etiqueta. **Sin campo de texto visible.**

Seleccionar **"Otro"** → aparece un `TextInput` debajo de los chips:
```
[        Nombre del combo              ]
fondo #0A0C10, borde rgba(255,255,255,.1), radio 10, alto 42
```

El campo se pre-llena vacío; el usuario escribe libremente.

**Resumen cuando está cerrado:**
- Inactivo: `Sin guardar`
- Activo con etiqueta: ej. `Almuerzo`
- Activo con Otro + nombre: muestra el nombre escrito

### CTA (sticky, siempre visible)
```
[  Registrar todo · X kcal · Yg prot  ]
```
Rojo `#E2231A`, alto 54, radio 16, sombra `rgba(226,35,26,.3)`. Registra todos los items, guarda combo si acordeón activo, cierra sheet.

> `[NUEVO]` **No hay "Vaciar bandeja" texto debajo del CTA.** El "Vaciar" está en el header.

---

## Comportamiento de teclado (sin cambios)

- `KeyboardAvoidingView` para buscador + resultados.
- `ScrollView` con `keyboardShouldPersistTaps="handled"`.
- El buscador **no** hace focus automático al abrir el sheet (Camino 1 no necesita teclado).
- Campos numéricos: `keyboardType="numeric"`, `returnKeyType="done"`, `onSubmitEditing`.

---

## Reglas generales (sin cambios)

- **Deshacer:** registro normal (no bandeja) → toast con "Deshacer" visible 3.2s. Bandeja NO tiene deshacer.
- Color con significado, nunca única señal. Sin emoji. Iconos `react-native-svg` stroke 2 round.
- Inter UI / JetBrains Mono para números, kcal, g, labels mono.
- Al cerrar sheet: limpiar búsqueda + estado IA. La bandeja persiste en sesión.
- "Lo de siempre" se alimenta de ★. Persistir en AsyncStorage.

---

## Resumen de toques por camino

| Camino | Flujo | Toques |
|--------|-------|--------|
| 1 · Rápido | Registrar → + en Lo de siempre | **2** |
| 2 · Buscar | Escribir → + quick add | **2–3** |
| 2 · Buscar | Escribir → tap fila → elegir porción | **3–4** |
| 3 · IA (sin preguntas) | Tap "Estimar" → Agregar | **3** |
| 3 · IA (con preguntas) | Tap "Estimar" → responder chips → Agregar | **4–5** |
| 4 · Fijar ★ | Tap ★ en cualquier resultado | **1** |
| 5 · Bandeja | "Agregar varios" → N×(+) → "Ver →" → "Registrar todo" | **2N+2** |

---

## Contrato de IA (producción, sin cambios)

- **1ª llamada:** `content: 'Alimento a registrar: "<texto>"'`
- **2ª llamada:** `content: 'Alimento: "<texto>". Detalles confirmados: <id:valor, …>. Estima valores nutricionales.'`
- Modelo: `claude-sonnet-4`, `max_tokens: 1000`, parsear `content[].text`, limpiar fences.
- JSON esperado:
  ```json
  {
    "needsClarification": true,
    "questions": [
      { "label": "Corte", "id": "corte", "options": ["Pechuga","Muslo"], "default": "Pechuga" }
    ],
    "estimate": { "name": "string", "kcal": 0, "protein": 0, "carbs": 0, "fat": 0, "grams": 0 }
  }
  ```
- Errores: try/catch → fallback manual (gramos/kcal/proteína).
- Caché: mismo alimento + mismos detalles → reusar sin re-llamar.
- Proxy backend (no exponer API key en cliente).

---

## Referencia visual
Los frames HTML de referencia están en `handoff/frames/`:
- `08-1-hub.html` — Hub: buscador + Lo de siempre + botón "Agregar varios"
- `09-2-buscar.html` — Resultados con porción expandida
- `10-3-crear-con-ia.html` — Flujo IA con preguntas + estimación
- `11-4-porcion-agregar.html` — Selector de porción (modo unidad y peso)
- `12-5-bandeja.html` — Vista Bandeja v2 (post-auditoría)
