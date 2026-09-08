-- ============================================================
-- rate_limits — server-side rate limiting for the AI edge functions.
-- Replaces the in-memory Map() (per-isolate, reset on cold start, not shared
-- across concurrent isolates) with a real per-user limit persisted in Postgres.
--
-- Fixed-window counter keyed by (user_id, func, minute). Atomic INCR via
-- INSERT ... ON CONFLICT DO UPDATE ... RETURNING (no read-modify-write race).
-- Self-cleaning: each hit deletes ALL windows older than 5 minutes (global, not
-- just the caller's) so residual rows from deleted accounts also get swept.
--
-- Access: service_role only (edge functions). RLS on, no policies, grants revoked.
-- Run in Supabase SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS rate_limits (
  user_id      UUID        NOT NULL,   -- no FK to auth.users on purpose: rows are
                                       -- ephemeral (<5 min) and we avoid the constraint
                                       -- cost; orphans from deleted accounts are swept
                                       -- by the global cleanup in rate_limit_hit().
  func         TEXT        NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  count        INTEGER     NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, func, window_start)
);

-- Index to make the global stale-window cleanup cheap.
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);

-- Lock down: only service_role touches this table.
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rate_limits FROM PUBLIC, anon, authenticated;
-- (no policies → authenticated/anon have no access; service_role bypasses RLS.)

-- ─── Atomic hit: increment this minute's counter, clean old windows, return count.
-- SECURITY INVOKER (default): the caller is service_role (edge function), which
-- bypasses RLS. No elevated privileges needed. Not exposed to clients.
CREATE OR REPLACE FUNCTION rate_limit_hit(p_user_id UUID, p_func TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  -- FIXED WINDOW (deliberate, not an oversight): the window is the wall-clock
  -- minute. This allows an edge burst — up to `max` at the end of one minute plus
  -- `max` at the start of the next (≈2×max within a few seconds). Acceptable for
  -- our goal (curbing AI cost abuse, not fine-grained DoS) and far simpler than a
  -- sliding window. Migrate to sliding only if that burst ever matters; the schema
  -- doesn't need to change for it.
  v_window TIMESTAMPTZ := date_trunc('minute', now());
  v_count  INTEGER;
BEGIN
  INSERT INTO rate_limits (user_id, func, window_start, count)
  VALUES (p_user_id, p_func, v_window, 1)
  ON CONFLICT (user_id, func, window_start)
  DO UPDATE SET count = rate_limits.count + 1
  RETURNING count INTO v_count;

  -- GLOBAL opportunistic cleanup: sweep every stale window, not just this user's.
  -- This guarantees residual rows from DELETED accounts (whose owner will never
  -- hit again to clean their own) are removed by any other user's hit. The table
  -- stays bounded to the last ~5 min of active users × functions.
  DELETE FROM rate_limits
  WHERE window_start < v_window - interval '5 minutes';

  RETURN v_count;
END;
$$;

-- Grants: revoke PUBLIC default, allow only service_role.
REVOKE ALL ON FUNCTION rate_limit_hit(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rate_limit_hit(UUID, TEXT) TO service_role;
