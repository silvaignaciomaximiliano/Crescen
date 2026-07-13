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

      // Check patient has wearable connected
      const { data: wearable } = await supabase
        .from('user_wearable_connections')
        .select('id')
        .eq('user_id', user.id)
        .eq('status', 'connected')
        .maybeSingle();

      if (!wearable) {
        return new Response(JSON.stringify({ error: 'Debes tener un wearable conectado para vincular con un nutricionista' }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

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
        .select('mp_preapproval_id, status, source')
        .eq('user_id', user.id)
        .maybeSingle();

      if (existingSub && existingSub.status === 'active' && existingSub.source !== 'nutri' && existingSub.mp_preapproval_id) {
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

        // Mark subscription as paused in DB (preserve mp_preapproval_id for reactivation)
        await supabase.from('subscriptions').update({
          status: 'paused',
          source: 'paused_for_nutri',
          updated_at: new Date().toISOString(),
        }).eq('user_id', user.id);
      }

      // Grant patient Pro plan via nutri source
      const expires = new Date();
      expires.setDate(expires.getDate() + 365);
      await supabase.from('subscriptions').upsert({
        user_id: user.id,
        plan: 'pro',
        status: 'active',
        source: 'nutri',
        started_at: new Date().toISOString(),
        expires_at: expires.toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });

      return new Response(JSON.stringify({ ok: true, nutri_id: invite.nutri_id, personal_paused: personalPaused }), {
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // ─── DASHBOARD (aggregated adherence metrics for all patients) ────────
    if (action === 'dashboard') {
      const { data: profile } = await supabase.from('profiles').select('is_nutri, nutri_range_min, nutri_range_max').eq('id', user.id).single();
      if (!profile || !profile.is_nutri) {
        return new Response(JSON.stringify({ error: 'No tienes permisos' }), {
          status: 403, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const rangeMin = (profile.nutri_range_min || 90) / 100;
      const rangeMax = (profile.nutri_range_max || 110) / 100;

      const { data: patients } = await supabase
        .from('nutri_patients')
        .select('id, patient_id, patient_name, calorie_goal, protein_goal, carb_goal, fat_goal, control_date')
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

      const { data: allLogs } = await supabase
        .from('food_logs')
        .select('user_id, date, kcal, prot, carb, fat')
        .in('user_id', patientIds)
        .gte('date', earliestControl);

      // Group logs by patient and day
      const logsByPatient: Record<string, Record<string, { kcal: number; prot: number; carb: number; fat: number }>> = {};
      (allLogs || []).forEach(log => {
        if (!logsByPatient[log.user_id]) logsByPatient[log.user_id] = {};
        if (!logsByPatient[log.user_id][log.date]) logsByPatient[log.user_id][log.date] = { kcal: 0, prot: 0, carb: 0, fat: 0 };
        logsByPatient[log.user_id][log.date].kcal += log.kcal || 0;
        logsByPatient[log.user_id][log.date].prot += log.prot || 0;
        logsByPatient[log.user_id][log.date].carb += log.carb || 0;
        logsByPatient[log.user_id][log.date].fat += log.fat || 0;
      });

      // Calculate adherence: days where kcal intake is within configured range of calorie goal
      const isInRange = (actual: number, goal: number) => goal > 0 && (actual / goal) >= rangeMin && (actual / goal) <= rangeMax;

      const patientMetrics = patients.map(p => {
        const dailyLogs = logsByPatient[p.patient_id] || {};
        const fromDate = p.control_date || new Date().toISOString().split('T')[0];
        const relevantDays = Object.entries(dailyLogs)
          .filter(([date]) => date >= fromDate)
          .map(([, vals]) => vals);
        const daysSinceControl = Math.max(1, Math.floor((Date.now() - new Date(fromDate).getTime()) / 86400000));

        // Count days where calorie goal was met (within configured range)
        let daysOk = 0;
        relevantDays.forEach(d => {
          if (p.calorie_goal && isInRange(d.kcal, p.calorie_goal)) daysOk++;
        });

        // days_total = days since control started (not just days with logs)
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
        // Calculate adherence score for the closing period (days kcal in range / total days)
        const fromKey = openPeriod.control_date;
        const { data: logs } = await supabase
          .from('food_logs')
          .select('date, kcal')
          .eq('user_id', patient_id)
          .gte('date', fromKey)
          .lt('date', control_date);

        // Get nutri's configured range
        const { data: nutriProfile } = await supabase.from('profiles').select('nutri_range_min, nutri_range_max').eq('id', user.id).single();
        const rangeMin = (nutriProfile?.nutri_range_min || 90) / 100;
        const rangeMax = (nutriProfile?.nutri_range_max || 110) / 100;

        // Aggregate kcal by day
        const dailyKcal: Record<string, number> = {};
        (logs || []).forEach(l => {
          dailyKcal[l.date] = (dailyKcal[l.date] || 0) + (l.kcal || 0);
        });

        // Count days in range
        let daysOk = 0;
        Object.values(dailyKcal).forEach(kcal => {
          if (openPeriod.calorie_goal && kcal / openPeriod.calorie_goal >= rangeMin && kcal / openPeriod.calorie_goal <= rangeMax) daysOk++;
        });

        // Total days = calendar days in this period
        const totalDays = Math.max(1, Math.floor((new Date(control_date).getTime() - new Date(fromKey).getTime()) / 86400000));
        const score = Math.round((daysOk / totalDays) * 100);

        await supabase.from('nutri_control_periods').update({
          score,
          closed_at: new Date().toISOString(),
        }).eq('id', openPeriod.id);
      }

      // Create new open period
      const { error: insertErr } = await supabase.from('nutri_control_periods').insert({
        nutri_patient_id: rel.id,
        control_date,
        calorie_goal: calorie_goal || null,
        protein_goal: protein_goal || null,
        carb_goal: carb_goal || null,
        fat_goal: fat_goal || null,
        weight: weight ? parseFloat(weight) : null,
      });

      if (insertErr) {
        return new Response(JSON.stringify({ error: 'Error al crear control' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // Also update nutri_patients with current goals (for dashboard quick access)
      await supabase.from('nutri_patients').update({
        calorie_goal: calorie_goal || null,
        protein_goal: protein_goal || null,
        carb_goal: carb_goal || null,
        fat_goal: fat_goal || null,
        control_date,
        updated_at: new Date().toISOString(),
      }).eq('id', rel.id);

      // If weight or goal changed, update the patient's profile
      if (weight || goal) {
        const profileUpdate: Record<string, any> = { updated_at: new Date().toISOString() };
        if (weight) profileUpdate.weight = parseFloat(weight);
        if (goal) profileUpdate.goal = goal;
        await supabase.from('profiles').update(profileUpdate).eq('id', patient_id);
      }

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
        .select('id, control_date, calorie_goal, protein_goal, carb_goal, fat_goal, score, closed_at, weight')
        .eq('nutri_patient_id', rel.id)
        .order('control_date', { ascending: false });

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
          id, status, calorie_goal, protein_goal, carb_goal, fat_goal, control_date, notes, invite_code, created_at,
          patient:patient_id (id, name, weight, height, age, goal, prot_kg)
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
        .select('id, calorie_goal, protein_goal, carb_goal, fat_goal, control_date, notes')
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
        supabase.from('profiles').select('name, weight, height, age, goal, prot_kg').eq('id', patient_id).single(),
        supabase.from('nutri_control_periods').select('id, control_date, calorie_goal, protein_goal, carb_goal, fat_goal, score, closed_at, weight').eq('nutri_patient_id', rel.id).order('control_date', { ascending: false }),
      ]);

      const patientProfile = profileRes.data;
      const periods = periodsRes.data || [];

      // Quick mode: only profile + goals + history (for inline expand)
      if (quick) {
        return new Response(JSON.stringify({
          ok: true,
          profile: patientProfile,
          goals: { calorie_goal: rel.calorie_goal, protein_goal: rel.protein_goal, carb_goal: rel.carb_goal, fat_goal: rel.fat_goal, control_date: rel.control_date, notes: rel.notes },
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
        goals: { calorie_goal: rel.calorie_goal, protein_goal: rel.protein_goal, carb_goal: rel.carb_goal, fat_goal: rel.fat_goal, control_date: rel.control_date, notes: rel.notes },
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
          calorie_goal: calorie_goal ?? null,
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

      // Notify patient (banner in their app)
      await supabase.from('profiles').update({
        nutri_unlinked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', patient_id);

      // Expire patient's nutri-sourced subscription
      await supabase
        .from('subscriptions')
        .update({ status: 'expired', expires_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', patient_id)
        .eq('source', 'nutri');

      // Check if patient had a paused personal subscription to reactivate
      const { data: pausedSub } = await supabase
        .from('subscriptions')
        .select('mp_preapproval_id, source')
        .eq('user_id', patient_id)
        .eq('source', 'paused_for_nutri')
        .maybeSingle();

      if (pausedSub && pausedSub.mp_preapproval_id) {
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
          // Restore subscription status in DB
          const expires = new Date();
          expires.setDate(expires.getDate() + 30);
          await supabase.from('subscriptions').update({
            status: 'active',
            source: null,
            expires_at: expires.toISOString(),
            updated_at: new Date().toISOString(),
          }).eq('user_id', patient_id).eq('source', 'paused_for_nutri');
        } else {
          // Fallback: MP reactivation failed — grant 7-day trial
          const trialExpires = new Date();
          trialExpires.setDate(trialExpires.getDate() + 7);
          await supabase.from('subscriptions').upsert({
            user_id: patient_id,
            plan: 'pro',
            status: 'trial',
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

      // Expire nutri-sourced subscription
      await supabase.from('subscriptions')
        .update({ status: 'expired', expires_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', user.id)
        .eq('source', 'nutri');

      // Check if patient had a paused personal sub to reactivate
      const { data: pausedSub } = await supabase
        .from('subscriptions')
        .select('mp_preapproval_id')
        .eq('user_id', user.id)
        .eq('source', 'paused_for_nutri')
        .maybeSingle();

      if (pausedSub && pausedSub.mp_preapproval_id) {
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
          }).eq('user_id', user.id).eq('source', 'paused_for_nutri');
        } else {
          // Fallback: trial 7 días
          const trialExpires = new Date();
          trialExpires.setDate(trialExpires.getDate() + 7);
          await supabase.from('subscriptions').upsert({
            user_id: user.id, plan: 'pro', status: 'trial', source: 'self_unlinked',
            started_at: new Date().toISOString(), expires_at: trialExpires.toISOString(), updated_at: new Date().toISOString(),
          }, { onConflict: 'user_id' });
        }
      } else {
        // No paused sub — grant 7-day trial
        const trialExpires = new Date();
        trialExpires.setDate(trialExpires.getDate() + 7);
        await supabase.from('subscriptions').upsert({
          user_id: user.id, plan: 'pro', status: 'trial', source: 'self_unlinked',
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
