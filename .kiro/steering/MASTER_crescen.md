# Crescen — Documento Maestro del Proyecto

> **Nombre:** Crescen
> **Slogan:** Grow in balance.
> **Tagline:** Where recovery meets nutrition.
> **Nota legal:** No usar "Whoop" en el nombre del producto (marca registrada).
> Solo mencionar compatibilidad ("Compatible con Whoop") en marketing/descripción.

> Documento único de referencia. Reúne todas las decisiones de producto,
> diseño, UX y arquitectura tomadas hasta ahora. Guardar en los archivos
> del proyecto y actualizar a medida que avanza el desarrollo.

---

## 1. Visión del producto

**Qué es:** Crescen — app móvil para usuarios de Whoop que cruza las calorías
gastadas (medidas por Whoop) con las calorías ingeridas, e incluye un
módulo simple de registro de alimentos.

**El problema que resuelve:** Whoop no tiene oficialmente una app que
cruce calorías gastadas vs ingeridas, ni un módulo de ingreso de
alimentos. Las apps de nutrición existentes son complejas y aburren al
poco tiempo.

**Diferenciador central:** Simplicidad + integración nutrición/rendimiento.
*"Whoop te dice cuánto quemaste. Crescen cierra el círculo."*

**Pitch:** Where recovery meets nutrition. La app que cruza tu recuperación con tu nutrición.

---

## 2. Modelo de negocio

Pago directo (sin tier gratis, porque las métricas básicas ya las da la
app oficial de Whoop — el valor está en el cruce nutricional).

| Tier | Contenido | Precio |
|------|-----------|--------|
| Pro | App completa sin coach IA | $6.99/mes |
| Pro + Coach | Pro + IA integrada (el costo de API lo asume el negocio) | $9.99/mes |
| Pro + BYO Key | Pro + usuario conecta su propia API key (OpenAI, Anthropic, Gemini) | $6.99/mes |

- Trial gratuito de 7-14 días.
- Descuento anual sugerido (~30% off).
- Justificación: el usuario Whoop ya paga ~$30/mes por el dispositivo →
  perfil dispuesto a pagar.

---

## 3. Stack técnico

- **Framework:** React Native + Expo
- **Plataforma inicial:** iOS (iPhone). Web y Android quedan para después.
- **Almacenamiento:** SecureStore (tokens, credenciales, API keys cifradas)
  + AsyncStorage (comidas, peso, historial). Sin backend en el MVP.
- **Auth Whoop:** OAuth 2.0. En MVP/beta el usuario ingresa su propio
  CLIENT_ID y CLIENT_SECRET del Whoop Developer Portal (modelo B).
  Para lanzamiento comercial → solicitar Whoop Partner Program (un solo
  CLIENT_ID para toda la app).
- **Testeo:** Expo Go en iPhone (no requiere Mac ni Xcode para el MVP).

### Estructura de carpetas
```
crescen/
├── app/
│   ├── (auth)/        welcome.tsx, setup.tsx
│   ├── (tabs)/        index.tsx (Hoy), progress.tsx, coach.tsx
│   └── _layout.tsx    (auth guard)
├── src/
│   ├── api/whoop.ts          (llamadas a Whoop API)
│   ├── auth/whoop-oauth.ts   (OAuth + refresh token)
│   ├── store/secure.ts       (SecureStore)
│   ├── store/local.ts        (AsyncStorage)
│   ├── hooks/useWhoop.ts, useNutrition.ts
│   ├── components/  MetricCard, BalanceBar, FoodSearch, CoachChat
│   ├── ai/estimacion.ts      (estimación nutricional con IA)
│   ├── data/foods.ts         (base alimentos — port del dashboard)
│   └── types/index.ts
└── constants/colors.ts       (design tokens — port del dashboard)
```

---

## 4. Navegación

3 tabs + configuración accesible vía ⚙ en el header de cualquier pantalla.

- **Tab 1 · Hoy** — ícono casa
- **Tab 2 · Progreso** — ícono gráfico de barras
- **Tab 3 · Coach** — ícono burbuja de chat
- **⚙ Configuración** — ícono engranaje en header (no es tab)

Íconos: SVG de línea minimalistas (no emojis). Tab activa en color morado
con fondo sutil.

---

## 6. Onboarding

Flujo de primera vez. El usuario no puede saltarse ningún paso — sin wearable conectado la app no tiene valor.

### Pantallas

**Pantalla 1 — Bienvenida**
- Logo Crescen + tagline
- 3 features en orden del viaje del usuario:
  1. Tu recuperación — Recovery, sueño y esfuerzo desde tu wearable
  2. Tu nutrición — Registra lo que comes, simple y sin ruido
  3. Tu balance — Cierra el círculo calórico y proteico cada día
- Botón "Comenzar →"

**Pantalla 2 — Selección de dispositivo**
- Título: "¿Qué usas para medir tu recuperación?"
- Subtítulo: "Sincronizamos tu recovery, sueño, esfuerzo y gasto calórico diario."
- Lista de wearables:
  - ⚡ Whoop → Disponible → botón "Conectar →"
  - ⌚ Apple Watch → Próximamente (deshabilitado)
  - 🏃 Garmin → Próximamente (deshabilitado)
  - 💍 Oura → Próximamente (deshabilitado)
- NO hay opción "Configurar más tarde" — sin wearable la app no funciona

**Popup: Privacidad y seguridad** (al tocar Whoop)
- Aparece antes de mostrar los campos de credenciales
- 3 garantías:
  - 🔐 Cifrado en tu dispositivo — credenciales nunca salen del teléfono
  - 🚫 No compartimos tus datos — ni con terceros ni servidores
  - 👁️ Solo lectura — Crescen no puede modificar la cuenta Whoop
- Botón "Entendido, continuar →"
- Links a Términos de uso y Política de privacidad

**Popup: Instrucciones credenciales** (botón 💡 en pantalla de credenciales)
- 5 pasos en lenguaje simple (no técnico):
  1. Entrar a developer.whoop.com con cuenta Whoop
  2. Crear nueva app (llamarla "Crescen")
  3. Ingresar Redirect URI: `crescen://callback` (con botón Copiar)
  4. Marcar todas las casillas "read"
  5. Copiar Client ID y Client Secret
- Nota: "Estos códigos se guardan solo en tu teléfono, cifrados."

**Pantalla credenciales Whoop**
- Campos: Client ID + Client Secret
- Estado de conexión (punto rojo → verde al conectar)
- Botón "Autorizar con Whoop" (con animación de carga)
- Botón "Continuar →" solo se habilita tras autorización exitosa

**Pantalla 3 — Datos personales**
- Título: "Personaliza tu experiencia"
- Subtítulo: "Usamos estos datos solo para calcular tus objetivos. Se guardan en tu dispositivo."
- Campos obligatorios: Peso (kg) + Altura (cm) en grid 2x2, Edad (años)
- Objetivo calórico: segmented Déficit / Mantener / Superávit
- Meta proteína: input g/kg con cálculo en tiempo real de g/día
- Todos los campos son obligatorios (validación con borde rojo)

**Pantalla de éxito**
- ✓ verde + título "¡Todo listo!"
- Tagline de Crescen
- Resumen: dispositivo conectado, objetivo calórico, proteína g/kg y g/día calculados
- Botón "Abrir Crescen →" en verde

### Verificación de email

Al editar el email en configuración (y al registrarse):
1. Usuario ingresa nuevo email → toca Guardar
2. Sistema envía código de 6 dígitos al email ingresado
3. Modal con 6 inputs individuales aparece automáticamente
4. Usuario ingresa el código → verificación automática al completar los 6 dígitos
5. Si el código es correcto → perfil actualizado
6. Si es incorrecto → error inline, campos se limpian para reintentar
7. Opción "Reenviar código" disponible

**Stack en producción:** Supabase Auth maneja el envío del email y la validación del código/link. No requiere servidor propio.

**Código de prueba en prototipo:** `123456`

### Navegación onboarding
- Dots de progreso en la parte superior (3 dots)
- Sin numeración de pasos ("Paso X de Y") — los dots ya indican el progreso
- Transiciones horizontales suaves entre pantallas

---

## 7. Tab 1 · Hoy

Narrativa temporal del día (de arriba hacia abajo, sin títulos de sección
ni líneas divisorias — solo espacio):

1. **Recovery · Sleep · Strain** (3 cards iguales, altura fija 80px, todas
   en color celeste). Al despertar ya están disponibles.
2. **Kcal gastadas** (card ancho completo: número grande + badge "vía Whoop").
   Crece durante el día.
3. **Ingeridas · Proteína** (2 cards). Se van registrando durante el día.
   - Carbohidratos NO se muestran aquí (eliminado por decisión de diseño).
4. **Balance calórico** (card centrado: −820 kcal, estado DÉFICIT/MANTENCIÓN/
   SUPERÁVIT, barra de progreso, ingeridas vs gastadas + %).
5. **Registro de comidas** (buscador + lista). La lista tiene altura máxima
   con scroll interno invisible (el usuario desliza con el dedo).

### Lógica de colores dinámicos
- **Ingeridas** — color cambia según el objetivo configurado:
  - Déficit: verde si bajo gastadas, rojo si las supera.
  - Mantención: verde si 90-110%, naranja/rojo fuera.
  - Superávit: verde si supera gastadas, naranja/rojo si bajo.
- **Proteína** — siempre igual, independiente del objetivo calórico:
  - ≥80% verde · 60-79% naranja · <60% rojo.

### Registro de comidas
- Tocar la barra "+ Registrar comida..." abre modal de búsqueda.
- Resultados de la base de datos. Tocar la fila expande macros (P·C·G);
  botón "+ Agregar" agrega el alimento.
- Opción "+ Agregar manualmente" al fondo del modal.
- Cada alimento en la lista: tocar la fila expande sus macros; ✕ elimina.
- Al agregar/eliminar, el balance se recalcula en vivo.

### Flujo "Agregar manualmente"
- Campos: Nombre, Calorías, Proteína, Carbos, Grasa, Gramos/porción,
  Nº porciones. TODOS obligatorios (validación con borde rojo).
- Preview en tiempo real que recalcula según nº de porciones.
- Texto: "Lo guardaremos en tu historial de alimentos. Búscalo cuando lo
  necesites."
- Botón ✨ Estimar con IA junto al nombre (ver sección 8).

---

## 7. Tab 2 · Progreso

1. **Dos gauges lado a lado: Balance y Proteína** (7 días).
   - Cada uno muestra: % grande, estado (DÉFICIT/EN OBJETIVO), y un ícono
     ⓘ que despliega leyenda con fórmula.
   - Tocar el gauge despliega el detalle día a día (Lun→Hoy).
2. **Composición corporal** (datos InBody).
   - Tabla alineada: métrica | valor | unidad | tendencia.
   - Tendencia en % de cambio vs informe anterior (no kg absolutos).
   - Métricas: Peso, Grasa, Músculo, M. Esquelético, Agua.
   - ícono ⓘ con leyenda. Botones ✎ editar y + nuevo al fondo de la card.
3. **Historial de informes** (fecha + peso + % grasa + ✎ para editar cada uno).

### Leyendas (texto exacto de los ⓘ)
- **Balance:** "% calorías ingeridas vs gastadas. Fórmula: Ingeridas ÷
  Gastadas × 100. <90% déficit · 90-110% mantención · >110% superávit"
- **Proteína:** "% proteína ingerida vs objetivo diario. Fórmula: Ingerida
  ÷ (Peso × g/kg) × 100. Objetivo: 2g/kg · 75kg = 150g/día"
- **Composición:** "Datos InBody o similar. Tendencia: % cambio vs informe
  anterior. ↓ baja · ↑ sube · → sin cambio"

Nota: la palabra "Meta" se cambió por "Objetivo" en toda la app.
Los objetivos (déficit/mantención/superávit y g/kg de proteína) se
configuran en ⚙, NO en esta pantalla (solo se muestran como info).

---

## 8. Tab 3 · Coach IA

- **Contexto automático** en la parte superior: Recovery, Strain, kcal
  balance, proteína del día. Este es el diferenciador real del coach.
- Chat con mensajes IA / usuario.
- Botón "🗑 Limpiar conversación".
- **Selección de LLM:** Anthropic / OpenAI / Gemini (pills tocables).
- Input de chat al fondo.

---

## 9. Configuración (⚙)

Secciones separadas visualmente:
- **Perfil:** nombre, email, estado conexión Whoop (con "cambiar").
- **Datos personales:** peso (kg), altura (cm), edad (años). Alineados.
- **Objetivos nutricionales:** objetivo calórico (segmented:
  Déficit/Mantener/Superávit) + meta proteína (g/kg).
- **Coach IA:** plan activo, LLM conectado, API Key.
- **Botón "Guardar cambios"** con toast de confirmación.
- **Zona de riesgo** (separada, en rojo): Reconectar Whoop, Cerrar sesión.

---

## 10. Estimación nutricional con IA (feature clave)

Cuando el usuario ingresa un alimento nuevo, puede tocar "✨ Estimar" y la
IA rellena calorías, proteína, carbos y grasa. Si el alimento es ambiguo
(carne, pollo, ensalada), la IA hace 2-4 preguntas con botones antes de
estimar (corte, preparación, porción, ingredientes).

**IMPORTANTE:** Esto se implementa con un PROMPT al LLM, NO con base de
datos de palabras clave. El LLM ya conoce nutrición de cualquier alimento,
idioma y preparación. La única base de datos propia es el historial
personal de alimentos de cada usuario.

### System prompt
```
Eres un asistente nutricional experto. Estima los valores nutricionales
de un alimento que el usuario quiere registrar.

REGLAS:
1. Si el alimento es PRECISO (ej: "manzana", "100g pechuga a la plancha"),
   responde directo con la estimación.
2. Si es AMBIGUO con variación nutricional significativa (ej: "carne",
   "pollo", "ensalada"), NO estimes. Devuelve 2-4 preguntas con opciones
   cerradas. Prioriza lo que más afecta calorías/macros: corte,
   preparación, porción, ingredientes.
3. Las porciones ofrecen opciones concretas en gramos o medidas caseras.
4. Responde SIEMPRE en JSON válido, sin texto ni markdown.

FORMATO (JSON estricto):
{
  "needsClarification": boolean,
  "questions": [ { "label": "Corte", "id": "corte", "options": ["Pechuga","Muslo"] } ],
  "estimate": { "name": string, "kcal": number, "protein": number,
                "carbs": number, "fat": number, "grams": number }
}
- needsClarification true  → llena questions, estimate en null.
- needsClarification false → llena estimate, questions vacío.
- Valores nutricionales POR PORCIÓN indicada en "grams".
```

### Llamadas (React Native / fetch a Anthropic API)
```javascript
// Primera llamada (usuario escribe el nombre)
async function estimarConIA(nombre) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: `Alimento a registrar: "${nombre}"` }]
    })
  });
  const data = await r.json();
  const text = data.content.find(b => b.type === "text").text;
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}

// Segunda llamada (usuario respondió las preguntas)
async function estimarConRespuestas(nombre, respuestas) {
  const detalles = Object.entries(respuestas).map(([k,v]) => `${k}: ${v}`).join(", ");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user",
        content: `Alimento: "${nombre}". Detalles: ${detalles}. Estima ahora.` }]
    })
  });
  const data = await r.json();
  const text = data.content.find(b => b.type === "text").text;
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}
```

### Notas de implementación
- Envolver en try/catch. Si el JSON no parsea → "No pudimos estimar.
  Ingresa manual."
- Costo: ~$0.003 por estimación. ~50 alimentos/mes = ~$0.15/mes/usuario.
- Cachear estimaciones repetidas (mismo alimento + mismos detalles).

---

## 11. Design tokens (colores)

```
--bg:   #0B0E11   (fondo app)
--cb:   #13171C   (fondo phone/card base)
--cbr:  #1E242C   (bordes)
--t1:   #F0F2F5   (texto primario)
--t2:   #6B7A8D   (texto secundario)
--t3:   #3D4A59   (texto terciario)
--eat:  #10B981   (verde — ingeridas/positivo/déficit ok)
--burn: #FF6B35   (naranja — strain/advertencia)
--pur:  #DC2626   (morado — acento/coach/tab activa)
--rest: #3B82F6   (celeste — recovery/sleep/strain métricas)
--r:    #EA580C   (rojo — error/superávit no deseado)
--ib:   #1A1F27   (fondo card interior)
--ibr:  #2A3140   (borde card interior)
```

Tipografía números/labels: ui-monospace para labels en mayúscula con
letter-spacing. Sistema (-apple-system) para el resto.

---

## 12. Roadmap MVP (~10-11 semanas)

| Fase | Entregable | Semanas |
|------|-----------|---------|
| 1 | Setup Expo + Auth Whoop (OAuth + tokens) | 1-2 |
| 2 | Tab Hoy (core del producto) | 2 |
| 3 | Tab Progreso + composición corporal | 2 |
| 4 | Registro de comidas + estimación IA | 1-2 |
| 5 | Tab Coach + selección LLM | 1 |
| 6 | Configuración + onboarding | 1 |
| 7 | Pulido + TestFlight beta | 2 |

En paralelo: solicitar Whoop Partner Program para el lanzamiento comercial.

---

## 13. Próximos pasos inmediatos

1. Instalar Node.js LTS (.msi directo, sin Docker) — requiere permisos admin.
2. `npm install -g expo-cli`
3. `npx create-expo-app crescen --template blank-typescript`
4. `npx expo install expo-secure-store expo-web-browser expo-auth-session`
5. Descargar Expo Go en el iPhone.
6. Empezar por Semana 1: estructura del proyecto + Auth Whoop.

---

## 14. Assets existentes a reutilizar

- `whoop_start.py` — lógica OAuth (portar a whoop-oauth.ts).
- `whoop_dashboard.html` — base de alimentos, colores, componentes.
- `whoop_explorer.py` — referencia de llamadas a la API de Whoop.
- `prototipo.html` — prototipo interactivo de referencia visual de las 3 tabs.
