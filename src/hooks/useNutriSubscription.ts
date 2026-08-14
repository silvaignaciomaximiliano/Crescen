import { useState, useEffect, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { useAuth } from './useAuth';

export type NutriPlan = 'starter' | 'growth' | 'pro';
export type NutriSubStatus = 'trial' | 'active' | 'expired' | 'cancelled' | 'none';

export interface NutriSubscription {
  id: string;
  nutri_id: string;
  status: 'trial' | 'active' | 'expired' | 'cancelled';
  plan: NutriPlan;
  max_patients: number;
  amount: number | null;
  mp_preapproval_id: string | null;
  started_at: string;
  expires_at: string;
  updated_at: string;
}

function computeNutriSubStatus(sub: NutriSubscription | null): {
  status: NutriSubStatus;
  daysLeft: number;
  canAccess: boolean;
} {
  if (!sub) return { status: 'none', daysLeft: 0, canAccess: false };

  const now = new Date();
  const expires = new Date(sub.expires_at);
  const daysLeft = Math.max(0, Math.ceil((expires.getTime() - now.getTime()) / 86400000));

  if (sub.status === 'cancelled') {
    return { status: 'cancelled', daysLeft: 0, canAccess: false };
  }

  // If DB says active, trust it (Apple handles renewals, expiry is just next billing date)
  if (sub.status === 'active') {
    // Safety: if expired more than 24h ago, treat as expired (webhook may have failed)
    const msOverdue = now.getTime() - expires.getTime();
    const GRACE_MS = 24 * 60 * 60 * 1000;
    if (msOverdue > GRACE_MS) {
      return { status: 'expired', daysLeft: 0, canAccess: false };
    }
    return { status: 'active', daysLeft, canAccess: true };
  }

  if (sub.status === 'trial') {
    if (expires <= now) {
      return { status: 'expired', daysLeft: 0, canAccess: false };
    }
    return { status: 'trial', daysLeft, canAccess: true };
  }

  // status === 'expired' in DB
  return { status: 'expired', daysLeft: 0, canAccess: false };
}

export function useNutriSubscription() {
  const { user } = useAuth();
  const [sub, setSub] = useState<NutriSubscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [patientCount, setPatientCount] = useState(0);

  const load = useCallback(async () => {
    if (!user) { setLoading(false); return; }

    const { data } = await supabase
      .from('nutri_subscriptions')
      .select('*')
      .eq('nutri_id', user.id)
      .maybeSingle();

    setSub(data as NutriSubscription | null);

    // Count active patients
    const { count } = await supabase
      .from('nutri_patients')
      .select('id', { count: 'exact', head: true })
      .eq('nutri_id', user.id)
      .in('status', ['active', 'pending']);

    setPatientCount(count ?? 0);
    setLoading(false);
  }, [user]);

  useEffect(() => { load(); }, [load]);

  // Auto-refresh on app foreground
  useEffect(() => {
    const handler = (state: string) => { if (state === 'active') load(); };
    const subscription = AppState.addEventListener('change', handler);
    return () => subscription.remove();
  }, [load]);

  // Poll while expired (waiting for payment)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const computed = computeNutriSubStatus(sub);

  useEffect(() => {
    if (computed.status === 'expired' && user) {
      pollRef.current = setInterval(load, 15000);
    } else if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [computed.status, user, load]);

  const startTrial = useCallback(async () => {
    if (!user) return;
    const session = (await supabase.auth.getSession()).data.session;
    if (!session) throw new Error('Sesión expirada');

    const res = await fetch(`${SUPABASE_URL}/functions/v1/nutri-invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
      body: JSON.stringify({ action: 'start_trial' }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al activar trial');

    await load();
  }, [user, load]);

  const refresh = load;

  const maxPatients = sub?.max_patients ?? 5;
  const canAddPatient = patientCount < maxPatients && computed.canAccess;

  return {
    sub,
    loading,
    status: computed.status,
    daysLeft: computed.daysLeft,
    canAccess: computed.canAccess,
    canAddPatient,
    patientCount,
    maxPatients,
    startTrial,
    refresh,
  };
}
