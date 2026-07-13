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
