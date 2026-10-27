-- Migration: Modo "Objetivo de calorías" (sin wearable)
-- Fecha: 2026-10-27
-- Descripción:
--   Usuarios sin wearable compatible (Huawei/Xiaomi/sin reloj) siguen un OBJETIVO de calorías
--   (cuánto quieren comer al día) en vez de un balance contra el gasto. Columnas nuevas en
--   `profiles`:
--     - tracking_mode   'wearable' (default, el de siempre) | 'target' (modo objetivo)
--     - caloric_target  objetivo de calorías del usuario (kcal/día), nullable (solo en modo target)
--     - target_range_min / target_range_max  rango % PROPIO del objetivo (default 90/110,
--       simétrico: "comer el objetivo"). NO reusa balance_min/max (esos son el rango sobre el GASTO).
--
--   `daily_energy_summaries` NO necesita columnas nuevas: el snapshot por día reusa
--   caloric_target + balance_min/max (ya existentes) cuando provider='manual'. Ver la query de
--   verificación al final (confirmar que caloric_target está vacío en prod antes de usarlo).
--
-- EJECUTAR: TODO JUNTO (solo agrega columnas a profiles; no modifica datos existentes).
--   Los usuarios existentes quedan tracking_mode='wearable' por DEFAULT → comportamiento idéntico.

-- ═══════════════════════════════════════════════════════════════════════
-- 1. PROFILES — modo de seguimiento + objetivo de calorías + su rango
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS tracking_mode TEXT NOT NULL DEFAULT 'wearable';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS caloric_target INT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS target_range_min INT DEFAULT 90;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS target_range_max INT DEFAULT 110;

-- CHECK de dominio de tracking_mode (idempotente: solo si no existe ya).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_tracking_mode_check'
  ) THEN
    ALTER TABLE profiles
      ADD CONSTRAINT profiles_tracking_mode_check
      CHECK (tracking_mode IN ('wearable', 'target'));
  END IF;
END $$;

COMMENT ON COLUMN profiles.tracking_mode IS
  'wearable (default) = balance contra el gasto del wearable. target = sin wearable, sigue un objetivo de calorías. Flag explícito, nunca inferido de active_provider null.';
COMMENT ON COLUMN profiles.caloric_target IS
  'Objetivo de calorías del usuario (kcal/día) en modo target. NULL en modo wearable.';
COMMENT ON COLUMN profiles.target_range_min IS
  'Porcentaje mínimo del objetivo de calorías para considerar un día "en objetivo" (default 90).';
COMMENT ON COLUMN profiles.target_range_max IS
  'Porcentaje máximo del objetivo de calorías para considerar un día "en objetivo" (default 110).';

-- ═══════════════════════════════════════════════════════════════════════
-- 2. GRANTS — defensa en profundidad (convención del proyecto)
-- ═══════════════════════════════════════════════════════════════════════
-- `profiles` es una tabla PREEXISTENTE. ADD COLUMN NO dispara default privileges nuevos: las
-- columnas heredan los grants ya vigentes de la tabla (RLS por auth.uid() sobre el propio row).
-- NO se crea objeto nuevo → no hay un grant default implícito que revocar para estas columnas.
-- Se dejan los REVOKE/GRANT explícitos de todos modos, como red (idempotentes, no cambian el
-- estado vigente de `profiles`: ya está en este esquema desde migraciones previas).
REVOKE ALL ON TABLE public.profiles FROM anon;
REVOKE ALL ON TABLE public.profiles FROM authenticated;
-- El cliente autenticado lee/escribe su PROPIO row vía RLS (policies existentes por auth.uid()).
-- Reotorgar lo mínimo que esas policies necesitan (SELECT/INSERT/UPDATE del propio row).
GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

-- ═══════════════════════════════════════════════════════════════════════
-- 3. VERIFICACIÓN — columnas creadas
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT column_name, data_type, column_default, is_nullable
-- FROM information_schema.columns
-- WHERE table_schema = 'public' AND table_name = 'profiles'
--   AND column_name IN ('tracking_mode', 'caloric_target', 'target_range_min', 'target_range_max');

-- ═══════════════════════════════════════════════════════════════════════
-- 4. PRE-CHECK OBLIGATORIO — confirmar que caloric_target de daily_energy_summaries está vacío
--    ANTES de reusarlo para el modo target. Está marcado "Reserved for #56-18" (nutri) y el flujo
--    nutri está detrás de NUTRI_ROLE_ENABLED (apagado), así que debería estar 100% NULL.
--    CORRER ESTO EN PRODUCCIÓN Y CONFIRMAR 0 filas antes de desplegar el código del modo target.
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT count(*) AS filas_con_caloric_target
-- FROM daily_energy_summaries
-- WHERE caloric_target IS NOT NULL;
--   -- Esperado: 0. Si > 0, investigar qué las escribió (¿flujo nutri activo?) ANTES de reusar
--   -- la columna para el modo target, para no mezclar semánticas (objetivo del usuario vs del nutri).
