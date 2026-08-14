import { useState, useEffect, useCallback } from 'react';
import { supabase, SUPABASE_URL, SUPABASE_ANON } from '../lib/supabaseClient';
import { useAuth } from './useAuth';

export interface NutriPatient {
  id: string;
  status: 'pending' | 'active' | 'removed';
  invite_code: string | null;
  patient: {
    id: string;
    name: string;
    weight: number;
    height: number;
    age: number;
    goal: string;
  } | null;
  calorie_goal: number | null;
  protein_goal: number | null;
  carb_goal: number | null;
  fat_goal: number | null;
  control_date: string | null;
  notes: string | null;
  created_at: string;
}

export interface FoodLogEntry {
  date: string;
  name: string;
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  gr: number;
}

export interface WearableMetric {
  metric_date: string;
  calories_burned: number;
  recovery_value: number;
  sleep_value: number;
  strain_value: number;
}

export interface PatientDetail {
  profile: {
    name: string;
    weight: number;
    height: number;
    age: number;
    goal: string;
  };
  goals: {
    calorie_goal: number | null;
    protein_goal: number | null;
    carb_goal: number | null;
    fat_goal: number | null;
    control_date: string | null;
    notes: string | null;
  };
  food_logs: FoodLogEntry[];
  wearable_metrics: WearableMetric[];
  connection: {
    last_sync_at: string | null;
    provider: string;
    status: string;
  } | null;
}

async function callNutriInvite(action: string, body: Record<string, any> = {}): Promise<any> {
  const session = (await supabase.auth.getSession()).data.session;
  if (!session) throw new Error('No autenticado');

  const res = await fetch(`${SUPABASE_URL}/functions/v1/nutri-invite`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ action, ...body }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

export function useNutriInvite() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<NutriPatient[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const data = await callNutriInvite('list');
      setPatients(data.patients || []);
    } catch {
      setPatients([]);
    }
    setLoading(false);
  }, [user]);

  useEffect(() => { refresh(); }, [refresh]);

  const generate = useCallback(async (opts?: { patient_name?: string; patient_email?: string; notes?: string }): Promise<string> => {
    const data = await callNutriInvite('generate', opts || {});
    await refresh();
    return data.code;
  }, [refresh]);

  const fetchDetail = useCallback(async (patientId: string, days = 7, quick = false): Promise<PatientDetail & { periods?: any[] }> => {
    const data = await callNutriInvite('detail', { patient_id: patientId, days, quick });
    return {
      profile: data.profile,
      goals: data.goals,
      food_logs: data.food_logs || [],
      wearable_metrics: data.wearable_metrics || [],
      connection: data.connection || null,
      periods: data.periods || [],
    };
  }, []);

  const updateGoals = useCallback(async (patientId: string, goals: { calorie_goal?: number; protein_goal?: number; carb_goal?: number; fat_goal?: number; control_date?: string; notes?: string }) => {
    await callNutriInvite('update_goals', { patient_id: patientId, ...goals });
  }, []);

  /** Update patient's zone + range (calls atomic close_and_update_patient_ranges) */
  const updatePatientRanges = useCallback(async (patientId: string, params: {
    goal: string;
    balance_min: number;
    balance_max: number;
    caloric_ref?: number | null;
    caloric_ref_date?: string | null;
  }): Promise<{ ok: boolean; closed_count: number }> => {
    const result = await callNutriInvite('update_patient_ranges', { patient_id: patientId, ...params });
    return result as { ok: boolean; closed_count: number };
  }, []);

  const unlinkPatient = useCallback(async (patientId: string) => {
    await callNutriInvite('unlink', { patient_id: patientId });
    await refresh();
  }, [refresh]);

  const fetchDashboard = useCallback(async (): Promise<{
    patients: { patient_id: string; patient_name: string; days_ok: number; days_total: number; score: number; control_date: string | null; days_since: number; control_number: number }[];
  }> => {
    const data = await callNutriInvite('dashboard', {});
    return { patients: data.patients || [] };
  }, []);

  const newControl = useCallback(async (patientId: string, opts: { control_date: string; calorie_goal?: number; protein_goal?: number; carb_goal?: number; fat_goal?: number; weight?: string; goal?: string; balance_min?: number; balance_max?: number; prot_range_min?: number; prot_range_max?: number; carb_range_min?: number; carb_range_max?: number }) => {
    await callNutriInvite('new_control', { patient_id: patientId, ...opts });
  }, []);

  const getControlHistory = useCallback(async (patientId: string): Promise<{ id: string; control_date: string; calorie_goal: number | null; protein_goal: number | null; carb_goal: number | null; fat_goal: number | null; score: number | null; closed_at: string | null; weight: number | null }[]> => {
    const data = await callNutriInvite('control_history', { patient_id: patientId });
    return data.periods || [];
  }, []);

  const editControl = useCallback(async (patientId: string, periodId: string, opts: { calorie_goal?: number; protein_goal?: number; carb_goal?: number; fat_goal?: number; control_date?: string; weight?: string }) => {
    await callNutriInvite('edit_control', { patient_id: patientId, period_id: periodId, ...opts });
  }, []);

  const deleteControl = useCallback(async (patientId: string, periodId: string) => {
    await callNutriInvite('delete_control', { patient_id: patientId, period_id: periodId });
  }, []);

  /** Write prot_goal directly to patient's profile (source of truth for daily evaluation) */
  const updatePatientProtGoal = useCallback(async (patientId: string, protGoal: number) => {
    await supabase.from('profiles').update({ prot_goal: protGoal, updated_at: new Date().toISOString() }).eq('id', patientId);
  }, []);

  return { patients, loading, generate, fetchDetail, updateGoals, updatePatientRanges, unlinkPatient, fetchDashboard, newControl, getControlHistory, editControl, deleteControl, updatePatientProtGoal, refresh };
}
