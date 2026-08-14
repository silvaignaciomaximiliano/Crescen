-- Backfill: daily_energy_summaries (#56-17)
-- Three-phase process: REPORT → INSERT → CORRECT
-- Run with service_role to bypass immutability trigger.
-- DO NOT RUN Phase B without reviewing Phase A output first.

-- ═══════════════════════════════════════════════════════════════════════════════
-- PHASE A — DRY-RUN REPORT
-- Shows what would be inserted vs what already exists, with diff detection.
-- ═══════════════════════════════════════════════════════════════════════════════

WITH candidates AS (
  SELECT
    wdm.user_id,
    wdm.provider,
    (wdm.metric_date::text || 'T00:00:00')::timestamptz AS window_start,
    (wdm.metric_date::text || 'T23:59:59')::timestamptz AS window_end,
    wdm.metric_date AS derived_date,
    ROUND(wdm.calories_burned) AS calc_kcal_burned,
    (SELECT COALESCE(SUM(fl.kcal), 0)
     FROM food_logs fl
     WHERE fl.user_id = wdm.user_id AND fl.date::text = wdm.metric_date::text
    ) AS calc_kcal_ingested,
    p.goal AS calc_goal,
    COALESCE(p.balance_min::numeric, 70) AS calc_balance_min,
    COALESCE(p.balance_max::numeric, 90) AS calc_balance_max
  FROM wearable_daily_metrics wdm
  JOIN profiles p ON p.id = wdm.user_id
  WHERE wdm.metric_date >= '2026-07-29'
    AND wdm.metric_date < (CURRENT_DATE - INTERVAL '1 day')  -- Never include today or yesterday (grace for TZ mismatch)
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

-- Interpretation:
-- action = 'INSERT'                         → will be inserted in Phase B
-- action = 'COLLISION' + status = 'MATCH'   → existing row is correct, skip
-- action = 'COLLISION' + status = 'DIFFERS' → review before deciding to update


-- ═══════════════════════════════════════════════════════════════════════════════
-- PHASE B — ACTUAL INSERT (only NEW rows, no collisions)
-- Run ONLY after Phase A is reviewed and approved.
-- ═══════════════════════════════════════════════════════════════════════════════

/*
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
  ROUND(wdm.calories_burned) AS kcal_burned,
  (SELECT COALESCE(SUM(fl.kcal), 0)
   FROM food_logs fl
   WHERE fl.user_id = wdm.user_id AND fl.date::text = wdm.metric_date::text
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
  AND wdm.metric_date < (CURRENT_DATE - INTERVAL '1 day')  -- Never include today or yesterday
  AND NOT EXISTS (
    SELECT 1 FROM daily_energy_summaries des
    WHERE des.user_id = wdm.user_id AND des.derived_date = wdm.metric_date
  );

-- Report result:
SELECT
  count(*) FILTER (WHERE origin = 'backfill') AS rows_inserted,
  count(*) AS total_rows
FROM daily_energy_summaries;
*/


-- ═══════════════════════════════════════════════════════════════════════════════
-- PHASE C — COLLISION CORRECTIONS (targeted, only if Phase A shows DIFFERS)
-- Run with service_role. Only for reviewed and approved corrections.
-- ═══════════════════════════════════════════════════════════════════════════════

/*
-- Example: correct a specific row where Phase A showed kcal_burned DIFFERS
-- UPDATE daily_energy_summaries
--   SET kcal_burned = <correct_value>, kcal_ingested = <correct_value>, updated_at = now()
--   WHERE user_id = '<user_id>' AND derived_date = '<date>';
*/

