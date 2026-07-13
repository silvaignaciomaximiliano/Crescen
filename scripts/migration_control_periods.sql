-- =============================================
-- Crescen: Control Periods — Migración DB
-- Fecha: 2026-07-10
-- Ejecutar en Supabase SQL Editor
-- =============================================

-- Tabla de períodos de control por paciente
CREATE TABLE IF NOT EXISTS nutri_control_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nutri_patient_id UUID NOT NULL REFERENCES nutri_patients(id) ON DELETE CASCADE,
  control_date DATE NOT NULL,
  calorie_goal INT,
  protein_goal INT,
  carb_goal INT,
  fat_goal INT,
  score INT, -- calculado al cierre del período (0-100, null si abierto)
  closed_at TIMESTAMPTZ, -- null = período activo/abierto
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE nutri_control_periods ENABLE ROW LEVEL SECURITY;

-- Nutri puede ver/escribir períodos de sus pacientes
CREATE POLICY nutri_control_periods_policy
  ON nutri_control_periods FOR ALL
  USING (
    nutri_patient_id IN (
      SELECT id FROM nutri_patients WHERE nutri_id = auth.uid()
    )
  );

CREATE INDEX IF NOT EXISTS idx_control_periods_patient
  ON nutri_control_periods(nutri_patient_id, control_date DESC);

-- Columna score_weights en profiles (para nutris)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS score_weights JSONB;

-- Columna specialties en profiles (si no existe)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS specialties TEXT[];
