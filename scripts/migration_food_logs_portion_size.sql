-- Migration: Add portion_size_g column to food_logs
-- Fecha: 2026-09-16
-- Descripción: Guarda el TAMAÑO de una porción (g o ml) del registro, para poder
--              derivar el número de porciones en HOY como gr / portion_size_g.
--              Se guarda el tamaño, NO el número de porciones: si el usuario edita
--              los gramos después, el cálculo sigue correcto. Guardar "2" fijo se
--              desincronizaría.
--              Nullable, sin default, sin backfill. Las filas existentes quedan null
--              y se ven como hoy (rama de porción única sin línea de porciones).
--              NO toca `servings` (su significado actual es contador de acumulación
--              del quick add — no confundir con porciones ingresadas).
--
-- Sobre grants (regla crítica del proyecto): ALTER TABLE ADD COLUMN NO dispara los
-- default privileges de Postgres (eso solo pasa en CREATE TABLE). La columna hereda
-- automáticamente los grants y las RLS policies de la tabla food_logs existente, que
-- ya están acotados por auth.uid(). Por eso NO se agregan GRANT/REVOKE aquí. Igual se
-- deja abajo la verificación (information_schema + pg_policies) para confirmarlo en la
-- base en vez de asumirlo — el default de GRANT ALL ya mordió tres veces.

ALTER TABLE food_logs ADD COLUMN IF NOT EXISTS portion_size_g NUMERIC;

-- Constraint: si viene, tiene que ser > 0 (un tamaño de porción de 0 o negativo no
-- tiene sentido y rompería la división gr / portion_size_g). Null permitido.
ALTER TABLE food_logs
  ADD CONSTRAINT food_logs_portion_size_g_check
  CHECK (portion_size_g IS NULL OR portion_size_g > 0);

-- ─── Verificación (correr después del ALTER, NO asumir) ──────────────────────

-- 1. La columna existe y es nullable, sin default:
-- SELECT column_name, data_type, is_nullable, column_default
--   FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'food_logs' AND column_name = 'portion_size_g';

-- 2. Grants sobre la tabla (confirmar que anon/authenticated NO ganaron nada nuevo;
--    deben verse iguales a antes del ALTER — la columna no cambia los grants de tabla):
-- SELECT grantee, privilege_type
--   FROM information_schema.role_table_grants
--  WHERE table_schema = 'public' AND table_name = 'food_logs'
--  ORDER BY grantee, privilege_type;

-- 3. RLS policies vigentes (confirmar que siguen filtrando por auth.uid() y que no
--    hay ninguna policy permisiva nueva que exponga la columna):
-- SELECT policyname, cmd, roles, qual, with_check
--   FROM pg_policies
--  WHERE schemaname = 'public' AND tablename = 'food_logs'
--  ORDER BY policyname;

-- 4. RLS sigue habilitada en la tabla:
-- SELECT relrowsecurity, relforcerowsecurity
--   FROM pg_class WHERE oid = 'public.food_logs'::regclass;
