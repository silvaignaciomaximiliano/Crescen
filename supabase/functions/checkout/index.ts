import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';
import { PLANS } from '../_shared/plans.ts';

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

// Planes: suscripción mensual recurrente — ahora en ../_shared/plans.ts (fuente única
// compartida con list-plans, para que el precio mostrado == precio cobrado).

serve(async (req) => {
  const CORS = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  try {
    const authHeader = req.headers.get('authorization') ?? '';
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
    const token = authHeader.replace('Bearer ', '');

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const { plan, returnTo } = await req.json();

    if (!plan || !PLANS[plan as 'pro' | 'coach' | 'byo']) {
      return new Response(JSON.stringify({ error: 'Plan inválido' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const planData = PLANS[plan as 'pro' | 'coach' | 'byo'];

    // back_url condicional al CANAL. El DEFAULT (sin returnTo) es el comportamiento
    // VIEJO y es intencional: los canales nativos (iOS + web nativo vía
    // useSubscription.checkout) NO pasan returnTo y usan openAuthSessionAsync(url,
    // 'https://crescen.app/app'), que intercepta el retorno cuando la URL EMPIEZA con
    // ese prefijo y cierra el navegador SIN cargar /app. Por eso el default debe seguir
    // empezando con https://crescen.app/app — cambiarlo rompería el intercept de iOS/web.
    //
    // ⚠ CANAL NUEVO: si agregás un canal, HEREDA el back_url a /app por defecto. Eso solo
    // es correcto si tu canal usa openAuthSessionAsync con ese prefijo. La página web
    // /suscripcion (Android link-out) NO lo usa, así que pasa returnTo:'web-return' para
    // volver a una página estática y NO montar la SPA (que rotaría los tokens de Whoop).
    const backUrl = returnTo === 'web-return'
      ? 'https://crescen.app/suscripcion-listo'
      : `${APP_URL}?payment=success`;

    // Crear suscripción recurrente (Preapproval) en MercadoPago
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
        back_url: backUrl,
        external_reference: `${user.id}|${plan}`,
        notification_url: `${SUPABASE_URL}/functions/v1/webhook-mp`,
        status: 'pending',
      }),
    });

    if (!mpRes.ok) {
      const err = await mpRes.text();
      console.error('MercadoPago preapproval error:', err);
      return new Response(JSON.stringify({ error: `MercadoPago: ${err}` }), {
        status: 500,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const mpData = await mpRes.json();

    // init_point es la URL donde el usuario autoriza la suscripción
    const checkoutUrl = mpData.init_point;

    if (!checkoutUrl) {
      console.error('No init_point in response:', JSON.stringify(mpData));
      return new Response(JSON.stringify({ error: 'No se generó URL de suscripción' }), {
        status: 500,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({
      checkout_url: checkoutUrl,
      preapproval_id: mpData.id,
    }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('checkout error:', e);
    return new Response(JSON.stringify({ error: 'Error al crear la suscripción. Intenta de nuevo.' }), {
      status: 500,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
