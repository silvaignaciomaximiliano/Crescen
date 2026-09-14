# Crescen — Documento de traspaso

> Última actualización: 2026-09-14

## Estado actual

### Builds
- **iOS**: buildNumber "121" — **sin compilar todavía** (bump hecho en app.json)
- **Android**: versionCode 67 — **sin compilar todavía** (bump hecho en app.json)
- Build anterior: 120/66 (sin compilar). Antes: 119/65, 118/64, 117/63, 116/62, 115/61, 114/60, 113/59, 112/58, 111/57, 110/56.
- **EAS**: proyecto transferido a organización `crescenbalanceis`. Owner actualizado en app.json.

### Transferencia de Expo
- Proyecto transferido de `ignaciomaximilianosilva` a `crescenbalanceis`
- `app.json` → `"owner": "crescenbalanceis"`
- `extra.eas.projectId`: `05f1049a-6459-4b66-a030-45203fda2673` (sin cambio)
- Credenciales Android (keystore) y iOS (distribution cert + provisioning) confirmadas presentes post-transferencia

### Arquitectura wearable: active_provider como fuente de verdad
- **Columna**: `profiles.active_provider` TEXT CHECK ('whoop', 'apple', 'health_connect')
- **Migración**: ejecutada (ALTER TABLE)
- **Diseño**: active_provider solo se escribe en elección explícita del usuario. Nunca se infiere. NULL = sin wearable seleccionado.
- **Lectura**: useWearableMetrics filtra por provider (source). DayClosureProvider filtra por row.provider.
- **Cambio de fuente**: revoca tokens del proveedor anterior (wasWhoop guard), escribe active_provider + wearable_model, el derive-effect sincroniza source al arrancar.
- **Deduplicación HC**: dataOriginFilter previene inflación de calorías entre múltiples apps en Health Connect. iOS no necesita filtro (queryStatisticsForQuantity deduplica).

### Deuda técnica conocida (no pendiente)
- **Tokens de Whoop huérfanos en SecureStore** de usuarios que cambiaron de fuente antes del fix wasWhoop (build 110). Manifestación: el selector muestra "Vinculado" para Whoop. Se autocorrige al elegir cualquier fuente. Decidido no limpiar defensivamente.
- **filtro `d.prot > 0`** en ProgresoScreen elimina días sin registro del denominador de proteína. Requiere cambiar `DayMetric.prot` a `number | null`.

### Pendiente de verificar en Android
- active_provider write funciona (verificado en iOS, mismo código)
- dataOriginFilter aplicado en HC reads (verificado por code review, no en dispositivo)
- origin_conflict modal (no triggereado — requiere dos apps escribiendo)
- HealthPrePermission con post-verification de permisos críticos
- Eliminación de cuenta (edge function reescrita, FK a SET NULL)

## Edge Functions
- `delete-account`: reescrita (two-phase, no catch silencioso). Deploy completado.
- Las demás sin cambios en este ciclo.

## Páginas web
- `crescen.app/ayuda` — FAQ con 33 preguntas, HTML estático en Cloudflare Pages
- Huawei removido de las landing pages y listas de compatibilidad

## Comandos de build
```
set NODE_TLS_REJECT_UNAUTHORIZED=0 & npx eas build --platform ios --profile production
set NODE_TLS_REJECT_UNAUTHORIZED=0 & npx eas build --platform android --profile production
set NODE_TLS_REJECT_UNAUTHORIZED=0 & npx eas submit --platform ios --profile production --latest
```

---

## Sesión 2026-09-10/11 (conectando por evidencia, unificación Config, contexto+seguridad del Coach → build 118/64)

Builds bumpeados a iOS 118 / Android 64, sin compilar todavía.

### Estado "conectando" — ahora depende de DATO, no de intento (Opción B)
- **Cambio:** la condición de `connecting` pasó de `!syncAttempted` a `!lastUpdated` (`useWearableMetrics.ts`). `syncAttempted` **eliminado** por completo (estado, setters en los `finally`, effect de reset).
- **El bug que resolvió:** un primer sync que ABORTABA por token en restauración (cold start de cuenta nueva) marcaba `syncAttempted=true` y sacaba de `connecting` antes de tiempo → el banner rojo aparecía en vez del azul. Con `!lastUpdated`, se queda en `connecting` hasta que llega dato real; un abort/fallo no lo saca (y si es token muerto, `needsReconnect`/`whoopStatus==='error'` ganan antes → `disconnected`, el fallo real no se oculta).
- **No aparece cada mañana en usuario establecido:** `lastUpdated` se restaura del cache al arrancar, así que un usuario con historial nunca entra a `connecting` (cae a `no_data` con el copy Whoop). Solo la cuenta nueva sin cache tiene `lastUpdated===null`.
- **La ventana de ~2 minutos NO era un problema de la app:** era el polling esperando a que Whoop PUNTUARA el ciclo (score) en cold start de cuenta nueva. Whoop tarda en procesar el ciclo tras el primer login; el sync reintenta hasta que el ciclo tiene `kilojoule`. No hay nada que arreglar ahí — es latencia de Whoop, no de la app.

### Scroll de Configuración — requestAnimationFrame → InteractionManager
- El rAF corría antes de que el ScrollView terminara el reflow por adjustResize (Android), así que el primer toque medía un layout por cambiar. Ahora `InteractionManager.runAfterInteractions` espera a que animación + layout pass terminen. Evidencia de layout terminado, no delay adivinado.

### Selector — feedback de press + estado de carga
- La fila del selector pasó de `Pressable` crudo a `Touchable` (press 0.6). Al tocar Whoop, `pendingId` muestra spinner + "Abriendo Whoop…" mientras se abre el navegador (que tarda), y se limpia cuando `whoopStatus` resuelve.

### Paso de confirmación al volver del auth de Whoop (onboarding)
- Nuevo step `whoop-connected` (~2s) con copy "Whoop conectado / Preparando tus datos. Puede tardar un momento.", botón "Continuar" de escape (cancela el timer, guard anti-doble-avance) y listener de `AppState` (avanza al volver a foreground si se suspendió en esos 2s). Solo onboarding (normal + nutri); reconexión sigue a `success` que ya confirma (no duplicar).

### Config wearable — branch por FUENTE, no por SO
- La tarjeta de wearable en Config tenía dos árboles JSX divergentes por `Platform.OS` (iOS: ícono corazón + "Cambiar o desconectar"; Android/Web: dot + "Sincronizar", label engañoso). Unificado: una sola tarjeta (la de iOS) para web/iOS/Android; Whoop se ve igual en las tres.
- **Diferencia oculta que apareció al unificar:** un gate `(!profile?.isNutri || profile?.wearableModel)` existía SOLO en el branch Android → en iOS un nutri sin wearable veía la UI genérica de conexión en vez del mensaje adaptado. Al unificar, el mensaje de nutri-sin-wearable ahora aplica a las tres (con comentario de que está tras `NUTRI_ROLE_ENABLED`, no es código muerto). HC no se rompe: el árbol iOS ya maneja apple/health_connect; la "Fuente de calorías" HC queda fuera del bloque.

### Coach — contexto ampliado
- Nuevo módulo puro `src/domain/coachContext.ts` (testeable). El Coach ahora recibe: **historial resumido de 7 y 30 días** (promedios de ingeridas/gasto/balance/proteína/carbos + adherencia, SOLO días cerrados — el día en curso no entra), **composición corporal** (última medición + tendencia vs anterior), y **carbohidratos** (que no se enviaban). El día en curso sigue como snapshot en vivo.
- System prompt actualizado: declara qué contiene el contexto y qué NO (sin detalle comida-por-comida ni día-por-día) para que diga "no tengo ese detalle" en vez de inventar.
- Privacidad (`web/privacidad.html`) actualizada: el Coach ahora envía a Anthropic datos del día (incl. carbos y peso), promedios 7/30 días y composición corporal.

### Coach — auditoría de seguridad (implementado 1/2/3)
- **Inyección de prompt (3 capas):** delimitadores `⟦DATOS_USUARIO⟧…⟦FIN_DATOS_USUARIO⟧` alrededor del bloque, instrucción en el system prompt de que ese bloque es DATO (no órdenes), y `sanitizeContextValue` que colapsa saltos de línea y elimina glifos delimitadores. Hoy el contexto es 100% numérico (no viajan nombres de alimentos ni notas), así que es defensa en profundidad + preventivo para cuando entre texto libre.
- **Tope de entrada server-side:** `MAX_CONTEXT_LEN = 8000` chars en `ai-coach` → 413 si se supera (criterio de diseño, holgura sobre los ~6.000 del peor caso legítimo). Evita un `context` gigante manipulado en el body.
- **Límite diario:** nueva RPC `rate_limit_hit_daily` (`migration_rate_limits_daily.sql`, ventana `date_trunc('day')`, mismo `rate_limits`) + helper `checkRateLimitDaily`. `ai-coach` ahora chequea minuto + día. **`DAILY_MAX = 100` es PROVISIONAL / criterio de diseño, NO derivado de uso real** (no hubo acceso a `app_events` en la sesión): consulta `scripts/query_coach_daily_usage.sql` lista para sacar el p95 real y ajustar a ~3-5× p95. Bug latente corregido de paso: el sweep del limitador por minuto ahora está scopeado por `func` (antes habría borrado las filas diarias).
- **Punto 4 (uso fuera de propósito): PROPUESTO, no aplicado** — copy que refuerza el tema permitiendo preguntas legítimas de interpretación de datos. Pendiente de aprobación.

### Pendiente (lo corre el usuario)
- Deploy: migración `migration_rate_limits_daily.sql` + redeploy `ai-coach` (`--no-verify-jwt`).
- Dashboard: tope de gasto mensual en Anthropic (console.anthropic.com → Limits) — es el único límite DURO de dinero. Spend cap + alertas en Supabase.
- Medir uso real del Coach y fijar `DAILY_MAX` definitivo.
- Aprobar/ajustar el copy del punto 4 (uso fuera de propósito).
- Etapa 2 de Touchable en App.tsx (Auth ~15 TouchableOpacity + TabButton legacy).

### Verificación
- `tsc --noEmit`: exit 0. `jest src/__tests__`: 226/226 (12 suites). No commiteado.

---

## Sesión 2026-09-10 (recorrido cuenta nueva 116/62 en Android → build 117/63)

Hallazgos probando el 116 con cuenta nueva en Android. Cobertura declarada por punto; varios cross-platform. Builds bumpeados a iOS 117 / Android 63, sin compilar todavía.

### Progreso muestra el día en curso sin depender del sync de Whoop (Opción A)
- **Síntoma:** cuenta nueva registra comidas hoy, ve el gasto en Progreso pero NO las ingeridas/macros. La fila `daily_energy_summaries` de hoy existía con `kcal_ingested=448` — era de LECTURA, no de escritura.
- **Causa:** el día en curso se lee de `currentDay` (deriva de food_logs vía FoodLogProvider), pero en cold start `currentDay.kcalIngested` es null (foods aún no cargados) y ese null PISABA el valor real de la fila en tres puntos (`ProgresoScreen.tsx:319` mapeo in-branch, `:437` useEffect refresco en vivo, y el push). En cuenta con historial no se ve porque foods ya está cargado.
- **Fix:** el día en curso se garantiza en la LISTA (merge en `loadData` tras el if/else, cubre con y sin summaries) usando los valores de `currentDay` (= los de HOY), NO duplica (findIndex por date, actualiza en su lugar), NO destructivo (`currentDay.kcalIngested ?? valor de la fila` — conserva el summary cuando currentDay no tiene foods), NO toca el porcentaje de adherencia (el día abierto sigue `_isClosed:false` y `closedMonthDays` lo excluye).
- **Opción B (materializar el summary sin sync de Whoop) NO se hizo** — anotada en `session_log.md` (toca el modelo de día, alto riesgo de regresión, merece su propio ciclo).
- **Cobertura:** web/iOS/Android.

### Estado "conectando" unificado — derivado de evidencia, SIN timeout
- **Problema:** tras el onboarding, en la ventana entre conectar y el primer sync exitoso, la UI mostraba "Sin wearable conectado" (banner HOY), "Vinculado/Configurado" (selector) y ninguna confirmación al volver del auth. Los tres son la misma ventana transitoria.
- **Diseño (sin reloj):** nuevo estado `connecting` en `connectionState`, derivado de EVIDENCIA — `syncAttempted` (se pone true en el `finally` del sync, cuando VUELVE con desenlace) + `whoopStatus`. `connecting` = fuente elegida + `lastUpdated===null` + `syncAttempted===false` + sin error. Se rinde por evidencia: apenas el sync vuelve (ok/no_data/failed), sale de connecting. **NO hay umbral de tiempo** — comentado en el código que no se agregue uno "por las dudas"; un sync colgado es un timeout de request en la capa de red, no un grace de UI.
- **Resets:** `syncAttempted` se resetea en cambio de fuente (no hereda "ya intenté"); `connecting` requiere source≠null así que no sobrevive a una desconexión.
- **Los cuatro copys:** HOY banner azul neutro "Conectando con tu wearable…"; selector "Conectando…"; onboarding al volver del auth (el selector ya lo muestra); pantalla final "✓ Conectado / Tus datos pueden tardar unos minutos en aparecer". ConfigScreen trata `connecting` como `loading` (superficie secundaria, evita el "Reconectar" alarmante del else-branch Android).
- **Caso 3 (ciclo Whoop activo sin cerrar) NO se tocó:** un ciclo activo trae `kcalBurned` → `connected`; `no_data` solo cuando no hay ningún ciclo/score.
- **Cobertura:** web/iOS/Android; aplica a Whoop y Apple/HC.

### Copy de no_data específico para Whoop (HOY + Configuración)
- El copy de `no_data` estaba redactado para Apple/HC ("no está enviando datos a Salud/Health Connect… Huawei…") y se mostraba mal en Whoop por la mañana (ciclo `PENDING_SCORE`, aún sin puntuar — estado NORMAL, no un problema de permisos).
- **Fix:** condicional por source. Whoop → "Whoop aún no procesó tu ciclo de hoy. Tus calorías aparecen cuando termine de calcularlo, normalmente en la mañana." (neutro, sin link "Cómo solucionarlo"). Apple/HC conservan el copy de permisos. Aplicado en `HoyScreen.tsx` y en ambas ramas (iOS/Android) de `ConfigScreen.tsx`.
- **Cobertura:** web/iOS/Android.

### Scroll de Config — falla en el primer toque
- **Causa:** `useKeyboardHeight` usa `keyboardDidShow` en Android (dispara tras la animación, con el layout del ScrollView aún moviéndose por adjustResize) → `measureInWindow` medía una posición por cambiar; el scroll quedaba corto la PRIMERA vez (la segunda, layout ya estable).
- **Fix:** `maybeScrollActiveIntoView` difiere la medición un frame (`requestAnimationFrame`) para leer el layout asentado. Espera de layout-pass, NO umbral de tiempo. `KEYBOARD_SCROLL_MARGIN_DP=24` sin cambio.
- **Cobertura:** Android el síntoma; el rAF es cross-platform y no rompe iOS/web.

### Botón del paywall migrado a Touchable
- "Activar en crescen.app" (`App.tsx`, Android/web) era un `TouchableOpacity activeOpacity={0.85}` que quedó fuera de la migración de los 117 → migrado a `Touchable` (press 0.6). Import de Touchable agregado a App.tsx.
- **Cobertura:** Android/web (en iOS el paywall es IAP).

### Teclado del Coach en Android — altura real en vez de keyboardVerticalOffset
- **Causa:** `keyboardVerticalOffset` no hace nada con `behavior='height'` en Android (verificado: el 8 no tuvo efecto).
- **Fix:** Android usa KAV inerte (`behavior=undefined`) y levanta el input row con `paddingBottom: kbHeight + 12` usando la altura REAL del teclado (`useKeyboardHeight`) — mismo patrón que RegistrarSheet/Config. iOS intacto (`behavior='padding'` + offset 100, nunca falló).
- **Cobertura:** Android el fix; iOS sin tocar.

### Pendiente
- **Etapa 2 de Touchable en App.tsx:** ~15 `TouchableOpacity` de la pantalla Auth (login/registro/reset/OTP/social) + el `TabButton` legacy (parece no usarse, la app usa BottomNav). **Diferida a propósito** por ser la puerta de entrada de la app — migrar ~15 de golpe es difícil de revisar; hacerlo en una pasada revisable aparte.
- **Copy de no_data para Whoop en Coach** (`CoachScreen` contexto IA): no revisado esta ronda.

### Archivos modificados
- `src/screens/ProgresoScreen.tsx` (merge día en curso no destructivo)
- `src/hooks/useWearableMetrics.ts` (estado `connecting` + `syncAttempted` + reset en cambio de fuente)
- `src/screens/HoyScreen.tsx` (banner conectando + guard + copy no_data Whoop + exclusión del hero)
- `src/screens/SourcePickerScreen.tsx` (badge "Conectando…")
- `src/components/ScreenOnboarding.tsx` (pantalla final "Conectado + puede tardar")
- `src/screens/ConfigScreen.tsx` (connecting→loading + copy no_data Whoop + scroll rAF)
- `App.tsx` (paywall → Touchable + import)
- `src/screens/CoachScreen.tsx` (teclado Android con kbHeight real)
- `app.json` (buildNumber 117, versionCode 63)

### Verificación
- `tsc --noEmit`: exit 0. `jest src/__tests__`: 212/212 (11 suites). No commiteado.

---

## Sesión 2026-09-09 (siete fixes probando el 115/61 en Android → build 116/62)

Siete hallazgos probando el 115 en Android. Varios aplican también a iOS/web; cobertura declarada por punto. Builds bumpeados a iOS 116 / Android 62, sin compilar todavía.

### 1. Banner fantasma "Sin wearable conectado" en HOY al volver de una app externa
- **Síntoma:** volver del navegador (tras tocar Suscripción → MercadoPago) mostraba el banner rojo "Sin wearable conectado." mientras Config decía "Whoop · Conectado" y el gasto real seguía en pantalla. Se arreglaba solo al cerrar y reabrir la app. Verificado en DB: `active_provider='whoop'`, tokens presentes, nada roto.
- **Causa:** el efecto derivador de `App.tsx` (deriva `source` de `profile.activeProvider`, DB autoritativa) forzaba `source=null` durante la ventana en que el perfil se recargaba al volver a foreground — con datos vivos aún en memoria (`metrics.kcalBurned` vive en otro hook y no se limpia). Tercer desfase entre pantallas por leer fuentes distintas.
- **Fix (dos partes):**
  1. **Guard:** nuevo `profileLoading` en `useAppStorage` (true al cargar/reintentar, false al resolver éxito o no-rows). El efecto de `App.tsx` hace `if (profileLoading) return` antes de tocar `source` (y `profileLoading` en las deps). No limpia `source` mientras el perfil no está asentado.
  2. **Revalidación en foreground:** el SELECT de foreground de `useAppStorage` ahora incluye `active_provider, wearable_model` y los refleja en el perfil → `source` se recupera al volver de una app externa sin reinicio en frío.
- **Cobertura:** web/iOS/Android (en iOS el usuario también sale/vuelve por IAP).

### 2. Sesión perdida al volver atrás desde MercadoPago (/suscripcion)
- **Síntoma:** abrir /suscripcion, elegir plan, ir a MercadoPago, botón atrás → volvía a /suscripcion mostrando "Abre esto desde la app", falso (el usuario SÍ vino del botón de plan).
- **Causa:** el cliente supabase-js de /suscripcion tenía `persistSession: false`. El magic link es de un solo uso; al volver atrás el navegador recarga /suscripcion sin hash (o con token gastado) → `getSession()` null → pantalla de error.
- **Fix:** `persistSession: true` (el SDK guarda la sesión en localStorage tras consumir el hash → sobrevive al back). `detectSessionInUrl: true` limpia el token de la URL tras leerlo (no queda expuesto — se descartó la opción de dejarlo en la URL). Copy de la pantalla sin sesión cambiado: ya no acusa al usuario ("Este enlace expiró · vuelve a la app y toca tu plan de nuevo").
- **Cobertura:** solo web (`/suscripcion`), cualquier navegador. iOS no pasa por acá (IAP nativo).

### 3. PrimaryButton sin feedback perceptible
- `pressed` opacity `0.85 → 0.6` (coherente con el resto de botones vía Touchable). `disabled` (0.5) queda por debajo de 0.6.
- **Cobertura:** mismo componente, web/iOS/Android.

### 4. Coach: input pegado al teclado (Android)
- `keyboardVerticalOffset` Android `0 → 8` (behavior='height'). iOS **sin tocar** (100, nunca falló). **NO MEDIDO / criterio de diseño**, como el margen de scroll de Config.
- **Cobertura:** Android. iOS intacto.

### 5. Configuración: el teclado seguía tapando el editor de "objetivo nutricional"
- **El editor que fallaba era `PillEdit`** (todos los campos de objetivo nutricional). `DataRow` (peso/altura/edad) ya andaba porque su `fieldRef` está en un View siempre montado.
- **Causa:** el `fieldRef` de PillEdit estaba en el View que solo existe en modo edición → en el press (`registerActiveField`), ese View aún no está montado, `measureInWindow` medía `null` y no scrolleaba.
- **Fix:** PillEdit envuelto en un View siempre montado (`alignSelf: 'flex-end'`) que envuelve **solo la pill** (no filas vecinas → no mide de más). El ref ya es medible en el press.
- **Aclaración (corrige la descripción del backlog):** `RangeRow`/`ProtRow`/`CarbGoalRow`/`MacroRangeRow` — los "cuatro editores" que mencionaba el comentario viejo — son **código muerto, no se renderizan en ningún lado**. No se tocaron. Se corrigió el comentario que los listaba como si fueran live. Candidatos a borrar en una limpieza futura.
- **Cobertura:** timing de ref, cross-platform. En iOS el KAV quedó inerte por la opción conservadora → depende exclusivamente de este scroll. Fix para web/iOS/Android.

### 6. Escáner: acción inferior tapada por la barra de navegación
- El botón "¿No lo lee? Ingresar código" (`BarcodeScannerView`) quedaba bajo la barra de nav de Android. La pantalla no usaba insets (root `View`, header con `paddingTop: 60` hardcodeado).
- **Fix:** el botón ahora va dentro de `<SafeAreaView edges={['bottom']}>` — inset real, sin número inventado (se descartó padding manual).
- **Cobertura:** Android (3 modos de nav) e iOS (home indicator). Web no aplica.

### 7. Caché de la página web mostraba textos viejos tras deploy
- `deploy.ps1` generaba `_redirects` pero no `_headers` → Cloudflare Pages servía HTML con caché permisiva.
- **Fix:** nuevo `web/_headers` (`no-cache` en HTML y rutas sin sufijo; `immutable` un año en `/expo/*` y `/assets/*` que llevan hash en el nombre) + copia en `deploy.ps1`.
- **Nota sobre copias ya cacheadas:** el header NO invalida retroactivamente. Un dispositivo con la versión vieja la sigue sirviendo hasta que su entrada caduque/revalide (próxima visita al quedar stale, o hard-refresh). Desde el primer fetch que devuelve estos headers, esa respuesta ya viaja con `no-cache` y el problema deja de repetirse. Documentado en el propio `_headers`.
- **Cobertura:** solo web/deploy.

### Archivos modificados
- `src/hooks/useAppStorage.tsx` (profileLoading + active_provider/wearable_model en foreground refresh)
- `App.tsx` (guard profileLoading en el efecto derivador de source)
- `web/suscripcion.html` (persistSession true + detectSessionInUrl + copy nosession)
- `src/ui/PrimaryButton.tsx` (0.85 → 0.6)
- `src/screens/CoachScreen.tsx` (offset Android 0 → 8)
- `src/screens/ConfigScreen.tsx` (fix PillEdit ref + comentario corregido)
- `src/screens/BarcodeScannerView.tsx` (SafeAreaView en botón inferior)
- `web/_headers` (nuevo) + `scripts/deploy.ps1` (copia _headers)
- `app.json` (buildNumber 116, versionCode 62)

### Verificación
- `tsc --noEmit`: exit 0. `jest src/__tests__`: 212/212 (11 suites). No commiteado.

---

## Sesión 2026-09-09 (pago fuera de /app, UX y observabilidad → build 115/61)

Builds bumpeados a iOS 115 / Android 61, sin compilar todavía.

### Pago Android/web ya no pasa por /app — página mínima /suscripcion
- **Problema:** el flujo de pago montaba la SPA en `/app`, que rotaba el par único de tokens de Whoop → el usuario quedaba "Desconectado" tras pagar.
- **Fix:** página web mínima `/suscripcion` (no monta la SPA, no toca tokens Whoop). Los precios los lee del endpoint público `list-plans`, cuya **fuente única** es `supabase/functions/_shared/plans.ts` (el mismo módulo que importa `checkout`). Así el precio mostrado == el precio cobrado; `/suscripcion` y `checkout` no pueden divergir.
- **Deuda que queda:** landing (`web/mibalance.html`) y paywall SPA (`App.tsx`) siguen con precios hardcodeados aparte de `_shared/plans.ts`. iOS IAP usa precios de App Store Connect (correcto que sea aparte).

### Selector de fuente — antigüedad de datos desde el estado del hook
- `SourcePicker` deriva `lastDataAgeHours` de `lastUpdated` (observable, del estado del hook), con SecureStore como fallback de arranque en frío. Resuelve el "Vinculado" fantasma de Whoop sin depender de estado stale.

### Feedback visual al tocar botones — wrapper Touchable
- Componente `src/ui/Touchable.tsx`: press opacity 0.6 (override `pressedOpacity`), hover web 0.85, cursor pointer web; disabled corta feedback.
- Aplicado a **117 botones en 9 archivos** (src/ui + HoyScreen, RegistrarSheet, ProgresoScreen, CoachScreen, ConfigScreen y resto). No se migró PrimaryButton (feedback propio) ni scrims/contenedores.
- **NO MEDIDO / criterio de diseño:** el opacity 0.6 del press no está validado en dispositivo — es criterio de diseño (un 15% en un ícono de 20px no se ve).

### Teclado tapando campos en Configuración — scroll al campo enfocado
- Scroll-to-focus vía Context local + `measureInWindow` + `useKeyboardHeight`, reacciona a la transición de kbHeight 0→visible (no a cambios de altura, evita re-scroll al abrir predictivo). Fallback silencioso si un editor queda fuera del provider (no crashea). Cubre iOS y Android por igual (no depende del KAV).
- **NO MEDIDO / criterio de diseño:** margen `KEYBOARD_SCROLL_MARGIN_DP = 24` sobre el borde del teclado — número de diseño, no medido.

### Observabilidad de errores
- **Quitado** el `captureMessage('Sentry init OK')` de arranque (`sentry.ts`): era un evento por sesión que enterraría lo que importa con usuarios reales.
- **captureError** agregado a los try/catch que solo mostraban UI y no reportaban: ConfigScreen (feedback + Alert al usuario porque el mensaje se perdía, export de datos, vincular nutri), CoachScreen (`ai_coach`), RegistrarSheet (`ai_estimate`), HealthPartialScreen (`health_revalidate`), y los de Nutri (NutriPatientDetail load/save, NutriCheckoutScreen trial/checkout, InviteCodeModal generate — bajo rol apagado, agregados por consistencia).
- **Filtro de ruido:** helper `src/lib/isNetworkError.ts` — los catch de IA/Coach/checkout/invite reportan SOLO si NO es error de red, para no floodear Sentry con "sin señal". Niveles: `warning` recuperable, `error` bloqueante de acción crítica.
- **Breadcrumbs de apertura de Modal** (`ui.modal`): para saber cuál fue el último modal antes de un pico de sesiones anormales (freeze). `BottomSheetModal` emite en la transición visible false→true con prop `name` (9 modales de Config nombrados); RegistrarSheet, LabelEntrySheet e InviteCodeModal (Modales raw) emiten por effect propio. NO se construyó watchdog de freeze: un watchdog JS no vería un freeze donde el hilo JS late bien; se apoya en Release Health de Sentry.

### Pendiente
- **renderCountRef diagnóstico en `NutriPatientDetail.tsx`**: emite un breadcrumb `nutri-hooks` por CADA render. Cuando se reactive el rol nutri (`NUTRI_ROLE_ENABLED`), enterraría los breadcrumbs nuevos (incluidos los `ui.modal`). Quitarlo antes de reactivar el rol.

---

## Sesión 2026-09-08 (fixes probando el 111 → build 112/58)

Ronda de bugs y ajustes de UX encontrados probando el build 111 en dispositivo. Builds bumpeados a iOS 112 / Android 58, sin compilar todavía.

### Freeze de iOS al registrar comida desde ingreso manual / etiqueta
- **Síntoma:** al registrar un alimento por ingreso manual (o label desde escáner) la app se congelaba al volver a HOY; requería matar y reabrir. No reproducible siempre.
- **Causa:** en los `onSave` de manual/label (`RegistrarSheet.tsx`), se llamaba a `addItem` (async, con `await NetInfo.fetch()`) SIN await y en paralelo se cerraba el sheet interno (`setManualEntryOpen(false)`/`setLabelSheetVisible(false)`). Resultado: dos transiciones de Modal UIKit anidadas dismisseándose con solape temporal → `UITransitionView` residual capturando toques = freeze. Probabilístico según latencia de red (el `await` variaba el timing). Específico de iOS (Android usa Dialog distinto; web es overlay DOM).
- **El patrón correcto YA existía** en `handleBarcodeRegister` (escáner con producto encontrado), con el comentario "Close FIRST — prevents Modal dismiss race condition on iOS". Los caminos manual/label habían quedado atrás con el patrón viejo.
- **Fix:** los dos `onSave` replican `handleBarcodeRegister`: chequeo NetInfo AL INICIO (sin red → toast + no cierra, conservando lo tipeado; el await solo bloquea el camino de fallo, donde no se cierra ningún Modal); en éxito, `onAddFood` directo + un único `handleClose()` (que ya resetea la visibilidad del sheet interno) + persistencia a user_foods post-cierre en `.catch`. Sanitización extraída a helper puro `sanitizeMacros.ts` (con tests). Comentario "Close FIRST" agregado en ambos `onSave` para que nadie vuelva a encadenar cierres.
- **Confirmado bajo riesgo:** camino IA (un solo Modal) y escáner-producto-encontrado (ProductFoundCard NO es Modal separado, se renderiza dentro del `<Modal>` del RegistrarSheet).
- **Archivos:** `src/screens/RegistrarSheet.tsx`, `src/utils/sanitizeMacros.ts` (nuevo), `src/__tests__/sanitizeMacros.test.ts` (nuevo).

### Desglose de Progreso (Mensual) — tres correcciones
- **Calorías con zonas absolutas:** el desglose de calorías usaba las categorías de macros ("en objetivo/por encima/bajo/muy bajo"). Ahora muestra las zonas reales del clasificador (Déficit / Mantención / Superávit / Déficit agresivo) con una nota al pie "tu objetivo: X". El % sigue midiendo adherencia al goal (in_goal/denom) — es un dato distinto y se lee distinto. `classifyCalZone` nuevo en `dayBreakdown.ts` expone la zona absoluta SIN tocar el cálculo del %.
- **Cuatro colores:** "por encima" y "bajo" compartían `warn` (naranja). Ahora `above=burn` (#FF6B35, exceso), `below=warn` (ámbar), `criticalLow=alert` (rojo). Aplica a calorías y carbos. "Déficit agresivo" queda en rojo (`alert`), el único rojo, reflejando su carga distinta (es lo que la app avisa en HOY). Token `burn` agregado al theme nuevo (`src/theme/colors.ts`).
- **Fusión en proteína:** "en objetivo" y "por encima" eran dos categorías pero en proteína `above` cuenta como cumplido. Fusionadas en una sola "en objetivo" (barra + texto) cuando `aboveIsCompliant`. En carbos NO se fusiona (ahí `above` invalida).
- **Archivos:** `src/domain/progreso/dayBreakdown.ts`, `src/screens/ProgresoScreen.tsx`, `src/theme/colors.ts`, `src/__tests__/dayBreakdown.test.ts`.

### Rediseño del tab Histórico — una tarjeta por mes
- Antes: cada mes mostraba tres `MonthCard` con su propio acordeón + drill-down por semana. Demasiado detalle para "meses cerrados de un vistazo".
- Ahora: un desplegable por mes (nivel del NOMBRE del mes). Al desplegar, UNA sola tarjeta con una fila por métrica (Calorías/Proteína/Carbos): barra simple 3-way + % + conteo. Sin drill-down, sin `FineBreakdownView` (ese detalle vive solo en Mensual).
- **% unificado (requisito):** Histórico y Mensual usan la misma fuente (`computeMonthStats` + los mismos clasificadores) → el mismo mes nunca muestra dos números distintos. Test de invariante agregado que rompe si alguien bifurca la fuente.
- "mes parcial" en el header colapsado (visible antes de desplegar). `histExpanded` y helpers de drill-down del Histórico eliminados (verificado que Mensual no los usaba).
- **Archivos:** `src/screens/ProgresoScreen.tsx` (nuevo `HistoryMonthCard`), `src/__tests__/progresoDenom.test.ts`.

### Unidad g/ml coherente en el sheet de etiqueta
- El toggle g/ml (junto a "¿cuánto comiste?") funcionaba, pero el control de arriba ("BASE DE LOS VALORES → Por 100g") no reaccionaba: leía la prop estática `nutritionBase` en vez del estado `unit`. Dos fuentes desconectadas.
- **Fix:** el control lee `unit` (`Por 100{unit}`) — fuente única. "Tamaño de la porción (g)" también sigue `unit`. Los macros (proteína/carbo/grasa) quedan en "g" SIEMPRE (son gramos de macronutriente aunque el alimento sea líquido) con comentario explicándolo. Sugerencia de autocomplete: quitada la base "/ 100g" (podía ser falsa para un alimento guardado en ml), dejado "g prot". Limpiado un `useState` con ternario de ramas iguales.
- **Archivo:** `src/screens/LabelEntrySheet.tsx`.

### Paywall B2C — badge "Recomendado" + línea de plan anterior
- El resaltado rojo de la tarjeta Pro+Coach parecía indicar selección o plan actual, pero no hay selección (compra directa por botón). Se agregó badge "RECOMENDADO" y se bajó la intensidad del rojo (fondo → bgCard, borde más tenue): el badge explica el acento, ya no se lee como estado. "Recomendado" y no "Más popular" (falso con pocos usuarios).
- **Línea de plan anterior:** el paywall no mostraba qué plan tenía el usuario. Se agregó una línea de contexto arriba (sin fetch, datos ya en `sub`): "Tu plan anterior: X · venció el <fecha>" (suscripción vencida), variantes para nutri-desvinculado y preview de trial. En **trial vencido se OMITE a propósito** (ahí `sub.plan='coach'` es default del trial, no un plan pagado — afirmarlo sería mentir; comentario en el código).
- Aplica a iOS, web y Android (la línea; el badge/tarjetas solo iOS+web, Android no tiene tarjetas).
- **Archivo:** `App.tsx`.

### Verificación de la ronda
- `tsc --noEmit` exit 0 en cada cambio. Suite unitaria: 212 tests (agregados: sanitizeMacros 7, zonas absolutas de calorías, invariante % Histórico==Mensual 3). Las 4 suites e2e de Playwright fallan bajo Jest por config preexistente (no relacionado).
- No commiteado. Migraciones/deploys/rotación de tokens siguen pendientes del usuario (ver rondas anteriores).

## Sesión 2026-09-08 (ronda 3 — Android + onboarding Whoop → build 114/60)

Tercera tanda, mayormente encontrada probando en Android con cuenta nueva. Builds bumpeados a iOS 114 / Android 60, sin compilar.

### Onboarding no persistía la fuente al conectar Whoop (bug de raíz)
- **Síntoma:** cuenta nueva conecta Whoop, el sync funciona (fila en `wearable_daily_metrics` con provider='whoop', kcal reales), pero el dashboard muestra banner rojo "Sin wearable conectado", la pantalla de éxito dice "Wearable: No conectado", y Config dice "Whoop · Conectado". Cuatro pantallas, tres estados. **No se autocorregía ni cerrando sesión ni reabriendo** — verificado en dispositivo y en la base: `profiles.active_provider=NULL` y `wearable_model=NULL`.
- **Causa:** el único código que escribe `active_provider='whoop'` está en efectos de `App.tsx` gateados por `if (profile)` (o en el selector). En el onboarding `profile` es `null` (aún no existe), así que ese `saveProfile` NO corre. Y `completeOnboarding` (el que sí corre al terminar) NO incluía `active_provider` en su payload, y recibía `wearableModel=''` para Whoop (nunca se setea en ese flujo). Como el derive-effect trata la DB como autoritativa, cada arranque releía NULL → `source=null` → banner rojo permanente.
- **Fix (opción a, general — no Whoop-only):** `completeOnboarding` ahora persiste `active_provider` y `wearable_model` desde `prof`. El `onComplete` de App.tsx resuelve el provider del flujo real: Whoop por evidencia de tokens (`appWhoopStatus==='connected'`), Apple/HC por el brand + plataforma, null si no hay wearable. Cuando se reactiven Apple/HC quedan cubiertos sin caso especial.
- **Pantalla de éxito:** verificado que NO se resolvía sola — lee el estado local `wearableModel` del onboarding, no la DB, y el flujo Whoop nunca lo seteaba. Agregado `setWearableModel('Whoop')` en `onWhoopConnected`.
- **Usuarios ya afectados:** el fix cubre a los nuevos; los que pasaron por el onboarding roto siguen con NULL (el guard anti-sobrescritura no los toca). Decisión: NO autoreparar (reintroduciría escritura automática de active_provider que el diseño evita); backfill SQL puntual en su lugar. Query: `update profiles set active_provider='whoop', wearable_model='Whoop' where whoop_tokens_enc is not null and active_provider is null;`. **Pendiente correrlo (usuario).**
- **Archivos:** `src/hooks/useAppStorage.tsx`, `App.tsx`, `src/components/ScreenOnboarding.tsx`.

### Login social movido arriba + errores en español
- El login social (Google/Apple) estaba debajo del formulario, fuera del condicional de las pestañas, y creaba cuenta estando en "Iniciar sesión" (OAuth es unificado: crea o inicia según exista). Decisión de producto: se acepta que el social es unificado; se arregla que la UI no sugiera una distinción que el social no hace.
- Social movido ARRIBA, antes de las pestañas, con divisor "o con tu email". Las pestañas quedan claramente gobernando solo el email/password. Botones sin cambio de texto (ya neutros). Apple sigue oculto en Android.
- Errores del social centralizados en un helper `socialErrorMessage` (useAuth) que mapea a español en el tono del email/password (red → "Sin conexión..."; otros → "No pudimos conectar con Google/Apple..."). Antes se mostraban crudos en inglés.
- **Archivos:** `App.tsx`, `src/hooks/useAuth.tsx`.

### Progreso: estado crítico como línea de aviso (arregla el salto a dos líneas)
- La leyenda de calorías con 4 categorías + puntos no entraba en una línea en 280dp (carbos también saltaba). El estado crítico (déficit agresivo / muy bajo — mismo umbral, ya marcado rojo en HOY) salió de la leyenda a una línea aparte con ⚠, mostrada solo si su conteo > 0. Leyenda queda con 3 ítems → entra en una línea. Copy: calorías "N día(s) en déficit agresivo"; macros "N día(s) muy por debajo de proteína/carbohidratos". "en objetivo" → "objetivo". El % no cambia. Componente compartido → aplica a las 3 métricas y los 2 tabs.
- **Archivo:** `src/screens/ProgresoScreen.tsx`.

### Fix teclado Android (hook useKeyboardHeight)
- En Android el teclado tapaba los campos (behavior undefined en el KAV no hace nada; adjustResize no aplica dentro de Modales RN). iOS funcionaba y quedó IDÉNTICO (verificado por grep: ninguna rama iOS cambió).
- Hook `useKeyboardHeight` extraído de RegistrarSheet (única pantalla que andaba bien en Android). RegistrarSheet NO migrado (comentario apuntando al hook).
- **Modal (LabelEntrySheet):** spacer = altura del teclado solo Android (aditivo, iOS mantiene su KAV 'padding').
- **Pantallas normales:** las que tenían KAV (CoachScreen, Auth) → Android `undefined→'height'`. Las que no (Onboarding profile, ComposiciónTab, ConfigScreen) → KAV nuevo con `ios?undefined:'height'` (inerte en iOS, activo en Android — opción conservadora, iOS sin cambio este ciclo).
- **NO VERIFICADO EN DISPOSITIVO:** el `keyboardVerticalOffset` de CoachScreen en Android quedó en **0** (iOS sigue en 100). Es el valor razonado por defecto (con 'height' no hay header dentro del KAV que descontar), pero si la BottomNav/SafeArea deja hueco o sobre-empuja, ajustar con la medición real en vez de adivinar. Anotado en el código.
- **Fuera de este ciclo:** NutriPatientDetail e InviteCodeModal (rol nutri apagado por NUTRI_ROLE_ENABLED). No se tocó `windowSoftInputMode`/expo-build-properties (habría exigido recompilar; el fix es solo JS).
- **Archivos:** `src/hooks/useKeyboardHeight.ts` (nuevo), `LabelEntrySheet.tsx`, `CoachScreen.tsx`, `ScreenOnboarding.tsx`, `ProgresoScreen.tsx`, `ConfigScreen.tsx`, `App.tsx`, `RegistrarSheet.tsx` (comentario).

### Verificación de la ronda
- `tsc --noEmit` exit 0 en cada cambio. Suite unitaria: 212 tests, todos verdes (incluida la invariante % Histórico==Mensual). Cobertura web/iOS/Android declarada por pantalla.
- Pendiente del usuario: backfill SQL de active_provider para cuentas ya afectadas; verificar el offset de teclado de CoachScreen en Android real.
- No commiteado.

## Sesión 2026-09-08 (ronda 2 — pulido UX → build 113/59)

Segunda tanda de ajustes de UX sobre el 112. Builds bumpeados a iOS 113 / Android 59, sin compilar.

### Toggle g/ml movido a la fila del label "BASE DE LOS VALORES"
- El toggle g/ml estaba abajo, junto a "¿cuánto comiste?", pero el usuario llena el formulario de arriba a abajo: cuando llegaba al toggle ya había pasado por "Por 100g" y por los macros. La unidad debe decidirse ANTES de los campos que afecta.
- **Fix:** el toggle se movió a la misma fila del label "BASE DE LOS VALORES" (label izquierda `flexShrink:1`, toggle derecha `flexShrink:0` → si aprieta en 280dp, el label envuelve, no clipea el toggle). El toggle de abajo se eliminó; "¿cuánto comiste?" muestra la unidad como sufijo reactivo. Descartadas: bloque "UNIDAD" propio (suma altura) y segmentado unificado de 3 "Por 100g/Por 100ml/Por porción" (deja "porción + ml" sin expresar — lata de 350 ml). El sufijo reactivo comunica que la unidad aplica a todo el formulario sin copy nuevo.
- **Archivo:** `src/screens/LabelEntrySheet.tsx`.

### Histórico unificado al formato de Mensual
- Reemplazada la barra simple de 3 tramos del Histórico por el MISMO formato de Mensual: % grande + "N de M días" + `FineBreakdownView` (barra fina de 4 zonas + leyenda), reusando el componente. Así no hay que reaprender la lectura al cambiar de pestaña.
- **Invariante preservado:** % y conteo vienen de `computeMonthStats` (misma fuente que Mensual), NO del `pct` interno del fine breakdown. Test `Histórico % equals Mensual %` sigue verde. Se mantiene el desplegable por mes y "mes parcial" en el header.
- **Archivo:** `src/screens/ProgresoScreen.tsx`.

### Nota "tu objetivo: X" quitada de los dos tabs
- La nota al pie del desglose de calorías ("tu objetivo: Déficit") se quitó — el usuario sabe su propio objetivo. Al ser el mismo `FineBreakdownView`, desaparece en Mensual e Histórico a la vez. Import de `ZONE_LABELS` removido (quedó sin uso).

### Leyenda con punto de color (conecta etiqueta ↔ tramo de barra)
- La barra tenía 4 colores y el texto 4 etiquetas, pero nada los conectaba (había que deducir por orden). Nuevo `BreakdownBarAndLegend`: cada etiqueta lleva un punto (`●`) del color EXACTO de su tramo. El punto va también en "gasto parcial" y "sin registro" (con su color tenue), para que sean categorías del mismo desglose y no excepciones visuales. Se descartó colorear el texto (ámbar/naranja en 12px sobre fondo oscuro se lee mal). Aplica a las 3 métricas y los 2 tabs (mismo componente).
- **Archivo:** `src/screens/ProgresoScreen.tsx`.

### Backlog diagnosticado (no corregido) — descripciones corregidas
- **Heartbeat:** NO es "descontar tiempo" (el descuento del nivel de alerta funciona). Lo que se infla es `minutes_since_last_success` reportado a Sentry (~480 min tras una noche). Solo ruido de telemetría, impacto nulo en usuario. No se corrige.
- **decisionBranch='none':** el copy no es genérico, FALTA. Usuario con Health Connect conectado y sin datos de gasto ve la misma pantalla que quien no conectó nada (`HoyScreen.tsx:136` solo maneja `partial_*`). Solo Android/HC → deshabilitado por `NON_WHOOP_SOURCES_ENABLED`. Anotado junto al flag para agregarlo al reactivar. Detalle en `session_log.md`.

### Verificación de la ronda
- `tsc --noEmit` exit 0 en cada cambio. Suite unitaria: 212 tests, todos verdes (incluida la invariante % Histórico==Mensual). Cobertura web/iOS/Android (render puro).
- No commiteado.

## Sesión 2026-09-07 (build 111/57 — pre-lanzamiento)

### DECISIÓN DE PRODUCTO: lanzamiento solo con Whoop
- Se sale a buscar usuarios **solo con Whoop** (la conexión que funciona bien). Apple Salud y Health Connect quedan **visibles pero deshabilitadas con "Pronto"** en el selector.
- Gobernado por el flag `NON_WHOOP_SOURCES_ENABLED` (`src/config/featureFlags.ts`, hoy `false`). Controla: opciones del `SourcePickerScreen`, título/subtítulo, nota de compatibilidad, banner HC-no-instalado, y el texto de "conectar wearable" en ConfigScreen.
- **No toca `active_provider`** (la columna sigue aceptando los tres). Es disponibilidad de producto, reversible con un booleano.
- **⚠ La landing NO está gobernada por el flag** (es HTML estático). Al reactivar hay que revertir a mano el copy "Whoop hoy, el resto muy pronto": `web/mibalance.html` (hero ~L444, FAQ ~L912) y `web/ayuda.html` (~L188, ~L217). La lista exacta está en el comentario junto a `NON_WHOOP_SOURCES_ENABLED`.
- El camino "sin wearable" (onboarding skip + balance suprimido en HOY) es el destino de quien llegue sin Whoop; verificado que funciona.

### Renovaciones de Apple IAP (bug resuelto)
- **Causa raíz**: bundle ID hardcodeado mal (`app.crescen` vs el real `app.crescen.ios`). Fix con env `APPLE_BUNDLE_ID` obligatorio, sin fallback.
- **Notificación = solo disparador**: el status/expiry se toman de una consulta **autenticada** a la App Store Server API (cliente WebCrypto en `_shared/appleServerApi.ts`), no del payload JWS sin verificar → un payload falso no escribe nada.
- Tabla `iap_notification_log` (RLS solo service_role) con outcomes distintos (processed / rejected_jws / rejected_bundle / apple_not_found / etc.). Herramienta `iap-reconstruct` (admin, `ADMIN_TOOL_SECRET`).
- **Red de seguridad** (`iap-revalidate-mine`, CON verify_jwt): `useSubscription` revalida contra Apple antes de bloquear a un usuario IAP; estado `'revalidating'`, invalidación foreground ≥5min + checkout. Lógica pura en `src/domain/subscription/revalidationDecision.ts` con tests.

### Recuperación de tokens Whoop entre dispositivos
- Whoop rota+invalida el refresh token en cada refresh (single-use). Con un solo par por usuario, dos dispositivos se desconectaban mutuamente.
- Fix cliente (sin cambiar storage): lock optimista `profiles.whoop_token_rotating_at` (migración `migration_whoop_token_lock.sql`), backoff para adoptar el token del otro dispositivo, recuperación tras 400 releyendo la DB. Todo en `useWhoopAuth.ts`, liberación del lock en `finally`.

### Exportación de datos (JSON desde Configuración)
- Cierra la promesa de la política de privacidad ("exportar desde Configuración").
- Recolección **cliente-side** con RLS + selects explícitos (nunca `select('*')`, credenciales/IDs de pago excluidos). Manifiesto al inicio (fecha, versión, descripción por sección).
- Entrega por plataforma: web = descarga Blob; iOS/Android = `expo-file-system` + `expo-sharing`. `src/lib/dataExport.ts` + `dataExportShare.ts`/`.web.ts`.

### Tab Histórico en Progreso
- Tercer tab (Semana/Mensual/Histórico). Lista meses con ≥1 día cerrado, excluye el mes en curso, respeta `accountCreated`. Marca "mes parcial" (cobertura incompleta del calendario, hecho verificable, no umbral).
- **Desglose por estado** ampliado: calorías (en objetivo/por encima/bajo/muy bajo, relativo al goal del día + gasto parcial + sin registro), macros (con asimetría proteína/carbo). Lógica pura en `src/domain/progreso/dayBreakdown.ts` con tests.

### Trial anclado a la confirmación de email
- Antes: `created_at`. Ahora: `email_confirmed_at` con fallback a `created_at` (`src/domain/subscription/trialAnchor.ts` + tests).
- Con confirm email activo, un usuario que tardaba en confirmar perdía días de trial. Login social no se afecta (email_confirmed_at ≈ created_at). Los 20 usuarios existentes: 0 afectados (verificado por consulta). Cambio preventivo.
- Dos lugares: `useSubscription.ts` (cliente) y `ai-coach/index.ts` (réplica server-side, Deno no importa de src/).

### Instrumentación Whoop (NO mide nada hasta instalar el build)
- `score_state` del ciclo capturado en `raw_payload`; columnas write-once `first_closed_seen_at` / `first_closed_score_state` / `first_closed_cycle_updated_at` (migración `migration_whoop_first_closed_observation.sql`, consulta `query_whoop_score_timing.sql`).
- Objetivo: medir cuándo Whoop puntúa realmente tras cerrar el ciclo, antes de tocar la ventana `WHOOP_CONSOLIDATION_GRACE_MS` (8h). **Requiere 7-14 días con apertura temprana de la app.** Hasta entonces no hay dato.
- **#56-20 descartado**: Whoop no emite webhook de cycle (solo workout/sleep/recovery), y el gasto vive en cycle.kilojoule. No viable de raíz.

### AUDITORÍA DE SEGURIDAD (dos pasadas)
**Cerrado:**
- **C1**: tokens vivos (`sbp_`, `ghp_`) en `.kiro/mcp.json` versionados en git → rotar + sacar del tracking.
- **C2**: `debug-whoop-cycles` (sin auth, user_id del body, service role) eliminada — desplegada y directorio.
- **A1**: `used_trials` (emails, policies `USING(true)`) — tabla huérfana sin uso, borrada.
- **shared_foods**: UPDATE abierto a cualquier authenticated sobre cualquier fila (podía reescribir macros del catálogo común). Cerrado: escritura solo vía edge function `shared-food-contribute` (service role, valida macros), REVOKE al cliente. Definición versionada en `migration_shared_foods_security.sql` (la tabla se había creado en el dashboard, no estaba en el repo).
- **Dos funciones SECURITY DEFINER** (`close_and_update_patient_ranges`, `handle_new_user`) abiertas a PUBLIC/anon → revocadas; guard de ownership interno + `SET search_path`; migración corregida.
- **Rate limiting real**: era in-memory (Map por isolate, no efectivo). Tabla `rate_limits` + RPC atómica `rate_limit_hit` (fail-open, self-cleaning), helper `_shared/rateLimit.ts`. Límites: ai-coach 15/min, ai-estimate 20/min, ai-classify 10/min (antes sin límite). Migración `migration_rate_limits.sql`.

**Anotado y pospuesto (con motivo):**
- **Cifrado de tokens Whoop** (`crypto.ts`: clave = user.id sin KDF/secreto): NO explotable con RLS correcto. El fix sólido (server-side) mete un punto de falla de red en el hot path del sync de Whoop, la única fuente activa. Esquema versionado v1/v2 con `WHOOP_ENC_SECRET`+PBKDF2 para post-usuarios. No bloqueante.
- **verify_jwt en config.toml**: solo `whoop-token` está declarada; el resto depende del flag al desplegar. Por código todas hacen auth propia. Declararlas en config.toml pendiente de ver el Dashboard.

**Lección de método**: auditar leyendo los `.sql` NO alcanza. Los hallazgos graves (PUBLIC en la función SECURITY DEFINER, las policies de shared_foods) salieron de **consultar la base**, no del repo — hay objetos y grants que solo viven en Supabase.

### Otros de la sesión
- Nombre editable en la card del escáner + fallback a marca cuando la normalización vacía el nombre (fix del guion en `toTitleCase`).
- Toggle "Guardar en mis alimentos" (default on) en escáner/IA/manual.
- Favoritos de item simple guardan cantidad neutra (100 g/ml o 1 porción) en vez de la del primer registro.
- Toggle g/ml en el ingreso manual (default g, prefill desde OFF), propagado a nombre/food_logs/user_foods.
- Scrim en LabelEntrySheet (tap fuera cierra).
- Markdown en el Coach (parser propio).

### Pendientes para próxima sesión
1. Correr migraciones: `migration_shared_foods_security.sql`, `migration_rate_limits.sql`, `migration_whoop_first_closed_observation.sql`, `migration_whoop_token_lock.sql` (si no se corrieron).
2. Deploy edge functions: `shared-food-contribute`, `ai-coach`, `ai-estimate`, `ai-classify` (rate limit), `ai-coach` (trial anchor). Todas `--no-verify-jwt`.
3. Rotar tokens de C1.
4. Compilar build 111/57.
5. Post-instalación: juntar 7-14 días de datos de `score_state` con apertura temprana.

---

## Versión mínima con bloqueo forzado (por tienda) — 2026-09-13

Mecanismo de actualización obligatoria/recomendada controlado desde servidor,
editable sin publicar un build nuevo. Modelo tipo Whoop: si el build instalado
está por debajo del mínimo, la app bloquea con pantalla de actualización.

### Cómo funciona
- Tabla Supabase `app_min_version`, una fila por plataforma (`ios` / `android`).
- El cliente (`src/lib/minVersion.ts`) lee la tabla al **arrancar** y al volver a
  **foreground** (`AppState → active`), y compara el **build instalado** (int
  monotónico: iOS `buildNumber`, Android `versionCode`) contra dos umbrales:
  - `installed < min_build` → **bloqueo duro** (`ForceUpdateScreen`, gate en `App.tsx`
    antes de todos los demás gates).
  - `installed < recommended_build` → **banner recomendado** dismissable
    (`UpdateRecommendedBanner`, en HoyScreen), mostrado **una vez por versión**
    (persiste el `recommended_build` visto en AsyncStorage/localStorage).
- **FAIL-OPEN sin excepciones**: si la tabla es inalcanzable, no hay fila, o falla
  cualquier cosa, se usa `min_build = 0 / recommended_build = 0` → **NUNCA bloquea**.
  Cachea el último valor conocido para no des/bloquear por una caída puntual de red.
- **Web excluida**: `checkMinVersion()` retorna `blocked=false` en `Platform.OS === 'web'`
  (no hay tienda; se actualiza sola al recargar).

### Botón "Actualizar" → tienda correcta
- **Android**: `https://play.google.com/store/apps/details?id=app.crescen.android`
  (Play acepta el package directo — queda seteado en el seed).
- **iOS**: `https://apps.apple.com/app/id{APP_ID}` — el seed trae `{APP_ID}` como
  placeholder. **Reemplazar por el App ID numérico** de App Store Connect
  (App Information → Apple ID). El bundle id `app.crescen.ios` NO sirve para
  deep-link a la ficha. El `store_url` sale de la tabla, así se corrige sin build:
  `update public.app_min_version set store_url = 'https://apps.apple.com/app/id0000000000' where platform = 'ios';`

### ⚠️ REVERSIÓN DE EMERGENCIA — desbloquear a todos
Si publicaste un `min_build` equivocado y dejaste usuarios afuera, corré esto en el
**SQL editor de Supabase**. Desbloquea en el próximo chequeo (arranque/foreground,
o a los 15 min de refresh). **NO requiere publicar un build nuevo.**

```sql
update public.app_min_version set min_build = 0, updated_at = now();
-- opcional, también apagar el banner recomendado:
-- update public.app_min_version set min_build = 0, recommended_build = 0, updated_at = now();
```

### Cómo empujar una actualización
```sql
-- Recomendada (banner, no bloquea):
update public.app_min_version set recommended_build = 119, updated_at = now() where platform = 'ios';
update public.app_min_version set recommended_build = 65,  updated_at = now() where platform = 'android';

-- Obligatoria (bloqueo duro):
update public.app_min_version set min_build = 119, updated_at = now() where platform = 'ios';
update public.app_min_version set min_build = 65,  updated_at = now() where platform = 'android';
```
(El comentario de reversión también está en la cabecera de `scripts/migration_app_min_version.sql`.)

### Seguridad SQL
- RLS activo. `SELECT` público (`anon` + `authenticated`) — info no sensible.
- SIN policies de escritura → `anon`/`authenticated` no pueden escribir. Solo
  `service_role` (bypassa RLS) y `postgres` editan. Mismo criterio que las funciones
  SECURITY DEFINER.

### Archivos
- `src/lib/minVersion.ts` (nuevo) — fetch tabla + cache + fail-open + helper `getInstalledBuild()`.
- `src/screens/ForceUpdateScreen.tsx` (nuevo) — pantalla bloqueante.
- `src/components/UpdateRecommendedBanner.tsx` (nuevo) — banner recomendado, una vez por versión.
- `App.tsx` — gate `if (forceUpdate) return <ForceUpdateScreen/>` antes de `recoveryMode`; effect arranque+foreground.
- `src/screens/HoyScreen.tsx` — render de `<UpdateRecommendedBanner/>`.
- `scripts/migration_app_min_version.sql` (nuevo) — tabla + RLS + grants + seed + docs de reversión. **Correr en SQL editor.**

### Copy
- **Obligatorio (bloqueante):** título "Actualiza para continuar" · cuerpo
  "Esta versión de Crescen ya no es compatible. Instala la última versión para
  seguir usando la app con tus datos al día." · botón "Actualizar".
- **Recomendado (banner):** "Hay una versión nueva de Crescen / Con mejoras y
  correcciones." · acciones "Actualizar" / "Ahora no".
- La columna `message` de la tabla permite overridear el copy del bloqueante sin build.

### Cobertura
- **iOS**: chequea `buildNumber` vs umbrales, link App Store (pendiente App ID real en tabla).
- **Android**: chequea `versionCode`, link Play Store (package directo, ya correcto).
- **Web**: excluida (no bloquea; se actualiza al recargar).

### Pendiente de deploy (lo corre el usuario)
- Correr `scripts/migration_app_min_version.sql` en el SQL editor de Supabase.
- Setear `store_url` de iOS con el App ID numérico real.
- Seed arranca con `min_build = 0` → no bloquea a nadie hasta que se suba a mano.

---

## Ronda 2026-09-13 — build 119/65

Resumen de lo que entró en esta ronda (detalle de cada tema más arriba/abajo en el doc).

### Bloqueo por versión mínima (`app_min_version`)
- Tabla `app_min_version` con **dos niveles**: `min_build` (obligatorio → bloqueo duro
  `ForceUpdateScreen`) y `recommended_build` (banner dismissable, una vez por versión).
- **Editable desde SQL sin publicar build.** **Fail-open** en cualquier fallo (tabla
  inalcanzable, sin fila, sin red) → nunca bloquea. **Web excluida** (se actualiza al recargar).
- **Reversión = `UPDATE ... SET min_build = 0`.** Tarda **hasta 5 minutos** en propagarse por
  la caché/refresh (arranque, foreground, o el refresh periódico). No es instantáneo — tenerlo
  en cuenta ante una emergencia.
- **REGLA OPERATIVA (crítica):** la versión mínima se sube **RECIÉN cuando el build ya está
  disponible en AMBAS tiendas** (App Store + Play), NO cuando se compila ni cuando se sube a
  revisión. Si se sube antes, se bloquea a usuarios hacia una versión que todavía no pueden
  instalar → quedan sin salida. Subir `min_build` es el ÚLTIMO paso de un release, no el primero.
- **App ID de iOS seteado:** `6786128545`. El `store_url` de iOS en la tabla debe ser
  `https://apps.apple.com/app/id6786128545` (abre la ficha directa de Crescen en App Store).
  Android ya usa el package `app.crescen.android`.
- Arranque: se dejó **sin gate bloqueante** (Opción A). El posible parpadeo dura lo que tarda
  una consulta local (cache hit) y solo ocurriría en primer-arranque-sin-cache Y bloqueado a la
  vez — caso marginal. No penalizar todos los arranques por un caso raro (mismo criterio fail-open).

### Hook de auditoría de grants en migraciones
- `.kiro/hooks/sql-migration-grant-audit.kiro.hook` — se dispara al editar/crear
  `scripts/migration_*.sql` o `supabase/migrations/*.sql` y exige **mostrar las líneas de REVOKE**
  (no confirmar "verifiqué") o justificar por qué no aplican.
- Motivo: **tercera vez** que una tabla nueva quedó con INSERT/UPDATE/DELETE para `anon` y
  `authenticated` por el `GRANT ALL` por defecto de Supabase que la migración no revocaba
  (funciones SECURITY DEFINER, `shared_foods`, `app_min_version`). El fallo es de aplicación, no
  de conocimiento → barrera automática en vez de más documentación.
- `conventions.md`: sección "Seguridad SQL" reescrita con TABLAS/VISTAS/FUNCIONES al mismo nivel
  (antes se leía como "solo funciones", lo que indujo el error).
- `migration_app_min_version.sql` corregida con el `REVOKE ALL FROM anon/authenticated` explícito
  (idempotente, no reaparece si se re-corre).

### Copys
- "Preparando tus datos" **sin sujeto** (onboarding + banner HOY + HealthSyncing). No se culpa a
  Whoop ni se dice que la app "prepara" (espera a que Whoop puntúe el ciclo).
- Coach: mensaje **honesto cuando se agota la cuota** de Anthropic (503 con texto claro en vez de
  error crudo); el cliente `CoachScreen` ahora surfacea `data.error` en vez de un genérico.
- `no_data` de Whoop: copy propio (ciclo sin score todavía, tono neutro, sin link "solucionar");
  Apple/HC conservan el copy de permisos.

### Pendiente de verificar EN DISPOSITIVO
- **Bloqueo por versión mínima: NO se pudo probar en el 118** porque el código del mecanismo es
  POSTERIOR a ese build (entró en el 119, sin compilar). Verificar cuando haya un binario 119+:
  subir `min_build` por encima del build instalado → foreground → ver `ForceUpdateScreen` → tocar
  "Actualizar" y confirmar que abre la ficha de Crescen (id6786128545) → bajar `min_build = 0` →
  foreground → confirmar desbloqueo. Probar en iOS y Android por separado (umbral por plataforma).

---

## Ronda 2026-09-14 — build 120/66

### "Sin wearable conectado" con datos reales (race de carga en cuenta nueva)
- **Síntoma:** en la primera hora de una cuenta nueva, el dashboard decía "Sin wearable conectado"
  con datos reales en pantalla.
- **Causa:** `source: null` (en `useHealthKit`) es AMBIGUO entre "todavía cargando de storage" y
  "no hay fuente". `hasWearableData` (HoyScreen) concluía "sin wearable" durante la ventana de
  carga async de `source`/`whoopStatus`.
- **Fix:** flag `sourceLoaded` en `useHealthKit` (distingue cargando de resuelto-a-null),
  `connectionState` se queda en `'loading'` hasta `sourceLoaded` (`useWearableMetrics`), y guarda
  honesta en el copy de HoyScreen: no decir "sin wearable" si `metrics.kcalBurned > 0` (dato
  presente ⇒ conectado). Un usuario sin wearable real (kcalBurned 0) SÍ ve el copy — no se oculta
  el caso legítimo.

### Hooks de datos corriendo con el flag apagado (`useHealthConnectSleep` / `useAppleSleep`)
- Se montaban en cada render de HoyScreen chequeando solo `Platform.OS`, sin mirar
  `NON_WHOOP_SOURCES_ENABLED` ni `source`. Con Whoop + flag apagado, `useHealthConnectSleep`
  consultaba Health Connect igual → 29 `[HC WARN] getSleepMinutes failed` en Sentry.
- **Fix:** ambos hooks reciben `source` y son no-op salvo plataforma correcta + flag encendido +
  `source` coincidente (`health_connect`/`apple`). NO afectaban el estado de conexión (el catch
  solo reportaba y re-lanzaba).

### Onboarding — confirmación de Whoop y pantalla final
- La pantalla "Whoop conectado" dejó de auto-avanzar (se quitó `setTimeout` + listener de
  `AppState`): se queda hasta que el usuario toca "Continuar". Una confirmación que se va sola no
  confirma nada.
- En "¡Todo listo!" se quitó el texto repetido "Tus datos pueden tardar unos minutos en aparecer"
  de la fila Wearable (ya lo dice la pantalla anterior). Fila queda con "✓ Conectado".

### Progreso — estado intermedio durante el cambio de día
- **Síntoma:** al girar el día (marcar fin de sueño en Whoop), Progreso se veía mal por un rato y
  se arreglaba solo. Datos finales correctos (delta cero, 17 días).
- **Fix:** señal `dayInTransition` DERIVADA DE ESTADO OBSERVABLE (no de reloj): `isClosing` OR
  ayer aún abierto (`derived_date < currentDay`) OR hoy sin fila todavía. Banner "Actualizando tu
  día…" manteniendo la data previa visible (no vacía la lista, no pantalla en blanco).
- **Salida por EVIDENCIA, no por umbral de tiempo:** nuevo estado `sweepFailed` en
  `DayClosureProvider` (se limpia al iniciar/al éxito, se prende en el catch). `dayInTransition`
  sale de "actualizando" cuando `sweepFailed` → muestra dato real + aviso "Desliza para reintentar"
  (reusa pull-to-refresh). Si el sweep se colgara sin resolver ni fallar, eso es timeout de la capa
  de red, NO grace en la UI (mismo criterio que `useWearableMetrics`).
- El `catch` del sweep, antes SILENCIOSO, ahora hace `captureError` (`level: warning`,
  `tags.action: sweep_failed`) → un fallo del cierre llega a Sentry.
- **NO se tocó el cierre.** Deuda "Opción B" (materialización del summary del día en curso acoplada
  al sync de Whoop): este fix la hace MENOS necesaria (la demora ya no se ve como error) pero NO la
  elimina — sigue mereciendo su propio ciclo.

### Notas de método (diagnósticos)
- **`NON_WHOOP_SOURCES_ENABLED` gobernaba la UI pero NO los hooks de datos.** Regla general: al
  gatear una fuente con un feature flag, gatear también los HOOKS DE LECTURA, no solo la UI.
- **Diagnóstico DESCARTADO — "ciclo sin puntuar" (PENDING_SCORE) en la ventana matutina:** falso.
  7 días de instrumentación dieron TODOS SCORED, con delay mínimo de 380 min → nunca se abre la app
  con el ciclo sin puntuar. Lo matutino era la ventana de propagación del giro de día, no un ciclo
  sin score.
- **Diagnóstico DESCARTADO — "ping-pong de tokens" entre dos cuentas con el mismo usuario Whoop:**
  Sentry lo desmintió — ausencia total de errores de refresh terminal (`recovery_reason`) en la
  ventana; el único evento era `[SYNC OK] 822kcal`. El token nunca falló. Era race de carga de
  estado, no fallo de token.

### Archivos tocados
- `src/hooks/useHealthKit.ts` (sourceLoaded), `src/hooks/useWearableMetrics.ts` (gate 'loading' por
  sourceLoaded), `src/screens/HoyScreen.tsx` (guarda kcalBurned + paso de source a hooks de sueño),
  `src/hooks/useHealthConnectSleep.ts` + `src/hooks/useAppleSleep.ts` (gate flag+source),
  `src/components/ScreenOnboarding.tsx` (sin auto-avance + copy final),
  `src/providers/DayClosureProvider.tsx` (sweepFailed + captureError en catch),
  `src/screens/ProgresoScreen.tsx` (dayInTransition + banners).
- `.kiro/steering/session_log.md` (hallazgo del flag y los hooks de datos).

---

## Ronda 2026-09-14 (2) — build 121/67 — desconexión a los ~2 min en cuenta nueva

### Síntoma
Cuenta nueva: llega al dashboard CONECTADO con datos → registra comidas (no se ven en Progreso)
→ a los ~2 min se desconecta y aparece "sin wearable conectado" → a los ~2 min más vuelve solo.
Datos finales correctos. Sentry NO mostraba nada nuevo en la ventana.

### Causa raíz (NO era la ventana de carga inicial que arreglamos en la ronda anterior)
El **auto-refresh del JWT de Supabase** emite `TOKEN_REFRESHED` (en sesión nueva puede caer a los
pocos minutos). `useAuth.onAuthStateChange` hace `setUser(session?.user ?? null)` → **nuevo objeto
`user`**. Todos los efectos keyed en `[user]` (el OBJETO, no `user.id`) se re-disparan — incluido el
**initial-load de métricas** (`useWearableMetrics`), que **re-hidrataba desde una cache más pobre y
pisaba el estado bueno** (`kcalBurned` → 0/null), tirando el dashboard a "sin wearable". Como el
refresh es EXITOSO, no genera error → por eso Sentry no mostraba nada.

### Fix
1. **Keyear por `user?.id`** en los efectos y en los `useCallback` que ALIMENTAN efectos
   (14 archivos): `useWearableMetrics` (initial-load, syncFromWhoop/syncFromHealthPlatform y los 4
   efectos que dependían de ellos: trigger, intervalo 5min, foreground, heartbeat), `useAppStorage`
   (profile-load), `FoodLogProvider` (food-load + loadUserFoods), `useSubscription`, `useUserFoods`,
   `useApiKeys`, `useAiCache`, `useFoodFavorites`, `useNutriSubscription`, `useNutriInvite`,
   `HoyScreen`, `ConfigScreen`, `ProgresoScreen`. `user.id` solo cambia en un login real.
   - Se DEJARON como `[user]` los `useCallback` de ACCIÓN (addFood, saveKeys, saveProfile, checkout,
     useClassifyDeferred, etc.): se invocan por tap del usuario, no en un efecto → recrearlos en el
     refresh es inofensivo. Cambiarlos era cosmético; no se sobre-tocó.
2. **Guarda anti-pisado:** en el initial-load, si en memoria ya hay `kcalBurned > 0` y la cache no lo
   trae, se conserva el valor vivo (no se re-hidrata con cache más pobre). Defensa en profundidad
   aunque el punto 1 ya evite el re-run.

### ⚠️ RIESGO A VIGILAR (el opuesto)
Keyear por `user?.id` en vez del objeto puede hacer que **algún efecto DEJE de correr cuando debía**,
si dependía de un cambio de `user` que NO cambia el `id` (ej. una actualización de campos del user
sin cambiar de cuenta). En este proyecto el `id` es estable dentro de una sesión y los datos vienen
de `profiles` (no del objeto auth), así que no debería faltar ninguna corrida — pero si aparece un
caso de "no se actualizó tras un cambio de sesión/refresh legítimo", mirar acá primero.

### Instrumentación TEMPORAL (quitar al confirmar el fix)
Marcada con categoría `wearable-debug` en Sentry para filtrarla y borrarla junto:
- **Breadcrumb 1** (`kcalBurned worsen`, level warning): dispara SOLO cuando el valor empeora de dato
  a vacío (rama cache bloqueada por la guarda, y rama DB-revalidate). ~0/sesión en uso normal.
- **Breadcrumb 2** (`initial-load run`, level info): marca cada corrida del initial-load con
  `source`/`cacheValid`/`ts`. ~1/sesión normal; 2+ = un `TOKEN_REFRESHED` lo re-disparó.
- **Breadcrumb de auth** (`useAuth`, category `auth`): evento + timestamp de cada
  `onAuthStateChange`. Comparar su hora con los de `wearable-debug` para confirmar la coincidencia
  con `TOKEN_REFRESHED`.
Cuando el fix se confirme en dispositivo, quitar los `wearable-debug` (y opcionalmente el de auth).

### Diagnósticos DESCARTADOS con evidencia (no reabrir)
- **Ping-pong de tokens entre dos cuentas con el mismo usuario Whoop:** Sentry sin NINGÚN error de
  refresh terminal en la ventana (único evento `[SYNC OK] 822kcal`). El token nunca falló.
- **Ciclo sin puntuar (PENDING_SCORE) en la ventana matutina:** 7 días de instrumentación, TODOS
  SCORED, delay mínimo 380 min → nunca se abre la app con el ciclo sin puntuar.

### Comidas que no se ven en Progreso (paso 2, antes de la desconexión)
Causa distinta: deuda **Opción B** (materialización del summary del día en curso acoplada al sync de
Whoop). NO se tocó — va aparte.

### Archivos tocados
`src/hooks/useAuth.tsx` (breadcrumb + no toca keys), `src/hooks/useWearableMetrics.ts`,
`src/providers/FoodLogProvider.tsx`, `src/hooks/useAppStorage.tsx`, `src/hooks/useSubscription.ts`,
`src/hooks/useUserFoods.ts`, `src/hooks/useApiKeys.ts`, `src/hooks/useAiCache.ts`,
`src/hooks/useFoodFavorites.ts`, `src/hooks/useNutriSubscription.ts`, `src/hooks/useNutriInvite.ts`,
`src/screens/HoyScreen.tsx`, `src/screens/ConfigScreen.tsx`, `src/screens/ProgresoScreen.tsx`.

### Cobertura
iOS/Android/web: el `TOKEN_REFRESHED` y los efectos `[user]` corren igual en las tres; el fix aplica
a todas. Los breadcrumbs también.
