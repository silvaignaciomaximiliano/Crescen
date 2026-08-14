/**
 * TEMPORAL — eliminar después del diagnóstico #56-16.
 *
 * Devuelve los últimos 5 ciclos de Whoop crudos, junto con:
 * - metric_date que cycleToDateKey le asignaría
 * - kilojoule → kcal con el factor de la app (kJ / 4.184)
 * - calories_burned actual en wearable_daily_metrics para esa fecha
 *
 * Invocación desde Supabase Dashboard → SQL Editor:
 *   SELECT net.http_post(
 *     url := 'https://fwjuueqfycfvitunesto.supabase.co/functions/v1/debug-whoop-cycles',
 *     headers := '{"Content-Type":"application/json","Authorization":"Bearer <SERVICE_ROLE_KEY>"}'::jsonb,
 *     body := '{"user_id":"<UUID>"}'::jsonb
 *   );
 *
 * O con curl:
 *   curl -X POST https://fwjuueqfycfvitunesto.supabase.co/functions/v1/debug-whoop-cycles \
 *     -H "Authorization: Bearer <SERVICE_ROLE_KEY>" \
 *     -H "Content-Type: application/json" \
 *     -d '{"user_id":"<UUID>"}'
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const WHOOP_API = 'https://api.prod.whoop.com/developer/v1';

// Same logic as src/hooks/useFoodLog.ts cycleToDateKey
function cycleToDateKey(cycleStart: string): string {
  const cycleDate = new Date(new Date(cycleStart).getTime() + 12 * 3600 * 1000);
  // Use Chile timezone (UTC-4) for consistency
  const offset = 4 * 60; // minutes
  const local = new Date(cycleDate.getTime() - offset * 60 * 1000);
  return local.toISOString().split('T')[0];
}

// Decrypt AES-GCM (same as app's aesDecrypt)
async function aesDecrypt(encBase64: string, keyStr: string): Promise<string> {
  const raw = Uint8Array.from(atob(encBase64), c => c.charCodeAt(0));
  const iv = raw.slice(0, 12);
  const data = raw.slice(12);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(keyStr.slice(0, 32).padEnd(32, '0')),
    'AES-GCM',
    false,
    ['decrypt']
  );
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, keyMaterial, data);
  return new TextDecoder().decode(decrypted);
}

serve(async (req) => {
  const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Content-Type': 'application/json',
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const { user_id, access_token } = await req.json();
    if (!user_id && !access_token) {
      return new Response(JSON.stringify({ error: 'user_id or access_token required' }), { status: 400, headers: CORS });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
    let accessToken = access_token;

    // If no direct token, try to decrypt from profile
    if (!accessToken) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('whoop_tokens_enc')
        .eq('id', user_id)
        .single();

      if (!profile?.whoop_tokens_enc) {
        return new Response(JSON.stringify({ error: 'No Whoop tokens found. Pass access_token directly.' }), { status: 404, headers: CORS });
      }

      let tokensJson: string;
      try {
        tokensJson = await aesDecrypt(profile.whoop_tokens_enc, user_id);
      } catch (e) {
        return new Response(JSON.stringify({ error: `Decrypt failed: ${e}` }), { status: 500, headers: CORS });
      }

      const tokens = JSON.parse(tokensJson);
      accessToken = tokens.accessToken || tokens.access_token;
    }

    if (!accessToken) {
      return new Response(JSON.stringify({ error: 'No access_token available' }), { status: 500, headers: CORS });
    }

    const targetUserId = user_id || 'unknown';

    // 3. Call Whoop API: /cycle?limit=5
    const whoopRes = await fetch(`${WHOOP_API}/cycle?limit=5`, {
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });

    if (!whoopRes.ok) {
      const body = await whoopRes.text();
      return new Response(JSON.stringify({ error: `Whoop API ${whoopRes.status}`, body }), { status: 502, headers: CORS });
    }

    const whoopData = await whoopRes.json();
    const cycles = whoopData.records || [];

    // 4. For each cycle, compute metric_date and look up DB value
    const results = [];
    for (const cycle of cycles) {
      const metricDate = cycleToDateKey(cycle.start);
      const kj = cycle.score?.kilojoule ?? null;
      const kcalComputed = kj !== null ? Math.round(kj / 4.184) : null;

      // Look up current DB value
      const { data: dbRow } = await supabase
        .from('wearable_daily_metrics')
        .select('calories_burned, updated_at')
        .eq('user_id', targetUserId)
        .eq('provider', 'whoop')
        .eq('metric_date', metricDate)
        .maybeSingle();

      results.push({
        cycle_id: cycle.id,
        start: cycle.start,
        end: cycle.end,
        score_kilojoule: kj,
        // Computed
        metric_date_assigned: metricDate,
        kcal_from_kj: kcalComputed,
        conversion_factor: '÷ 4.184',
        // DB current state
        db_calories_burned: dbRow?.calories_burned ?? null,
        db_updated_at: dbRow?.updated_at ?? null,
        // Comparison
        difference: (dbRow?.calories_burned != null && kcalComputed != null)
          ? Math.round(dbRow.calories_burned - kcalComputed)
          : null,
      });
    }

    return new Response(JSON.stringify({
      user_id: targetUserId,
      timestamp: new Date().toISOString(),
      note: 'TEMPORAL — eliminar después del diagnóstico #56-16',
      cycles: results,
    }, null, 2), { headers: CORS });

  } catch (e) {
    return new Response(JSON.stringify({ error: `Internal: ${e}` }), { status: 500, headers: CORS });
  }
});
