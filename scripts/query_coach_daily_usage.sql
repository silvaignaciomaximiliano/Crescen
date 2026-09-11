-- query_coach_daily_usage.sql
--
-- Mide el uso diario real del Coach para fijar DAILY_MAX (hoy provisional en 100/día en
-- supabase/functions/ai-coach/index.ts) con un número basado en datos, no inventado.
--
-- CÓMO USAR: correr en el SQL editor de Supabase. Buscar el p95/p99 de mensajes por
-- usuario-día y poner DAILY_MAX en ~3-5× el p95 (holgura para el usuario intenso legítimo,
-- corte para el abuso).
--
-- FUENTE: usa la tabla app_events si registra eventos del Coach. Ajustar el filtro
-- `event_name`/`category` al nombre real del evento (ver src/lib/analytics.ts / trackEvent).
-- Si el Coach no emite un evento por mensaje, la alternativa es contar filas en rate_limits
-- con func='ai-coach' agregando por día (pero esa tabla se auto-limpia a los 5 min, así que
-- NO sirve para histórico — solo app_events da el histórico).

-- ── Distribución de mensajes del Coach por usuario y día (últimos 30 días) ──
-- Ajustar el WHERE al nombre real del evento del Coach.
WITH per_user_day AS (
  SELECT
    user_id,
    date_trunc('day', created_at) AS day,
    count(*) AS msgs
  FROM app_events
  WHERE created_at >= now() - interval '30 days'
    AND event_name = 'coach_message'   -- ⚠️ AJUSTAR al nombre real del evento
  GROUP BY user_id, date_trunc('day', created_at)
)
SELECT
  count(*)                                        AS user_days,
  round(avg(msgs), 1)                             AS avg_msgs,
  percentile_cont(0.50) WITHIN GROUP (ORDER BY msgs) AS p50,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY msgs) AS p95,
  percentile_cont(0.99) WITHIN GROUP (ORDER BY msgs) AS p99,
  max(msgs)                                       AS max_msgs
FROM per_user_day;

-- Interpretación:
--   p95 = el 95% de los días-usuario están por debajo de este número.
--   DAILY_MAX sugerido ≈ 3-5 × p95 (deja margen al usuario intenso, corta el abuso masivo).
--   Si p99 << 100, bajar DAILY_MAX; si p95 se acerca a 100, subirlo.
