-- Migration: barcode-food-registration
-- Fecha: 2026-08-02
-- Descripción: Agrega soporte de GTIN, brand y nutrition_base a user_foods
-- Safe con app actual en producción: solo agrega columnas e índices.

-- ═══════════════════════════════════════════════════════════════════════
-- 1. Columna GTIN (código de barras del producto)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE user_foods
  ADD COLUMN IF NOT EXISTS gtin TEXT;

-- Constraint: solo dígitos, 8-14 caracteres
ALTER TABLE user_foods
  ADD CONSTRAINT user_foods_gtin_format
  CHECK (gtin IS NULL OR gtin ~ '^\d{8,14}$');

-- UNIQUE parcial: un usuario no puede tener dos registros con el mismo GTIN
-- (WHERE gtin IS NOT NULL evita conflictos con registros sin GTIN)
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_foods_user_gtin_unique
  ON user_foods (user_id, gtin)
  WHERE gtin IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════════
-- 2. Columna brand (marca del producto)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE user_foods
  ADD COLUMN IF NOT EXISTS brand TEXT;

-- ═══════════════════════════════════════════════════════════════════════
-- 3. Columna nutrition_base (base nutricional: 100g o 100ml)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE user_foods
  ADD COLUMN IF NOT EXISTS nutrition_base TEXT DEFAULT '100g';

ALTER TABLE user_foods
  ADD CONSTRAINT user_foods_nutrition_base_check
  CHECK (nutrition_base IN ('100g', '100ml'));

-- ═══════════════════════════════════════════════════════════════════════
-- 4. Extender constraint de origen para incluir 'off'
-- ═══════════════════════════════════════════════════════════════════════
-- Drop ALL possible constraint names (past migrations used different names)
DO $$
DECLARE
  r RECORD;
BEGIN
  -- Drop any CHECK constraint on the 'origen' column, regardless of name
  FOR r IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attnum = ANY(con.conkey) AND att.attrelid = con.conrelid
    WHERE con.conrelid = 'user_foods'::regclass
      AND con.contype = 'c'
      AND att.attname = 'origen'
  LOOP
    EXECUTE format('ALTER TABLE user_foods DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

-- Crear nueva constraint con todos los valores válidos
ALTER TABLE user_foods
  ADD CONSTRAINT user_foods_origen_check
  CHECK (origen IN ('ai_estimate', 'label', 'user_adjusted', 'off'));

-- ═══════════════════════════════════════════════════════════════════════
-- 5. Permitir tipo NULL (para productos escaneados sin clasificar aún)
-- ═══════════════════════════════════════════════════════════════════════
-- Si hay un NOT NULL constraint en tipo, quitarlo:
DO $$
BEGIN
  ALTER TABLE user_foods ALTER COLUMN tipo DROP NOT NULL;
EXCEPTION WHEN OTHERS THEN
  NULL; -- ya es nullable
END $$;

-- ═══════════════════════════════════════════════════════════════════════
-- 6. RLS: sin cambios (user_foods ya tiene RLS por user_id)
-- ═══════════════════════════════════════════════════════════════════════
