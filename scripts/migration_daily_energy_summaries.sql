-- Migration: daily_energy_summaries (#56-17, #56-08, #56-05)
-- Description: Pre-aggregated daily energy summary for PROGRESO performance,
--              historical integrity, and provider-agnostic day abstraction.
--
-- Safe to run with the current app in production — creates a new table only,
-- does not modify any existing table.
--
-- Run in Supabase SQL Editor BEFORE deploying the app build that uses this table.

CREATE TABLE daily_energy_summaries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Provider that generated this day's data (informational — one row per user per day)
  provider        TEXT NOT NULL,

  -- Temporal window: source of truth for WHEN the measurement happened.
  -- Gasto se agrega sobre esta ventana. Consumo se agrega por food_logs.date = derived_date.
  window_start    TIMESTAMPTZ NOT NULL,
  window_end      TIMESTAMPTZ,    -- NULL only for active Whoop cycle (end unknown)

  -- Derived date: for queries and ordering ONLY, not for aggregation.
  -- Whoop: cycleToDateKey(window_start) = date(window_start + 12h, local TZ).
  -- Apple/HC: calendar date of window_start in user's local TZ.
  -- Manual: user-provided date.
  derived_date    DATE NOT NULL,

  -- INSUMOS — persisted values from which zone is ALWAYS derived at render time
  kcal_burned     NUMERIC,        -- NULL = no wearable data that day
  kcal_ingested   NUMERIC,        -- NULL = no food logged that day

  -- Configuration snapshot: the goal/ranges that were active THIS day.
  -- Closed days keep these forever; only the open day updates on config change.
  goal            TEXT NOT NULL,   -- 'deficit' | 'manten' | 'super'
  balance_min     NUMERIC NOT NULL,
  balance_max     NUMERIC NOT NULL,

  -- Reserved for #56-18 (nutritionist defines caloric target per patient).
  -- When non-null, this becomes the denominator instead of kcal_burned.
  caloric_target  NUMERIC,

  -- Closure state
  is_closed       BOOLEAN NOT NULL DEFAULT FALSE,
  closed_at       TIMESTAMPTZ,

  -- Origin traceability
  origin          TEXT NOT NULL DEFAULT 'live',  -- 'live' | 'backfill'

  -- Metadata
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- CONSTRAINTS
  UNIQUE(user_id, derived_date),
  CHECK (provider IN ('whoop', 'apple', 'health_connect', 'manual')),
  CHECK (kcal_burned IS NULL OR kcal_burned >= 0),
  CHECK (kcal_ingested IS NULL OR kcal_ingested >= 0),
  CHECK (balance_min < balance_max),
  CHECK (goal IN ('deficit', 'manten', 'super')),
  CHECK (NOT is_closed OR closed_at IS NOT NULL),
  CHECK (NOT (provider = 'whoop' AND is_closed = FALSE AND window_end IS NOT NULL))
);

-- Column documentation
COMMENT ON COLUMN daily_energy_summaries.derived_date IS
  'Derived from window_start for queries/ordering. Whoop: date(window_start + 12h local). Apple/HC: date(window_start local). Manual: user-provided. NOT used for aggregation — window_start/end is the source of truth.';

COMMENT ON COLUMN daily_energy_summaries.window_end IS
  'NULL only when provider=whoop AND is_closed=FALSE (active cycle whose end is unknown). All other cases must have a value.';

COMMENT ON COLUMN daily_energy_summaries.caloric_target IS
  'Reserved for #56-18 (nutritionist patient caloric targets). Not used until that feature is implemented.';

COMMENT ON COLUMN daily_energy_summaries.origin IS
  'live = created by the Day Closure Engine during normal operation. backfill = populated retroactively from existing data.';

-- Performance index: PROGRESO reads by user + date descending
CREATE INDEX idx_summaries_user_date
  ON daily_energy_summaries (user_id, derived_date DESC);

-- Partial index: fast lookup of open (unclosed) days per user
CREATE INDEX idx_summaries_user_open
  ON daily_energy_summaries (user_id)
  WHERE is_closed = FALSE;

-- Trigger: auto-update updated_at on any modification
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

-- Immutability trigger: prevents the authenticated client from modifying closed summaries.
-- Service role (used by migrations, edge functions, and manual data corrections) is EXEMPT.
-- This is the intended path for correcting data errors discovered after closure.
-- Example: the double-count fix of July 29-30 (#56-16) would use service_role to UPDATE.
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
  -- Note: the immutability trigger enforces that closed rows cannot be modified
  -- by the authenticated role. RLS only ensures user isolation.

-- FUTURE (#56-18): Add RLS policy for nutritionist to read patient summaries:
-- CREATE POLICY "Nutri reads patient summaries"
--   ON daily_energy_summaries FOR SELECT
--   USING (user_id IN (SELECT patient_id FROM nutri_patients WHERE nutri_id = auth.uid()));
