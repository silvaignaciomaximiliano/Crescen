-- migration_rate_limits_daily.sql
--
-- Adds a DAILY per-user cap on top of the existing per-minute limiter
-- (migration_rate_limits.sql). The minute limiter curbs bursts; this curbs sustained
-- volume and multi-account abuse of expensive LLM calls (ai-coach).
--
-- Reuses the SAME rate_limits table, keyed by (user_id, func, window_start) where the
-- daily variant stores window_start = date_trunc('day', now()) and a distinct func
-- (e.g. 'ai-coach-daily'). The minute and daily counters never collide: different func +
-- different window granularity → different PRIMARY KEY rows.
--
-- Cleanup horizon here is 2 DAYS (not 5 min): a daily row must survive the whole day it
-- counts. The minute function's 5-min sweep would wrongly delete today's daily row, so the
-- daily function has its own sweep. (The minute function's sweep also won't touch daily
-- rows within its 5-min horizon; a daily row older than 5 min could be swept by the minute
-- function — so the daily counter and minute counter must NOT share the sweep. To avoid the
-- minute sweep deleting daily rows, the daily rows use a func value that the minute sweep
-- still deletes by window_start alone. FIX: scope each sweep to its OWN func.)

-- Re-scope the MINUTE sweep to only its own minute-granularity rows, so it never deletes
-- daily rows. (Idempotent redefinition of rate_limit_hit with a func-scoped cleanup.)
CREATE OR REPLACE FUNCTION rate_limit_hit(p_user_id UUID, p_func TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_window TIMESTAMPTZ := date_trunc('minute', now());
  v_count  INTEGER;
BEGIN
  INSERT INTO rate_limits (user_id, func, window_start, count)
  VALUES (p_user_id, p_func, v_window, 1)
  ON CONFLICT (user_id, func, window_start)
  DO UPDATE SET count = rate_limits.count + 1
  RETURNING count INTO v_count;

  -- Sweep stale windows for THIS func only (so the minute sweep never removes daily rows,
  -- which live under a different func and a day-long window).
  DELETE FROM rate_limits
  WHERE func = p_func AND window_start < v_window - interval '5 minutes';

  RETURN v_count;
END;
$$;

-- DAILY hit: increment today's counter for this func, sweep this func's rows older than
-- 2 days, return the running count.
CREATE OR REPLACE FUNCTION rate_limit_hit_daily(p_user_id UUID, p_func TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_window TIMESTAMPTZ := date_trunc('day', now());
  v_count  INTEGER;
BEGIN
  INSERT INTO rate_limits (user_id, func, window_start, count)
  VALUES (p_user_id, p_func, v_window, 1)
  ON CONFLICT (user_id, func, window_start)
  DO UPDATE SET count = rate_limits.count + 1
  RETURNING count INTO v_count;

  -- Sweep this daily func's rows older than 2 days (yesterday's rows linger briefly, then go).
  DELETE FROM rate_limits
  WHERE func = p_func AND window_start < v_window - interval '2 days';

  RETURN v_count;
END;
$$;

-- Grants: revoke PUBLIC default, allow only service_role.
REVOKE ALL ON FUNCTION rate_limit_hit_daily(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rate_limit_hit_daily(UUID, TEXT) TO service_role;
