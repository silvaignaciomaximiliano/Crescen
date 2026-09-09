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

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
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
