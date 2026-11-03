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
 *
 * ─── QUÉ DEVUELVE ─────────────────────────────────────────────────────────────
 * El input `period` ∈ {hoy, 7, 30, 90, all}. Hay DOS clases de métrica:
 *
 * VENTANA (siguen el período, incluido 'hoy' = día en curso hora Chile):
 *  - usuarios.nuevos_periodo: altas en la ventana.
 *  - activos: distinct users que registraron comida en la ventana (ANTES era fijo 7d).
 *  - comidas: conteo de registros de comida en la ventana.
 *
 * SNAPSHOT (estado ACTUAL; NO dependen del período — el cliente lo rotula "actual" para que
 * no parezca que ignoran el filtro):
 *  - usuarios.totales: total de cuentas legítimas hoy.
 *  - comercial: trial_vigente / trial_vencido / suscrito_activo (estado actual de cada cuenta).
 *    El trial NO vive en subscriptions (sin fila active → trial o vencido según los 7 días desde
 *    la confirmación de email). Ver TRIAL abajo.
 *  - suscripciones_detalle: activos por plan + canal.
 *  - embudo: registrados → onboarding → wearable → 1ª comida → volvió (acumulado histórico).
 *  - wearables: distribución por profiles.wearable_model.
 *  - descartadas: cuentas basura por motivo.
 *
 * NOTA: la vista rica "HOY" separada (abrieron/errores/etc.) se removió — 'hoy' pasó a ser un
 * filtro más del selector de período, no una sección aparte.
 *
 * ─── TRIAL (7 días) — DEBE COINCIDIR CON LA APP ───────────────────────────────
 * El criterio es el MISMO que usa el cliente (src/domain/subscription/trialAnchor.ts) y el
 * que replica ai-coach/index.ts: TRIAL_DAYS=7, ancla = email_confirmed_at (fallback created_at),
 * díasDesdeAncla = floor((now - ancla)/86400000), trial vigente si díasDesdeAncla < 7.
 * Deno no puede importar de src/, así que se REPLICA inline (misma situación que ai-coach).
 * Si cambia TRIAL_DAYS o el ancla, actualizar trialAnchor.ts + ai-coach + ESTO + sus tests.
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

// Períodos del selector. El valor es la cantidad de días de la ventana:
//   'hoy'  → ventana = el día en curso (hora Chile; se resuelve abajo, NO por días).
//   '7/30/90' → últimos N días.
//   'all'  → sin límite.
// Las métricas de VENTANA (nuevos, activos, comidas) usan esto. Las de SNAPSHOT (totales,
// comercial, suscripciones, wearables, embudo, descartadas) son estado ACTUAL y NO dependen del
// período — sus títulos lo dicen ("actual") para que no parezca que ignoran el filtro.
const PERIOD_DAYS: Record<string, number | null> = { 'hoy': 0, '7': 7, '30': 30, '90': 90, 'all': null };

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

// ─── LISTAS EXPLÍCITAS de correos sueltos a excluir (además de los patrones de arriba) ──
// Para casos que NO caen en ningún patrón: cuentas de prueba propias en dominios ajenos
// (gmail, etc.) y cuentas de Google/lab que no siguen el formato nombre.NNNNN@gmail.com.
// AMPLIAR ACÁ cuando aparezca otro caso suelto (todo en minúsculas; se compara lowercased).
const OWN_TEST_EMAILS = new Set<string>([
  'crescenapp@gmail.com',          // cuenta de prueba propia (gmail, no cae en @crescen.app)
]);
const GOOGLE_LAB_EMAILS = new Set<string>([
  'teamguardiandummy03@gmail.com', // cuenta de Google que no sigue el patrón prelaunch
]);

// Devuelve el motivo de descarte, o null si es una cuenta legítima.
function junkReason(emailRaw: string | null | undefined): JunkReason {
  const email = (emailRaw ?? '').trim().toLowerCase();
  if (!email) return null;
  // Listas explícitas primero (casos sueltos que no caen en patrones).
  if (OWN_TEST_EMAILS.has(email)) return 'prueba_propia';
  if (GOOGLE_LAB_EMAILS.has(email)) return 'cloudtestlab';
  // Patrones.
  if (OWN_TEST_SUBSTR.some(s => email.includes(s))) return 'prueba_propia';
  if (OWN_TEST_DOMAINS.some(d => email.endsWith(d))) return 'prueba_propia';
  if (email.endsWith(CLOUDTESTLAB)) return 'cloudtestlab';
  if (RE_PRELAUNCH.test(email)) return 'google_prelaunch';
  return null;
}

// ─── TRIAL — réplica EXACTA de src/domain/subscription/trialAnchor.ts ─────────
// (Deno no importa de src/; misma réplica que ai-coach/index.ts). NO reimplementar distinto.
const TRIAL_DAYS = 7;
// True si el trial sigue vigente para una cuenta SIN suscripción active.
function trialVigente(emailConfirmedAt: string | null | undefined, createdAt: string, nowMs: number): boolean {
  const confirmed = emailConfirmedAt ? Date.parse(emailConfirmedAt) : NaN;
  const anchor = Number.isNaN(confirmed) ? Date.parse(createdAt) : confirmed;
  const diasDesdeAncla = Number.isNaN(anchor) ? Infinity : Math.floor((nowMs - anchor) / 86400000);
  return diasDesdeAncla < TRIAL_DAYS;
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
  const periodDays = PERIOD_DAYS[period]; // 0 = hoy · N = últimos N días · null = todo

  const nowMs = Date.now();

  // ─── Inicio del DÍA EN CURSO en hora local de Chile (America/Santiago) ──────
  // Chile tiene DST; no hardcodeamos el offset. Derivamos la fecha calendario de Santiago con
  // Intl y armamos el instante UTC de su medianoche usando el offset real de esa zona HOY.
  const chileDateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date()); // 'YYYY-MM-DD' en hora Chile
  const chileOffsetMin = (() => {
    const now = new Date();
    const utc = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }));
    const scl = new Date(now.toLocaleString('en-US', { timeZone: 'America/Santiago' }));
    return Math.round((utc.getTime() - scl.getTime()) / 60000); // + si Santiago va detrás de UTC
  })();
  const todayStartUtcMs = Date.parse(`${chileDateParts}T00:00:00Z`) + chileOffsetMin * 60000;
  const todayStartIso = new Date(todayStartUtcMs).toISOString();

  // Inicio de la VENTANA del período seleccionado (null = sin límite / 'all').
  //   'hoy' (periodDays 0) → medianoche de Chile de hoy.
  //   N días → now − N días.
  const windowSinceIso = period === 'hoy'
    ? todayStartIso
    : periodDays != null
      ? new Date(nowMs - periodDays * 86400000).toISOString()
      : null;

  // Corre una promesa y devuelve null si falla (en vez de tumbar todo el request).
  async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
    try { return await fn(); } catch (e) { console.error('[admin-metrics] subquery fail', (e as Error)?.message); return null; }
  }

  // FUENTE DE USUARIOS: auth.admin.listUsers (id + email + created_at + email_confirmed_at).
  // El email se usa SOLO para clasificar basura; email_confirmed_at + created_at para el trial
  // (mismo criterio que la app). NADA de eso se devuelve: solo conteos. listUsers pagina de a
  // 1000; iteramos hasta vaciar. Si la plataforma tiene <~pocos miles, son 1-2 páginas.
  async function listAllUsers(): Promise<{ id: string; email: string | null; created_at: string; email_confirmed_at: string | null }[] | null> {
    const out: { id: string; email: string | null; created_at: string; email_confirmed_at: string | null }[] = [];
    for (let page = 1; page <= 50; page++) { // tope duro de 50k por seguridad
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) { console.error('[admin-metrics] listUsers', error.message); return out.length ? out : null; }
      const users = data?.users ?? [];
      for (const u of users) out.push({
        id: u.id,
        email: u.email ?? null,
        created_at: u.created_at,
        email_confirmed_at: (u as any).email_confirmed_at ?? null,
      });
      if (users.length < 1000) break; // última página
    }
    return out;
  }

  // Eventos de la VENTANA del período (app_events): event + user_id. Null (= 'all') → sin filtro
  // de fecha. Un solo read alimenta TODAS las métricas de actividad por ventana:
  //   food_registered/tray_registered → activos + comidas
  //   app_opened                      → abrieron
  //   onboarding_completed            → completaron onboarding
  //   *_failed                        → errores (fallos de usuario; crashes NO están acá, van a Sentry)
  const windowEventsQuery = () => {
    // created_at se incluye para la FRECUENCIA de registro (agrupar comidas por día-usuario).
    let q = supabase.from('app_events').select('event, user_id, created_at');
    if (windowSinceIso) q = q.gte('created_at', windowSinceIso);
    return q;
  };

  // Retención D7 (snapshot de COHORTE, NO sigue el período): usuarios registrados hace una semana
  // completa (created_at entre 14 y 7 días atrás) que SIGUEN usando (algún evento en los últimos
  // 7 días). Ventanas fijas por definición de la métrica.
  const cohortStartIso = new Date(nowMs - 14 * 86400000).toISOString(); // hace 14 días
  const cohortEndIso = new Date(nowMs - 7 * 86400000).toISOString();    // hace 7 días
  const last7Iso = cohortEndIso; // "sigue usando" = evento en los últimos 7 días (= desde hace 7d)

  // Fecha 'YYYY-MM-DD' (hora Chile) del inicio de la ventana, para filtrar wearable_daily_metrics
  // por metric_date (columna DATE). 'all' → null (sin límite).
  const windowSinceDate = windowSinceIso
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(windowSinceIso))
    : null;

  const [allUsers, funnelRows, subsRows, wearableRows, windowEvents, wearableWindowRows, subsWindowRows, activeLast7Rows] = await Promise.all([
    safe(listAllUsers),

    // Flags del embudo por usuario (vista existente; email solo para doble-chequeo de basura).
    safe(async () => (await supabase.from('funnel_activacion')
      .select('usuario_id, email, completo_onboarding, conecto_wearable, registro_comida, volvio_alguna_vez'))
      .data as { usuario_id: string; email: string | null; completo_onboarding: boolean; conecto_wearable: boolean; registro_comida: boolean; volvio_alguna_vez: boolean }[] | null),

    // Suscripciones: status + user_id + plan + canal (SNAPSHOT: estado actual, no por período).
    safe(async () => (await supabase.from('subscriptions').select('status, user_id, plan, payment_channel')).data as { status: string; user_id: string; plan: string | null; payment_channel: string | null }[] | null),

    // Wearable: wearable_model + id (SNAPSHOT: distribución actual, no por período).
    safe(async () => (await supabase.from('profiles').select('id, wearable_model')).data as { id: string; wearable_model: string | null }[] | null),

    // VENTANA — eventos de app_events (todos los tipos; se clasifican client-side). Sigue el filtro.
    safe(async () => (await windowEventsQuery()).data as { event: string; user_id: string; created_at: string }[] | null),

    // VENTANA — usuarios con dato de wearable llegando: filas de wearable_daily_metrics con
    // metric_date >= inicio de la ventana (distinct user client-side). 'all' → sin filtro de fecha.
    safe(async () => {
      let q = supabase.from('wearable_daily_metrics').select('user_id');
      if (windowSinceDate) q = q.gte('metric_date', windowSinceDate);
      return (await q).data as { user_id: string }[] | null;
    }),

    // VENTANA — suscripciones que arrancaron en la ventana (started_at >= inicio). 'all' → sin filtro.
    safe(async () => {
      let q = supabase.from('subscriptions').select('user_id, started_at');
      if (windowSinceIso) q = q.gte('started_at', windowSinceIso);
      return (await q).data as { user_id: string; started_at: string }[] | null;
    }),

    // RETENCIÓN D7 — usuarios DISTINCT con algún evento en los últimos 7 días (ventana FIJA, no
    // sigue el filtro). Se cruza con la cohorte (registrados hace 7–14 días) client-side.
    safe(async () => (await supabase.from('app_events').select('user_id').gte('created_at', last7Iso))
      .data as { user_id: string }[] | null),
  ]);

  // ── Clasificar usuarios: set de ids basura + conteo por motivo + lista de legítimos ──
  // Un usuario legítimo = NO basura. junkIds excluye las mismas cuentas en TODAS las métricas.
  const junkIds = new Set<string>();
  const descartadas = { prueba_propia: 0, cloudtestlab: 0, google_prelaunch: 0, total: 0 };
  const legitUsers: { id: string; created_at: string; email_confirmed_at: string | null }[] = [];

  if (allUsers) {
    for (const u of allUsers) {
      const reason = junkReason(u.email);
      if (reason) {
        junkIds.add(u.id);
        descartadas[reason]++;
        descartadas.total++;
      } else {
        legitUsers.push({ id: u.id, created_at: u.created_at, email_confirmed_at: u.email_confirmed_at });
      }
    }
  }

  // ── Métricas de VENTANA del período (basura excluida; siguen el filtro, incluido 'hoy') ──
  const notJunk = (uid: string) => !junkIds.has(uid);
  const ev = (windowEvents ?? []).filter(e => notJunk(e.user_id));
  const distinctBy = (event: string) => new Set(ev.filter(e => e.event === event).map(e => e.user_id)).size;
  const foodEv = ev.filter(e => e.event === 'food_registered' || e.event === 'tray_registered');

  const activosWindow = windowEvents ? new Set(foodEv.map(e => e.user_id)).size : null; // distinct users con comida
  const comidasWindow = windowEvents ? foodEv.length : null;                             // conteo de registros

  // FRECUENCIA de registro (ventana): comidas/día de un usuario activo CUANDO registra. El
  // denominador son los "días-usuario con registro" (pares user+fecha-Chile con ≥1 comida), NO
  // días calendario — promediar sobre días que el usuario no abrió subestimaría. Da "cuando
  // registra, cuántas ese día". fecha-Chile por evento se deriva de created_at.
  let frecuenciaRegistro: number | null = null;
  if (windowEvents) {
    const userDays = new Set<string>();
    for (const e of foodEv) {
      const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(e.created_at));
      userDays.add(`${e.user_id}|${d}`);
    }
    frecuenciaRegistro = userDays.size > 0 ? Math.round((foodEv.length / userDays.size) * 10) / 10 : 0;
  }
  const abrieronWindow = windowEvents ? distinctBy('app_opened') : null;
  const onboardingWindow = windowEvents ? distinctBy('onboarding_completed') : null;

  // Errores: eventos *_failed de app_events en la ventana (fallos de usuario, NO crashes — esos
  // van a Sentry, no a app_events). Total + desglose por tipo.
  const erroresDetalle: Record<string, number> = {};
  if (windowEvents) {
    for (const e of ev) if (e.event.endsWith('_failed')) erroresDetalle[e.event] = (erroresDetalle[e.event] ?? 0) + 1;
  }
  const erroresTotalWindow = windowEvents ? Object.values(erroresDetalle).reduce((a, b) => a + b, 0) : null;

  // Wearable con datos llegando en la ventana (distinct users; filas de wearable_daily_metrics).
  const wearableDatosWindow = wearableWindowRows
    ? new Set(wearableWindowRows.filter(r => notJunk(r.user_id)).map(r => r.user_id)).size
    : null;

  // Suscritos en la ventana (distinct users con started_at en el rango).
  const suscritosWindow = subsWindowRows
    ? new Set(subsWindowRows.filter(r => notJunk(r.user_id)).map(r => r.user_id)).size
    : null;

  // ── Suscripciones active por user_id (excluyendo basura) → quién es "suscrito_activo" ──
  const activeSubIds = new Set<string>();
  if (subsRows) {
    for (const s of subsRows) {
      if (s.status === 'active' && !junkIds.has(s.user_id)) activeSubIds.add(s.user_id);
    }
  }

  // ── Usuarios: totales + nuevos en el período ──
  let usuarios: { totales: number | null; nuevos_periodo: number | null; nuevos_periodo_dias: number | null };
  // ── Bloque COMERCIAL (SNAPSHOT: estado actual, no sigue el período) ──
  // trial vigente/vencido/suscrito por el criterio de 7 días desde la confirmación (trialVigente,
  // réplica de la app). + último día de prueba, próximos a vencer, y conversión de prueba.
  let comercial: {
    trial_vigente: number | null; trial_vencido: number | null; suscrito_activo: number | null;
    ultimo_dia: number | null; vencen_1_3_dias: number | null;
    conversion_pct: number | null; conversion_num: number | null; conversion_den: number | null;
  };
  // ── Retención D7 (SNAPSHOT de cohorte) ──
  let retencion: { cohorte: number | null; retenidos: number | null; pct: number | null };

  // Días completos desde el ancla del trial (email_confirmed_at, fallback created_at). Mismo
  // ancla que trialVigente, para que "último día"/"vence en N" sean coherentes con vigente/vencido.
  const diasDesdeAncla = (emailConfirmedAt: string | null, createdAt: string): number => {
    const confirmed = emailConfirmedAt ? Date.parse(emailConfirmedAt) : NaN;
    const anchor = Number.isNaN(confirmed) ? Date.parse(createdAt) : confirmed;
    if (Number.isNaN(anchor)) return Infinity; // sin ancla usable → tratar como vencido
    return Math.floor((nowMs - anchor) / 86400000);
  };

  if (allUsers) {
    const nuevos = windowSinceIso ? legitUsers.filter(u => u.created_at >= windowSinceIso).length : legitUsers.length;
    usuarios = { totales: legitUsers.length, nuevos_periodo: nuevos, nuevos_periodo_dias: periodDays };

    let vigente = 0, vencido = 0, suscrito = 0, ultimoDia = 0, vencen13 = 0, convNum = 0, convDen = 0;
    for (const u of legitUsers) {
      const esSuscrito = activeSubIds.has(u.id);
      if (esSuscrito) suscrito++;
      // Conversión de prueba: denominador = trials YA vencidos (día >= 7); numerador = de esos,
      // cuántos están suscritos. "De los que terminaron los 7 días, qué % se suscribió."
      const d = diasDesdeAncla(u.email_confirmed_at, u.created_at);
      if (d >= 7) { convDen++; if (esSuscrito) convNum++; }
      if (esSuscrito) continue; // los suscritos no cuentan como trial vigente/vencido
      if (trialVigente(u.email_confirmed_at, u.created_at, nowMs)) {
        vigente++;
        // Último día = está en el día 7 (día 6 completo cumplido, le queda <1 día).
        if (d === 6) ultimoDia++;
        // Próximos a vencer en 1–3 días = día 4, 5 (vencen en 3, 2 días respectivamente).
        else if (d === 4 || d === 5) vencen13++;
      } else {
        vencido++;
      }
    }
    comercial = {
      trial_vigente: vigente, trial_vencido: vencido, suscrito_activo: suscrito,
      ultimo_dia: ultimoDia, vencen_1_3_dias: vencen13,
      conversion_num: convNum, conversion_den: convDen,
      conversion_pct: convDen > 0 ? Math.round((convNum / convDen) * 1000) / 10 : null,
    };

    // Retención D7: cohorte = legítimos registrados hace 7–14 días; retenidos = de esos, cuántos
    // tienen algún evento en los últimos 7 días (activeLast7Rows). % sobre la cohorte.
    const cohorte = legitUsers.filter(u => u.created_at >= cohortStartIso && u.created_at < cohortEndIso);
    const activos7 = new Set((activeLast7Rows ?? []).filter(r => notJunk(r.user_id)).map(r => r.user_id));
    const retenidos = cohorte.filter(u => activos7.has(u.id)).length;
    retencion = {
      cohorte: cohorte.length,
      retenidos,
      pct: cohorte.length > 0 ? Math.round((retenidos / cohorte.length) * 1000) / 10 : null,
    };
  } else {
    usuarios = { totales: null, nuevos_periodo: null, nuevos_periodo_dias: periodDays };
    comercial = { trial_vigente: null, trial_vencido: null, suscrito_activo: null, ultimo_dia: null, vencen_1_3_dias: null, conversion_pct: null, conversion_num: null, conversion_den: null };
    retencion = { cohorte: null, retenidos: null, pct: null };
  }

  // ── Suscripciones: desglose de los ACTIVE por plan + canal (datos reales; sin período) ──
  // plan: pro | coach | byo. canal: mercadopago | apple. Clave combinada "plan · canal".
  let suscripcionesDetalle: Record<string, number> | null = null;
  if (subsRows) {
    suscripcionesDetalle = {};
    for (const s of subsRows) {
      if (junkIds.has(s.user_id)) continue;
      if (s.status === 'active') {
        const plan = s.plan || 'desconocido';
        const canal = s.payment_channel || 'mercadopago';
        const key = `${plan} · ${canal}`;
        suscripcionesDetalle[key] = (suscripcionesDetalle[key] ?? 0) + 1;
      } else if (s.status === 'billing_retry') {
        // Contar billing_retry como estado propio (no se incluye en active ni expired).
        suscripcionesDetalle['billing_retry'] = (suscripcionesDetalle['billing_retry'] ?? 0) + 1;
      }
    }
  }

  // ── Embudo de activación (todos los pasos de funnel_activacion, basura excluida) ──
  // Pasos acumulativos: registrados ⊇ onboarding ⊇ wearable ⊇ 1ª comida ⊇ volvió. La caída
  // entre pasos la calcula el cliente. "Activos 7d" NO va acá (es ventana móvil, va suelto).
  let embudo: { paso: string; label: string; n: number }[] | null = null;
  if (funnelRows) {
    const real = funnelRows.filter(r => !junkIds.has(r.usuario_id) && junkReason(r.email) === null);
    embudo = [
      { paso: 'registrados', label: 'Registrados', n: real.length },
      { paso: 'onboarding', label: 'Completaron onboarding', n: real.filter(r => r.completo_onboarding).length },
      { paso: 'wearable', label: 'Conectaron wearable', n: real.filter(r => r.conecto_wearable).length },
      { paso: 'primera_comida', label: 'Registraron 1ª comida', n: real.filter(r => r.registro_comida).length },
      { paso: 'volvio', label: 'Volvieron alguna vez', n: real.filter(r => r.volvio_alguna_vez).length },
    ];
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

  return json(200, {
    period,
    period_dias: periodDays, // 0=hoy · N · null=all → el cliente arma el label de ventana
    // Métricas de VENTANA (siguen el período, incluido 'hoy').
    usuarios,                        // totales (snapshot) + nuevos_periodo (ventana)
    activos: activosWindow,          // distinct users con comida en la ventana (antes fijo 7d)
    comidas: comidasWindow,          // conteo de registros de comida en la ventana
    frecuencia_registro: frecuenciaRegistro, // comidas/día-usuario-con-registro (ventana)
    abrieron: abrieronWindow,        // distinct users con app_opened en la ventana
    wearable_con_datos: wearableDatosWindow, // distinct users con dato de wearable en la ventana
    completaron_onboarding: onboardingWindow, // distinct users con onboarding_completed en la ventana
    suscritos: suscritosWindow,      // distinct users con started_at en la ventana
    errores_total: erroresTotalWindow,
    errores_detalle: erroresDetalle,
    // Métricas SNAPSHOT (estado actual, NO siguen el período; el título lo aclara en el cliente).
    comercial,              // + ultimo_dia / vencen_1_3_dias / conversion_*
    retencion,              // D7 de cohorte (registrados hace 7–14d que siguen usando)
    suscripciones_detalle: suscripcionesDetalle ?? {},
    embudo: embudo ?? [],
    wearables: wearableCounts ?? {},
    descartadas,
  });
});
