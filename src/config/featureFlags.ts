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
 * Non-Whoop wearable sources — split per platform (was a single
 * NON_WHOOP_SOURCES_ENABLED, split 2026 so iOS can reactivate independently of Android).
 *
 * APPLE_HEALTH_ENABLED  → gates Apple Salud (HealthKit) on iOS.
 * HEALTH_CONNECT_ENABLED → gates Health Connect on Android.
 *
 * When a flag is `false`, its source still appears in the picker but disabled with
 * the subtitle "Pronto" — users see it's coming without being able to pick it.
 * When `true`, that source becomes selectable and its compatibility note shows.
 * The selector title/subtitle and the compatibility note are decided PER PLATFORM
 * (iOS reads APPLE_HEALTH_ENABLED, Android reads HEALTH_CONNECT_ENABLED) — the user
 * is on a concrete device, the text reflects what they can do there.
 *
 * Neither flag touches the database: active_provider still accepts 'whoop' | 'apple' |
 * 'health_connect'. Pure product availability, reversible per platform. Existing
 * accounts on any source keep working — nothing is migrated.
 *
 * ⚠ ANDROID MANIFEST IS INDEPENDENT OF THESE FLAGS. Health Connect manifest
 * permissions live in plugins/withHealthConnect.js (currently NEUTRALIZED, no-op, to
 * pass Google review). That plugin does NOT read these runtime flags — it's build-time
 * Expo config. Turning APPLE_HEALTH_ENABLED on does NOT reintroduce any Health Connect
 * declaration into the Android build. Reactivating HEALTH_CONNECT_ENABLED is NOT enough
 * either: you must ALSO restore withHealthConnect.js (see session_log.md) and it triggers
 * a NEW Google review.
 */

/**
 * APPLE_HEALTH_ENABLED (iOS)
 *
 * Controls (gated by this flag):
 *   - SourcePickerScreen: "Apple Salud" option availability + "Pronto" subtitle;
 *     iOS title/subtitle and iOS compatibility note.
 *   - ConfigScreen.tsx (~L501): "Apple Health · Whoop" vs "Whoop" source-list text (iOS).
 *   - useAppleSleep.ts: the Apple sleep hook (no-op unless iOS + this flag + source 'apple').
 *
 * ✓ "connected but no gasto today" / partial copy — RESOLVED before enabling (commit
 * b9c3ef3): iOS now shows a neutral no_data copy for Apple (like Whoop's) instead of the
 * generic "sin wearable", and setCalorieCompleteness is set in the iOS branch so the
 * partial-calorie warning surfaces. HoyScreen has the Apple branches (no_data + partial).
 *
 * ⚠ LANDING IS NOT GATED BY THIS FLAG (static HTML). When you turn this true, manually
 * revert the landing copy narrowed to "Whoop hoy, el resto muy pronto":
 *   - web/mibalance.html  hero badge-sub (~L444-445)  → restore platform brand lists
 *   - web/mibalance.html  FAQ "dispositivos compatibles" (~L912) → restore full brand lists
 *   - web/ayuda.html      "¿Cuándo termina mi día?" (~L188) → restore "los demás" text
 *   - web/ayuda.html      "no veo el gasto" (~L217) → restore wearable troubleshooting
 *
 * Reactivate: set to true, rebuild/deploy, revert the landing files above, AND add the
 * missing "connected but no data today" copy/state.
 */
export const APPLE_HEALTH_ENABLED = true;

/**
 * HEALTH_CONNECT_ENABLED (Android)
 *
 * Controls (gated by this flag):
 *   - SourcePickerScreen: "Health Connect" option availability + "Pronto" subtitle;
 *     Android title/subtitle, Android compatibility note, HC-not-installed banner.
 *   - ConfigScreen.tsx (~L501): "Health Connect · Whoop" vs "Whoop" source-list text (Android).
 *   - useHealthConnectSleep.ts: the HC sleep hook (no-op unless Android + this flag + source 'health_connect').
 *
 * ⚠ REACTIVATING THIS IS NOT ENOUGH ON ANDROID. The manifest permissions were removed
 * (plugins/withHealthConnect.js neutralized, to pass Google review). To actually use HC
 * again you must ALSO restore withHealthConnect.js (the 6 used permissions, intent-filter,
 * activity-alias, queries, MainActivity delegate — full list in session_log.md), re-complete
 * the Health Connect data-use declaration in Play Console, and expect a NEW Google review.
 *
 * ⚠ MISSING COPY (same completeness='none' gap as iOS): an Android user WITH Health Connect
 * connected but no gasto data yet (decisionBranch='none', healthConnectService.ts:358) sees
 * the SAME "sin wearable" screen. Add the "connected but no data today" copy/state before
 * reactivating. See session_log.md.
 */
export const HEALTH_CONNECT_ENABLED = true;

/**
 * HC_BRAND_ENABLED — gating POR MARCA de Health Connect (Android).
 *
 * Mismo patrón que HEALTH_CONNECT_ENABLED pero por marca: cada clave habilita una fila del
 * selector. Las deshabilitadas se MUESTRAN igual (no tocables, subtítulo "Pronto"), para que el
 * usuario vea que su marca viene. Se habilitan de a una cambiando el boolean y rebuild — sin otro
 * cambio de código.
 *
 * IMPORTANTE — la CLAVE es la clave INTERNA (la de PACKAGE_BY_BRAND / wearable_model), NO el label
 * de display. Samsung se MUESTRA como "Samsung Galaxy Watch" en el selector, pero su clave interna
 * sigue siendo 'Samsung' (así PACKAGE_BY_BRAND['Samsung'] y el wearable_model guardado no cambian).
 *
 * Solo verificadas en dispositivo hoy: Whoop (no está acá, siempre on) y Garmin. El resto false.
 *
 * NOTA (usuario con marca deshabilitada YA guardada): este flag SOLO gatea la SELECCIÓN en el
 * selector del onboarding/config. NO afecta el sync ni el cierre: un usuario que ya eligió, por
 * ejemplo, Samsung antes de este flag conserva wearable_model='Samsung' en la DB, el sync sigue
 * leyendo por PACKAGE_BY_BRAND['Samsung'] y su balance funciona igual. Lo único que vería es que,
 * si entra al selector a CAMBIAR de marca, su fila aparece con "Pronto" (no re-seleccionable) — su
 * conexión actual no se rompe. (El flag se consulta en SourcePickerScreen para `available`, no en
 * useWearableMetrics.)
 */
export const HC_BRAND_ENABLED: Record<string, boolean> = {
  'Garmin': false,    // Android: a "Pronto" para producción (build 98). (iOS Garmin vía Apple Salud
                      // es OTRO flag, IOS_BRAND_ENABLED.Garmin, y queda en true — no se toca acá.)
  'Samsung': false,   // clave interna 'Samsung'; se muestra como "Samsung Galaxy" (reloj + banda).
                      // A "Pronto" tras la prueba (confirmado por el usuario, build 98).
  'Fitbit': false,
  'Oura': false,
  'Polar': false,
};

/**
 * IOS_BRAND_ENABLED — gating POR MARCA de fuentes que entran por Apple Salud (iOS).
 *
 * Mismo patrón que HC_BRAND_ENABLED pero para iOS. Apple Watch NO está acá (es la fuente nativa,
 * siempre on, sin fila de marca aparte). Esto gatea filas de marcas de TERCEROS que escriben a
 * Apple Salud (Garmin Connect, etc.): cada clave habilita una fila del selector iOS que usa el
 * MISMO flujo de Apple Salud (source 'apple', wearable_model = la marca). Deshabilitadas: visibles,
 * no tocables, "Pronto".
 *
 * La CLAVE es la clave interna (wearable_model), p. ej. 'Garmin'. Verificada en dispositivo hoy:
 * Garmin (Garmin Connect escribe "Energía de actividad" + "Energía al reposar" a Salud, y los
 * totales coinciden con Garmin Connect). Se habilita en true para este build de TestFlight.
 *
 * NOTA: este flag SOLO gatea la SELECCIÓN en el selector. El read de iOS (cumulativeSum) no filtra
 * por fuente — respeta la prioridad de Apple Salud (ver healthKitService.ts). No toca Apple Watch.
 */
export const IOS_BRAND_ENABLED: Record<string, boolean> = {
  'Garmin': false,   // iOS Garmin vía Apple Salud a "Pronto" (build 98). Apple Watch no se toca.
};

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
