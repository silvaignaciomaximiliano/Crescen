# Crescen — Normalización de la BBDD de alimentos (handoff para Kiro)

Especifica el modelo de datos normalizado de los alimentos de Crescen y cómo migrar desde el esquema actual. **Objetivo rector: simplicidad y agilidad para buscar, seleccionar y agregar** — la estructura existe para que registrar una comida sea de 2–3 toques, no para perfección académica.

---

## Problemas del esquema actual (a resolver)
```ts
{ name, kcal, prot, carb, fat, gr }   // macros POR PORCIÓN
```
1. **Macros por porción**, no por 100 → escalar a "otra cantidad" o comparar alimentos obliga a recalcular y acumula error.
2. **`name` mezcla identidad + preparación** ("Pechuga de pollo a la plancha") → no se puede buscar/deduplicar/agrupar.
3. **Solo gramos** → líquidos (ml) y unidades (huevo) no caben.

---

## Modelo normalizado

### 1. `Food` — alimento canónico (macros SIEMPRE por 100)
```ts
type Food = {
  id: string;            // slug estable, único: "pollo-pechuga", "yogur-griego-natural"
  name: string;          // IDENTIDAD sin preparación: "Pechuga de pollo"
  brand?: string;        // marca si aplica: "Skyr"
  category: 'proteina' | 'carbo' | 'verdura' | 'fruta'
          | 'lacteo' | 'bebida' | 'grasa' | 'snack' | 'plato';
  unit: 'g' | 'ml';      // base de medida: sólido = g, líquido = ml

  // valores canónicos por 100 (g o ml) — ÚNICA fuente de verdad nutricional
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;

  // porciones presentables → alimentan los chips de "Registrar"
  portions: Portion[];   // siempre al menos 1; una con default:true

  aliases: string[];     // búsqueda + sinónimos: ["pollo","pechuga","chicken breast"]
  variantGroup?: string; // agrupa variantes del mismo alimento: "yogur"
  source: 'verified' | 'user' | 'ai';   // procedencia / confianza
  verified?: boolean;
  locale?: string;       // "es-CL"
};

type Portion = {
  label: string;         // "Pechuga (150 g)", "Vaso (200 ml)", "1 unidad"
  amount: number;        // cantidad en `unit` (gramos o ml) que representa
  default?: boolean;     // la preseleccionada (debe haber exactamente una)
};
```

### 2. Variantes = alimentos SEPARADOS, unidos por `variantGroup`
Decisión tomada: las variantes con macros distintos son **Food independientes**, agrupados por `variantGroup`. Ejemplo yogur:
```ts
{ id:'yogur-natural',    name:'Yogur natural',    variantGroup:'yogur', kcal100:61,  prot100:3.5, ... }
{ id:'yogur-griego',     name:'Yogur griego',     variantGroup:'yogur', kcal100:97,  prot100:9,   ... }
{ id:'yogur-descremado', name:'Yogur descremado', variantGroup:'yogur', kcal100:42,  prot100:4,   ... }
{ id:'yogur-proteico',   name:'Yogur proteico',   variantGroup:'yogur', kcal100:60,  prot100:10,  ... }
```
- En la búsqueda, "yogur" trae las 4 como filas distintas (cada una clara y elegible). Simple y sin ambigüedad.
- `variantGroup` permite, si se quiere, mostrarlas juntas o sugerir "¿cuál?" — pero el default es: filas separadas en resultados.

### 3. Preparación = MODIFICADORES reutilizables (NO viven en el nombre)
```ts
type Modifier = {
  id: string;            // "frito", "plancha", "aceite"
  label: string;         // "Frito", "A la plancha", "Con aceite/salsa"
  kcalFactor: number;    // multiplicador de densidad calórica
  appliesTo?: Food['category'][];  // opcional: limitar a ciertas categorías
};
// ej: { id:'frito', label:'Frito', kcalFactor:1.30, appliesTo:['proteina','carbo','plato'] }
```
- Un mismo set de modificadores se reutiliza entre alimentos → cero duplicación, cero mantenimiento de nombres.
- Mantener la lista **corta** (plancha / horno / frito / con aceite-salsa). La agilidad manda.

### 4. `LoggedEntry` — lo que se guarda en el día (snapshot inmutable)
Al agregar, NO se guarda una referencia viva a `Food`, sino una **foto** de los valores calculados. Así, corregir la BBDD después no altera el historial ya registrado.
```ts
type LoggedEntry = {
  id: string;            // id del registro
  foodId: string;        // referencia (para "lo de siempre" / repetir)
  name: string;          // nombre mostrado (identidad + modifiers legibles)
  amount: number;        // cantidad consumida en `unit`
  unit: 'g' | 'ml';
  modifiers: string[];   // ids aplicados: ["plancha"]
  kcal: number; prot: number; carb: number; fat: number;  // YA calculados (snapshot)
  at: string;            // timestamp ISO
};
```

---

## Cálculo (una sola fórmula, en todos lados)
```
factor   = amount / 100
kcalBase = kcal100 * factor
kcal     = round( kcalBase * Π(modifier.kcalFactor) )
prot     = round( prot100 * factor )      // proteína/carbo no se afectan por preparación
carb     = round( carb100 * factor )
fat      = round( fat100  * factor * Π(modifier.kcalFactor) )  // la grasa sí sube con fritura/aceite
```
> Regla simple: los **modificadores afectan kcal y grasa**, no proteína ni carbohidratos (que dependen del alimento, no de cómo se cocinó). Si más adfelante se necesita más fidelidad, el modifier puede llevar `fatFactor` propio.

---

## Migración desde el esquema actual
Por cada registro viejo `{ name, kcal, prot, carb, fat, gr }`:
1. **A por-100:** `kcal100 = round(kcal / gr * 100)` (ídem prot/carb/fat).
2. **Separar nombre:** detectar la preparación en `name` ("… a la plancha", "frito", "con salsa") → quitarla del `name` y mapearla a un `modifier`. Lo que queda es la identidad.
3. **Porción:** `gr` → `portions: [{ label: gr+' g', amount: gr, default:true }]`. Agregar porciones presentables comunes si se conocen.
4. **id/aliases:** generar slug desde el nombre limpio; sembrar `aliases` con palabras clave del nombre.
5. **unit:** `g` salvo bebidas/líquidos → `ml`.
6. **source:** lo existente curado = `'verified'`.

### Script de conversión (Node, ejecutar una vez sobre el JSON actual)
```js
const PREP = [
  { rx:/\b(a la plancha|plancha)\b/i, mod:'plancha' },
  { rx:/\b(al horno|hornead[oa])\b/i, mod:'horno' },
  { rx:/\b(frit[oa]s?)\b/i,           mod:'frito' },
  { rx:/\b(con (aceite|salsa|mayo|crema))\b/i, mod:'aceite' },
];
const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const LIQUID = /(jugo|agua|leche|gaseosa|bebida|café|cafe|batido|licuado|cerveza|vino|té|te)/i;

function migrate(old) {
  let name = old.name, modifiers = [];
  for (const p of PREP) if (p.rx.test(name)) { modifiers.push(p.mod); name = name.replace(p.rx,'').trim(); }
  name = name.replace(/\s+/g,' ').replace(/[·,-]\s*$/,'').trim();
  const unit = LIQUID.test(old.name) ? 'ml' : 'g';
  const per = v => Math.round((v / old.gr) * 100 * 10) / 10;   // 1 decimal
  return {
    id: slug(name),
    name,
    category: 'plato',                 // revisar/clasificar manualmente o con IA
    unit,
    kcal100: Math.round(per(old.kcal)),
    prot100: per(old.prot),
    carb100: per(old.carb),
    fat100:  per(old.fat),
    portions: [{ label: `${old.gr} ${unit}`, amount: old.gr, default: true }],
    aliases: Array.from(new Set(name.toLowerCase().split(/\s+/).filter(w => w.length > 2))),
    source: 'verified',
    _migratedModifiers: modifiers,     // sugerencia: validar a mano antes de descartar
  };
}
```
> El script es un **primer pase**: la categoría y la separación de preparación conviene revisarlas (o pasarlas por la IA con el mismo contrato de estimación). No lo corras a ciegas sobre producción — generá el nuevo JSON aparte y validalo.

---

## Por qué esto sirve a "buscar, seleccionar, agregar" rápido
- **Buscar:** `aliases` + `name` limpio → resultados precisos; variantes como filas claras; tus alimentos (`source:'user'`) se pueden priorizar.
- **Seleccionar:** `portions` con `default` → un toque agrega la porción típica; "otra" usa `kcal100` para escalar exacto.
- **Agregar:** la fórmula única calcula el snapshot al instante; los modificadores ajustan sin crear alimentos nuevos.
- **Estimar con IA:** el `estimate` que devuelve la IA (ver `kiro-prompt-registrar.md`) se guarda como `Food` con `source:'ai'` y, si el usuario lo fija con ★, pasa a su historial reutilizable.

## Reglas (no romper)
- Macros nutricionales SIEMPRE por 100 en `Food`; nunca por porción.
- Identidad y preparación SIEMPRE separadas (preparación = modifier).
- `LoggedEntry` guarda valores calculados (snapshot), no referencias vivas.
- Mantener listas (categorías, modificadores, porciones) **cortas**: si una opción no cambia la decisión del usuario, no va.
- Unidades coherentes: sólido `g`, líquido `ml`; nada de mezclar.
