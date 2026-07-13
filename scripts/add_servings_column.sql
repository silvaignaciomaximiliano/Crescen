-- Add servings column to food_logs (for accumulating quick-add items)
-- Run in Supabase SQL Editor

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'food_logs' AND column_name = 'servings'
  ) THEN
    ALTER TABLE food_logs ADD COLUMN servings integer DEFAULT 1;
  END IF;
END $$;
