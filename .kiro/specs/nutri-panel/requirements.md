# Requirements: Nutri Panel (Tab 4 "Pacientes")

## Introduction

This document defines the functional requirements for the Nutri Panel feature. Requirements are derived from the approved design document. The feature replaces the external `/nutricionista` web page with a fully native in-app experience for nutritionist users.

---

## Requirements

### 1. Nutri Tab Visibility

**User Story**: As a nutritionist user (`is_nutri = true`), I want to see a "Pacientes" tab in the bottom navigation so I can access my patient management panel without leaving the app.

#### Acceptance Criteria

- 1.1: When `profile.isNutri === true`, the BottomNav renders Tab 4 "Pacientes" with the person icon.
- 1.2: When `profile.isNutri === false` or undefined, Tab 4 is not visible.
- 1.3: Tapping Tab 4 renders `NutriScreen` inline in the app (does NOT open an external URL or browser).
- 1.4: All existing tabs (Hoy, Progreso, Coach) continue to function unchanged.

---

### 2. Trial Activation

**User Story**: As a new nutritionist, I want to start a 14-day free trial so I can try the platform before committing to a paid plan.

#### Acceptance Criteria

- 2.1: When a nutri user opens Tab 4 for the first time (no `nutri_subscriptions` row exists), the `NutriCheckoutScreen` is shown.
- 2.2: `NutriCheckoutScreen` shows a "Empezar trial gratis" CTA prominently (above the paid plan cards).
- 2.3: Tapping "Empezar trial gratis" inserts a row into `nutri_subscriptions` with `status='trial'`, `plan='starter'`, `max_patients=5`, `expires_at = now + 14 days`.
- 2.4: After trial activation, `NutriScreen` transitions to showing the patient list immediately (no page reload).
- 2.5: If a `nutri_subscriptions` row already exists (trial used or active plan), the "Empezar trial gratis" button is NOT shown — only the 3 paid plan cards are shown.
- 2.6: Trial badge shows remaining days (e.g. "14 días restantes") in the header of NutriScreen while in trial.

---

### 3. Nutri Subscription Checkout

**User Story**: As a nutritionist, I want to subscribe to a paid plan so I can access the full panel after my trial ends.

#### Acceptance Criteria

- 3.1: `NutriCheckoutScreen` displays 3 plan cards side by side (or stacked): Starter ($14.990/5 pacientes), Growth ($29.990/15 pacientes), Pro ($49.990/40 pacientes).
- 3.2: Each plan card shows: plan name, price in CLP/mes, patient limit, extra per patient price.
- 3.3: The currently active plan (if any) is visually highlighted on the card.
- 3.4: Tapping a plan card calls the `nutri-checkout` edge function with the selected plan.
- 3.5: `nutri-checkout` returns a `checkout_url` which opens in the in-app browser (`WebBrowser.openBrowserAsync`).
- 3.6: On web (`Platform.OS === 'web'`), the URL opens in a new tab (`window.open`).
- 3.7: After returning from checkout, `useNutriSubscription` auto-refreshes (polls every 15s while status is `expired`).
- 3.8: Checkout error states display a readable error message (not a raw JSON dump).

---

### 4. Nutri Paywall

**User Story**: As an expired nutri user, I want to see a clear message telling me my plan expired and offering an upgrade path, so I know what to do next.

#### Acceptance Criteria

- 4.1: When `nutri subscription status === 'expired'` or `'cancelled'`, an overlay (`NutriPaywall`) is rendered over the patient list, blocking interaction.
- 4.2: The paywall shows one of two messages: "Tu trial expiró" (if previously trial) or "Suscripción vencida" (if previously active).
- 4.3: The paywall has a single CTA button: "Ver planes" that navigates to `NutriCheckoutScreen`.
- 4.4: The underlying patient list remains visible but blurred/dimmed behind the overlay (users can see they have data but can't interact).
- 4.5: When `status === 'none'` (never subscribed), `NutriCheckoutScreen` is shown directly (no overlay).

---

### 5. Patient List

**User Story**: As an active nutri, I want to see all my patients and their current status so I can manage them efficiently.

#### Acceptance Criteria

- 5.1: PatientList renders one card per patient relationship (active + pending).
- 5.2: Active patient cards show: patient name, goal type (Déficit/Mantener/Superávit), last wearable sync date.
- 5.3: Pending invite cards show: invite code in large monospace text, creation date, and a copy button.
- 5.4: The header shows a patient count indicator: "X/Y pacientes" where Y is `max_patients`.
- 5.5: When `canAddPatient === true`, the "Invitar paciente" button is enabled.
- 5.6: When `patientCount >= maxPatients`, the "Invitar paciente" button is disabled and shows a tooltip: "Límite alcanzado. Mejora tu plan."
- 5.7: Empty state (no patients yet) shows: "Invita a tu primer paciente" with the invite button.
- 5.8: Pull-to-refresh refreshes the patient list.

---

### 6. Invite Code Generation

**User Story**: As a nutri, I want to generate invite codes for my patients so they can link to my account without going through individual checkouts.

#### Acceptance Criteria

- 6.1: Tapping "Invitar paciente" opens the `InviteCodeModal`.
- 6.2: `InviteCodeModal` has optional fields: calorie goal (kcal), protein goal (g), notes (free text).
- 6.3: Tapping "Generar código" calls `nutri-invite` with `action='generate'` (plus optional goals/notes).
- 6.4: The generated code is displayed in large JetBrains Mono text (≥28px), uppercase, 6 characters.
- 6.5: A "Copiar código" button copies the code to the clipboard (using `expo-clipboard`).
- 6.6: A "Compartir" button opens the native share sheet with text: "Tu código de Crescen: {CODE}".
- 6.7: After generating a code, the modal can be closed and the patient list refreshes to show the pending invite.
- 6.8: If the user is at the patient limit, the generate button is disabled with the message "Límite alcanzado".

---

### 7. Patient Code Redemption (Patient side)

**User Story**: As a patient user, I want to enter an invite code from my nutritionist so my data is shared with them automatically.

#### Acceptance Criteria

- 7.1: In `ScreenConfig` (patient's settings), a section "Vincular con nutricionista" is visible when `is_nutri === false`.
- 7.2: The section has a 6-character text input for the invite code and a "Vincular" button.
- 7.3: Tapping "Vincular" calls `nutri-invite` with `action='redeem'` and the entered code.
- 7.4: On success, a toast confirms: "Vinculado con tu nutricionista".
- 7.5: On error (`code not found`), the input shows an inline error: "Código no válido o ya usado".
- 7.6: On error (`already linked`), shows: "Ya estás vinculado con este nutricionista".
- 7.7: On successful redemption, the patient's `subscriptions` row is upserted with `plan='pro'`, `status='active'`, `source='nutri'`.
- 7.8: The patient's paywall is suppressed while `source='nutri'` is active (they can use the app without their own subscription).

---

### 8. Patient Detail View

**User Story**: As a nutri, I want to see a patient's full data (food logs, wearable metrics, goals) so I can give personalized advice.

#### Acceptance Criteria

- 8.1: Tapping a patient card navigates to `NutriPatientDetail`.
- 8.2: Detail view shows patient profile: name, weight (kg), height (cm), age, goal type.
- 8.3: Detail view shows editable goals: calorie goal (kcal input) and protein goal (g input).
- 8.4: Goals are saved via `nutri-invite` `action='update_goals'` when the nutri taps "Guardar".
- 8.5: Detail view shows 7-day food log summary: daily kcal and protein as a simple bar representation (one row per day).
- 8.6: Detail view shows 7-day wearable metrics: recovery %, sleep %, strain value — one row per day.
- 8.7: Last wearable sync date is shown in the header ("Última sync: hace 3h" or "Sin sync").
- 8.8: A back button returns to the patient list.
- 8.9: Loading state renders a spinner while data is fetching.
- 8.10: Error state (no relationship, access denied) shows: "No tienes acceso a este paciente".

---

### 9. Patient Unlink

**User Story**: As a nutri, I want to remove a patient from my list so inactive patients don't count against my plan limit.

#### Acceptance Criteria

- 9.1: Each active patient card has a "Desvincular" option (accessible via a long-press menu or a button in the patient detail).
- 9.2: A confirmation dialog asks: "¿Desvincular a {name}? Su suscripción Crescen quedará sin efecto."
- 9.3: On confirmation, `nutri_patients` row is updated to `status='removed'`.
- 9.4: The patient's nutri-sourced subscription is expired (`subscriptions.status='expired'` where `source='nutri'`).
- 9.5: The patient is removed from the nutri's list immediately.
- 9.6: The nutri's patient count decreases accordingly.

---

### 10. Webhook: Nutri Payment Routing

**User Story**: As the system, when a nutri pays via MercadoPago, the `nutri_subscriptions` table must be updated correctly.

#### Acceptance Criteria

- 10.1: `nutri-checkout` creates a MercadoPago preapproval with `external_reference = '{nutri_id}|nutri_{plan}'`.
- 10.2: `webhook-mp` detects the `nutri_` prefix in the plan part of `external_reference` and routes to the nutri flow.
- 10.3: On `subscription_preapproval` with `status='authorized'`: upserts `nutri_subscriptions` with `status='active'`, correct plan, correct `max_patients`.
- 10.4: On payment approval: same upsert logic (handles Checkout Pro flow as fallback).
- 10.5: B2C payments (without `nutri_` prefix) are NOT affected by this change.
- 10.6: Max patients mapping is enforced: starter→5, growth→15, pro→40.

---

### 11. Remove External /nutricionista Page

**User Story**: As the product, the external `/nutricionista` web page is deprecated and all functionality moves to the in-app panel.

#### Acceptance Criteria

- 11.1: `App.tsx` no longer calls `Linking.openURL('https://crescen.app/nutricionista')` on nutri tab tap.
- 11.2: The `deploy_output/nutricionista/` folder is removed from the deployment.
- 11.3: Any redirects or references to `/nutricionista` are cleaned up from deploy scripts and `_redirects`.
- 11.4: The `deploy.ps1` script no longer copies or references the nutricionista page.

---

### 12. Source Column on Subscriptions Table

**User Story**: As the system, patient subscriptions sourced from a nutritionist must be distinguishable from self-purchased subscriptions.

#### Acceptance Criteria

- 12.1: `subscriptions` table has a `source` column (type: `text`, nullable, default `null`).
- 12.2: When a patient redeems a nutri invite, their subscription is upserted with `source='nutri'`.
- 12.3: `useSubscription` hook reads the `source` field and exposes it.
- 12.4: When `source='nutri'`, the B2C paywall is suppressed (patient can use the app without their own subscription being active).
- 12.5: When a nutri unlinks a patient, the patient's subscription with `source='nutri'` is immediately expired.
