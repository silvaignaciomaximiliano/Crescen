-- =============================================
-- Crescen: Telemetry Config — Control remoto de instrumentación
-- Fecha: 2026-08-06
-- Ejecutar en Supabase SQL Editor ANTES o DESPUÉS del build 88
-- (la app funciona correctamente si la tabla no existe)
-- =============================================

CREATE TABLE IF NOT EXISTS telemetry_config (
  flow          TEXT PRIMARY KEY CHECK (flow IN ('sync', 'day_closure', 'auth', 'food', 'nutri')),
  min_level     TEXT NOT NULL DEFAULT 'error' CHECK (min_level IN ('info', 'warning', 'error', 'off')),
  sample_rate   NUMERIC NOT NULL DEFAULT 1.0 CHECK (sample_rate >= 0 AND sample_rate <= 1),
  user_id       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note          TEXT
);

-- RLS: usuarios solo ven filas globales o las propias
ALTER TABLE telemetry_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Read own or global telemetry config"
  ON telemetry_config FOR SELECT
  USING (user_id IS NULL OR user_id = auth.uid());

-- Valores iniciales
INSERT INTO telemetry_config (flow, min_level, sample_rate, note) VALUES
  ('sync',        'info',    1.0, 'Diagnóstico activo — build 88'),
  ('day_closure', 'warning', 1.0, 'Relacionado al bug de sync'),
  ('auth',        'warning', 1.0, 'Estable'),
  ('food',        'error',   1.0, 'Estable'),
  ('nutri',       'error',   1.0, 'Estable')
ON CONFLICT (flow) DO NOTHING;
