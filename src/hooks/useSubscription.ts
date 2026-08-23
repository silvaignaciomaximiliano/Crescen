import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react';
import { Platform, Linking, AppState } from 'react-native';
import React from 'react';
import * as WebBrowser from 'expo-web-browser';
import { supabase } from '../lib/supabaseClient';
import { authFetch } from '../lib/authFetch';
import { useAuth } from './useAuth';

export type PlanType = 'pro' | 'coach' | 'byo' | null;
export type SubStatus = 'active' | 'expired' | 'trial' | 'none';

export interface Subscription {
  plan: PlanType;
  status: SubStatus;
  expiresAt: string | null;
  startedAt: string | null;
  nextBillingAt: string | null;
  lastPaymentAt: string | null;
  paymentMethod: string | null;
  paymentChannel: string | null;
  amount: number | null;
  daysLeft: number;
  source: string | null;
}

export interface Payment {
  id: string;
  amount: number;
  currency: string;
  status: string;
  paymentMethod: string | null;
  paidAt: string;
}

const TRIAL_DAYS = 7;

// ─── Internal hook (use via Provider) ────────────────────────────────────────
function useSubscriptionInternal() {
  const { user } = useAuth();
  const [sub, setSub] = useState<Subscription>({ plan: null, status: 'trial', expiresAt: null, startedAt: null, nextBillingAt: null, lastPaymentAt: null, paymentMethod: null, paymentChannel: null, amount: null, daysLeft: TRIAL_DAYS, source: null });
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) { setSub({ plan: null, status: 'none', expiresAt: null, startedAt: null, nextBillingAt: null, lastPaymentAt: null, paymentMethod: null, paymentChannel: null, amount: null, daysLeft: 0, source: null }); setLoading(false); return; }

    async function load() {
      const { data } = await supabase
        .from('subscriptions')
        .select('plan, status, expires_at, started_at, next_billing_at, last_payment_at, payment_method, payment_channel, amount, source')
        .eq('user_id', user!.id)
        .maybeSingle();

      if (!data) {
        // Sin suscripción → trial basado en fecha de creación de cuenta
        const createdAt = new Date(user!.created_at);
        const now = new Date();
        const daysSinceSignup = Math.floor((now.getTime() - createdAt.getTime()) / 86400000);
        const daysLeft = Math.max(0, TRIAL_DAYS - daysSinceSignup);

        setSub({
          plan: 'coach',
          status: daysLeft > 0 ? 'trial' : 'expired',
          expiresAt: null,
          startedAt: user!.created_at,
          nextBillingAt: null,
          lastPaymentAt: null,
          paymentMethod: null,
          paymentChannel: null,
          amount: null,
          daysLeft,
          source: null,
        });
        setLoading(false);
        return;
      }

      // Verificar estado — confiar en DB status, pero con safety check:
      // Si expires_at pasó hace más de 24h y status es 'active', puede ser que el webhook
      // no actualizó. Tratamos como expired para safety. En producción Apple renueva antes de 24h.
      const expires = new Date(data.expires_at);
      const now = new Date();
      const daysLeft = Math.max(0, Math.ceil((expires.getTime() - now.getTime()) / 86400000));
      const msOverdue = now.getTime() - expires.getTime();
      const GRACE_MS = 24 * 60 * 60 * 1000; // 24 hours grace
      const isActive = data.status === 'active' && msOverdue < GRACE_MS;

      setSub({
        plan: data.plan as PlanType,
        status: isActive ? 'active' : 'expired',
        expiresAt: data.expires_at,
        startedAt: data.started_at || null,
        nextBillingAt: data.next_billing_at || null,
        lastPaymentAt: data.last_payment_at || null,
        paymentMethod: data.payment_method || null,
        paymentChannel: data.payment_channel || null,
        amount: data.amount || null,
        daysLeft,
        source: data.source || null,
      });

      // Cargar historial de pagos
      const { data: paymentsData } = await supabase
        .from('payments')
        .select('id, amount, currency, status, payment_method, paid_at')
        .eq('user_id', user!.id)
        .order('paid_at', { ascending: false })
        .limit(10);

      if (paymentsData) {
        setPayments(paymentsData.map(p => ({
          id: p.id,
          amount: p.amount,
          currency: p.currency,
          status: p.status,
          paymentMethod: p.payment_method,
          paidAt: p.paid_at,
        })));
      }

      setLoading(false);
    }

    load();
  }, [user]);

  /**
   * Inicia el checkout para un plan.
   * Web: abre MercadoPago. Android: abre link a web. iOS: BLOQUEADO (usar IAP paywall).
   */
  const checkout = useCallback(async (plan: 'pro' | 'coach' | 'byo') => {
    // iOS: NEVER open MercadoPago. All purchases must go through StoreKit IAP.
    // Callers on iOS should use onOpenPaywall() instead.
    if (Platform.OS === 'ios') {
      console.warn('[checkout] Blocked on iOS — use IAP paywall instead');
      return;
    }

    if (!user) { alert('No hay sesión activa'); return; }

    try {
      const res = await authFetch('/functions/v1/checkout', { body: { plan } });
      if (!res) { alert('Sesión expirada. Vuelve a iniciar sesión.'); return; }

      const data = await res.json();

      if (data.error) {
        alert(`Error: ${data.error}`);
        return;
      }

      const url = data.checkout_url;
      if (url) {
        if (Platform.OS === 'web') {
          window.open(url, '_blank') || (window.location.href = url);
        } else {
          // Native: open in auth session browser. When MercadoPago redirects to
          // back_url (https://crescen.app/app), the browser auto-closes because
          // it matches the returnUrl prefix. The AppState listener in this hook
          // then fires refresh() to pick up the real subscription state.
          // No banner needed — the subscription state IS the confirmation.
          await WebBrowser.openAuthSessionAsync(url, 'https://crescen.app/app');
        }
      } else {
        alert('No se recibió URL de pago. Verifica la configuración de MercadoPago.');
      }
    } catch (e) {
      alert(`Error de conexión: ${e}`);
    }
  }, [user]);

  /**
   * Refrescar estado de suscripción (después de pagar).
   */
  const refresh = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from('subscriptions')
      .select('plan, status, expires_at, started_at, next_billing_at, last_payment_at, payment_method, payment_channel, amount, source')
      .eq('user_id', user.id)
      .maybeSingle();

    if (data) {
      const expires = new Date(data.expires_at);
      const now = new Date();
      const daysLeft = Math.max(0, Math.ceil((expires.getTime() - now.getTime()) / 86400000));
      const msOverdue = now.getTime() - expires.getTime();
      const GRACE_MS = 24 * 60 * 60 * 1000;
      const isActive = data.status === 'active' && msOverdue < GRACE_MS;
      setSub({
        plan: data.plan as PlanType,
        status: isActive ? 'active' : 'expired',
        expiresAt: data.expires_at,
        startedAt: data.started_at || null,
        nextBillingAt: data.next_billing_at || null,
        lastPaymentAt: data.last_payment_at || null,
        paymentMethod: data.payment_method || null,
        paymentChannel: data.payment_channel || null,
        amount: data.amount || null,
        daysLeft,
        source: data.source || null,
      });
    }
  }, [user]);

  // Auto-refresh: when app comes to foreground or every 5s while expired
  useEffect(() => {
    const handleAppState = (nextState: string) => {
      if (nextState === 'active') refresh();
    };
    const subscription = AppState.addEventListener('change', handleAppState);
    return () => subscription.remove();
  }, [refresh]);

  // Poll every 5s while subscription is expired (waiting for payment)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (sub.status === 'expired' && user) {
      pollRef.current = setInterval(refresh, 15000);
    } else if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [sub.status, user, refresh]);

  // Helpers
  const hasCoach = sub.status === 'active' && (sub.plan === 'coach' || sub.plan === 'byo');
  const hasTrial = sub.status === 'trial';
  const canUseCoach = hasCoach || hasTrial;
  const isActive = sub.status === 'active' || sub.status === 'trial';
  const isNutriPatient = sub.source === 'nutri' && sub.status === 'active';

  // Detect if patient was recently unlinked by nutri
  const [wasNutriUnlinked, setWasNutriUnlinked] = useState(false);
  useEffect(() => {
    if (!user) return;
    supabase.from('profiles').select('nutri_unlinked_at').eq('id', user.id).single().then(({ data }) => {
      if (data?.nutri_unlinked_at) setWasNutriUnlinked(true);
    });
  }, [user]);

  const dismissNutriUnlinked = useCallback(async () => {
    if (!user) return;
    setWasNutriUnlinked(false);
    await supabase.from('profiles').update({ nutri_unlinked_at: null, updated_at: new Date().toISOString() }).eq('id', user.id);
  }, [user]);

  return { sub, payments, loading, checkout, refresh, hasCoach, hasTrial, canUseCoach, isActive, isNutriPatient, wasNutriUnlinked, dismissNutriUnlinked };
}

// ─── Context + Provider + Public hook ────────────────────────────────────────

type SubscriptionCtx = ReturnType<typeof useSubscriptionInternal>;

const defaultCtx: SubscriptionCtx = {
  sub: { plan: null, status: 'trial', expiresAt: null, startedAt: null, nextBillingAt: null, lastPaymentAt: null, paymentMethod: null, paymentChannel: null, amount: null, daysLeft: 7, source: null },
  payments: [], loading: true, checkout: async () => {}, refresh: async () => {},
  hasCoach: false, hasTrial: true, canUseCoach: false, isActive: false,
  isNutriPatient: false, wasNutriUnlinked: false, dismissNutriUnlinked: async () => {},
};

const SubscriptionContext = createContext<SubscriptionCtx>(defaultCtx);

export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const value = useSubscriptionInternal();
  return React.createElement(SubscriptionContext.Provider, { value }, children);
}

export function useSubscription(): SubscriptionCtx {
  return useContext(SubscriptionContext);
}
