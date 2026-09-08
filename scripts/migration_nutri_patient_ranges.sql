-- Migration: nutri-patient-ranges (#56-18)
-- Fecha: 2026-08-02
-- Descripción: Unificación del sistema de clasificación nutricional.
-- Cero datos nutri en producción: se elimina el modelo legacy sin backfill.
--
-- MODELO DE DATOS:
--   profiles (paciente)         → rangos OPERATIVOS (fuente única, escritos por nutri o por el paciente)
--   nutri_control_periods       → rangos HISTÓRICOS (snapshot por control, nunca para clasificar)
--   nutri_patients              → copia de conveniencia de metas macro del control vigente
--                                 (protein_goal, carb_goal, fat_goal). Se escribe junto con el control.
--   daily_energy_summaries      → snapshot por día (ya existe: goal, balance_min, balance_max, caloric_target)

-- ═══════════════════════════════════════════════════════════════════════
-- 1. ELIMINAR campos legacy del perfil del NUTRICIONISTA
--    (rangos globales que se aplicaban a todos los pacientes)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE profiles DROP COLUMN IF EXISTS nutri_range_min;
ALTER TABLE profiles DROP COLUMN IF EXISTS nutri_range_max;
ALTER TABLE profiles DROP COLUMN IF EXISTS nutri_goal;

-- ═══════════════════════════════════════════════════════════════════════
-- 2. AGREGAR campos de referencia calórica en profiles del PACIENTE
--    (informativa, nunca denominador del porcentaje)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS nutri_caloric_ref INT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS nutri_caloric_ref_date DATE;

-- ═══════════════════════════════════════════════════════════════════════
-- 3. ELIMINAR calorie_goal de nutri_patients
--    (la tabla de relación no guarda rangos ni referencia calórica.
--     protein_goal, carb_goal, fat_goal se conservan como copia de
--     conveniencia del control vigente — se escriben en la misma
--     operación que nutri_control_periods, nunca por separado.)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE nutri_patients DROP COLUMN IF EXISTS calorie_goal;

-- ═══════════════════════════════════════════════════════════════════════
-- 4. AGREGAR campos de rango al registro HISTÓRICO de controles
--    (nutri_control_periods guarda qué se prescribió en cada control.
--     calorie_goal se CONSERVA como referencia histórica.
--     goal, balance_min, balance_max se AGREGAN como snapshot del rango.)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE nutri_control_periods ADD COLUMN IF NOT EXISTS goal TEXT;
ALTER TABLE nutri_control_periods ADD COLUMN IF NOT EXISTS balance_min INT;
ALTER TABLE nutri_control_periods ADD COLUMN IF NOT EXISTS balance_max INT;

-- ═══════════════════════════════════════════════════════════════════════
-- 5. FUNCIÓN ATÓMICA: close_and_update_patient_ranges
--    Ejecuta en una transacción implícita:
--    a) Cierra días elegibles del paciente con valores finales
--    b) Actualiza día en curso con nuevos rangos + caloric_target
--    c) Escribe en profiles del paciente
--
--    Elegibilidad de cierre (replica DayClosureProvider):
--    - Whoop: window_start + 36h < NOW()
--    - Apple/HC: window_end + 48h < NOW()
--    - Manual: siempre elegible
--    - derived_date >= today: NUNCA se cierra (día en curso)
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION close_and_update_patient_ranges(
  p_patient_id UUID,
  p_new_goal TEXT,
  p_new_balance_min INT,
  p_new_balance_max INT,
  p_caloric_ref INT DEFAULT NULL,
  p_caloric_ref_date DATE DEFAULT NULL,
  p_today DATE DEFAULT CURRENT_DATE
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path so a SECURITY DEFINER function can't be tricked into resolving
-- objects from an attacker-controlled schema.
SET search_path = public
AS $$
DECLARE
  closed_count INT := 0;
  row RECORD;
  final_ingested INT;
  final_burned NUMERIC;
BEGIN
  -- ─── AUTHZ GUARD ────────────────────────────────────────────────────
  -- SECURITY DEFINER bypasses RLS, so this function MUST authorize the caller
  -- itself. Two legitimate callers:
  --   1. service_role (the nutri-invite edge function, which already verified
  --      the nutri↔patient link). auth.uid() is NULL under service_role → allow.
  --   2. An authenticated nutri calling directly: auth.uid() is their id → they
  --      must have an ACTIVE link to p_patient_id, or we reject.
  -- Anyone else (anon/public, or a nutri targeting a patient that isn't theirs)
  -- is rejected. This closes the direct-RPC bypass regardless of GRANTs.
  IF auth.uid() IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM nutri_patients
      WHERE nutri_id = auth.uid()
        AND patient_id = p_patient_id
        AND status = 'active'
    ) THEN
      RAISE EXCEPTION 'not authorized for patient %', p_patient_id
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  -- ─── PASO A: Cerrar días ELEGIBLES del paciente ─────────────────────
  FOR row IN
    SELECT id, derived_date, provider, window_start, window_end, kcal_burned, kcal_ingested
    FROM daily_energy_summaries
    WHERE user_id = p_patient_id
      AND is_closed = false
      AND derived_date < p_today
  LOOP
    -- Check eligibility per provider
    IF row.provider = 'whoop' THEN
      -- Eligible only if window_start > 36 hours old
      IF (EXTRACT(EPOCH FROM (NOW() - row.window_start)) / 3600) <= 36 THEN
        CONTINUE;
      END IF;
    ELSIF row.provider IN ('apple', 'health_connect') THEN
      -- Eligible only if window_end + 48h < NOW
      IF row.window_end IS NULL OR (NOW() < row.window_end + INTERVAL '48 hours') THEN
        CONTINUE;
      END IF;
    ELSIF row.provider = 'manual' THEN
      NULL; -- Always eligible
    ELSE
      CONTINUE; -- Unknown provider, skip
    END IF;

    -- Get final kcal_ingested from food_logs
    SELECT COALESCE(SUM(kcal), 0) INTO final_ingested
    FROM food_logs
    WHERE user_id = p_patient_id AND date = row.derived_date;

    -- Get final kcal_burned from wearable_daily_metrics
    SELECT calories_burned INTO final_burned
    FROM wearable_daily_metrics
    WHERE user_id = p_patient_id AND metric_date = row.derived_date
    LIMIT 1;

    -- Close the day with final values
    UPDATE daily_energy_summaries
    SET
      is_closed = true,
      closed_at = NOW(),
      kcal_ingested = COALESCE(final_ingested, kcal_ingested),
      kcal_burned = COALESCE(final_burned, kcal_burned)
    WHERE id = row.id
      AND is_closed = false; -- Safety: only close if still open

    closed_count := closed_count + 1;
  END LOOP;

  -- ─── PASO B: Actualizar día en curso con nuevos rangos + caloric_target
  UPDATE daily_energy_summaries
  SET
    goal = p_new_goal,
    balance_min = p_new_balance_min,
    balance_max = p_new_balance_max,
    caloric_target = p_caloric_ref
  WHERE user_id = p_patient_id
    AND is_closed = false
    AND derived_date >= p_today;

  -- ─── PASO C: Escribir en profiles del paciente ─────────────────────
  UPDATE profiles
  SET
    goal = p_new_goal,
    balance_min = p_new_balance_min,
    balance_max = p_new_balance_max,
    nutri_caloric_ref = p_caloric_ref,
    nutri_caloric_ref_date = p_caloric_ref_date,
    updated_at = NOW()
  WHERE id = p_patient_id;

  RETURN json_build_object(
    'ok', true,
    'closed_count', closed_count
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════
-- 6. GRANTS — SECURITY DEFINER function: lock down execution.
--    Postgres grants EXECUTE to PUBLIC by default on CREATE FUNCTION, which is
--    how anon/public ended up able to call this. We REVOKE that first, then
--    grant ONLY to service_role (the nutri-invite edge function runs as
--    service_role). The edge function already verifies the nutri↔patient link,
--    and the in-function AUTHZ GUARD above is the second barrier.
--    NOTE: 'authenticated' is intentionally NOT granted — a nutri calling
--    directly would bypass the edge function; the guard would still stop cross-
--    patient writes, but we don't expose the RPC to clients at all.
-- ═══════════════════════════════════════════════════════════════════════
REVOKE ALL ON FUNCTION close_and_update_patient_ranges FROM PUBLIC;
REVOKE ALL ON FUNCTION close_and_update_patient_ranges FROM anon;
REVOKE ALL ON FUNCTION close_and_update_patient_ranges FROM authenticated;
GRANT EXECUTE ON FUNCTION close_and_update_patient_ranges TO service_role;
