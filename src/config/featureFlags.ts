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
