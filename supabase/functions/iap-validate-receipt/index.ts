import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APPLE_SHARED_SECRET = Deno.env.get('APPLE_SHARED_SECRET') ?? '';

// Apple verification endpoints
const APPLE_PRODUCTION_URL = 'https://buy.itunes.apple.com/verifyReceipt';
const APPLE_SANDBOX_URL = 'https://sandbox.itunes.apple.com/verifyReceipt';

// Map product IDs to plan info
const PRODUCT_MAP: Record<string, { role: string; plan: string; max_patients?: number }> = {
  crescen_pro_monthly: { role: 'user', plan: 'pro' },
  crescen_pro_coach_monthly: { role: 'user', plan: 'coach' },
  crescen_nutri_starter_monthly: { role: 'nutritionist', plan: 'starter', max_patients: 5 },
  crescen_nutri_growth_monthly: { role: 'nutritionist', plan: 'growth', max_patients: 15 },
  crescen_nutri_pro_monthly: { role: 'nutritionist', plan: 'pro', max_patients: 40 },
};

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

async function verifyWithApple(receipt: string, useSandbox = false): Promise<any> {
  const url = useSandbox ? APPLE_SANDBOX_URL : APPLE_PRODUCTION_URL;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      'receipt-data': receipt,
      password: APPLE_SHARED_SECRET,
      'exclude-old-transactions': true,
    }),
  });
  return await res.json();
}

serve(async (req) => {
  const CORS = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const { receipt, productId } = await req.json();
    if (!receipt) {
      return new Response(JSON.stringify({ error: 'Receipt requerido' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Verify with Apple — try production first, fallback to sandbox
    let appleResponse = await verifyWithApple(receipt, false);

    // Status 21007 means receipt is from sandbox
    if (appleResponse.status === 21007) {
      appleResponse = await verifyWithApple(receipt, true);
    }

    if (appleResponse.status !== 0) {
      console.error('Apple verification failed:', appleResponse.status);
      return new Response(JSON.stringify({ error: `Verificación Apple falló (${appleResponse.status})` }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Get the latest receipt info for the subscription
    const latestInfo = appleResponse.latest_receipt_info?.[0] || appleResponse.receipt?.in_app?.[0];
    if (!latestInfo) {
      return new Response(JSON.stringify({ error: 'No se encontró info de suscripción' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const activeProductId = latestInfo.product_id || productId;
    const planInfo = PRODUCT_MAP[activeProductId];
    if (!planInfo) {
      return new Response(JSON.stringify({ error: 'Producto no reconocido' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Check for active subscription via other channel (conflict prevention)
    if (planInfo.role === 'user') {
      const { data: existing } = await supabase
        .from('subscriptions')
        .select('payment_channel, status')
        .eq('user_id', user.id)
        .maybeSingle();
      if (existing && existing.status === 'active' && existing.payment_channel === 'mercadopago') {
        return new Response(JSON.stringify({ error: 'Ya tienes una suscripción activa vía MercadoPago. Cancélala antes de suscribirte por IAP.' }), {
          status: 409, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }
    } else {
      const { data: existing } = await supabase
        .from('nutri_subscriptions')
        .select('mp_preapproval_id, status')
        .eq('nutri_id', user.id)
        .maybeSingle();
      if (existing && existing.status === 'active' && existing.mp_preapproval_id && !existing.mp_preapproval_id.startsWith('apple_')) {
        return new Response(JSON.stringify({ error: 'Ya tienes un plan activo vía MercadoPago. Cancélalo antes de suscribirte por IAP.' }), {
          status: 409, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }
    }

    const expiresMs = parseInt(latestInfo.expires_date_ms || latestInfo.expires_date);
    const expiresAt = new Date(expiresMs).toISOString();
    const isActive = expiresMs > Date.now();
    const originalTransactionId = latestInfo.original_transaction_id;

    if (planInfo.role === 'user') {
      // Activate user subscription
      await supabase.from('subscriptions').upsert({
        user_id: user.id,
        plan: planInfo.plan,
        status: isActive ? 'active' : 'expired',
        payment_channel: 'apple_iap',
        apple_original_transaction_id: originalTransactionId,
        started_at: new Date(parseInt(latestInfo.original_purchase_date_ms)).toISOString(),
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
    } else {
      // Activate nutri subscription
      await supabase.from('nutri_subscriptions').upsert({
        nutri_id: user.id,
        plan: planInfo.plan,
        status: isActive ? 'active' : 'expired',
        max_patients: planInfo.max_patients || 5,
        amount: null,
        mp_preapproval_id: `apple_${originalTransactionId}`,
        started_at: new Date(parseInt(latestInfo.original_purchase_date_ms)).toISOString(),
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'nutri_id' });
    }

    return new Response(JSON.stringify({ ok: true, active: isActive, expires_at: expiresAt }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('iap-validate-receipt error:', e);
    return new Response(JSON.stringify({ error: 'Error interno' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
