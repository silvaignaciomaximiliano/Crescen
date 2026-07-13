-- ============================================
-- Migration: is_nutri field (independent of role)
-- Run in Supabase SQL Editor
-- ============================================

-- Add is_nutri boolean to profiles
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'profiles' AND column_name = 'is_nutri'
  ) THEN
    ALTER TABLE profiles ADD COLUMN is_nutri boolean DEFAULT false;
  END IF;
END $$;

-- Update RLS policy for nutri_patients to use is_nutri instead of role
-- (the existing policies from migration_nutri.sql use role='nutri' in the edge function,
--  but the DB policies just check nutri_id = auth.uid() which is correct)

-- If you previously set role='nutri' for testing, also set is_nutri=true:
UPDATE profiles SET is_nutri = true WHERE role = 'nutri';
