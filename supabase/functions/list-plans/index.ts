/**
 * Edge function: list-plans
 *
 * Public GET that returns the MercadoPago subscription catalog (name + price only),
 * read from the SAME source checkout uses (_shared/plans.ts). The /suscripcion web
 * page calls this so displayed prices == charged prices.
 *
 * Security: no auth (prices are already public on the landing), no DB, no user input.
 * Returns ONLY plan/name/amount/currency — nothing else.
 */
import { publicPlans } from '../_shared/plans.ts';

// Must include 'apikey' (and x-client-info): the browser sends the apikey header, which
// is non-simple → triggers a CORS preflight. If it's not in Allow-Headers, the browser
// blocks the response and the page shows "No pudimos cargar los planes" — even though
// the endpoint works via curl (curl does no CORS preflight). This was the bug.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

Deno.serve((req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
  return new Response(JSON.stringify({ plans: publicPlans() }), {
    status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
});
