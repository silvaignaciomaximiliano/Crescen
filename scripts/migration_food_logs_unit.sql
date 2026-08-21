-- Migration: Add unit column to food_logs
-- Fecha: 2026-08-21
-- Descripción: Adds unit column ('g'/'ml') so the display suffix persists
--              across cold starts. Nullable, no backfill, no default.
--              Existing rows read as null → interpreted as 'g' by the app.

ALTER TABLE food_logs ADD COLUMN IF NOT EXISTS unit TEXT;

-- Optional: constraint to prevent invalid values in future inserts
-- Not strictly needed (app validates) but documents intent.
ALTER TABLE food_logs
  ADD CONSTRAINT food_logs_unit_check
  CHECK (unit IS NULL OR unit IN ('g', 'ml'));
