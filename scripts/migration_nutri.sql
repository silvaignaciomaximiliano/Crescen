-- ============================================
-- Migration: Vista Nutricionista MVP
-- Run in Supabase SQL Editor
-- ============================================

-- 1. Add role column to profiles
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'profiles' AND column_name = 'role'
  ) THEN
    ALTER TABLE profiles ADD COLUMN role text DEFAULT 'user';
  END IF;
END $$;

-- 2. Nutri-Patient relationship table
CREATE TABLE IF NOT EXISTS nutri_patients (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  nutri_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  invite_code text NOT NULL,
  status text DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disconnected', 'removed')),
  calorie_goal integer,
  protein_goal integer,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(nutri_id, patient_id)
);

-- Index for invite code lookup
CREATE INDEX IF NOT EXISTS idx_nutri_patients_invite_code ON nutri_patients(invite_code);
CREATE INDEX IF NOT EXISTS idx_nutri_patients_nutri_id ON nutri_patients(nutri_id);
CREATE INDEX IF NOT EXISTS idx_nutri_patients_patient_id ON nutri_patients(patient_id);

-- 3. Nutri subscription table
CREATE TABLE IF NOT EXISTS nutri_subscriptions (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  nutri_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE,
  status text DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'expired', 'cancelled')),
  max_patients integer DEFAULT 10,
  started_at timestamptz DEFAULT now(),
  expires_at timestamptz,
  amount integer,
  mp_preapproval_id text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- 4. RLS Policies

-- nutri_patients: nutri can CRUD their own rows
ALTER TABLE nutri_patients ENABLE ROW LEVEL SECURITY;

CREATE POLICY "nutri_patients_nutri_select" ON nutri_patients
  FOR SELECT USING (auth.uid() = nutri_id);

CREATE POLICY "nutri_patients_nutri_insert" ON nutri_patients
  FOR INSERT WITH CHECK (auth.uid() = nutri_id);

CREATE POLICY "nutri_patients_nutri_update" ON nutri_patients
  FOR UPDATE USING (auth.uid() = nutri_id);

CREATE POLICY "nutri_patients_nutri_delete" ON nutri_patients
  FOR DELETE USING (auth.uid() = nutri_id);

-- Patient can see their own row (to know they're linked)
CREATE POLICY "nutri_patients_patient_select" ON nutri_patients
  FOR SELECT USING (auth.uid() = patient_id);

-- nutri_subscriptions: only the nutri can see/manage their own
ALTER TABLE nutri_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "nutri_sub_select" ON nutri_subscriptions
  FOR SELECT USING (auth.uid() = nutri_id);

CREATE POLICY "nutri_sub_insert" ON nutri_subscriptions
  FOR INSERT WITH CHECK (auth.uid() = nutri_id);

CREATE POLICY "nutri_sub_update" ON nutri_subscriptions
  FOR UPDATE USING (auth.uid() = nutri_id);

-- 5. Cross-read policy: nutri can read patient's food_logs and wearable_daily_metrics
-- Only if the relationship exists and is active

CREATE POLICY "nutri_read_patient_food_logs" ON food_logs
  FOR SELECT USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM nutri_patients
      WHERE nutri_patients.nutri_id = auth.uid()
        AND nutri_patients.patient_id = food_logs.user_id
        AND nutri_patients.status = 'active'
    )
  );

CREATE POLICY "nutri_read_patient_wearable_metrics" ON wearable_daily_metrics
  FOR SELECT USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM nutri_patients
      WHERE nutri_patients.nutri_id = auth.uid()
        AND nutri_patients.patient_id = wearable_daily_metrics.user_id
        AND nutri_patients.status = 'active'
    )
  );

-- Nutri can also read patient profile (name, weight, goal)
CREATE POLICY "nutri_read_patient_profiles" ON profiles
  FOR SELECT USING (
    auth.uid() = id
    OR EXISTS (
      SELECT 1 FROM nutri_patients
      WHERE nutri_patients.nutri_id = auth.uid()
        AND nutri_patients.patient_id = profiles.id
        AND nutri_patients.status = 'active'
    )
  );

-- 6. Trigger for updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ language 'plpgsql';

DROP TRIGGER IF EXISTS nutri_patients_updated_at ON nutri_patients;
CREATE TRIGGER nutri_patients_updated_at
  BEFORE UPDATE ON nutri_patients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS nutri_subscriptions_updated_at ON nutri_subscriptions;
CREATE TRIGGER nutri_subscriptions_updated_at
  BEFORE UPDATE ON nutri_subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
