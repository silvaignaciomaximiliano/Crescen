-- ============================================================
-- Read-only analysis: when did we first see each Whoop cycle closed, and was it
-- already SCORED at that moment?
--
-- Run in Supabase SQL Editor after a few days of opening the app right after
-- marking end of sleep. See migration_whoop_first_closed_observation.sql for the
-- validity caveat.
--
-- HOW TO READ IT — two deltas, two questions:
--
--   observed_delay_min = first_closed_seen_at - cycle_ended_at, in minutes.
--     WHEN I looked, relative to when the cycle ended.
--     - SMALL  → you opened the app early → first_closed_score_state is meaningful
--       for the "morning" question directly.
--     - LARGE  → you opened late (or day recovered late). first_closed_score_state
--       is less useful here — BUT this day is NOT wasted, see next delta.
--
--   whoop_scored_delay_min = first_closed_cycle_updated_at - cycle_ended_at, in min.
--     WHEN WHOOP scored/touched the cycle, relative to when it ended.
--     This is independent of when YOU looked. Even on an open-late day, it reveals
--     how long Whoop took — which is the real question behind the whole thing.
--     Caveat: it's Whoop's LAST update at the moment we observed. If we observed
--     after several Whoop updates, it reflects the latest, not the first score.
--
-- Decision:
--   - whoop_scored_delay_min consistently small → Whoop scores fast → closing by
--     evidence (SCORED) would resolve the morning problem.
--   - consistently large → Whoop scores slowly → the criterion won't fix the
--     morning by itself; the problem is Whoop's scoring latency, not our window.
-- ============================================================

select
  metric_date,
  cycle_ended_at,
  first_closed_seen_at,
  round(extract(epoch from (first_closed_seen_at - cycle_ended_at)) / 60) as observed_delay_min,
  first_closed_cycle_updated_at,
  round(extract(epoch from (first_closed_cycle_updated_at - cycle_ended_at)) / 60) as whoop_scored_delay_min,
  first_closed_score_state,
  calories_burned,
  frozen_at
from wearable_daily_metrics
where user_id = auth.uid()
  and provider = 'whoop'
  and first_closed_seen_at is not null
order by observed_delay_min asc nulls last, metric_date desc;
