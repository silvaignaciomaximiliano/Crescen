/**
 * measure-whoop-consolidation.mjs — Vía A / Parte B
 *
 * Compares the CURRENT Whoop cycle value (score_state + kilojoule, fetched live
 * from the Whoop API today) against the calories_burned we STORED in
 * wearable_daily_metrics for each day in the range.
 *
 * What it proves (and what it does NOT):
 * - If current Whoop kcal == stored kcal for every day → the value we captured
 *   (at/after the 8h window) was already final. This proves the window is
 *   SUFFICIENT — never that it is EXCESSIVE. It does NOT prove the value was
 *   already final at 2h or 4h; only that by the time we stored it, it was.
 *   Measuring whether a SHORTER window would also be safe requires sampling the
 *   cycle earlier (Vía B: whoop_consolidation_samples), not this comparison.
 * - If they DIFFER on some day → Whoop kept adjusting the cycle after we stored →
 *   the window is doing something and cannot simply be removed.
 *
 * This is READ-ONLY. It does not write to the DB, does not touch closure, does
 * not change the window. Pure measurement.
 *
 * ─── HOW TO RUN ──────────────────────────────────────────────────────────────
 *   node scripts/measure-whoop-consolidation.mjs
 *
 * Requires Node 20+ (uses built-in globalThis.crypto.subtle for AES-GCM decrypt).
 *
 * Env vars needed (NEVER hardcode tokens — the script reads them):
 *   TEST_EMAIL      your Crescen account email (the one with the Whoop connection)
 *   TEST_PASSWORD   your Crescen account password
 * Optional:
 *   RANGE_FROM      default '2026-08-21'
 *   RANGE_TO        default '2026-09-06'
 *
 * On Windows cmd, set them for the session before running:
 *   set TEST_EMAIL=you@example.com
 *   set TEST_PASSWORD=yourpassword
 *   node scripts/measure-whoop-consolidation.mjs
 *
 * The Whoop tokens are NOT provided by you — the script reads profiles.whoop_tokens_enc
 * from the DB (RLS-scoped to your own row) and decrypts them locally with your user id,
 * exactly like the app does. If the access token is near expiry it refreshes it via the
 * same whoop-token proxy the app uses. No token is ever printed.
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://fwjuueqfycfvitunesto.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ3anV1ZXFmeWNmdml0dW5lc3RvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA4ODAwOTksImV4cCI6MjA5NjQ1NjA5OX0.DWdgDV6HLVoTdLtc1G7Rl4ulQRsuMOhMW81R-bI5ZL0';
const PROXY = `${SUPABASE_URL}/functions/v1/whoop-token`;

const TEST_EMAIL = process.env.TEST_EMAIL;
const TEST_PASSWORD = process.env.TEST_PASSWORD;
const RANGE_FROM = process.env.RANGE_FROM || '2026-08-21';
const RANGE_TO = process.env.RANGE_TO || '2026-09-06';

if (!TEST_EMAIL || !TEST_PASSWORD) {
  console.error('Missing TEST_EMAIL / TEST_PASSWORD env vars. See header of this file.');
  process.exit(1);
}

// ─── AES-GCM decrypt (mirrors src/lib/crypto.ts, Web Crypto path) ────────────
function keyBytes(userId) {
  return new TextEncoder().encode(userId.padEnd(32, '0').slice(0, 32));
}
function toArrayBuffer(arr) {
  const ab = new ArrayBuffer(arr.byteLength);
  new Uint8Array(ab).set(arr);
  return ab;
}
async function aesDecrypt(b64, userId) {
  const raw = Uint8Array.from(Buffer.from(b64, 'base64'));
  if (raw.length < 28) throw new Error(`aesDecrypt: input too short (${raw.length} bytes)`);
  const iv = raw.slice(0, 12);
  const ct = raw.slice(12);
  const key = await crypto.subtle.importKey('raw', toArrayBuffer(keyBytes(userId)), { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(pt);
}

// ─── Local copy of cycleToDateKey (src/utils/dateKeys.ts) ────────────────────
// Whoop "day" = cycle.start + 12h → local date. Must match so we align cycles to
// the same metric_date the app used.
function cycleToDateKey(cycleStart) {
  const cycleDate = new Date(new Date(cycleStart).getTime() + 12 * 3600 * 1000);
  const offset = cycleDate.getTimezoneOffset();
  const local = new Date(cycleDate.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}

const kjToKcal = (kj) => (kj != null ? Math.round(kj / 4.184) : null);

async function refreshIfNeeded(tokens) {
  // Refresh if expiring within 5 min. Returns the (possibly new) access token.
  if (tokens.expiresAt && tokens.expiresAt > Date.now() + 5 * 60 * 1000) {
    return tokens.accessToken;
  }
  const res = await fetch(PROXY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }),
  });
  if (!res.ok) {
    console.warn(`  Token refresh failed (${res.status}). Trying the stored access token as-is.`);
    return tokens.accessToken;
  }
  const data = await res.json();
  return data.access_token || tokens.accessToken;
}

async function fetchAllCyclesInRange(accessToken, fromKey, toKey) {
  // Whoop /cycle supports start/end ISO + limit(≤25) + nextToken pagination.
  // Pad range by a day on each side so boundary cycles (start+12h) are included.
  const start = new Date(fromKey + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - 1);
  const end = new Date(toKey + 'T23:59:59Z');
  end.setUTCDate(end.getUTCDate() + 1);

  const cycles = [];
  let nextToken = null;
  do {
    const params = new URLSearchParams({ start: start.toISOString(), end: end.toISOString(), limit: '25' });
    if (nextToken) params.set('nextToken', nextToken);
    const path = `/cycle?${params.toString()}`;
    const res = await fetch(`${PROXY}?action=api&path=${encodeURIComponent(path)}`, {
      headers: { 'x-whoop-token': accessToken },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Whoop /cycle failed: ${res.status} ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    (data.records || []).forEach((c) => cycles.push(c));
    nextToken = data.next_token || null;
  } while (nextToken);
  return cycles;
}

async function run() {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  console.log('Signing in…');
  const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({ email: TEST_EMAIL, password: TEST_PASSWORD });
  if (signInErr) { console.error('Sign-in failed:', signInErr.message); process.exit(1); }
  const userId = signInData.user.id;
  console.log(`Signed in. userId=${userId}`);

  // 1. Read + decrypt Whoop tokens from profiles (RLS-scoped to own row)
  const { data: profile, error: profErr } = await supabase.from('profiles').select('whoop_tokens_enc').eq('id', userId).single();
  if (profErr || !profile?.whoop_tokens_enc) { console.error('No whoop_tokens_enc in profile.'); process.exit(1); }
  let tokens;
  try {
    tokens = JSON.parse(await aesDecrypt(profile.whoop_tokens_enc, userId));
  } catch (e) { console.error('Failed to decrypt whoop tokens:', e.message); process.exit(1); }

  const accessToken = await refreshIfNeeded(tokens);

  // 2. Fetch current cycles from Whoop
  console.log(`Fetching Whoop cycles ${RANGE_FROM} → ${RANGE_TO}…`);
  const cycles = await fetchAllCyclesInRange(accessToken, RANGE_FROM, RANGE_TO);

  // Map by metric_date (cycle.start + 12h local). Keep the SCORED one if duplicates.
  const whoopByDate = {};
  for (const c of cycles) {
    const key = cycleToDateKey(c.start);
    if (key < RANGE_FROM || key > RANGE_TO) continue;
    const kcal = kjToKcal(c.score?.kilojoule);
    const prev = whoopByDate[key];
    // Prefer a SCORED cycle over a pending one if the same date has both.
    if (!prev || (c.score_state === 'SCORED' && prev.score_state !== 'SCORED')) {
      whoopByDate[key] = { kcal, score_state: c.score_state ?? null, cycle_id: c.id, end: c.end };
    }
  }

  // 3. Stored calories_burned from wearable_daily_metrics
  const { data: stored, error: stErr } = await supabase
    .from('wearable_daily_metrics')
    .select('metric_date, calories_burned')
    .eq('user_id', userId)
    .eq('provider', 'whoop')
    .gte('metric_date', RANGE_FROM)
    .lte('metric_date', RANGE_TO)
    .order('metric_date', { ascending: true });
  if (stErr) { console.error('Failed to read wearable_daily_metrics:', stErr.message); process.exit(1); }

  const storedByDate = {};
  (stored || []).forEach((r) => { storedByDate[r.metric_date] = r.calories_burned != null ? Math.round(Number(r.calories_burned)) : null; });

  // 4. Build the full table across the union of dates
  const allDates = Array.from(new Set([...Object.keys(storedByDate), ...Object.keys(whoopByDate)])).sort();

  console.log('\n=== WHOOP CONSOLIDATION COMPARISON ===');
  console.log('date        stored_kcal  whoop_now_kcal  delta   whoop_score_state');
  console.log('----------  -----------  --------------  ------  -----------------');
  let anyDelta = false;
  for (const d of allDates) {
    const s = storedByDate[d];
    const w = whoopByDate[d];
    const storedStr = s == null ? 'null' : String(s);
    const whoopStr = !w || w.kcal == null ? 'null' : String(w.kcal);
    const delta = s != null && w && w.kcal != null ? w.kcal - s : null;
    if (delta != null && delta !== 0) anyDelta = true;
    const deltaStr = delta == null ? '—' : (delta > 0 ? `+${delta}` : String(delta));
    const stateStr = w ? (w.score_state ?? 'null') : 'no-cycle';
    console.log(
      `${d}  ${storedStr.padStart(11)}  ${whoopStr.padStart(14)}  ${deltaStr.padStart(6)}  ${stateStr}`
    );
  }

  console.log('\n=== VERDICT ===');
  if (!anyDelta) {
    console.log('No day differs: the value we stored equals the current Whoop value on every day.');
    console.log('→ The 8h window is SUFFICIENT — by the time we stored the value it was final.');
    console.log('  This does NOT prove the window is excessive: it says nothing about whether the');
    console.log('  value was already final at 2h/4h. To test a shorter window, sample earlier (Vía B).');
  } else {
    console.log('At least one day differs: Whoop kept adjusting the cycle after we stored our value.');
    console.log('→ The window is doing something on those days. Do NOT remove it without accounting for them.');
  }

  await supabase.auth.signOut();
}

run().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
