-- =============================================
-- Crescen: Panel Nutricionista — Migración DB
-- Fecha: 2026-07-09
-- Ejecutar en Supabase SQL Editor
-- =============================================

-- ============================================
-- 1. TABLA: nutri_subscriptions
-- Suscripción del nutricionista (trial/pago)
-- ============================================
CREATE TABLE IF NOT EXISTS nutri_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nutri_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('trial', 'active', 'expired', 'cancelled')),
  plan TEXT NOT NULL CHECK (plan IN ('starter', 'growth', 'pro')),
  max_patients INT NOT NULL CHECK (max_patients IN (5, 15, 40)),
  amount INT,
  mp_preapproval_id TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (nutri_id)
);

ALTER TABLE nutri_subscriptions ENABLE ROW LEVEL SECURITY;

-- Nutri puede leer y escribir solo su propio registro
CREATE POLICY nutri_subscriptions_select
  ON nutri_subscriptions FOR SELECT
  USING (auth.uid() = nutri_id);

CREATE POLICY nutri_subscriptions_insert
  ON nutri_subscriptions FOR INSERT
  WITH CHECK (auth.uid() = nutri_id);

CREATE POLICY nutri_subscriptions_update
  ON nutri_subscriptions FOR UPDATE
  USING (auth.uid() = nutri_id);

-- Índice para lookup
CREATE INDEX IF NOT EXISTS idx_nutri_sub_nutri_id
  ON nutri_subscriptions(nutri_id);

-- Trigger updated_at (reutiliza función existente)
CREATE TRIGGER trg_nutri_subscriptions_updated
  BEFORE UPDATE ON nutri_subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================
-- 2. COLUMNA: source en subscriptions
-- Identifica suscripciones otorgadas por nutri
-- ============================================
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS source TEXT;

-- ============================================
-- 3. VERIFICAR tabla nutri_patients
-- (ya debería existir, pero aseguramos columnas)
-- ============================================
DO $$
BEGIN
  -- Crear tabla si no existe
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'nutri_patients') THEN
    CREATE TABLE nutri_patients (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nutri_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      patient_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
      invite_code VARCHAR(6) NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'removed')),
      calorie_goal INT,
      protein_goal INT,
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE nutri_patients ENABLE ROW LEVEL SECURITY;

    -- Nutri ve sus propios pacientes
    CREATE POLICY nutri_patients_nutri
      ON nutri_patients FOR ALL
      USING (auth.uid() = nutri_id);

    -- Paciente ve su propio link
    CREATE POLICY nutri_patients_patient
      ON nutri_patients FOR SELECT
      USING (auth.uid() = patient_id);

    CREATE INDEX idx_nutri_patients_nutri
      ON nutri_patients(nutri_id);

    CREATE INDEX idx_nutri_patients_code
      ON nutri_patients(invite_code) WHERE status = 'pending';

    CREATE TRIGGER trg_nutri_patients_updated
      BEFORE UPDATE ON nutri_patients
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  END IF;
END $$;

-- ============================================
-- 4. RLS service_role bypass para webhook-mp
-- (service_role ya bypasses RLS por defecto en Supabase)
-- No se necesita policy adicional.
-- ============================================
