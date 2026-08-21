import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const SUPABASE_URL      = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY      = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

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

// Rate limiting by user ID
const rateLimits = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_MAX = 20;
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

const VALID_TIPOS = [
  'Carne', 'Pescado y mariscos', 'Huevo', 'Lácteo', 'Fruta', 'Verdura',
  'Cereal', 'Legumbre', 'Fruto seco', 'Grasa', 'Bebida', 'Alcohol',
  'Preparación', 'Snack', 'Azúcar y dulces',
];

const SYSTEM_PROMPT = `Eres un asistente nutricional experto. Tu tarea es estimar los valores nutricionales de un alimento que el usuario quiere registrar.

REGLAS:
1. Si el alimento es PRECISO y sin ambigüedad relevante (ej: "manzana", "100g de pechuga de pollo a la plancha"), responde directo con la estimación.
2. Si el alimento es AMBIGUO y la variación nutricional entre opciones es significativa (ej: "carne", "ensalada", "pollo", "sandwich"), NO estimes todavía. Devuelve entre 2 y 4 preguntas con opciones cerradas para precisar.
3. Las porciones siempre deben ofrecer opciones concretas en gramos o medidas caseras claras.
4. Responde SIEMPRE en JSON válido, sin texto adicional, sin markdown.

CAMPOS ESTRUCTURADOS OBLIGATORIOS:
"tipo" → UNO de: Carne, Pescado y mariscos, Huevo, Lácteo, Fruta, Verdura, Cereal, Legumbre, Fruto seco, Grasa, Bebida, Alcohol, Preparación, Snack, Azúcar y dulces
"subtipo" → nombre en Title Case. Cortes: "{Corte} de {Animal}". Sin marca. Sin preparación. Singular salvo plurales naturales.
"preparacion" → Reutiliza: Estándar, Plancha, Horno, Vapor, Frito, Crudo, Cocido, Parrilla, Olla, Sartén, Asada, Natural, Fresco, Fresca, Duro, Revuelto, Pochado, Salteado, Rebanada. Si no aplica: "Estándar".
"marca" → solo si el usuario nombró marca. Si no, null.
"gramos" → porción consumida.
"unit" → "g" para sólidos/semisólidos, "ml" para líquidos que se beben o miden en volumen (jugos, leche, café, té, agua, gaseosas, batidos). Sopas, cremas, yogures y purés son "g" (se comen con cuchara).
"kcal100"/"prot100"/"carb100"/"fat100" → valores POR 100g (o por 100ml si unit es "ml").

FORMATO JSON:
{
  "needsClarification": boolean,
  "questions": [{ "label": "string", "id": "string", "options": ["string"] }],
  "estimate": { "tipo": "string", "subtipo": "string", "preparacion": "string", "marca": "string|null", "gramos": number, "unit": "g"|"ml", "kcal100": number, "prot100": number, "carb100": number, "fat100": number }
}
- needsClarification true → questions filled, estimate null.
- needsClarification false → estimate filled, questions empty.`;

serve(async (req) => {
  const CORS = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  try {
    // Authenticate user
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'No autenticado' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Rate limit
    if (!checkRateLimit(user.id)) {
      return new Response(JSON.stringify({ error: 'Demasiadas solicitudes. Espera un momento.' }), {
        status: 429, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const { food, details } = await req.json();

    if (!food || typeof food !== 'string') {
      return new Response(JSON.stringify({ error: 'food requerido' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    if (food.length > 200 || (details && details.length > 500)) {
      return new Response(JSON.stringify({ error: 'Input demasiado largo' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const userMessage = details
      ? `Alimento: "${food}". Detalles confirmados: ${details}. Estima ahora.`
      : `Alimento a registrar: "${food}"`;

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 1000,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userMessage }],
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return new Response(JSON.stringify({ error: err }), {
        status: res.status, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const data = await res.json();
    const text = data.content?.find((b: any) => b.type === 'text')?.text ?? '';
    const clean = text.replace(/```json|```/g, '').trim();

    let parsed: any;
    try {
      parsed = JSON.parse(clean);
    } catch (parseErr) {
      console.error('ai-estimate JSON parse failed. Raw text:', text.slice(0, 500));
      return new Response(JSON.stringify({ error: 'La IA respondió en un formato no válido. Intenta de nuevo.' }), {
        status: 502, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Validate tipo if estimate is present
    if (parsed.estimate && parsed.estimate.tipo) {
      if (!VALID_TIPOS.includes(parsed.estimate.tipo)) {
        parsed.estimate.tipo = 'Preparación';
      }
    }

    // Normalize unit field — default to 'g' if missing or unexpected
    if (parsed.estimate) {
      const u = parsed.estimate.unit;
      if (u !== 'g' && u !== 'ml') {
        parsed.estimate.unit = 'g';
      }
    }

    // Backward compatibility: ensure legacy fields exist for older app versions (build ≤58).
    // The model might respond with different field names depending on how it interprets the prompt.
    // We normalize everything here to guarantee both formats are present.
    if (parsed.estimate) {
      const e = parsed.estimate;

      // Ensure 'name' exists (legacy field)
      if (!e.name) {
        e.name = e.subtipo || food;
      }

      // Ensure 'grams' exists (legacy uses 'grams', new uses 'gramos')
      if (e.grams === undefined && e.gramos !== undefined) e.grams = e.gramos;
      if (e.gramos === undefined && e.grams !== undefined) e.gramos = e.grams;

      const portion = e.grams ?? e.gramos;

      // If we have per-100g values, derive per-portion legacy fields
      if (e.kcal100 !== undefined) {
        const factor = (portion || 100) / 100;
        e.kcal = Math.round(e.kcal100 * factor);
        e.protein = Math.round((e.prot100 ?? 0) * factor);
        e.carbs = Math.round((e.carb100 ?? 0) * factor);
        e.fat = Math.round((e.fat100 ?? 0) * factor);
        if (!e.grams) e.grams = portion || 100;
      }
      // If we DON'T have per-100g but have per-portion (model used old format), derive per-100g
      else if (e.kcal !== undefined && portion) {
        const factor = 100 / portion;
        e.kcal100 = Math.round(e.kcal * factor);
        e.prot100 = Math.round((e.protein ?? 0) * factor);
        e.carb100 = Math.round((e.carbs ?? 0) * factor);
        e.fat100 = Math.round((e.fat ?? 0) * factor);
        e.gramos = portion;
      }

      // Validate: essential fields must be present and not NaN
      const essentials = [e.kcal, e.protein, e.carbs, e.fat, e.grams];
      const missing = essentials.some(v => v === undefined || v === null || Number.isNaN(v));
      if (missing) {
        console.error('ai-estimate incomplete after normalization:', JSON.stringify(e));
        return new Response(JSON.stringify({ error: 'La estimación llegó incompleta. Intenta de nuevo.' }), {
          status: 502, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response(JSON.stringify(parsed), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('ai-estimate error:', e);
    return new Response(JSON.stringify({ error: 'Error al procesar la estimación. Intenta de nuevo.' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
