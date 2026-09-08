# Crescen — Documento de traspaso

> Última actualización: 2026-09-07

## Estado actual

### Builds
- **iOS**: buildNumber "111" — **sin compilar todavía** (bump hecho en app.json)
- **Android**: versionCode 57 — **sin compilar todavía** (bump hecho en app.json)
- Build anterior: 110/56.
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
