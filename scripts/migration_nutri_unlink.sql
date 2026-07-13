-- Migración: Agregar columnas nutri_unlinked_at y rango objetivo a profiles
-- nutri_unlinked_at: banner al paciente cuando su nutricionista cancela
-- nutri_range_min/max: rango % que define "día cumplido" para pacientes del nutri

ALTER TABLE profiles
ADD COLUMN IF NOT EXISTS nutri_unlinked_at TIMESTAMPTZ DEFAULT NULL;

ALTER TABLE profiles
ADD COLUMN IF NOT EXISTS nutri_range_min INTEGER DEFAULT 90;

ALTER TABLE profiles
ADD COLUMN IF NOT EXISTS nutri_range_max INTEGER DEFAULT 110;

ALTER TABLE profiles
ADD COLUMN IF NOT EXISTS nutri_goal TEXT DEFAULT 'manten';

ALTER TABLE nutri_control_periods
ADD COLUMN IF NOT EXISTS weight NUMERIC DEFAULT NULL;

COMMENT ON COLUMN profiles.nutri_unlinked_at IS 'Se setea cuando un nutri cancela y el paciente es desvinculado automáticamente. Se limpia cuando el paciente descarta el banner.';
COMMENT ON COLUMN profiles.nutri_range_min IS 'Porcentaje mínimo del objetivo calórico para considerar un día como cumplido (default 90).';
COMMENT ON COLUMN profiles.nutri_range_max IS 'Porcentaje máximo del objetivo calórico para considerar un día como cumplido (default 110).';
COMMENT ON COLUMN profiles.nutri_goal IS 'Objetivo del nutri: deficit, manten o super. Determina la lógica de color en la adherencia.';
COMMENT ON COLUMN nutri_control_periods.weight IS 'Peso del paciente al momento del control (kg).';
