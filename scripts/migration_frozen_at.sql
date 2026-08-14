-- =============================================
-- Crescen: Ventana de consolidación Whoop
-- Agrega frozen_at a wearable_daily_metrics
-- Permite actualizar calories_burned después del cierre del ciclo
-- hasta que se congele (tras la ventana de gracia)
-- =============================================

ALTER TABLE wearable_daily_metrics
  ADD COLUMN IF NOT EXISTS frozen_at TIMESTAMPTZ;

-- Congelar todos los días cerrados existentes (ya consolidados por antigüedad)
UPDATE wearable_daily_metrics
SET frozen_at = updated_at
WHERE cycle_ended_at IS NOT NULL
  AND frozen_at IS NULL;
