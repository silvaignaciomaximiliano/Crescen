import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react';
import { Platform, Linking, AppState } from 'react-native';
import React from 'react';
import * as WebBrowser from 'expo-web-browser';
import { supabase } from '../lib/supabaseClient';
import { authFetch } from '../lib/authFetch';
import { useAuth } from './useAuth';
import { shouldRevalidate, resolveRevalidation, isCancelledActive } from '../domain/subscription/revalidationDecision';
import { TRIAL_DAYS, trialDaysLeft } from '../domain/subscription/trialAnchor';
import { captureError } from '../lib/sentry';

// Ciclos de poll (15s c/u) que esperamos la fila tras volver de un checkout MP antes de mostrar
// el estado "pago demorado". 8 ciclos ≈ 2 min. NO MEDIDO: criterio de diseño. Un webhook de MP
// normal llega en segundos a ~1 min; cuando haya usuarios reales, el evento Sentry 'mp-webhook-delayed'
// dará el tiempo real y se ajusta con datos. Se cuentan CICLOS de poll (intentos reales), no tiempo
// de reloj: un timeout de pared correría con la app en background y dispararía sin reintentos reales.
const MP_CHECKOUT_MAX_POLL_CYCLES = 8;

export type PlanType = 'pro' | 'coach' | 'byo' | null;
export type SubStatus = 'active' | 'expired' | 'trial' | 'none' | 'revalidating' | 'billing_retry' | 'cancelled';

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

type RevalidateResponse =
  | { revalidated: true; status: 'active' | 'expired' | 'billing_retry'; expiresAt: string | null }
  | { revalidated: false; reason: 'not_iap' | 'not_mp' | 'unverifiable' | string; detail?: string };

/**
 * Ask the server to revalidate the CURRENT user's own IAP subscription against
 * Apple. The server reads the originalTransactionId from the user's own row —
 * never from the request. Timeout of 8s → treated as unverifiable (do not block).
 */
async function revalidateMine(): Promise<RevalidateResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await authFetch('/functions/v1/iap-revalidate-mine', { body: {}, signal: controller.signal });
    if (!res) return { revalidated: false, reason: 'unverifiable', detail: 'no session' };
    if (!res.ok) return { revalidated: false, reason: 'unverifiable', detail: `http ${res.status}` };
    return await res.json();
  } catch {
    // Abort (timeout) or network error → unverifiable.
    return { revalidated: false, reason: 'unverifiable' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the server to revalidate the CURRENT user's own MP subscription against
 * MercadoPago's preapproval API. Same pattern as revalidateMine (Apple).
 */
async function revalidateMP(): Promise<RevalidateResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await authFetch('/functions/v1/mp-revalidate-mine', { body: {}, signal: controller.signal });
    if (!res) return { revalidated: false, reason: 'unverifiable', detail: 'no session' };
    if (!res.ok) return { revalidated: false, reason: 'unverifiable', detail: `http ${res.status}` };
    return await res.json();
  } catch {
    return { revalidated: false, reason: 'unverifiable' };
  } finally {
    clearTimeout(timer);
  }
}

// ─── Internal hook (use via Provider) ────────────────────────────────────────
function useSubscriptionInternal() {
  const { user } = useAuth();
  const [sub, setSub] = useState<Subscription>({ plan: null, status: 'trial', expiresAt: null, startedAt: null, nextBillingAt: null, lastPaymentAt: null, paymentMethod: null, paymentChannel: null, amount: null, daysLeft: TRIAL_DAYS, source: null });
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);

  // ─── MercadoPago: pago en curso tras volver de un checkout (Android + web) ───
  // El pago MP se confirma server-side por webhook (asíncrono). El cliente NO tiene un estado
  // real de "pago en vuelo" como el IAP; la señal es "volví de un checkout". Se marca al volver
  // (web: ?payment=success; Android: cuando openAuthSessionAsync resuelve) y se limpia SOLA cuando
  // aparece la fila activa. Sin timeout: el poll de 15s detecta la fila. Tras N ciclos sin fila,
  // `mpCheckoutDelayed` pasa a true para mostrar un copy distinto (sin dejar de pollear).
  const [mpCheckoutPending, setMpCheckoutPending] = useState(false);
  const [mpCheckoutDelayed, setMpCheckoutDelayed] = useState(false);
  const mpPollCyclesRef = useRef(0);
  const mpDelayReportedRef = useRef(false);

  // ─── IAP revalidation safety net ─────────────────────────────────────────
  // Session-only memory (NOT persisted): once Apple confirms expired, don't
  // re-query on every load. Invalidated on foreground-after-5min and on
  // checkout / restore purchases so a renewal isn't masked by a stale "expired".
  const confirmedExpiredRef = useRef(false);
  // Tracks when the app went to background, to measure the ≥5min invalidation window.
  const backgroundedAtRef = useRef<number | null>(null);
  const REVALIDATION_MEMORY_RESET_MS = 5 * 60 * 1000; // 5 min

  useEffect(() => {
    if (!user) { setSub({ plan: null, status: 'none', expiresAt: null, startedAt: null, nextBillingAt: null, lastPaymentAt: null, paymentMethod: null, paymentChannel: null, amount: null, daysLeft: 0, source: null }); setLoading(false); return; }

    async function load() {
      const { data } = await supabase
        .from('subscriptions')
        .select('plan, status, expires_at, started_at, next_billing_at, last_payment_at, payment_method, payment_channel, amount, source')
        .eq('user_id', user!.id)
        .maybeSingle();

      if (!data) {
        // Sin suscripción → trial anclado a la CONFIRMACIÓN de email (no a created_at),
        // con fallback a created_at si no hay confirmación. Fuente única: trialAnchor.ts
        const daysLeft = trialDaysLeft((user as any)!.email_confirmed_at, user!.created_at);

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
      // 'cancelled' = auto-renew desactivado en App Store. Apple da acceso hasta expires_at
      // (el período pagado). Solo para apple_iap; MP 'cancelled' se comporta como hoy (expired).
      const appleCancelledActive = isCancelledActive(data.status, data.payment_channel, data.expires_at, Date.now());
      const isActive = (data.status === 'active' && msOverdue < GRACE_MS) || appleCancelledActive;

      const baseSub: Subscription = {
        plan: data.plan as PlanType,
        // billing_retry se preserva como estado propio; 'cancelled' de Apple se preserva
        // también (para que ConfigScreen muestre "Activa hasta {fecha} · no se renovará")
        // — isActive más abajo lo trata como activo si payment_channel es apple_iap.
        status: data.status === 'billing_retry' ? 'billing_retry'
          : data.status === 'cancelled' && appleCancelledActive ? 'cancelled'
          : isActive ? 'active' : 'expired',
        expiresAt: data.expires_at,
        startedAt: data.started_at || null,
        nextBillingAt: data.next_billing_at || null,
        lastPaymentAt: data.last_payment_at || null,
        paymentMethod: data.payment_method || null,
        paymentChannel: data.payment_channel || null,
        amount: data.amount || null,
        daysLeft,
        source: data.source || null,
      };

      // ─── SAFETY NET: revalidate before blocking an IAP or MP user ──────────
      // Gate (Req 1): channel check happens inside shouldRevalidate, BEFORE any fetch.
      // billing_retry también fuerza revalidación (el usuario puede haber arreglado el pago
      // fuera de la app — shouldRevalidate no lo cubre porque solo mira status='active').
      const needsBillingRevalidate = data.status === 'billing_retry'
        && (data.payment_channel === 'apple_iap' || data.payment_channel === 'mercadopago');
      if (shouldRevalidate(data, Date.now(), confirmedExpiredRef.current) || needsBillingRevalidate) {
        // Show a distinct loading state — never the paywall while revalidating (Req 4).
        setSub({ ...baseSub, status: 'revalidating' });
        // Route by channel: Apple → iap-revalidate-mine, MP → mp-revalidate-mine
        const result = data.payment_channel === 'mercadopago'
          ? await revalidateMP()
          : await revalidateMine();
        const resolved = resolveRevalidation(result);
        if (resolved.rememberExpired) confirmedExpiredRef.current = true;
        const resolvedExpiresAt = result.revalidated ? (result.expiresAt ?? baseSub.expiresAt) : baseSub.expiresAt;
        setSub({ ...baseSub, status: resolved.status, expiresAt: resolvedExpiresAt });
      } else {
        // MP, trial, active-and-valid, or already-confirmed-expired → current behavior.
        setSub(baseSub);
      }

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
  }, [user?.id]);

  /**
   * Clears the session memory of "Apple confirmed expired" so the next block
   * transition revalidates fresh. Call after a purchase attempt or "restore
   * purchases" — a renewal must never be masked by a stale expired result.
   */
  const clearRevalidationMemory = useCallback(() => {
    confirmedExpiredRef.current = false;
  }, []);

  /**
   * Marca que el usuario volvió de un checkout de MercadoPago y estamos esperando que el webhook
   * escriba la fila. Lo llama App.tsx (web: al detectar ?payment=success) y este hook (Android: al
   * resolver openAuthSessionAsync). Reinicia el contador de ciclos y el flag "demorado".
   */
  const markMpCheckoutStarted = useCallback(() => {
    mpPollCyclesRef.current = 0;
    mpDelayReportedRef.current = false;
    setMpCheckoutDelayed(false);
    setMpCheckoutPending(true);
  }, []);

  /**
   * Inicia el checkout para un plan.
   * Web: abre MercadoPago. Android: abre link a web. iOS: BLOQUEADO (usar IAP paywall).
   */
  const checkout = useCallback(async (plan: 'pro' | 'coach' | 'byo') => {
    // A purchase attempt could change the state — allow a fresh revalidation.
    confirmedExpiredRef.current = false;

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
        // 'apple_active' NO es un error: el usuario tiene un plan Apple vigente y el mensaje es
        // informativo (hasta qué fecha, cuándo puede suscribirse). Se muestra SIN prefijo "Error:".
        // El resto de los mensajes (plan inválido, MP falló, etc.) sí lo llevan.
        alert(data.code === 'apple_active' ? data.error : `Error: ${data.error}`);
        return;
      }

      const url = data.checkout_url;
      if (url) {
        if (Platform.OS === 'web') {
          window.open(url, '_blank') || (window.location.href = url);
        } else {
          // Native: open in auth session browser. When MercadoPago redirects to
          // back_url (https://crescen.app/app), the browser auto-closes because
          // it matches the returnUrl prefix. Al cerrarse (el usuario volvió del checkout),
          // marcamos "pago MP pendiente" para que la UI muestre "Activando…" en vez del
          // paywall de vencido mientras el webhook escribe la fila. El poll lo confirma.
          await WebBrowser.openAuthSessionAsync(url, 'https://crescen.app/app');
          markMpCheckoutStarted();
        }
      } else {
        alert('No se recibió URL de pago. Verifica la configuración de MercadoPago.');
      }
    } catch (e) {
      alert(`Error de conexión: ${e}`);
    }
  }, [user, markMpCheckoutStarted]);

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
      const appleCancelledActive = isCancelledActive(data.status, data.payment_channel, data.expires_at, Date.now());
      const isActive = (data.status === 'active' && msOverdue < GRACE_MS) || appleCancelledActive;
      const baseSub: Subscription = {
        plan: data.plan as PlanType,
        status: data.status === 'billing_retry' ? 'billing_retry'
          : data.status === 'cancelled' && appleCancelledActive ? 'cancelled'
          : isActive ? 'active' : 'expired',
        expiresAt: data.expires_at,
        startedAt: data.started_at || null,
        nextBillingAt: data.next_billing_at || null,
        lastPaymentAt: data.last_payment_at || null,
        paymentMethod: data.payment_method || null,
        paymentChannel: data.payment_channel || null,
        amount: data.amount || null,
        daysLeft,
        source: data.source || null,
      };

      // Same safety net as load(): revalidate before blocking.
      // billing_retry también fuerza revalidación (botón "Ya lo actualicé" en la pantalla
      // de problema de pago llama a refresh — debe revalidar contra Apple o MP).
      const needsBillingRevalidate = data.status === 'billing_retry'
        && (data.payment_channel === 'apple_iap' || data.payment_channel === 'mercadopago');
      if (shouldRevalidate(data, Date.now(), confirmedExpiredRef.current) || needsBillingRevalidate) {
        setSub({ ...baseSub, status: 'revalidating' });
        const result = data.payment_channel === 'mercadopago'
          ? await revalidateMP()
          : await revalidateMine();
        const resolved = resolveRevalidation(result);
        if (resolved.rememberExpired) confirmedExpiredRef.current = true;
        const resolvedExpiresAt = result.revalidated ? (result.expiresAt ?? baseSub.expiresAt) : baseSub.expiresAt;
        setSub({ ...baseSub, status: resolved.status, expiresAt: resolvedExpiresAt });
      } else {
        setSub(baseSub);
      }
    }
  }, [user]);

  // Auto-refresh: when app comes to foreground or every 5s while expired.
  // Also: if the app was backgrounded ≥5min, invalidate the "confirmed expired"
  // memory so a renewal done outside the app (e.g. iOS Settings) can be picked up.
  useEffect(() => {
    const handleAppState = (nextState: string) => {
      if (nextState === 'active') {
        const bgAt = backgroundedAtRef.current;
        if (bgAt !== null && Date.now() - bgAt >= REVALIDATION_MEMORY_RESET_MS) {
          confirmedExpiredRef.current = false;
        }
        backgroundedAtRef.current = null;
        refresh();
      } else if (nextState === 'background' || nextState === 'inactive') {
        if (backgroundedAtRef.current === null) backgroundedAtRef.current = Date.now();
      }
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
  // While 'revalidating' we have NOT confirmed expiry — keep access (don't gate).
  const isRevalidating = sub.status === 'revalidating';
  const hasCoach = (sub.status === 'active' || isRevalidating) && (sub.plan === 'coach' || sub.plan === 'byo');
  const hasTrial = sub.status === 'trial';
  const canUseCoach = hasCoach || hasTrial;
  const isActive = sub.status === 'active' || sub.status === 'trial' || isRevalidating
    || (sub.status === 'cancelled' && (sub.paymentChannel === 'apple_iap' || sub.paymentChannel === 'mercadopago'));
  const isBillingRetry = sub.status === 'billing_retry';
  const isNutriPatient = sub.source === 'nutri' && sub.status === 'active';

  // ─── MP checkout: fin de la espera + estado "demorado" ───────────────────────
  // La señal de FIN es que la suscripción figure activa (la fila apareció) → limpiar pending.
  // Sin timeout de reloj: contamos CICLOS del poll de 15s (que ya corre mientras status='expired').
  // Tras MP_CHECKOUT_MAX_POLL_CYCLES sin fila, `mpCheckoutDelayed=true` (copy distinto) y se reporta
  // UNA vez a Sentry para medir cuántas veces pasa y cuánto tarda de verdad el webhook.
  useEffect(() => {
    if (!mpCheckoutPending) return;
    if (isActive) {
      // La fila apareció (o el trial cubre): la espera terminó.
      setMpCheckoutPending(false);
      setMpCheckoutDelayed(false);
      mpPollCyclesRef.current = 0;
      mpDelayReportedRef.current = false;
      return;
    }
    // Contar ciclos alineado con el poll (15s). Un intervalo propio, keyed al pending.
    const tick = setInterval(() => {
      mpPollCyclesRef.current += 1;
      if (mpPollCyclesRef.current >= MP_CHECKOUT_MAX_POLL_CYCLES && !mpDelayReportedRef.current) {
        mpDelayReportedRef.current = true;
        setMpCheckoutDelayed(true);
        captureError('mp-webhook-delayed', {
          level: 'warning',
          tags: { source: 'subscription', platform: Platform.OS, event: 'mp_webhook_delayed' },
          extra: { pollCycles: mpPollCyclesRef.current, approxWaitSec: mpPollCyclesRef.current * 15 },
        });
      }
    }, 15000);
    return () => clearInterval(tick);
  }, [mpCheckoutPending, isActive]);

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

  return { sub, payments, loading, checkout, refresh, hasCoach, hasTrial, canUseCoach, isActive, isRevalidating, isBillingRetry, isNutriPatient, wasNutriUnlinked, dismissNutriUnlinked, clearRevalidationMemory, mpCheckoutPending, mpCheckoutDelayed, markMpCheckoutStarted };
}

// ─── Context + Provider + Public hook ────────────────────────────────────────

type SubscriptionCtx = ReturnType<typeof useSubscriptionInternal>;

const defaultCtx: SubscriptionCtx = {
  sub: { plan: null, status: 'trial', expiresAt: null, startedAt: null, nextBillingAt: null, lastPaymentAt: null, paymentMethod: null, paymentChannel: null, amount: null, daysLeft: 7, source: null },
  payments: [], loading: true, checkout: async () => {}, refresh: async () => {},
  hasCoach: false, hasTrial: true, canUseCoach: false, isActive: false, isRevalidating: false, isBillingRetry: false,
  isNutriPatient: false, wasNutriUnlinked: false, dismissNutriUnlinked: async () => {},
  clearRevalidationMemory: () => {},
  mpCheckoutPending: false, mpCheckoutDelayed: false, markMpCheckoutStarted: () => {},
};

const SubscriptionContext = createContext<SubscriptionCtx>(defaultCtx);

export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const value = useSubscriptionInternal();
  return React.createElement(SubscriptionContext.Provider, { value }, children);
}

export function useSubscription(): SubscriptionCtx {
  return useContext(SubscriptionContext);
}
