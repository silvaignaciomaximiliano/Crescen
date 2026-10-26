/**
 * Edge function: correct-closed-day
 *
 * Corrige el gasto (kcal_burned) de días YA CERRADOS en daily_energy_summaries (+ la fila
 * gemela de wearable_daily_metrics), que el CLIENTE no puede tocar: el trigger
 * trg_prevent_closed_update bloquea cualquier UPDATE de una fila is_closed=true salvo que la
 * sesión sea service_role. Esta función corre con la service_role key → el trigger la deja pasar.
 *
 * Caso de uso: el usuario abre la app ANTES de sincronizar el reloj; el día se cierra con un
 * gasto parcial; el reloj sincroniza después (dentro de la ventana). El sweep del cliente junta
 * las correcciones y llama acá.
 *
 * ─── SEGURIDAD ───────────────────────────────────────────────────────────────
 * 1. Valida el JWT (auth.getUser). Sin sesión → 401. user_id SIEMPRE del token, NUNCA del body.
 * 2. NO es admin-gated: cualquier usuario corrige SUS días. El gate es "el día pertenece al user
 *    del JWT" (se filtra por p_user_id = user.id del token en la función SQL y en los SELECT).
 * 3. Corre con SERVICE_ROLE (para bypassar el trigger de inmutabilidad), por eso cada validación
 *    se hace server-side con el user.id del JWT; el body solo aporta fecha + valor releído.
 *
 * ─── VALIDACIONES POR DÍA (server-side, antes de escribir) ───────────────────
 *  a) la fila existe y pertenece al user del JWT;
 *  b) está cerrada (is_closed=true);
 *  c) dentro de la ventana de corrección (POR PROVIDER):
 *       · apple / health_connect → now < window_end + 48h (CLOSURE_GRACE_MS);
 *       · whoop → frozen_at IS NULL AND cycle_ended_at > now - 8h (WHOOP_CONSOLIDATION_GRACE_MS)
 *         — la MISMA regla del bloque 2b del cliente (DayClosureProvider.tsx:472-482). NO 48h.
 *  d) solo se modifica kcal_burned/calories_burned (+ updated_at) vía correct_closed_day_burned.
 *
 * ─── MERGE (server-side) ─────────────────────────────────────────────────────
 *  El cliente manda `reread` (lo que leyó del wearable) para apple/health_connect. Whoop NO manda
 *  valor: el servidor lo lee de wearable_daily_metrics.calories_burned (ya está en la base). El
 *  merge final (Apple max / HC relectura manda / Whoop usa el valor leído) lo decide el SERVIDOR
 *  con el `stored` autoritativo, replicando mergeRereadBurned (src/domain/energySummary/
 *  rereadMerge.ts). Si cambia esa función, actualizar esta réplica + sus tests (mismo patrón que
 *  ai-coach/admin-metrics replican trialAnchor).
 *
 * Deploy: supabase functions deploy correct-closed-day --no-verify-jwt
 * Requiere la función SQL correct_closed_day_burned (scripts/migration_correct_closed_day.sql).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ['https://crescen.app', 'http://localhost:8081', 'http://localhost:8082', 'http://localhost:19006'];

// Deben coincidir con src/constants/sync.ts (Deno no importa de src/).
const CLOSURE_GRACE_MS = 48 * 60 * 60 * 1000;             // apple / health_connect
const WHOOP_CONSOLIDATION_GRACE_MS = 8 * 60 * 60 * 1000;  // whoop (regla del bloque 2b)
const MAX_CORRECTIONS = 10; // tope por llamada

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

/**
 * Réplica INLINE de src/domain/energySummary/rereadMerge.ts → mergeRereadBurned.
 * Apple: max(reread, stored). HC: la relectura manda (incluso menor). reread null/<=0: stored.
 * Whoop / otros: no se toca (acá no llega whoop por esta vía — ver abajo).
 */
function mergeRereadBurned(provider: string, reread: number | null, stored: number | null): number | null {
  if (reread == null || reread <= 0) return stored;
  if (provider === 'apple') return stored != null ? Math.max(reread, stored) : reread;
  if (provider === 'health_connect') return reread;
  return stored;
}

interface CorrectionIn { derivedDate: string; reread?: number | null }
interface CorrectionOut { derivedDate: string; applied: boolean; reason?: string; final?: number | null }

const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);

  // ─── Gate: sesión válida. user_id SIEMPRE del token ──────────────────────────
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json(401, { error: "No autenticado" });
  const token = authHeader.replace("Bearer ", "");
  const { data: { user } } = await supabase.auth.getUser(token);
  if (!user) return json(401, { error: "No autenticado" });

  // ─── Input ───────────────────────────────────────────────────────────────────
  let corrections: CorrectionIn[] = [];
  try {
    const body = await req.json();
    if (Array.isArray(body?.corrections)) corrections = body.corrections;
  } catch { /* body inválido → corrections vacío */ }
  if (corrections.length === 0) return json(400, { error: "corrections vacío" });
  if (corrections.length > MAX_CORRECTIONS) return json(400, { error: `máximo ${MAX_CORRECTIONS} correcciones` });

  const nowMs = Date.now();
  const results: CorrectionOut[] = [];

  for (const c of corrections) {
    const date = typeof c?.derivedDate === 'string' ? c.derivedDate : '';
    if (!RE_DATE.test(date)) { results.push({ derivedDate: date, applied: false, reason: 'bad_date' }); continue; }

    // a) fila del user + cerrada. provider/window/cycle/frozen desde la fila, no del body.
    const { data: row, error: rowErr } = await supabase
      .from('daily_energy_summaries')
      .select('provider, is_closed, window_end, kcal_burned')
      .eq('user_id', user.id)       // ← del JWT, nunca del body
      .eq('derived_date', date)
      .maybeSingle();
    if (rowErr) { results.push({ derivedDate: date, applied: false, reason: 'row_query_failed' }); continue; }
    if (!row) { results.push({ derivedDate: date, applied: false, reason: 'not_found' }); continue; } // b) cierre
    if (row.is_closed !== true) { results.push({ derivedDate: date, applied: false, reason: 'not_closed' }); continue; }

    const provider = row.provider as string;

    // c) ventana de corrección POR PROVIDER.
    let withinWindow = false;
    if (provider === 'apple' || provider === 'health_connect') {
      withinWindow = !!row.window_end && nowMs < new Date(row.window_end).getTime() + CLOSURE_GRACE_MS;
    } else if (provider === 'whoop') {
      // Regla del bloque 2b: frozen_at IS NULL AND cycle_ended_at > now - 8h.
      const { data: wm } = await supabase
        .from('wearable_daily_metrics')
        .select('frozen_at, cycle_ended_at')
        .eq('user_id', user.id).eq('provider', 'whoop').eq('metric_date', date)
        .maybeSingle();
      const cycleEndedMs = wm?.cycle_ended_at ? new Date(wm.cycle_ended_at).getTime() : null;
      withinWindow = !!wm && wm.frozen_at == null && cycleEndedMs != null &&
        cycleEndedMs > nowMs - WHOOP_CONSOLIDATION_GRACE_MS;
    } else {
      results.push({ derivedDate: date, applied: false, reason: 'unsupported_provider' }); continue;
    }
    if (!withinWindow) { results.push({ derivedDate: date, applied: false, reason: 'window_expired' }); continue; }

    // Merge server-side. stored = valor guardado autoritativo (wearable_daily_metrics).
    const { data: wmStored } = await supabase
      .from('wearable_daily_metrics')
      .select('calories_burned')
      .eq('user_id', user.id).eq('provider', provider).eq('metric_date', date)
      .maybeSingle();
    const stored = wmStored?.calories_burned != null ? Math.round(Number(wmStored.calories_burned)) : null;

    let finalVal: number | null;
    if (provider === 'whoop') {
      // Whoop: el cliente NO manda valor; el servidor usa el de wearable_daily_metrics (ya en base).
      finalVal = stored;
    } else {
      // apple/health_connect: merge del reread del cliente contra el stored autoritativo.
      const reread = typeof c?.reread === 'number' ? Math.round(c.reread) : null;
      finalVal = mergeRereadBurned(provider, reread, stored);
    }

    // d) escritura ATÓMICA (ambas tablas) vía la función SQL. Solo toca kcal_burned/calories_burned.
    const { data: applied, error: rpcErr } = await supabase.rpc('correct_closed_day_burned', {
      p_user_id: user.id,
      p_date: date,
      p_provider: provider,
      p_kcal: finalVal,
    });
    if (rpcErr) {
      console.error('[correct-closed-day] rpc fail', date, rpcErr.message);
      results.push({ derivedDate: date, applied: false, reason: 'rpc_failed', final: finalVal });
      continue;
    }
    results.push({ derivedDate: date, applied: applied === true, final: finalVal });
  }

  return json(200, { results });
});
