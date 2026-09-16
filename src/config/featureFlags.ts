/**
 * Feature flags — compile-time toggles for gating unreleased features.
 *
 * To enable a feature: change the value to `true` and rebuild.
 * No remote config, no DB query — just a constant.
 */

/**
 * NUTRI_ROLE_ENABLED
 *
 * When `false`, new users skip the role selection screen in onboarding
 * and default to "Mi Balance" (is_nutri = false). The Nutricionista panel,
 * its screens, edge functions, and invitation flow remain intact in the code
 * — only the entry point is hidden.
 *
 * When `true`, the role selection screen ("Mi Balance" / "Nutricionista")
 * appears as the first onboarding step.
 *
 * Existing accounts with is_nutri = true in the database are NOT affected
 * by this flag — they continue seeing Tab 4 (Pacientes) regardless.
 *
 * Location: src/config/featureFlags.ts
 * Controls: ScreenOnboarding step 'role'
 * Reactivate: set to true, rebuild, submit.
 */
export const NUTRI_ROLE_ENABLED = false;

/**
 * SOCIAL_LOGIN_ENABLED
 *
 * When `true`, shows "Continuar con Google" and "Sign in with Apple" buttons
 * on the login/register screen. The OAuth flow uses Supabase Auth with the
 * providers configured in the dashboard.
 *
 * When `false`, only email+password login is available. No visual trace of
 * social login exists in the UI.
 *
 * Prerequisites (must be configured BEFORE enabling):
 * - Google: Client IDs for web/iOS/Android in Google Cloud Console
 * - Apple: Service ID, Key, capability in Apple Developer Portal
 * - Supabase: Both providers enabled in Auth → Providers
 * - Supabase: Automatic User Linking enabled (prevents duplicate accounts)
 *
 * Location: src/config/featureFlags.ts
 * Controls: ScreenAuth social buttons, useAuth social methods
 * Reactivate: set to true, rebuild/deploy.
 */
export const SOCIAL_LOGIN_ENABLED = true;

/**
 * NON_WHOOP_SOURCES_ENABLED
 *
 * When `false`, the wearable source picker offers ONLY Whoop as selectable.
 * Apple Salud / Health Connect still appear, but disabled with the subtitle
 * "Pronto" — so users see they exist and are on the way, without being able to
 * pick them yet. The compatibility note (brand list) is also hidden while the
 * flag is off, to avoid promising brands that aren't selectable.
 *
 * When `true`, all platform sources are selectable again (Whoop + Apple on iOS,
 * Whoop + Health Connect on Android) and the compatibility note shows.
 *
 * Does NOT touch the database: active_provider still accepts 'whoop' | 'apple' |
 * 'health_connect'. This is pure product availability, reversible with one boolean.
 * Existing accounts on any source keep working — nothing is migrated.
 *
 * Location: src/config/featureFlags.ts
 * Controls (in-app, gated by this flag):
 *   - SourcePickerScreen: option availability, title/subtitle, compatibility note,
 *     HC-not-installed banner.
 *   - ConfigScreen.tsx (~L333): "Conecta tu wearable" source list text.
 *
 * ⚠ LANDING IS NOT GATED BY THIS FLAG (it's static HTML, no build-time constant).
 * When you set this to true, you MUST manually revert the landing copy that was
 * narrowed to "Whoop hoy, el resto muy pronto":
 *   - web/mibalance.html  hero badge-sub (~L444-445)  → restore both platform brand lists
 *   - web/mibalance.html  FAQ "dispositivos compatibles" (~L912) → restore full brand lists
 *   - web/ayuda.html      "¿Cuándo termina mi día?" (~L188) → restore "los demás" (midnight) text
 *   - web/ayuda.html      "no veo el gasto" (~L217) → restore Garmin/Samsung/Fitbit troubleshooting
 * Otherwise the app will offer the sources but the landing won't mention them.
 *
 * ⚠ MISSING COPY TO ADD BEFORE REACTIVATING (Health Connect / Android):
 * When Health Connect returns no usable expenditure for the day, the read produces
 * completeness='none' (decisionBranch='none' in healthConnectService.ts:358). HoyScreen
 * has NO branch for 'none' — it only handles partial_no_basal/partial_no_active
 * (HoyScreen.tsx:136). So an Android user WITH Health Connect connected but no gasto data
 * yet sees the SAME "sin wearable" screen as someone who never connected — no explanation.
 * Before reactivating HC as a selectable source, add a copy/state that distinguishes
 * "conectado, sync OK, pero sin datos de gasto hoy" from "no conectaste nada". iOS/web
 * are unaffected (decisionBranch is Health-Connect-only, Android). See session_log.md.
 *
 * Reactivate: set to true, rebuild/deploy the app, revert the landing files above,
 * AND add the missing completeness='none' copy for Android/HC.
 */
export const NON_WHOOP_SOURCES_ENABLED = false;

/**
 * NUTRI_LINK_ENABLED
 *
 * When `false`, the onboarding "¿Tienes un código de nutricionista?" step still
 * SHOWS (as a teaser of what's coming), but the code field + "Vincular" button are
 * disabled with a "Pronto" treatment (opacity 0.5 + no-op onPress) — same pattern as
 * non-Whoop sources. With the field unusable, the bottom action becomes the ONLY
 * action: it's promoted to a PRIMARY button ("Continuar →") instead of the secondary
 * "No tengo código" link.
 *
 * When `true`, the step works exactly as it does today: the field accepts a code, the
 * "Vincular" button calls nutri-invite/redeem, and the bottom action is the secondary
 * "No tengo código, continuar" link.
 *
 * Does NOT touch the database or the edge function: `nutri-invite` redeem still works
 * server-side. This is pure product availability, reversible with one boolean. Nutris
 * with the panel (behind NUTRI_ROLE_ENABLED) can still generate codes; this only gates
 * the PATIENT-side redeem entry point in onboarding.
 *
 * Location: src/config/featureFlags.ts
 * Controls (in-app, gated by this flag):
 *   - ScreenOnboarding.tsx (step 'link'): code TextInput + "Vincular" button disabled
 *     with "Pronto"; bottom button primary/secondary + copy.
 *
 * ⚠ REVISAR AL REACTIVAR:
 *   - ScreenOnboarding.tsx step 'link': confirmar que el campo y "Vincular" vuelven a
 *     habilitarse y el botón inferior vuelve a secundario ("No tengo código, continuar").
 *   - ConfigScreen.tsx: si existe una entrada "Vincular nutricionista" fuera del onboarding,
 *     verificar que quede consistente con este flag (hoy el redeem también vive en Config).
 *   - LANDING (NO gateada por este flag — HTML estático): `web/nutricionistas.html` ya tiene
 *     el banner "El panel para nutricionistas está en preparación" (~L426) y describe el código
 *     de 6 chars (~L696). Al reactivar, revisar si ese banner de "en preparación" debe salir y
 *     si el copy del flujo de vinculación paciente debe mencionarse en la landing consumer
 *     (web/mibalance.html) — hoy no lo menciona.
 *
 * Reactivate: set to true, rebuild/deploy la app, y revisar los puntos de arriba (incluida
 * la landing si ya anuncia la vinculación como disponible).
 */
export const NUTRI_LINK_ENABLED = false;
