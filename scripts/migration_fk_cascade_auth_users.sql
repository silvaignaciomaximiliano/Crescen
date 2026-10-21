-- ============================================================
-- migration_fk_cascade_auth_users.sql
-- Fecha: 2026-10-21
-- Ejecutar en Supabase SQL Editor (NO corre solo — ver session_log).
--
-- CONTEXTO (hallazgo 2026-10-21): delete-account confía en admin.deleteUser + cascade de
-- FKs a auth.users. Las FK realmente FALTABAN (confirmado con pg_constraint). Las migraciones
-- del Grupo A declaraban `REFERENCES auth.users(id) ON DELETE CASCADE` dentro de
-- `CREATE TABLE IF NOT EXISTS`, pero como las tablas ya existían (creadas a mano en el
-- dashboard), el IF NOT EXISTS fue un no-op y la FK NUNCA se aplicó. El Grupo B (profiles,
-- food_logs, etc.) ni siquiera tiene migración. Resultado: admin.deleteUser borraba solo
-- auth.users y dejaba todos los datos huérfanos.
--
-- OJO con el detector: la investigación arrancó por una query a `information_schema` que dio
-- CERO FKs — pero esa query es INVÁLIDA para FKs hacia auth.users (information_schema no ve el
-- schema `auth`, así que da cero AUNQUE existan). El cero real sí coincidió con que faltaban,
-- pero por casualidad: para verificar FKs contra auth.users SIEMPRE usar pg_constraint (ver
-- VERIFICACIÓN POST-MIGRACIÓN al final). Verificado: HOY hay CERO huérfanos (nadie usó el
-- botón), así que esta migración se aplicó sin limpieza previa.
--
-- Esta migración agrega las FK que faltan. CASCADE para datos del usuario; SET NULL
-- para historial que se conserva anonimizado (payments, feedback, telemetry_config,
-- nutri_patients.patient_id).
--
-- NO incluye:
--   - shared_foods: catálogo anónimo, NO tiene columna de usuario (verificado). Correcto.
--   - rate_limits: user_id NOT NULL SIN FK A PROPÓSITO (filas efímeras <5min, barridas;
--     migration_rate_limits.sql:16). No se toca.
--
-- IDEMPOTENTE: cada ADD CONSTRAINT va con guard (no existe ya) vía DO block.
-- LOCK: ADD CONSTRAINT FOREIGN KEY toma ACCESS EXCLUSIVE mientras valida las filas.
-- Con el volumen actual (pocas filas) es instantáneo. Si alguna tabla creciera, usar
-- el patrón ADD CONSTRAINT ... NOT VALID; luego VALIDATE CONSTRAINT (lock más débil).
-- ============================================================


-- ─── PASO 0 (CORRER ANTES, NO BORRA NADA) — descubrir columnas y nulabilidad ──
-- Verificá que las columnas existan y su nulabilidad ANTES de aplicar, sobre todo
-- payments.user_id y feedback.user_id (tablas sin migración en el repo). Si alguna
-- de las que llevan SET NULL es NOT NULL, SET NULL fallaría al borrar — hay que
-- hacerla nullable primero (ver PASO 2) o cambiarla a CASCADE.
--
--   SELECT table_name, column_name, is_nullable, data_type
--   FROM information_schema.columns
--   WHERE table_schema = 'public'
--     AND (
--       (table_name = 'profiles'                  AND column_name = 'id') OR
--       (table_name = 'food_logs'                 AND column_name = 'user_id') OR
--       (table_name = 'food_favorites'            AND column_name = 'user_id') OR
--       (table_name = 'body_composition'          AND column_name = 'user_id') OR
--       (table_name = 'daily_energy_summaries'    AND column_name = 'user_id') OR
--       (table_name = 'wearable_daily_metrics'    AND column_name = 'user_id') OR
--       (table_name = 'user_wearable_connections' AND column_name = 'user_id') OR
--       (table_name = 'user_foods'                AND column_name = 'user_id') OR
--       (table_name = 'app_events'                AND column_name = 'user_id') OR
--       (table_name = 'ai_estimates_cache'        AND column_name = 'user_id') OR
--       (table_name = 'subscriptions'             AND column_name = 'user_id') OR
--       (table_name = 'nutri_subscriptions'       AND column_name = 'nutri_id') OR
--       (table_name = 'nutri_patients'            AND column_name IN ('nutri_id','patient_id')) OR
--       (table_name = 'payments'                  AND column_name = 'user_id') OR
--       (table_name = 'feedback'                  AND column_name = 'user_id') OR
--       (table_name = 'telemetry_config'          AND column_name = 'user_id')
--     )
--   ORDER BY table_name, column_name;
--
-- Reconfirmá también que NO hay huérfanos (debe dar todo 0) con la query de conteo
-- de la sesión anterior antes de este ALTER, o los ADD CONSTRAINT fallarán.


BEGIN;

-- ─── PASO 1 · CASCADE — datos del usuario ────────────────────────────────────

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_profiles_user') THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT fk_profiles_user FOREIGN KEY (id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_food_logs_user') THEN
    ALTER TABLE public.food_logs
      ADD CONSTRAINT fk_food_logs_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_food_favorites_user') THEN
    ALTER TABLE public.food_favorites
      ADD CONSTRAINT fk_food_favorites_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_body_composition_user') THEN
    ALTER TABLE public.body_composition
      ADD CONSTRAINT fk_body_composition_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_daily_energy_summaries_user') THEN
    ALTER TABLE public.daily_energy_summaries
      ADD CONSTRAINT fk_daily_energy_summaries_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wearable_daily_metrics_user') THEN
    ALTER TABLE public.wearable_daily_metrics
      ADD CONSTRAINT fk_wearable_daily_metrics_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_wearable_connections_user') THEN
    ALTER TABLE public.user_wearable_connections
      ADD CONSTRAINT fk_user_wearable_connections_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_foods_user') THEN
    ALTER TABLE public.user_foods
      ADD CONSTRAINT fk_user_foods_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_app_events_user') THEN
    ALTER TABLE public.app_events
      ADD CONSTRAINT fk_app_events_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ai_estimates_cache_user') THEN
    ALTER TABLE public.ai_estimates_cache
      ADD CONSTRAINT fk_ai_estimates_cache_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_subscriptions_user') THEN
    ALTER TABLE public.subscriptions
      ADD CONSTRAINT fk_subscriptions_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_nutri_subscriptions_nutri') THEN
    ALTER TABLE public.nutri_subscriptions
      ADD CONSTRAINT fk_nutri_subscriptions_nutri FOREIGN KEY (nutri_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_nutri_patients_nutri') THEN
    ALTER TABLE public.nutri_patients
      ADD CONSTRAINT fk_nutri_patients_nutri FOREIGN KEY (nutri_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;


-- ─── PASO 2 · SET NULL — historial conservado anonimizado ────────────────────
-- IMPORTANTE: SET NULL requiere que la columna sea NULLABLE. Si el PASO 0 mostró
-- payments.user_id o feedback.user_id como NOT NULL, descomentá el DROP NOT NULL
-- correspondiente ANTES del ADD CONSTRAINT, o la migración fallará al primer borrado.
--
-- payments.user_id es NOT NULL (verificado en PASO 0, 2026-10-21) → SET NULL fallaría al
-- borrar. Lo hacemos nullable para poder desvincular el pago del usuario conservando la fila
-- (criterio contable). feedback.user_id YA es nullable → no necesita DROP NOT NULL.
ALTER TABLE public.payments ALTER COLUMN user_id DROP NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_payments_user') THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT fk_payments_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_feedback_user') THEN
    ALTER TABLE public.feedback
      ADD CONSTRAINT fk_feedback_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_telemetry_config_user') THEN
    ALTER TABLE public.telemetry_config
      ADD CONSTRAINT fk_telemetry_config_user FOREIGN KEY (user_id)
      REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_nutri_patients_patient') THEN
    ALTER TABLE public.nutri_patients
      ADD CONSTRAINT fk_nutri_patients_patient FOREIGN KEY (patient_id)
      REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ─── PASO 3 · feedback: anonimizar DE VERDAD (user_id SET NULL + borrar user_email) ──
-- La FK de arriba pone user_id = NULL al borrar la cuenta, pero feedback TAMBIÉN guarda
-- user_email (send-feedback/index.ts:52), que seguiría identificando. Criterio: el contenido
-- del feedback se conserva; la identidad no. Un trigger BEFORE DELETE en auth.users limpia el
-- email de las filas del usuario ANTES de que la fila de auth.users desaparezca. Se empareja por
-- user_id = OLD.id (en ese momento user_id todavía apunta al usuario; el SET NULL de la FK corre
-- como parte del mismo DELETE, pero el trigger BEFORE DELETE se ejecuta primero y ve el valor aún
-- presente).
--
-- SECURITY DEFINER + search_path fijo: corre con privilegios del owner para poder tocar public
-- desde un trigger en el schema auth. No recibe input del caller (solo OLD.id), así que no hay
-- superficie de inyección; aun así fijamos search_path y no otorgamos EXECUTE a nadie (los
-- triggers no se invocan por GRANT, los dispara el DELETE sobre auth.users).

CREATE OR REPLACE FUNCTION public.anonymize_feedback_on_user_delete()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
AS $$
BEGIN
  UPDATE public.feedback SET user_email = NULL WHERE user_id = OLD.id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.anonymize_feedback_on_user_delete() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.anonymize_feedback_on_user_delete() FROM anon;
REVOKE ALL ON FUNCTION public.anonymize_feedback_on_user_delete() FROM authenticated;

DROP TRIGGER IF EXISTS trg_anonymize_feedback_on_user_delete ON auth.users;
CREATE TRIGGER trg_anonymize_feedback_on_user_delete
  BEFORE DELETE ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.anonymize_feedback_on_user_delete();

COMMIT;


-- ─── VERIFICACIÓN POST-MIGRACIÓN ─────────────────────────────────────────────
-- USAR pg_constraint, NO information_schema. information_schema NO tiene visibilidad del
-- schema `auth`: su JOIN contra constraint_column_usage filtra por la tabla referenciada
-- (auth.users), que no aparece → devuelve CERO filas AUNQUE las FK existan. Fue justamente
-- ese falso cero el que disparó toda esta investigación; la query nunca fue un detector
-- válido para FKs hacia auth.users (verificado 2026-10-21: con las 17 FKs ya creadas, la
-- query de information_schema sigue devolviendo cero). pg_constraint sí las ve.
--
-- Debe devolver 17 filas: 13 con confdeltype='c' (CASCADE) + 4 con 'n' (SET NULL).
--
--   SELECT con.conname,
--          rel.relname            AS tabla,
--          con.confdeltype,       -- 'c' = CASCADE, 'n' = SET NULL
--          att.attname            AS columna
--   FROM pg_constraint con
--   JOIN pg_class      rel ON rel.oid = con.conrelid
--   JOIN pg_class      ref ON ref.oid = con.confrelid
--   JOIN pg_namespace  rns ON rns.oid = ref.relnamespace
--   JOIN pg_attribute  att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
--   WHERE con.contype = 'f'
--     AND rns.nspname = 'auth'
--     AND ref.relname = 'users'
--   ORDER BY con.confdeltype, rel.relname;


-- ─── CUMPLIMIENTO — feedback.user_email: RESUELTO en el PASO 3 ───────────────
-- feedback guarda user_email ADEMÁS de user_id (send-feedback/index.ts:52). El SET NULL
-- de la FK solo nulea user_id → el email seguiría identificando. El trigger del PASO 3
-- (trg_anonymize_feedback_on_user_delete) limpia user_email al borrar la cuenta, así la
-- anonimización es real: se conserva el contenido del feedback, no la identidad.
--
-- Verificar el trigger quedó instalado:
--   SELECT tgname FROM pg_trigger WHERE tgname = 'trg_anonymize_feedback_on_user_delete';
