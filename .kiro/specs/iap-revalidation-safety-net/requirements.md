# Requisitos — Red de seguridad de revalidación IAP

## Introduction

`useSubscription` hoy decide bloquear el acceso leyendo únicamente `expires_at` de
la base de datos. Cuando `status='active'` pero `expires_at` ya pasó la ventana de
gracia (24h), marca la suscripción como `expired` y bloquea. Esto es correcto para
MercadoPago, cuyo webhook es confiable. Pero para Apple IAP, la renovación es
asíncrona y llega por App Store Server Notifications: si esa notificación se pierde
(como pasó con el bug del bundle ID), un usuario que **sí pagó** queda bloqueado.

Esta red de seguridad revalida contra Apple **antes** de bloquear a un usuario IAP,
usando la App Store Server API como fuente de verdad. Es el mismo criterio del fix
de sesión offline (build 103): "no pude verificar" no es lo mismo que "venció".

El objetivo NO es cambiar el flujo de bloqueo de MercadoPago ni agregar latencia al
flujo web. La revalidación se gatea estrictamente por canal de pago y solo se dispara
en el momento exacto en que la app está por bloquear.

## Glosario

- **Canal IAP**: `payment_channel === 'apple_iap'` en la fila de `subscriptions`.
- **Transición a bloquear**: el momento en que `status='active'` pero `expires_at`
  ya superó la ventana de gracia, de modo que `useSubscription` marcaría `expired`.
- **Revalidación**: consulta autenticada a la App Store Server API por la suscripción
  del usuario, para obtener el `status` y `expiresDate` reales de Apple.
- **Confirmado vencido**: Apple respondió y confirmó que la suscripción está vencida
  (status 2 o 5). Distinto de "no pude verificar".
- **No verificable**: la revalidación no obtuvo respuesta concluyente (timeout, red
  caída, error de transporte). No es evidencia de vencimiento.

## Requirements

### Requirement 1: Gating por canal de pago

**User Story:** Como usuario de MercadoPago, quiero que la app no dispare ninguna
llamada extra al cargar mi suscripción, para que mi experiencia no tenga latencia
añadida por una función que no me aplica.

#### Acceptance Criteria

1. WHERE el `payment_channel` de la suscripción NO es `apple_iap`, THE red de
   seguridad SHALL NOT ejecutar ninguna revalidación ni llamada de red adicional.
2. THE guard de canal SHALL evaluarse ANTES de cualquier fetch de revalidación.
3. WHERE la suscripción no tiene fila en `subscriptions` (usuario en trial), THE
   red de seguridad SHALL NOT ejecutarse.
4. WHILE el usuario está en plataforma web o Android con canal MercadoPago, THE
   comportamiento de bloqueo SHALL permanecer idéntico al actual (sin revalidación).

### Requirement 2: Disparo solo en la transición a bloquear

**User Story:** Como usuario IAP, quiero que la revalidación ocurra solo cuando la
app está por bloquearme, para que no se consulte a Apple en cada apertura ni cuando
mi suscripción está claramente vigente.

#### Acceptance Criteria

1. WHEN `status='active'` Y `expires_at` NO ha vencido, THE red de seguridad SHALL
   NOT revalidar (la suscripción está vigente, no hay nada que verificar).
2. WHEN `status='active'` Y `expires_at` ya venció más allá de la ventana de gracia,
   Y el canal es IAP, THE red de seguridad SHALL revalidar antes de marcar `expired`.
3. THE red de seguridad SHALL NOT revalidar en cada carga de la app; solo en la
   transición a bloquear definida arriba.
4. WHERE ya existe una respuesta reciente de "confirmado vencido" para esta
   suscripción (ver Requisito 5), THE red de seguridad SHALL NOT volver a revalidar.

### Requirement 3: Red caída no es vencimiento

**User Story:** Como usuario IAP que pagó, quiero que un fallo de red o timeout de
la revalidación NO me bloquee, para no perder acceso por un problema de conectividad
ajeno a mi pago.

#### Acceptance Criteria

1. IF la revalidación no obtiene respuesta concluyente por timeout, red caída o
   error de transporte, THEN THE red de seguridad SHALL NOT bloquear al usuario.
2. WHILE la revalidación está "no verificable", THE app SHALL mantener el acceso
   con el estado previo, no marcar `expired`.
3. THE revalidación SHALL tener un timeout explícito para no dejar al usuario en
   espera indefinida.
4. WHEN Apple confirma explícitamente que la suscripción venció (status vencido/
   revocado), THEN THE red de seguridad SHALL permitir el bloqueo.
5. WHEN Apple confirma que la suscripción sigue activa con una fecha de expiración
   futura, THEN THE red de seguridad SHALL actualizar el estado local a activo y
   NOT bloquear.

### Requirement 4: Estado de espera visible

**User Story:** Como usuario IAP en el momento de la revalidación, quiero ver un
estado claro mientras la app verifica con Apple, para no quedar en un limbo sin
explicación.

#### Acceptance Criteria

1. WHILE la revalidación está en curso, THE app SHALL exponer un estado de carga
   distinguible tanto de "activo" como de "vencido".
2. THE estado de carga SHALL resolverse a "activo" o "vencido" cuando la
   revalidación concluya, o a "mantener acceso" si resultó no verificable.
3. THE red de seguridad SHALL NOT mostrar el paywall de vencimiento mientras la
   revalidación esté en curso.

### Requirement 5: Memoria del resultado sin quedar obsoleto

**User Story:** Como sistema, quiero recordar que Apple ya confirmó un vencimiento
para no volver a preguntar en cada apertura, pero sin persistir un estado que quede
desactualizado si el usuario renueva.

#### Acceptance Criteria

1. WHEN Apple confirma "vencido", THE red de seguridad SHALL recordar ese resultado
   para no revalidar de nuevo en la misma sesión.
2. THE memoria del resultado "confirmado vencido" SHALL vivir solo en memoria de
   sesión (no persistida). En un cold start la memoria no existe y se revalida.
3. WHEN la app vuelve a foreground tras estar ≥ 5 minutos en background, THE
   memoria de "confirmado vencido" SHALL invalidarse para permitir una
   revalidación fresca (cubre el warm resume tras renovar en Ajustes de iOS).
4. WHEN el usuario reintenta una compra o usa "restaurar compras", THE memoria de
   "confirmado vencido" SHALL invalidarse.
5. THE red de seguridad SHALL NOT persistir "confirmado vencido" de forma que
   bloquee a un usuario que renovó después de esa confirmación.

### Requirement 6: Endpoint de revalidación por usuario

**User Story:** Como usuario autenticado, quiero poder revalidar SOLO mi propia
suscripción, para que ningún usuario pueda consultar ni alterar la de otro.

#### Acceptance Criteria

1. THE endpoint de revalidación SHALL identificar al usuario por su JWT y consultar
   ÚNICAMENTE la suscripción de ese usuario.
2. THE endpoint SHALL NOT aceptar un identificador de usuario o de transacción
   arbitrario en el body que le permita consultar la suscripción de otro.
3. WHERE el usuario autenticado no tiene una fila IAP, THE endpoint SHALL responder
   sin revalidar y sin error de servidor.
4. THE endpoint de revalidación por usuario SHALL ser distinto de `iap-reconstruct`,
   que requiere `ADMIN_TOOL_SECRET` y recorre todas las filas.
5. THE endpoint SHALL registrar cada revalidación en la traza (`iap_notification_log`
   u otra), con el resultado y sin exponer datos de otros usuarios.
