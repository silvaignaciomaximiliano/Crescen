import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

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
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
    const token = authHeader.replace('Bearer ', '');

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Get subscription — check both B2C and nutri tables
    const { data: sub } = await supabase
      .from('subscriptions')
      .select('mp_preapproval_id, expires_at')
      .eq('user_id', user.id)
      .maybeSingle();

    // Check if this is a nutri trying to cancel their nutri subscription
    const { data: nutriProfile } = await supabase.from('profiles').select('is_nutri').eq('id', user.id).single();
    const isNutri = nutriProfile?.is_nutri === true;

    let nutriSub: any = null;
    if (isNutri) {
      const { data } = await supabase
        .from('nutri_subscriptions')
        .select('mp_preapproval_id, expires_at')
        .eq('nutri_id', user.id)
        .in('status', ['active', 'trial'])
        .maybeSingle();
      nutriSub = data;
    }

    // Determine which subscription to cancel
    const targetSub = isNutri ? (nutriSub || sub) : sub;
    const mpPreapprovalId = targetSub?.mp_preapproval_id;

    if (!targetSub) {
      return new Response(JSON.stringify({ error: 'No hay suscripción activa' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Cancel in MercadoPago (only if there's a preapproval ID — trials don't have one)
    if (mpPreapprovalId) {
      const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${mpPreapprovalId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
        },
        body: JSON.stringify({ status: 'cancelled' }),
      });

      if (!mpRes.ok) {
        const err = await mpRes.text();
        console.error('MP cancel error:', err);
        // Continue anyway — update local DB even if MP fails
      }
    }

    // Update local DB
    if (isNutri && nutriSub) {
      await supabase.from('nutri_subscriptions').update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      }).eq('nutri_id', user.id).in('status', ['active', 'trial']);
    }

    if (sub) {
      await supabase.from('subscriptions').update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      }).eq('user_id', user.id);
    }

    // ─── If this is a nutri cancelling, unlink all patients ───
    if (isNutri) {
      // Get all active patients for this nutri
      const { data: activePatients } = await supabase
        .from('nutri_patients')
        .select('id, patient_id')
        .eq('nutri_id', user.id)
        .eq('status', 'active')
        .not('patient_id', 'is', null);

      if (activePatients && activePatients.length > 0) {
        const patientIds = activePatients.map(p => p.patient_id);
        const relIds = activePatients.map(p => p.id);

        // Mark all relationships as removed
        await supabase.from('nutri_patients')
          .update({ status: 'removed', updated_at: new Date().toISOString() })
          .in('id', relIds);

        // For each patient: expire nutri sub, give trial or reactivate MP
        for (const patientId of patientIds) {
          // Expire nutri-sourced subscription
          await supabase.from('subscriptions')
            .update({ status: 'expired', expires_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq('user_id', patientId)
            .eq('source', 'nutri');

          // Check if they had a paused personal sub
          const { data: pausedSub } = await supabase
            .from('subscriptions')
            .select('mp_preapproval_id')
            .eq('user_id', patientId)
            .eq('source', 'paused_for_nutri')
            .maybeSingle();

          if (pausedSub && pausedSub.mp_preapproval_id) {
            // Reactivate MercadoPago
            try {
              await fetch(`https://api.mercadopago.com/preapproval/${pausedSub.mp_preapproval_id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
                body: JSON.stringify({ status: 'authorized' }),
              });
            } catch (e) { console.error('Error reactivating MP for patient:', patientId, e); }

            const expires = new Date();
            expires.setDate(expires.getDate() + 30);
            await supabase.from('subscriptions').update({
              status: 'active', source: null, expires_at: expires.toISOString(), updated_at: new Date().toISOString(),
            }).eq('user_id', patientId).eq('source', 'paused_for_nutri');
          } else {
            // No paused sub → grant 7-day trial
            const trialExpires = new Date();
            trialExpires.setDate(trialExpires.getDate() + 7);
            await supabase.from('subscriptions').upsert({
              user_id: patientId,
              plan: 'pro',
              status: 'trial',
              source: 'nutri_cancelled',
              started_at: new Date().toISOString(),
              expires_at: trialExpires.toISOString(),
              updated_at: new Date().toISOString(),
            }, { onConflict: 'user_id' });
          }

          // Mark the patient's profile with a desvinculacion flag for the app to show a message
          await supabase.from('profiles').update({
            nutri_unlinked_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }).eq('id', patientId);
        }
      }
    }

    return new Response(JSON.stringify({ ok: true, expires_at: targetSub.expires_at }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Cancel error:', e);
    return new Response(JSON.stringify({ error: 'Error al cancelar' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
