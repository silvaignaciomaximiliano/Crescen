import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APPLE_SHARED_SECRET = Deno.env.get('APPLE_SHARED_SECRET') ?? '';

const APPLE_PRODUCTION_URL = 'https://buy.itunes.apple.com/verifyReceipt';
const APPLE_SANDBOX_URL = 'https://sandbox.itunes.apple.com/verifyReceipt';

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

// Decode StoreKit 2 JWS payload (JWT second part)
function decodeJWSPayload(jws: string): any {
  try {
    const parts = jws.split('.');
    if (parts.length !== 3) return null;
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(payload);
    return JSON.parse(decoded);
  } catch {
    return null;
  }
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

// Activate plan — always writes 'active' status when called from JWS mode
async function activatePlan(supabase: any, userId: string, productId: string, originalTransactionId: string, expiresAt: string, startedAt: string, appleEnvironment: string | null) {
  const planInfo = PRODUCT_MAP[productId];
  if (!planInfo) return { error: 'Producto no reconocido' };

  if (planInfo.role === 'user') {
    const { data: existing } = await supabase
      .from('subscriptions')
      .select('payment_channel, status')
      .eq('user_id', userId)
      .maybeSingle();
    if (existing && existing.status === 'active' && existing.payment_channel === 'mercadopago') {
      return { error: 'Ya tienes una suscripción activa vía MercadoPago. Cancélala antes de suscribirte por IAP.' };
    }

    await supabase.from('subscriptions').upsert({
      user_id: userId,
      plan: planInfo.plan,
      status: 'active',
      payment_channel: 'apple_iap',
      apple_original_transaction_id: originalTransactionId,
      // Entorno del recibo (Production/Sandbox). Permite que iap-apple-notifications filtre por
      // entorno y una notificación de sandbox NO pueda tocar una fila de producción con el mismo
      // originalTransactionId (sandbox y prod son universos separados que pueden reusar el id).
      apple_environment: appleEnvironment,
      started_at: startedAt,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });
  } else {
    const { data: existing } = await supabase
      .from('nutri_subscriptions')
      .select('mp_preapproval_id, status')
      .eq('nutri_id', userId)
      .maybeSingle();
    if (existing && existing.status === 'active' && existing.mp_preapproval_id && !existing.mp_preapproval_id.startsWith('apple_')) {
      return { error: 'Ya tienes un plan activo vía MercadoPago. Cancélalo antes de suscribirte por IAP.' };
    }

    await supabase.from('nutri_subscriptions').upsert({
      nutri_id: userId,
      plan: planInfo.plan,
      status: 'active',
      max_patients: planInfo.max_patients || 5,
      amount: null,
      mp_preapproval_id: `apple_${originalTransactionId}`,
      started_at: startedAt,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'nutri_id' });
  }

  return { ok: true, active: true, expires_at: expiresAt };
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

    const body = await req.json();
    const { receipt, productId, jws } = body;

    // ═══ MODE 1: StoreKit 2 JWS ═══
    if (jws && productId) {
      const payload = decodeJWSPayload(jws);
      if (!payload) {
        return new Response(JSON.stringify({ error: 'JWS inválido' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const jwsProductId = payload.productId || payload.productID || productId;
      const originalTransactionId = payload.originalTransactionId || payload.transactionId || 'unknown';
      const expiresDate = payload.expiresDate || payload.expirationDate;
      const purchaseDate = payload.purchaseDate || payload.originalPurchaseDate;
      // StoreKit 2 JWS trae `environment`: 'Production' | 'Sandbox'. Normalizamos a esos dos
      // valores exactos (el CHECK de la columna solo acepta esos); cualquier otra cosa → null.
      const rawEnv = payload.environment;
      const appleEnvironment: string | null =
        rawEnv === 'Production' || rawEnv === 'Sandbox' ? rawEnv : null;

      let expiresAt: string;
      if (expiresDate) {
        const parsedExpires = new Date(typeof expiresDate === 'number' ? expiresDate : parseInt(expiresDate));
        // If expires is in the past (sandbox/epoch mismatch), set to 30 days from now
        if (parsedExpires.getTime() <= Date.now()) {
          expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
        } else {
          expiresAt = parsedExpires.toISOString();
        }
      } else {
        expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
      }

      const startedAt = purchaseDate
        ? new Date(typeof purchaseDate === 'number' ? purchaseDate : parseInt(purchaseDate)).toISOString()
        : new Date().toISOString();

      const result = await activatePlan(supabase, user.id, jwsProductId, originalTransactionId, expiresAt, startedAt, appleEnvironment);

      return new Response(JSON.stringify(result), {
        status: result.error ? 409 : 200,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ═══ MODE 2: Legacy App Receipt ═══
    if (!receipt) {
      return new Response(JSON.stringify({ error: 'Receipt o JWS requerido' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    let appleResponse = await verifyWithApple(receipt, false);
    if (appleResponse.status === 21007) {
      appleResponse = await verifyWithApple(receipt, true);
    }

    if (appleResponse.status !== 0) {
      return new Response(JSON.stringify({ error: `Verificación Apple falló (${appleResponse.status})` }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const latestInfo = appleResponse.latest_receipt_info?.[0] || appleResponse.receipt?.in_app?.[0];
    if (!latestInfo) {
      return new Response(JSON.stringify({ error: 'No se encontró info de suscripción' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const activeProductId = latestInfo.product_id || productId;
    const originalTransactionId = latestInfo.original_transaction_id;
    const expiresMs = parseInt(latestInfo.expires_date_ms || latestInfo.expires_date);
    const expiresAt = new Date(expiresMs).toISOString();
    const startedAt = new Date(parseInt(latestInfo.original_purchase_date_ms)).toISOString();
    // Legacy verifyReceipt: la respuesta trae "environment" ('Production'|'Sandbox'). El fallback
    // 21007 (:sandbox) implica Sandbox; igual normalizamos contra el campo declarado por Apple.
    const legacyEnv = appleResponse.environment;
    const appleEnvironment: string | null =
      legacyEnv === 'Production' || legacyEnv === 'Sandbox' ? legacyEnv : null;

    const result = await activatePlan(supabase, user.id, activeProductId, originalTransactionId, expiresAt, startedAt, appleEnvironment);

    return new Response(JSON.stringify(result), {
      status: result.error ? 409 : 200,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('iap-validate-receipt error:', e);
    return new Response(JSON.stringify({ error: 'Error interno' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
