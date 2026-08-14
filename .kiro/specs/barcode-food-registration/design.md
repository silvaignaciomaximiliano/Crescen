# Technical Design

## Overview

**Principio rector: MÍNIMA FRICCIÓN.** El flujo objetivo es escanear → ver producto → confirmar cantidad → registrado. Dos toques. Toda decisión que agregue un toque tiene que justificar por qué vale la pena.

Implementación técnica del flujo de registro de alimentos por código de barras. El sistema integra un escáner de cámara (expo-camera CameraView) con la API pública de Open Food Facts para resolver datos nutricionales de productos envasados chilenos. La arquitectura prioriza caché local (user_foods con GTIN) para re-escaneos instantáneos, manejo offline robusto, y fallback manual (LabelEntrySheet) cuando la API no tiene datos. Los macros NUNCA se estiman con IA en esta ruta — solo se usan datos reales de etiqueta.

**Reglas derivadas del principio:**
- Nada bloquea el registro. Solo macros + cantidad son obligatorios.
- Sin pantallas de confirmación intermedias. El resultado del escaneo ya es la confirmación.
- Cantidad prellenada con serving_size. El usuario solo ajusta si difiere.
- Advertencia de dato colaborativo = una línea de texto, no un paso que descartar.
- Segundo escaneo = un solo toque (caché, sin API).
- Clasificación de categoría: en background post-registro, nunca bloquea.

## Architecture

### Components

**Nuevos:**
- `src/screens/BarcodeScannerView.tsx` — Vista de cámara fullscreen con overlay de escaneo, botón cancelar y feedback háptico.
- `src/screens/ProductFoundCard.tsx` — Card modal que muestra datos del producto OFF con botones aceptar/corregir y advertencias de calidad.
- `src/screens/ManualGtinEntry.tsx` — Input de texto para GTIN manual cuando la cámara no está disponible.
- `src/lib/openFoodFacts.ts` — Cliente HTTP para la API de OFF con timeout, User-Agent y mapeo de respuesta.
- `src/utils/parseServingSize.ts` — Parser de `serving_size` de OFF a número en gramos.
- `src/utils/classifyProduct.ts` — Clasificación de nombre OFF → tipo/subtipo/preparacion del catálogo.

**Modificados:**
- `src/screens/RegistrarSheet.tsx` — Agrega botón "Buscar producto" cuando no hay coincidencia en catálogo.
- `src/screens/LabelEntrySheet.tsx` — Acepta props opcionales `gtin`, `brand`, `nutritionBase` para prefill desde OFF.
- `src/hooks/useUserFoods.ts` — Agrega método `findByGtin(gtin: string)` y campo `gtin` al tipo `UserFood`.

### Data Flow

```
Usuario toca "Buscar producto" en RegistrarSheet
    │
    ▼
┌─────────────────────────────┐
│  Permiso cámara concedido?  │
│  Sí → BarcodeScannerView    │
│  No → ManualGtinEntry       │
└─────────────────────────────┘
    │
    ▼ (GTIN obtenido)
┌─────────────────────────────┐
│  useUserFoods.findByGtin()  │
│  ¿Existe en caché local?    │
└─────────────────────────────┘
    │                    │
    ▼ SÍ                 ▼ NO
 ProductFoundCard     ┌──────────────────────┐
 (datos locales,      │  NetInfo.fetch()     │
  un tap para         │  ¿Hay conexión?      │
  registrar)          └──────────────────────┘
                         │              │
                         ▼ SÍ           ▼ NO
                    fetchProductByBarcode()   LabelEntrySheet
                         │                    (con GTIN, mensaje
                         │                     "Sin conexión")
                         ▼
              ┌────────────────────────┐
              │  Respuesta OFF         │
              │  Caso A: macros OK     │
              │  Caso B: sin macros    │
              │  Caso C: no encontrado │
              └────────────────────────┘
                  │       │       │
                  ▼       ▼       ▼
           ProductFound  LabelEntry  LabelEntry
           Card          Sheet       Sheet
           (datos OFF)   (prefill    (solo GTIN)
                          parcial)
```

### State Management

El flujo NO requiere un Provider nuevo. Usa:

- **Estado local del RegistrarSheet** — controla qué sub-pantalla mostrar (scanner, product card, manual entry).
- **useUserFoods (hook existente)** — caché GTIN, upsert con origen `'off'`.
- **FoodLogProvider (existente)** — `addFood()` al confirmar registro final.
- **Estado efímero en BarcodeScannerView** — `lastScannedGtin` + `scanCooldown` (2s debounce).
- **Estado efímero en ProductFoundCard** — campos editables, warnings, loading.

Patrón de comunicación: callbacks (`onScan`, `onAccept`, `onClose`) entre componentes, sin estado global adicional.

## Data Models

### Database Changes

```sql
-- 1. Agregar columna GTIN a user_foods
ALTER TABLE user_foods
  ADD COLUMN gtin TEXT CHECK (gtin ~ '^\d{8,14}$');

-- 2. Índice para búsqueda por GTIN (por usuario)
CREATE INDEX idx_user_foods_gtin ON user_foods (user_id, gtin)
  WHERE gtin IS NOT NULL;

-- 3. Extender constraint de origen para incluir 'off'
ALTER TABLE user_foods
  DROP CONSTRAINT IF EXISTS user_foods_origen_check;
ALTER TABLE user_foods
  ADD CONSTRAINT user_foods_origen_check
  CHECK (origen IN ('ai_estimate', 'label', 'user_adjusted', 'off'));

-- 4. Agregar campo brand (marca del producto desde OFF)
ALTER TABLE user_foods
  ADD COLUMN brand TEXT;

-- 5. Agregar campo nutrition_base (base nutricional: 100g o 100ml)
ALTER TABLE user_foods
  ADD COLUMN nutrition_base TEXT DEFAULT '100g'
  CHECK (nutrition_base IN ('100g', '100ml'));
```

### Open Food Facts Response Mapping

Mapeo de campos OFF → modelo interno `UserFood`:

| Campo OFF | Campo interno | Notas |
|-----------|--------------|-------|
| `product_name_es` \|\| `product_name` | display name (para clasificación) | Priorizar `_es`; si vacío, usar genérico. Nunca confiar en `lang` metadata. |
| `brands` | `brand` (TEXT) | Tal cual viene de OFF. |
| `nutriments.energy-kcal_100g` | `kcal100` | Si no existe, intentar `energy_100g` / 4.184. |
| `nutriments.proteins_100g` | `prot100` | — |
| `nutriments.carbohydrates_100g` | `carb100` | — |
| `nutriments.fat_100g` | `fat100` | — |
| `nutrition_data_per` | `nutrition_base` | `"100g"` o `"100ml"`. CRÍTICO: no asumir siempre gramos. |
| `serving_size` | `porcion_default_g` | Parsear número. Ej: "30g" → 30, "200 ml" → 200. |
| `completeness` | señal de calidad | Float 0-1. Threshold para warning: < 0.5. |
| `data_quality_errors_tags` | señal de calidad | Array. Si length > 0 → warning adicional. |
| `categories` \|\| `categories_tags` | input para clasificación | Puede ser "categories-unknown". Solo como señal adicional. |
| `code` | `gtin` | El código de barras confirmado. |

**Campos NO usados (unreliable):**
- `countries`, `countries_tags` — metadata de país no confiable para productos chilenos.
- `lang` — idioma declarado no corresponde al contenido real.

### Tipo TypeScript para respuesta OFF

```typescript
// src/lib/openFoodFacts.ts

export interface OFFProduct {
  code: string;
  product_name: string;
  product_name_es?: string;
  brands?: string;
  categories?: string;
  categories_tags?: string[];
  serving_size?: string;
  nutrition_data_per?: '100g' | '100ml' | string;
  completeness?: number;
  data_quality_errors_tags?: string[];
  nutriments: {
    'energy-kcal_100g'?: number;
    energy_100g?: number;
    proteins_100g?: number;
    carbohydrates_100g?: number;
    fat_100g?: number;
  };
}

export interface OFFApiResponse {
  status: 0 | 1;
  product?: OFFProduct;
}
```

## API Interfaces

### Open Food Facts Client

```typescript
// src/lib/openFoodFacts.ts

const OFF_BASE_URL = 'https://world.openfoodfacts.org/api/v2/product';
const USER_AGENT = 'Crescen/1.0 (contacto@crescen.app)';
const TIMEOUT_MS = 10_000;

/**
 * Consulta un producto en OFF por código de barras.
 * Retorna null si: no encontrado (404), timeout, error HTTP, o producto sin status=1.
 */
export async function fetchProductByBarcode(gtin: string): Promise<OFFProduct | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const url = `${OFF_BASE_URL}/${gtin}.json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!res.ok) return null; // 404, 4xx, 5xx → null

    const data: OFFApiResponse = await res.json();
    if (data.status !== 1 || !data.product) return null;

    return data.product;
  } catch {
    clearTimeout(timeoutId);
    return null; // timeout, network error → null
  }
}

/**
 * Verifica si un producto OFF tiene macros completos.
 */
export function hasCompleteMacros(product: OFFProduct): boolean {
  const n = product.nutriments;
  const kcal = n['energy-kcal_100g'] ?? (n.energy_100g ? n.energy_100g / 4.184 : undefined);
  return (
    kcal !== undefined &&
    n.proteins_100g !== undefined &&
    n.carbohydrates_100g !== undefined &&
    n.fat_100g !== undefined
  );
}

/**
 * Extrae nombre legible priorizando español.
 */
export function getProductDisplayName(product: OFFProduct): string {
  return product.product_name_es?.trim() || product.product_name?.trim() || 'Producto sin nombre';
}
```

### Barcode Scanner Component

```typescript
// src/screens/BarcodeScannerView.tsx

interface BarcodeScannerViewProps {
  onScan: (gtin: string) => void;
  onCancel: () => void;
  onPermissionDenied: () => void;
}

// Configuración expo-camera CameraView:
// - barcodeScannerSettings={{ barcodeTypes: ['ean-13', 'ean-8', 'upc-a'] }}
// - onBarcodeScanned: handler con debounce de 2s por código
// - Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium) al detectar
// - Overlay visual: rectángulo semitransparente con guía de escaneo
// - Botón "Cancelar" esquina superior izquierda
```

Uso de expo-camera (SDK 56):
```typescript
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';

// CameraView reemplaza a Camera (deprecated)
// barcodeScannerSettings es la prop para configurar tipos de código
// onBarcodeScanned recibe { type, data } donde data es el GTIN string
```

## Components and Interfaces

### New Components

#### 1. BarcodeScannerView (`src/screens/BarcodeScannerView.tsx`)

**Responsabilidad:** Capturar un GTIN vía cámara con feedback inmediato.

**Props:**
```typescript
interface Props {
  onScan: (gtin: string) => void;
  onCancel: () => void;
  onPermissionDenied: () => void;
}
```

**Comportamiento:**
- Al montar, solicita permiso de cámara con `useCameraPermissions()`.
- Si denegado → llama `onPermissionDenied()` (RegistrarSheet mostrará ManualGtinEntry).
- Al leer un código: haptic feedback + confirmación visual (borde verde 500ms) + llama `onScan(gtin)`.
- Ignora lecturas repetidas del mismo GTIN durante 2 segundos (ref `lastScan`).
- Overlay: fondo semi-negro con recorte rectangular central + texto "Apunta al código de barras".
- Botón "✕ Cancelar" en la esquina superior izquierda (color `textPrimary`, fondo semi-transparente).

#### 2. ProductFoundCard (`src/screens/ProductFoundCard.tsx`)

**Responsabilidad:** Mostrar datos de un producto y registrarlo con un solo toque.

**Principio:** Este ES la pantalla de confirmación. No hay paso intermedio entre escaneo y registro. La cantidad viene prellenada; el usuario solo ajusta si difiere. La advertencia es una línea de texto, no un paso.

**Props:**
```typescript
interface ProductFoundCardProps {
  visible: boolean;
  productName: string;
  brand: string | null;
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  nutritionBase: '100g' | '100ml';
  porcionDefaultG: number;       // prellenada desde serving_size
  qualityMessage: string;        // una línea, siempre visible
  source: 'off' | 'cache';
  gtin: string;
  onRegister: (gramos: number) => void;  // el ÚNICO toque necesario
  onEditValues: () => void;      // link discreto → LabelEntrySheet (solo si quiere corregir)
  onClose: () => void;
}
```

**UI (un solo panel, sin modal sobre modal):**
- Nombre del producto (bold) + marca (muted) en una línea.
- 4 macros en grid 2×2 (por base: 100g o 100ml). Texto, no editables en esta vista.
- Input "Cantidad" prellenado con `porcionDefaultG`. Teclado numérico. Sufijo "g" o "ml".
- Línea de texto muted: `qualityMessage` (siempre visible, no descartable, no bloquea).
- **Botón primario "Agregar"** (grande, rojo, color brand). UN TOQUE = registrado.
- Link discreto "Corregir valores" (texto `textFaint`, debajo del botón). Solo si el usuario quiere cambiar macros. Abre LabelEntrySheet con prefill.

**Flujo de registro al tocar "Agregar":**
1. Calcula macros proporcionales a la cantidad ingresada.
2. Llama `addFood(name, kcal, prot, carb, fat, gramos)`.
3. Persiste en `user_foods` con gtin + origen.
4. Cierra el sheet completo.
5. En background (fire-and-forget): clasifica tipo si no existe.

**Segundo escaneo (source='cache'):** Mismo componente, misma UI. El campo cantidad viene prellenado con la porción del registro anterior. UN TOQUE y registrado.

#### 3. ManualGtinEntry (`src/screens/ManualGtinEntry.tsx`)

**Responsabilidad:** Entrada manual de GTIN cuando la cámara no está disponible.

**Props:**
```typescript
interface ManualGtinEntryProps {
  onSubmit: (gtin: string) => void;
  onCancel: () => void;
  initialGtin?: string;
}
```

**Validación:**
- Solo dígitos (0-9).
- Longitud: 8, 12 o 13 caracteres (EAN-8, UPC-A, EAN-13).
- Mensaje de error inline si formato inválido: "Código inválido. Ingresa 8, 12 o 13 dígitos."
- Teclado numérico (`keyboardType="number-pad"`).

### Modified Components

#### 1. RegistrarSheet (`src/screens/RegistrarSheet.tsx`)

**Cambios:**
- Cuando la búsqueda de texto no tiene resultados en catálogo (ni estáticos ni user_foods), mostrar DOS botones:
  - "✨ Estimar con IA" — flujo existente sin cambios.
  - "🔍 Buscar producto" — inicia el flujo de código de barras.
- Nuevo estado interno: `barcodeFlowStep: 'idle' | 'scanning' | 'manual_gtin' | 'product_found' | 'loading'`.
- Al recibir GTIN (desde scanner o manual):
  1. `setStep('loading')`
  2. Buscar en `useUserFoods.findByGtin(gtin)` → si existe, mostrar ProductFoundCard con `source='cache'`.
  3. Si no existe: verificar NetInfo → si online, llamar `fetchProductByBarcode(gtin)`.
  4. Evaluar respuesta según casos A/B/C y mostrar pantalla correspondiente.

#### 2. LabelEntrySheet (`src/screens/LabelEntrySheet.tsx`)

**Cambios en Props:**
```typescript
interface Props {
  visible: boolean;
  onClose: () => void;
  prefill: LabelEntryData;
  onSave: (data: { /* existente */ }) => void;
  // NUEVOS props opcionales:
  gtin?: string;           // GTIN a persistir junto al alimento
  brandPrefill?: string;   // Marca prellenada desde OFF
  nutritionBase?: '100g' | '100ml'; // Base nutricional (afecta labels)
  offData?: {              // Datos parciales de OFF para prefill
    kcal100?: number;
    prot100?: number;
    carb100?: number;
    fat100?: number;
    porcionG?: number;
  };
}
```

**Comportamiento adicional:**
- Si `gtin` viene en props, se persiste en el `upsertFood` al guardar.
- Si `brandPrefill` viene, el campo marca se inicializa con ese valor.
- Si `nutritionBase` es `'100ml'`, los labels cambian de "por 100g" a "por 100ml".
- Si `offData` tiene valores parciales, los campos se prellenan.
- Cuando no hay conexión y se viene del flujo barcode, mostrar banner: "Sin conexión — ingresa los datos de la etiqueta manualmente".

## Catalog Normalization Strategy

**Decisión: clasificación diferida, nunca bloquea el registro.**

La clasificación del nombre del producto (tipo/subtipo/preparacion) NO forma parte del flujo sincrónico. Los campos `tipo` y `subtipo` son útiles para búsqueda futura pero NO son obligatorios para el registro.

**Flujo:**
1. Al registrar, el producto se guarda con `tipo = null`, `subtipo` = nombre del producto, `preparacion = 'Estándar'`.
2. En background (fire-and-forget, post-registro), se intenta clasificar vía edge function `ai-estimate` con prompt de clasificación pura.
3. Si la clasificación llega, se actualiza `user_foods` silenciosamente. Si falla (offline, timeout, error), el producto queda sin tipo — no pasa nada.
4. En el segundo escaneo, el producto ya tiene tipo resuelto (o no) y sale de caché directamente.

**Esto significa:** cero latencia de IA en el flujo, cero puntos de falla que bloqueen, cero pasos extra para el usuario.

```typescript
// src/utils/classifyProduct.ts — ejecución post-registro, fire-and-forget

interface ClassificationInput {
  productName: string;
  brands: string | null;
  categories: string | null;
}

interface ClassificationResult {
  tipo: string;       // una de las 15 categorías
  subtipo: string;    // normalizado
  preparacion: string;
}

/**
 * Clasifica un producto en background. Actualiza user_foods si tiene éxito.
 * Si falla: no hace nada, no bloquea, no reintenta.
 */
export async function classifyProductInBackground(
  userId: string,
  userFoodId: string,
  input: ClassificationInput
): Promise<void> {
  try {
    // Llamada a edge function con timeout corto
    // Si falla: silencioso, el producto queda sin tipo
  } catch {
    // Silencioso — clasificación es opcional
  }
}
```

## Quality Signal Display Logic

**Principio:** La advertencia es UNA LÍNEA de texto siempre visible en ProductFoundCard. No es un paso, no requiere descarte, no bloquea el registro.

```typescript
// src/utils/qualitySignals.ts

/**
 * Retorna una línea de texto para mostrar bajo los macros del producto.
 * Siempre retorna algo — no hay caso "sin advertencia" porque todo dato OFF es colaborativo.
 */
export function getQualityMessage(
  completeness: number | undefined,
  dataQualityErrors: string[] | undefined,
  coherenceValid: boolean
): string {
  // Prioridad 1: macros incoherentes (más accionable)
  if (!coherenceValid) {
    return '⚠ Calorías no coinciden con macros — verificar';
  }

  // Prioridad 2: completitud baja o errores declarados
  const low = (completeness ?? 0) < 0.5;
  const hasErrors = (dataQualityErrors?.length ?? 0) > 0;
  if (low || hasErrors) {
    return '⚠ Dato con baja completitud — verificar valores';
  }

  // Default: todo dato OFF es colaborativo
  return 'Dato colaborativo · no verificado por el fabricante';
}
```

## Offline Behavior

```typescript
// Lógica en RegistrarSheet al recibir un GTIN:

import NetInfo from '@react-native-community/netinfo';

async function handleGtinResolved(gtin: string) {
  // 1. Siempre buscar primero en caché local
  const cached = findByGtin(gtin);
  if (cached) {
    showProductFoundCard(cached, 'cache');
    return;
  }

  // 2. Verificar conectividad ANTES de llamar a OFF
  const netState = await NetInfo.fetch();
  if (!netState.isConnected) {
    // Offline sin caché → LabelEntrySheet con GTIN + mensaje
    openLabelEntrySheet({
      gtin,
      offlineMessage: 'Sin conexión — ingresa los datos de la etiqueta manualmente',
    });
    return;
  }

  // 3. Online → consultar OFF
  const product = await fetchProductByBarcode(gtin);
  // ... evaluar casos A/B/C
}
```

**Reglas offline:**
- `NetInfo.fetch()` se ejecuta ANTES de toda llamada a OFF (no after-the-fact).
- Si offline y GTIN existe en `user_foods` → registro instantáneo (ProductFoundCard con source `'cache'`).
- Si offline y GTIN NO existe → LabelEntrySheet con GTIN precargado + banner "Sin conexión".
- Timeout de 10s de OFF se trata igual que offline: fallback a LabelEntrySheet.

## Error Handling

| Escenario | Comportamiento |
|-----------|---------------|
| Permiso cámara denegado | Muestra ManualGtinEntry inline en RegistrarSheet |
| OFF timeout (10s) | Tratar como offline → LabelEntrySheet con GTIN + "No se pudo conectar" |
| OFF error HTTP (4xx/5xx ≠ 404) | Tratar como producto no encontrado → LabelEntrySheet con GTIN |
| OFF 404 | Producto no encontrado → LabelEntrySheet con GTIN |
| OFF producto sin macros completos | LabelEntrySheet con nombre + marca + GTIN prellenados |
| GTIN inválido (manual entry) | Error inline: "Código inválido. Ingresa 8, 12 o 13 dígitos." |
| Clasificación IA falla | Fallback: picker manual de tipo (15 categorías) |
| JSON parse error en respuesta OFF | Tratar como error HTTP → LabelEntrySheet |

**Principio:** Ningún estado deja al usuario sin opción. Siempre hay fallback a entrada manual.

## Serving Size Parser

```typescript
// src/utils/parseServingSize.ts

/**
 * Parsea el campo `serving_size` de OFF a un número en gramos/ml.
 * Ejemplos:
 *   "30g" → 30
 *   "200 ml" → 200
 *   "1 barra (25g)" → 25
 *   "30 g (1 porción)" → 30
 *   undefined / no parseable → null (usar 100 como default)
 */
export function parseServingSize(raw: string | undefined): number | null {
  if (!raw) return null;

  // Buscar patrón: número seguido de g, ml, gr
  const match = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|ml)\b/i);
  if (match) {
    return Math.round(parseFloat(match[1].replace(',', '.')));
  }

  // Buscar número entre paréntesis: "(25g)"
  const parenMatch = raw.match(/\((\d+(?:[.,]\d+)?)\s*(?:g|gr|ml)\)/i);
  if (parenMatch) {
    return Math.round(parseFloat(parenMatch[1].replace(',', '.')));
  }

  return null;
}
```

## useUserFoods Extension

```typescript
// Cambios en src/hooks/useUserFoods.ts

// 1. Extender interface UserFood:
export interface UserFood {
  // ... campos existentes ...
  gtin: string | null;
  brand: string | null;
  nutrition_base: '100g' | '100ml';
}

// 2. Extender CreateUserFoodInput:
export interface CreateUserFoodInput {
  // ... campos existentes ...
  gtin?: string | null;
  brand?: string | null;
  nutrition_base?: '100g' | '100ml';
}

// 3. Nuevo método findByGtin:
const findByGtin = useCallback((gtin: string): UserFood | null => {
  return foods.find(f => f.gtin === gtin) || null;
}, [foods]);

// 4. Extender upsertFood para incluir gtin, brand, nutrition_base en payload.

// 5. Retorno del hook:
return { foods, loaded, upsertFood, search, findByGtin };
```

## Origen Assignment Logic

```typescript
// En RegistrarSheet/ProductFoundCard al guardar:

function determineOrigen(
  source: 'off' | 'manual',
  userEditedMacros: boolean
): 'off' | 'label' | 'user_adjusted' {
  if (source === 'manual') return 'label';
  if (source === 'off' && !userEditedMacros) return 'off';
  if (source === 'off' && userEditedMacros) return 'user_adjusted';
  return 'label'; // fallback seguro
}
```

**Reglas:**
- Datos de OFF aceptados sin cambios → `origen = 'off'`
- Datos de OFF con al menos un campo nutricional editado (kcal100, prot100, carb100, fat100, porcion_default_g) → `origen = 'user_adjusted'`
- Datos ingresados manualmente en LabelEntrySheet → `origen = 'label'`
- Clasificación IA del nombre NO cambia el origen (solo categoriza, no estima macros)

## Dependencies

| Paquete | Estado | Uso |
|---------|--------|-----|
| `expo-camera` | **NUEVO — instalar** | CameraView para escaneo de códigos de barras |
| `expo-haptics` | **NUEVO — instalar** | Feedback háptico: escaneo de barras + estrella favorito (#56-14) |
| `@react-native-community/netinfo` | Ya instalado (^12.0.1) | Detección de conectividad antes de llamadas API |
| `react-native-svg` | Ya instalado (15.15.4) | Overlay visual del escáner |

**Instalación:**
```bash
npx expo install expo-camera expo-haptics
```

**Configuración en app.json:**
```json
{
  "expo": {
    "plugins": [
      ["expo-camera", {
        "cameraPermission": "Crescen necesita acceder a la cámara para escanear códigos de barras de productos alimenticios."
      }]
    ]
  }
}
```

**Nota iOS:** Permiso de cámara se solicita en runtime al tocar "Buscar producto", NO en onboarding.

**Uso adicional expo-haptics:** `Haptics.impactAsync(ImpactFeedbackStyle.Light)` al tocar estrella "Lo de siempre" (#56-14). Misma dependencia, tarea separada.

## Migration

Script SQL completo para las migraciones necesarias:

```sql
-- Migration: barcode-food-registration
-- Fecha: 2025-07-XX
-- Descripción: Agrega soporte de GTIN, brand y nutrition_base a user_foods

-- ═══════════════════════════════════════════════════════════════════════
-- 1. Columna GTIN
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE user_foods
  ADD COLUMN IF NOT EXISTS gtin TEXT;

-- Constraint: solo dígitos, 8-14 caracteres
ALTER TABLE user_foods
  ADD CONSTRAINT user_foods_gtin_format
  CHECK (gtin IS NULL OR gtin ~ '^\d{8,14}$');

-- Índice parcial para búsquedas por GTIN (solo filas con GTIN no nulo)
CREATE INDEX IF NOT EXISTS idx_user_foods_user_gtin
  ON user_foods (user_id, gtin)
  WHERE gtin IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════════
-- 2. Columna brand
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE user_foods
  ADD COLUMN IF NOT EXISTS brand TEXT;

-- ═══════════════════════════════════════════════════════════════════════
-- 3. Columna nutrition_base
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE user_foods
  ADD COLUMN IF NOT EXISTS nutrition_base TEXT DEFAULT '100g';

ALTER TABLE user_foods
  ADD CONSTRAINT user_foods_nutrition_base_check
  CHECK (nutrition_base IN ('100g', '100ml'));

-- ═══════════════════════════════════════════════════════════════════════
-- 4. Extender constraint de origen para incluir 'off'
-- ═══════════════════════════════════════════════════════════════════════
-- Primero eliminar la constraint existente (nombre puede variar)
DO $$
BEGIN
  -- Intentar eliminar por nombre conocido
  ALTER TABLE user_foods DROP CONSTRAINT IF EXISTS user_foods_origen_check;
  ALTER TABLE user_foods DROP CONSTRAINT IF EXISTS chk_user_foods_origen;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- Crear nueva constraint con 'off' incluido
ALTER TABLE user_foods
  ADD CONSTRAINT user_foods_origen_check
  CHECK (origen IN ('ai_estimate', 'label', 'user_adjusted', 'off'));

-- ═══════════════════════════════════════════════════════════════════════
-- 5. RLS: sin cambios necesarios (user_foods ya tiene RLS por user_id)
-- ═══════════════════════════════════════════════════════════════════════
```

## File Structure Summary

```
src/
├── screens/
│   ├── BarcodeScannerView.tsx    (NUEVO)
│   ├── ProductFoundCard.tsx      (NUEVO)
│   ├── ManualGtinEntry.tsx       (NUEVO)
│   ├── RegistrarSheet.tsx        (MODIFICADO)
│   └── LabelEntrySheet.tsx       (MODIFICADO)
├── lib/
│   └── openFoodFacts.ts          (NUEVO)
├── utils/
│   ├── parseServingSize.ts       (NUEVO)
│   ├── classifyProduct.ts        (NUEVO)
│   ├── qualitySignals.ts         (NUEVO)
│   └── validateNutrition.ts      (existente, sin cambios)
├── hooks/
│   └── useUserFoods.ts           (MODIFICADO — findByGtin + tipos)
└── data/
    └── types.ts                  (sin cambios)

scripts/
└── migration_barcode.sql         (NUEVO)
```
