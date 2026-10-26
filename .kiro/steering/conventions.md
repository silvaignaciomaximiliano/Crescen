# Convenciones del proyecto Crescen

## Stack
- **App:** React Native + Expo (TypeScript), web preview via `npx expo start --web`
- **Backend:** Supabase (Auth, RLS, Edge Functions, encrypted storage)
- **AI:** Anthropic API (Claude Sonnet) vía Edge Functions
- **Pagos:** MercadoPago (web-only, modelo Spotify/Netflix)
  - **REGLA GOOGLE PLAY:** En Android/iOS NUNCA mostrar precios, links de pago, ni referencias a MercadoPago. Solo texto "Activá tu plan en crescen.app" + `Linking.openURL`. Los precios y checkout solo se muestran en `Platform.OS === 'web'`. Esto aplica a paywall, Config, y cualquier pantalla que mencione planes/suscripciones.
- **Wearable:** Whoop API v2 (OAuth 2.0)
- **Git:** GitHub `isilvpiz`

## Paths
- **App dev:** `C:\Cadence\App\Dev\Dev` (nota: folder legacy, proyecto ahora es Crescen)
- **Web dev:** `C:\Cadence\Web\Dev` (legacy path)
- **Personal dashboard (legacy):** `C:\Whoop`

## Supabase
- **Project ref:** `fwjuueqfycfvitunesto`
- **URL base:** `https://fwjuueqfycfvitunesto.supabase.co`
- **Edge functions:** `whoop-token`, `ai-estimate`, `ai-coach`
- **Tablas clave:** `profiles` (con `whoop_tokens_enc`, `whoop_secret_enc`), `food_logs`, `body_composition`
- **Secrets configurados:** `ANTHROPIC_API_KEY`

## Whoop API
- **Endpoints v2:** `/v2/cycle`, `/v2/recovery`, `/v2/activity/sleep`
- **Todas las llamadas pasan por edge function `whoop-token` como CORS proxy** (header `x-whoop-token`)
- **Cycle timestamps:** usar `start + 12h` para atribuir día calendario correcto
- **OAuth:** popup window (no redirect) para preservar estado de la app

## Anthropic API
- **API key separada de Claude.ai** (account distinto en `console.anthropic.com`)
- **Modelo en uso:** `claude-sonnet-4-6`
- **Endpoint:** `https://api.anthropic.com/v1/messages` con header `anthropic-version: 2023-06-01`
- **Nunca exponer la API key en el cliente** — siempre vía edge function

## Timezone
- Chile (UTC-4). Todas las keys de fecha en local time vía helper `localDateKey()`.
- Nunca usar `toISOString().split('T')[0]` directamente como key del día.

## Convenciones de código
- **TypeScript estricto** donde sea posible
- **Aplicar fixes al archivo actual, NUNCA rebuild from scratch** — esto causó pérdidas repetidas de cambios acumulados
- Usar **Python/sed string replacement** para edits puntuales en archivos grandes
- **React Context** (`AppStorageProvider`) para estado compartido entre hooks
- **Credenciales Whoop cifradas** en Supabase (AES-GCM con user.id como key)

## Fuentes (REGLA CRÍTICA — web)
- **SIEMPRE usar `fontFamily: 'Inter'`** para textos UI (cualquier peso). NUNCA `'Inter_400Regular'`, `'Inter_600SemiBold'`, etc.
- **SIEMPRE usar `fontFamily: 'JetBrains Mono'`** para números/labels mono. NUNCA `'JetBrainsMono_700Bold'`, etc.
- El `fontWeight` se controla con la propiedad `fontWeight` separada (`'400'`, `'600'`, `'700'`, `'800'`).
- Razón: en web, el `patchFontFaceRules()` de App.tsx parchea las `@font-face` para que el nombre genérico matchee a cualquier peso. Si usás el nombre específico (ej `Inter_600SemiBold`) + un `fontWeight` diferente, el browser no matchea y cae a la fuente del sistema.
- En nativo (iOS/Android) ambos formatos funcionan, pero para consistencia cross-platform siempre usar el nombre genérico.

## Diseño / Branding
- **Colores:**
  - `#DC2626` (rojo) — brand/primary CTA
  - `#3B82F6` (azul) — métricas (recovery/sleep/strain)
  - `#EA580C` (naranja) — destructive/errors/superávit
  - `#10B981` (verde) — positivo/déficit ok
  - `#FF6B35` (naranja) — strain/advertencia
- **Tipografía:** ui-monospace para labels uppercase con letter-spacing
- **Idioma UI:** Español (Chile)

## Entorno corporativo (constraints)
- Windows
- SSL: a veces requiere `NODE_TLS_REJECT_UNAUTHORIZED=0`
- Permisos admin limitados

## Estilo de respuesta esperado
- Español informal
- Respuestas breves, directas, sin filler
- Verificar fixes internamente antes de pedir testeo al usuario
- No preguntar clarificación si la intención es clara
- Maximizar densidad de información útil por token


## Seguridad SQL — grants en TABLAS, VISTAS y FUNCIONES (REGLA CRÍTICA)

> **Principio de fondo (aplica a los tres):** al crear un objeto en el schema `public`,
> Postgres/Supabase otorgan acceso por defecto a roles que viajan en el bundle (`anon`,
> `authenticated`, `PUBLIC`). Ese default NO aparece en el `.sql` y NO lo revoca RLS.
> **Toda migración que crea o altera un objeto DEBE revocar el default explícitamente y
> reotorgar solo lo mínimo.** RLS sin policy de escritura NO es barrera suficiente: el GRANT
> sigue ahí y queda abierto si se agrega una policy permisiva o si RLS se desactiva.
>
> Esto ya pasó **tres veces** (funciones SECURITY DEFINER, `shared_foods`, `app_min_version`).
> El fallo NO es de conocimiento sino de aplicación: se razona "activé RLS, estoy cubierto" y
> esa conclusión suena correcta pero es falsa. Por eso hay un hook (`sql-migration-grant-audit`)
> que fuerza mostrar las líneas de REVOKE al editar una migración. Ver checklist abajo.

### A. TABLAS (default de Supabase: escritura a anon/authenticated)

Supabase otorga `GRANT` (incluye INSERT/UPDATE/DELETE) sobre tablas nuevas del schema `public`
a `anon` y `authenticated` vía default privileges. Con la anon key cualquiera podría escribir.
Toda tabla nueva DEBE revocar y reotorgar:

```sql
ALTER TABLE public.<tabla> ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.<tabla> FROM anon;
REVOKE ALL ON TABLE public.<tabla> FROM authenticated;
GRANT SELECT ON TABLE public.<tabla> TO anon, authenticated;  -- solo si la lectura DEBE ser pública
GRANT ALL   ON TABLE public.<tabla> TO service_role;          -- escritura server-side
-- Si el cliente autenticado DEBE escribir, NO uses GRANT amplio: dejá una policy de escritura
-- que filtre por auth.uid() y otorgá solo INSERT/UPDATE/DELETE necesarios. Justificá cuál policy protege.
```
Nota: el `REVOKE ALL` también quita SELECT, por eso se reotorga SELECT explícito si la
lectura es pública (la policy de SELECT necesita el privilegio SELECT para funcionar).

### B. VISTAS

- Crear con `WITH (security_invoker = true)` si consultan tablas con RLS (si no, la vista
  bypassea la RLS de las tablas base).
- `REVOKE ... FROM anon, authenticated` si no deben ser públicas (las vistas de monitoreo ya
  se revocaron tras un incidente previo).

### C. FUNCIONES (default de Postgres: EXECUTE a PUBLIC)

Incidente real: `close_and_update_patient_ranges` era `SECURITY DEFINER` y quedó con `EXECUTE`
para `PUBLIC`/`anon` (default de Postgres). Con la anon key cualquiera la invocaba por RPC y
reescribía `goal`/rangos de cualquier usuario por UUID, sin login.

```sql
REVOKE ALL ON FUNCTION <fn>(<args>) FROM PUBLIC;
REVOKE ALL ON FUNCTION <fn>(<args>) FROM anon;
REVOKE ALL ON FUNCTION <fn>(<args>) FROM authenticated;  -- salvo que el cliente DEBA llamarla
GRANT EXECUTE ON FUNCTION <fn>(<args>) TO service_role;  -- normalmente solo la edge function
```
- **`SECURITY DEFINER` bypassea RLS** → la función DEBE autorizar al caller internamente:
  `SET search_path = public` + guard con `auth.uid()` (`IS NULL` → viene de service_role ya
  validado → permitir; presente → verificar ownership o `RAISE EXCEPTION`). El grant es la
  barrera, el guard interno es la segunda. Nunca confiar en "solo la edge function la llama".
- **Preferir `SECURITY INVOKER`** (el default) salvo que se necesite bypassear RLS a propósito.

### Checklist obligatorio (lo que exige el hook)

Al crear/editar una migración que toca una tabla, vista o función, MOSTRAR las líneas de
REVOKE del archivo (no decir "verifiqué"). Si faltan, agregarlas. Si genuinamente no hacen
falta (ej. tabla escribible por el cliente con RLS por `auth.uid()`), justificar nombrando la
policy que la protege. Al auditar en la base: leer el `.sql` no alcanza (el grant default es
implícito) — verificar con `\dp` / `information_schema.role_table_grants` (tablas) o `\df+` /
`information_schema.routine_privileges` (funciones).

### Verificar FKs hacia `auth.users` — usar `pg_constraint`, NUNCA `information_schema`

`information_schema` NO tiene visibilidad del schema `auth`: una query de FKs que filtre por la
tabla referenciada `auth.users` devuelve CERO filas AUNQUE las FK existan. (Hallazgo 2026-10-21:
un falso cero de `information_schema` fue lo que hizo creer que faltaban todas las FK a
`auth.users`; las faltaban de verdad, pero el detector igual era inválido — con las FK ya creadas
sigue dando cero.) Para auditar FKs contra `auth.users` (o cualquier objeto del schema `auth`):
```sql
SELECT con.conname, rel.relname AS tabla, con.confdeltype  -- 'c'=CASCADE, 'n'=SET NULL
FROM pg_constraint con
JOIN pg_class rel ON rel.oid = con.conrelid
JOIN pg_class ref ON ref.oid = con.confrelid
JOIN pg_namespace rns ON rns.oid = ref.relnamespace
WHERE con.contype = 'f' AND rns.nspname = 'auth' AND ref.relname = 'users';
```
Para grants (tablas/funciones de `public`) `information_schema.role_table_grants`/
`routine_privileges` sigue siendo válido — el problema es solo el cross-reference al schema `auth`.


## Seguridad — verify_jwt de las edge functions (estado esperado)

Verificado en el Dashboard el 2026-09-09. **A3 cerrado con evidencia del estado desplegado.**
Esta tabla es el estado ESPERADO: la próxima auditoría se compara contra esto en vez de
revisar 17 pantallas a mano. Si el Dashboard difiere de esta tabla, o cambió el código de la
función o cambió el flag de deploy — investigar antes de asumir que la tabla está vieja.

Regla de fondo: `verify_jwt = OFF` es seguro SOLO si la función tiene su propia barrera
(`auth.getUser` sobre el token, o verificación de firma para llamadas externas). Ninguna
función queda OFF sin barrera propia.

| Función | verify_jwt | Barrera propia |
|---|---|---|
| `iap-reconstruct` | **ON** | + escribe suscripciones → doble barrera (JWT plataforma + auth propio) |
| `iap-revalidate-mine` | **ON** | + escribe suscripciones → doble barrera |
| `ai-classify` | OFF | `auth.getUser` propio |
| `ai-coach` | OFF | `auth.getUser` propio |
| `ai-estimate` | OFF | `auth.getUser` propio |
| `cancel-subscription` | OFF | `auth.getUser` propio |
| `checkout` | OFF | `auth.getUser` propio |
| `correct-closed-day` | OFF | `auth.getUser` propio (user_id SIEMPRE del JWT, nunca del body) |
| `create-web-session` | OFF | `auth.getUser` propio |
| `delete-account` | OFF | `auth.getUser` propio |
| `iap-validate-receipt` | OFF | `auth.getUser` propio |
| `list-plans` | OFF | `auth.getUser` propio (endpoint de precios; sin datos sensibles) |
| `nutri-checkout` | OFF | `auth.getUser` propio |
| `nutri-invite` | OFF | `auth.getUser` propio (corre como service_role; usa el JWT solo para `getUser`) |
| `send-feedback` | OFF | `auth.getUser` propio |
| `shared-food-contribute` | OFF | `auth.getUser` propio |
| `whoop-token` | OFF | `auth.getUser` propio (única declarada en `config.toml`) |
| `iap-apple-notifications` | OFF | llamada externa sin JWT de Supabase → valida firma / consulta autenticada a Apple |
| `webhook-mp` | OFF | llamada externa sin JWT de Supabase → verifica firma HMAC (`MP_WEBHOOK_SECRET`) |

Total: 17 funciones desplegadas (2 ON, 15 OFF) + `correct-closed-day` (OFF, nueva — pendiente de
desplegar con `--no-verify-jwt`). El directorio `supabase/functions/debug-whoop-cycles/`
existe VACÍO en el repo (el `index.ts` se borró; la carpeta quedó) — no está desplegada, por eso
el Dashboard muestra 17 y no 18. Se puede borrar la carpeta.

**`correct-closed-day` (nueva):** `verify_jwt=false` (deploy `--no-verify-jwt`) con `auth.getUser`
propio. NO es admin-gated: cualquier usuario corrige SUS días cerrados (gate = el día pertenece al
user del JWT). Corre con `SUPABASE_SERVICE_ROLE_KEY` para bypassar el trigger de inmutabilidad
`trg_prevent_closed_update` (el trigger mira `current_setting('role')`, que con la service_role key
ES `service_role` → deja pasar; por eso la función SQL `correct_closed_day_burned` es `SECURITY
INVOKER`, no DEFINER — DEFINER cambiaría privilegios, no el rol de sesión que el trigger evalúa).
Requiere la migración `scripts/migration_correct_closed_day.sql` aplicada antes del deploy.

**Comando de deploy:** todas con `--no-verify-jwt` EXCEPTO `iap-reconstruct` e `iap-revalidate-mine`
(esas van sin el flag para que queden ON). Ver la sección de config.toml abajo para el plan de
fijarlo en el repo.

### ¿Declararlo en config.toml? Sí — recomendado

Hoy solo `whoop-token` está declarada en `config.toml` (`verify_jwt = false`); el resto depende
del flag `--no-verify-jwt` que se pasa a mano en cada deploy, no auditable desde el repo.

**Conviene declarar las 17 en `config.toml`** ahora que conocemos el estado real:
```toml
[functions.<nombre>]
verify_jwt = false   # o true para las dos IAP con doble barrera
```
- **Beneficio:** el estado queda versionado; el deploy lo impone y no depende de que alguien
  recuerde el flag. `supabase functions deploy <fn>` toma el valor de `config.toml`.
- **Riesgo si se hace mal:** declarar `verify_jwt = true` en una que hoy está OFF rompería a los
  callers que no mandan JWT de plataforma (las externas `webhook-mp` / `iap-apple-notifications`
  DEBEN quedar `false`, su barrera es la firma). Copiar exactamente la columna de la tabla.
- **No bloqueante:** por código, las OFF ya validan solas, así que el `--no-verify-jwt` actual no
  abre bypass. Declararlo es defensa en profundidad + auditabilidad, no un fix de vulnerabilidad.

Pendiente de ejecutar (bloqueado antes por no conocer el estado; ahora desbloqueado): agregar los
16 bloques faltantes a `config.toml` con los valores de la tabla, y redeploy para que el repo sea
la fuente de verdad.
