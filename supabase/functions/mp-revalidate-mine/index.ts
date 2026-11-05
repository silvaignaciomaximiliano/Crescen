// ============================================================
// mp-revalidate-mine — client safety net for MercadoPago.
//
// Revalidates the authenticated user's MP subscription against MercadoPago's
// preapproval API. Used by useSubscription before blocking a MP user whose
// expires_at has passed — the webhook may be delayed but MP already charged.
//
// SECURITY:
//   - Deploy WITH verify_jwt (NO --no-verify-jwt): the gateway rejects calls
//     without a valid Supabase JWT before reaching this code.
//   - The preapproval ID is read from the user's OWN row, never from the request.
//
// SEMANTICS (mirrors iap-revalidate-mine):
//   - "unverifiable" (timeout / network / MP API error) → 200, do NOT block.
//   - MP 'authorized' + next_payment_date future → 'active' (webhook delayed).
//   - MP 'authorized' + next_payment_date vencido ≤ 16 días → 'active' (MP retrying, grace).
//   - MP 'authorized' + next_payment_date vencido > 16 días → 'billing_retry' (cobro falló definitivamente).
//   - MP 'cancelled' / 'paused' → 'expired' (bloquear).
//   - MP 'pending' → unverifiable (MP aún no decidió).
// ============================================================

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';

// Grace period for MP billing retry: 16 days after expires_at (same as Apple's billing retry window).
const MP_RETRY_GRACE_MS = 16 * 24 * 60 * 60 * 1000;

function getCorsHeaders(req: Request) {
  const ALLOWED = ['https://crescen.app', 'http://localhost:8081', 'http://localhost:8082', 'http://localhost:19006'];
  const origin = req.headers.get('origin') ?? '';
  const allowed = ALLOWED.includes(origin) ? origin : '';
  return {
    ...(allowed ? { 'Access-Control-Allow-Origin': allowed } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

async function logRevalidate(supabase: any, fields: { outcome: string; detail?: string; new_status?: string | null; expires_at?: string | null }) {
  try {
    await supabase.from('iap_notification_log').insert({
      notification_type: 'MP_REVALIDATE',
      outcome: fields.outcome,
      new_status: fields.new_status ?? null,
      expires_at: fields.expires_at ?? null,
      detail: fields.detail ?? null,
    });
  } catch (e) {
    console.error('mp-revalidate log insert failed:', e);
  }
}

serve(async (req) => {
  const CORS = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ revalidated: false, reason: 'method_not_allowed' }), {
      status: 405, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  if (!MP_ACCESS_TOKEN || !SUPABASE_URL || !SUPABASE_KEY) {
    console.error('Missing env for mp-revalidate-mine');
    return new Response(JSON.stringify({ revalidated: false, reason: 'server_misconfigured' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  // Auth: identify the user by their JWT.
  const authHeader = req.headers.get('authorization') ?? '';
  const token = authHeader.replace('Bearer ', '');
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) {
    return new Response(JSON.stringify({ revalidated: false, reason: 'unauthenticated' }), {
      status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  // Read the user's OWN subscription row.
  const { data: sub, error: subErr } = await supabase
    .from('subscriptions')
    .select('payment_channel, mp_preapproval_id, status, expires_at, plan')
    .eq('user_id', user.id)
    .maybeSingle();

  if (subErr) {
    return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: `db read: ${subErr.message}` }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  if (!sub || sub.payment_channel !== 'mercadopago' || !sub.mp_preapproval_id) {
    return new Response(JSON.stringify({ revalidated: false, reason: 'not_mp' }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  // Query MercadoPago preapproval API.
  let mpPreapproval;
  try {
    const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${sub.mp_preapproval_id}`, {
      headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
    });
    if (!mpRes.ok) {
      await logRevalidate(supabase, { outcome: 'mp_api_error', detail: `MP API ${mpRes.status}` });
      return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: `mp_api_${mpRes.status}` }), {
        status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }
    mpPreapproval = await mpRes.json();
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    await logRevalidate(supabase, { outcome: 'mp_api_error', detail });
    return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  const mpStatus = mpPreapproval.status;
  const nextPaymentDate = mpPreapproval.next_payment_date
    ? new Date(mpPreapproval.next_payment_date).toISOString()
    : sub.expires_at;

  // ─── Decision tree ──────────────────────────────────────────────────────

  if (mpStatus === 'authorized') {
    const now = Date.now();
    const expiresMs = nextPaymentDate ? new Date(nextPaymentDate).getTime() : 0;
    const msOverdue = now - expiresMs;

    if (msOverdue < 0) {
      // next_payment_date en el futuro → MP cobró y renovó. El webhook se demoró.
      const { error } = await supabase.from('subscriptions').update({
        status: 'active', expires_at: nextPaymentDate, updated_at: new Date().toISOString(),
      }).eq('user_id', user.id);
      if (error) {
        await logRevalidate(supabase, { outcome: 'mp_revalidate_error', detail: `active update failed: ${error.message}` });
        return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: 'db_update_failed' }), {
          status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }
      await logRevalidate(supabase, { outcome: 'mp_revalidate_active', new_status: 'active', expires_at: nextPaymentDate });
      return new Response(JSON.stringify({ revalidated: true, status: 'active', expiresAt: nextPaymentDate }), {
        status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    if (msOverdue < MP_RETRY_GRACE_MS) {
      // next_payment_date vencido pero dentro de los 16 días de gracia → MP reintentando.
      // Mantener acceso (igual que Apple grace period).
      const graceExpiresAt = new Date(expiresMs + MP_RETRY_GRACE_MS).toISOString();
      const { error } = await supabase.from('subscriptions').update({
        status: 'active', expires_at: graceExpiresAt, updated_at: new Date().toISOString(),
      }).eq('user_id', user.id);
      if (error) {
        await logRevalidate(supabase, { outcome: 'mp_revalidate_error', detail: `grace update failed: ${error.message}` });
        // Still return active — don't block during grace.
      } else {
        await logRevalidate(supabase, { outcome: 'mp_revalidate_grace', new_status: 'active', expires_at: graceExpiresAt });
      }
      return new Response(JSON.stringify({ revalidated: true, status: 'active', expiresAt: graceExpiresAt }), {
        status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // next_payment_date vencido hace más de 16 días → MP no pudo cobrar definitivamente.
    // Bloquear con billing_retry — pantalla de problema de pago adaptada a MP.
    const { error } = await supabase.from('subscriptions').update({
      status: 'billing_retry', updated_at: new Date().toISOString(),
    }).eq('user_id', user.id);
    if (error) {
      await logRevalidate(supabase, { outcome: 'mp_revalidate_error', detail: `billing_retry update failed: ${error.message}` });
      // Still return billing_retry — block is authoritative.
    } else {
      await logRevalidate(supabase, { outcome: 'mp_revalidate_billing_retry', new_status: 'billing_retry' });
    }
    return new Response(JSON.stringify({ revalidated: true, status: 'billing_retry', expiresAt: null }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  if (mpStatus === 'cancelled' || mpStatus === 'paused') {
    // MP confirmó cancelación o pausa → bloquear.
    const { error } = await supabase.from('subscriptions').update({
      status: mpStatus === 'cancelled' ? 'expired' : 'expired', updated_at: new Date().toISOString(),
    }).eq('user_id', user.id);
    if (error) {
      await logRevalidate(supabase, { outcome: 'mp_revalidate_error', detail: `expired update failed: ${error.message}` });
    } else {
      await logRevalidate(supabase, { outcome: 'mp_revalidate_expired', new_status: 'expired' });
    }
    return new Response(JSON.stringify({ revalidated: true, status: 'expired', expiresAt: null }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  // 'pending' or unknown → unverifiable, do NOT block.
  await logRevalidate(supabase, { outcome: 'mp_revalidate_pending', detail: `mp_status=${mpStatus}` });
  return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: `mp_status_${mpStatus}` }), {
    status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
});
