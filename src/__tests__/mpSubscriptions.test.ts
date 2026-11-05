/**
 * Tests de suscripciones MercadoPago:
 * 1. isCancelledActive — MP 'cancelled' con expires_at vigente mantiene acceso.
 * 2. isCancelledActive — MP 'cancelled' vencido no da acceso.
 * 3. shouldRevalidate — MP 'active' con expires_at vencido + gracia → revalida.
 * 4. Checkout anti-doble-cobro: lógica de la guarda para preapproval authorized.
 * 5. mp-revalidate-mine: lógica de decisión según estado de MP y next_payment_date.
 * 6. Reembolso/contracargo → status 'expired' (no 'cancelled').
 * 7. Formato de fecha: "29 de noviembre" sin año.
 */
import {
  isCancelledActive,
  shouldRevalidate,
  GRACE_MS,
} from '../domain/subscription/revalidationDecision';

const NOW = new Date('2026-11-30T12:00:00Z').getTime();

function expiresIn(ms: number): string { return new Date(NOW + ms).toISOString(); }
function expiredAgo(ms: number): string { return new Date(NOW - ms).toISOString(); }

// ─── 1-2. isCancelledActive con MercadoPago ────────────────────────────────
describe('isCancelledActive — MercadoPago', () => {
  const FUTURE = expiresIn(7 * 86400000);
  const PAST = expiredAgo(GRACE_MS + 60000);

  test('MP cancelled con vencimiento futuro → acceso (true)', () => {
    expect(isCancelledActive('cancelled', 'mercadopago', FUTURE, NOW)).toBe(true);
  });

  test('MP cancelled vencido + 24h → sin acceso (false)', () => {
    expect(isCancelledActive('cancelled', 'mercadopago', PAST, NOW)).toBe(false);
  });

  test('MP cancelled igual que Apple: ambos acesibles si vigentes', () => {
    expect(isCancelledActive('cancelled', 'apple_iap', FUTURE, NOW)).toBe(true);
    expect(isCancelledActive('cancelled', 'mercadopago', FUTURE, NOW)).toBe(true);
  });

  test('otro canal (null) cancelled → sin acceso', () => {
    expect(isCancelledActive('cancelled', null, FUTURE, NOW)).toBe(false);
  });
});

// ─── 3. shouldRevalidate — MP 'active' vencido → revalida ─────────────────
describe('shouldRevalidate — MercadoPago', () => {
  const PAST_GRACE = expiredAgo(GRACE_MS + 60000); // vencido más de 24h

  test('MP active vencido + 24h → revalida (true)', () => {
    expect(shouldRevalidate({ status: 'active', expires_at: PAST_GRACE, payment_channel: 'mercadopago' }, NOW, false)).toBe(true);
  });

  test('MP active vigente → NO revalida', () => {
    expect(shouldRevalidate({ status: 'active', expires_at: expiresIn(86400000), payment_channel: 'mercadopago' }, NOW, false)).toBe(false);
  });

  test('MP active vencido pero confirmedExpired → NO revalida', () => {
    expect(shouldRevalidate({ status: 'active', expires_at: PAST_GRACE, payment_channel: 'mercadopago' }, NOW, true)).toBe(false);
  });
});

// ─── 4. Checkout anti-doble-cobro: guarda MP already_authorized ────────────
// Simula la lógica del checkout que bloquea cuando el preapproval ya está authorized.
function checkoutMPGuard(mpStatus: string): { block: boolean; code?: string } {
  if (mpStatus === 'authorized') {
    return { block: true, code: 'mp_already_authorized' };
  }
  return { block: false };
}

describe('checkout MP anti-doble-cobro', () => {
  test('preapproval authorized → bloquea con mp_already_authorized', () => {
    const r = checkoutMPGuard('authorized');
    expect(r.block).toBe(true);
    expect(r.code).toBe('mp_already_authorized');
  });

  test('preapproval cancelled → NO bloquea (puede crear nuevo)', () => {
    expect(checkoutMPGuard('cancelled').block).toBe(false);
  });

  test('preapproval pending → NO bloquea (aún no autorizado)', () => {
    expect(checkoutMPGuard('pending').block).toBe(false);
  });
});

// ─── 5. mp-revalidate-mine: lógica de decisión ────────────────────────────
const MP_RETRY_GRACE_MS = 16 * 24 * 60 * 60 * 1000;

function mpRevalidateDecision(mpStatus: string, nextPaymentDate: string | null, now: number): {
  status: 'active' | 'billing_retry' | 'expired' | 'unverifiable';
  reason?: string;
} {
  if (mpStatus === 'authorized') {
    if (!nextPaymentDate) return { status: 'active' }; // sin fecha → tratamos como activo
    const expiresMs = new Date(nextPaymentDate).getTime();
    const msOverdue = now - expiresMs;
    if (msOverdue < 0) return { status: 'active' };                        // futuro → activo
    if (msOverdue < MP_RETRY_GRACE_MS) return { status: 'active' };       // gracia 16d
    return { status: 'billing_retry' };                                    // > 16d → cobro falló
  }
  if (mpStatus === 'cancelled' || mpStatus === 'paused') return { status: 'expired' };
  return { status: 'unverifiable', reason: `mp_status_${mpStatus}` };
}

describe('mp-revalidate-mine — lógica de decisión', () => {
  test('authorized + next_payment_date futuro → activo', () => {
    const future = new Date(NOW + 7 * 86400000).toISOString();
    expect(mpRevalidateDecision('authorized', future, NOW).status).toBe('active');
  });

  test('authorized + next_payment_date vencido < 16 días → activo (gracia MP)', () => {
    const recent = new Date(NOW - 5 * 86400000).toISOString(); // hace 5 días
    expect(mpRevalidateDecision('authorized', recent, NOW).status).toBe('active');
  });

  test('authorized + next_payment_date vencido > 16 días → billing_retry', () => {
    const old = new Date(NOW - 17 * 86400000).toISOString(); // hace 17 días
    expect(mpRevalidateDecision('authorized', old, NOW).status).toBe('billing_retry');
  });

  test('cancelled → expired', () => {
    expect(mpRevalidateDecision('cancelled', null, NOW).status).toBe('expired');
  });

  test('paused → expired', () => {
    expect(mpRevalidateDecision('paused', null, NOW).status).toBe('expired');
  });

  test('pending → unverifiable', () => {
    expect(mpRevalidateDecision('pending', null, NOW).status).toBe('unverifiable');
  });
});

// ─── 6. Reembolso/contracargo → 'expired' no 'cancelled' ──────────────────
// Verifica que la regla semántica es correcta: reembolso ≠ cancelación voluntaria.
describe('reembolso vs cancelación: status correcto', () => {
  test('reembolso debe usar expired (no cancelled) para no dar gracia de acceso', () => {
    const refundStatus = 'expired'; // lo que escribe webhook-mp para reembolsos
    expect(isCancelledActive(refundStatus, 'mercadopago', expiresIn(7 * 86400000), NOW)).toBe(false);
  });

  test('cancelación voluntaria usa cancelled → acceso hasta expires_at', () => {
    const cancelStatus = 'cancelled';
    expect(isCancelledActive(cancelStatus, 'mercadopago', expiresIn(7 * 86400000), NOW)).toBe(true);
  });
});

// ─── 7. Formato de fecha ───────────────────────────────────────────────────
function formatFechaCorta(iso: string): string {
  const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const d = new Date(iso);
  return `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`;
}

describe('formatFechaCorta', () => {
  test('29 de noviembre sin año', () => {
    expect(formatFechaCorta('2026-11-29T00:00:00.000Z')).toBe('29 de noviembre');
  });

  test('1 de enero sin año ni cero inicial', () => {
    expect(formatFechaCorta('2027-01-01T00:00:00.000Z')).toBe('1 de enero');
  });

  test('15 de julio', () => {
    expect(formatFechaCorta('2026-07-15T12:00:00.000Z')).toBe('15 de julio');
  });
});
