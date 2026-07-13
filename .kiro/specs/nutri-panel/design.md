# Design Document: Nutri Panel (Tab 4 "Pacientes")

## Overview

The Nutri Panel replaces the current external web page at `/nutricionista` with a native in-app experience as Tab 4 ("Pacientes"). It is visible only to users with `is_nutri = true` in their profile. The panel includes: a patient list with invite code generation, patient detail views with goals/food logs/wearable metrics, a nutri-specific checkout flow (3 plans + 14-day trial), and an inline paywall when the trial or subscription expires.

The system introduces a separate subscription model (`nutri_subscriptions`) independent of the B2C `subscriptions` table, a new edge function `nutri-checkout` for MercadoPago preapproval creation, and webhook routing to distinguish nutri payments via `external_reference` format `{nutri_id}|nutri_{plan}`.

## Architecture

```mermaid
graph TD
    subgraph App ["React Native App"]
        BN[BottomNav] -->|Tab 4| NS[NutriScreen]
        NS --> PL[PatientList]
        NS --> PW[NutriPaywall]
        NS --> IC[InviteCodeModal]
        NS --> PD[NutriPatientDetail]
        NS --> CS[NutriCheckoutScreen]
    end

    subgraph Hooks ["Hooks Layer"]
        UNS[useNutriSubscription]
        UNI[useNutriInvite]
    end

    subgraph Edge ["Supabase Edge Functions"]
        NI[nutri-invite]
        NC[nutri-checkout]
        WH[webhook-mp]
    end

    subgraph DB ["Supabase Tables"]
        NS_T[nutri_subscriptions]
        NP[nutri_patients]
        PR[profiles]
        SUB[subscriptions]
    end

    NS --> UNS
    NS --> UNI
    PD --> UNI
    CS --> NC
    UNS --> NS_T
    UNI --> NI
    NC --> MP[MercadoPago API]
    WH --> NS_T
    WH --> SUB
    NI --> NP
```

## Sequence Diagrams

### Trial Activation Flow

```mermaid
sequenceDiagram
    participant U as Nutri User
    participant App as NutriScreen
    participant Hook as useNutriSubscription
    participant DB as Supabase

    U->>App: Taps "Pacientes" tab (first time)
    App->>Hook: Check nutri subscription
    Hook->>DB: SELECT from nutri_subscriptions WHERE nutri_id = user.id
    DB-->>Hook: null (no record)
    Hook-->>App: status = 'none'
    App->>App: Show NutriCheckoutScreen
    U->>App: Taps "Empezar trial gratis"
    App->>DB: INSERT nutri_subscriptions (status: 'trial', plan: 'starter', max_patients: 5, expires_at: now+14d)
    DB-->>App: OK
    App->>App: Render PatientList (empty state)
```

### Patient Invite & Link Flow

```mermaid
sequenceDiagram
    participant N as Nutri
    participant App as NutriScreen
    participant EF as nutri-invite
    participant DB as Supabase
    participant P as Patient App

    N->>App: Taps "Invitar paciente"
    App->>EF: POST { action: 'generate' }
    EF->>DB: INSERT nutri_patients (status: pending, invite_code)
    DB-->>EF: { code: 'AB3X9K' }
    EF-->>App: { ok: true, code: 'AB3X9K' }
    App->>App: Show code in modal (copyable)

    P->>P: Enters code in patient app
    P->>EF: POST { action: 'redeem', code: 'AB3X9K' }
    EF->>DB: UPDATE nutri_patients SET patient_id, status='active'
    EF->>DB: UPSERT subscriptions (patient_id, plan: 'pro', source: 'nutri')
    DB-->>EF: OK
    EF-->>P: { ok: true }
```

### Nutri Checkout Flow

```mermaid
sequenceDiagram
    participant N as Nutri
    participant App as NutriCheckoutScreen
    participant EF as nutri-checkout
    participant MP as MercadoPago
    participant WH as webhook-mp
    participant DB as Supabase

    N->>App: Selects plan (e.g. Growth)
    App->>EF: POST { plan: 'growth' }
    EF->>MP: POST /preapproval { external_reference: '{nutri_id}|nutri_growth' }
    MP-->>EF: { init_point: 'https://mp.com/...' }
    EF-->>App: { checkout_url }
    App->>App: Open browser (WebBrowser.openBrowserAsync)
    N->>MP: Completes payment

    MP->>WH: Webhook notification (subscription_preapproval)
    WH->>MP: GET /preapproval/{id}
    MP-->>WH: { status: 'authorized', external_reference: '{nutri_id}|nutri_growth' }
    WH->>WH: Detect 'nutri_' prefix → route to nutri_subscriptions
    WH->>DB: UPSERT nutri_subscriptions (status: 'active', plan: 'growth', max_patients: 15)
    DB-->>WH: OK
```

## Components and Interfaces

### Component 1: NutriScreen

**Purpose**: Main container for Tab 4. Manages navigation between sub-screens and renders the paywall overlay when subscription is expired.

```typescript
interface NutriScreenProps {
  onBack?: () => void;
}

type NutriSubScreen = 'list' | 'detail' | 'checkout';

// Internal state
interface NutriScreenState {
  subScreen: NutriSubScreen;
  selectedPatientId: string | null;
}
```

**Responsibilities**:
- Fetch nutri subscription status via `useNutriSubscription`
- Render PatientList when subscription is active/trial
- Render NutriPaywall overlay when subscription is expired/none
- Navigate to NutriPatientDetail on patient tap
- Navigate to NutriCheckoutScreen from paywall or settings

### Component 2: PatientList

**Purpose**: Displays the nutri's patients (active + pending invites) with summary metrics.

```typescript
interface PatientListProps {
  patients: NutriPatient[];
  maxPatients: number;
  onPatientTap: (patientId: string) => void;
  onInvite: () => void;
  loading: boolean;
}

interface NutriPatient {
  id: string;
  status: 'pending' | 'active' | 'removed';
  invite_code: string | null;
  patient: {
    id: string;
    name: string;
    weight: number;
    goal: string;
  } | null;
  calorie_goal: number | null;
  protein_goal: number | null;
  notes: string | null;
  created_at: string;
}
```

**Responsibilities**:
- Render patient cards with name, last sync status, goal adherence
- Show pending invites with visible code
- Show "Invitar paciente" button (disabled when at max_patients)
- Show patient count indicator (e.g. "3/5 pacientes")

### Component 3: NutriPatientDetail

**Purpose**: Displays full detail for one patient: profile, goals editor, food logs chart, wearable metrics.

```typescript
interface NutriPatientDetailProps {
  patientId: string;
  onBack: () => void;
}

interface PatientDetail {
  profile: {
    name: string;
    weight: number;
    height: number;
    age: number;
    goal: string;
    prot_kg: number;
  };
  goals: {
    calorie_goal: number | null;
    protein_goal: number | null;
  };
  food_logs: FoodLogEntry[];
  wearable_metrics: WearableMetric[];
  connection: {
    last_sync_at: string | null;
    provider: string;
    status: string;
  } | null;
}

interface FoodLogEntry {
  date: string;
  name: string;
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  gr: number;
}

interface WearableMetric {
  metric_date: string;
  calories_burned: number;
  recovery_value: number;
  sleep_value: number;
  strain_value: number;
}
```

**Responsibilities**:
- Fetch patient detail via `nutri-invite` action `detail`
- Render editable goals (calorie_goal, protein_goal, notes)
- Render 7-day food log summary (daily totals as bar chart)
- Render wearable metrics (recovery/sleep/strain trend)
- Save goal changes via `nutri-invite` action `update_goals`

### Component 4: NutriCheckoutScreen

**Purpose**: Displays 3 plan cards with pricing and a "Start free trial" button.

```typescript
interface NutriCheckoutScreenProps {
  onBack: () => void;
  onTrialStarted: () => void;
  currentPlan?: NutriPlan | null;
}

type NutriPlan = 'starter' | 'growth' | 'pro';

interface PlanCard {
  plan: NutriPlan;
  name: string;
  price: number;       // CLP/month
  patients: number;
  extraPerPatient: number;
}
```

**Responsibilities**:
- Render 3 plan cards with pricing info
- Handle "Empezar trial gratis" (14 days, starter plan)
- Handle plan selection → call `nutri-checkout` edge function → open browser
- Show current plan highlighted if already subscribed

### Component 5: NutriPaywall

**Purpose**: Overlay shown inline when nutri subscription is expired. Blocks access to the patient list.

```typescript
interface NutriPaywallProps {
  daysLeft?: number;  // If trial, show remaining days
  onCheckout: () => void;
}
```

**Responsibilities**:
- Render semi-transparent overlay on top of NutriScreen content
- Show messaging: "Tu trial expiró" or "Suscripción vencida"
- CTA button linking to NutriCheckoutScreen
- Block interaction with underlying PatientList

### Component 6: InviteCodeModal

**Purpose**: Modal to generate and display a 6-character invite code.

```typescript
interface InviteCodeModalProps {
  visible: boolean;
  onClose: () => void;
  onGenerate: (opts?: { calorie_goal?: number; protein_goal?: number; notes?: string }) => Promise<string>;
}
```

**Responsibilities**:
- Optional fields: calorie_goal, protein_goal, notes (pre-set goals for new patient)
- Generate button → calls nutri-invite `generate` action
- Display generated code in large monospace text
- Copy-to-clipboard button
- Share button (native share sheet)

## Data Models

### NutriSubscription (table: `nutri_subscriptions`)

```typescript
interface NutriSubscription {
  id: string;
  nutri_id: string;             // FK → auth.users
  status: 'trial' | 'active' | 'expired' | 'cancelled';
  plan: NutriPlan;              // 'starter' | 'growth' | 'pro'
  max_patients: number;         // 5 | 15 | 40
  amount: number | null;        // 14990 | 29990 | 49990 (null for trial)
  mp_preapproval_id: string | null;
  started_at: string;
  expires_at: string;
  updated_at: string;
}
```

**Validation Rules**:
- `status` must be one of: trial, active, expired, cancelled
- `plan` must be one of: starter, growth, pro
- `max_patients` must match plan: starter=5, growth=15, pro=40
- `expires_at` for trial = `started_at` + 14 days
- One active record per `nutri_id` (UNIQUE constraint)

### NutriPatient (table: `nutri_patients`)

```typescript
interface NutriPatientRow {
  id: string;
  nutri_id: string;             // FK → auth.users
  patient_id: string | null;    // FK → auth.users (null when pending)
  invite_code: string;
  status: 'pending' | 'active' | 'removed';
  calorie_goal: number | null;
  protein_goal: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}
```

**Validation Rules**:
- `invite_code` is 6 uppercase alphanumeric (no I, O, 0, 1)
- `patient_id` is null when status is 'pending'
- `patient_id` is NOT null when status is 'active'
- A patient can only be active with one nutri at a time

## Key Functions with Formal Specifications

### Hook: useNutriSubscription

```typescript
function useNutriSubscription(): {
  sub: NutriSubscription | null;
  loading: boolean;
  status: 'trial' | 'active' | 'expired' | 'cancelled' | 'none';
  daysLeft: number;
  canAddPatient: boolean;
  patientCount: number;
  maxPatients: number;
  startTrial: () => Promise<void>;
  refresh: () => Promise<void>;
}
```

**Preconditions:**
- User must be authenticated
- User must have `is_nutri = true` in profiles

**Postconditions:**
- If no `nutri_subscriptions` row exists → status = 'none'
- If trial and `expires_at > now` → status = 'trial', daysLeft = ceil((expires_at - now) / 86400000)
- If trial and `expires_at <= now` → status = 'expired'
- `canAddPatient` = patientCount < maxPatients AND (status === 'trial' || status === 'active')

### Hook: useNutriInvite

```typescript
function useNutriInvite(): {
  patients: NutriPatient[];
  loading: boolean;
  generate: (opts?: { calorie_goal?: number; protein_goal?: number; notes?: string }) => Promise<string>;
  fetchDetail: (patientId: string, days?: number) => Promise<PatientDetail>;
  updateGoals: (patientId: string, goals: { calorie_goal?: number; protein_goal?: number; notes?: string }) => Promise<void>;
  refresh: () => Promise<void>;
}
```

**Preconditions:**
- User must be authenticated with `is_nutri = true`
- For `generate`: nutri subscription must be active/trial AND patientCount < maxPatients

**Postconditions:**
- `generate` returns a 6-character code string
- `fetchDetail` returns full patient data including food logs and wearable metrics
- `updateGoals` persists goal changes to `nutri_patients` table

### Edge Function: nutri-checkout

```typescript
// POST /functions/v1/nutri-checkout
// Body: { plan: 'starter' | 'growth' | 'pro' }
// Response: { checkout_url: string; preapproval_id: string }

interface NutriCheckoutRequest {
  plan: NutriPlan;
}

interface NutriCheckoutResponse {
  checkout_url: string;
  preapproval_id: string;
}
```

**Preconditions:**
- Authenticated user with `is_nutri = true`
- `plan` must be one of: starter, growth, pro

**Postconditions:**
- Creates MercadoPago preapproval with `external_reference = '{nutri_id}|nutri_{plan}'`
- Returns valid `checkout_url` (MercadoPago init_point)
- Amount matches plan: starter=14990, growth=29990, pro=49990

### Webhook Extension: nutri routing in webhook-mp

```typescript
// In webhook-mp/index.ts, after parsing external_reference:
// If format is '{userId}|nutri_{plan}' → route to nutri_subscriptions
// If format is '{userId}|{plan}' (no 'nutri_' prefix) → existing B2C flow

function isNutriPayment(externalRef: string): boolean {
  const [, planPart] = externalRef.split('|');
  return planPart?.startsWith('nutri_');
}

function parseNutriPlan(externalRef: string): { nutriId: string; plan: NutriPlan } {
  const [nutriId, planPart] = externalRef.split('|');
  const plan = planPart.replace('nutri_', '') as NutriPlan;
  return { nutriId, plan };
}
```

**Preconditions:**
- Webhook signature is verified
- Payment status is 'authorized' or 'approved'

**Postconditions:**
- If nutri payment: upserts `nutri_subscriptions` with status='active', correct plan/max_patients
- If B2C payment: existing flow unchanged (upserts `subscriptions`)
- Max patients mapping: starter→5, growth→15, pro→40

## Algorithmic Pseudocode

### Patient Link on Code Redeem

```typescript
// When patient redeems code, they get Pro plan automatically (source='nutri')
async function handleRedeem(patientId: string, nutriId: string): Promise<void> {
  // 1. Activate nutri-patient relationship
  await supabase.from('nutri_patients')
    .update({ patient_id: patientId, status: 'active', updated_at: new Date().toISOString() })
    .eq('nutri_id', nutriId)
    .eq('invite_code', code)
    .eq('status', 'pending');

  // 2. Grant patient Pro plan (without AI Coach) via nutri source
  const expires = new Date();
  expires.setDate(expires.getDate() + 365); // Long expiry, tied to nutri subscription

  await supabase.from('subscriptions').upsert({
    user_id: patientId,
    plan: 'pro',
    status: 'active',
    source: 'nutri',
    started_at: new Date().toISOString(),
    expires_at: expires.toISOString(),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
}
```

### Patient Unlink (Nutri removes patient)

```typescript
async function handleUnlink(nutriId: string, patientId: string): Promise<void> {
  // 1. Mark relationship as removed
  await supabase.from('nutri_patients')
    .update({ status: 'removed', updated_at: new Date().toISOString() })
    .eq('nutri_id', nutriId)
    .eq('patient_id', patientId)
    .eq('status', 'active');

  // 2. Expire patient's nutri-sourced subscription
  await supabase.from('subscriptions')
    .update({ status: 'expired', expires_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('user_id', patientId)
    .eq('source', 'nutri');
  // Patient now sees B2C paywall (trial already used)
}
```

### Subscription Expiry Check

```typescript
function computeNutriSubStatus(sub: NutriSubscription | null): {
  status: 'trial' | 'active' | 'expired' | 'cancelled' | 'none';
  daysLeft: number;
  canAccess: boolean;
} {
  if (!sub) return { status: 'none', daysLeft: 0, canAccess: false };

  const now = new Date();
  const expires = new Date(sub.expires_at);
  const daysLeft = Math.max(0, Math.ceil((expires.getTime() - now.getTime()) / 86400000));

  if (sub.status === 'cancelled') {
    return { status: 'cancelled', daysLeft: 0, canAccess: false };
  }

  if (expires <= now) {
    return { status: 'expired', daysLeft: 0, canAccess: false };
  }

  if (sub.status === 'trial') {
    return { status: 'trial', daysLeft, canAccess: true };
  }

  return { status: 'active', daysLeft, canAccess: true };
}
```

## Example Usage

```typescript
// In App.tsx — tab navigation update
const showNutri = profile?.is_nutri === true;

// NutriScreen renders based on subscription status
function NutriScreen() {
  const { status, daysLeft, canAddPatient, maxPatients, patientCount, startTrial } = useNutriSubscription();
  const { patients, generate, loading } = useNutriInvite();
  const [subScreen, setSubScreen] = useState<'list' | 'detail' | 'checkout'>('list');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);

  // First visit: no subscription → show checkout
  if (status === 'none') {
    return <NutriCheckoutScreen onTrialStarted={() => {}} onBack={() => {}} />;
  }

  // Expired → show paywall overlay
  if (status === 'expired' || status === 'cancelled') {
    return (
      <View style={{ flex: 1 }}>
        <PatientList patients={patients} maxPatients={maxPatients} loading={loading}
          onPatientTap={() => {}} onInvite={() => {}} />
        <NutriPaywall daysLeft={0} onCheckout={() => setSubScreen('checkout')} />
      </View>
    );
  }

  // Active or trial → show patient list
  return (
    <PatientList
      patients={patients}
      maxPatients={maxPatients}
      loading={loading}
      onPatientTap={(id) => { setSelectedPatientId(id); setSubScreen('detail'); }}
      onInvite={() => { /* show InviteCodeModal */ }}
    />
  );
}
```

## Error Handling

### Error Scenario 1: Trial Already Used

**Condition**: Nutri tries to start trial but already has a `nutri_subscriptions` record
**Response**: Show NutriCheckoutScreen directly (skip trial option)
**Recovery**: User must select a paid plan

### Error Scenario 2: Max Patients Reached

**Condition**: Nutri tries to generate invite code but active patients >= max_patients
**Response**: Disable "Invitar paciente" button, show "Límite alcanzado. Mejora tu plan."
**Recovery**: Link to NutriCheckoutScreen to upgrade plan

### Error Scenario 3: Invite Code Already Redeemed

**Condition**: Patient enters a code that was already used or expired
**Response**: `nutri-invite` returns `{ error: 'Código no válido o ya usado' }` with status 404
**Recovery**: Patient asks nutri for a new code

### Error Scenario 4: Webhook Payment Failure

**Condition**: MercadoPago webhook arrives but payment is not approved
**Response**: Do not update `nutri_subscriptions`, return 200 to MP
**Recovery**: Nutri must retry payment; subscription stays expired

### Error Scenario 5: Patient Already Linked

**Condition**: Patient tries to redeem code but is already active with same nutri
**Response**: `nutri-invite` returns `{ error: 'Ya estás vinculado con este nutricionista' }` with status 409
**Recovery**: No action needed

## Testing Strategy

### Unit Testing Approach

- Test `computeNutriSubStatus` with various date/status combinations
- Test `isNutriPayment` and `parseNutriPlan` parsing logic
- Test plan-to-maxPatients mapping
- Test invite code generation (length, character set)

### Property-Based Testing Approach

**Property Test Library**: fast-check (already compatible with Jest in project)

- Subscription status computation is deterministic for any date/subscription combination
- Invite code format always satisfies constraints (6 chars, valid character set)
- Nutri payment routing correctly distinguishes nutri vs B2C for any external_reference format
- Patient count never exceeds max_patients for any sequence of generate/redeem operations

### Integration Testing Approach

- Test `nutri-checkout` edge function creates valid MercadoPago preapproval
- Test webhook correctly routes nutri payments to `nutri_subscriptions`
- Test full invite flow: generate → redeem → patient gets Pro plan

## Performance Considerations

- `useNutriSubscription` caches subscription state and only re-fetches on app foreground or after checkout
- Patient list fetches only on mount and pull-to-refresh (not polling)
- Patient detail fetches 7 days of food_logs by default (configurable via `days` param)
- NutriPaywall overlay uses absolute positioning — no re-render of underlying list

## Security Considerations

- All edge functions verify `is_nutri = true` before granting nutri-specific actions
- Patient data access requires verified nutri-patient relationship in `nutri_patients` table
- Webhook signature verification (existing `verifyWebhookSignature`) applies to nutri payments
- Invite codes expire implicitly (pending codes with no redeem can be cleaned via cron)
- RLS on `nutri_subscriptions`: nutri can only read/write their own row
- RLS on `nutri_patients`: nutri can only see their own patients; patient can see their own links

## Dependencies

- `expo-web-browser` — opening MercadoPago checkout URL
- `expo-clipboard` — copying invite codes
- `react-native-svg` — icons in nutri UI
- `@supabase/supabase-js` — database queries and auth
- Existing: `useAuth`, `useAppStorage`, `supabaseClient`
