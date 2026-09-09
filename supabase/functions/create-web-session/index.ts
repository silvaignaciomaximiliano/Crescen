/**
 * Edge function: create-web-session
 *
 * Generates a one-time magic link for the authenticated user.
 * Used by the Android app to open the minimal /suscripcion page with an active session
 * (NOT /app — see redirectTo below for why).
 *
 * Flow:
 * 1. Android app calls this function with its access token
 * 2. Function validates the token, extracts the user's email
 * 3. Generates a magic link via admin.generateLink (one-time use)
 * 4. Returns the action_link URL (built by Supabase, includes hashed_token)
 * 5. App opens the link in the browser → Supabase validates → redirects with session
 *
 * Security:
 * - User is derived from the auth token, NEVER from request body
 * - Magic link is one-time use (Supabase enforces this)
 * - Token expiry controlled by MAILER_OTP_EXP in Supabase (default 1h, recommend 5min)
 * - service_role is used server-side only, never exposed
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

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
    // 1. Extract user from the Authorization header (NOT from body)
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Missing authorization' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const accessToken = authHeader.replace('Bearer ', '');

    // Validate the user's identity via their token
    const userClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser(accessToken);

    if (userError || !user?.email) {
      return new Response(JSON.stringify({ error: 'Invalid or expired token' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // 2. Generate a magic link using admin API (service_role required)
    const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: 'magiclink',
      email: user.email,
      options: {
        // Lands on the minimal /suscripcion page (NOT /app). /app would mount the full
        // SPA + useWhoopAuth, which restores and rotates the single Whoop token pair —
        // killing the native app's Whoop session. /suscripcion is static: it only shows
        // plans and calls checkout, never touching Whoop.
        redirectTo: 'https://crescen.app/suscripcion',
      },
    });

    if (linkError || !linkData?.properties?.action_link) {
      console.error('generateLink error:', linkError);
      return new Response(JSON.stringify({ error: 'Failed to generate session link' }), {
        status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    // 3. Return the action_link built by Supabase (includes hashed_token, type, redirect_to)
    // This URL is single-use and handled entirely by Supabase Auth
    return new Response(JSON.stringify({ url: linkData.properties.action_link }), {
      status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
    });

  } catch (e) {
    console.error('create-web-session error:', e);
    return new Response(JSON.stringify({ error: 'Internal error' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
