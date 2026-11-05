import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';
import { PLANS } from '../_shared/plans.ts';
import { getSubscriptionStatus } from '../_shared/appleServerApi.ts';

const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';
const SUPABASE_URL    = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_URL         = Deno.env.get('APP_URL') ?? 'https://crescen.app/app';

// App Store Server API creds — para verificar si el usuario tiene un plan Apple VIGENTE
// (aunque esté cancelado, corriendo hasta fin de período) antes de dejar pagar por MP.
// Evita el doble cobro + la corrupción de la fila (guarda simétrica a iap-validate-receipt).
const APPLE_BUNDLE_ID   = Deno.env.get('APPLE_BUNDLE_ID') ?? '';
const APPLE_ISSUER_ID   = Deno.env.get('APPLE_ISSUER_ID') ?? '';
const APPLE_KEY_ID      = Deno.env.get('APPLE_KEY_ID') ?? '';
const APPLE_PRIVATE_KEY = Deno.env.get('APPLE_PRIVATE_KEY') ?? '';

/** Formatea ms epoch a fecha larga en español (ej. "15 de octubre de 2026"). */
function formatFechaLarga(ms: number): string {
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const d = new Date(ms);
  return `${d.getDate()} de ${meses[d.getMonth()]} de ${d.getFullYear()}`;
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

    // ─── GUARDA: no dejar pagar por MP si hay un plan Apple VIGENTE ──────────────
    // Simétrica a iap-validate-receipt (que rechaza IAP si hay MP activo). Sin esto, un
    // usuario que canceló Apple pero sigue vigente hasta fin de período paga MP en web →
    // doble cobro + la notificación EXPIRED de Apple pisa la fila y le corta el acceso.
    // La fecha autoritativa la da Apple (App Store Server API), NO el expires_at de la fila
    // (que puede estar stale). Fail-CLOSED: si Apple no responde, se traba el pago.
    {
      const { data: existingSub } = await supabase
        .from('subscriptions')
        .select('apple_original_transaction_id')
        .eq('user_id', user.id)
        .maybeSingle();

      const originalTxnId = existingSub?.apple_original_transaction_id;
      if (originalTxnId) {
        // MISCONFIG vs "Apple no responde" — dos causas distintas, trato distinto:
        //  - Faltan secrets: NO es transitorio, reintentar nunca funciona. Trabar TODOS los
        //    pagos MP por esto es peor que el caso raro que la guarda previene (usuario con
        //    Apple vigente pagando MP). Además el misconfig es visible/arreglable. → FAIL-OPEN
        //    (dejar pagar) + log de ERROR inequívoco para quien despliega (no hay Sentry en edge
        //    functions; el canal server-side son los Function Logs de Supabase).
        //  - Apple no responde con secrets OK: transitorio → fail-closed ("intenta más tarde").
        const secretsMissing = !APPLE_BUNDLE_ID || !APPLE_ISSUER_ID || !APPLE_KEY_ID || !APPLE_PRIVATE_KEY;
        if (secretsMissing) {
          console.error('[checkout] MISCONFIG: faltan secrets de Apple (APPLE_BUNDLE_ID/ISSUER_ID/KEY_ID/PRIVATE_KEY). La guarda anti-doble-cobro NO puede verificar el estado de Apple. FAIL-OPEN: se deja pasar el pago MP. Configurar los secrets en la función checkout.');
          // No hay integración de Sentry server-side en las edge functions; el console.error
          // queda en los logs de la función (Supabase Dashboard → Functions → Logs), que es el
          // canal de observabilidad server-side. Marca inequívoca de misconfig, no "intenta más tarde".
          // Cae fuera del try → sigue el flujo normal de MP (fail-open).
        } else {
        try {
          const appleStatus = await getSubscriptionStatus(originalTxnId, {
            issuerId: APPLE_ISSUER_ID, keyId: APPLE_KEY_ID, privateKeyPem: APPLE_PRIVATE_KEY, bundleId: APPLE_BUNDLE_ID,
          });
          const hasAccess = appleStatus.found && (appleStatus.status === 1 || appleStatus.status === 4);
          const notExpired = appleStatus.expiresDate != null && appleStatus.expiresDate > Date.now();
          // Billing retry (status 3) bloquea SIEMPRE, sin importar expiresDate — Apple devuelve
          // un expiresDate vencido durante el reintento, pero la suscripción sigue activa del
          // lado de Apple. El usuario debe arreglar el pago en App Store, no cambiarse a MP.
          if (appleStatus.found && appleStatus.status === 3) {
            return new Response(JSON.stringify({
              error: 'Tu suscripción de App Store tiene un problema de pago. Actualízalo en App Store.',
              code: 'apple_billing_retry',
            }), { status: 409, headers: { ...CORS, 'Content-Type': 'application/json' } });
          }
          if (hasAccess && notExpired) {
            const fecha = formatFechaLarga(appleStatus.expiresDate!);
            return new Response(JSON.stringify({
              error: `Tu plan de Apple sigue activo hasta el ${fecha}. Vas a poder suscribirte acá desde ese día.`,
              code: 'apple_active',
            }), { status: 409, headers: { ...CORS, 'Content-Type': 'application/json' } });
          }
          // found:false o expirado/revocado → no hay plan Apple vigente → seguir con MP.
        } catch (e) {
          // FAIL-CLOSED: la App Store Server API no respondió → NO sabemos si Apple está vigente.
          // Preferimos trabar el pago antes que arriesgar doble cobro + corte de acceso.
          console.error('checkout: Apple status check failed (fail-closed):', e instanceof Error ? e.message : e);
          return new Response(JSON.stringify({
            error: 'No pudimos verificar el estado de tu plan de Apple en este momento. Intenta de nuevo en unos minutos.',
            code: 'apple_unverifiable',
          }), { status: 503, headers: { ...CORS, 'Content-Type': 'application/json' } });
        }
        } // fin else (secrets presentes)
      }
    }

    // ─── GUARDA: no crear una segunda suscripción MP si ya hay un preapproval authorized ───
    // Si el cobro falló y MP está reintentando, el usuario ve el paywall (expires_at vencido)
    // y podría tocar "Suscribirse" → crearía un segundo preapproval → doble cobro. Esta guarda
    // consulta el estado real del preapproval existente antes de crear uno nuevo.
    {
      const { data: existingSub } = await supabase
        .from('subscriptions')
        .select('mp_preapproval_id, status, payment_channel')
        .eq('user_id', user.id)
        .eq('payment_channel', 'mercadopago')
        .maybeSingle();

      if (existingSub?.mp_preapproval_id) {
        try {
          const mpCheckRes = await fetch(
            `https://api.mercadopago.com/preapproval/${existingSub.mp_preapproval_id}`,
            { headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` } }
          );
          if (mpCheckRes.ok) {
            const mpCheck = await mpCheckRes.json();
            if (mpCheck.status === 'authorized') {
              // El preapproval original sigue activo — MP está reintentando el cobro.
              // No crear un segundo preapproval.
              return new Response(JSON.stringify({
                error: 'Tu suscripción de MercadoPago sigue activa y estamos intentando cobrarla. Revisa tu medio de pago en MercadoPago.',
                code: 'mp_already_authorized',
              }), { status: 409, headers: { ...CORS, 'Content-Type': 'application/json' } });
            }
          }
        } catch (e) {
          // MP no respondió — no bloquear el checkout por un error de red. El usuario puede
          // reintentar. Si el preapproval original sigue authorized, el webhook eventualmente
          // renovará la fila y el usuario recuperará el acceso sin el segundo preapproval.
          console.error('[checkout] MP preapproval check failed:', e instanceof Error ? e.message : e);
        }
      }
    }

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
