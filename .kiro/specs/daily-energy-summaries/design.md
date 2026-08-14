# Design Document — Daily Energy Summaries

## Overview

Daily Energy Summaries introduces a pre-aggregated daily energy summary table and client-side Day Closure Engine that solves three problems: historical reclassification (#56-17), provider-agnostic day abstraction (#56-08), and PROGRESO performance (#56-05). Each closed day persists the INSUMOS (kcal_burned, kcal_ingested, goal, balance_min, balance_max) active at that time, so history never changes when the user modifies their current configuration. The classified zone is always derived at render time using `classifyEnergyBalance`.

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        React Native App                              │
│                                                                      │
│  ┌──────────────────┐   ┌───────────────────┐   ┌────────────────┐ │
│  │  DayClosureProvider │   │  useSummaryService │   │ ProgresoScreen │ │
│  │  (Day_Closure_Engine)│   │  (Summary_Service) │   │                │ │
│  └────────┬─────────┘   └────────┬──────────┘   └───────┬────────┘ │
│           │                       │                       │          │
│           ▼                       ▼                       ▼          │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │              useAppStorage (profile, goal, ranges)            │   │
│  └──────────────────────────────────────────────────────────────┘   │
│           │                       │                       │          │
│  ┌────────┴────────┐    ┌────────┴────────┐     ┌────────┴───────┐ │
│  │ useWearableMetrics│    │   useFoodLog    │     │  offlineCache  │ │
│  └─────────────────┘    └─────────────────┘     └────────────────┘ │
│                                                                      │
└──────────────────────────────────────┬──────────────────────────────┘
                                       │
                                       ▼
                          ┌─────────────────────────┐
                          │   Supabase (PostgreSQL)  │
                          │                         │
                          │  daily_energy_summaries │
                          │  wearable_daily_metrics │
                          │  food_logs              │
                          │  profiles               │
                          └─────────────────────────┘
```

## Components and Interfaces

### Component Responsibilities

| Component | Role |
|-----------|------|
| **DayClosureProvider** | React Context Provider wrapping the app. Runs closure logic on mount, foreground, sync completion, and config change. |
| **useSummaryService** | Hook exposing CRUD operations on `daily_energy_summaries`. Handles upsert, closure, and query with caching. |
| **ProgresoScreen** | Reads closed summaries + live current day from context. Derives zone at render time via `classifyEnergyBalance`. |
| **useWearableMetrics** | Existing hook — source of `kcal_burned` and cycle metadata. Emits events on sync completion. |
| **useFoodLog** | Existing hook — source of `kcal_ingested` per `dateKey`. |
| **useAppStorage** | Existing hook — source of `goal`, `balanceMin`, `balanceMax` (active configuration). |
| **offlineCache** | Existing module — extended with summary cache read/write helpers. |

---

## Data Models

### 2.1 Migration File

**Path:** `supabase/migrations/20260729_daily_energy_summaries.sql`

```sql
-- Migration: daily_energy_summaries
-- Description: Pre-aggregated daily energy summary for PROGRESO performance,
--              historical integrity, and provider-agnostic day abstraction.

CREATE TABLE daily_energy_summaries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider        TEXT NOT NULL,  -- 'whoop' | 'apple' | 'health_connect' | 'manual'
  window_start    TIMESTAMPTZ NOT NULL,
  window_end      TIMESTAMPTZ,    -- NULL only for active Whoop cycle
  derived_date    DATE NOT NULL,
  kcal_burned     NUMERIC,
  kcal_ingested   NUMERIC,
  goal            TEXT NOT NULL,
  balance_min     NUMERIC NOT NULL,
  balance_max     NUMERIC NOT NULL,
  caloric_target  NUMERIC,        -- nullable, for future #56-18
  is_closed       BOOLEAN NOT NULL DEFAULT FALSE,
  closed_at       TIMESTAMPTZ,
  origin          TEXT NOT NULL DEFAULT 'live',  -- 'live' | 'backfill'
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, derived_date),
  CHECK (provider IN ('whoop', 'apple', 'health_connect', 'manual')),
  CHECK (kcal_burned IS NULL OR kcal_burned >= 0),
  CHECK (kcal_ingested IS NULL OR kcal_ingested >= 0),
  CHECK (balance_min < balance_max),
  CHECK (goal IN ('deficit', 'manten', 'super')),
  CHECK (NOT is_closed OR closed_at IS NOT NULL),
  CHECK (NOT (provider = 'whoop' AND is_closed = FALSE AND window_end IS NOT NULL))
);

-- Comments for documentation
COMMENT ON COLUMN daily_energy_summaries.derived_date IS
  'Whoop: cycleToDateKey(window_start + 12h → local date). Apple/HC: calendar date of window_start in user local TZ. Manual: user-provided date.';

COMMENT ON COLUMN daily_energy_summaries.window_end IS
  'NULL only when provider=whoop AND is_closed=FALSE (active cycle). All other cases must have a value.';

COMMENT ON COLUMN daily_energy_summaries.caloric_target IS
  'Reserved for #56-18 (nutritionist patient caloric targets). Not used in v1.';

-- Performance index for PROGRESO queries (user + date DESC)
CREATE INDEX idx_summaries_user_date
  ON daily_energy_summaries (user_id, derived_date DESC);

-- Trigger: auto-update updated_at
CREATE OR REPLACE FUNCTION update_summary_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_summary_updated_at
  BEFORE UPDATE ON daily_energy_summaries
  FOR EACH ROW EXECUTE FUNCTION update_summary_updated_at();

-- Immutability trigger: prevents client (authenticated role) from modifying closed summaries.
-- Service role (used by migrations, edge functions, and manual corrections) is exempt.
-- This is the intended path for data corrections when errors are discovered post-closure.
CREATE OR REPLACE FUNCTION prevent_closed_summary_update()
RETURNS TRIGGER AS $$
BEGIN
  -- Allow service_role to bypass (for migrations, backfills, and data corrections)
  IF current_setting('role') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF OLD.is_closed = TRUE THEN
    RAISE EXCEPTION 'Cannot modify a closed daily energy summary (derived_date: %)', OLD.derived_date;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_closed_update
  BEFORE UPDATE ON daily_energy_summaries
  FOR EACH ROW EXECUTE FUNCTION prevent_closed_summary_update();

-- Row Level Security
ALTER TABLE daily_energy_summaries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own summaries"
  ON daily_energy_summaries FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own summaries"
  ON daily_energy_summaries FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own open summaries"
  ON daily_energy_summaries FOR UPDATE
  USING (auth.uid() = user_id);
  -- Note: the immutability trigger handles the closed-row enforcement.
  -- RLS only ensures user isolation.
```

### 2.2 Relationship with wearable_daily_metrics

| Aspect | `wearable_daily_metrics` | `daily_energy_summaries` |
|--------|--------------------------|--------------------------|
| Nature | Raw sync log from wearable | Business aggregate (frozen on closure) |
| Mutability | Mutable while syncing | Immutable after `is_closed = TRUE` |
| Calories | Source of truth for active day | Snapshotted value (self-contained) |
| JOINs needed | Yes (for current day live) | No (PROGRESO reads directly) |
| If discrepancy | Manda for current day | Manda for closed days |

### 2.3 Consumption Aggregation

```
kcal_ingested = SUM(food_logs.kcal) WHERE food_logs.date = derived_date
```

- Uses `food_logs.date` (DATE match), NOT temporal window overlap.
- Known structural limitation: `food_logs` lacks a `consumed_at` timestamp.
- **Tech debt:** Add `consumed_at TIMESTAMPTZ` to `food_logs` to enable true window-based aggregation.
- This does NOT introduce a new error — same mechanism the app uses today.

---

## Day Closure Engine

### 3.1 Location & Runtime

The Day Closure Engine runs **client-side** inside `DayClosureProvider`, a React Context Provider that wraps the app tree above `ProgresoScreen`.

```typescript
// src/providers/DayClosureProvider.tsx
export function DayClosureProvider({ children }: { children: React.ReactNode }) {
  // ... closure logic
  return (
    <DayClosureContext.Provider value={contextValue}>
      {children}
    </DayClosureContext.Provider>
  );
}
```

### 3.2 Triggers

The engine runs on these events:

| Event | Trigger Mechanism |
|-------|-------------------|
| **App foreground** | `AppState` listener (`inactive/background` → `active`) |
| **Sync completion** | Callback from `useWearableMetrics` after successful data fetch |
| **Config change** | `useAppStorage.saveProfile()` calls closure before applying new config |
| **Manual refresh** | Pull-to-refresh on ProgresoScreen |

### 3.3 Processing Order

```
1. Fetch all unclosed summaries: SELECT * FROM daily_energy_summaries
   WHERE user_id = ? AND is_closed = FALSE ORDER BY derived_date ASC

2. For each unclosed row (chronological):
   a. Determine if eligible for closure (provider-specific rule)
   b. If eligible:
      - Snapshot current kcal_burned from wearable_daily_metrics (or NULL)
      - Snapshot current kcal_ingested from food_logs.date = derived_date
      - The goal/balance_min/balance_max were already written at row creation
      - Set is_closed = TRUE, closed_at = NOW(), window_end (if not set)
   c. If NOT eligible: update kcal_burned/kcal_ingested (live values)

3. Ensure current day has an open row (upsert if missing)
```

### 3.4 Closure Rules by Provider

```typescript
// src/constants/sync.ts (addition)
export const CLOSURE_GRACE_MS = 48 * 60 * 60 * 1000; // 48 hours
```

| Provider | Closure Condition |
|----------|-------------------|
| **whoop** | Immediate when `cycle.end` becomes non-null (cycle closed by Whoop) |
| **apple** | `now() > window_end + CLOSURE_GRACE_MS` |
| **health_connect** | `now() > window_end + CLOSURE_GRACE_MS` |
| **manual** | Immediate on creation (always closed) |

### 3.5 Idempotency

- The closure operation is idempotent: calling it multiple times on an already-closed row is a no-op (trigger rejects the update).
- The upsert for the current day uses `ON CONFLICT (user_id, derived_date) DO UPDATE` — safe to call repeatedly.
- Concurrent closure attempts are serialized by the UNIQUE constraint and the immutability trigger.

---

## ActiveDay Abstraction

### 4.1 Interface

```typescript
// src/domain/energySummary/types.ts

export interface ActiveDay {
  /** Start of the measurement window (absolute moment) */
  windowStart: Date;
  /** End of window — null only for active Whoop cycle */
  windowEnd: Date | null;
  /** Whether this day is frozen */
  isClosed: boolean;
  /** Provider that generated this day */
  provider: 'whoop' | 'apple' | 'health_connect' | 'manual';
  /** Calendar date for queries, derived deterministically */
  derivedDate: string; // YYYY-MM-DD
}

export interface DailyEnergySummary extends ActiveDay {
  id: string;
  userId: string;
  kcalBurned: number | null;
  kcalIngested: number | null;
  goal: 'deficit' | 'manten' | 'super';
  balanceMin: number;
  balanceMax: number;
  caloricTarget: number | null;
  closedAt: Date | null;
  origin: 'live' | 'backfill';
  createdAt: Date;
  updatedAt: Date;
}

/** Row shape returned from Supabase (snake_case) */
export interface DailyEnergySummaryRow {
  id: string;
  user_id: string;
  provider: string;
  window_start: string;
  window_end: string | null;
  derived_date: string;
  kcal_burned: number | null;
  kcal_ingested: number | null;
  goal: string;
  balance_min: number;
  balance_max: number;
  caloric_target: number | null;
  is_closed: boolean;
  closed_at: string | null;
  origin: string;
  created_at: string;
  updated_at: string;
}
```

### 4.2 Derived Date Implementations

```typescript
// src/domain/energySummary/derivedDate.ts

import { cycleToDateKey } from '../../hooks/useFoodLog';

/**
 * Calculate derived_date based on provider rules.
 * - Whoop: reuses cycleToDateKey (window_start + 12h → local date)
 * - Apple/HC: calendar date of window_start in local TZ
 * - Manual: user-provided date (pass-through)
 */
export function calculateDerivedDate(
  provider: ActiveDay['provider'],
  windowStart: Date,
  manualDate?: string,
): string {
  switch (provider) {
    case 'whoop':
      return cycleToDateKey(windowStart.toISOString());

    case 'apple':
    case 'health_connect': {
      const offset = windowStart.getTimezoneOffset();
      const local = new Date(windowStart.getTime() - offset * 60_000);
      return local.toISOString().split('T')[0];
    }

    case 'manual':
      if (!manualDate) throw new Error('Manual provider requires explicit date');
      return manualDate;
  }
}
```

---

## PROGRESO Integration

### 5.1 Data Flow

```
ProgresoScreen mount
  │
  ├─► Read cache (AsyncStorage) → render immediately (stale-while-revalidate)
  │
  ├─► Query Supabase: SELECT * FROM daily_energy_summaries
  │     WHERE user_id = ? AND derived_date >= ?
  │     ORDER BY derived_date DESC
  │
  ├─► Merge current open day from DayClosureContext (live values)
  │
  ├─► For each row: classifyEnergyBalance(
  │     (kcal_ingested / kcal_burned) * 100,
  │     { deficitMin: balance_min, deficitMax: balance_max, maintenanceMax: balance_max + 20 }
  │   )
  │
  └─► Render bars/gauges with zone + displayPercent
```

### 5.2 Current Day Handling

The current (open) day is **never** read from the `daily_energy_summaries` table for display. Instead:

1. `DayClosureProvider` exposes a `currentDay: DailyEnergySummary` in context.
2. This object is built from live data: `useWearableMetrics.metrics.calories` + `useFoodLog` total kcal + `useAppStorage.profile` goal/ranges.
3. ProgresoScreen prepends `currentDay` to the historical array.
4. Updates are instant (no round-trip) — context updates on every food log or wearable sync.

### 5.3 Cache Strategy

```typescript
// Extension to src/lib/offlineCache.ts

export interface CachedSummaries {
  summaries: DailyEnergySummaryRow[];
  fetchedAt: string; // ISO timestamp
}

const SUMMARIES_KEY = 'summaries';

export async function readCachedSummaries(userId: string): Promise<CachedSummaries | null> {
  try {
    const raw = await AsyncStorage.getItem(key(userId, SUMMARIES_KEY));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export async function writeCachedSummaries(userId: string, data: CachedSummaries): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId, SUMMARIES_KEY), JSON.stringify(data));
  } catch {}
}
```

**Staleness detection:** If `fetchedAt` is older than 1 hour, show a subtle "Actualizando..." indicator while revalidating.

### 5.4 Performance Target

| Metric | Target | Mechanism |
|--------|--------|-----------|
| Initial render | < 100ms | Cache-first (AsyncStorage read) |
| Full load (180 days) | < 500ms | Index on `(user_id, derived_date DESC)` + single SELECT |
| Zone classification | O(n) in-memory | `classifyEnergyBalance` per row, no DB round-trip |

---

## Config Change Flow

### 6.1 Sequence Diagram

```
User opens app
     │
     ├─► DayClosureProvider runs normal closure sweep
     │
User navigates to Config → changes goal from "deficit" to "manten"
     │
     ▼
┌─────────────────────────────────────────────────────────────────┐
│  saveProfile() (in useAppStorage)                                │
│                                                                  │
│  1. Read OLD profile: { goal: 'deficit', balanceMin: 70,         │
│     balanceMax: 90 }                                             │
│                                                                  │
│  2. Identify all OPEN summary rows for this user                 │
│     (WHERE is_closed = FALSE AND derived_date < today)           │
│                                                                  │
│  3. Close each pending day with OLD config:                      │
│     UPDATE daily_energy_summaries                                │
│       SET is_closed = TRUE, closed_at = now()                    │
│     WHERE user_id = ? AND is_closed = FALSE                      │
│       AND derived_date < current_date                            │
│     (goal/balance_min/balance_max already stored from creation)  │
│                                                                  │
│  4. Update current day (today) with NEW config:                  │
│     UPDATE daily_energy_summaries                                │
│       SET goal = 'manten', balance_min = 90, balance_max = 110   │
│     WHERE user_id = ? AND derived_date = today                   │
│       AND is_closed = FALSE                                      │
│                                                                  │
│  5. Save new profile to Supabase profiles table                  │
│                                                                  │
│  6. Update local state → triggers context re-render              │
└─────────────────────────────────────────────────────────────────┘
```

### 6.2 Key Invariant

> Pending (unclosed) days always have the config that was active **when they were created**. A config change closes them with that config intact, then applies the new config only to the current open day.

This ensures historical classification integrity — past days keep the goal/ranges they were lived with.

---

## Backfill Strategy

### 7.1 Purpose

Populate `daily_energy_summaries` from existing `wearable_daily_metrics` and `food_logs` data from **2026-07-29 onwards** (feature launch date). Days before this date are out of scope.

### 7.2 Backfill Strategy: Report-First, Then Insert

The backfill does NOT silently skip collisions. It runs in two phases:

**Phase A — Dry-run report (run first, review output before proceeding):**

```sql
-- Phase A: Report what would be inserted vs what already exists
-- Run with service_role. Review output before Phase B.

WITH candidates AS (
  SELECT
    wdm.user_id,
    wdm.provider,
    (wdm.metric_date::text || 'T00:00:00')::timestamptz AS window_start,
    (wdm.metric_date::text || 'T23:59:59')::timestamptz AS window_end,
    wdm.metric_date AS derived_date,
    wdm.calories_burned AS calc_kcal_burned,
    (SELECT COALESCE(SUM(fl.kcal), 0)
     FROM food_logs fl
     WHERE fl.user_id = wdm.user_id AND fl.date = wdm.metric_date::text
    ) AS calc_kcal_ingested,
    p.goal AS calc_goal,
    COALESCE(p.balance_min::numeric, 70) AS calc_balance_min,
    COALESCE(p.balance_max::numeric, 90) AS calc_balance_max
  FROM wearable_daily_metrics wdm
  JOIN profiles p ON p.id = wdm.user_id
  WHERE wdm.metric_date >= '2026-07-29'
    AND wdm.metric_date < CURRENT_DATE
)
SELECT
  c.user_id,
  c.derived_date,
  CASE WHEN des.id IS NULL THEN 'INSERT' ELSE 'COLLISION' END AS action,
  -- Collision details (NULL if new insert)
  des.kcal_burned AS existing_burned,
  c.calc_kcal_burned AS calculated_burned,
  CASE WHEN des.kcal_burned IS DISTINCT FROM c.calc_kcal_burned THEN 'DIFFERS' ELSE 'MATCH' END AS burned_status,
  des.kcal_ingested AS existing_ingested,
  c.calc_kcal_ingested AS calculated_ingested,
  CASE WHEN des.kcal_ingested IS DISTINCT FROM c.calc_kcal_ingested THEN 'DIFFERS' ELSE 'MATCH' END AS ingested_status
FROM candidates c
LEFT JOIN daily_energy_summaries des
  ON des.user_id = c.user_id AND des.derived_date = c.derived_date
ORDER BY c.user_id, c.derived_date;
```

Output interpretation:
- Rows with `action = 'INSERT'`: will be inserted in Phase B.
- Rows with `action = 'COLLISION'` + `burned_status = 'MATCH'`: existing row is correct, skip.
- Rows with `action = 'COLLISION'` + `burned_status = 'DIFFERS'`: requires manual review before deciding to update or leave.

**Phase B — Actual insert (only after Phase A is reviewed and approved):**

```sql
-- Phase B: Insert only NEW rows (no collisions).
-- Run with service_role to bypass immutability trigger.

INSERT INTO daily_energy_summaries (
  user_id, provider, window_start, window_end, derived_date,
  kcal_burned, kcal_ingested, goal, balance_min, balance_max,
  is_closed, closed_at, origin
)
SELECT
  wdm.user_id,
  wdm.provider,
  (wdm.metric_date::text || 'T00:00:00')::timestamptz AS window_start,
  (wdm.metric_date::text || 'T23:59:59')::timestamptz AS window_end,
  wdm.metric_date AS derived_date,
  wdm.calories_burned AS kcal_burned,
  (SELECT COALESCE(SUM(fl.kcal), 0)
   FROM food_logs fl
   WHERE fl.user_id = wdm.user_id AND fl.date = wdm.metric_date::text
  ) AS kcal_ingested,
  p.goal,
  COALESCE(p.balance_min::numeric, 70) AS balance_min,
  COALESCE(p.balance_max::numeric, 90) AS balance_max,
  TRUE AS is_closed,
  now() AS closed_at,
  'backfill' AS origin
FROM wearable_daily_metrics wdm
JOIN profiles p ON p.id = wdm.user_id
WHERE wdm.metric_date >= '2026-07-29'
  AND wdm.metric_date < CURRENT_DATE
  -- Only insert where no row exists yet
  AND NOT EXISTS (
    SELECT 1 FROM daily_energy_summaries des
    WHERE des.user_id = wdm.user_id AND des.derived_date = wdm.metric_date
  );

-- Report result
SELECT
  (SELECT count(*) FROM daily_energy_summaries WHERE origin = 'backfill') AS rows_inserted,
  (SELECT count(*) FROM wearable_daily_metrics WHERE metric_date >= '2026-07-29' AND metric_date < CURRENT_DATE) AS total_candidates;
```

**Phase C — Collision corrections (only if Phase A report shows DIFFERS and review decides to fix):**

```sql
-- Phase C: Update specific collision rows where review determined the existing value is wrong.
-- Run with service_role to bypass immutability trigger.
-- Execute row-by-row or as a targeted UPDATE for reviewed IDs only.

-- Example (specific correction):
-- UPDATE daily_energy_summaries
--   SET kcal_burned = <correct_value>, updated_at = now()
--   WHERE user_id = '<user_id>' AND derived_date = '<date>';
```

### 7.3 Backfill Notes

- **Two-phase:** report first, insert second. Never silent.
- Marked as `origin = 'backfill'` for traceability.
- Run with `service_role` to bypass the immutability trigger.
- Current-day row is NOT backfilled (it's created by the live Day Closure Engine).
- Days without wearable data but WITH food logs are intentionally skipped (no `kcal_burned` source).
- Phase A report must be reviewed before executing Phase B. Phase C is optional and targeted.

---

## Error Handling

### Risks & Mitigations

### 8.1 Timezone Changes

| Risk | Impact | Mitigation |
|------|--------|------------|
| User travels and local TZ changes | `derived_date` could duplicate or skip | UNIQUE constraint merges via upsert. `window_start/end` stored as TIMESTAMPTZ preserves absolute moment. |
| DST spring-forward (23h day) | Temporal window is shorter | Irrelevant — we use DATE match for food_logs, not window overlap. TIMESTAMPTZ handles correctly. |
| DST fall-back (25h day) | Extra hour of data | Same as above — merged into single derived_date row. |

### 8.2 International Date Line

If a user crosses the IDL and the same calendar date appears twice, the UNIQUE constraint on `(user_id, derived_date)` ensures a single row. The upsert merges data into the existing record.

### 8.3 User With No Wearable Data for Intermediate Days

| Scenario | Handling |
|----------|----------|
| User didn't wear device for 3 days | Day Closure Engine creates rows with `kcal_burned = NULL`, `is_closed = TRUE` for each intermediate day. These show as "Sin datos" in PROGRESO. |
| User switches provider mid-week | New rows use new provider. Old unclosed rows from previous provider are closed with their stored config. |

### 8.4 consumed_at Tech Debt

**Current state:** `food_logs.date` is a TEXT field (`YYYY-MM-DD`). Aggregation uses simple date string matching.

**Limitation:** A food logged at 11:55pm that the user considers part of tomorrow's Whoop cycle cannot be attributed to the correct day.

**Future fix:** Add `consumed_at TIMESTAMPTZ` to `food_logs`. When present, aggregation uses:
```sql
WHERE consumed_at >= window_start AND consumed_at < window_end
```

**Migration path:** Non-breaking. Add column as nullable, backfill from `date + '12:00:00'` as default, then update aggregation to prefer `consumed_at` when available.

### 8.5 Race Conditions

| Race | Mitigation |
|------|------------|
| Two closure attempts for same day | UNIQUE constraint + trigger. Second attempt fails gracefully (row already closed). |
| Config change during closure sweep | `saveProfile()` acquires closure lock (JS mutex via `useRef`) before modifying config. |
| Wearable sync updates during closure | Closure reads latest value before setting `is_closed`. Post-closure updates are rejected by trigger. |

### 8.6 Offline Behavior

| Scenario | Behavior |
|----------|----------|
| App opened offline | Cache displayed. No closure attempted (can't write to DB). |
| Connectivity restored | Normal closure sweep runs. Pending days are closed. Cache revalidated. |
| Extended offline (>48h) | On reconnection, all eligible days are closed in chronological order with correct config per day. |

---

## Summary Service Hook API

```typescript
// src/hooks/useSummaryService.ts

export interface SummaryServiceAPI {
  /** Fetch summaries for a date range (cache-first) */
  getSummaries(fromDate: string, toDate: string): Promise<DailyEnergySummary[]>;

  /** Upsert the current day's open row */
  upsertCurrentDay(data: {
    provider: ActiveDay['provider'];
    windowStart: Date;
    windowEnd: Date | null;
    derivedDate: string;
    kcalBurned: number | null;
    kcalIngested: number | null;
    goal: string;
    balanceMin: number;
    balanceMax: number;
  }): Promise<void>;

  /** Close a specific day */
  closeDay(derivedDate: string, finalValues: {
    kcalBurned: number | null;
    kcalIngested: number | null;
    windowEnd: Date;
  }): Promise<void>;

  /** Close all pending days before a given date (used on config change) */
  closePendingDays(beforeDate: string): Promise<number>;

  /** Update open day's config (goal/ranges) */
  updateOpenDayConfig(derivedDate: string, config: {
    goal: string;
    balanceMin: number;
    balanceMax: number;
  }): Promise<void>;
}

export function useSummaryService(): SummaryServiceAPI {
  // Implementation uses supabase client with RLS
  // ...
}
```

---

## DayClosureProvider Context API

```typescript
// src/providers/DayClosureProvider.tsx

export interface DayClosureContextValue {
  /** The current open day (live values, not from DB read) */
  currentDay: DailyEnergySummary | null;

  /** Whether a closure sweep is in progress */
  isClosing: boolean;

  /** Force a closure sweep (e.g., after config change) */
  runClosureSweep: () => Promise<void>;

  /** Last sweep timestamp */
  lastSweepAt: Date | null;
}

export const DayClosureContext = createContext<DayClosureContextValue>({
  currentDay: null,
  isClosing: false,
  runClosureSweep: async () => {},
  lastSweepAt: null,
});

export function useDayClosure() {
  return useContext(DayClosureContext);
}
```

### Provider Mount Logic

```typescript
function DayClosureProvider({ children }) {
  const { user } = useAuth();
  const { profile } = useAppStorage();
  const { metrics, cycleDateKey } = useWearableMetrics();
  const summaryService = useSummaryService();
  const closureLock = useRef(false);

  // Run closure sweep on mount and foreground
  useEffect(() => {
    if (!user || !profile) return;
    runClosureSweep();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') runClosureSweep();
    });
    return () => sub.remove();
  }, [user?.id, profile?.goal]);

  // Run closure sweep on wearable sync completion
  useEffect(() => {
    if (metrics.caloriesBurned > 0) {
      upsertCurrentDay();
    }
  }, [metrics.caloriesBurned, metrics.lastUpdated]);

  async function runClosureSweep() {
    if (closureLock.current) return;
    closureLock.current = true;
    try {
      // 1. Fetch unclosed rows ordered by derived_date ASC
      // 2. For each: check closure eligibility, close if ready
      // 3. Upsert current day
    } finally {
      closureLock.current = false;
    }
  }

  // ... rest of implementation
}
```

---

## Testing Strategy

Unit tests cover the deterministic domain logic. Integration tests cover the closure engine and Supabase interactions.

| Layer | What to test | Tool |
|-------|-------------|------|
| Domain | `calculateDerivedDate` for each provider | Jest unit test |
| Domain | `classifyEnergyBalance` with stored ranges | Jest unit test (existing) |
| Closure Engine | Chronological closure order, config snapshot integrity | Jest + mock Supabase |
| Closure Engine | Idempotency (double-close is no-op) | Jest |
| Config Change | Pending days closed with OLD config before NEW applied | Jest + mock |
| SQL | Immutability trigger blocks authenticated updates to closed rows | Supabase local (pgTAP or manual) |
| SQL | Service_role bypasses immutability trigger | Supabase local |
| SQL | CHECK constraints reject invalid data | Supabase local |
| Integration | PROGRESO loads <500ms for 180-day range | Manual + performance profiling |
| Offline | Cache read/write/stale detection | Jest unit test |

### File Structure (New Files)

```
src/
├── domain/
│   └── energySummary/
│       ├── types.ts              # DailyEnergySummary, ActiveDay, Row types
│       └── derivedDate.ts        # calculateDerivedDate()
├── providers/
│   └── DayClosureProvider.tsx    # Context + closure engine
├── hooks/
│   └── useSummaryService.ts     # CRUD hook for daily_energy_summaries
├── constants/
│   └── sync.ts                  # + CLOSURE_GRACE_MS export
└── lib/
    └── offlineCache.ts          # + CachedSummaries read/write (extend existing)

supabase/
└── migrations/
    └── 20260729_daily_energy_summaries.sql  # Full migration
```

---

## Correctness Properties

### Property 1: Immutability invariant
For any row where `is_closed = TRUE`, `kcal_burned`, `kcal_ingested`, `goal`, `balance_min`, and `balance_max` MUST NOT change (enforced by trigger for authenticated role).
**Validates: Requirements 3.3, 5.1**

### Property 2: One-row-per-day
For any `(user_id, derived_date)` pair, at most one row exists (enforced by UNIQUE constraint).
**Validates: Requirements 1.6**

### Property 3: Chronological closure
When multiple days are closed in a single sweep, they are processed from oldest `derived_date` to newest.
**Validates: Requirements 6.2**

### Property 4: Config integrity on change
When `goal` or ranges change, all unclosed days with `derived_date < today` retain their originally-stored config after closure.
**Validates: Requirements 5.2, 5.3**

### Property 5: Derived date determinism
Given the same `(provider, window_start)`, `calculateDerivedDate` always returns the same result.
**Validates: Requirements 2.1, 2.2, 2.3**

### Property 6: Zone derivation at render
No `zone` or `classification` field is persisted. `classifyEnergyBalance` is called with `balance_min`/`balance_max` from the row at display time.
**Validates: Requirements 1.7, 5.4**

### Property 7: Closure completeness
After a config change, `closePendingDays()` returns 0 unclosed rows with `derived_date < today`.
**Validates: Requirements 5.3, 6.1**

### Property 8: Non-negative energy
`kcal_burned >= 0` and `kcal_ingested >= 0` when non-null (enforced by CHECK constraints).
**Validates: Requirements 11.1, 11.2**

### Property 9: Balance range validity
`balance_min < balance_max` always holds (enforced by CHECK constraint).
**Validates: Requirements 11.3**

### Property 10: Closed-at presence
If `is_closed = TRUE`, then `closed_at IS NOT NULL` (enforced by CHECK constraint).
**Validates: Requirements 11.5**

## Scope Boundaries (What This Feature Does NOT Do)

1. Does NOT modify `classifyEnergyBalance` or range conventions.
2. Does NOT modify `cycleToDateKey`.
3. Does NOT alter `wearable_daily_metrics` table schema.
4. Does NOT persist a classified zone value anywhere.
5. Does NOT implement `caloric_target` logic — only creates the nullable column.
6. Does NOT implement server-side webhooks or push-based sync.
7. Does NOT add `consumed_at` to `food_logs` — only documents it as tech debt.
