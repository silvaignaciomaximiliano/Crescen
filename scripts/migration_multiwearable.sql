-- =============================================
-- Crescen: Capa multiwearable - MVP
-- Migración completa: tablas, RLS, índices, constraints
-- Ejecutar en Supabase SQL Editor
-- =============================================

-- ============================================
-- 1. TABLA: user_wearable_connections
-- Conexiones de wearables por usuario (tokens, estado)
-- ============================================
CREATE TABLE IF NOT EXISTS user_wearable_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider VARCHAR(50) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'disconnected',
  tokens_enc TEXT,
  client_id VARCHAR(255),
  scopes TEXT,
  connected_at TIMESTAMPTZ,
  last_sync_at TIMESTAMPTZ,
  metadata JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, provider)
);

ALTER TABLE user_wearable_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_wearable_connections_user
  ON user_wearable_connections FOR ALL
  USING (auth.uid() = user_id);

-- Índice para lookup rápido
CREATE INDEX idx_wearable_conn_user_provider
  ON user_wearable_connections(user_id, provider);

-- Constraint de status válidos
ALTER TABLE user_wearable_connections
  ADD CONSTRAINT chk_connection_status
  CHECK (status IN ('connected', 'disconnected', 'expired', 'error'));

-- ============================================
-- 2. TABLA: wearable_daily_metrics
-- Métricas canónicas diarias por proveedor
-- ============================================
CREATE TABLE IF NOT EXISTS wearable_daily_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider VARCHAR(50) NOT NULL,
  metric_date DATE NOT NULL,

  -- Recovery (0-100)
  recovery_value NUMERIC(8,2),
  recovery_source VARCHAR(20),
  recovery_available BOOLEAN DEFAULT FALSE,

  -- Sleep (0-100)
  sleep_value NUMERIC(8,2),
  sleep_source VARCHAR(20),
  sleep_available BOOLEAN DEFAULT FALSE,

  -- Strain (0-21)
  strain_value NUMERIC(8,2),
  strain_source VARCHAR(20),
  strain_available BOOLEAN DEFAULT FALSE,

  -- Calories Burned (kcal)
  calories_burned NUMERIC(10,2),
  calories_source VARCHAR(20),
  calories_available BOOLEAN DEFAULT FALSE,

  -- Payload original completo del proveedor (auditoría/trazabilidad)
  raw_payload JSONB,

  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),

  -- Un registro por user + provider + día
  UNIQUE(user_id, provider, metric_date)
);

ALTER TABLE wearable_daily_metrics ENABLE ROW LEVEL SECURITY;

CREATE POLICY wearable_metrics_user
  ON wearable_daily_metrics FOR ALL
  USING (auth.uid() = user_id);

-- Índices para queries principales
CREATE INDEX idx_wearable_metrics_user_date
  ON wearable_daily_metrics(user_id, metric_date DESC);

CREATE INDEX idx_wearable_metrics_user_provider_date
  ON wearable_daily_metrics(user_id, provider, metric_date DESC);

-- Constraints de validación de rangos
ALTER TABLE wearable_daily_metrics
  ADD CONSTRAINT chk_recovery_range
  CHECK (recovery_value IS NULL OR (recovery_value >= 0 AND recovery_value <= 100));

ALTER TABLE wearable_daily_metrics
  ADD CONSTRAINT chk_sleep_range
  CHECK (sleep_value IS NULL OR (sleep_value >= 0 AND sleep_value <= 100));

ALTER TABLE wearable_daily_metrics
  ADD CONSTRAINT chk_strain_range
  CHECK (strain_value IS NULL OR (strain_value >= 0 AND strain_value <= 21));

ALTER TABLE wearable_daily_metrics
  ADD CONSTRAINT chk_calories_positive
  CHECK (calories_burned IS NULL OR calories_burned >= 0);

ALTER TABLE wearable_daily_metrics
  ADD CONSTRAINT chk_source_values
  CHECK (
    (recovery_source IS NULL OR recovery_source IN ('official', 'equivalent_official', 'estimated'))
    AND (sleep_source IS NULL OR sleep_source IN ('official', 'equivalent_official', 'estimated'))
    AND (strain_source IS NULL OR strain_source IN ('official', 'equivalent_official', 'estimated'))
    AND (calories_source IS NULL OR calories_source IN ('official', 'equivalent_official', 'estimated'))
  );

-- ============================================
-- 3. TRIGGER: updated_at automático
-- ============================================
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_wearable_metrics_updated
  BEFORE UPDATE ON wearable_daily_metrics
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_wearable_connections_updated
  BEFORE UPDATE ON user_wearable_connections
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
