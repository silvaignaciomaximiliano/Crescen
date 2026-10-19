-- Coach IA — explicit consent timestamp (Apple Guideline 5.1.2(i)).
-- Records WHEN the user explicitly accepted that the Coach sends their day's data to
-- Anthropic (Claude). NULL = not yet accepted → the Coach shows the consent gate and
-- blocks sending until the user taps "Entendido". Auditable, cross-device, survives
-- reinstall (lives in profiles, not local storage).
--
-- The write is DB-first: the Coach only unlocks after this column is confirmed set, so a
-- failed write never leaves the user chatting without a recorded consent.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS coach_consent_at timestamptz;

-- ─── Grants ──────────────────────────────────────────────────────────────────
-- No new grants are needed: ADD COLUMN inherits the table's existing privileges and
-- does NOT re-trigger Supabase default privileges (verified pattern — same as
-- subscriptions.apple_environment). profiles already has RLS with per-user policies
-- (auth.uid() = id) governing SELECT/UPDATE; this column rides on them. The client
-- updates its OWN row via the existing authenticated UPDATE policy; no service_role
-- grant required for this field. Documented here so the audit (information_schema /
-- \dp) doesn't flag a "missing" grant — the inheritance is intentional, not an omission.
--
-- To VERIFY in the DB after running (do not trust this file alone — the repo says what
-- someone wrote, not what ran):
--   select column_name, data_type from information_schema.columns
--     where table_schema='public' and table_name='profiles' and column_name='coach_consent_at';
