-- ════════════════════════════════════════════════════════════════════════════════
-- migration_correct_closed_day.sql
--
-- Función de corrección ATÓMICA del gasto (kcal_burned) de un día YA CERRADO, para la
-- edge function `correct-closed-day`. Escribe las DOS tablas (daily_energy_summaries +
-- wearable_daily_metrics) en UNA transacción: si cualquiera falla, revierte → nunca
-- quedan desalineadas (punto 4 del diseño).
--
-- POR QUÉ SECURITY INVOKER (no DEFINER):
--   El trigger trg_prevent_closed_update (migration_daily_energy_summaries.sql) bloquea
--   el UPDATE de una fila is_closed=true salvo que current_setting('role') = 'service_role'.
--   SECURITY DEFINER cambia los PRIVILEGIOS (al owner), NO el current_setting('role') —
--   ese refleja el rol de la SESIÓN (el que conecta). La edge function llama con la
--   service_role key → la sesión ES service_role → el trigger la deja pasar. Por eso la
--   función corre SECURITY INVOKER (default): hereda el rol de la sesión (service_role) y
--   el trigger ve 'service_role'. No se necesita DEFINER; usarlo solo ampliaría privilegios
--   sin resolver el gate del trigger (que mira el rol de sesión, no los privilegios).
--
-- SEGURIDAD / GRANTS (regla del proyecto — ver conventions.md "Seguridad SQL"):
--   Default de Postgres: EXECUTE a PUBLIC. Se revoca a PUBLIC/anon/authenticated y se
--   otorga SOLO a service_role. El cliente NO puede invocarla por RPC con la anon key.
--   La autorización del usuario la hace la edge function (valida el JWT y pasa p_user_id
--   desde el token, nunca desde el body). La función igual filtra por p_user_id en el
--   WHERE (defensa en profundidad: aunque se invocara con otro user, solo tocaría filas
--   de ese user, y nunca una fila abierta ni de otra persona).
--
-- QUÉ MODIFICA (estrictamente lo necesario):
--   daily_energy_summaries: kcal_burned, updated_at.   NADA de is_closed/ingested/goals/window.
--   wearable_daily_metrics: calories_burned, updated_at.
--   El balance/clasificación se derivan en lectura desde kcal_burned → corregir ese número
--   alcanza y no deja etiqueta vieja.
--
-- IDEMPOTENTE: CREATE OR REPLACE. No crea tablas. Correr en el editor SQL (service_role)
-- y verificar con information_schema.routine_privileges que el GRANT quedó solo en service_role.
-- ════════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION correct_closed_day_burned(
  p_user_id   UUID,
  p_date      DATE,
  p_provider  TEXT,
  p_kcal      INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_rows INTEGER;
BEGIN
  -- 1) daily_energy_summaries — solo días CERRADOS del propio user. El trigger de
  --    inmutabilidad deja pasar porque la sesión es service_role (la edge function).
  UPDATE daily_energy_summaries
     SET kcal_burned = p_kcal,
         updated_at  = now()
   WHERE user_id      = p_user_id
     AND derived_date = p_date
     AND is_closed    = TRUE;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    -- No había fila cerrada del user para ese día → no corregimos nada. Devolver false
    -- (la edge function ya validó pertenencia/cierre/ventana; esto es la última red).
    RETURN FALSE;
  END IF;

  -- 2) wearable_daily_metrics — mantener consistente la fila gemela del mismo día/provider.
  --    En la MISMA transacción: si este UPDATE fallara, el UPDATE (1) se revierte.
  UPDATE wearable_daily_metrics
     SET calories_burned = p_kcal,
         updated_at      = now()
   WHERE user_id     = p_user_id
     AND metric_date = p_date
     AND provider    = p_provider;

  RETURN TRUE;
END;
$$;

-- ─── Grants: revocar el default (EXECUTE a PUBLIC) y otorgar solo a service_role ──────
REVOKE ALL ON FUNCTION correct_closed_day_burned(UUID, DATE, TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION correct_closed_day_burned(UUID, DATE, TEXT, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION correct_closed_day_burned(UUID, DATE, TEXT, INTEGER) FROM authenticated;
GRANT EXECUTE ON FUNCTION correct_closed_day_burned(UUID, DATE, TEXT, INTEGER) TO service_role;

-- ─── Verificación post (correr aparte, debe devolver solo service_role) ───────────────
-- SELECT grantee, privilege_type
-- FROM information_schema.routine_privileges
-- WHERE routine_name = 'correct_closed_day_burned';
