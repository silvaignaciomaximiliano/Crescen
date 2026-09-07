-- ============================================================
-- whoop_token_rotating_at — optimistic lock to serialize refresh-token rotation
-- across devices that share one token slot (profiles.whoop_tokens_enc).
--
-- Problem: Whoop rotates and invalidates the old refresh token on every refresh
-- (single-use). With a single token slot per user, two devices refreshing around
-- the same time invalidate each other's token and "take turns" logging out.
--
-- Mechanism: a device sets rotating_at = now() before rotating. Other devices
-- that see a recent value (within the TTL) wait and re-read instead of rotating.
-- The lock is CLEARED (set to null) in a finally after the rotation attempt, so a
-- handled error releases it immediately. The TTL is only the safety net for a
-- hard process crash — a stale value is ignored after the window.
-- ============================================================

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS whoop_token_rotating_at TIMESTAMPTZ;
