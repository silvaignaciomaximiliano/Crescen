import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';
const MP_WEBHOOK_SECRET = Deno.env.get('MP_WEBHOOK_SECRET') ?? '';
const SUPABASE_URL    = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': 'https://crescen.app',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-signature, x-request-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// ─── NUTRI PAYMENT ROUTING ──────────────────────────────────────────
function isNutriPayment(externalRef: string): boolean {
  const [, planPart] = externalRef.split('|');
  return planPart?.startsWith('nutri_') ?? false;
}

const NUTRI_MAX_PATIENTS: Record<string, number> = { starter: 5, growth: 15, pro: 40 };

function parseNutriPlan(externalRef: string): { nutriId: string; plan: string } {
  const [nutriId, planPart] = externalRef.split('|');
  return { nutriId, plan: planPart.replace('nutri_', '') };
}

// Verificar firma de MercadoPago (x-signature header)
async function verifyWebhookSignature(req: Request, body: string): Promise<boolean> {
  // FAIL CLOSED: If no secret is configured, reject all webhooks
  if (!MP_WEBHOOK_SECRET) {
    console.error('MP_WEBHOOK_SECRET not configured — rejecting webhook');
    return false;
  }

  const xSignature = req.headers.get('x-signature') ?? '';
  const xRequestId = req.headers.get('x-request-id') ?? '';

  if (!xSignature) return false;

  // MercadoPago firma: ts=<timestamp>,v1=<hash>
  const parts: Record<string, string> = {};
  xSignature.split(',').forEach(part => {
    const [key, value] = part.split('=');
    if (key && value) parts[key.trim()] = value.trim();
  });

  const ts = parts['ts'];
  const v1 = parts['v1'];
  if (!ts || !v1) return false;

  // Reconstruir el string a firmar
  try {
    const parsed = JSON.parse(body);
    const dataId = parsed.data?.id ?? '';
    const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;

    // HMAC-SHA256 con Web Crypto API
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw', enc.encode(MP_WEBHOOK_SECRET),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(manifest));
    const expectedHmac = Array.from(new Uint8Array(sig))
      .map(b => b.toString(16).padStart(2, '0')).join('');

    return expectedHmac === v1;
  } catch {
    return false;
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  try {
    const bodyText = await req.text();

    // #1 FIX: Verificar firma del webhook
    if (!(await verifyWebhookSignature(req, bodyText))) {
      console.error('Webhook signature verification failed');
      return new Response('invalid signature', { status: 401, headers: CORS });
    }

    const body = JSON.parse(bodyText);
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    const type = body.type || body.topic;

    // === Notificación de suscripción ===
    if (type === 'subscription_preapproval') {
      const preapprovalId = body.data?.id;
      if (!preapprovalId) return new Response('ok', { status: 200, headers: CORS });

      const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${preapprovalId}`, {
        headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
      });

      if (!mpRes.ok) return new Response('mp error', { status: 200, headers: CORS });
      const preapproval = await mpRes.json();

      const externalRef = preapproval.external_reference ?? '';
      const [userId, plan] = externalRef.split('|');
      if (!userId) return new Response('no user', { status: 200, headers: CORS });

      // Validar que el userId existe en auth.users
      const { data: userCheck } = await supabase.auth.admin.getUserById(userId);
      if (!userCheck?.user) return new Response('invalid user', { status: 200, headers: CORS });

      let status = 'pending';
      if (preapproval.status === 'authorized') status = 'active';
      else if (preapproval.status === 'paused') status = 'paused';
      else if (preapproval.status === 'cancelled') status = 'cancelled';

      // Only save to DB if status is actionable (not pending)
      if (status === 'pending') {
        return new Response('ok (pending, skipped)', { status: 200, headers: CORS });
      }

      const nextPayment = preapproval.next_payment_date
        ? new Date(preapproval.next_payment_date)
        : new Date(Date.now() + 30 * 86400000);

      // ─── NUTRI PAYMENT ROUTING ─────────────────────────
      if (isNutriPayment(externalRef)) {
        const { nutriId, plan: nutriPlan } = parseNutriPlan(externalRef);
        await supabase.from('nutri_subscriptions').upsert({
          nutri_id:           nutriId,
          status,
          plan:               nutriPlan,
          max_patients:       NUTRI_MAX_PATIENTS[nutriPlan] ?? 5,
          mp_preapproval_id:  String(preapprovalId),
          amount:             preapproval.auto_recurring?.transaction_amount,
          started_at:         preapproval.date_created || new Date().toISOString(),
          expires_at:         nextPayment.toISOString(),
          updated_at:         new Date().toISOString(),
        }, { onConflict: 'nutri_id' });
        return new Response('ok (nutri)', { status: 200, headers: CORS });
      }

      // ─── B2C PAYMENT (existing flow) ───────────────────
      // payment_channel='mercadopago' + limpiar apple_original_transaction_id: si esta fila venía
      // de una sub Apple (cambio de canal), dejar esos campos stale era la RAÍZ del bug — la
      // notificación de Apple encontraba la fila por un ID que ya no debía estar y la pisaba.
      await supabase.from('subscriptions').upsert({
        user_id:                       userId,
        plan:                          plan || 'coach',
        status,
        mp_preapproval_id:             String(preapprovalId),
        payment_channel:               'mercadopago',
        apple_original_transaction_id: null,
        amount:                        preapproval.auto_recurring?.transaction_amount,
        currency:                      preapproval.auto_recurring?.currency_id || 'CLP',
        started_at:                    preapproval.date_created || new Date().toISOString(),
        expires_at:                    nextPayment.toISOString(),
        next_billing_at:               preapproval.next_payment_date || null,
        payment_method:                preapproval.payment_method_id || null,
        updated_at:                    new Date().toISOString(),
      }, { onConflict: 'user_id' });

      return new Response('ok', { status: 200, headers: CORS });
    }

    // === Notificación de pago ===
    if (type === 'payment') {
      const paymentId = body.data?.id;
      if (!paymentId) return new Response('ok', { status: 200, headers: CORS });

      const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
      });

      if (!mpRes.ok) return new Response('mp error', { status: 200, headers: CORS });
      const payment = await mpRes.json();

      if (payment.status !== 'approved') return new Response('not approved', { status: 200, headers: CORS });

      const externalRef = payment.external_reference ?? '';
      const [userId, plan] = externalRef.split('|');
      if (!userId) return new Response('no user', { status: 200, headers: CORS });

      // Validar que el userId existe
      const { data: userCheck } = await supabase.auth.admin.getUserById(userId);
      if (!userCheck?.user) return new Response('invalid user', { status: 200, headers: CORS });

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);

      // Extraer info de método de pago
      const paymentMethodType = payment.payment_method?.type || payment.payment_type_id || null;
      const cardLast4 = payment.card?.last_four_digits || null;
      const cardBrand = payment.payment_method?.id || null;

      // ─── NUTRI PAYMENT ROUTING ─────────────────────────
      if (isNutriPayment(externalRef)) {
        const { nutriId, plan: nutriPlan } = parseNutriPlan(externalRef);
        await supabase.from('nutri_subscriptions').upsert({
          nutri_id:           nutriId,
          status:             'active',
          plan:               nutriPlan,
          max_patients:       NUTRI_MAX_PATIENTS[nutriPlan] ?? 5,
          amount:             payment.transaction_amount,
          started_at:         payment.date_created || new Date().toISOString(),
          expires_at:         expiresAt.toISOString(),
          updated_at:         new Date().toISOString(),
        }, { onConflict: 'nutri_id' });
        return new Response('ok (nutri payment)', { status: 200, headers: CORS });
      }

      // ─── B2C PAYMENT (existing flow) ───────────────────
      // Igual que el path de preapproval: canal MP explícito + limpiar el id de Apple para que
      // una fila que venía de Apple no quede mezclada (raíz del bug de la notificación EXPIRED).
      await supabase.from('subscriptions').upsert({
        user_id:                       userId,
        plan:                          plan || 'coach',
        status:                        'active',
        mp_payment_id:                 String(paymentId),
        payment_channel:               'mercadopago',
        apple_original_transaction_id: null,
        amount:                        payment.transaction_amount,
        currency:                      payment.currency_id || 'CLP',
        started_at:                    payment.date_created || new Date().toISOString(),
        expires_at:                    expiresAt.toISOString(),
        next_billing_at:               expiresAt.toISOString(),
        last_payment_at:               payment.date_approved || new Date().toISOString(),
        payment_method:                cardBrand ? `${cardBrand} ****${cardLast4 || ''}` : paymentMethodType,
        updated_at:                    new Date().toISOString(),
      }, { onConflict: 'user_id' });

      // Guardar en historial de pagos (idempotent)
      await supabase.from('payments').upsert({
        user_id:        userId,
        mp_payment_id:  String(paymentId),
        amount:         payment.transaction_amount,
        currency:       payment.currency_id || 'CLP',
        status:         payment.status,
        payment_method: cardBrand ? `${cardBrand} ****${cardLast4 || ''}` : paymentMethodType,
        paid_at:        payment.date_approved || new Date().toISOString(),
      }, { onConflict: 'mp_payment_id' });

      return new Response('ok', { status: 200, headers: CORS });
    }

    // === Notificación de suscripción cancelada / pausada ===
    if (type === 'subscription_preapproval' || type === 'subscription_authorized_payment') {
      // Already handled above for preapproval; this catches status changes
    }

    // === Chargeback / Refund ===
    if (type === 'chargebacks' || type === 'payment' && body.action === 'payment.refunded') {
      const paymentId = body.data?.id;
      if (paymentId) {
        const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
          headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
        });
        if (mpRes.ok) {
          const payment = await mpRes.json();
          const externalRef = payment.external_reference ?? '';
          const [userId] = externalRef.split('|');
          if (userId) {
            // Reembolso o contracargo: cortar acceso de inmediato (no es cancelación voluntaria).
            // 'expired' → el cliente no da gracia ni pantalla de cancelado. Antes era 'cancelled',
            // lo que tras el fix de isCancelledActive habría dado acceso hasta expires_at.
            await supabase.from('subscriptions').update({
              status: 'expired',
              updated_at: new Date().toISOString(),
            }).eq('user_id', userId);
          }
        }
      }
      return new Response('ok', { status: 200, headers: CORS });
    }

    return new Response('ignored', { status: 200, headers: CORS });
  } catch (e) {
    console.error('Webhook error:', e);
    return new Response('error', { status: 500, headers: CORS });
  }
});
