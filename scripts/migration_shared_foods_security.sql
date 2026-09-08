-- ============================================================
-- shared_foods — crowdsourced food catalog: definition + security lockdown
--
-- WHY THIS FILE EXISTS: shared_foods was created directly in the Supabase
-- dashboard and never versioned in the repo, so a code-only audit couldn't see
-- its (over-permissive) policies. Its UPDATE policy allowed ANY authenticated
-- user to modify ANY row/column — a user could rewrite another food's macros or
-- name, poisoning the shared catalog for everyone. This file:
--   1. Reconstructs the table definition (idempotent — safe on the existing table).
--   2. Locks writes: SELECT stays public; INSERT/UPDATE are removed for clients.
--      The only writer is the shared-food-contribute edge function (service_role),
--      which validates macros and only ever bumps usage_count on existing rows.
--
-- Run in Supabase SQL Editor. Idempotent: safe to run on the current DB.
-- ============================================================

-- ─── 1. Table (reconstructed from the columns the app uses) ──────────────────
CREATE TABLE IF NOT EXISTS shared_foods (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,   -- dedup key (lowercase name)
  kcal            NUMERIC NOT NULL,       -- per stored portion `gr`
  prot            NUMERIC NOT NULL,
  carb            NUMERIC NOT NULL,
  fat             NUMERIC NOT NULL,
  gr              NUMERIC NOT NULL,
  usage_count     INTEGER NOT NULL DEFAULT 1,
  source          TEXT DEFAULT 'ai',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shared_foods_normalized ON shared_foods(normalized_name);
CREATE INDEX IF NOT EXISTS idx_shared_foods_usage ON shared_foods(usage_count DESC);

ALTER TABLE shared_foods ENABLE ROW LEVEL SECURITY;

-- ─── 2. Drop the over-permissive policies currently in the DB ────────────────
-- The names below are the ones observed in the DB. IF EXISTS makes this safe even
-- if a name differs — but verify with: SELECT policyname FROM pg_policies
-- WHERE tablename = 'shared_foods';  and drop any remaining write policy.
DROP POLICY IF EXISTS "Authenticated users can update usage" ON shared_foods;
DROP POLICY IF EXISTS "Authenticated users can insert" ON shared_foods;
DROP POLICY IF EXISTS "Authenticated users can insert foods" ON shared_foods;

-- ─── 3. SELECT stays open — the catalog is meant to be read by everyone ──────
DROP POLICY IF EXISTS "Anyone can read shared foods" ON shared_foods;
CREATE POLICY "Anyone can read shared foods"
  ON shared_foods FOR SELECT
  USING (true);

-- ─── 4. Remove client write access entirely ─────────────────────────────────
-- No INSERT/UPDATE/DELETE policies for anon/authenticated → clients cannot write.
-- Also revoke table-level grants so the RLS "no policy" state is unambiguous.
-- service_role bypasses RLS and keeps full access (used by the edge function).
REVOKE INSERT, UPDATE, DELETE ON shared_foods FROM anon, authenticated;

-- Result:
--   anon/authenticated : SELECT only (via policy above).
--   service_role       : full access (edge function shared-food-contribute).
-- Any write attempt from a client is rejected: no policy + no grant.
