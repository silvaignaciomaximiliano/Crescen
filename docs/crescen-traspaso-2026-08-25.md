# Crescen — Documento de traspaso

> Última actualización: 2026-08-28

## Estado actual

### Builds
- **iOS**: build 110 / buildNumber "110" — verificado en dispositivo
- **Android**: build 56 / versionCode 56 — pendiente de verificar en dispositivo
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
