-- Backfill balance_min and balance_max for existing profiles where they are null.
-- Derives values from the user's existing goal using the same presets as the app.
-- Does NOT overwrite profiles that already have values.
-- Does NOT touch profiles with an unrecognized goal — see the audit query below.

-- Step 1: audit profiles with unrecognized goal (run first, inspect before proceeding)
-- SELECT id, goal, balance_min, balance_max
-- FROM profiles
-- WHERE (balance_min IS NULL OR balance_max IS NULL)
--   AND goal NOT IN ('deficit', 'manten', 'super');

-- Step 2: backfill only profiles with a known goal
UPDATE profiles
SET
  balance_min = CASE goal
    WHEN 'deficit' THEN 70
    WHEN 'manten'  THEN 90
    WHEN 'super'   THEN 110
  END,
  balance_max = CASE goal
    WHEN 'deficit' THEN 90
    WHEN 'manten'  THEN 110
    WHEN 'super'   THEN 130
  END,
  updated_at = NOW()
WHERE
  (balance_min IS NULL OR balance_max IS NULL)
  AND goal IN ('deficit', 'manten', 'super');

-- Step 3: verify — should return 0 rows after backfill
-- SELECT count(*)
-- FROM profiles
-- WHERE (balance_min IS NULL OR balance_max IS NULL)
--   AND goal IN ('deficit', 'manten', 'super');

-- Profiles with unrecognized goal are intentionally left untouched.
-- Fix their goal first, then re-run this migration.
