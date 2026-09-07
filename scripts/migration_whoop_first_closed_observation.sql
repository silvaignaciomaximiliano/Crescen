-- ============================================================
-- first_closed_seen_at / first_closed_score_state — write-once measurement
-- of WHEN our app first observed a Whoop cycle already closed, and what
-- score_state it had at that moment.
--
-- Purpose: answer "when I open the app in the morning right after marking end
-- of sleep, is the previous cycle already SCORED?" — the question that decides
-- whether closing by evidence (score_state) instead of by the 8h clock would
-- actually change the morning experience.
--
-- WRITE-ONCE: set exactly once, in persistClosedCycle, the first time we persist
-- a cycle with cycle.end != null. Never overwritten (the consolidation/freeze
-- paths run on the already-closed branch and must not touch these).
--
-- MEASUREMENT VALIDITY — READ THIS BEFORE ANALYZING:
-- first_closed_seen_at is WHEN OUR APP SAW the closed cycle, not when WHOOP
-- scored it. It is biased by when the user opens the app. The delta
-- (first_closed_seen_at - cycle_ended_at) validates each sample:
--   - small delta  → observed early → the score_state is meaningful for the
--     "morning" question.
--   - large delta  → observed late (app opened hours after the cycle ended, or
--     a day recovered late from the API) → that day does NOT measure the morning
--     and should be discarded from the analysis.
-- No boolean flag is used on purpose: the delta is continuous and lets the cutoff
-- be chosen with judgment at analysis time instead of hardcoding a threshold here.
--
-- Safe to run in production: adds two nullable columns, touches nothing else.
-- Run in Supabase SQL Editor before deploying the build that writes them.
-- ============================================================

ALTER TABLE wearable_daily_metrics
  ADD COLUMN IF NOT EXISTS first_closed_seen_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS first_closed_score_state      TEXT,
  ADD COLUMN IF NOT EXISTS first_closed_cycle_updated_at TIMESTAMPTZ;

COMMENT ON COLUMN wearable_daily_metrics.first_closed_seen_at IS
  'Write-once. When our app FIRST persisted this cycle as closed (cycle.end != null). NOT when Whoop scored it — biased by when the user opened the app. Compare against cycle_ended_at (delta) to judge if the observation was early enough to be meaningful.';

COMMENT ON COLUMN wearable_daily_metrics.first_closed_score_state IS
  'Write-once. The Whoop score_state (SCORED / PENDING_SCORE / UNSCORABLE) at the moment of first_closed_seen_at. Answers: was the cycle already scored when we first saw it closed?';

COMMENT ON COLUMN wearable_daily_metrics.first_closed_cycle_updated_at IS
  'Write-once. Whoop''s own cycle.updated_at at first_closed_seen_at. Separates WHEN WHOOP scored/touched the cycle from WHEN WE observed it. Corrects the open-late bias: even on a day observed late (large seen_at - ended_at delta), this reveals when Whoop actually scored, so the day is still usable.';
