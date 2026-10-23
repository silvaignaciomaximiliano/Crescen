/**
 * Edge function: admin-metrics
 *
 * Panel de administración de Crescen (crescen.app/admin). Devuelve SOLO AGREGADOS
 * (conteos / distribuciones), NUNCA datos personales (email, nombre, user_id).
 *
 * ─── SEGURIDAD (el gate está acá, no en la URL del panel) ────────────────────
 * 1. Valida el JWT (auth.getUser). Sin sesión → 401.
 * 2. Compara user.id contra ADMIN_USER_IDS (secret, lista separada por comas).
 *    Si no está → 403. Un usuario común logueado que llame esta función NO recibe nada.
 * 3. Corre con SERVICE_ROLE (puede leer todo) — por eso el gate de admin es la barrera.
 * 4. NO acepta SQL del cliente: el único input es `period` (enum validado). Las queries
 *    son FIJAS, predefinidas acá. Nada de "pasá una query".
 * 5. El email se LEE server-side (con service_role) solo para clasificar cuentas basura; NUNCA
 *    sale en la respuesta. Lo único que se devuelve son CONTEOS. (Las vistas con PII —
 *    usuarios_resumen, usuarios_en_riesgo, trials_por_vencer — no se consumen.)
 *
 * ─── FILTRO DE CUENTAS BASURA (se excluyen de TODAS las métricas) ────────────
 * Se clasifica cada cuenta por su email (server-side, sin exponerlo). Motivos:
 *   - prueba_propia:    @crescen.app (y el typo real @crescen.apo), @test o @example (nuestras).
 *   - cloudtestlab:     dominio @cloudtestlabaccounts.com (Firebase Test Lab de Google).
 *   - google_prelaunch: formato nombre.NNNNN@gmail.com con EXACTAMENTE 5 dígitos
 *                       (robots del Pre-Launch Report de Google Play Console).
 * El conteo de descartadas por motivo se devuelve en `descartadas` (solo números).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Deploy: supabase functions deploy admin-metrics --no-verify-jwt
 * Secret requerido: ADMIN_USER_IDS = <tu-user-id-uuid>  (coma-separado si hay más de uno)
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ['https://crescen.app', 'http://localhost:8081', 'http://localhost:8082', 'http://localhost:19006'];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

// Días de ventana por período. 'all' = sin límite (null).
const PERIOD_DAYS: Record<string, number | null> = { '7': 7, '30': 30, '90': 90, 'all': null };

// ─── Clasificación de cuentas basura ──────────────────────────────────────────
// Pre-Launch de Google Play: nombre.NNNNN@gmail.com con EXACTAMENTE 5 dígitos como
// último segmento del local-part. El [^.\d] antes del punto garantiza que hay un nombre
// real y que los 5 dígitos están acotados por el '.' y el '@' (no son parte de una corrida
// más larga). Así NO caen correos legítimos con puntos/números:
//   juan.perez@gmail.com          → sin dígitos           → NO
//   juan.2024@gmail.com           → 4 dígitos             → NO
//   juan.perez2024@gmail.com      → dígitos pegados a letra→ NO
//   juan.123456@gmail.com         → 6 dígitos             → NO
//   maria.gomez.12345@gmail.com   → .NNNNN final de 5     → SÍ (prelaunch)
const RE_PRELAUNCH = /[^.\d]\.\d{5}@gmail\.com$/;
const CLOUDTESTLAB = '@cloudtestlabaccounts.com';

type JunkReason = 'prueba_propia' | 'cloudtestlab' | 'google_prelaunch' | null;

// Dominios de nuestras propias cuentas de prueba. @crescen.apo NO es un error acá: es un
// typo real que existe en la base (contact@crescen.apo, "apo" por "app") y también es nuestra.
const OWN_TEST_SUBSTR = ['@test', '@example'];
const OWN_TEST_DOMAINS = ['@crescen.app', '@crescen.apo'];

// Devuelve el motivo de descarte, o null si es una cuenta legítima.
function junkReason(emailRaw: string | null | undefined): JunkReason {
  const email = (emailRaw ?? '').trim().toLowerCase();
  if (!email) return null;
  if (OWN_TEST_SUBSTR.some(s => email.includes(s))) return 'prueba_propia';
  if (OWN_TEST_DOMAINS.some(d => email.endsWith(d))) return 'prueba_propia';
  if (email.endsWith(CLOUDTESTLAB)) return 'cloudtestlab';
  if (RE_PRELAUNCH.test(email)) return 'google_prelaunch';
  return null;
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);

  // ─── Gate 1: sesión válida ──────────────────────────────────────────────────
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json(401, { error: "No autenticado" });
  const token = authHeader.replace("Bearer ", "");
  const { data: { user } } = await supabase.auth.getUser(token);
  if (!user) return json(401, { error: "No autenticado" });

  // ─── Gate 2: admin por user_id (secret) ─────────────────────────────────────
  const adminIds = (Deno.env.get("ADMIN_USER_IDS") ?? "").split(",").map(s => s.trim()).filter(Boolean);
  if (!adminIds.includes(user.id)) return json(403, { error: "No autorizado" });

  // ─── Input: solo el período (enum validado, nunca SQL) ──────────────────────
  let period = '30';
  try {
    const body = await req.json();
    if (body && typeof body.period === 'string' && body.period in PERIOD_DAYS) period = body.period;
  } catch { /* body opcional → default 30 */ }
  const newUsersDays = PERIOD_DAYS[period]; // ventana para "usuarios nuevos"

  // Para NO crear objetos nuevos (menos superficie), se consultan las vistas de monitoreo
  // YA EXISTENTES (funnel_activacion / funnel_activacion_totales, scripts/migration_vistas_monitoreo.sql)
  // + tablas con COUNT sin columnas personales. Todas las queries son FIJAS acá; el único input
  // del cliente es `period` (enum validado arriba). Nada de SQL del cliente.
  //
  // Cada métrica se calcula de forma AISLADA: si una vista no existe o una query falla, esa
  // métrica queda en null y el resto del panel igual carga (no se tira todo el request por una).
  const sinceIso = newUsersDays != null
    ? new Date(Date.now() - newUsersDays * 86400000).toISOString()
    : null;
  const activeSinceIso = new Date(Date.now() - 7 * 86400000).toISOString(); // activos: ventana fija 7d

  // Corre una promesa y devuelve null si falla (en vez de tumbar todo el request).
  async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
    try { return await fn(); } catch (e) { console.error('[admin-metrics] subquery fail', (e as Error)?.message); return null; }
  }

  // FUENTE ÚNICA de usuarios: funnel_activacion (1 fila por usuario de auth.users, con email +
  // fecha_registro + completo_onboarding). El email se usa SOLO acá para clasificar basura y
  // construir el set de user_ids a excluir; NUNCA se devuelve. De acá salen totales, nuevos,
  // onboarding y el desglose de descartadas — sin depender de es_cuenta_prueba (que solo veía
  // @test/@example). usuario_id permite excluir las mismas cuentas en subs/wearables/activos.
  const [usersRows, subsByStatus, wearableRows, activeUsers] = await Promise.all([
    safe(async () => (await supabase.from('funnel_activacion')
      .select('usuario_id, email, fecha_registro, completo_onboarding'))
      .data as { usuario_id: string; email: string | null; fecha_registro: string; completo_onboarding: boolean }[] | null),

    // Suscripciones: status + user_id (para excluir basura).
    safe(async () => (await supabase.from('subscriptions').select('status, user_id')).data as { status: string; user_id: string }[] | null),

    // Wearable: wearable_model + id (profiles.id = user_id; para excluir basura).
    safe(async () => (await supabase.from('profiles').select('id, wearable_model')).data as { id: string; wearable_model: string | null }[] | null),

    // Activos (comida en 7d): user_id. Set client-side, excluyendo basura.
    safe(async () => (await supabase.from('app_events').select('user_id')
      .in('event', ['food_registered', 'tray_registered']).gte('created_at', activeSinceIso)).data as { user_id: string }[] | null),
  ]);

  // ── Clasificar usuarios: set de ids basura + conteo por motivo + lista de legítimos ──
  const junkIds = new Set<string>();
  const descartadas = { prueba_propia: 0, cloudtestlab: 0, google_prelaunch: 0, total: 0 };
  let usuarios: { totales: number | null; nuevos_periodo: number | null; nuevos_periodo_dias: number | null };
  let onboarding: { completaron: number | null; abandonaron: number | null };

  if (usersRows) {
    const legit: { fecha_registro: string; completo_onboarding: boolean }[] = [];
    for (const u of usersRows) {
      const reason = junkReason(u.email);
      if (reason) {
        junkIds.add(u.usuario_id);
        descartadas[reason]++;
        descartadas.total++;
      } else {
        legit.push({ fecha_registro: u.fecha_registro, completo_onboarding: u.completo_onboarding });
      }
    }
    const nuevos = sinceIso
      ? legit.filter(r => r.fecha_registro >= sinceIso).length
      : legit.length;
    const completed = legit.filter(r => r.completo_onboarding).length;
    usuarios = { totales: legit.length, nuevos_periodo: nuevos, nuevos_periodo_dias: newUsersDays };
    onboarding = { completaron: completed, abandonaron: legit.length - completed };
  } else {
    // Sin la vista de usuarios no podemos clasificar ni excluir basura en las demás métricas.
    usuarios = { totales: null, nuevos_periodo: null, nuevos_periodo_dias: newUsersDays };
    onboarding = { completaron: null, abandonaron: null };
  }

  // ── Suscripciones (excluyendo basura por user_id) ──
  let suscripciones: Record<string, number | null> = { trial: null, activos: null, cancelados: null };
  if (subsByStatus) {
    const real = subsByStatus.filter(s => !junkIds.has(s.user_id));
    const subsCount = (st: string) => real.filter(s => s.status === st).length;
    suscripciones = {
      trial: subsCount('trial'),
      activos: subsCount('active'),
      cancelados: subsCount('cancelled') + subsCount('expired'),
    };
  }

  // ── Wearables (excluyendo basura por id) ──
  let wearableCounts: Record<string, number> | null = null;
  if (wearableRows) {
    wearableCounts = {};
    for (const w of wearableRows) {
      if (junkIds.has(w.id)) continue;
      const key = w.wearable_model || 'ninguno';
      wearableCounts[key] = (wearableCounts[key] ?? 0) + 1;
    }
  }

  // ── Activos (excluyendo basura por user_id) ──
  const activeUsersCount = activeUsers
    ? new Set(activeUsers.filter(r => !junkIds.has(r.user_id)).map(r => r.user_id)).size
    : null;

  return json(200, {
    period,
    usuarios,
    suscripciones,
    activos_7d: activeUsersCount,
    wearables: wearableCounts ?? {},
    onboarding,
    descartadas,
  });
});
