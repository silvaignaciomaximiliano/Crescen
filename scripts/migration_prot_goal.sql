-- Migration: protein goal as total grams
-- Fecha: 2026-08-07
-- Descripción: La proteína objetivo se guarda en gramos totales (no g/kg).
--   profiles.prot_goal INT es la fuente de verdad.
--   profiles.prot_kg queda deprecated (no se elimina aún).
--
-- ORDEN DE EJECUCIÓN:
--   1. Ejecutar SOLO el ALTER TABLE ahora (agrega columna)
--   2. Desplegar el código nuevo (que lee prot_goal con fallback a prot_kg * weight)
--   3. Ejecutar el UPDATE de migración para backfill usuarios existentes
--
-- Esto evita divergencia si un usuario cambia su peso entre el SQL y el deploy.

-- ═══════════════════════════════════════════════════════════════════════
-- PASO 1: Agregar columna (ejecutar ANTES del deploy)
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS prot_goal INT;

-- ═══════════════════════════════════════════════════════════════════════
-- PASO 2: Backfill (ejecutar DESPUÉS del deploy)
-- Calcula prot_goal = ROUND(prot_kg * weight) para usuarios existentes
-- que aún no tienen prot_goal definido.
-- ═══════════════════════════════════════════════════════════════════════

-- UPDATE profiles
-- SET prot_goal = ROUND(prot_kg * weight)
-- WHERE prot_goal IS NULL
--   AND prot_kg IS NOT NULL
--   AND weight IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════════
-- DEUDA TÉCNICA:
--   - profiles.prot_kg queda deprecated. Ningún código nuevo lo lee.
--   - Eliminar con ALTER TABLE profiles DROP COLUMN prot_kg
--     cuando se confirme que no hay lecturas (siguiente release cycle).
-- ═══════════════════════════════════════════════════════════════════════
