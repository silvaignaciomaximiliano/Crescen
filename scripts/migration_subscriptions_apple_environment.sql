-- Migration: Add apple_environment to subscriptions
-- Fecha: 2026-09-16
-- Descripción: Distingue el entorno del recibo Apple (Production vs Sandbox) para que una
--              notificación de sandbox NO pueda tocar una fila de producción. Hoy el lookup de
--              iap-apple-notifications busca SOLO por apple_original_transaction_id, y ese id
--              PUEDE repetirse entre sandbox y producción cuando el mismo Apple ID compra en
--              ambos (sandbox y prod son universos separados de Apple). Guardando el entorno y
--              filtrando por él, una notificación de sandbox nunca matchea una fila de producción.
--
--              Nullable (sin default): las filas IAP existentes quedan NULL y se backfillean
--              explícitamente abajo. El lookup filtrará por entorno EXACTO (sin tratar NULL como
--              producción — con el backfill no quedan NULLs relevantes, y un fallback ambiguo
--              sería peor). Filas MP no usan esta columna (quedan NULL, correcto).
--
-- Grants (regla del proyecto): ALTER TABLE ADD COLUMN NO dispara los default privileges de
-- Postgres (eso es solo en CREATE TABLE). La columna hereda grants + RLS de `subscriptions`
-- (acotados por auth.uid()). No se agregan GRANT/REVOKE. Verificación abajo, NO asumir.

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS apple_environment TEXT;

-- Constraint: si viene, solo valores válidos de Apple. NULL permitido (filas MP / legacy).
ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_apple_environment_check
  CHECK (apple_environment IS NULL OR apple_environment IN ('Production', 'Sandbox'));

-- ─── Backfill (lección de hoy: verificar, no asumir) ─────────────────────────
-- Hoy existe UNA sola fila IAP (payment_channel = 'apple_iap'), de PRODUCCIÓN
-- (silva.ignaciomaximiliano@gmail.com, apple_original_transaction_id 570002686589194).
-- Se marca explícitamente como 'Production'. Con una sola fila no vale un fallback ambiguo.
UPDATE subscriptions
   SET apple_environment = 'Production', updated_at = NOW()
 WHERE payment_channel = 'apple_iap'
   AND apple_environment IS NULL;

-- ─── Verificación (correr después, NO dar por aplicada la migración sin esto) ─

-- 1. La columna existe, nullable, sin default:
-- SELECT column_name, data_type, is_nullable, column_default
--   FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'apple_environment';

-- 2. El backfill dejó la fila IAP como 'Production' y NO hay filas apple_iap en NULL:
-- SELECT payment_channel, apple_environment, count(*)
--   FROM subscriptions
--  GROUP BY payment_channel, apple_environment
--  ORDER BY payment_channel, apple_environment;
-- (esperado: apple_iap → Production; mercadopago/trial → NULL)

-- 3. Grants de tabla sin cambios (anon/authenticated igual que antes del ALTER):
-- SELECT grantee, privilege_type
--   FROM information_schema.role_table_grants
--  WHERE table_schema = 'public' AND table_name = 'subscriptions'
--  ORDER BY grantee, privilege_type;

-- 4. RLS sigue habilitada:
-- SELECT relrowsecurity FROM pg_class WHERE oid = 'public.subscriptions'::regclass;
