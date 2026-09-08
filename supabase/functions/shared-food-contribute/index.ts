import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

/**
 * shared-food-contribute — server-side writer for the crowdsourced shared_foods catalog.
 *
 * WHY THIS EXISTS: shared_foods is a COMMON catalog read by all users. Direct client
 * UPDATE was open to any authenticated user on any row/column (a user could rewrite
 * another food's macros/name, poisoning everyone's future registrations). The RLS
 * UPDATE/INSERT grants are revoked; the only writer is now this function, running as
 * service_role, which:
 *   - only ever writes usage_count (+1) on an existing row, or inserts a new row,
 *   - validates macros to plausible per-100g/per-portion ranges on insert,
 *   - never lets the caller touch an existing row's macros or name.
 * SELECT stays open (RLS) — the catalog is meant to be read.
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const ALLOWED_ORIGINS = ['https://crescen.app', 'http://localhost:8081', 'http://localhost:8082', 'http://localhost:19006'];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

// ─── Rate limit (in-memory, per user) — soft barrier, same pattern as ai-* ────
const rateLimits = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW = 60_000;
function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = rateLimits.get(key);
  if (!entry || now > entry.resetAt) {
    rateLimits.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count++;
  return true;
}

// ─── Macro plausibility (per the stored portion `gr`) ─────────────────────────
// Reject clearly impossible values so a poisoned insert can't enter the catalog.
// Bounds are generous (pure fat is ~9 kcal/g) but block absurd values (9000 kcal).
function macrosPlausible(kcal: number, prot: number, carb: number, fat: number, gr: number): string | null {
  const nums = [kcal, prot, carb, fat, gr];
  if (nums.some(n => typeof n !== 'number' || !isFinite(n) || n < 0)) return 'valores no numéricos o negativos';
  if (gr <= 0 || gr > 5000) return 'gramaje fuera de rango';
  // Max energy density: pure fat ≈ 9 kcal/g. Allow a margin (10) for rounding/edge foods.
  if (kcal > gr * 10) return 'kcal excede la densidad energética máxima';
  // Macros can't weigh more than the portion (+ small margin for rounding).
  if (prot > gr * 1.1 || carb > gr * 1.1 || fat > gr * 1.1) return 'un macro supera el peso de la porción';
  // Sanity ceiling on kcal regardless of portion.
  if (kcal > 50000) return 'kcal absurdo';
  return null;
}

serve(async (req) => {
  const CORS = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    // Identify caller (must be authenticated). We don't trust anything from the
    // body for identity — this only gates who may contribute.
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    if (!checkRateLimit(user.id)) {
      return new Response(JSON.stringify({ error: 'Demasiadas solicitudes. Espera un momento.' }), {
        status: 429, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const kcal = Number(body.kcal), prot = Number(body.prot), carb = Number(body.carb), fat = Number(body.fat), gr = Number(body.gr);

    if (!name || name.length > 120) {
      return new Response(JSON.stringify({ error: 'Nombre inválido' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const normalizedName = name.toLowerCase();

    // Look up existing row (by normalized name).
    const { data: existing } = await supabase
      .from('shared_foods')
      .select('id, usage_count')
      .eq('normalized_name', normalizedName)
      .maybeSingle();

    if (existing) {
      // Existing row → ONLY increment usage_count. Never touch macros/name, so a
      // caller can't rewrite a catalog entry via "contribute".
      const { error } = await supabase
        .from('shared_foods')
        .update({ usage_count: existing.usage_count + 1, updated_at: new Date().toISOString() })
        .eq('id', existing.id);
      if (error) {
        return new Response(JSON.stringify({ error: 'No se pudo actualizar' }), {
          status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, action: 'incremented', usage_count: existing.usage_count + 1 }), {
        status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // New row → validate macros before inserting (blocks poisoned/absurd values).
    const invalid = macrosPlausible(kcal, prot, carb, fat, gr);
    if (invalid) {
      return new Response(JSON.stringify({ error: `Valores implausibles: ${invalid}` }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const { error } = await supabase
      .from('shared_foods')
      .insert({
        name, normalized_name: normalizedName,
        kcal, prot, carb, fat, gr,
        usage_count: 1, source: 'ai',
      });
    if (error) {
      // Unique violation on normalized_name = someone inserted concurrently; treat as ok.
      if ((error as any).code === '23505') {
        return new Response(JSON.stringify({ ok: true, action: 'exists' }), {
          status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'No se pudo insertar' }), {
        status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true, action: 'created' }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'Error interno' }), {
      status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
    });
  }
});
