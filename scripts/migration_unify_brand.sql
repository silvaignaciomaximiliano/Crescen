-- Migration: unify brand → marca in user_foods
-- Fecha: 2026-08-02
-- Descripción: Elimina la columna 'brand' redundante, unifica en 'marca'.
-- La columna 'brand' fue creada en migration_barcode.sql de esta misma sesión.
-- Ejecutar DESPUÉS de verificar con el SELECT de diagnóstico.

-- ═══════════════════════════════════════════════════════════════════════
-- 1. Copiar brand → marca donde marca es null y brand tiene valor
-- ═══════════════════════════════════════════════════════════════════════
UPDATE user_foods
SET marca = brand
WHERE marca IS NULL AND brand IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════════
-- 2. Eliminar columna brand
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE user_foods DROP COLUMN IF EXISTS brand;
