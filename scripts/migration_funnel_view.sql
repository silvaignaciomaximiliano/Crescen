-- Vista: funnel_activacion
-- Muestra el embudo de activación por usuario y los totales.
-- Consultar con: SELECT * FROM funnel_activacion_totales;

CREATE OR REPLACE VIEW funnel_activacion AS
SELECT
  u.id AS user_id,
  u.created_at AS registered_at,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'email_verification_completed'
  ) AS verified_email,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'onboarding_completed'
  ) AS completed_onboarding,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'wearable_connect_completed'
  ) AS connected_wearable,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'food_registered'
  ) AS first_food,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'app_opened'
    AND e.created_at::date = (u.created_at::date + INTERVAL '1 day')
  ) AS returned_day_1,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'app_opened'
    AND e.created_at::date > u.created_at::date
  ) AS returned_ever
FROM auth.users u;

-- Vista resumen (una fila con los totales del embudo)
CREATE OR REPLACE VIEW funnel_activacion_totales AS
SELECT
  COUNT(*) AS registrados,
  COUNT(*) FILTER (WHERE verified_email) AS verificaron_email,
  COUNT(*) FILTER (WHERE completed_onboarding) AS completaron_onboarding,
  COUNT(*) FILTER (WHERE connected_wearable) AS conectaron_wearable,
  COUNT(*) FILTER (WHERE first_food) AS primera_comida,
  COUNT(*) FILTER (WHERE returned_day_1) AS volvieron_dia_1,
  COUNT(*) FILTER (WHERE returned_ever) AS volvieron_alguna_vez
FROM funnel_activacion;
