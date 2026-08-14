# Requirements Document

## Introduction

Rediseño del flujo de registro de alimentos para separar "estimar con IA" de "buscar producto por código de barras" e incorporar un escáner de código de barras. El principio central: si un producto tiene datos reales de nutrición en su etiqueta, el sistema NO debe estimar con IA. Se definen tres caminos explícitos de registro: coincidencia en catálogo (un tap), estimación IA (flujo existente sin cambios, para comidas sin etiqueta), y búsqueda de producto por código de barras (flujo nuevo usando Open Food Facts + entrada manual como fallback).

## Glossary

- **Flujo_Registro**: Interacción completa del usuario desde la búsqueda de un alimento hasta su anotación en el registro diario.
- **Catálogo**: Base de datos estática (`foods-v2.json`, 453 ítems) más los alimentos creados por el usuario en la tabla `user_foods` que coincidan con la búsqueda.
- **Ruta_Estimación_IA**: Flujo existente donde Claude estima macros mediante preguntas de clarificación para alimentos sin etiqueta nutricional (cocina casera, restaurante, fruta fresca).
- **Escáner_Barras**: Escáner de cámara usando expo-camera (CameraView con barcodeScannerSettings) que lee códigos de barra EAN-13, EAN-8 y UPC-A.
- **Open_Food_Facts (OFF)**: Base de datos pública de productos alimenticios consultada en `https://world.openfoodfacts.org/api/v2/product/{barcode}.json`.
- **GTIN**: Global Trade Item Number — identificador numérico del código de barras impreso en productos envasados.
- **User_Foods**: Tabla Supabase que almacena alimentos específicos del usuario con campos estructurados (tipo, subtipo, preparacion, marca, macros por 100g, origen, gtin).
- **LabelEntrySheet**: Componente React Native existente para ingreso manual de datos nutricionales desde la etiqueta del producto.
- **NOMENCLATURA**: Vocabulario cerrado de 15 categorías de alimento (tipo) y reglas de nombre para subtipo/preparacion.
- **Macros_Completos**: Registro de producto que contiene los cuatro valores nutricionales por 100g: kcal, proteína, carbohidratos y grasa.
- **Validación_Coherencia**: Verificación de que las calorías declaradas coinciden con las calculadas desde macros dentro de ±10% de tolerancia (utilidad existente `validateCalorieCoherence`).
- **Etiqueta_Origen**: Campo `origen` en User_Foods indicando procedencia de los datos: `ai_estimate`, `off`, `label`, o `user_adjusted`.
- **RegistrarSheet**: Componente principal (bottom sheet) que se abre al pulsar "+ Registrar" en HoyScreen, conteniendo búsqueda, resultados y acciones de registro.

## Requirements

### Requerimiento 1: Tres Caminos Explícitos de Registro

**User Story:** Como usuario que registra alimentos, quiero ver caminos diferenciados para ítems del catálogo, estimación IA y búsqueda por código de barras, para usar el método apropiado según el tipo de comida y nunca obtener macros inventados por IA para productos etiquetados.

#### Criterios de Aceptación

1. WHEN un usuario busca un alimento y la consulta retorna al menos un resultado del Catálogo, THE Flujo_Registro SHALL mostrar la lista de ítems coincidentes para registro de un tap sin invocar IA ni el Escáner_Barras.
2. WHEN un usuario busca un alimento y el Catálogo retorna cero resultados para la consulta, THE Flujo_Registro SHALL presentar dos acciones separadas como botones distintos: "Estimar con IA" y "Buscar producto".
3. WHEN el usuario selecciona "Estimar con IA", THE Flujo_Registro SHALL ejecutar la Ruta_Estimación_IA existente sin modificación alguna.
4. WHEN el usuario selecciona "Buscar producto", THE Flujo_Registro SHALL abrir el Escáner_Barras sin invocar IA en ningún punto de la ruta de código de barras.
5. THE Flujo_Registro SHALL NOT permitir que la IA estime macros para un producto que fue identificado mediante código de barras.
6. WHEN el Escáner_Barras identifica un producto, THE Flujo_Registro SHALL mostrar los valores nutricionales provenientes de la base de datos de productos asociada al código escaneado y permitir al usuario agregarlo al registro.
7. IF el Escáner_Barras no encuentra el producto en la base de datos de productos, THEN THE Flujo_Registro SHALL informar al usuario que el producto no fue encontrado y ofrecer la opción de registrarlo manualmente o volver a escanear.

### Requerimiento 2: Punto de Acceso al Escáner

**User Story:** Como usuario, quiero acceder al escáner de barras desde el sheet de registro existente, para no necesitar navegar a un lugar diferente.

#### Criterios de Aceptación

1. THE Flujo_Registro SHALL ofrecer acceso al Escáner_Barras como una nueva acción dentro de RegistrarSheet cuando no hay coincidencia en la búsqueda.
2. THE RegistrarSheet SHALL ser el único punto de entrada al Escáner_Barras (no existe un botón circular separado en HoyScreen).
3. WHEN el usuario abre RegistrarSheet, THE Flujo_Registro SHALL mantener la búsqueda de texto como acción primaria, con las opciones de IA y código de barras apareciendo solo cuando no hay coincidencia.

### Requerimiento 3: Validación de Cobertura de Open Food Facts para Productos Chilenos

**User Story:** Como product owner, quiero validar la cobertura de OFF para productos chilenos antes de construir el flujo completo, para saber si la API provee datos suficientes para usuarios locales.

#### Criterios de Aceptación

1. THE Validación_Cobertura SHALL probar la API de OFF con al menos 10 códigos de barra de productos chilenos comunes abarcando las categorías: lácteos, cereales, snacks, bebidas y conservas.
2. FOR EACH código de barra probado, THE Validación_Cobertura SHALL reportar: existencia en OFF, presencia de Macros_Completos (kcal, proteína, carbs, grasa por 100g) y presencia de tamaño de porción.
3. THE Validación_Cobertura SHALL usar el header User-Agent `Crescen/1.0 (contacto@crescen.app)` para todas las consultas a la API de OFF.
4. IF la cobertura de productos con Macros_Completos es inferior al 60%, THEN THE Validación_Cobertura SHALL producir un reporte y detener la implementación posterior pendiente de revisión del product owner.

### Requerimiento 4: Implementación del Escáner de Código de Barras

**User Story:** Como usuario con un producto envasado, quiero escanear su código de barras con mi cámara, para encontrar rápidamente sus datos nutricionales sin escribir.

#### Criterios de Aceptación

1. THE Escáner_Barras SHALL usar expo-camera CameraView con barcodeScannerSettings (no el deprecated expo-barcode-scanner).
2. THE Escáner_Barras SHALL reconocer los formatos de código de barras EAN-13, EAN-8 y UPC-A.
3. WHEN el Escáner_Barras lee exitosamente un código de barras, THE Escáner_Barras SHALL proveer retroalimentación háptica, mostrar una confirmación visual del escaneo durante al menos 500 milisegundos, e ignorar lecturas duplicadas del mismo código hasta que el usuario inicie una nueva acción de escaneo.
4. WHEN el usuario accede al Escáner_Barras y el permiso de cámara no ha sido concedido previamente, THE Sistema SHALL solicitar el permiso de cámara en ese momento (no durante el onboarding).
5. IF el permiso de cámara es denegado, THEN THE Flujo_Registro SHALL mostrar un campo de ingreso manual de GTIN (8 a 13 dígitos numéricos) accesible sin navegación adicional, validando que el formato ingresado corresponda a EAN-8, EAN-13 o UPC-A antes de proceder a la búsqueda.
6. WHILE el Escáner_Barras está activo, THE Flujo_Registro SHALL permitir al usuario cancelar y volver a la pantalla anterior en cualquier momento.
7. IF el código de barras escaneado o ingresado manualmente no se encuentra en la fuente de datos de productos, THEN THE Flujo_Registro SHALL informar al usuario que el producto no fue encontrado y ofrecer la opción de registrarlo manualmente.

### Requerimiento 5: Caché Local por GTIN (User_Foods)

**User Story:** Como usuario que reescanea un producto registrado anteriormente, quiero registro instantáneo de un tap sin esperar una llamada API, para que el reescaneo sea rápido y funcione offline.

#### Criterios de Aceptación

1. WHEN un código de barras es escaneado o ingresado manualmente, THE Flujo_Registro SHALL consultar User_Foods por coincidencia exacta de GTIN antes de realizar cualquier llamada a la API de OFF.
2. IF un registro en User_Foods con GTIN coincidente existe, THEN THE Flujo_Registro SHALL presentar ese registro con sus macros por 100g para registro de un tap, sin consultar Open_Food_Facts ni realizar llamadas de red.
3. WHEN un producto es registrado desde cualquier ruta de código de barras (OFF, entrada manual de etiqueta), THE Flujo_Registro SHALL persistir el GTIN en el campo `gtin` del registro User_Foods correspondiente en el mismo momento del guardado, de modo que un escaneo inmediatamente posterior del mismo GTIN produzca un cache hit.
4. IF un registro en User_Foods tiene un GTIN almacenado independientemente de su Etiqueta_Origen (ai_estimate, off, label, user_adjusted), THEN THE Flujo_Registro SHALL encontrarlo al escanear o ingresar manualmente ese mismo GTIN.
5. IF un producto se resuelve desde el caché local (User_Foods con GTIN coincidente), THEN THE Flujo_Registro SHALL no realizar ninguna llamada a la API de OFF para ese GTIN.

### Requerimiento 6: Consulta a Open Food Facts y Manejo de Resultados

**User Story:** Como usuario que escaneó un producto nuevo, quiero que el sistema busque sus datos nutricionales en Open Food Facts, para no tener que escribir valores de la etiqueta manualmente.

#### Criterios de Aceptación

1. WHEN un GTIN no tiene coincidencia en User_Foods, THE Flujo_Registro SHALL consultar la API de OFF en `https://world.openfoodfacts.org/api/v2/product/{barcode}.json` con User-Agent `Crescen/1.0 (contacto@crescen.app)` y un timeout de 10 segundos.
2. WHEN OFF retorna un producto con Macros_Completos por 100g (Caso A), THE Flujo_Registro SHALL mostrar el nombre del producto, marca y cuatro macros por 100g, y permitir al usuario aceptar o corregir valores.
3. WHEN OFF retorna un producto sin Macros_Completos (Caso B), THE Flujo_Registro SHALL abrir el LabelEntrySheet con nombre y marca prellenados desde datos de OFF.
4. WHEN OFF no retorna producto para el GTIN (Caso C), THE Flujo_Registro SHALL abrir el LabelEntrySheet con el GTIN precargado.
5. IF el dispositivo está offline o la consulta a OFF excede el timeout, THEN THE Flujo_Registro SHALL verificar User_Foods para el GTIN; si no se encuentra, abrir el LabelEntrySheet con el GTIN precargado y mostrar un mensaje visible indicando ausencia de conexión.
6. WHEN se muestran datos de OFF (Caso A), THE Flujo_Registro SHALL validar los macros usando Validación_Coherencia antes de presentarlos al usuario; si la validación falla, mostrar la advertencia de discrepancia junto a los valores sin bloquear la aceptación.
7. THE Flujo_Registro SHALL mostrar una etiqueta de texto permanente junto a los datos de OFF indicando que la fuente es contribuida por la comunidad y no verificada por el fabricante.
8. IF la API de OFF retorna un error HTTP (status 4xx o 5xx distinto de 404), THEN THE Flujo_Registro SHALL tratar el caso como Caso C y abrir el LabelEntrySheet con el GTIN precargado.
6. WHEN se muestran datos de OFF (Caso A), THE Flujo_Registro SHALL validar los macros usando Validación_Coherencia antes de presentarlos al usuario.
7. THE Flujo_Registro SHALL NOT presentar datos de OFF como verificados por el fabricante; SHALL indicar que la fuente de datos es contribuida por la comunidad.

### Requerimiento 7: Validación Nutricional

**User Story:** Como usuario, quiero que el sistema me advierta si los datos nutricionales de un producto parecen incoherentes, para poder decidir si los corrijo antes de guardar.

#### Criterios de Aceptación

1. WHEN datos nutricionales son importados de OFF o ingresados manualmente, THE Flujo_Registro SHALL ejecutar Validación_Coherencia (kcal vs macros, tolerancia ±10%).
2. IF los datos son incoherentes, THEN THE Flujo_Registro SHALL mostrar una advertencia al usuario indicando la discrepancia.
3. WHEN los datos son incoherentes, THE Flujo_Registro SHALL NOT bloquear el guardado; el usuario puede proceder con valores incoherentes (los datos colaborativos pueden tener errores).

### Requerimiento 8: Extensiones del Modelo de Datos

**User Story:** Como sistema, quiero almacenar metadatos de origen y GTIN para cada entrada de alimento, para distinguir la procedencia de los datos y habilitar re-registro instantáneo.

#### Criterios de Aceptación

1. THE User_Foods table SHALL soportar los siguientes valores de Etiqueta_Origen: `ai_estimate`, `off`, `label`, y `user_adjusted`, aplicados mediante una constraint CHECK sobre el campo `origen`.
2. THE User_Foods table SHALL agregar `off` a la constraint existente de valores permitidos para el campo `origen` (ALTER constraint), resultando en la lista: `ai_estimate`, `off`, `label`, `user_adjusted`.
3. WHEN un producto se guarda desde datos de OFF sin que el usuario haya editado ningún campo nutricional (kcal100, prot100, carb100, fat100, porcion_default_g), THE Flujo_Registro SHALL asignar Etiqueta_Origen como `off`.
4. WHEN un usuario edita al menos un campo nutricional (kcal100, prot100, carb100, fat100 o porcion_default_g) provisto por OFF antes de guardar, THE Flujo_Registro SHALL asignar Etiqueta_Origen como `user_adjusted`.
5. WHEN un producto se guarda desde entrada manual de etiqueta, THE Flujo_Registro SHALL asignar Etiqueta_Origen como `label`.
6. THE User_Foods table SHALL almacenar el GTIN en un campo de tipo TEXT con longitud máxima de 14 caracteres, aceptando únicamente dígitos (0-9), cuando el dato esté presente en la fuente consultada (OFF o escaneo de código de barras).
7. WHEN existe un registro en User_Foods con el mismo GTIN no nulo que el producto buscado, THE Sistema SHALL retornar dicho registro como resultado de caché sin consultar fuentes externas.
8. IF el producto no tiene GTIN asociado (campo nulo), THEN THE Sistema SHALL utilizar el campo `normalized_key` existente como clave alternativa para búsquedas de caché.

### Requerimiento 9: Normalización de Nombres desde Open Food Facts

**User Story:** Como usuario, quiero que los nombres de productos de OFF se mapeen a la estructura de catálogo de la app, para que los productos importados sean buscables y consistentes con los alimentos existentes.

#### Criterios de Aceptación

1. WHEN un producto es importado de OFF, THE Flujo_Registro SHALL mapear su nombre a la estructura NOMENCLATURA (tipo, subtipo, preparacion) usando las 15 categorías cerradas.
2. THE Flujo_Registro SHALL usar clasificación IA (sin estimar macros) o mapeo basado en reglas para determinar la categoría tipo de productos OFF.
3. WHEN la IA clasifica el nombre de un producto OFF, THE Flujo_Registro SHALL mantener la Etiqueta_Origen como `off` o `label` — los macros no provienen de IA, solo la clasificación del nombre.
4. THE Flujo_Registro SHALL normalizar el campo subtipo siguiendo reglas NOMENCLATURA: Title Case, forma singular, sin marca en subtipo.

### Requerimiento 10: Sin Caminos Sin Salida

**User Story:** Como usuario, quiero que cada estado posible en el flujo de código de barras tenga una acción clara siguiente, para nunca quedar atrapado sin forma de registrar mi alimento.

#### Criterios de Aceptación

1. IF el permiso de cámara es denegado, THEN THE Flujo_Registro SHALL ofrecer ingreso manual de GTIN.
2. IF OFF no retorna datos, THEN THE Flujo_Registro SHALL abrir LabelEntrySheet con GTIN precargado.
3. IF el dispositivo está offline y no existe datos en caché, THEN THE Flujo_Registro SHALL ofrecer entrada manual con GTIN preservado.
4. IF OFF retorna datos incompletos, THEN THE Flujo_Registro SHALL abrir LabelEntrySheet con datos disponibles prellenados.
5. WHILE el Escáner_Barras está activo, THE Flujo_Registro SHALL mostrar una acción de cancelar que retorna a la pantalla de búsqueda de alimentos.
6. THE Flujo_Registro SHALL siempre ofrecer entrada manual como opción de último recurso en cualquier punto del flujo de código de barras.

### Requerimiento 11: Reglas de No-Go

**User Story:** Como product owner, quiero restricciones explícitas sobre lo que este feature NO debe hacer, para evitar regresiones y scope creep.

#### Criterios de Aceptación

1. THE Flujo_Registro SHALL NOT modificar la Ruta_Estimación_IA existente de ninguna forma.
2. THE Flujo_Registro SHALL NOT permitir que la IA estime macros para un producto identificado por código de barras.
3. THE Flujo_Registro SHALL NOT implementar contribución de datos a Open Food Facts en esta versión.
4. THE Flujo_Registro SHALL NOT solicitar permiso de cámara durante el onboarding.
5. THE Flujo_Registro SHALL NOT presentar datos de OFF como verificados por el fabricante.
6. THE Flujo_Registro SHALL NOT dejar estados sin salida: la entrada manual siempre debe estar disponible.

### Requerimiento 12: Evaluación de Contribución a Open Food Facts (Solo Investigación)

**User Story:** Como product owner, quiero entender los requisitos para contribuir datos de vuelta a OFF, para tomar una decisión informada sobre implementación futura.

#### Criterios de Aceptación

1. THE Reporte_Evaluación SHALL documentar los requisitos de la API de escritura de OFF incluyendo método de autenticación y campos requeridos.
2. THE Reporte_Evaluación SHALL documentar si la contribución anónima es posible.
3. THE Reporte_Evaluación SHALL documentar implicaciones legales/privacidad de contribuir datos ingresados por usuarios a OFF.
4. THE Flujo_Registro SHALL NOT implementar contribución de datos a OFF en esta versión.
