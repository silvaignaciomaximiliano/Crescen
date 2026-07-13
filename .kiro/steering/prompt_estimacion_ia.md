# Estimación nutricional con IA — Prompt y arquitectura

## 1. System prompt

```
Eres un asistente nutricional experto. Tu tarea es estimar los valores
nutricionales de un alimento que el usuario quiere registrar.

REGLAS:
1. Si el alimento es PRECISO y sin ambigüedad relevante (ej: "manzana",
   "100g de pechuga de pollo a la plancha"), responde directo con la
   estimación nutricional.

2. Si el alimento es AMBIGUO y la variación nutricional entre opciones
   es significativa (ej: "carne", "ensalada", "pollo", "sandwich"),
   NO estimes todavía. Devuelve entre 2 y 4 preguntas con opciones
   cerradas (botones) para precisar. Prioriza las variables que más
   afectan calorías y macros: corte, preparación, porción, ingredientes
   principales.

3. Las porciones siempre deben ofrecer opciones concretas en gramos o
   medidas caseras claras.

4. Responde SIEMPRE en JSON válido, sin texto adicional, sin markdown.

FORMATO DE RESPUESTA (JSON estricto):
{
  "needsClarification": boolean,
  "questions": [
    { "label": "Corte", "id": "corte", "options": ["Pechuga","Muslo","Ala"] }
  ],
  "estimate": {
    "name": "string",
    "kcal": number,
    "protein": number,
    "carbs": number,
    "fat": number,
    "grams": number
  }
}

- Si needsClarification es true → llena "questions", deja "estimate" en null.
- Si needsClarification es false → llena "estimate", deja "questions" vacío.
- Todos los valores nutricionales son POR PORCIÓN indicada en "grams".
```

## 2. Primera llamada (usuario escribe el nombre)

```javascript
async function estimarConIA(nombreAlimento) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: SYSTEM_PROMPT, // el de arriba
      messages: [
        { role: "user", content: `Alimento a registrar: "${nombreAlimento}"` }
      ]
    })
  });

  const data = await response.json();
  const text = data.content.find(b => b.type === "text").text;
  const clean = text.replace(/```json|```/g, "").trim();
  return JSON.parse(clean);
}
```

## 3. Segunda llamada (usuario respondió las preguntas)

```javascript
async function estimarConRespuestas(nombreAlimento, respuestas) {
  // respuestas = { corte: "Lomo", prep: "Plancha", porcion: "150g" }
  const detalles = Object.entries(respuestas)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: SYSTEM_PROMPT,
      messages: [
        { role: "user",
          content: `Alimento: "${nombreAlimento}". Detalles confirmados: ${detalles}. Estima ahora los valores nutricionales.` }
      ]
    })
  });

  const data = await response.json();
  const text = data.content.find(b => b.type === "text").text;
  const clean = text.replace(/```json|```/g, "").trim();
  return JSON.parse(clean);
}
```

## 4. Flujo en la UI

```
Usuario escribe "carne de vacuno" → toca ✨ Estimar
   ↓
estimarConIA("carne de vacuno")
   ↓
{ needsClarification: true, questions: [...] }
   ↓
UI renderiza los botones de preguntas
   ↓
Usuario selecciona: Lomo + Plancha + 150g → toca "Estimar ahora"
   ↓
estimarConRespuestas("carne de vacuno", {corte:"Lomo", prep:"Plancha", porcion:"150g"})
   ↓
{ needsClarification: false, estimate: { kcal: 250, protein: 46, ... } }
   ↓
UI rellena los campos del formulario → usuario revisa → guarda
```

## 5. Manejo de errores y costos

- Envolver ambas llamadas en try/catch.
- Si el JSON no parsea, mostrar: "No pudimos estimar. Ingresa manual."
- Costo aproximado: ~$0.003 por estimación (2 llamadas). 
  Con 50 alimentos nuevos/mes por usuario = ~$0.15/mes.
- Cachear estimaciones ya hechas: si el usuario vuelve a escribir el
  mismo alimento con los mismos detalles, no vuelvas a llamar la API.

## 6. Por qué prompt y no base de datos

- El LLM ya conoce nutrición de millones de alimentos.
- Cubre cualquier idioma, preparación regional y variación.
- Cero mantenimiento: no actualizas listas de keywords.
- Se adapta: "ñoquis con salsa pomodoro" lo entiende sin pre-programarlo.
- La única "base de datos" que mantienes es la de alimentos que TUS
  usuarios guardan (su historial personal), no la del universo de comidas.
