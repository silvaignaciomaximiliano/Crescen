-- Migration: Add cycle tracking columns to wearable_daily_metrics
-- For #56-16: prevent overwriting closed cycle values
--
-- cycle_ended_at: NULL = cycle still active (value may change), NOT NULL = cycle closed (value is final)
-- whoop_cycle_id: links this row to a specific Whoop cycle for verification
--
-- Chosen cycle_ended_at (TIMESTAMPTZ nullable) over is_closed (BOOLEAN) because:
-- 1. Provides audit trail of WHEN the cycle was finalized
-- 2. NULL vs NOT NULL is the same check as TRUE/FALSE but with more info
-- 3. Matches Whoop's cycle.end field semantically

ALTER TABLE wearable_daily_metrics
  ADD COLUMN IF NOT EXISTS cycle_ended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS whoop_cycle_id BIGINT;

-- Index for finding unclosed days efficiently
CREATE INDEX IF NOT EXISTS idx_wearable_metrics_unclosed
  ON wearable_daily_metrics(user_id, provider, metric_date)
  WHERE cycle_ended_at IS NULL;

COMMENT ON COLUMN wearable_daily_metrics.cycle_ended_at IS
  'When the wearable cycle was finalized. NULL = still active (value is provisional). NOT NULL = closed (value is final and must not be overwritten).';

COMMENT ON COLUMN wearable_daily_metrics.whoop_cycle_id IS
  'Whoop cycle ID that this row corresponds to. Used to verify 1:1 mapping between cycle and metric_date.';
