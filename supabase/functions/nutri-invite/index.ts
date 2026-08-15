import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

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

function generateCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // No I, O, 0, 1 (avoid confusion)
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

// Simple in-memory rate limiter (resets on cold start, ~30 req/min per user)
const rateLimitMap = new Map<string, { count: number; reset: number }>();
function checkRateLimit(userId: string, limit = 30): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);
  if (!entry || now > entry.reset) {
    rateLimitMap.set(userId, { count: 1, reset: now + 60000 });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count++;
  return true;
}

/**
 * Propagate nutri-defined goals to the patient's profile.
 * Called from new_control, update_goals, and edit_control.
 * Only writes fields that are explicitly provided (undefined = don't touch).
 * The patient's profile is the single source of truth for classification.
 */
async function propagateGoalsToProfile(
  supabase: any,
  patientId: string,
  goals: {
    goal?: string;
    weight?: number;
    prot_goal?: number | null;
    carb_goal?: number | null;
    prot_month_threshold?: number | null;
    carb_month_threshold?: number | null;
  }
) {
  const payload: Record<string, any> = { updated_at: new Date().toISOString() };
  if (goals.goal) payload.goal = goals.goal;
  if (goals.weight) payload.weight = goals.weight;
  if (goals.prot_goal !== undefined) payload.prot_goal = goals.prot_goal;
  if (goals.carb_goal !== undefined) payload.carb_goal = goals.carb_goal;
  if (goals.prot_month_threshold !== undefined) payload.prot_month_threshold = goals.prot_month_threshold;
  if (goals.carb_month_threshold !== undefined) payload.carb_month_threshold = goals.carb_month_threshold;
  // Only write if there's something beyond updated_at
  if (Object.keys(payload).length > 1) {
    await supabase.from('profiles').update(payload).eq('id', patientId);
  }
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

    // Rate limit: 30 requests/min per user
    if (!checkRateLimit(user.id)) {
      return new Response(JSON.stringify({ error: 'Demasiadas solicitudes. Espera un momento.' }), {
        status: 429, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const { action } = body;

    // ─── START TRIAL (nutri activates 14-day trial, server-controlled) ───
    if (action === 'start_trial') {
      const { data: profile } = await supabase.from('profiles').select('is_nutri').eq('id', user.id).single();
      if (!profile || !profile.is_nutri) {
        return new Response(JSON.stringify({ error: 'No tienes permisos de nutricionista' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Check if already has a subscription (prevent double trial)
      const { data: existing } = await supabase.from('nutri_subscriptions').select('id, status').eq('nutri_id', user.id).maybeSingle();
      if (existing) {
        return new Response(JSON.stringify({ error: 'Ya tienes una suscripción o trial activo' }), {
          status: 409, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const expires = new Date();
      expires.setDate(expires.getDate() + 14);

      const { error } = await supabase.from('nutri_subscriptions').insert({
        nutri_id: user.id,
        status: 'trial',
        plan: 'starter',
        max_patients: 5,
        amount: null,
        started_at: new Date().toISOString(),
        expires_at: expires.toISOString(),
      });

      if (error) {
        return new Response(JSON.stringify({ error: 'Error al activar trial' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── GENERATE CODE (nutri creates invite) ───────────────────────────
    if (action === 'generate') {
      // Verify nutri role
      const { data: profile } = await supabase.from('profiles').select('is_nutri, name').eq('id', user.id).single();
      if (!profile || !profile.is_nutri) {
        return new Response(JSON.stringify({ error: 'No tienes permisos de nutricionista' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Verify max_patients server-side
      const { data: nutriSub } = await supabase.from('nutri_subscriptions').select('max_patients').eq('nutri_id', user.id).in('status', ['active', 'trial']).maybeSingle();
      const maxP = nutriSub?.max_patients || 5;
      const { count: currentCount } = await supabase.from('nutri_patients').select('id', { count: 'exact', head: true }).eq('nutri_id', user.id).in('status', ['active', 'pending']);
      if ((currentCount || 0) >= maxP) {
        return new Response(JSON.stringify({ error: 'Has alcanzado el límite de pacientes de tu plan' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Generate unique code
      let code = generateCode();
      let attempts = 0;
      while (attempts < 5) {
        const { data: existing } = await supabase
          .from('nutri_patients')
          .select('id')
          .eq('invite_code', code)
          .eq('status', 'pending')
          .maybeSingle();
        if (!existing) break;
        code = generateCode();
        attempts++;
      }

      // Create pending invite
      const { patient_name, patient_email, notes } = body;
      const { data, error } = await supabase.from('nutri_patients').insert({
        nutri_id: user.id,
        invite_code: code,
        status: 'pending',
        patient_name: patient_name || null,
        patient_email: patient_email || null,
        notes: notes || null,
      }).select('id, invite_code').single();

      if (error) {
        return new Response(JSON.stringify({ error: 'Error al crear invitación' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Send invite email if patient_email provided
      if (patient_email) {
        const resendKey = Deno.env.get('RESEND_API_KEY');
        if (resendKey) {
          const rawName = profile.name || 'Tu nutricionista';
          const nutriName = rawName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          const safeCode = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const emailHtml = `
<div style="font-family: -apple-system, sans-serif; max-width: 500px; margin: 0 auto; background: #0B0E11; color: #F0F2F5; padding: 32px; border-radius: 16px;">
  <h2 style="color: #E2231A; margin-bottom: 8px; font-size: 22px;">Crescen</h2>
  <p style="color: #A8B0BD; font-size: 14px; margin-bottom: 24px;">Where recovery meets nutrition.</p>
  <p style="font-size: 15px; line-height: 1.6; margin-bottom: 24px;">
    <strong>${nutriName}</strong> te invitó a vincularte en Crescen para hacer seguimiento de tu nutrición y recuperación.
  </p>
  <div style="background: #14181F; border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 24px; text-align: center; margin-bottom: 24px;">
    <p style="color: #8A93A2; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 12px;">Tu código de vinculación</p>
    <p style="font-family: 'JetBrains Mono', monospace; font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #EEF1F5; margin: 0;">${safeCode}</p>
  </div>
  <p style="font-size: 14px; color: #A8B0BD; line-height: 1.5; margin-bottom: 24px;">
    Ingresa a <a href="https://crescen.app/app" style="color: #E2231A; text-decoration: none; font-weight: 600;">crescen.app</a>, crea tu cuenta y ve a Configuración → Vincular con nutricionista → ingresa el código.
  </p>
  <p style="font-size: 12px; color: #565E6E;">Si no reconoces a esta persona, ignora este mensaje.</p>
</div>`;

          try {
            await fetch('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${resendKey}`,
              },
              body: JSON.stringify({
                from: 'Crescen <noreply@crescen.app>',
                to: [patient_email],
                subject: `${nutriName} te invitó a Crescen`,
                html: emailHtml,
              }),
            });
          } catch (e) {
            console.error('Error sending invite email:', e);
            // Non-blocking — invite was created even if email fails
          }
        }
      }

      return new Response(JSON.stringify({ ok: true, code: data.invite_code, id: data.id }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── REDEEM CODE (patient links to nutri) ───────────────────────────
    if (action === 'redeem') {
      const { code } = body;
      if (!code || code.length !== 6) {
        return new Response(JSON.stringify({ error: 'Código inválido' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Allow linking without wearable — nutri can invite before patient connects device

      // Find pending invite with this code
      const { data: invite, error: findError } = await supabase
        .from('nutri_patients')
        .select('id, nutri_id')
        .eq('invite_code', code.toUpperCase())
        .eq('status', 'pending')
        .is('patient_id', null)
        .maybeSingle();

      if (!invite) {
        return new Response(JSON.stringify({ error: 'Código no válido o ya usado' }), {
          status: 404, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Check patient not already linked to this nutri
      const { data: existing } = await supabase
        .from('nutri_patients')
        .select('id')
        .eq('nutri_id', invite.nutri_id)
        .eq('patient_id', user.id)
        .eq('status', 'active')
        .maybeSingle();

      if (existing) {
        return new Response(JSON.stringify({ error: 'Ya estás vinculado con este nutricionista' }), {
          status: 409, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Remove any previous removed relationship with this nutri (allows re-linking)
      await supabase
        .from('nutri_patients')
        .delete()
        .eq('nutri_id', invite.nutri_id)
        .eq('patient_id', user.id)
        .eq('status', 'removed');

      // Activate the link
      const { error: updateError } = await supabase
        .from('nutri_patients')
        .update({ patient_id: user.id, status: 'active', updated_at: new Date().toISOString() })
        .eq('id', invite.id);

      if (updateError) {
        return new Response(JSON.stringify({ error: 'Error al vincular' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Check if patient has an existing personal subscription to pause
      let personalPaused = false;
      const { data: existingSub } = await supabase
        .from('subscriptions')
        .select('mp_preapproval_id, apple_original_transaction_id, status, source, payment_channel')
        .eq('user_id', user.id)
        .maybeSingle();

      if (existingSub && existingSub.status === 'active' && existingSub.source !== 'nutri') {
        if (existingSub.mp_preapproval_id) {
          // Pause the MercadoPago preapproval
          const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';
          if (MP_ACCESS_TOKEN) {
            try {
              const pauseRes = await fetch(`https://api.mercadopago.com/preapproval/${existingSub.mp_preapproval_id}`, {
                method: 'PUT',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
                },
                body: JSON.stringify({ status: 'paused' }),
              });
              if (pauseRes.ok) {
                personalPaused = true;
              }
            } catch (e) {
              console.error('Error pausing MP subscription:', e);
            }
          }
        } else if (existingSub.apple_original_transaction_id || existingSub.payment_channel === 'apple') {
          // Apple IAP: can't pause from server, but mark as paused to restore later
          personalPaused = true;
        }

        // Mark subscription as paused in DB (preserve ids for reactivation)
        await supabase.from('subscriptions').update({
          status: 'paused',
          source: 'paused_for_nutri',
          updated_at: new Date().toISOString(),
        }).eq('user_id', user.id);
      }

      // Detect if user needs to manually cancel Apple subscription
      const appleNeedsCancel = !!(existingSub && existingSub.status === 'active' && existingSub.source !== 'nutri' && (existingSub.apple_original_transaction_id || existingSub.payment_channel === 'apple'));

      // Grant patient Pro plan via nutri source
      const expires = new Date();
      expires.setDate(expires.getDate() + 365);

      // Try update first (if sub exists), then insert
      const { data: existingSubForUpsert } = await supabase
        .from('subscriptions')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();

      if (existingSubForUpsert) {
        await supabase.from('subscriptions').update({
          plan: 'pro',
          status: 'active',
          source: 'nutri',
          started_at: new Date().toISOString(),
          expires_at: expires.toISOString(),
          updated_at: new Date().toISOString(),
        }).eq('user_id', user.id);
      } else {
        await supabase.from('subscriptions').insert({
          user_id: user.id,
          plan: 'pro',
          status: 'active',
          source: 'nutri',
          started_at: new Date().toISOString(),
          expires_at: expires.toISOString(),
          updated_at: new Date().toISOString(),
        });
      }

      // Clear any previous unlink notification (column may not exist)
      try { await supabase.from('profiles').update({ nutri_unlinked_at: null }).eq('id', user.id); } catch (e) { /* ignore */ }

      return new Response(JSON.stringify({ ok: true, nutri_id: invite.nutri_id, personal_paused: personalPaused, apple_needs_cancel: appleNeedsCancel }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── DASHBOARD (aggregated adherence metrics for all patients) ────────
    if (action === 'dashboard') {
      const { data: profile } = await supabase.from('profiles').select('is_nutri').eq('id', user.id).single();
      if (!profile || !profile.is_nutri) {
        return new Response(JSON.stringify({ error: 'No tienes permisos' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const { data: patients } = await supabase
        .from('nutri_patients')
        .select('id, patient_id, patient_name, protein_goal, carb_goal, fat_goal, control_date')
        .eq('nutri_id', user.id)
        .eq('status', 'active')
        .not('patient_id', 'is', null);

      if (!patients || patients.length === 0) {
        return new Response(JSON.stringify({ ok: true, patients: [] }), {
          headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const patientIds = patients.map(p => p.patient_id);
      const relIds = patients.map(p => p.id);

      // Get control period count per nutri_patient relationship
      const { data: allPeriods } = await supabase
        .from('nutri_control_periods')
        .select('nutri_patient_id')
        .in('nutri_patient_id', relIds);

      const periodCountByRel: Record<string, number> = {};
      (allPeriods || []).forEach(p => {
        periodCountByRel[p.nutri_patient_id] = (periodCountByRel[p.nutri_patient_id] || 0) + 1;
      });

      // Get food logs for all patients from their respective control dates
      const earliestControl = patients.reduce((min, p) => {
        if (!p.control_date) return min;
        return p.control_date < min ? p.control_date : min;
      }, new Date().toISOString().split('T')[0]);

      // Read daily_energy_summaries for canonical classification (same logic as patient's ProgresoScreen)
      const { data: allSummaries } = await supabase
        .from('daily_energy_summaries')
        .select('user_id, derived_date, kcal_burned, kcal_ingested, goal, balance_min, balance_max, is_closed')
        .in('user_id', patientIds)
        .gte('derived_date', earliestControl)
        .eq('is_closed', true);

      // Group summaries by patient
      const summariesByPatient: Record<string, typeof allSummaries> = {};
      (allSummaries || []).forEach(s => {
        if (!summariesByPatient[s.user_id]) summariesByPatient[s.user_id] = [];
        summariesByPatient[s.user_id].push(s);
      });

      // Inline classifyEnergyBalance (same logic as client, server-side)
      function dayInGoalServer(kcalIng: number, kcalBurned: number, goal: string, balanceMin: number, balanceMax: number): boolean {
        if (kcalBurned <= 0 || kcalIng <= 0) return false;
        const pct = Math.round((kcalIng / kcalBurned) * 100);
        const maintenanceMax = balanceMax + 20; // Same derivation as client (known tech debt)
        if (goal === 'deficit') return pct >= balanceMin && pct <= balanceMax;
        if (goal === 'super') return pct > maintenanceMax;
        // manten
        return pct > balanceMax && pct <= maintenanceMax;
      }

      const patientMetrics = patients.map(p => {
        const fromDate = p.control_date || new Date().toISOString().split('T')[0];
        const summaries = (summariesByPatient[p.patient_id] || []).filter(s => s.derived_date >= fromDate);
        const daysSinceControl = Math.max(1, Math.floor((Date.now() - new Date(fromDate).getTime()) / 86400000));

        // Count days in goal using canonical classification with per-day stored ranges
        let daysOk = 0;
        summaries.forEach(s => {
          if (s.kcal_burned && s.kcal_ingested && s.balance_min != null && s.balance_max != null && s.goal) {
            if (dayInGoalServer(s.kcal_ingested, s.kcal_burned, s.goal, s.balance_min, s.balance_max)) {
              daysOk++;
            }
          }
        });

        const score = daysSinceControl > 0 ? Math.round((daysOk / daysSinceControl) * 100) : 0;
        return { patient_id: p.patient_id, patient_name: p.patient_name, days_ok: daysOk, days_total: daysSinceControl, score, control_date: p.control_date, days_since: daysSinceControl, control_number: periodCountByRel[p.id] || 0 };
      });

      return new Response(JSON.stringify({
        ok: true,
        patients: patientMetrics,
      }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── UPDATE PATIENT RANGES (nutri defines zone + range for a specific patient) ──────
    // Uses close_and_update_patient_ranges PL/pgSQL function for atomic execution.
    // Closes eligible pending days with old config, updates current day + profile.
    if (action === 'update_patient_ranges') {
      const { patient_id, goal, balance_min, balance_max, caloric_ref, caloric_ref_date } = body;

      if (!patient_id || !goal || balance_min == null || balance_max == null) {
        return new Response(JSON.stringify({ error: 'patient_id, goal, balance_min y balance_max son requeridos' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      if (!['deficit', 'manten', 'super'].includes(goal)) {
        return new Response(JSON.stringify({ error: 'goal debe ser deficit, manten o super' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const min = parseInt(balance_min);
      const max = parseInt(balance_max);
      if (isNaN(min) || isNaN(max) || min >= max || min < 0 || max > 200) {
        return new Response(JSON.stringify({ error: 'Rangos inválidos: balance_min debe ser menor que balance_max, ambos entre 0 y 200' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Verify nutri-patient relationship
      const { data: rel } = await supabase
        .from('nutri_patients')
        .select('id')
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active')
        .maybeSingle();

      if (!rel) {
        return new Response(JSON.stringify({ error: 'No tienes acceso a este paciente' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Execute atomic function: close eligible days + update ranges + update profile
      const { data: result, error: rpcError } = await supabase.rpc('close_and_update_patient_ranges', {
        p_patient_id: patient_id,
        p_new_goal: goal,
        p_new_balance_min: min,
        p_new_balance_max: max,
        p_caloric_ref: caloric_ref ? parseInt(caloric_ref) : null,
        p_caloric_ref_date: caloric_ref_date || null,
      });

      if (rpcError) {
        return new Response(JSON.stringify({ error: `Error al actualizar rangos: ${rpcError.message}` }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify(result), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── CREATE CONTROL PERIOD (nutri sets new goals for a patient) ──────
    if (action === 'new_control') {
      const { patient_id, control_date, calorie_goal, protein_goal, carb_goal, fat_goal, weight, goal } = body;
      if (!patient_id || !control_date) {
        return new Response(JSON.stringify({ error: 'patient_id y control_date requeridos' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Validate date format YYYY-MM-DD
      if (!/^\d{4}-\d{2}-\d{2}$/.test(control_date) || isNaN(new Date(control_date).getTime())) {
        return new Response(JSON.stringify({ error: 'Fecha inválida. Formato: YYYY-MM-DD' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Validate numeric goals are positive if provided
      const numFields = { calorie_goal, protein_goal, carb_goal, fat_goal };
      for (const [key, val] of Object.entries(numFields)) {
        if (val !== undefined && val !== null && (typeof val !== 'number' || val < 0 || val > 99999)) {
          return new Response(JSON.stringify({ error: `${key} debe ser un número positivo` }), {
            status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
          });
        }
      }

      // Verify relationship
      const { data: rel } = await supabase
        .from('nutri_patients')
        .select('id')
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active')
        .maybeSingle();

      if (!rel) {
        return new Response(JSON.stringify({ error: 'No tienes acceso a este paciente' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Close the current open period (calculate its score)
      const { data: openPeriod } = await supabase
        .from('nutri_control_periods')
        .select('id, control_date, calorie_goal, protein_goal, carb_goal, fat_goal')
        .eq('nutri_patient_id', rel.id)
        .is('closed_at', null)
        .maybeSingle();

      if (openPeriod) {
        // Calculate adherence score using daily_energy_summaries (canonical classification)
        const fromKey = openPeriod.control_date;

        const { data: periodSummaries } = await supabase
          .from('daily_energy_summaries')
          .select('kcal_burned, kcal_ingested, goal, balance_min, balance_max')
          .eq('user_id', patient_id)
          .eq('is_closed', true)
          .gte('derived_date', fromKey)
          .lt('derived_date', control_date);

        const totalDays = Math.max(1, Math.floor((new Date(control_date).getTime() - new Date(fromKey).getTime()) / 86400000));
        let daysOk = 0;
        (periodSummaries || []).forEach(s => {
          if (s.kcal_burned && s.kcal_ingested && s.balance_min != null && s.balance_max != null && s.goal) {
            const pct = Math.round((s.kcal_ingested / s.kcal_burned) * 100);
            const maintenanceMax = s.balance_max + 20;
            const inGoal = s.goal === 'deficit' ? (pct >= s.balance_min && pct <= s.balance_max)
              : s.goal === 'super' ? (pct > maintenanceMax)
              : (pct > s.balance_max && pct <= maintenanceMax);
            if (inGoal) daysOk++;
          }
        });
        const score = Math.round((daysOk / totalDays) * 100);

        await supabase.from('nutri_control_periods').update({
          score,
          closed_at: new Date().toISOString(),
        }).eq('id', openPeriod.id);
      }

      // Create new open period (includes historical snapshot of ranges)
      const { error: insertErr } = await supabase.from('nutri_control_periods').insert({
        nutri_patient_id: rel.id,
        control_date,
        calorie_goal: calorie_goal || null,
        protein_goal: protein_goal || null,
        carb_goal: carb_goal || null,
        fat_goal: fat_goal || null,
        goal: goal || null,
        balance_min: body.balance_min ? parseInt(body.balance_min) : null,
        balance_max: body.balance_max ? parseInt(body.balance_max) : null,
        weight: weight ? parseFloat(weight) : null,
      });

      if (insertErr) {
        return new Response(JSON.stringify({ error: 'Error al crear control' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Also update nutri_patients with current goals (for dashboard quick access)
      // NOTE: calorie_goal removed from nutri_patients (#56-18). Only macro goals remain.
      await supabase.from('nutri_patients').update({
        protein_goal: protein_goal || null,
        carb_goal: carb_goal || null,
        fat_goal: fat_goal || null,
        control_date,
        updated_at: new Date().toISOString(),
      }).eq('id', rel.id);

      // Propagate goals to patient's profile (single source of truth for classification)
      await propagateGoalsToProfile(supabase, patient_id, {
        goal: goal || undefined,
        weight: weight ? parseFloat(weight) : undefined,
        prot_goal: protein_goal !== undefined ? (protein_goal || null) : undefined,
        carb_goal: carb_goal !== undefined ? (carb_goal || null) : undefined,
        prot_month_threshold: body.prot_month_threshold !== undefined ? (body.prot_month_threshold || null) : undefined,
        carb_month_threshold: body.carb_month_threshold !== undefined ? (body.carb_month_threshold || null) : undefined,
      });

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── GET CONTROL HISTORY (list of past control periods for a patient) ──
    if (action === 'control_history') {
      const { patient_id } = body;
      if (!patient_id) {
        return new Response(JSON.stringify({ error: 'patient_id requerido' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const { data: rel } = await supabase
        .from('nutri_patients')
        .select('id')
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active')
        .maybeSingle();

      if (!rel) {
        return new Response(JSON.stringify({ error: 'No tienes acceso' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const { data: periods } = await supabase
        .from('nutri_control_periods')
        .select('id, control_date, created_at, calorie_goal, protein_goal, carb_goal, fat_goal, goal, balance_min, balance_max, score, closed_at, weight')
        .eq('nutri_patient_id', rel.id)
        .order('control_date', { ascending: false })
        .order('created_at', { ascending: false });

      return new Response(JSON.stringify({ ok: true, periods: periods || [] }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── LIST PATIENTS (nutri gets their patients + today's data) ─────────
    if (action === 'list') {
      const { data: profile } = await supabase.from('profiles').select('is_nutri').eq('id', user.id).single();
      if (!profile || !profile.is_nutri) {
        return new Response(JSON.stringify({ error: 'No tienes permisos' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const { data: patients } = await supabase
        .from('nutri_patients')
        .select(`
          id, status, protein_goal, carb_goal, fat_goal, control_date, notes, invite_code, created_at,
          patient:patient_id (id, name, weight, height, age, goal)
        `)
        .eq('nutri_id', user.id)
        .order('created_at', { ascending: false });

      return new Response(JSON.stringify({ ok: true, patients: patients || [] }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── PATIENT DETAIL (nutri gets full data for one patient) ────────────
    if (action === 'detail') {
      const { patient_id, days = 7, quick } = body;
      if (!patient_id) {
        return new Response(JSON.stringify({ error: 'patient_id requerido' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Verify relationship
      const { data: rel } = await supabase
        .from('nutri_patients')
        .select('id, protein_goal, carb_goal, fat_goal, control_date, notes')
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active')
        .maybeSingle();

      if (!rel) {
        return new Response(JSON.stringify({ error: 'No tienes acceso a este paciente' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Get patient profile + control history in parallel (always needed)
      const [profileRes, periodsRes] = await Promise.all([
        supabase.from('profiles').select('name, weight, height, age, goal').eq('id', patient_id).single(),
        supabase.from('nutri_control_periods').select('id, control_date, created_at, calorie_goal, protein_goal, carb_goal, fat_goal, goal, balance_min, balance_max, score, closed_at, weight').eq('nutri_patient_id', rel.id).order('control_date', { ascending: false }).order('created_at', { ascending: false }),
      ]);

      const patientProfile = profileRes.data;
      const periods = periodsRes.data || [];

      // Quick mode: only profile + goals + history (for inline expand)
      if (quick) {
        return new Response(JSON.stringify({
          ok: true,
          profile: patientProfile,
          goals: { protein_goal: rel.protein_goal, carb_goal: rel.carb_goal, fat_goal: rel.fat_goal, control_date: rel.control_date, notes: rel.notes },
          food_logs: [],
          wearable_metrics: [],
          connection: null,
          periods,
        }), {
          headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Full mode: also get food logs, wearable metrics, connection
      const fromDate = new Date();
      fromDate.setDate(fromDate.getDate() - days);
      const fromKey = fromDate.toISOString().split('T')[0];

      const [foodRes, wearableRes, connRes] = await Promise.all([
        supabase.from('food_logs').select('date, name, kcal, prot, carb, fat, gr').eq('user_id', patient_id).gte('date', fromKey).order('date', { ascending: true }),
        supabase.from('wearable_daily_metrics').select('metric_date, calories_burned, recovery_value, sleep_value, strain_value, updated_at').eq('user_id', patient_id).gte('metric_date', fromKey).order('metric_date', { ascending: true }),
        supabase.from('user_wearable_connections').select('last_sync_at, provider, status').eq('user_id', patient_id).order('last_sync_at', { ascending: false }).limit(1).maybeSingle(),
      ]);

      return new Response(JSON.stringify({
        ok: true,
        profile: patientProfile,
        goals: { protein_goal: rel.protein_goal, carb_goal: rel.carb_goal, fat_goal: rel.fat_goal, control_date: rel.control_date, notes: rel.notes },
        food_logs: foodRes.data || [],
        wearable_metrics: wearableRes.data || [],
        connection: connRes.data,
        periods,
      }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── UPDATE GOALS (nutri adjusts patient goals) ──────────────────────
    if (action === 'update_goals') {
      const { patient_id, calorie_goal, protein_goal, carb_goal, fat_goal, control_date, notes } = body;
      if (!patient_id) {
        return new Response(JSON.stringify({ error: 'patient_id requerido' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const { error: updateError } = await supabase
        .from('nutri_patients')
        .update({
          protein_goal: protein_goal ?? null,
          carb_goal: carb_goal ?? null,
          fat_goal: fat_goal ?? null,
          control_date: control_date ?? null,
          notes: notes ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active');

      if (updateError) {
        return new Response(JSON.stringify({ error: 'Error al actualizar' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Propagate goals to patient's profile
      await propagateGoalsToProfile(supabase, patient_id, {
        prot_goal: protein_goal !== undefined ? (protein_goal || null) : undefined,
        carb_goal: carb_goal !== undefined ? (carb_goal || null) : undefined,
      });

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── EDIT CONTROL (nutri edits an existing control period) ──────────
    if (action === 'edit_control') {
      const { patient_id, period_id, calorie_goal, protein_goal, carb_goal, fat_goal, control_date, weight } = body;
      if (!patient_id || !period_id) {
        return new Response(JSON.stringify({ error: 'patient_id y period_id requeridos' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Verify relationship
      const { data: rel } = await supabase
        .from('nutri_patients')
        .select('id')
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active')
        .maybeSingle();

      if (!rel) {
        return new Response(JSON.stringify({ error: 'No tienes acceso' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Verify period belongs to this relationship
      const { data: period } = await supabase
        .from('nutri_control_periods')
        .select('id, closed_at')
        .eq('id', period_id)
        .eq('nutri_patient_id', rel.id)
        .maybeSingle();

      if (!period) {
        return new Response(JSON.stringify({ error: 'Control no encontrado' }), {
          status: 404, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const updateData: Record<string, any> = {};
      if (calorie_goal !== undefined) updateData.calorie_goal = calorie_goal;
      if (protein_goal !== undefined) updateData.protein_goal = protein_goal;
      if (carb_goal !== undefined) updateData.carb_goal = carb_goal;
      if (fat_goal !== undefined) updateData.fat_goal = fat_goal;
      if (control_date) updateData.control_date = control_date;
      if (weight !== undefined) updateData.weight = weight ? parseFloat(weight) : null;

      const { error: editErr } = await supabase
        .from('nutri_control_periods')
        .update(updateData)
        .eq('id', period_id);

      if (editErr) {
        return new Response(JSON.stringify({ error: 'Error al editar control' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // If this is the current open period, also update nutri_patients goals
      if (!period.closed_at) {
        const goalsUpdate: Record<string, any> = { updated_at: new Date().toISOString() };
        if (protein_goal !== undefined) goalsUpdate.protein_goal = protein_goal;
        if (carb_goal !== undefined) goalsUpdate.carb_goal = carb_goal;
        if (fat_goal !== undefined) goalsUpdate.fat_goal = fat_goal;
        if (control_date) goalsUpdate.control_date = control_date;
        await supabase.from('nutri_patients').update(goalsUpdate).eq('id', rel.id);

        // Propagate to patient's profile (only for open/current period)
        await propagateGoalsToProfile(supabase, patient_id, {
          weight: weight ? parseFloat(weight) : undefined,
          prot_goal: protein_goal !== undefined ? (protein_goal || null) : undefined,
          carb_goal: carb_goal !== undefined ? (carb_goal || null) : undefined,
        });
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── DELETE CONTROL (nutri removes a control period) ────────────────
    if (action === 'delete_control') {
      const { patient_id, period_id } = body;
      if (!patient_id || !period_id) {
        return new Response(JSON.stringify({ error: 'patient_id y period_id requeridos' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Verify relationship
      const { data: rel } = await supabase
        .from('nutri_patients')
        .select('id')
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active')
        .maybeSingle();

      if (!rel) {
        return new Response(JSON.stringify({ error: 'No tienes acceso' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Delete the period
      const { error: delErr } = await supabase
        .from('nutri_control_periods')
        .delete()
        .eq('id', period_id)
        .eq('nutri_patient_id', rel.id);

      if (delErr) {
        return new Response(JSON.stringify({ error: 'Error al eliminar control' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // If we deleted the current open period, update nutri_patients to reflect the previous one
      const { data: remainingPeriods } = await supabase
        .from('nutri_control_periods')
        .select('calorie_goal, protein_goal, carb_goal, fat_goal, control_date')
        .eq('nutri_patient_id', rel.id)
        .is('closed_at', null)
        .order('control_date', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (remainingPeriods) {
        await supabase.from('nutri_patients').update({
          protein_goal: remainingPeriods.protein_goal,
          carb_goal: remainingPeriods.carb_goal,
          fat_goal: remainingPeriods.fat_goal,
          control_date: remainingPeriods.control_date,
          updated_at: new Date().toISOString(),
        }).eq('id', rel.id);
      } else {
        // No open periods left — reopen the last closed one
        const { data: allPeriods } = await supabase
          .from('nutri_control_periods')
          .select('id, calorie_goal, protein_goal, carb_goal, fat_goal, control_date, closed_at')
          .eq('nutri_patient_id', rel.id)
          .order('control_date', { ascending: false });

        const lastClosed = (allPeriods || []).find(p => p.closed_at != null);

        if (lastClosed) {
          // Reopen it by clearing closed_at and score
          await supabase.from('nutri_control_periods').update({ closed_at: null, score: null }).eq('id', lastClosed.id);
          await supabase.from('nutri_patients').update({
            protein_goal: lastClosed.protein_goal,
            carb_goal: lastClosed.carb_goal,
            fat_goal: lastClosed.fat_goal,
            control_date: lastClosed.control_date,
            updated_at: new Date().toISOString(),
          }).eq('id', rel.id);
        } else {
          // No periods at all — clear goals
          await supabase.from('nutri_patients').update({
            protein_goal: null, carb_goal: null, fat_goal: null, control_date: null,
            updated_at: new Date().toISOString(),
          }).eq('id', rel.id);
        }
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── UNLINK PATIENT (nutri removes patient) ────────────────────────
    if (action === 'unlink') {
      const { patient_id } = body;
      if (!patient_id) {
        return new Response(JSON.stringify({ error: 'patient_id requerido' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Verify nutri role
      const { data: profile } = await supabase.from('profiles').select('is_nutri').eq('id', user.id).single();
      if (!profile || !profile.is_nutri) {
        return new Response(JSON.stringify({ error: 'No tienes permisos' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Mark relationship as removed
      const { error: unlinkError } = await supabase
        .from('nutri_patients')
        .update({ status: 'removed', updated_at: new Date().toISOString() })
        .eq('nutri_id', user.id)
        .eq('patient_id', patient_id)
        .eq('status', 'active');

      if (unlinkError) {
        return new Response(JSON.stringify({ error: 'Error al desvincular' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Notify patient (banner in their app) + clear caloric reference
      await supabase.from('profiles').update({
        nutri_unlinked_at: new Date().toISOString(),
        nutri_caloric_ref: null,
        nutri_caloric_ref_date: null,
        updated_at: new Date().toISOString(),
      }).eq('id', patient_id);

      // Expire patient's nutri-sourced subscription
      await supabase
        .from('subscriptions')
        .update({ status: 'expired', expires_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', patient_id)
        .eq('source', 'nutri');

      // Check if patient had a paused personal subscription to reactivate
      // Note: redeem overwrites source to 'nutri' but preserves payment IDs
      // So we look for the nutri sub that has payment method IDs (means it was previously personal)
      const { data: pausedSub } = await supabase
        .from('subscriptions')
        .select('mp_preapproval_id, apple_original_transaction_id, source, payment_channel')
        .eq('user_id', patient_id)
        .maybeSingle();

      if (pausedSub && (pausedSub.mp_preapproval_id || pausedSub.apple_original_transaction_id || pausedSub.payment_channel === 'apple')) {
        if (pausedSub.mp_preapproval_id) {
          // Reactivate MercadoPago preapproval
          const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';
          let reactivated = false;
          if (MP_ACCESS_TOKEN) {
            try {
              const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${pausedSub.mp_preapproval_id}`, {
                method: 'PUT',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
                },
                body: JSON.stringify({ status: 'authorized' }),
              });
              reactivated = mpRes.ok;
            } catch (e) {
              console.error('Error reactivating MP subscription:', e);
            }
          }

          if (reactivated) {
            const expires = new Date();
            expires.setDate(expires.getDate() + 30);
            await supabase.from('subscriptions').update({
              status: 'active',
              source: null,
              expires_at: expires.toISOString(),
              updated_at: new Date().toISOString(),
            }).eq('user_id', patient_id);
          } else {
            // Fallback: MP reactivation failed — grant 7-day trial
            const trialExpires = new Date();
            trialExpires.setDate(trialExpires.getDate() + 7);
            await supabase.from('subscriptions').upsert({
              user_id: patient_id,
              plan: 'pro',
              status: 'active',
              source: 'nutri_unlinked',
              started_at: new Date().toISOString(),
              expires_at: trialExpires.toISOString(),
              updated_at: new Date().toISOString(),
            }, { onConflict: 'user_id' });
          }
        } else if (pausedSub.apple_original_transaction_id || pausedSub.payment_channel === 'apple') {
          // Apple IAP: subscription is still active on Apple's side (auto-renewing)
          // Just restore the DB record — Apple will keep billing automatically
          const expires = new Date();
          expires.setDate(expires.getDate() + 30);
          await supabase.from('subscriptions').update({
            status: 'active',
            source: null,
            expires_at: expires.toISOString(),
            updated_at: new Date().toISOString(),
          }).eq('user_id', patient_id);
        } else {
          // No payment ID found — grant 7-day trial as fallback
          const trialExpires = new Date();
          trialExpires.setDate(trialExpires.getDate() + 7);
          await supabase.from('subscriptions').upsert({
            user_id: patient_id,
            plan: 'pro',
            status: 'active',
            source: 'nutri_unlinked',
            started_at: new Date().toISOString(),
            expires_at: trialExpires.toISOString(),
            updated_at: new Date().toISOString(),
          }, { onConflict: 'user_id' });
        }
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── SELF UNLINK (patient unlinks themselves from nutri) ────────────
    if (action === 'self_unlink') {
      // Find the active nutri relationship for this patient
      const { data: rel } = await supabase
        .from('nutri_patients')
        .select('id, nutri_id')
        .eq('patient_id', user.id)
        .eq('status', 'active')
        .maybeSingle();

      if (!rel) {
        return new Response(JSON.stringify({ error: 'No estás vinculado con ningún nutricionista' }), {
          status: 404, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Mark relationship as removed
      await supabase.from('nutri_patients')
        .update({ status: 'removed', updated_at: new Date().toISOString() })
        .eq('id', rel.id);

      // Clear caloric reference from patient's profile (ranges stay for the patient to keep)
      await supabase.from('profiles').update({
        nutri_caloric_ref: null,
        nutri_caloric_ref_date: null,
        updated_at: new Date().toISOString(),
      }).eq('id', user.id);

      // Expire nutri-sourced subscription
      await supabase.from('subscriptions')
        .update({ status: 'expired', expires_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', user.id)
        .eq('source', 'nutri');

      // Check if patient had a paused personal sub to reactivate
      // Note: redeem overwrites source to 'nutri' but preserves payment IDs
      const { data: pausedSub } = await supabase
        .from('subscriptions')
        .select('mp_preapproval_id, apple_original_transaction_id, payment_channel')
        .eq('user_id', user.id)
        .maybeSingle();

      if (pausedSub && (pausedSub.mp_preapproval_id || pausedSub.apple_original_transaction_id || pausedSub.payment_channel === 'apple')) {
        if (pausedSub.mp_preapproval_id) {
        const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? '';
        let reactivated = false;
        if (MP_ACCESS_TOKEN) {
          try {
            const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${pausedSub.mp_preapproval_id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
              body: JSON.stringify({ status: 'authorized' }),
            });
            reactivated = mpRes.ok;
          } catch (e) { console.error('Error reactivating MP:', e); }
        }
        if (reactivated) {
          const expires = new Date();
          expires.setDate(expires.getDate() + 30);
          await supabase.from('subscriptions').update({
            status: 'active', source: null, expires_at: expires.toISOString(), updated_at: new Date().toISOString(),
          }).eq('user_id', user.id);
        } else {
          // Fallback: trial 7 días
          const trialExpires = new Date();
          trialExpires.setDate(trialExpires.getDate() + 7);
          await supabase.from('subscriptions').upsert({
            user_id: user.id, plan: 'pro', status: 'active', source: 'self_unlinked',
            started_at: new Date().toISOString(), expires_at: trialExpires.toISOString(), updated_at: new Date().toISOString(),
          }, { onConflict: 'user_id' });
        }
        } else if (pausedSub.apple_original_transaction_id || pausedSub.payment_channel === 'apple') {
          // Apple IAP: still active on Apple's side — restore DB record
          const expires = new Date();
          expires.setDate(expires.getDate() + 30);
          await supabase.from('subscriptions').update({
            status: 'active', source: null, expires_at: expires.toISOString(), updated_at: new Date().toISOString(),
          }).eq('user_id', user.id);
        }
      } else {
        // No paused sub — grant 7-day trial
        const trialExpires = new Date();
        trialExpires.setDate(trialExpires.getDate() + 7);
        await supabase.from('subscriptions').upsert({
          user_id: user.id, plan: 'pro', status: 'active', source: 'self_unlinked',
          started_at: new Date().toISOString(), expires_at: trialExpires.toISOString(), updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Acción no válida' }), {
      status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
    });

  } catch (e) {
    console.error('nutri-invite error:', e);
    return new Response(JSON.stringify({ error: 'Error interno' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
