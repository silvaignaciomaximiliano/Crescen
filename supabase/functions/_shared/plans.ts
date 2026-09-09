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

/**
 * Plans NOT offered for purchase anywhere (landing, SPA paywall, /suscripcion).
 * 'byo' (Pro + BYO Key) is a tier from the MASTER doc that was never launched as a
 * buyable option — it survives only as: a PlanType, access logic (a byo user gets
 * coach, see useSubscription.hasCoach), and the useApiKeys hook. No button calls
 * checkout('byo'). It's kept in PLANS (so existing/historical byo subs map correctly)
 * but excluded from the PUBLIC catalog so /suscripcion never shows a third option that
 * isn't offered elsewhere. If BYO is ever launched, remove it from this list.
 */
const NON_PUBLIC_PLANS: ReadonlyArray<'pro' | 'coach' | 'byo'> = ['byo'];

/** Public catalog view: only name + price, no internal fields. Excludes NON_PUBLIC_PLANS. */
export function publicPlans(): { plan: string; name: string; amount: number; currency: string }[] {
  return Object.values(PLANS)
    .filter(p => !NON_PUBLIC_PLANS.includes(p.plan))
    .map(p => ({ plan: p.plan, name: p.reason, amount: p.amount, currency: p.currency }));
}
