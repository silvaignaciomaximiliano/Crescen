-- Migration: Carbohidratos, rangos configurables (proteína + carbs)
-- Fecha: 2026-08-07
-- Descripción:
--   - Agrega objetivo de carbohidratos en profiles
--   - Agrega rangos min/max configurables para proteína y carbs
--   - Extiende daily_energy_summaries con snapshots de carbs y rangos
--   - Extiende nutri_patients y nutri_control_periods con rangos por paciente
--
-- REGLA DE MIGRACIÓN:
--   - Usuarios existentes: prot_range_min = 80 (preserva comportamiento previo)
--   - Usuarios nuevos (onboarding post-cambio): prot_range_min = 90
--   - Días cerrados: NO se tocan. Campos nuevos quedan NULL = fallback a 80%
--
-- EJECUTAR: TODO JUNTO (solo agrega columnas, no modifica datos existentes)

-- ═══════════════════════════════════════════════════════════════════════
-- 1. PROFILES — objetivo carbs + rangos configurables
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS carb_goal INT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS prot_range_min INT DEFAULT 80;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS prot_range_max INT DEFAULT 150;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS carb_range_min INT DEFAULT 90;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS carb_range_max INT DEFAULT 150;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS goals_customized BOOLEAN DEFAULT FALSE;

-- ═══════════════════════════════════════════════════════════════════════
-- 2. DAILY_ENERGY_SUMMARIES — snapshots per day (immutable once closed)
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE daily_energy_summaries ADD COLUMN IF NOT EXISTS carb_ingested NUMERIC;
ALTER TABLE daily_energy_summaries ADD COLUMN IF NOT EXISTS carb_goal INT;
ALTER TABLE daily_energy_summaries ADD COLUMN IF NOT EXISTS prot_range_min INT;
ALTER TABLE daily_energy_summaries ADD COLUMN IF NOT EXISTS prot_range_max INT;
ALTER TABLE daily_energy_summaries ADD COLUMN IF NOT EXISTS carb_range_min INT;
ALTER TABLE daily_energy_summaries ADD COLUMN IF NOT EXISTS carb_range_max INT;

-- ═══════════════════════════════════════════════════════════════════════
-- 3. NUTRI_PATIENTS — rangos del control vigente (conveniencia)
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE nutri_patients ADD COLUMN IF NOT EXISTS prot_range_min INT;
ALTER TABLE nutri_patients ADD COLUMN IF NOT EXISTS prot_range_max INT;
ALTER TABLE nutri_patients ADD COLUMN IF NOT EXISTS carb_range_min INT;
ALTER TABLE nutri_patients ADD COLUMN IF NOT EXISTS carb_range_max INT;

-- ═══════════════════════════════════════════════════════════════════════
-- 4. NUTRI_CONTROL_PERIODS — snapshot histórico por control
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE nutri_control_periods ADD COLUMN IF NOT EXISTS prot_range_min INT;
ALTER TABLE nutri_control_periods ADD COLUMN IF NOT EXISTS prot_range_max INT;
ALTER TABLE nutri_control_periods ADD COLUMN IF NOT EXISTS carb_range_min INT;
ALTER TABLE nutri_control_periods ADD COLUMN IF NOT EXISTS carb_range_max INT;
