-- Add wearable_model column to profiles (if not exists)
-- Run in Supabase SQL Editor

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'profiles' AND column_name = 'wearable_model'
  ) THEN
    ALTER TABLE profiles ADD COLUMN wearable_model text;
  END IF;
END $$;
