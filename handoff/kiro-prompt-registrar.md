# Prompt para Kiro — Pantalla "Registrar" (flujo completo, simple y ágil)

Copia y pega lo siguiente en Kiro. Implementa la pantalla **Registrar** de Crescen con todo su comportamiento. Es la función más usada de la app, así que la prioridad es: **mínimos toques, sin fricción, sin teclado salvo cuando hace falta**.

---

Implementa la pantalla **Registrar** de Crescen como un **bottom sheet** sobre la pantalla anterior atenuada (scrim `rgba(0,0,0,0.55)`, tocar fuera cierra). Stack: React Native + Expo. Usa `View`/`Text`/`Pressable`/`TextInput` + `StyleSheet` (NUNCA CSS ni className), `react-native-svg` para iconos, `expo-font` (Inter + JetBrains Mono). Sin emoji. Respeta los tokens de `design-system.md`.

## Tokens usados aquí
- Fondo sheet **#14181F**, fondo pantalla/inputs **#0A0C10**, bordes `rgba(255,255,255,.07–.12)`.
- Texto: título **#EEF1F5**, secundario **#8A93A2**, terciario/placeholder **#565E6E**, label fuerte **#A8B0BD**.
- Rojo CTA/acción **#E2231A**; verde proteína/objetivo **#2FBF71**; azul dato/foco **#2E7BE8**; ámbar favorito ★ **#E5A23B**.
- Labels mono: JetBrains Mono 10px `letterSpacing .08em` #565E6E MAYÚSCULAS.
- Radios 11–16; CTA alto 50–54.

## Estructura (UNA sola pantalla, sin sub-navegación)
Encabezado: título **"Registrar"** + botón cerrar (✕). Debajo, un **buscador en vivo** (campo único, fila #0A0C10 radio 14, ícono lupa). El borde y el ícono pasan a azul **#2E7BE8** cuando hay texto.

El cuerpo cambia según el estado del campo:

### A) Campo vacío → "LO DE SIEMPRE"
- Lista de los alimentos favoritos del usuario. Cada fila: **★ ámbar (#E5A23B, rellena)** a la IZQUIERDA + nombre + (kcal · prot) + botón **`+` rojo** a la derecha.
- Tocar **`+`** → registra esa comida al instante (sin teclado). **Este es el camino rápido: 2 toques (Registrar → +).**
- Tocar la **★** → quita ese alimento de "Lo de siempre" (se apaga). Sin modo "editar" aparte: la estrella encendida ES el control de quitar.

### B) Campo con texto → RESULTADOS en vivo (misma pantalla, sin cambiar de vista)
- Filtra la base mientras se escribe. Cada fila: **★ a la IZQUIERDA** (apagada: contorno #565E6E / encendida: ámbar rellena si ya es favorito) + nombre + (porción base `g` · kcal · prot) + **`+` rojo** a la derecha.
- Tocar **`+`** → registra 1× directo.
- Tocar el **nombre/fila** → expande **inline** (debajo, sin pantalla nueva) una fila de porciones: chips **50g · 100g · 150g · 200g** (cada uno muestra los gramos grandes + su kcal debajo) **+ un chip "otra"** que es un `TextInput` numérico. Tocar un chip de gramos → registra directo con esa porción. En "otra": escribir gramos y confirmar con la tecla **Done** del teclado (`returnKeyType="done"` + `onSubmitEditing`) — NO un botón extra.
- Tocar la **★** de un resultado → lo fija en "Lo de siempre" (mismo gesto que en la sección A, por consistencia).
- **Camino buscar: 2–3 toques.**

### C) Sin coincidencias → "Estimar con IA" (IA REAL, dos llamadas)
- Si el texto no matchea nada, muestra un botón **"Estimar '<texto>' con IA"** (con el isotipo del anillo rojo/azul).
- La estimación la entrega la **IA real de Crescen** (la misma arquitectura de producción, ver sección "Contrato de IA" abajo). **La IA decide si necesita preguntar y qué preguntar** — NO hardcodees las preguntas por keyword.

Flujo de pantalla:
1. Al tocar "Estimar con IA" → estado **"Estimando…"** (spinner) mientras corre la **1ª llamada** con el nombre del alimento.
2. La IA responde una de dos cosas:
   - **`needsClarification: true`** → muestra **UNA sola pantalla** con las **2–4 preguntas que devolvió la IA** (cada una como grupo de chips de opción cerrada, sin teclado; selección única por grupo; preselecciona una opción razonable). Las preguntas son dinámicas: para "carne" puede venir Corte/Preparación/Porción; para "jugo", Tamaño/Azúcar; etc. Renderiza lo que mande la IA, sea lo que sea.
   - **`needsClarification: false`** → salta directo al resultado (alimento sin ambigüedad, ej. "manzana").
3. Cuando el usuario ajusta los chips y confirma, corre la **2ª llamada** (nombre + respuestas) y se muestra el resultado: tarjeta con **PORCIÓN (g) + KCAL + PROTEÍNA** (y carbs/grasa si la app los usa). Acciones: **★** (fijar en "Lo de siempre") + **Agregar** (rojo) + "Cancelar".
- Mantené las preguntas siempre como **chips de opción cerrada** (la IA las entrega así). Nada de formularios largos ni texto libre. Si la IA devuelve >4, mostrá solo las primeras 4.

### Patrón "supuestos + Ajustar" (CLAVE — no omitir)
El riesgo real no es que la IA pregunte de más, sino que **decida NO preguntar y estime mal en silencio** (ej. un yogur puede ser descremado, griego o proteico → ~2× proteína). Para neutralizarlo, **toda estimación —con o sin preguntas— muestra los supuestos y permite corregirlos en 1 toque**:
- En el resultado, sobre la tarjeta de kcal/proteína, muestra una fila con ícono de aviso: **"Asumí: <valores asumidos>"** (los defaults o las respuestas elegidas) + un enlace **"Ajustar ›"**.
- Tocar **"Ajustar"** expande los chips de preguntas (las que devolvió la IA, o un set de porción/preparación) para corregir; la estimación se re-calcula.
- Así la decisión "preguntar o no" deja de ser crítica: un error de la IA está **siempre a 1 toque de corregirse**, y el usuario ve sobre qué base se calculó (transparencia = confianza).
- La lista de alimentos que se estiman SIN preguntar debe ser **corta y conservadora** (fruta entera, huevo, agua). Ante varianza de macros alta (yogur, leche, pan, queso, café, barritas) **preferir preguntar**.

> El prototipo de diseño (`Registrar - Prototipo.dc.html`) simula esto con reglas por categoría solo para transmitir el *feel* y la disposición en pantalla; la implementación real usa el contrato de IA de abajo, donde el LLM elige las preguntas.

## Contrato de IA (arquitectura de producción — usar tal cual)
La estimación NO se basa en una base de datos de alimentos, sino en dos llamadas al LLM. System prompt y llamadas ya están definidos por el equipo:

- **System prompt:** el asistente devuelve SIEMPRE JSON estricto (sin markdown). Si el alimento es preciso → estima directo (`needsClarification:false`, llena `estimate`). Si es ambiguo y la variación nutricional es relevante → `needsClarification:true` con 2–4 `questions` de opciones cerradas, priorizando las variables que más afectan kcal/macros (corte, preparación, porción, ingredientes). Las porciones siempre en gramos o medidas caseras claras.
- **Forma del JSON:**
  ```json
  {
    "needsClarification": true,
    "questions": [ { "label": "Corte", "id": "corte", "options": ["Pechuga","Muslo","Ala"] } ],
    "estimate": { "name": "string", "kcal": 0, "protein": 0, "carbs": 0, "fat": 0, "grams": 0 }
  }
  ```
- **1ª llamada:** `content: 'Alimento a registrar: "<texto>"'`.
- **2ª llamada:** `content: 'Alimento: "<texto>". Detalles confirmados: <id:valor, …>. Estima ahora los valores nutricionales.'`.
- **Modelo:** `claude-sonnet-4` (o el vigente del proyecto), `max_tokens: 1000`, parsear `content[].text`, limpiar fences ```` ```json ```` y `JSON.parse`.
- **Errores:** envolver en try/catch; si no parsea o falla la red → fallback "No pudimos estimar. Ingresá manual." con el formulario de gramos/kcal/proteína a mano.
- **Caché:** si el usuario repite el mismo alimento con los mismos detalles, NO vuelvas a llamar — reusá el resultado. La única "base" que persiste es el historial personal del usuario (sus alimentos guardados / "Lo de siempre").
- En RN: las llamadas van a través del backend/proxy del proyecto (no exponer API key en el cliente). UI: spinner durante cada llamada; deshabilitar "Agregar" hasta tener `estimate`.

## Comportamiento de teclado (web RN tiene este bug; en nativo se resuelve así)
- El sheet debe usar **`KeyboardAvoidingView`** para que el teclado NO tape el buscador ni los resultados; la lista de resultados scrollea en su propio `ScrollView` con `keyboardShouldPersistTaps="handled"` (así tocar un resultado no cierra antes el teclado).
- El buscador NO abre teclado por sí solo al abrir el sheet (el camino rápido "Lo de siempre" no requiere escribir). El teclado sube solo cuando el usuario toca el campo.
- El campo "otra" (gramos): `keyboardType="numeric"`, `returnKeyType="done"`, confirma con `onSubmitEditing`.

## Reglas (no romper)
- **Deshacer (undo):** al agregar una comida, el toast de confirmación ("X agregado") incluye un botón **"Deshacer"** visible ~3s. Tocarlo quita esa misma comida del registro del día. Cada comida registrada lleva un id único para poder removerla con precisión. Esto hace el registro a 2 toques rápido **y** reversible.
- **"Lo de siempre" sensible a la hora:** reordená los favoritos según el momento del día — en la mañana (≈5–11h) suben los de desayuno (avena, café, huevos, yogur, fruta, pan); el resto del día, los platos principales. Orden **estable** dentro de cada grupo (no barajar). Sin toques extra: solo cambia el orden para que el alimento probable quede primero.
- Al cerrar el sheet, **limpiar la búsqueda y cualquier estado de IA**, para que al reabrir siempre se vea "Lo de siempre" completa (no resultados viejos).
- "Lo de siempre" se alimenta de lo que el usuario fija con ★ (no es una lista fija). Persistir esa lista.
- Color con significado y nunca única señal (siempre número/palabra al lado). Sin emoji; glifos ✓ ✕ ↑ ↓ → ★ permitidos; iconos `react-native-svg` stroke 2 round.
- Inter UI / JetBrains Mono para números, gramos, kcal, labels.
- CTA primarios en rojo #E2231A. Simple, concreto, ágil: ≤3 toques por registro.

## Resumen de toques objetivo
- Lo de siempre: **2** (Registrar → +).
- Buscar + agregar 1×: **2–3**.
- Buscar + elegir gramos: **3**.
- Estimar con IA: abrir → (responder 2–4 preguntas de la IA si las pide) → Agregar.

Genera la pantalla reutilizando `PrimaryButton`, `Input`, `ListRow` y el `BrandLogo`/isotipo del design system. Muéstrame el flujo completo (lo de siempre, resultados con porción inline, y estimación IA).
