-- =============================================
-- Fix: Corrección de valores parciales por cierre prematuro
-- Días afectados: 2026-08-04, 2026-08-05
-- Causa: cierre inmediato por cycle_ended_at antes de consolidación de Whoop
-- Ejecutar con service_role (bypasea trigger de inmutabilidad)
-- =============================================

-- Reemplazar YOUR_USER_ID con el UUID del usuario afectado
-- (obtenerlo de: SELECT id FROM auth.users WHERE email = 'tu@email.com')

-- 1. Corregir wearable_daily_metrics
UPDATE wearable_daily_metrics
SET calories_burned = 2100, updated_at = NOW()
WHERE user_id = 'YOUR_USER_ID'
  AND provider = 'whoop'
  AND metric_date = '2026-08-04';

UPDATE wearable_daily_metrics
SET calories_burned = 1695, updated_at = NOW()
WHERE user_id = 'YOUR_USER_ID'
  AND provider = 'whoop'
  AND metric_date = '2026-08-05';

-- 2. Corregir daily_energy_summaries (requires service_role to bypass trigger)
UPDATE daily_energy_summaries
SET kcal_burned = 2100, updated_at = NOW()
WHERE user_id = 'YOUR_USER_ID'
  AND derived_date = '2026-08-04';

UPDATE daily_energy_summaries
SET kcal_burned = 1695, updated_at = NOW()
WHERE user_id = 'YOUR_USER_ID'
  AND derived_date = '2026-08-05';
