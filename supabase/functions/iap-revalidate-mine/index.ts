// ============================================================
// iap-revalidate-mine — client safety net.
//
// Revalidates ONLY the authenticated user's own subscription against the App
// Store Server API. Used by useSubscription right before it would block an IAP
// user, so a lost renewal notification doesn't lock out someone who actually paid.
//
// SECURITY:
//   - Deploy WITH verify_jwt (NO --no-verify-jwt): the gateway rejects any call
//     without a valid Supabase JWT before it reaches this code.
//   - The originalTransactionId is read from the authenticated user's OWN row,
//     never from the request body — a user can never revalidate another's sub.
//
// SEMANTICS:
//   - "unverifiable" (timeout / network / transport / anomalous 404) → 200 with
//     reason:'unverifiable'. The client treats this as "do NOT block". Only an
//     explicit Apple "expired" blocks. ("no pude verificar" ≠ "venció".)
//   - When Apple confirms expired, persist status='expired' + expires_at to the
//     row (removes the contradictory active+past-expiry state) so the next open
//     doesn't even query.
// ============================================================

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';
import { getSubscriptionStatus } from '../_shared/appleServerApi.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const creds = {
  issuerId: Deno.env.get('APPLE_ISSUER_ID') ?? '',
  keyId: Deno.env.get('APPLE_KEY_ID') ?? '',
  privateKeyPem: Deno.env.get('APPLE_PRIVATE_KEY') ?? '',
  bundleId: Deno.env.get('APPLE_BUNDLE_ID') ?? '',
};

// Apple subscription status codes → our status
// 1=active, 2=expired, 3=billing retry, 4=grace period, 5=revoked
function mapAppleStatus(appleStatus: number | null): string | null {
  switch (appleStatus) {
    case 1: return 'active';
    case 4: return 'active';   // grace period
    case 3: return 'billing_retry';  // billing retry — grace expired, no access
    case 2: return 'expired';
    case 5: return 'expired';  // revoked
    default: return null;
  }
}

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

async function logRevalidate(
  supabase: any,
  fields: {
    original_transaction_id?: string | null;
    product_id?: string | null;
    outcome: string;
    new_status?: string | null;
    expires_at?: string | null;
    detail?: string | null;
  }
) {
  try {
    await supabase.from('iap_notification_log').insert({
      notification_type: 'REVALIDATE',
      original_transaction_id: fields.original_transaction_id ?? null,
      product_id: fields.product_id ?? null,
      outcome: fields.outcome,
      new_status: fields.new_status ?? null,
      expires_at: fields.expires_at ?? null,
      detail: fields.detail ?? null,
    });
  } catch (e) {
    console.error('revalidate log insert failed:', e);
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

  // Config guard — fail loudly on missing env (same pattern as iap-apple-notifications).
  const missingEnv = [
    !SUPABASE_URL && 'SUPABASE_URL',
    !SUPABASE_KEY && 'SUPABASE_SERVICE_ROLE_KEY',
    !creds.issuerId && 'APPLE_ISSUER_ID',
    !creds.keyId && 'APPLE_KEY_ID',
    !creds.privateKeyPem && 'APPLE_PRIVATE_KEY',
    !creds.bundleId && 'APPLE_BUNDLE_ID',
  ].filter(Boolean);
  if (missingEnv.length > 0) {
    console.error('Missing env:', missingEnv.join(', '));
    return new Response(JSON.stringify({ revalidated: false, reason: 'server_misconfigured', detail: `missing ${missingEnv.join(', ')}` }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  // Auth: identify the user by their JWT. The subscription queried is ALWAYS this
  // user's own row — no identifier is accepted from the request body.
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
    .select('payment_channel, apple_original_transaction_id, plan, status, expires_at')
    .eq('user_id', user.id)
    .maybeSingle();

  if (subErr) {
    // DB read failure is transient — client treats as unverifiable (do not block).
    return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: `db read: ${subErr.message}` }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  // Not an IAP subscription → nothing to revalidate. Not an error.
  if (!sub || sub.payment_channel !== 'apple_iap' || !sub.apple_original_transaction_id) {
    return new Response(JSON.stringify({ revalidated: false, reason: 'not_iap' }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  const originalTransactionId = sub.apple_original_transaction_id;

  // Query Apple. getSubscriptionStatus throws on transport/auth errors with a
  // diagnostic message (status + body).
  let appleState;
  try {
    appleState = await getSubscriptionStatus(originalTransactionId, creds);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    await logRevalidate(supabase, { original_transaction_id: originalTransactionId, outcome: 'revalidate_error', detail });
    // Unverifiable — do NOT block.
    return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  if (!appleState.found) {
    // Anomalous: the txn exists in our DB but Apple has no record (env mismatch?).
    // Conservative: treat as unverifiable, NOT as expired. Do not block.
    await logRevalidate(supabase, {
      original_transaction_id: originalTransactionId,
      outcome: 'revalidate_not_found',
      detail: 'Apple returned no transaction for a txn present in our DB',
    });
    return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: 'apple_not_found' }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  const newStatus = mapAppleStatus(appleState.status);
  const expiresAt = appleState.expiresDate ? new Date(appleState.expiresDate).toISOString() : null;

  if (newStatus === 'active') {
    // Apple confirms active — persist and unblock.
    const { error } = await supabase.from('subscriptions').update({
      status: 'active', expires_at: expiresAt, updated_at: new Date().toISOString(),
    }).eq('user_id', user.id);
    if (error) {
      // Update failed but Apple said active — surface as unverifiable so the client
      // keeps access rather than blocking on a DB write hiccup.
      await logRevalidate(supabase, { original_transaction_id: originalTransactionId, product_id: appleState.productId, outcome: 'revalidate_error', detail: `active update failed: ${error.message}` });
      return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: 'db_update_failed' }), {
        status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }
    await logRevalidate(supabase, { original_transaction_id: originalTransactionId, product_id: appleState.productId, outcome: 'revalidate_active', new_status: 'active', expires_at: expiresAt });
    return new Response(JSON.stringify({ revalidated: true, status: 'active', expiresAt }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  if (newStatus === 'billing_retry') {
    // Apple says billing retry (grace period expired, payment failing). Persist to DB so the
    // client sees it on next load (without needing revalidation). The client blocks access
    // and shows the "problema de pago" screen with a button to manage the Apple subscription.
    const { error } = await supabase.from('subscriptions').update({
      status: 'billing_retry', expires_at: expiresAt, updated_at: new Date().toISOString(),
    }).eq('user_id', user.id);
    if (error) {
      await logRevalidate(supabase, { original_transaction_id: originalTransactionId, product_id: appleState.productId, outcome: 'revalidate_error', detail: `billing_retry update failed: ${error.message}` });
      // DB write failed but Apple confirmed billing_retry — still return it so the client blocks.
    } else {
      await logRevalidate(supabase, { original_transaction_id: originalTransactionId, product_id: appleState.productId, outcome: 'revalidate_billing_retry', new_status: 'billing_retry', expires_at: expiresAt });
    }
    return new Response(JSON.stringify({ revalidated: true, status: 'billing_retry', expiresAt }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  if (newStatus === 'expired') {
    // Apple confirms expired — persist the authoritative state (removes the
    // contradictory active+past-expiry state) and let the client block.
    const { error } = await supabase.from('subscriptions').update({
      status: 'expired', expires_at: expiresAt, updated_at: new Date().toISOString(),
    }).eq('user_id', user.id);
    if (error) {
      // Even if the persist failed, Apple confirmed expired — the block is
      // authoritative. Log the write failure but still return expired.
      await logRevalidate(supabase, { original_transaction_id: originalTransactionId, product_id: appleState.productId, outcome: 'revalidate_error', detail: `expired update failed: ${error.message}` });
    } else {
      await logRevalidate(supabase, { original_transaction_id: originalTransactionId, product_id: appleState.productId, outcome: 'revalidate_expired', new_status: 'expired', expires_at: expiresAt });
    }
    return new Response(JSON.stringify({ revalidated: true, status: 'expired', expiresAt }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  // Apple returned a status we don't map — unverifiable, do not block.
  await logRevalidate(supabase, { original_transaction_id: originalTransactionId, product_id: appleState.productId, outcome: 'revalidate_error', detail: `unmapped Apple status ${appleState.status}` });
  return new Response(JSON.stringify({ revalidated: false, reason: 'unverifiable', detail: `unmapped_status_${appleState.status}` }), {
    status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
});
