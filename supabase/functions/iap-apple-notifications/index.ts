import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';
import { getSubscriptionStatus } from '../_shared/appleServerApi.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
// REQUIRED — no fallback. A missing bundle ID must fail loudly, not silently
// degrade to a hardcode (that silent degradation is what caused the renewal bug).
const APPLE_BUNDLE_ID = Deno.env.get('APPLE_BUNDLE_ID') ?? '';

// App Store Server API credentials. The notification is only a trigger; the
// status/expiry we persist come from an authenticated query to Apple, not from
// the (unverified) JWS payload. This closes the signature-forgery vector.
const APPLE_ISSUER_ID = Deno.env.get('APPLE_ISSUER_ID') ?? '';
const APPLE_KEY_ID = Deno.env.get('APPLE_KEY_ID') ?? '';
const APPLE_PRIVATE_KEY = Deno.env.get('APPLE_PRIVATE_KEY') ?? '';

// Apple subscription status codes → our status
// 1=active, 2=expired, 3=billing retry, 4=grace period, 5=revoked
function mapAppleStatus(appleStatus: number | null): string | null {
  switch (appleStatus) {
    case 1: return 'active';
    case 4: return 'active';   // grace period — still has access
    case 3: return 'active';   // billing retry — keep access during retry window
    case 2: return 'expired';
    case 5: return 'expired';  // revoked
    default: return null;
  }
}

// Map product IDs to plan info
const PRODUCT_MAP: Record<string, { role: string; plan: string; max_patients?: number }> = {
  crescen_pro_monthly: { role: 'user', plan: 'pro' },
  crescen_pro_coach_monthly: { role: 'user', plan: 'coach' },
  crescen_nutri_starter_monthly: { role: 'nutritionist', plan: 'starter', max_patients: 5 },
  crescen_nutri_growth_monthly: { role: 'nutritionist', plan: 'growth', max_patients: 15 },
  crescen_nutri_pro_monthly: { role: 'nutritionist', plan: 'pro', max_patients: 40 },
};

/**
 * Decode Apple's signed JWS payload (V2 notifications).
 * NOTE: Full JWS signature verification requires fetching Apple's public keys
 * from https://appleid.apple.com/auth/keys and validating the x5c cert chain.
 * For now we decode + validate basic structure. For production hardening,
 * implement full JWKS verification.
 */
/**
 * Pure decoder — decodes base64url and validates JWS structure only.
 * Does NOT check bundle ID (that's a separate, caller-level concern so the
 * two distinct failure causes — malformed JWS vs. wrong bundle — never get
 * collapsed into one ambiguous outcome). Returns null only for structural JWS
 * problems.
 */
function decodeJWSPayload(signedPayload: string): any {
  try {
    const parts = signedPayload.split('.');
    if (parts.length !== 3) return null;

    // Decode header to verify it looks like an Apple JWT
    const header = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
    if (header.alg !== 'ES256' || !header.x5c || !Array.isArray(header.x5c)) {
      console.error('Invalid JWS header — not from Apple');
      return null;
    }

    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return null;
  }
}

/**
 * Response criterion:
 * - 200 for processed OK and for deterministic rejections (bundle mismatch,
 *   bad JWS, unknown product/type, user not found) — Apple retrying won't help.
 * - 5xx ONLY for transient failures (DB down, unexpected exception) — Apple
 *   should retry those, and a retry may succeed.
 *
 * Every outcome is written to iap_notification_log (successes included) so we
 * can confirm renewals arrive, not just discover failures.
 */

type Outcome =
  | 'processed'         // 200 — update applied
  | 'ignored_type'      // 200 — notification type not actionable
  | 'rejected_jws'      // 200 — malformed/undecodable JWS (structural)
  | 'rejected_bundle'   // 200 — valid JWS but bundle ID is another app's
  | 'rejected_product'  // 200 — unknown productId
  | 'apple_not_found'   // 200 — Apple Server API has no such transaction (fake/forged id)
  | 'user_not_found'    // 200 — no matching subscription row
  | 'env_mismatch'      // 200 — fila existe por id pero apple_environment no calza; NO tocada (sandbox↔prod)
  | 'config_error'      // 500 — server misconfiguration (missing env)
  | 'transient_error';  // 500 — DB/unexpected failure or Apple API transport error

/**
 * Writes one row to iap_notification_log. Returns true on success, false if the
 * write failed. The caller decides what to do with a false — we do NOT swallow
 * the failure silently (that silent-failure pattern is what hid the original bug).
 *
 * A failure is surfaced two ways: console.error for the edge logs, and the
 * boolean return so the handler can respond 5xx and let Apple retry — we would
 * rather reprocess a notification than lose the only record that it arrived.
 */
async function logNotification(
  supabase: any,
  fields: {
    notification_type?: string | null;
    subtype?: string | null;
    original_transaction_id?: string | null;
    product_id?: string | null;
    environment?: string | null;
    outcome: Outcome;
    new_status?: string | null;
    expires_at?: string | null;
    detail?: string | null;
  }
): Promise<boolean> {
  const { error } = await supabase.from('iap_notification_log').insert({
    notification_type: fields.notification_type ?? null,
    subtype: fields.subtype ?? null,
    original_transaction_id: fields.original_transaction_id ?? null,
    product_id: fields.product_id ?? null,
    environment: fields.environment ?? null,
    outcome: fields.outcome,
    new_status: fields.new_status ?? null,
    expires_at: fields.expires_at ?? null,
    detail: fields.detail ?? null,
  });
  if (error) {
    console.error('iap_notification_log insert failed:', error.message, '| intended outcome:', fields.outcome);
    return false;
  }
  return true;
}

serve(async (req) => {
  // Apple sends POST with JSON body
  if (req.method !== 'POST') {
    return new Response('method not allowed', { status: 405 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  // respond() logs the outcome and returns the HTTP response. If the log write
  // fails, a deterministic (200) outcome is escalated to 500 so Apple retries —
  // we never silently drop the only record that a notification arrived.
  // Genuine 5xx outcomes (config/transient) stay 5xx regardless.
  const respond = async (
    intendedStatus: 200 | 500,
    bodyText: string,
    fields: Parameters<typeof logNotification>[1],
  ): Promise<Response> => {
    const logged = await logNotification(supabase, fields);
    if (!logged && intendedStatus === 200) {
      // Could not record a would-be-200 outcome → make Apple retry.
      return new Response('log write failed', { status: 500 });
    }
    return new Response(bodyText, { status: intendedStatus });
  };

  // Config guard: all required env is present. Fail loudly (500) instead of
  // silently degrading — a missing config is exactly what caused the original bug.
  const missingEnv = [
    !APPLE_BUNDLE_ID && 'APPLE_BUNDLE_ID',
    !APPLE_ISSUER_ID && 'APPLE_ISSUER_ID',
    !APPLE_KEY_ID && 'APPLE_KEY_ID',
    !APPLE_PRIVATE_KEY && 'APPLE_PRIVATE_KEY',
  ].filter(Boolean);
  if (missingEnv.length > 0) {
    console.error('Missing env:', missingEnv.join(', '));
    return respond(500, 'server misconfigured', { outcome: 'config_error', detail: `missing env: ${missingEnv.join(', ')}` });
  }

  try {
    const body = await req.json();

    const signedPayload = body.signedPayload;
    if (!signedPayload) {
      return respond(200, 'ok', { outcome: 'rejected_jws', detail: 'no signedPayload in request body' });
    }

    const notification = decodeJWSPayload(signedPayload);
    if (!notification) {
      // Structural JWS failure only — bundle is checked separately below.
      return respond(200, 'ok', { outcome: 'rejected_jws', detail: 'signedPayload malformed or not a valid Apple JWS' });
    }

    const { notificationType, subtype, data } = notification;
    const environment = data?.environment ?? null;

    // Bundle check — distinct outcome from JWS failure. The received bundle goes
    // in detail so a single query answers "was it a bundle mismatch, and against what".
    const receivedBundle = data?.bundleId ?? null;
    if (receivedBundle && receivedBundle !== APPLE_BUNDLE_ID) {
      return respond(200, 'ok', {
        notification_type: notificationType, subtype, environment,
        outcome: 'rejected_bundle',
        detail: `bundle mismatch: received "${receivedBundle}", expected "${APPLE_BUNDLE_ID}"`,
      });
    }

    const signedTransactionInfo = data?.signedTransactionInfo;
    let transactionInfo: any = null;
    if (signedTransactionInfo) {
      transactionInfo = decodeJWSPayload(signedTransactionInfo);
    }

    if (!transactionInfo) {
      return respond(200, 'ok', {
        notification_type: notificationType, subtype, environment,
        outcome: 'rejected_jws', detail: 'signedTransactionInfo malformed or not a valid Apple JWS',
      });
    }

    const { originalTransactionId, productId, expiresDate } = transactionInfo;

    const planInfo = PRODUCT_MAP[productId];
    if (!planInfo) {
      return respond(200, 'ok', {
        notification_type: notificationType, subtype, environment,
        original_transaction_id: originalTransactionId, product_id: productId,
        outcome: 'rejected_product', detail: `unknown product ${productId}`,
      });
    }

    // ─── The notification is only a trigger. The status/expiry we persist come
    // from an authenticated query to the App Store Server API, NOT from the
    // (unverified) JWS payload. A forged notification with a fake transaction id
    // gets a 404 from Apple and writes nothing. ───────────────────────────────
    const appleState = await getSubscriptionStatus(originalTransactionId, {
      issuerId: APPLE_ISSUER_ID, keyId: APPLE_KEY_ID, privateKeyPem: APPLE_PRIVATE_KEY, bundleId: APPLE_BUNDLE_ID,
    });
    // getSubscriptionStatus throws on transport/auth errors → caught below → 5xx.

    if (!appleState.found) {
      // Apple has no such transaction. Deterministic (forged/unknown id) — 200.
      return respond(200, 'ok', {
        notification_type: notificationType, subtype, environment,
        original_transaction_id: originalTransactionId, product_id: productId,
        outcome: 'apple_not_found',
        detail: 'App Store Server API returned no transaction for this id',
      });
    }

    // Special case: cancellation is a renewal-intent change, not an expiry.
    // Apple keeps status active until the period ends; we mark 'cancelled' but
    // keep the real expiry from Apple so access continues until then.
    let newStatus = mapAppleStatus(appleState.status);
    if (notificationType === 'DID_CHANGE_RENEWAL_STATUS' && subtype === 'AUTO_RENEW_DISABLED') {
      newStatus = 'cancelled';
    }
    if (!newStatus) {
      // Apple returned a status we don't map — record and skip (deterministic).
      return respond(200, 'ok', {
        notification_type: notificationType, subtype, environment,
        original_transaction_id: originalTransactionId, product_id: productId,
        outcome: 'ignored_type', detail: `unmapped Apple status ${appleState.status}`,
      });
    }

    const expiresAt = appleState.expiresDate ? new Date(appleState.expiresDate).toISOString() : null;

    // Apply the update. Any throw here is transient (DB) → 5xx so Apple retries.
    let matched = false;
    let envMismatch = false; // fila existe por id pero el entorno NO calza → NO tocar, reportar
    if (planInfo.role === 'user') {
      // Filtrar por (originalTransactionId + environment). Sandbox y producción pueden reusar el
      // mismo originalTransactionId (universos separados de Apple), así que buscar solo por id
      // permitiría que una notificación de sandbox pisara una fila de producción. El entorno de la
      // notificación es la segunda clave. NO se trata NULL como comodín: el CHECK es exacto.
      const { data: existingSub } = await supabase
        .from('subscriptions')
        .select('user_id, payment_channel')
        .eq('apple_original_transaction_id', originalTransactionId)
        .eq('apple_environment', environment)
        .maybeSingle();
      if (existingSub) {
        // Guarda: solo escribir si la fila SIGUE siendo de Apple. Si ya es de MercadoPago, es una
        // fila MEZCLADA (cambio de canal con apple_original_transaction_id stale) → NO tocarla
        // (pisaría la sub MP que el usuario paga) y reportar para verla, no corregir en silencio.
        // Con el fix de webhook-mp (limpia el id) esto ya no debería ocurrir; protege filas viejas.
        if (existingSub.payment_channel && existingSub.payment_channel !== 'apple_iap') {
          console.error(`[iap-apple-notifications] FILA MEZCLADA: notificación de Apple para original_transaction_id=${originalTransactionId} pero payment_channel='${existingSub.payment_channel}' (user_id=${existingSub.user_id}). NO se toca (evita pisar la sub MP). Revisar por qué quedó el apple id stale.`);
          matched = true; // reconocida, pero deliberadamente NO tocada
        } else {
          matched = true;
          const { error } = await supabase.from('subscriptions').update({
            status: newStatus, expires_at: expiresAt, updated_at: new Date().toISOString(),
          }).eq('apple_original_transaction_id', originalTransactionId)
            .eq('apple_environment', environment);
          if (error) throw new Error(`subscriptions update failed: ${error.message}`);
        }
      } else {
        // No hubo match por (id + environment). Antes de declararla desconocida, ver si existe una
        // fila con el MISMO id pero OTRO entorno (o NULL). Si existe, NO es una transacción
        // desconocida: es un DESAJUSTE DE ENTORNO — exactamente el caso peligroso que este filtro
        // previene (una notif de sandbox para una fila de producción, o viceversa, o una fila vieja
        // sin environment). NO se toca la fila, pero NO se descarta en silencio: se reporta.
        const { data: byIdOnly } = await supabase
          .from('subscriptions')
          .select('user_id, payment_channel, apple_environment')
          .eq('apple_original_transaction_id', originalTransactionId)
          .maybeSingle();
        if (byIdOnly) {
          envMismatch = true;
          console.error(`[iap-apple-notifications] DESAJUSTE DE ENTORNO: notificación de Apple environment='${environment}' para original_transaction_id=${originalTransactionId}, pero la fila existente tiene apple_environment='${byIdOnly.apple_environment}' (user_id=${byIdOnly.user_id}, payment_channel='${byIdOnly.payment_channel}'). NO se toca (evita que sandbox pise producción o al revés). Revisar por qué el entorno no calza.`);
        }
      }
    } else {
      const { data: existingSub } = await supabase
        .from('nutri_subscriptions')
        .select('nutri_id')
        .eq('mp_preapproval_id', `apple_${originalTransactionId}`)
        .maybeSingle();
      if (existingSub) {
        matched = true;
        const { error } = await supabase.from('nutri_subscriptions').update({
          status: newStatus, expires_at: expiresAt, updated_at: new Date().toISOString(),
        }).eq('mp_preapproval_id', `apple_${originalTransactionId}`);
        if (error) throw new Error(`nutri_subscriptions update failed: ${error.message}`);
      }
    }

    if (!matched) {
      if (envMismatch) {
        // Existe fila por id pero el entorno no calza. Determinístico (reintentar no cambia el
        // entorno) → 200, pero con outcome PROPIO y ya logueado con console.error arriba, para
        // poder distinguirlo de una transacción genuinamente desconocida y NO perderlo de vista.
        return respond(200, 'ok', {
          notification_type: notificationType, subtype, environment,
          original_transaction_id: originalTransactionId, product_id: productId,
          new_status: newStatus, expires_at: expiresAt,
          outcome: 'env_mismatch', detail: `row exists for id but apple_environment != '${environment}' — not touched`,
        });
      }
      // No row for this transaction. Deterministic — retrying won't create the user.
      return respond(200, 'ok', {
        notification_type: notificationType, subtype, environment,
        original_transaction_id: originalTransactionId, product_id: productId,
        new_status: newStatus, expires_at: expiresAt,
        outcome: 'user_not_found', detail: 'no subscription row for originalTransactionId',
      });
    }

    // Update already applied. If the log write fails, respond() escalates to 500
    // and Apple retries — the update is idempotent (same status/expires_at), so
    // reprocessing is safe and we recover the missing log row.
    return respond(200, 'ok', {
      notification_type: notificationType, subtype, environment,
      original_transaction_id: originalTransactionId, product_id: productId,
      new_status: newStatus, expires_at: expiresAt, outcome: 'processed',
    });
  } catch (e) {
    // Transient: DB failure or unexpected exception. Return 5xx so Apple retries.
    console.error('iap-apple-notifications transient error:', e);
    // Best-effort log; if this write also fails, logNotification logs to console.
    await logNotification(supabase, {
      outcome: 'transient_error',
      detail: e instanceof Error ? e.message : String(e),
    });
    return new Response('internal error', { status: 500 });
  }
});
