-- Migration: Add monthly macro threshold columns
-- Build 94/40
-- Default 90 for profiles (all existing users get the sensible default)
-- NULL for nutri_patients (null = use patient's own profile value)

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS prot_month_threshold integer DEFAULT 90;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS carb_month_threshold integer DEFAULT 90;

ALTER TABLE nutri_patients ADD COLUMN IF NOT EXISTS prot_month_threshold integer;
ALTER TABLE nutri_patients ADD COLUMN IF NOT EXISTS carb_month_threshold integer;

-- Verify
-- SELECT count(*) FROM profiles WHERE prot_month_threshold IS NOT NULL;
-- Should equal total profiles count (all get default 90)
