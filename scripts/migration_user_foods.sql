-- Migration: user_foods table for structured user-created foods (#56-09)
-- Run in Supabase SQL editor

CREATE TABLE IF NOT EXISTS user_foods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Structured fields (same schema as catalog)
  tipo TEXT NOT NULL,
  subtipo TEXT NOT NULL,
  preparacion TEXT NOT NULL DEFAULT 'Estándar',
  marca TEXT,                    -- null if no brand
  unidad TEXT NOT NULL DEFAULT 'g',
  porcion_default_g INT NOT NULL DEFAULT 100,
  kcal100 NUMERIC NOT NULL,
  prot100 NUMERIC NOT NULL,
  carb100 NUMERIC NOT NULL,
  fat100 NUMERIC NOT NULL,

  -- Provenance
  origen TEXT NOT NULL DEFAULT 'ai_estimate',  -- 'ai_estimate' | 'label'
  gtin TEXT,                     -- barcode, nullable, future use

  -- Search & dedup
  normalized_key TEXT NOT NULL,  -- lowercase: tipo||subtipo||preparacion||marca
  aliases TEXT[] DEFAULT '{}',

  -- Metadata
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Dedup: same user can't have two foods with same key
  UNIQUE(user_id, normalized_key)
);

-- RLS
ALTER TABLE user_foods ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own foods"
  ON user_foods FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own foods"
  ON user_foods FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own foods"
  ON user_foods FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can delete their own foods"
  ON user_foods FOR DELETE USING (auth.uid() = user_id);

-- Index for fast lookup
CREATE INDEX idx_user_foods_user_id ON user_foods(user_id);
CREATE INDEX idx_user_foods_normalized_key ON user_foods(user_id, normalized_key);

-- Trigger for updated_at
CREATE OR REPLACE FUNCTION update_user_foods_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_user_foods_updated_at
  BEFORE UPDATE ON user_foods
  FOR EACH ROW EXECUTE FUNCTION update_user_foods_updated_at();

-- Validate tipo vocabulary
ALTER TABLE user_foods ADD CONSTRAINT chk_tipo_vocabulary CHECK (
  tipo IN (
    'Carne', 'Pescado y mariscos', 'Huevo', 'Lácteo', 'Fruta', 'Verdura',
    'Cereal', 'Legumbre', 'Fruto seco', 'Grasa', 'Bebida', 'Alcohol',
    'Preparación', 'Snack', 'Azúcar y dulces'
  )
);

-- Validate origen
ALTER TABLE user_foods ADD CONSTRAINT chk_origen CHECK (
  origen IN ('ai_estimate', 'label', 'user_adjusted')
);
