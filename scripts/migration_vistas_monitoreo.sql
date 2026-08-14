-- =============================================
-- Crescen: Vistas de monitoreo
-- Ejecutar en Supabase SQL Editor
-- Consultar desde: SQL Editor o cualquier cliente
-- =============================================


-- ============================================
-- 1. funnel_activacion
-- ¿Cuántos usuarios llegan a cada hito del embudo?
-- ============================================
DROP VIEW IF EXISTS funnel_activacion_totales;
DROP VIEW IF EXISTS funnel_activacion;

CREATE OR REPLACE VIEW funnel_activacion AS
SELECT
  u.id AS usuario_id,
  u.created_at AS fecha_registro,
  u.email AS email,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'email_verification_completed'
  ) AS verifico_email,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'onboarding_completed'
  ) AS completo_onboarding,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'wearable_connect_completed'
  ) AS conecto_wearable,
  EXISTS(
    SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'food_registered'
  ) AS registro_comida,
  EXISTS(
    SELECT 1 FROM app_events e
    WHERE e.user_id = u.id AND e.event = 'app_opened'
    AND e.created_at::date = (u.created_at AT TIME ZONE 'America/Santiago')::date + 1
  ) AS volvio_dia_1,
  EXISTS(
    SELECT 1 FROM app_events e
    WHERE e.user_id = u.id AND e.event = 'app_opened'
    AND e.created_at::date > (u.created_at AT TIME ZONE 'America/Santiago')::date
  ) AS volvio_alguna_vez,
  -- Columna para filtrar cuentas de prueba (emails @test o @example)
  (u.email ILIKE '%@test%' OR u.email ILIKE '%@example%') AS es_cuenta_prueba
FROM auth.users u;

CREATE OR REPLACE VIEW funnel_activacion_totales AS
SELECT
  COUNT(*) AS registrados,
  COUNT(*) FILTER (WHERE verifico_email) AS verificaron_email,
  COUNT(*) FILTER (WHERE completo_onboarding) AS completaron_onboarding,
  COUNT(*) FILTER (WHERE conecto_wearable) AS conectaron_wearable,
  COUNT(*) FILTER (WHERE registro_comida) AS registraron_comida,
  COUNT(*) FILTER (WHERE volvio_dia_1) AS volvieron_dia_1,
  COUNT(*) FILTER (WHERE volvio_alguna_vez) AS volvieron_alguna_vez
FROM funnel_activacion
WHERE NOT es_cuenta_prueba;


-- ============================================
-- 2. usuarios_resumen
-- ¿Quién es cada usuario y qué tan activo es?
-- ============================================
CREATE OR REPLACE VIEW usuarios_resumen AS
SELECT
  u.id AS usuario_id,
  u.email AS email,
  (u.created_at AT TIME ZONE 'America/Santiago')::date AS fecha_registro,
  p.name AS nombre,
  COALESCE(p.wearable_model, 'ninguno') AS wearable,
  COALESCE(p.is_nutri, false) AS es_nutricionista,
  -- Días con al menos una comida registrada
  (SELECT COUNT(DISTINCT e.created_at::date)
   FROM app_events e WHERE e.user_id = u.id AND e.event = 'food_registered'
  ) AS dias_con_registro,
  -- Total de comidas registradas
  (SELECT COUNT(*)
   FROM app_events e WHERE e.user_id = u.id AND e.event IN ('food_registered', 'tray_registered')
  ) AS total_comidas,
  -- Última actividad (cualquier evento)
  (SELECT MAX(e.created_at) AT TIME ZONE 'America/Santiago'
   FROM app_events e WHERE e.user_id = u.id
  ) AS ultima_actividad,
  -- Último paso de onboarding alcanzado (si no completó)
  CASE
    WHEN EXISTS(SELECT 1 FROM app_events e WHERE e.user_id = u.id AND e.event = 'onboarding_completed')
    THEN 'completado'
    ELSE COALESCE(
      (SELECT e.metadata->>'step'
       FROM app_events e WHERE e.user_id = u.id AND e.event = 'onboarding_step'
       ORDER BY e.created_at DESC LIMIT 1),
      'sin_iniciar'
    )
  END AS paso_onboarding,
  (u.email ILIKE '%@test%' OR u.email ILIKE '%@example%') AS es_cuenta_prueba
FROM auth.users u
LEFT JOIN profiles p ON p.id = u.id
ORDER BY u.created_at DESC;


-- ============================================
-- 3. usuarios_en_riesgo
-- ¿Quién dejó de usar la app? Ordenado por inactividad.
-- ============================================
CREATE OR REPLACE VIEW usuarios_en_riesgo AS
SELECT
  u.id AS usuario_id,
  u.email AS email,
  p.name AS nombre,
  COALESCE(p.wearable_model, 'ninguno') AS wearable,
  -- Días desde última comida registrada
  CASE
    WHEN MAX(e.created_at) IS NULL THEN
      EXTRACT(DAY FROM NOW() - u.created_at)::int
    ELSE
      EXTRACT(DAY FROM NOW() - MAX(e.created_at))::int
  END AS dias_sin_registrar,
  -- Total de comidas (para contextualizar)
  COUNT(e.id) AS total_comidas,
  -- Última actividad general
  (SELECT MAX(e2.created_at) AT TIME ZONE 'America/Santiago'
   FROM app_events e2 WHERE e2.user_id = u.id
  ) AS ultima_actividad
FROM auth.users u
LEFT JOIN profiles p ON p.id = u.id
LEFT JOIN app_events e ON e.user_id = u.id AND e.event IN ('food_registered', 'tray_registered')
WHERE NOT (u.email ILIKE '%@test%' OR u.email ILIKE '%@example%')
GROUP BY u.id, u.email, u.created_at, p.name, p.wearable_model
HAVING
  -- Solo usuarios que completaron onboarding (los demás son abandono, no churn)
  EXISTS(SELECT 1 FROM profiles pr WHERE pr.id = u.id)
ORDER BY dias_sin_registrar DESC;


-- ============================================
-- 4. embudo_escaner
-- ¿Qué tan efectivo es el escáner de códigos de barras?
-- ============================================
CREATE OR REPLACE VIEW embudo_escaner AS
SELECT
  COUNT(*) FILTER (WHERE event = 'barcode_cache_hit') AS desde_cache,
  COUNT(*) FILTER (WHERE event = 'barcode_found') AS encontrados_off,
  COUNT(*) FILTER (WHERE event = 'barcode_not_found') AS no_encontrados,
  COUNT(*) FILTER (WHERE event = 'barcode_incomplete') AS datos_incompletos,
  COUNT(*) FILTER (WHERE event = 'barcode_offline') AS sin_conexion,
  COUNT(*) FILTER (WHERE event = 'barcode_registered') AS registrados_final,
  -- Total de intentos de escaneo
  COUNT(*) AS total_escaneos,
  -- Tasa de éxito (encontrado o cache / total)
  ROUND(
    100.0 * COUNT(*) FILTER (WHERE event IN ('barcode_cache_hit', 'barcode_found', 'barcode_registered'))
    / NULLIF(COUNT(*), 0),
    1
  ) AS tasa_exito_pct
FROM app_events
WHERE event LIKE 'barcode_%';


-- ============================================
-- 5. uso_por_pantalla
-- ¿Cuánto tiempo pasan en cada pantalla y con qué frecuencia la visitan?
-- ============================================
CREATE OR REPLACE VIEW uso_por_pantalla AS
SELECT
  screen AS pantalla,
  COUNT(*) AS visitas_totales,
  -- Visitas por usuario por día (promedio)
  ROUND(
    COUNT(*)::numeric / NULLIF(COUNT(DISTINCT (user_id::text || created_at::date::text)), 0),
    1
  ) AS visitas_por_usuario_dia,
  -- Tiempo promedio en segundos (de screen_leave)
  (SELECT ROUND(AVG((e2.metadata->>'duration_seconds')::numeric), 0)
   FROM app_events e2
   WHERE e2.event = 'screen_leave' AND e2.screen = e.screen
   AND e2.metadata->>'duration_seconds' IS NOT NULL
  ) AS segundos_promedio,
  -- Usuarios únicos
  COUNT(DISTINCT user_id) AS usuarios_unicos
FROM app_events e
WHERE event = 'screen_view' AND screen IS NOT NULL
GROUP BY screen
ORDER BY visitas_totales DESC;

-- Vista específica: ratio dashboard vs registro por usuario por día
CREATE OR REPLACE VIEW ratio_dashboard_vs_registro AS
SELECT
  user_id AS usuario_id,
  created_at::date AS fecha,
  COUNT(*) FILTER (WHERE event = 'screen_view' AND screen = 'hoy') AS veces_abrio_hoy,
  COUNT(*) FILTER (WHERE event IN ('food_registered', 'tray_registered')) AS comidas_registradas,
  ROUND(
    COUNT(*) FILTER (WHERE event = 'screen_view' AND screen = 'hoy')::numeric
    / NULLIF(COUNT(*) FILTER (WHERE event IN ('food_registered', 'tray_registered')), 0),
    1
  ) AS ratio_hoy_vs_comida
FROM app_events
WHERE event IN ('screen_view', 'food_registered', 'tray_registered')
GROUP BY user_id, created_at::date
ORDER BY fecha DESC;


-- ============================================
-- 6. suscripciones_resumen
-- ¿Cuál es el estado comercial actual?
-- ============================================
CREATE OR REPLACE VIEW suscripciones_resumen AS

-- B2C: usuarios individuales
SELECT
  'b2c' AS tipo,
  s.plan AS plan,
  s.status AS estado,
  COALESCE(s.payment_channel, 'mercadopago') AS canal_pago,
  COUNT(*) AS cantidad,
  NULL::int AS max_pacientes,
  NULL::int AS pacientes_activos
FROM subscriptions s
GROUP BY s.plan, s.status, s.payment_channel

UNION ALL

-- Nutricionistas
SELECT
  'nutri' AS tipo,
  ns.plan AS plan,
  ns.status AS estado,
  'mercadopago' AS canal_pago,
  COUNT(*) AS cantidad,
  ns.max_patients AS max_pacientes,
  (SELECT COUNT(*) FROM nutri_patients np
   WHERE np.nutri_id = ns.nutri_id AND np.status = 'active'
  ) AS pacientes_activos
FROM nutri_subscriptions ns
GROUP BY ns.plan, ns.status, ns.max_patients, ns.nutri_id

ORDER BY tipo, plan, estado;

-- Resumen rápido (una fila)
CREATE OR REPLACE VIEW suscripciones_totales AS
SELECT
  -- B2C
  COUNT(*) FILTER (WHERE s.status = 'trial') AS b2c_trial,
  COUNT(*) FILTER (WHERE s.status = 'active') AS b2c_activos,
  COUNT(*) FILTER (WHERE s.status = 'expired') AS b2c_vencidos,
  COUNT(*) FILTER (WHERE s.status = 'cancelled') AS b2c_cancelados,
  -- Total usuarios sin suscripción
  (SELECT COUNT(*) FROM auth.users u
   WHERE NOT EXISTS (SELECT 1 FROM subscriptions ss WHERE ss.user_id = u.id)
   AND NOT (u.email ILIKE '%@test%' OR u.email ILIKE '%@example%')
  ) AS sin_suscripcion
FROM subscriptions s;


-- ============================================
-- 7. trials_por_vencer
-- ¿A quién contactar antes de que pierda acceso?
-- ============================================
CREATE OR REPLACE VIEW trials_por_vencer AS
SELECT
  u.id AS usuario_id,
  u.email AS email,
  p.name AS nombre,
  s.plan AS plan,
  s.expires_at AT TIME ZONE 'America/Santiago' AS vence_el,
  EXTRACT(DAY FROM s.expires_at - NOW())::int AS dias_restantes,
  -- Actividad: días con registro
  (SELECT COUNT(DISTINCT e.created_at::date)
   FROM app_events e WHERE e.user_id = u.id AND e.event = 'food_registered'
  ) AS dias_con_registro,
  -- Total comidas
  (SELECT COUNT(*)
   FROM app_events e WHERE e.user_id = u.id AND e.event IN ('food_registered', 'tray_registered')
  ) AS total_comidas,
  -- Veces que abrió la app
  (SELECT COUNT(*)
   FROM app_events e WHERE e.user_id = u.id AND e.event = 'app_opened'
  ) AS aperturas_app
FROM subscriptions s
JOIN auth.users u ON u.id = s.user_id
LEFT JOIN profiles p ON p.id = u.id
WHERE s.status = 'trial'
AND s.expires_at > NOW()
AND s.expires_at < NOW() + INTERVAL '7 days'
AND NOT (u.email ILIKE '%@test%' OR u.email ILIKE '%@example%')
ORDER BY s.expires_at ASC;


-- ============================================
-- 8. conversion_trial
-- ¿El producto genera suficiente valor para que paguen?
-- ============================================
CREATE OR REPLACE VIEW conversion_trial AS
SELECT
  CASE
    WHEN s.status = 'active' THEN 'convirtio'
    ELSE 'no_convirtio'
  END AS grupo,
  COUNT(*) AS usuarios,
  -- Actividad promedio del grupo
  ROUND(AVG(
    (SELECT COUNT(DISTINCT e.created_at::date)
     FROM app_events e WHERE e.user_id = s.user_id AND e.event = 'food_registered')
  ), 1) AS promedio_dias_con_registro,
  ROUND(AVG(
    (SELECT COUNT(*)
     FROM app_events e WHERE e.user_id = s.user_id AND e.event IN ('food_registered', 'tray_registered'))
  ), 0) AS promedio_comidas,
  ROUND(AVG(
    (SELECT COUNT(*)
     FROM app_events e WHERE e.user_id = s.user_id AND e.event = 'app_opened')
  ), 0) AS promedio_aperturas
FROM subscriptions s
WHERE s.started_at < NOW() - INTERVAL '14 days'  -- trials ya vencidos (asumiendo 14 días de trial)
AND NOT EXISTS (
  SELECT 1 FROM auth.users u
  WHERE u.id = s.user_id AND (u.email ILIKE '%@test%' OR u.email ILIKE '%@example%')
)
GROUP BY grupo;
