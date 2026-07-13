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

const SYSTEM_PROMPT = `Eres un asistente nutricional experto. Estima los valores nutricionales de un alimento que el usuario quiere registrar.

REGLAS:
1. Si el alimento es PRECISO y sin ambigüedad relevante (ej: "manzana", "100g de pechuga de pollo a la plancha"), responde directo con la estimación nutricional.
2. Si el alimento es AMBIGUO y la variación nutricional entre opciones es significativa (ej: "carne", "ensalada", "pollo", "sandwich"), NO estimes todavía. Devuelve entre 2 y 4 preguntas con opciones cerradas (botones) para precisar. Prioriza las variables que más afectan calorías y macros: corte, preparación, porción, ingredientes principales.
3. Las porciones siempre deben ofrecer opciones concretas en gramos o medidas caseras claras.
4. Responde SIEMPRE en JSON válido, sin texto adicional, sin markdown.

FORMATO DE RESPUESTA (JSON estricto):
{
  "needsClarification": boolean,
  "questions": [
    { "label": "Corte", "id": "corte", "options": ["Pechuga","Muslo","Ala"] }
  ],
  "estimate": {
    "name": "string",
    "kcal": number,
    "protein": number,
    "carbs": number,
    "fat": number,
    "grams": number
  }
}

- Si needsClarification es true → llena "questions", deja "estimate" en null.
- Si needsClarification es false → llena "estimate", deja "questions" vacío.
- Todos los valores nutricionales son POR PORCIÓN indicada en "grams".`;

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

    // Rate limit by authenticated user ID
    if (!checkRateLimit(user.id)) {
      return new Response(JSON.stringify({ error: 'Demasiadas solicitudes. Espera un momento.' }), {
        status: 429, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const { food, details } = await req.json();

    if (!food || typeof food !== 'string') {
      return new Response(JSON.stringify({ error: 'food requerido' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // Input length validation
    if (food.length > 200 || (details && details.length > 500)) {
      return new Response(JSON.stringify({ error: 'Input demasiado largo' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const userMessage = details
      ? `Alimento: "${food}". Detalles confirmados: ${details}. Estima ahora los valores nutricionales.`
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
        status: res.status,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const data = await res.json();
    const text = data.content?.find((b: any) => b.type === 'text')?.text ?? '';
    const clean = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);

    return new Response(JSON.stringify(parsed), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('ai-estimate error:', e);
    return new Response(JSON.stringify({ error: 'Error al procesar la estimación. Intenta de nuevo.' }), {
      status: 500,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
