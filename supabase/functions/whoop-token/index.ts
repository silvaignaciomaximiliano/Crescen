import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const WHOOP_TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token';
const WHOOP_API_BASE  = 'https://api.prod.whoop.com/developer/v2';
const SUPABASE_URL    = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const WHOOP_CLIENT_ID     = Deno.env.get('WHOOP_CLIENT_ID') ?? '';
const WHOOP_CLIENT_SECRET = Deno.env.get('WHOOP_CLIENT_SECRET') ?? '';

const ALLOWED_ORIGINS = ['https://crescen.app', 'http://localhost:8081', 'http://localhost:8082', 'http://localhost:19006'];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-whoop-token',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  };
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const url = new URL(req.url);
  const action = url.searchParams.get('action');

  try {
    const whoopToken = req.headers.get('x-whoop-token') ?? '';

    // API proxy — pass through to Whoop API
    if (action === 'api') {
      if (!whoopToken) {
        return new Response(
          JSON.stringify({ error: 'Missing whoop token' }),
          { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const path = url.searchParams.get('path') || '';
      if (path.includes('..') || path.includes('\\')) {
        return new Response(
          JSON.stringify({ error: 'Invalid path' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const res = await fetch(`${WHOOP_API_BASE}${path}`, {
        headers: { Authorization: `Bearer ${whoopToken}` },
      });
      const data = await res.json();
      return new Response(JSON.stringify(data), {
        status: res.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // OAuth token exchange — Client ID/Secret come from server secrets
    const body = await req.json();
    const { grant_type, code, refresh_token, redirect_uri } = body;

    if (!grant_type) {
      return new Response(
        JSON.stringify({ error: 'Missing grant_type' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!['authorization_code', 'refresh_token'].includes(grant_type)) {
      return new Response(
        JSON.stringify({ error: 'Invalid grant_type' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const params = new URLSearchParams({
      grant_type,
      client_id: WHOOP_CLIENT_ID,
      client_secret: WHOOP_CLIENT_SECRET,
    });

    if (grant_type === 'authorization_code') {
      if (!code || !redirect_uri) {
        return new Response(
          JSON.stringify({ error: 'Missing code or redirect_uri' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      params.set('code', code);
      params.set('redirect_uri', redirect_uri);
    } else if (grant_type === 'refresh_token') {
      if (!refresh_token) {
        return new Response(
          JSON.stringify({ error: 'Missing refresh_token' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      params.set('refresh_token', refresh_token);
    }

    const whoopRes = await fetch(WHOOP_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    const data = await whoopRes.json();
    return new Response(JSON.stringify(data), {
      status: whoopRes.status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (e) {
    return new Response(
      JSON.stringify({ error: 'Internal error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
