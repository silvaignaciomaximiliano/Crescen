import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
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

serve(async (req) => {
  const CORS = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');

    // Use service_role client for admin operations
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    // Verify user identity
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const uid = user.id;
    const email = user.email ?? '';

    console.log(`Deleting account for user ${uid} (${email})`);

    // 1. Cancel MercadoPago subscription if exists
    const { data: sub } = await supabase
      .from('subscriptions')
      .select('mp_preapproval_id')
      .eq('user_id', uid)
      .maybeSingle();

    if (sub?.mp_preapproval_id && MP_ACCESS_TOKEN) {
      await fetch(`https://api.mercadopago.com/preapproval/${sub.mp_preapproval_id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
        },
        body: JSON.stringify({ status: 'cancelled' }),
      }).catch(() => {});
    }

    // 2. Delete all user data from tables
    await Promise.all([
      supabase.from('food_logs').delete().eq('user_id', uid),
      supabase.from('body_composition').delete().eq('user_id', uid),
      supabase.from('wearable_daily_metrics').delete().eq('user_id', uid),
      supabase.from('user_wearable_connections').delete().eq('user_id', uid),
      supabase.from('food_favorites').delete().eq('user_id', uid),
      supabase.from('ai_estimates_cache').delete().eq('user_id', uid),
      supabase.from('subscriptions').delete().eq('user_id', uid),
      supabase.from('profiles').delete().eq('id', uid),
    ]);

    // 3. Delete user from auth.users (requires service_role)
    const { error: deleteError } = await supabase.auth.admin.deleteUser(uid);
    if (deleteError) {
      console.error('Error deleting auth user:', deleteError);
      // Data already deleted, log but don't fail
    }

    console.log(`Account deleted: ${uid} (${email})`);

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Delete account error:', e);
    return new Response(JSON.stringify({ error: 'Error al eliminar la cuenta' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
