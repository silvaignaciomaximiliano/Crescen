# Tasks: Nutri Panel (Tab 4 "Pacientes")

## Overview

Implementation tasks for the Nutri Panel feature. Tasks are ordered by dependency — each task's prerequisites are listed. All frontend code uses React Native primitives + StyleSheet.create (no CSS). Fonts: `fontFamily: 'Inter'` for text, `fontFamily: 'JetBrains Mono'` for numbers.

---

## Task 1: Database — nutri_subscriptions table + source column

**File**: `scripts/migration_nutri_subscriptions.sql`

Create the `nutri_subscriptions` table and add `source` column to `subscriptions`.

- [ ] 1.1: Create `nutri_subscriptions` table:
  ```sql
  CREATE TABLE nutri_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nutri_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('trial','active','expired','cancelled')),
    plan TEXT NOT NULL CHECK (plan IN ('starter','growth','pro')),
    max_patients INT NOT NULL CHECK (max_patients IN (5,15,40)),
    amount INT,
    mp_preapproval_id TEXT,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (nutri_id)
  );
  ```
- [ ] 1.2: Enable RLS on `nutri_subscriptions`. Add policies: nutri can SELECT/INSERT/UPDATE their own row (`nutri_id = auth.uid()`).
- [ ] 1.3: Add `updated_at` trigger (reuse existing trigger function if present, or create `moddatetime` trigger).
- [ ] 1.4: Add `source TEXT` column to `subscriptions` table (nullable, default NULL):
  ```sql
  ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS source TEXT;
  ```
- [ ] 1.5: Verify `nutri_patients` table exists with columns: `id`, `nutri_id`, `patient_id` (nullable), `invite_code`, `status`, `calorie_goal`, `protein_goal`, `notes`, `created_at`, `updated_at`. If missing columns, add them.

**Dependencies**: None

---

## Task 2: Hook — useNutriSubscription

**File**: `src/hooks/useNutriSubscription.ts`

New hook that manages nutri subscription state (mirrors `useSubscription` pattern but for `nutri_subscriptions`).

- [ ] 2.1: Import `useAuth`, `supabase` from existing modules.
- [ ] 2.2: Define types: `NutriPlan = 'starter' | 'growth' | 'pro'`, `NutriSubStatus = 'trial' | 'active' | 'expired' | 'cancelled' | 'none'`.
- [ ] 2.3: Implement `computeNutriSubStatus(sub)` pure function (as specified in design doc).
- [ ] 2.4: Implement `useNutriSubscription()` hook:
  - On mount: SELECT from `nutri_subscriptions` WHERE `nutri_id = user.id`.
  - Derive `status`, `daysLeft`, `canAccess` from `computeNutriSubStatus`.
  - Expose `startTrial()`: INSERT into `nutri_subscriptions` with trial values; re-fetch after.
  - Expose `refresh()`: re-fetch from DB.
  - Expose `canAddPatient`, `patientCount`, `maxPatients` (patientCount = active nutri_patients count, fetched alongside subscription).
  - Auto-refresh when app comes to foreground (AppState listener, same pattern as `useSubscription`).
  - Poll every 15s when `status === 'expired'` (same pattern as `useSubscription`).
- [ ] 2.5: Export hook and types.

**Dependencies**: Task 1

---

## Task 3: Hook — useNutriInvite

**File**: `src/hooks/useNutriInvite.ts`

New hook wrapping the `nutri-invite` edge function for all patient operations.

- [ ] 3.1: Import `supabase`, `SUPABASE_URL`, `SUPABASE_ANON` from `supabaseClient`.
- [ ] 3.2: Define types: `NutriPatient`, `PatientDetail`, `FoodLogEntry`, `WearableMetric` (as specified in design doc).
- [ ] 3.3: Implement `callNutriInvite(action, body)` helper — authenticated fetch to `nutri-invite` edge function.
- [ ] 3.4: Implement `useNutriInvite()` hook:
  - State: `patients: NutriPatient[]`, `loading: boolean`.
  - On mount: call `action='list'`, populate `patients`.
  - `generate(opts?)`: call `action='generate'`, returns code string, calls `refresh()` after.
  - `fetchDetail(patientId, days?)`: call `action='detail'`, returns `PatientDetail`.
  - `updateGoals(patientId, goals)`: call `action='update_goals'`.
  - `refresh()`: re-calls `action='list'`.
- [ ] 3.5: Export hook and types.

**Dependencies**: Task 1

---

## Task 4: Edge Function — nutri-checkout

**File**: `supabase/functions/nutri-checkout/index.ts`

New edge function that creates MercadoPago preapproval for nutri plans.

- [ ] 4.1: Copy structure from `checkout/index.ts` as base.
- [ ] 4.2: Define NUTRI_PLANS:
  ```typescript
  const NUTRI_PLANS = {
    starter: { reason: 'Crescen Nutricionista Starter - Mensual', amount: 14990 },
    growth:  { reason: 'Crescen Nutricionista Growth - Mensual',  amount: 29990 },
    pro:     { reason: 'Crescen Nutricionista Pro - Mensual',      amount: 49990 },
  };
  ```
- [ ] 4.3: Authenticate user, verify `is_nutri = true` from `profiles` table (return 403 if not).
- [ ] 4.4: Validate `plan` is one of `starter | growth | pro` (return 400 if invalid).
- [ ] 4.5: Call MercadoPago `/preapproval` with `external_reference = '{user.id}|nutri_{plan}'`.
- [ ] 4.6: Return `{ checkout_url: mpData.init_point, preapproval_id: mpData.id }`.
- [ ] 4.7: Use same CORS headers as existing edge functions (allowlist: crescen.app + localhost variants).
- [ ] 4.8: Handle MP errors with informative messages (not raw MP error body).

**Dependencies**: Task 1

---

## Task 5: Webhook Extension — nutri routing in webhook-mp

**File**: `supabase/functions/webhook-mp/index.ts`

Extend the existing webhook to route nutri payments to `nutri_subscriptions`.

- [ ] 5.1: Add helper functions after existing imports:
  ```typescript
  function isNutriPayment(externalRef: string): boolean {
    const [, planPart] = externalRef.split('|');
    return planPart?.startsWith('nutri_') ?? false;
  }

  const NUTRI_MAX_PATIENTS: Record<string, number> = { starter: 5, growth: 15, pro: 40 };

  function parseNutriPlan(externalRef: string): { nutriId: string; plan: string } {
    const [nutriId, planPart] = externalRef.split('|');
    return { nutriId, plan: planPart.replace('nutri_', '') };
  }
  ```
- [ ] 5.2: In the `subscription_preapproval` block, before the existing upsert to `subscriptions`, add:
  ```typescript
  if (isNutriPayment(externalRef)) {
    const { nutriId, plan } = parseNutriPlan(externalRef);
    // upsert nutri_subscriptions
    await supabase.from('nutri_subscriptions').upsert({
      nutri_id: nutriId,
      status: 'active',
      plan,
      max_patients: NUTRI_MAX_PATIENTS[plan] ?? 5,
      mp_preapproval_id: String(preapprovalId),
      amount: preapproval.auto_recurring?.transaction_amount,
      expires_at: nextPayment.toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'nutri_id' });
    return new Response('ok (nutri)', { status: 200, headers: CORS });
  }
  // existing B2C flow continues...
  ```
- [ ] 5.3: Same pattern in the `payment` block (handle Checkout Pro fallback for nutri).
- [ ] 5.4: Ensure B2C flow is completely unaffected (all existing paths return the same results).

**Dependencies**: Task 1

---

## Task 6: Update nutri-invite — patient redeem grants Pro plan with source='nutri'

**File**: `supabase/functions/nutri-invite/index.ts`

Extend the existing `redeem` action to upsert the patient's subscription.

- [ ] 6.1: In the `redeem` action block, after the successful `nutri_patients` update, add:
  ```typescript
  // Grant patient Pro plan (no Coach) via nutri source
  const expires = new Date();
  expires.setDate(expires.getDate() + 365);
  await supabase.from('subscriptions').upsert({
    user_id: user.id,
    plan: 'pro',
    status: 'active',
    source: 'nutri',
    started_at: new Date().toISOString(),
    expires_at: expires.toISOString(),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
  ```
- [ ] 6.2: Add an `unlink` action to `nutri-invite`:
  - Accepts: `{ action: 'unlink', patient_id: string }`
  - Verifies nutri-patient relationship (nutri_id = user.id)
  - Updates `nutri_patients` row to `status='removed'`
  - Expires patient's subscription: UPDATE `subscriptions` SET `status='expired'`, `expires_at=now()` WHERE `user_id=patient_id` AND `source='nutri'`
  - Returns `{ ok: true }`

**Dependencies**: Task 1

---

## Task 7: Update useSubscription — read source field, suppress B2C paywall

**File**: `src/hooks/useSubscription.ts`

- [ ] 7.1: Add `source: string | null` to the `Subscription` interface.
- [ ] 7.2: In the `load()` function, include `source` in the SELECT query.
- [ ] 7.3: Map `data.source` to `sub.source`.
- [ ] 7.4: Expose `isNutriPatient: boolean` = `sub.source === 'nutri' && sub.status === 'active'`.
- [ ] 7.5: Ensure the B2C paywall (in `ScreenConfig` and anywhere that checks `isActive`) treats `isNutriPatient = true` as an active subscription (no paywall shown).

**Dependencies**: Task 1

---

## Task 8: Screen — NutriCheckoutScreen

**File**: `src/screens/NutriCheckoutScreen.tsx`

Standalone screen showing 3 plan cards + trial CTA.

- [ ] 8.1: Accept props: `onBack: () => void`, `onTrialStarted: () => void`, `currentPlan?: NutriPlan | null`, `trialUsed?: boolean`.
- [ ] 8.2: Render plan cards in a `ScrollView`. Each card (`View` with `bgCard` background, `radius.card` border-radius, `border` border):
  - Plan name (Inter, 700, textPrimary)
  - Price: "$XX.990 CLP/mes" (JetBrains Mono, 800)
  - "Hasta X pacientes" (textSecondary)
  - "+$X.XXX por paciente adicional" (textMuted, small)
  - "Growth" plan: add a visual badge "Más popular" (brand color)
  - Active plan: replace price color with `colors.ok` green, add "Plan actual" label
- [ ] 8.3: If `!trialUsed`, render "Empezar 14 días gratis" button (brand color, full width) above the plan cards.
- [ ] 8.4: Platform guard on plan purchase button: show checkout only on `Platform.OS === 'web'`. On native, show "Suscríbete en crescen.app" + `Linking.openURL`.
- [ ] 8.5: Loading state during checkout creation (spinner inside the tapped plan card).
- [ ] 8.6: Error toast on checkout failure.
- [ ] 8.7: "Empezar trial" calls `useNutriSubscription().startTrial()`, then `onTrialStarted()`.
- [ ] 8.8: Plan card tap calls `nutri-checkout` edge function (via SUPABASE_URL fetch), opens returned URL.

**Dependencies**: Tasks 2, 4

---

## Task 9: Component — NutriPaywall

**File**: `src/screens/NutriPaywall.tsx` (or inline in NutriScreen)

Inline overlay blocking the expired nutri panel.

- [ ] 9.1: Accept props: `reason: 'trial_expired' | 'sub_expired'`, `onCheckout: () => void`.
- [ ] 9.2: Use `StyleSheet.absoluteFillObject` for the overlay (covers full parent).
- [ ] 9.3: Background: `rgba(10, 12, 16, 0.92)` (near-opaque dark).
- [ ] 9.4: Center content: icon (lock SVG monoline), title, subtitle, CTA button.
- [ ] 9.5: Title: "Trial expirado" or "Suscripción vencida" based on `reason`.
- [ ] 9.6: Subtitle: "Ver planes para continuar gestionando tus pacientes."
- [ ] 9.7: CTA: "Ver planes" — brand red button → calls `onCheckout`.
- [ ] 9.8: Ensure `pointerEvents="box-none"` is NOT set — the overlay must block all touches.

**Dependencies**: None

---

## Task 10: Component — InviteCodeModal

**File**: `src/screens/InviteCodeModal.tsx` (or inline in NutriScreen)

Modal for generating and sharing invite codes.

- [ ] 10.1: Accept props: `visible: boolean`, `onClose: () => void`, `onGenerate: (opts?) => Promise<string>`.
- [ ] 10.2: Use React Native `Modal` with `transparent={true}` and `animationType="slide"`.
- [ ] 10.3: Optional pre-fill fields (TextInput): calorie goal (numeric), protein goal (numeric), notes (multiline).
- [ ] 10.4: "Generar código" button (brand red) — calls `onGenerate`, shows loading state, then displays the code.
- [ ] 10.5: Display generated code: `fontFamily: 'JetBrains Mono'`, `fontSize: 32`, `fontWeight: '700'`, `letterSpacing: 6`, centered.
- [ ] 10.6: "Copiar" button uses `expo-clipboard` (`Clipboard.setStringAsync(code)`). Show "Copiado ✓" confirmation for 2s.
- [ ] 10.7: "Compartir" button uses `Share.share({ message: \`Tu código Crescen: ${code}\` })`.
- [ ] 10.8: Close button (✕) top right — calls `onClose`.

**Dependencies**: Task 3

---

## Task 11: Screen — NutriPatientDetail

**File**: `src/screens/NutriPatientDetail.tsx`

Full detail view for a single patient.

- [ ] 11.1: Accept props: `patientId: string`, `onBack: () => void`.
- [ ] 11.2: On mount, call `useNutriInvite().fetchDetail(patientId)`. Show spinner while loading.
- [ ] 11.3: Header: patient name + back button (←). Sub-header: "Última sync: {relative time}" or "Sin sync".
- [ ] 11.4: Profile section (Card): weight, height, age, goal type — read-only, 2-column grid.
- [ ] 11.5: Goals section (Card): editable inputs for calorie_goal and protein_goal (TextInput, numeric). Notes field (multiline). "Guardar" button saves via `updateGoals`. Toast "✓ Guardado" on success.
- [ ] 11.6: Food log section (Card, last 7 days): one row per day showing date, total kcal, total protein. Use JetBrains Mono for the numbers, show a simple progress bar for kcal (vs calorie_goal if set).
- [ ] 11.7: Wearable metrics section (Card, last 7 days): one row per day showing date, recovery %, sleep %, strain. Color code recovery (≥70 ok green, 40-69 warn amber, <40 alert red).
- [ ] 11.8: Error state: if fetch fails or returns 403, show "No tienes acceso a este paciente" with back button.

**Dependencies**: Task 3

---

## Task 12: Screen — NutriScreen (main container)

**File**: `src/screens/NutriScreen.tsx`

Main container for Tab 4. Orchestrates sub-screen navigation.

- [ ] 12.1: Import and use `useNutriSubscription` and `useNutriInvite`.
- [ ] 12.2: Manage internal state: `subScreen: 'list' | 'detail' | 'checkout'`, `selectedPatientId: string | null`, `showInviteModal: boolean`.
- [ ] 12.3: Routing logic:
  - `status === 'none'` → render `NutriCheckoutScreen` (no back, `onTrialStarted` → set subScreen to 'list')
  - `status === 'trial' | 'active'` → render patient list + overlay-free
  - `status === 'expired' | 'cancelled'` → render patient list + `NutriPaywall` overlay
  - `subScreen === 'detail'` → render `NutriPatientDetail`
  - `subScreen === 'checkout'` (from paywall) → render `NutriCheckoutScreen` with back button
- [ ] 12.4: PatientList section:
  - Pass `patients`, `maxPatients`, `loading` from hooks
  - Patient tap → set `selectedPatientId`, `subScreen = 'detail'`
  - Invite button → set `showInviteModal = true`
  - Patient count header: "X/Y pacientes" + plan name badge (e.g. "Starter")
  - Trial badge: if `status === 'trial'`, show "Trial — {daysLeft} días" in amber
- [ ] 12.5: Back button on detail/checkout sub-screens returns to 'list'.
- [ ] 12.6: Android hardware back button support (same pattern as App.tsx).

**Dependencies**: Tasks 2, 3, 8, 9, 10, 11

---

## Task 13: Integration — Wire NutriScreen into App.tsx

**File**: `App.tsx`

Replace the `Linking.openURL` for the nutri tab with the actual `NutriScreen`.

- [ ] 13.1: Import `NutriScreen` from `./src/screens/NutriScreen`.
- [ ] 13.2: Extend the `Tab` type to include `'nutri'` (already done in BottomNav, confirm App.tsx type matches).
- [ ] 13.3: Remove the `if (t === 'nutri') { Linking.openURL(...) }` block in the `BottomNav onChange` handler. Replace with `setActiveTab(t as Tab)`.
- [ ] 13.4: In the tab content render switch/if chain, add case for `activeTab === 'nutri'` → render `<NutriScreen />`.
- [ ] 13.5: Add `'nutri'` to the `titles` record: `nutri: 'Pacientes'`.
- [ ] 13.6: Ensure `showNutri={profile?.isNutri}` is still passed to `BottomNav` (already present, verify it's unchanged).

**Dependencies**: Task 12

---

## Task 14: Patient side — Link to nutri in ScreenConfig

**File**: `src/screens/ConfigScreen.tsx`

Add the "Vincular con nutricionista" section for patient users.

- [ ] 14.1: Add a new card section "Nutricionista" visible only when `profile.isNutri === false` (or undefined).
- [ ] 14.2: If already linked (`isNutriPatient === true` from `useSubscription`): show "Vinculado con nutricionista" status (green dot + text). No input shown.
- [ ] 14.3: If not linked: show a 6-char TextInput (uppercase auto-transform) with a "Vincular" button.
- [ ] 14.4: Tapping "Vincular" calls `nutri-invite` `action='redeem'` with the entered code.
- [ ] 14.5: Success: show "✓ Vinculado" toast, refresh subscription state.
- [ ] 14.6: Error `código no válido`: inline error below input.
- [ ] 14.7: Error `ya vinculado`: show info message (not error).
- [ ] 14.8: Input placeholder: "Código de 6 caracteres" — `autoCapitalize='characters'`, `maxLength=6`.

**Dependencies**: Tasks 6, 7

---

## Task 15: Cleanup — Remove /nutricionista from deploy

**Files**: `scripts/deploy.ps1`, `deploy_output/_redirects` (if any), `deploy_output/nutricionista/`

- [ ] 15.1: In `scripts/deploy.ps1`, remove any lines that copy or reference `nutricionista` files.
- [ ] 15.2: Remove `deploy_output/nutricionista/` directory from version control (add to `.gitignore` or delete).
- [ ] 15.3: In `deploy_output/_redirects`, remove any redirect rules for `/nutricionista*`.
- [ ] 15.4: Verify no references to `crescen.app/nutricionista` remain in source files (grep check).

**Dependencies**: None

---

## Task 16: SQL Migration File

**File**: `scripts/migration_nutri_panel.sql`

Consolidate all DB changes into a single runnable migration file.

- [ ] 16.1: Include all SQL from Task 1 (table creation, RLS, policies, trigger, source column).
- [ ] 16.2: Add `IF NOT EXISTS` guards to all statements for idempotency.
- [ ] 16.3: Include a comment header with date and description.
- [ ] 16.4: Test that the SQL runs cleanly on a fresh DB (no errors).

**Dependencies**: Task 1

---

## Dependency Graph

```
Task 1 (DB)
  ├── Task 2 (useNutriSubscription)
  │     └── Task 8 (NutriCheckoutScreen) ─── Task 12 (NutriScreen) ─── Task 13 (App.tsx wire)
  ├── Task 3 (useNutriInvite)
  │     ├── Task 10 (InviteCodeModal)    ─── Task 12
  │     └── Task 11 (NutriPatientDetail) ── Task 12
  ├── Task 4 (nutri-checkout EF)         ─── Task 8
  ├── Task 5 (webhook-mp extension)
  ├── Task 6 (nutri-invite redeem+unlink)
  └── Task 7 (useSubscription source)    ─── Task 14 (ScreenConfig vincular)

Task 9 (NutriPaywall) ─── Task 12
Task 15 (Cleanup) — independent
Task 16 (SQL migration) ← Task 1
```

## Deployment Notes

After implementation, run these deploy commands:

```cmd
supabase functions deploy nutri-checkout --no-verify-jwt
supabase functions deploy nutri-invite --no-verify-jwt
supabase functions deploy webhook-mp --no-verify-jwt
```

And execute `scripts/migration_nutri_panel.sql` in Supabase SQL Editor.
