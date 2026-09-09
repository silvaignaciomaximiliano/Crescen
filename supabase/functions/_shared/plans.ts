/**
 * Single source of truth for MercadoPago subscription plans (web / Android link-out).
 *
 * WHY THIS EXISTS: the amount here is what MercadoPago actually charges (checkout uses
 * it to build the preapproval). The /suscripcion page reads it via list-plans so the
 * displayed price and the charged price can never diverge. (We had a bug where the iOS
 * paywall showed USD while the charge was CLP — that's the class of problem this closes.)
 *
 * KNOWN DEBT (not fixed here): the landing (web/mibalance.html) and the SPA paywall
 * (App.tsx) STILL hardcode these prices independently. Only checkout + list-plans share
 * this file. See session_log.md.
 *
 * iOS uses StoreKit IAP (its own App Store Connect prices), NOT this file.
 */
export interface Plan {
  plan: 'pro' | 'coach' | 'byo';
  reason: string;   // shown to the user by MercadoPago + as the plan name
  amount: number;   // charged amount
  currency: string;
}

export const PLANS: Record<'pro' | 'coach' | 'byo', Plan> = {
  pro:   { plan: 'pro',   reason: 'Crescen Pro - Mensual',        amount: 4990, currency: 'CLP' },
  coach: { plan: 'coach', reason: 'Crescen Pro+Coach - Mensual',  amount: 9990, currency: 'CLP' },
  byo:   { plan: 'byo',   reason: 'Crescen Pro+BYO Key - Mensual', amount: 4990, currency: 'CLP' },
};

/** Public catalog view: only name + price, no internal fields. Used by list-plans. */
export function publicPlans(): { plan: string; name: string; amount: number; currency: string }[] {
  return Object.values(PLANS).map(p => ({ plan: p.plan, name: p.reason, amount: p.amount, currency: p.currency }));
}
