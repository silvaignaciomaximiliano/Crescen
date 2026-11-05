/**
 * Pure decision logic for the IAP revalidation safety net.
 *
 * Extracted from useSubscription so the branching can be unit-tested without
 * mocking Supabase, AppState, or the network. The hook wires these decisions to
 * state; this module has no side effects.
 */

export const GRACE_MS = 24 * 60 * 60 * 1000; // 24h grace after expiry

export interface SubRow {
  status: string;                 // DB status: 'active' | 'expired' | ...
  expires_at: string | null;      // ISO
  payment_channel: string | null; // 'apple_iap' | 'mercadopago' | null
}

export type RevalidateResult =
  | { revalidated: true; status: 'active' | 'expired' | 'billing_retry' }
  | { revalidated: false; reason: string };

/**
 * Should the safety net revalidate against Apple before blocking?
 *
 * Conditions (all must hold):
 *  - The row would otherwise block: status='active' but expiry is past the grace window.
 *  - Channel is apple_iap (MP/web/trial never revalidate).
 *  - We haven't already confirmed expired this session.
 */
export function shouldRevalidate(
  row: SubRow,
  now: number,
  confirmedExpiredMemory: boolean,
): boolean {
  if (!row.expires_at) return false;
  const msOverdue = now - new Date(row.expires_at).getTime();
  const wouldBlock = row.status === 'active' && msOverdue >= GRACE_MS;
  const isIAPorMP = row.payment_channel === 'apple_iap' || row.payment_channel === 'mercadopago';
  return wouldBlock && isIAPorMP && !confirmedExpiredMemory;
}

export type ResolvedStatus = 'active' | 'expired' | 'billing_retry';

/**
 * Given a revalidation result, decide the resulting status and whether to
 * remember "confirmed expired". Core rule: only an explicit Apple 'expired'
 * blocks; anything unverifiable keeps access ("no pude verificar" ≠ "venció").
 * 'billing_retry' also blocks — Apple confirmed the payment is failing.
 */
export function resolveRevalidation(result: RevalidateResult): {
  status: ResolvedStatus;
  rememberExpired: boolean;
} {
  if (result.revalidated && result.status === 'active') {
    return { status: 'active', rememberExpired: false };
  }
  if (result.revalidated && result.status === 'expired') {
    return { status: 'expired', rememberExpired: true };
  }
  if (result.revalidated && result.status === 'billing_retry') {
    return { status: 'billing_retry', rememberExpired: false };
  }
  // Not revalidated (unverifiable / not_iap / timeout) → keep access, don't block.
  return { status: 'active', rememberExpired: false };
}

/**
 * ¿Debe un usuario con status 'cancelled' (auto-renew desactivado) seguir teniendo acceso?
 *
 * Solo para apple_iap: Apple da acceso hasta expires_at (el período pagado). Para MP y otros
 * canales, 'cancelled' se comporta como hoy (sin acceso). La gracia de 24h (GRACE_MS) se aplica
 * igual que con 'active'.
 *
 * PURA y testeable.
 */
export function isCancelledActive(
  status: string,
  paymentChannel: string | null,
  expiresAt: string | null,
  now: number = Date.now(),
): boolean {
  if (status !== 'cancelled') return false;
  if (!['apple_iap', 'mercadopago'].includes(paymentChannel ?? '')) return false;
  if (!expiresAt) return false;
  const msOverdue = now - new Date(expiresAt).getTime();
  return msOverdue < GRACE_MS;
}
