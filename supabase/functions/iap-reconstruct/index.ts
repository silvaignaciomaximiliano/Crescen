// ============================================================
// iap-reconstruct — support tool. Refreshes Apple IAP subscription rows against
// the App Store Server API and reports the diff.
//
// SECURITY (this endpoint WRITES subscriptions — it must not be public):
//   1. Deploy WITHOUT --no-verify-jwt, so the platform gateway rejects any call
//      lacking a valid Supabase JWT before it reaches this code.
//   2. On top of that, require a shared admin secret (ADMIN_TOOL_SECRET) in the
//      body. verify_jwt only proves "some valid token" — not "an admin". Since
//      the app has no admin role, the shared secret is the authorization gate.
//      Both layers must pass.
//
// BEHAVIOR:
//   - Dry-run by default. Writes ONLY when body has {"apply": true}.
//   - Returns the per-row diff: current DB state vs. what Apple reports.
//   - Logs every query to iap_notification_log (outcome 'reconstruct_*').
// ============================================================

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';
import { getSubscriptionStatus } from '../_shared/appleServerApi.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ADMIN_TOOL_SECRET = Deno.env.get('ADMIN_TOOL_SECRET') ?? '';

const creds = {
  issuerId: Deno.env.get('APPLE_ISSUER_ID') ?? '',
  keyId: Deno.env.get('APPLE_KEY_ID') ?? '',
  privateKeyPem: Deno.env.get('APPLE_PRIVATE_KEY') ?? '',
  bundleId: Deno.env.get('APPLE_BUNDLE_ID') ?? '',
};

// Apple subscription status codes → our status
function mapAppleStatus(appleStatus: number | null): string | null {
  switch (appleStatus) {
    case 1: return 'active';
    case 4: return 'active';   // grace period
    case 3: return 'active';   // billing retry
    case 2: return 'expired';
    case 5: return 'expired';  // revoked
    default: return null;
  }
}

async function logReconstruct(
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
      notification_type: 'RECONSTRUCT',
      original_transaction_id: fields.original_transaction_id ?? null,
      product_id: fields.product_id ?? null,
      outcome: fields.outcome,
      new_status: fields.new_status ?? null,
      expires_at: fields.expires_at ?? null,
      detail: fields.detail ?? null,
    });
  } catch (e) {
    console.error('reconstruct log insert failed:', e);
  }
}

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method not allowed' }), {
      status: 405, headers: { 'Content-Type': 'application/json' },
    });
  }

  // Config guard — fail loudly on missing env.
  const missingEnv = [
    !SUPABASE_URL && 'SUPABASE_URL',
    !SUPABASE_KEY && 'SUPABASE_SERVICE_ROLE_KEY',
    !ADMIN_TOOL_SECRET && 'ADMIN_TOOL_SECRET',
    !creds.issuerId && 'APPLE_ISSUER_ID',
    !creds.keyId && 'APPLE_KEY_ID',
    !creds.privateKeyPem && 'APPLE_PRIVATE_KEY',
    !creds.bundleId && 'APPLE_BUNDLE_ID',
  ].filter(Boolean);
  if (missingEnv.length > 0) {
    console.error('Missing env:', missingEnv.join(', '));
    return new Response(JSON.stringify({ error: `server misconfigured: missing ${missingEnv.join(', ')}` }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  let body: any = {};
  try { body = await req.json(); } catch { /* empty body → dry run */ }

  // Authorization layer 2: admin secret. (Layer 1 = platform verify_jwt gate.)
  if (body.adminSecret !== ADMIN_TOOL_SECRET) {
    return new Response(JSON.stringify({ error: 'forbidden' }), {
      status: 403, headers: { 'Content-Type': 'application/json' },
    });
  }

  const apply = body.apply === true;

  const { data: rows, error } = await supabase
    .from('subscriptions')
    .select('user_id, plan, status, expires_at, apple_original_transaction_id')
    .eq('payment_channel', 'apple_iap');

  if (error) {
    return new Response(JSON.stringify({ error: `db read failed: ${error.message}` }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }

  const results: any[] = [];
  let changed = 0, unchanged = 0, notFound = 0, errored = 0;

  for (const row of rows ?? []) {
    const txnId = row.apple_original_transaction_id;
    if (!txnId) {
      results.push({ user_id: row.user_id, outcome: 'no_transaction_id' });
      errored++;
      continue;
    }

    try {
      const state = await getSubscriptionStatus(txnId, creds);

      if (!state.found) {
        results.push({
          transaction_id: txnId,
          current: { status: row.status, expires_at: row.expires_at },
          apple: 'not_found',
          action: 'none',
        });
        await logReconstruct(supabase, {
          original_transaction_id: txnId, outcome: 'reconstruct_apple_not_found',
          detail: 'Apple returned no transaction',
        });
        notFound++;
        continue;
      }

      const newStatus = mapAppleStatus(state.status);
      const newExpires = state.expiresDate ? new Date(state.expiresDate).toISOString() : null;
      const curExpires = row.expires_at ? new Date(row.expires_at).toISOString() : null;

      const statusDiff = newStatus && newStatus !== row.status;
      const expiresDiff = newExpires !== curExpires;

      if (!statusDiff && !expiresDiff) {
        results.push({
          transaction_id: txnId,
          current: { status: row.status, expires_at: curExpires },
          apple: { status: newStatus, expires_at: newExpires },
          action: 'unchanged',
        });
        await logReconstruct(supabase, {
          original_transaction_id: txnId, product_id: state.productId,
          outcome: 'reconstruct_unchanged', new_status: newStatus, expires_at: newExpires,
        });
        unchanged++;
        continue;
      }

      let action = apply ? 'written' : 'would_change';
      if (apply) {
        const { error: upErr } = await supabase.from('subscriptions').update({
          status: newStatus, expires_at: newExpires, updated_at: new Date().toISOString(),
        }).eq('apple_original_transaction_id', txnId);
        if (upErr) {
          action = 'write_failed';
          errored++;
        } else {
          changed++;
        }
      } else {
        changed++;
      }

      results.push({
        transaction_id: txnId,
        current: { status: row.status, expires_at: curExpires },
        apple: { status: newStatus, expires_at: newExpires },
        action,
      });
      await logReconstruct(supabase, {
        original_transaction_id: txnId, product_id: state.productId,
        outcome: apply ? 'reconstruct_applied' : 'reconstruct_dry_run',
        new_status: newStatus, expires_at: newExpires,
        detail: `status ${row.status}→${newStatus}, expires ${curExpires}→${newExpires}`,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({ transaction_id: txnId, outcome: 'error', detail: msg });
      await logReconstruct(supabase, {
        original_transaction_id: txnId, outcome: 'reconstruct_error', detail: msg,
      });
      errored++;
    }
  }

  return new Response(JSON.stringify({
    mode: apply ? 'apply' : 'dry_run',
    total: rows?.length ?? 0,
    summary: { changed, unchanged, notFound, errored },
    results,
  }, null, 2), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
});
