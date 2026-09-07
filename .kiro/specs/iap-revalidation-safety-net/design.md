# Diseño técnico — Red de seguridad de revalidación IAP

## Overview

Se agrega una revalidación contra la App Store Server API que corre en el hook
`useSubscription`, **solo** cuando un usuario de canal `apple_iap` está en la
transición a ser bloqueado. La revalidación usa una edge function nueva
(`iap-revalidate-mine`) que identifica al usuario por su JWT y consulta
únicamente su propia suscripción, reutilizando `_shared/appleServerApi.ts`.

Principio rector, heredado del fix de sesión offline (build 103): **"no pude
verificar" no es "venció".** Solo se bloquea con una confirmación explícita de
Apple; ante timeout/red/error se mantiene el acceso.

El cambio es aditivo y gateado: MercadoPago, web y trial no cambian de
comportamiento ni disparan llamadas nuevas.

## Architecture

```
useSubscription.load()
        │
        ├─ lee fila de subscriptions (igual que hoy)
        │
        ├─ ¿status='active' && expires_at vencido > gracia?  ──NO──► estado actual (sin cambios)
        │            │ SÍ
        │            ▼
        ├─ ¿payment_channel === 'apple_iap'?  ──NO──► marcar 'expired' (comportamiento MP actual)
        │            │ SÍ
        │            ▼
        ├─ ¿ya "confirmado vencido" en memoria de sesión?  ──SÍ──► marcar 'expired' (sin revalidar)
        │            │ NO
        │            ▼
        │     estado 'revalidating'  (Req 4: no mostrar paywall)
        │            │
        │            ▼
        │     POST /functions/v1/iap-revalidate-mine   (JWT del usuario, sin body de identidad)
        │            │
        │      ┌─────┼─────────────────────────┐
        │      ▼     ▼                          ▼
        │   activo  vencido                 no verificable
        │      │     │                          │
        │      ▼     ▼                          ▼
        │  'active'  'expired'            mantener estado previo
        │  + update  + memoria                (NO bloquear)
        │   DB local  "confirmado vencido"
        │
        └─ foreground tras ≥5min → invalida memoria "confirmado vencido"
```

## Components and Interfaces

### 1. Edge function nueva: `supabase/functions/iap-revalidate-mine/index.ts`

Endpoint por-usuario. Se despliega **CON** verify_jwt (sin `--no-verify-jwt`),
de modo que el gateway exige un JWT válido antes de llegar al código.

Contrato:
- **Auth:** `Authorization: Bearer <access_token del usuario>`. El código llama
  `supabase.auth.getUser(token)` para obtener el `user.id`. (Mismo patrón que
  `iap-validate-receipt` y `delete-account`.)
- **Body:** vacío o ignorado. NO se acepta `userId` ni `originalTransactionId` del
  request — eso cerraría el vector de mirar la suscripción de otro (Req 6.2).
- **Lógica:**
  1. `getUser(token)` → si falla, 401.
  2. Leer la fila de `subscriptions` del `user.id` con service_role.
  3. Si no hay fila IAP (`payment_channel !== 'apple_iap'` o no existe) → responder
     `{ revalidated: false, reason: 'not_iap' }` con 200 (Req 6.3). No es error.
  4. Tomar `apple_original_transaction_id` **de esa fila** (no del body).
  5. `getSubscriptionStatus(originalTransactionId, creds)` con las credenciales de
     env (`APPLE_ISSUER_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`, `APPLE_BUNDLE_ID`).
  6. Mapear el status de Apple con `mapAppleStatus` (misma tabla que las otras
     funciones).
     - Si Apple confirma **activo** con fecha futura → actualizar la fila
       (`status='active'`, `expires_at`) y devolver `{ revalidated: true,
       status: 'active', expiresAt }`.
     - Si Apple confirma **vencido** → **persistir el estado autoritativo**:
       actualizar la fila a `status='expired'` (+ `expires_at` de Apple). Esto
       elimina la contradicción `active + expires_at vencido` que costó el
       diagnóstico de este bug, y hace que la próxima apertura ni consulte.
       Devolver `{ revalidated: true, status: 'expired', expiresAt }`.
  7. Registrar en `iap_notification_log` con `notification_type='REVALIDATE'` (para
     distinguir de una notificación de Apple) y outcome `revalidate_active` /
     `revalidate_expired` / `revalidate_not_found` / `revalidate_error` (Req 6.5).
- **Timeout / error de transporte:** `getSubscriptionStatus` ya lanza con
  diagnóstico (status+body). El endpoint captura y responde
  `{ revalidated: false, reason: 'unverifiable', detail }` con **200** — el cliente
  interpreta "no verificable" como "no bloquear". (No 5xx: no queremos que el
  cliente trate un error de red como fallo duro; la semántica va en el body.)

Response shape:
```ts
type RevalidateResponse =
  | { revalidated: true; status: 'active' | 'expired'; expiresAt: string | null }
  | { revalidated: false; reason: 'not_iap' | 'unverifiable'; detail?: string };
```

### 2. `useSubscription` — nuevo estado y flujo

Cambios en `src/hooks/useSubscription.ts`:

- **Nuevo valor de `SubStatus`:** agregar `'revalidating'` al union
  `'active' | 'expired' | 'trial' | 'none' | 'revalidating'` (Req 4.1).
- **Ref de memoria de sesión:** `confirmedExpiredRef = useRef(false)`. No se
  persiste (Req 5.2).
- **En `load()`**, al calcular el bloqueo:
  - Se conserva el cálculo actual (`isActive = status==='active' && msOverdue < GRACE_MS`).
  - Antes de setear `'expired'`, se evalúa el gate:
    ```
    const wouldBlock = data.status === 'active' && msOverdue >= GRACE_MS;
    const isIAP = data.payment_channel === 'apple_iap';
    if (wouldBlock && isIAP && !confirmedExpiredRef.current) {
       → setSub(status='revalidating')   // Req 4.3: no paywall
       → llamar revalidateMine()
       → aplicar resultado (ver abajo)
    } else {
       → comportamiento actual (expired para MP; active si vigente)
    }
    ```
- **Aplicación del resultado de la revalidación:**
  - `revalidated:true, status:'active'` → `setSub(active, expiresAt)`. El estado
    local queda activo; la fila en DB ya fue actualizada por la function.
  - `revalidated:true, status:'expired'` → `confirmedExpiredRef.current = true`;
    `setSub(expired)` (Req 5.1).
  - `revalidated:false, reason:'unverifiable'` → NO bloquear: mantener el estado
    previo (idealmente `active`, criterio "no pude verificar ≠ venció", Req 3.1/3.2).
  - `revalidated:false, reason:'not_iap'` → no debería pasar (ya gateamos por canal),
    pero por robustez: comportamiento actual.
- **Invalidación de memoria (Req 5.3):** en el `AppState` listener existente
  (línea ~205), medir tiempo en background; si `≥ 5 min` al volver a `active`,
  `confirmedExpiredRef.current = false` antes de llamar `refresh()`.
- **Invalidación por acción (Req 5.4):** en `checkout()` y en el flujo de
  "restaurar compras" (ConfigScreen), resetear `confirmedExpiredRef`. Se expone
  un método del hook, ej. `clearRevalidationMemory()`.
- **Timeout (Req 3.3):** el fetch de `revalidateMine` usa `AbortController` con
  timeout (p.ej. 8s). Al abortar → `reason: 'unverifiable'` → no bloquear.

### 3. Cliente de la function: `revalidateMine()`

Se agrega en `useSubscription` (o en `authFetch`) una llamada:
```ts
async function revalidateMine(): Promise<RevalidateResponse> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await authFetch('/functions/v1/iap-revalidate-mine', {
      body: {}, signal: controller.signal,
    });
    if (!res) return { revalidated: false, reason: 'unverifiable', detail: 'no session' };
    return await res.json();
  } catch {
    return { revalidated: false, reason: 'unverifiable' };
  } finally {
    clearTimeout(t);
  }
}
```
(Verificar que `authFetch` acepte `signal`; si no, agregar soporte.)

### 4. Consumidores del estado `'revalidating'`

Pantallas que hoy bloquean o muestran paywall al ver `expired`:
- `CoachScreen` (gate `!canUseCoach && !hasTrial`).
- `App.tsx` paywall (`showPaywall` cuando expired).
- `HoyScreen` banner de trial (no aplica — es trial, no expired).

Regla (Req 4.3): mientras `status === 'revalidating'`, esas pantallas NO muestran
el paywall de vencimiento; muestran el estado de carga (spinner/skeleton) o
mantienen la vista previa. Se agrega un derivado en el hook, p.ej.
`isRevalidating = sub.status === 'revalidating'`, para que los consumidores lo
distingan sin comparar strings sueltos.

## Data Models

Sin cambios de esquema. Se reutiliza:
- `subscriptions` (lectura + posible update de `status`/`expires_at`).
- `iap_notification_log` (nuevos outcomes `revalidate_*`, columna `outcome` es
  texto libre — no requiere migración).

## Error Handling

| Situación | Resultado function | Efecto cliente |
|-----------|-------------------|----------------|
| JWT inválido | 401 | authFetch devuelve null → `unverifiable` → no bloquear |
| Sin fila IAP | 200 `not_iap` | comportamiento actual (no debería alcanzarse por el gate) |
| Apple confirma activo | 200 `active` + update DB | `setSub(active)` |
| Apple confirma vencido | 200 `expired` + update DB a expired | memoria + `setSub(expired)` |
| Timeout / red / transporte | 200 `unverifiable` | NO bloquear, mantener acceso |
| Apple 404 (txn inexistente) | 200 `unverifiable` o `not_found` | NO bloquear (no es evidencia de vencimiento del pago real) |

Nota sobre el 404: para la reconstrucción admin, 404 significaba "no existe". Aquí,
como el `originalTransactionId` viene de una fila que SÍ existe en nuestra DB, un
404 de Apple es anómalo (posible desajuste de entorno) — se trata como
**no verificable**, no como vencido, por el criterio conservador de no bloquear.

## Testing Strategy

Tests unitarios sobre la lógica de decisión del hook (pura, sin red), mockeando
`revalidateMine`:
1. MP vencido → `expired` sin llamar `revalidateMine` (Req 1).
2. IAP vigente → no revalida (Req 2.1).
3. IAP vencido + `revalidated:active` → `active` (Req 3.5).
4. IAP vencido + `revalidated:expired` → `expired` + memoria seteada (Req 3.4/5.1).
5. IAP vencido + `unverifiable` → NO bloquea, mantiene acceso (Req 3.1/3.2).
6. IAP vencido + memoria ya "confirmado vencido" → `expired` sin revalidar (Req 2.4).
7. Foreground tras ≥5min → memoria invalidada, revalida de nuevo (Req 5.3).
8. Trial (sin fila) → no revalida (Req 1.3).

La function `iap-revalidate-mine` se prueba manualmente con curl (JWT propio) en
sandbox/producción, y se verifica en `iap_notification_log` — mismo método que
las otras functions IAP (no hay runner de Deno local por el proxy corporativo).

## Caso concreto: renovación tras confirmado vencido

Usuario confirmado vencido (DB en `expired` tras revalidación previa), renueva en
Ajustes de iOS, vuelve a la app. Tres vías, la más rápida gana:

1. **DID_RENEW de Apple (vía principal, segundos):** Apple dispara `DID_RENEW` al
   confirmar el cobro; `iap-apple-notifications` escribe `subscriptions` a `active`
   + `expires_at` futuro antes de que el usuario vuelva. `useSubscription` lee la
   DB ya `active` y no entra en la transición de bloqueo. No depende del cliente.
2. **Revalidación al reabrir (respaldo, segundos):** si `DID_RENEW` se demora, en
   cold start (memoria inexistente) o warm resume ≥5 min (memoria invalidada), la
   revalidación consulta Apple, ve la renovación, y recupera acceso en una llamada.
3. **Restaurar compras (último recurso, manual):** solo para el hueco warm-resume
   <5 min sin notificación; también se resuelve reabriendo en frío.

Conclusión: en el flujo normal, acceso recuperado en **segundos por la Vía 1**, sin
acción del usuario. La red de seguridad (Vía 2) cubre el escenario donde la
notificación se perdió — exactamente el caso del bug del bundle ID.

## Cobertura por plataforma

- **iOS:** ruta completa activa (único canal con IAP).
- **Android / web (MercadoPago):** el gate de canal (Req 1) los excluye; cero
  llamadas nuevas, comportamiento idéntico al actual. El estado `'revalidating'`
  nunca se alcanza para ellos.
- El estado `'revalidating'` se maneja en el hook compartido, así que la guarda de
  canal debe evaluarse antes de cualquier fetch para no introducir latencia en web.
