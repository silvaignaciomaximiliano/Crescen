/**
 * Edge function: ai-classify
 *
 * Classifies user_foods that have tipo = null into the 15 closed categories.
 * Separated from ai-estimate to avoid regressions in the estimation flow.
 *
 * Accepts a batch of food IDs, classifies each, writes results directly to user_foods.
 * If classification is uncertain, leaves tipo as null (never assigns a wrong value).
 *
 * Called by the app in background after food registration, and can also be called
 * manually to process existing unclassified records.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { checkRateLimit } from '../_shared/rateLimit.ts';

const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

// Effective per-user/min limit (real, DB-backed). Background/deferred flow, not
// interactive — 10 is ample for real use, tight for abuse.
const RATE_LIMIT_MAX = 10;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const VALID_TIPOS = [
  'Carne', 'Pescado y mariscos', 'Huevo', 'Lácteo', 'Fruta', 'Verdura',
  'Cereal', 'Legumbre', 'Fruto seco', 'Grasa', 'Bebida', 'Alcohol',
  'Preparación', 'Snack', 'Azúcar y dulces',
];

const SYSTEM_PROMPT = `Eres un clasificador de alimentos. Tu única tarea es asignar UNA categoría del vocabulario cerrado a cada alimento.

CATEGORÍAS VÁLIDAS (exactamente una):
Carne, Pescado y mariscos, Huevo, Lácteo, Fruta, Verdura, Cereal, Legumbre, Fruto seco, Grasa, Bebida, Alcohol, Preparación, Snack, Azúcar y dulces

REGLAS:
1. "Preparación" es para platos compuestos (cazuela, sándwich, pizza, sushi, ensalada mixta).
2. "Snack" es para alimentos empaquetados de consumo rápido (papas fritas, galletas, barras).
3. "Azúcar y dulces" es para dulces, mermeladas, miel, azúcar, chocolates.
4. La categoría es del INGREDIENTE PRINCIPAL, no del formato (yogur es Lácteo aunque venga en envase de plástico).
5. Si NO puedes clasificar con confianza (nombre incomprensible, ambiguo o insuficiente), responde null para ese alimento.
6. Responde SIEMPRE en JSON válido, sin texto adicional.

FORMATO DE ENTRADA: array de objetos {id, subtipo, preparacion, marca}
FORMATO DE RESPUESTA: array de objetos {id, tipo} donde tipo es una categoría válida o null.

Ejemplo:
Input: [{"id":"a1","subtipo":"Pechuga de Pollo","preparacion":"Plancha","marca":null}]
Output: [{"id":"a1","tipo":"Carne"}]`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  try {
    // Authenticate user
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Missing authorization' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const accessToken = authHeader.replace('Bearer ', '');
    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: { user }, error: authErr } = await supabase.auth.getUser(accessToken);

    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Rate limit (DB-backed, fail-open)
    if (!(await checkRateLimit(supabase, user.id, 'ai-classify', RATE_LIMIT_MAX))) {
      return new Response(JSON.stringify({ error: 'Rate limited' }), {
        status: 429, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    // Mode 1: specific IDs from app. Mode 2: batch all unclassified for this user.
    let foodIds: string[] = body.food_ids || [];
    const batchAll = body.batch_all === true;

    // Fetch foods to classify
    let query = supabase
      .from('user_foods')
      .select('id, subtipo, preparacion, marca')
      .eq('user_id', user.id)
      .is('tipo', null);

    if (!batchAll && foodIds.length > 0) {
      query = query.in('id', foodIds);
    }

    const { data: foods, error: fetchErr } = await query.limit(50);

    if (fetchErr || !foods || foods.length === 0) {
      return new Response(JSON.stringify({ ok: true, classified: 0, skipped: 0 }), {
        status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Build prompt input
    const promptItems = foods.map(f => ({
      id: f.id,
      subtipo: f.subtipo,
      preparacion: f.preparacion,
      marca: f.marca,
    }));

    // Call Anthropic
    const aiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 2000,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: JSON.stringify(promptItems) }],
      }),
    });

    if (!aiRes.ok) {
      const errText = await aiRes.text();
      console.error('ai-classify Anthropic error:', aiRes.status, errText);
      return new Response(JSON.stringify({ error: 'AI classification failed' }), {
        status: 502, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const aiData = await aiRes.json();
    const text = aiData.content?.find((b: any) => b.type === 'text')?.text ?? '';
    const clean = text.replace(/```json|```/g, '').trim();

    let results: { id: string; tipo: string | null }[];
    try {
      results = JSON.parse(clean);
    } catch {
      console.error('ai-classify JSON parse failed:', text.slice(0, 500));
      return new Response(JSON.stringify({ error: 'AI responded in invalid format' }), {
        status: 502, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    if (!Array.isArray(results)) {
      console.error('ai-classify: response is not an array');
      return new Response(JSON.stringify({ error: 'AI responded in invalid format' }), {
        status: 502, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Write results: only update records where tipo is valid
    let classified = 0;
    let skipped = 0;
    const unclassifiable: string[] = [];

    for (const result of results) {
      if (!result.id) continue;

      if (result.tipo && VALID_TIPOS.includes(result.tipo)) {
        // Valid classification → write to DB (tipo only, NOT normalized_key)
        const { error: updateErr } = await supabase
          .from('user_foods')
          .update({ tipo: result.tipo, updated_at: new Date().toISOString() })
          .eq('id', result.id)
          .eq('user_id', user.id); // Safety: only own foods

        if (!updateErr) classified++;
        else skipped++;
      } else {
        // null or invalid → leave as-is, report for monitoring
        skipped++;
        const food = foods.find(f => f.id === result.id);
        if (food) unclassifiable.push(`${food.subtipo} (${food.marca || 'sin marca'})`);
      }
    }

    // Report unclassifiable items for vocabulary monitoring
    if (unclassifiable.length > 0) {
      console.warn(`[ai-classify] ${unclassifiable.length} items unclassifiable for user ${user.id}: ${unclassifiable.join(', ')}`);
    }

    return new Response(JSON.stringify({ ok: true, classified, skipped, total: foods.length }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });

  } catch (e) {
    console.error('ai-classify error:', e);
    return new Response(JSON.stringify({ error: 'Internal error' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
