/**
 * Edge function: delete-account
 *
 * Two-phase deletion:
 * PHASE 1: Cancel external subscriptions (MercadoPago). Abort if this fails.
 * PHASE 2: admin.deleteUser — cascades all data via FK ON DELETE CASCADE.
 *          payments/feedback are anonimized (SET NULL) by the FK constraint.
 *          If this fails, return explicit error. NEVER ok:true on failure.
 *
 * No manual table deletes needed — CASCADE handles:
 * profiles, food_logs, food_favorites, body_composition, daily_energy_summaries,
 * wearable_daily_metrics, user_wearable_connections, user_foods, app_events,
 * ai_estimates_cache, subscriptions, nutri_patients, nutri_subscriptions.
 *
 * SET NULL (anonimized, records preserved):
 * payments, feedback, telemetry_config.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';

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

Deno.serve(async (req) => {
  const CORS = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // Verify user identity from their access token
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const uid = user.id;
    const email = user.email ?? '';
    console.log(`[delete-account] START: uid=${uid}, email=${email}`);

    // ═══ PHASE 1: Cancel external subscriptions (reversible — abort on failure) ═══

    const { data: sub } = await supabase
      .from('subscriptions')
      .select('mp_preapproval_id')
      .eq('user_id', uid)
      .maybeSingle();

    if (sub?.mp_preapproval_id && MP_ACCESS_TOKEN) {
      console.log(`[delete-account] Cancelling MP subscription: ${sub.mp_preapproval_id}`);
      const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${sub.mp_preapproval_id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
        },
        body: JSON.stringify({ status: 'cancelled' }),
      });
      if (!mpRes.ok) {
        const mpBody = await mpRes.text().catch(() => '');
        console.error(`[delete-account] MP cancellation failed: ${mpRes.status} ${mpBody}`);
        return new Response(JSON.stringify({ error: 'No pudimos cancelar tu suscripción. Intentá de nuevo.' }), {
          status: 502, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }
      console.log(`[delete-account] MP subscription cancelled`);
    }

    // ═══ PHASE 2: Delete user from auth.users (cascades all data) ═══
    // FK CASCADE removes: profiles, food_logs, food_favorites, body_composition,
    // daily_energy_summaries, wearable_daily_metrics, user_wearable_connections,
    // user_foods, app_events, ai_estimates_cache, subscriptions,
    // nutri_patients, nutri_subscriptions.
    // FK SET NULL anonimizes: payments, feedback, telemetry_config.

    console.log(`[delete-account] Calling admin.deleteUser(${uid})`);
    const { error: deleteError } = await supabase.auth.admin.deleteUser(uid);

    if (deleteError) {
      console.error(`[delete-account] FAILED admin.deleteUser: ${deleteError.message}`, deleteError);
      return new Response(JSON.stringify({
        error: 'No pudimos eliminar tu cuenta. Intentá de nuevo.',
        code: 'AUTH_DELETE_FAILED',
        detail: deleteError.message,
      }), {
        status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    console.log(`[delete-account] SUCCESS: uid=${uid}, email=${email}`);
    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('[delete-account] Unhandled exception:', e);
    return new Response(JSON.stringify({ error: 'Error al eliminar la cuenta. Intentá de nuevo.' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
