# Implementation Plan:

## Overview

Implementación del flujo de registro de alimentos por código de barras. 11 tareas en 4 waves. Principio rector: mínima fricción (escanear → ver → confirmar cantidad → registrado, 2 toques). La funcionalidad NO se muestra si expo-camera no está disponible — el botón "Buscar producto" solo aparece con build nativo.

## Tasks

- [x] 1. Migración DB + Dependencias: Ejecutar SQL en Supabase (columnas gtin, brand, nutrition_base en user_foods; constraint origen con 'off'; índice parcial idx_user_foods_user_gtin; UNIQUE parcial en user_id,gtin WHERE gtin IS NOT NULL). Instalar expo-camera + expo-haptics con npx expo install. Agregar plugin expo-camera en app.json con cameraPermission en español. Verificar que TS compile. La migración es safe-to-deploy antes del build nativo (no rompe la app actual).
- [x] 2. Cliente Open Food Facts + utilidades: Crear src/lib/openFoodFacts.ts (fetchProductByBarcode con timeout 10s + AbortController, hasCompleteMacros, getProductDisplayName que prioriza product_name_es). Crear src/utils/parseServingSize.ts (parsea "30g"→30, "200 ml"→200, "(25g)"→25). Crear src/utils/qualitySignals.ts (getQualityMessage retorna UNA línea de texto según completeness/errors/coherence). Crear src/utils/normalizeProductName.ts (Title Case, quita gramaje/formato/marca del nombre, colapsa espacios, max 4 palabras, buildSearchIndex para búsqueda sin tildes).
- [x] 3. Extensión useUserFoods (GTIN + upsert por GTIN): Extender interface UserFood con gtin, brand, nutrition_base. Extender CreateUserFoodInput. Agregar 'off' al tipo origen. Agregar findByGtin(gtin): búsqueda local en foods array. Crear upsertFoodByGtin que acepta tipo null, usa GTIN como identidad (ON CONFLICT user_id,gtin WHERE gtin IS NOT NULL), NO valida VALID_TIPOS cuando tipo es null. La dedup de productos escaneados es por GTIN, no por normalized_key. Verificar que tipo null no rompe search() ni visualización (usa food.name string, no tipo).
- [x] 4. BarcodeScannerView: Crear src/screens/BarcodeScannerView.tsx. Usar CameraView de expo-camera con barcodeScannerSettings (ean-13, ean-8, upc-a). Solicitar permiso con useCameraPermissions() al montar. Si denegado → onPermissionDenied(). Al detectar: Haptics.impactAsync(Medium) + borde verde 500ms + onScan(gtin). Debounce 2s (ref lastScan + timestamp, ignora mismo código). Overlay dark mode (fondo semi-negro, recorte rectangular, texto "Apunta al código de barras"). Botón ✕ cancelar esquina superior. El componente se importa con lazy-import try/catch como red de seguridad contra crash en builds sin módulo nativo.
- [x] 5. ManualGtinEntry: Crear src/screens/ManualGtinEntry.tsx. Input numérico (number-pad), placeholder "Código de barras". Validación: solo dígitos, longitud 8/12/13. Error inline si formato inválido. Botones buscar + cancelar. NOTA: este componente es fallback cuando el escáner falla puntualmente (código dañado, mala luz), NO sustituto del escáner.
- [x] 6. ProductFoundCard: Crear src/screens/ProductFoundCard.tsx. Muestra nombre normalizado (bold) + marca (muted) en una línea. Grid 2×2 macros por base (100g/100ml). Input "Cantidad" prellenado con porcionDefaultG (de serving_size), teclado numérico, sufijo g/ml. Línea de texto qualityMessage siempre visible (no modal, no paso). Botón primario "Agregar" (brand, grande) = UN TOQUE registra. Link discreto "Corregir valores" (textFaint) → abre LabelEntrySheet con prefill. Al tocar Agregar: calcula macros proporcionales, addFood, persiste en user_foods con GTIN + origen, cierra sheet completo. Segundo escaneo (source=cache): misma UI, cantidad prellenada con porción anterior, UN TOQUE.
- [x] 7. Integración en RegistrarSheet: Agregar detección de expo-camera con lazy-import: si módulo no disponible, NO mostrar botón "Buscar producto" (flujo queda como hoy). Si disponible: cuando búsqueda sin resultados, mostrar "✨ Estimar con IA" + "🔍 Buscar producto" como dos botones. Estado barcodeFlowStep: idle/scanning/manual_gtin/product_found/loading. Al recibir GTIN: findByGtin → si existe, ProductFoundCard (cache, un toque). Si no: NetInfo → offline? LabelEntrySheet con GTIN + mensaje. Online? fetchProductByBarcode → caso A: ProductFoundCard con datos OFF + normalizeProductName. Caso B: LabelEntrySheet prefill nombre+marca+GTIN. Caso C/D: LabelEntrySheet solo GTIN. onPermissionDenied → ManualGtinEntry (solo si el escáner falló, no como camino principal).
- [x] 8. Modificación LabelEntrySheet: Props opcionales: gtin, brandPrefill, nutritionBase ('100g'/'100ml'), offlineMessage. Si gtin presente, persistirlo en upsert al guardar. Si brandPrefill, inicializar campo marca. Si nutritionBase='100ml', labels cambian. Si offlineMessage, banner arriba del form.
- [ ] 9. Clasificación en background (post-registro, fire-and-forget): Crear src/utils/classifyProduct.ts con classifyProductInBackground(userId, userFoodId, input). Crear edge function ai-classify (separada de ai-estimate, sin riesgo de regresión). Prompt solo clasifica tipo/subtipo/preparacion, NO estima macros. Solo corre si tipo === null. Al éxito: UPDATE user_foods SET tipo, subtipo, preparacion, normalized_key. Si falla: silencioso, no reintenta. Segundo escaneo NO reclasifica (GTIN hit, tipo ya resuelto o no).
- [x] 10. Haptic en estrella favorito (#56-14): En RegistrarSheet, al tocar estrella de "Lo de siempre" agregar Haptics.impactAsync(Light). Usa expo-haptics instalado en Task 1. Guard: solo si Platform.OS !== 'web'.
- [ ] 11. Evaluación contribución OFF (solo documentación): Investigar API escritura OFF (auth, formato). Documentar si anónimo o requiere cuenta. Documentar implicancias legales/privacidad. Escribir docs/off-contribution-evaluation.md. NO implementar.

## Task Dependency Graph

```json
{
  "waves": [
    ["1"],
    ["2", "3", "4", "5", "6", "10", "11"],
    ["7", "8"],
    ["9"]
  ]
}
```

**Wave 1:** Infraestructura (DB + deps). Prerequisito para todo. Migración SQL se ejecuta primero (safe con app actual). Build nativo necesario para que expo-camera funcione.

**Wave 2:** Componentes aislados en paralelo. Cada uno se puede desarrollar y testear de forma independiente. Task 10 y 11 sin dependencias entre sí.

**Wave 3:** Integración del flujo en RegistrarSheet + mods a LabelEntrySheet. Requiere todos los componentes de Wave 2. Este es el build que activa la funcionalidad.

**Wave 4:** Clasificación en background. Se ejecuta post-registro, no bloquea nada. Edge function nueva (ai-classify) separada de ai-estimate. Se despliega después de que el flujo principal funciona.

## Notes

- Principio rector: mínima fricción. 2 toques para registrar un producto escaneado.
- El botón "Buscar producto" NO aparece si expo-camera no está disponible (lazy-import check). El flujo queda como hoy hasta que exista build nativo.
- ManualGtinEntry es fallback para escáner que falla puntualmente (código dañado, mala luz), NO sustituto del escáner.
- tipo queda null hasta clasificación en background. No se agrega categoría "Producto" al vocabulario de 15.
- GTIN es la clave de dedup para productos escaneados (UNIQUE parcial user_id,gtin WHERE gtin IS NOT NULL). Productos sin GTIN siguen usando normalized_key.
- Normalización determinista al guardar (sin IA): Title Case, sin gramaje, sin marca en nombre, max 4 palabras. Legible de inmediato.
- Clasificación IA en background refina tipo/subtipo después del registro. Si falla: el producto queda legible pero sin categoría.
- Edge function ai-classify es NUEVA y separada de ai-estimate. No modifica el flujo de estimación existente. Desplegada en Wave 4.
- expo-haptics se usa en: escaneo barras (Task 4, Medium) + estrella favorito (Task 10, Light).
- Cobertura OFF validada: 9/10 productos chilenos con macros completos.
- Orden de despliegue: SQL migration → código → build nativo → deploy ai-classify.
