-- Migration: instrumentación de updated_at de Whoop en wearable_daily_metrics
-- Fecha: 2026-09-16
-- Descripción: Dos columnas para medir cuándo Whoop DEJA de tocar el dato de un ciclo cerrado,
--              sin histórico (una fila por día — la tabla NO crece):
--                - last_cycle_updated_at: el `cycle.updated_at` de Whoop, SOBRESCRITO en cada sync
--                  (mientras la fila no esté frozen). Reemplaza el rol que el write-once
--                  `first_closed_cycle_updated_at` no cumple: ese se fija la primera vez que miramos
--                  y no puede decir cuándo Whoop se estabilizó.
--                - whoop_update_count: +1 cada vez que llega un `cycle.updated_at` distinto al guardado.
--              Con estas dos: el último updated_at reportado por Whoop y cuántas veces cambió.
--              "Dejó de moverse" = last_cycle_updated_at estable entre syncs + count deja de subir.
--
-- Grants (regla del proyecto): ALTER TABLE ADD COLUMN NO dispara los default privileges de
-- Postgres (solo CREATE TABLE). Las columnas heredan grants + RLS de wearable_daily_metrics
-- (acotados por auth.uid()). No se agregan GRANT/REVOKE. Verificación abajo, NO asumir.

ALTER TABLE wearable_daily_metrics ADD COLUMN IF NOT EXISTS last_cycle_updated_at TIMESTAMPTZ;
ALTER TABLE wearable_daily_metrics ADD COLUMN IF NOT EXISTS whoop_update_count INTEGER NOT NULL DEFAULT 0;

-- ─── Verificación (correr después, NO dar por aplicada la migración sin esto) ─

-- 1. Las columnas existen con el tipo/default esperado:
-- SELECT column_name, data_type, is_nullable, column_default
--   FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'wearable_daily_metrics'
--    AND column_name IN ('last_cycle_updated_at', 'whoop_update_count')
--  ORDER BY column_name;
-- (esperado: last_cycle_updated_at timestamptz nullable sin default;
--  whoop_update_count integer NOT NULL default 0)

-- 2. Grants de tabla sin cambios (anon/authenticated igual que antes del ALTER):
-- SELECT grantee, privilege_type
--   FROM information_schema.role_table_grants
--  WHERE table_schema = 'public' AND table_name = 'wearable_daily_metrics'
--  ORDER BY grantee, privilege_type;

-- 3. RLS sigue habilitada:
-- SELECT relrowsecurity FROM pg_class WHERE oid = 'public.wearable_daily_metrics'::regclass;
