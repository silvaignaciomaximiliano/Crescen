-- ============================================================
-- Read-only analysis: when did we first see each Whoop cycle closed, and was it
-- already SCORED at that moment?
--
-- Run in Supabase SQL Editor after a few days of opening the app right after
-- marking end of sleep. See migration_whoop_first_closed_observation.sql for the
-- validity caveat.
--
-- HOW TO READ IT — the delta is the validator, not a footnote:
--   observed_delay_min = first_closed_seen_at - cycle_ended_at, in minutes.
--     - SMALL  → you opened the app early → the row's score_state is meaningful.
--     - LARGE  → you opened late, or the day was recovered late from the API →
--       DISCARD that day; it does not measure the morning.
--   Sort by observed_delay_min so the trustworthy (early) samples are on top.
--
-- Then look at first_closed_score_state on the LOW-delay rows only:
--   - all SCORED early  → closing by evidence would resolve the morning problem.
--   - some PENDING_SCORE early → Whoop hadn't scored yet when you looked →
--     the new criterion would NOT fix the morning by itself.
-- ============================================================

select
  metric_date,
  cycle_ended_at,
  first_closed_seen_at,
  round(extract(epoch from (first_closed_seen_at - cycle_ended_at)) / 60) as observed_delay_min,
  first_closed_score_state,
  calories_burned,
  frozen_at
from wearable_daily_metrics
where user_id = auth.uid()
  and provider = 'whoop'
  and first_closed_seen_at is not null
order by observed_delay_min asc nulls last, metric_date desc;
