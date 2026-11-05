import {
  shouldRevalidate,
  resolveRevalidation,
  isCancelledActive,
  GRACE_MS,
  SubRow,
  RevalidateResult,
} from '../domain/subscription/revalidationDecision';

const NOW = new Date('2026-09-30T12:00:00Z').getTime();

// Helper: an expiry N ms in the past
function expiredAgo(ms: number): string {
  return new Date(NOW - ms).toISOString();
}
// Helper: an expiry N ms in the future
function expiresIn(ms: number): string {
  return new Date(NOW + ms).toISOString();
}

const iapRow = (over: Partial<SubRow> = {}): SubRow => ({
  status: 'active',
  expires_at: expiredAgo(GRACE_MS + 60_000), // past grace
  payment_channel: 'apple_iap',
  ...over,
});

describe('shouldRevalidate — gate (Req 1, 2)', () => {
  test('MercadoPago past grace → REVALIDA (shouldRevalidate extendido a MP)', () => {
    const row = iapRow({ payment_channel: 'mercadopago' });
    expect(shouldRevalidate(row, NOW, false)).toBe(true);
  });

  test('null channel past grace → does NOT revalidate (Req 1)', () => {
    const row = iapRow({ payment_channel: null });
    expect(shouldRevalidate(row, NOW, false)).toBe(false);
  });

  test('IAP still valid (future expiry) → does NOT revalidate (Req 2.1)', () => {
    const row = iapRow({ expires_at: expiresIn(5 * 86400000) });
    expect(shouldRevalidate(row, NOW, false)).toBe(false);
  });

  test('IAP expired but within grace → does NOT revalidate yet', () => {
    const row = iapRow({ expires_at: expiredAgo(GRACE_MS - 60_000) });
    expect(shouldRevalidate(row, NOW, false)).toBe(false);
  });

  test('IAP past grace, no memory → revalidates (Req 2.2)', () => {
    expect(shouldRevalidate(iapRow(), NOW, false)).toBe(true);
  });

  test('IAP past grace but already confirmed expired → does NOT revalidate again (Req 2.4)', () => {
    expect(shouldRevalidate(iapRow(), NOW, true)).toBe(false);
  });

  test('no expires_at → does NOT revalidate', () => {
    const row = iapRow({ expires_at: null });
    expect(shouldRevalidate(row, NOW, false)).toBe(false);
  });

  test('DB already expired (not active) → does NOT revalidate (only the active+past contradiction triggers it)', () => {
    const row = iapRow({ status: 'expired' });
    expect(shouldRevalidate(row, NOW, false)).toBe(false);
  });
});

describe('resolveRevalidation — result handling (Req 3, 5)', () => {
  test('Apple confirms active → active, no memory (Req 3.5)', () => {
    const r: RevalidateResult = { revalidated: true, status: 'active' };
    expect(resolveRevalidation(r)).toEqual({ status: 'active', rememberExpired: false });
  });

  test('Apple confirms expired → expired, remember (Req 3.4, 5.1)', () => {
    const r: RevalidateResult = { revalidated: true, status: 'expired' };
    expect(resolveRevalidation(r)).toEqual({ status: 'expired', rememberExpired: true });
  });

  test('unverifiable → keep access, do NOT block (Req 3.1, 3.2)', () => {
    const r: RevalidateResult = { revalidated: false, reason: 'unverifiable' };
    expect(resolveRevalidation(r)).toEqual({ status: 'active', rememberExpired: false });
  });

  test('not_iap → keep access (defensive; should not be reached via gate)', () => {
    const r: RevalidateResult = { revalidated: false, reason: 'not_iap' };
    expect(resolveRevalidation(r)).toEqual({ status: 'active', rememberExpired: false });
  });

  test('anomalous 404 surfaced as unverifiable → keep access', () => {
    const r: RevalidateResult = { revalidated: false, reason: 'apple_not_found' };
    expect(resolveRevalidation(r)).toEqual({ status: 'active', rememberExpired: false });
  });
});

describe('billing_retry — status 3 bloquea acceso (grace period expired)', () => {
  test('Apple confirms billing_retry → billing_retry, do NOT keep access', () => {
    const r: RevalidateResult = { revalidated: true, status: 'billing_retry' };
    const result = resolveRevalidation(r);
    expect(result.status).toBe('billing_retry');
    expect(result.rememberExpired).toBe(false);
  });

  test('billing_retry does NOT resolve to active (must block)', () => {
    const r: RevalidateResult = { revalidated: true, status: 'billing_retry' };
    const result = resolveRevalidation(r);
    expect(result.status).not.toBe('active');
  });

  test('billing_retry does NOT set rememberExpired (not a terminal state — user can fix payment)', () => {
    const r: RevalidateResult = { revalidated: true, status: 'billing_retry' };
    const result = resolveRevalidation(r);
    expect(result.rememberExpired).toBe(false);
  });
});

describe('isCancelledActive — Apple cancelled con acceso hasta expires_at', () => {
  const NOW = new Date('2026-09-30T12:00:00Z').getTime();
  const FUTURE = new Date(NOW + 7 * 86400000).toISOString(); // 7 días futuro
  const PAST_GRACE = new Date(NOW - (GRACE_MS + 60000)).toISOString(); // vencido + 1 min después de la gracia

  test('Apple cancelled con vencimiento futuro → acceso (true)', () => {
    expect(isCancelledActive('cancelled', 'apple_iap', FUTURE, NOW)).toBe(true);
  });

  test('Apple cancelled vencido más de 24h → sin acceso (false)', () => {
    expect(isCancelledActive('cancelled', 'apple_iap', PAST_GRACE, NOW)).toBe(false);
  });

  test('MercadoPago cancelled con vencimiento futuro → acceso (true, mismo que Apple tras extensión)', () => {
    expect(isCancelledActive('cancelled', 'mercadopago', FUTURE, NOW)).toBe(true);
  });

  test('MercadoPago cancelled sin channel → sin acceso (false)', () => {
    expect(isCancelledActive('cancelled', null, FUTURE, NOW)).toBe(false);
  });

  test('status "active" no es cancelled → false', () => {
    expect(isCancelledActive('active', 'apple_iap', FUTURE, NOW)).toBe(false);
  });

  test('cancelled sin expires_at → false', () => {
    expect(isCancelledActive('cancelled', 'apple_iap', null, NOW)).toBe(false);
  });
});
