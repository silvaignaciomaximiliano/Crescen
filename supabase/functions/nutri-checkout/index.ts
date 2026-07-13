import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';
const SUPABASE_URL    = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_URL         = Deno.env.get('APP_URL') ?? 'https://crescen.app/app';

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

const NUTRI_PLANS: Record<string, { reason: string; amount: number; max_patients: number }> = {
  starter: { reason: 'Crescen Nutricionista Starter - Mensual', amount: 14990, max_patients: 5 },
  growth:  { reason: 'Crescen Nutricionista Growth - Mensual',  amount: 29990, max_patients: 15 },
  pro:     { reason: 'Crescen Nutricionista Pro - Mensual',     amount: 49990, max_patients: 40 },
};

serve(async (req) => {
  const CORS = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  try {
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    // Authenticate user
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Verify nutri role
    const { data: profile } = await supabase.from('profiles').select('is_nutri').eq('id', user.id).single();
    if (!profile || !profile.is_nutri) {
      return new Response(JSON.stringify({ error: 'No tienes permisos de nutricionista' }), {
        status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const { plan } = await req.json();

    if (!plan || !NUTRI_PLANS[plan]) {
      return new Response(JSON.stringify({ error: 'Plan inválido. Opciones: starter, growth, pro' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const planData = NUTRI_PLANS[plan];

    // Create MercadoPago preapproval with nutri_ prefix in external_reference
    const mpRes = await fetch('https://api.mercadopago.com/preapproval', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        reason: planData.reason,
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          transaction_amount: planData.amount,
          currency_id: 'CLP',
        },
        payer_email: user.email,
        back_url: `${APP_URL}?payment=success`,
        external_reference: `${user.id}|nutri_${plan}`,
        notification_url: `${SUPABASE_URL}/functions/v1/webhook-mp`,
        status: 'pending',
      }),
    });

    if (!mpRes.ok) {
      const err = await mpRes.text();
      console.error('MercadoPago nutri preapproval error:', err);
      return new Response(JSON.stringify({ error: 'Error al crear la suscripción. Intenta de nuevo.' }), {
        status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const mpData = await mpRes.json();
    const checkoutUrl = mpData.init_point;

    if (!checkoutUrl) {
      console.error('No init_point in nutri response:', JSON.stringify(mpData));
      return new Response(JSON.stringify({ error: 'No se generó URL de suscripción' }), {
        status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({
      checkout_url: checkoutUrl,
      preapproval_id: mpData.id,
    }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('nutri-checkout error:', e);
    return new Response(JSON.stringify({ error: 'Error interno. Intenta de nuevo.' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
