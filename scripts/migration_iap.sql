-- =============================================
-- Crescen: IAP (In-App Purchases) — Migración DB
-- Fecha: 2026-07-10
-- Ejecutar en Supabase SQL Editor
-- =============================================

-- Columnas en subscriptions para IAP
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS payment_channel TEXT DEFAULT 'mercadopago';
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS apple_original_transaction_id TEXT;

-- Índice para buscar por transaction ID (webhooks de Apple)
CREATE INDEX IF NOT EXISTS idx_sub_apple_txn ON subscriptions(apple_original_transaction_id) WHERE apple_original_transaction_id IS NOT NULL;

-- Columna specialties en profiles (para nutris)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS specialties TEXT[];
