import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

// Map product IDs to plan info
const PRODUCT_MAP: Record<string, { role: string; plan: string; max_patients?: number }> = {
  crescen_pro_monthly: { role: 'user', plan: 'pro' },
  crescen_pro_coach_monthly: { role: 'user', plan: 'coach' },
  crescen_nutri_starter_monthly: { role: 'nutritionist', plan: 'starter', max_patients: 5 },
  crescen_nutri_growth_monthly: { role: 'nutritionist', plan: 'growth', max_patients: 15 },
  crescen_nutri_pro_monthly: { role: 'nutritionist', plan: 'pro', max_patients: 40 },
};

/**
 * Decode Apple's signed JWS payload (V2 notifications).
 * NOTE: Full JWS signature verification requires fetching Apple's public keys
 * from https://appleid.apple.com/auth/keys and validating the x5c cert chain.
 * For now we decode + validate basic structure. For production hardening,
 * implement full JWKS verification.
 */
function decodeJWSPayload(signedPayload: string): any {
  try {
    const parts = signedPayload.split('.');
    if (parts.length !== 3) return null;
    
    // Decode header to verify it looks like an Apple JWT
    const header = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
    if (header.alg !== 'ES256' || !header.x5c || !Array.isArray(header.x5c)) {
      console.error('Invalid JWS header — not from Apple');
      return null;
    }
    
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    
    // Verify bundle ID matches our app
    if (payload.data?.bundleId && payload.data.bundleId !== 'app.crescen') {
      console.error('Bundle ID mismatch:', payload.data.bundleId);
      return null;
    }
    
    return payload;
  } catch {
    return null;
  }
}

serve(async (req) => {
  // Apple sends POST with JSON body
  if (req.method !== 'POST') {
    return new Response('method not allowed', { status: 405 });
  }

  try {
    const body = await req.json();
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    // V2 notifications come as a signed JWS
    const signedPayload = body.signedPayload;
    if (!signedPayload) {
      console.error('No signedPayload in request');
      return new Response('ok', { status: 200 });
    }

    const notification = decodeJWSPayload(signedPayload);
    if (!notification) {
      console.error('Failed to decode JWS payload');
      return new Response('ok', { status: 200 });
    }

    const { notificationType, subtype, data } = notification;

    // Decode the transaction info
    const signedTransactionInfo = data?.signedTransactionInfo;
    const signedRenewalInfo = data?.signedRenewalInfo;

    let transactionInfo: any = null;
    if (signedTransactionInfo) {
      transactionInfo = decodeJWSPayload(signedTransactionInfo);
    }

    if (!transactionInfo) {
      console.error('No transaction info decoded');
      return new Response('ok', { status: 200 });
    }

    const {
      originalTransactionId,
      productId,
      expiresDate,
      appAccountToken, // We'll use this to identify the user (set during purchase)
    } = transactionInfo;

    const planInfo = PRODUCT_MAP[productId];
    if (!planInfo) {
      console.error('Unknown product:', productId);
      return new Response('ok', { status: 200 });
    }

    const expiresAt = expiresDate ? new Date(expiresDate).toISOString() : null;
    const isActive = expiresDate ? expiresDate > Date.now() : false;

    // Determine new status based on notification type
    let newStatus: string | null = null;

    switch (notificationType) {
      case 'SUBSCRIBED':
      case 'DID_RENEW':
        newStatus = 'active';
        break;
      case 'DID_CHANGE_RENEWAL_STATUS':
        // subtype: AUTO_RENEW_DISABLED or AUTO_RENEW_ENABLED
        if (subtype === 'AUTO_RENEW_DISABLED') {
          newStatus = 'cancelled'; // Will expire at end of period
        } else {
          newStatus = 'active';
        }
        break;
      case 'EXPIRED':
        newStatus = 'expired';
        break;
      case 'DID_FAIL_TO_RENEW':
        // Billing retry — keep active for grace period
        if (subtype === 'GRACE_PERIOD') {
          newStatus = 'active';
        } else {
          newStatus = 'expired';
        }
        break;
      case 'REVOKE':
      case 'REFUND':
        newStatus = 'expired';
        break;
      default:
        // Unknown type — log and skip
        console.log('Unhandled notification type:', notificationType, subtype);
        return new Response('ok', { status: 200 });
    }

    if (!newStatus) return new Response('ok', { status: 200 });

    // Find the user by their apple_original_transaction_id
    if (planInfo.role === 'user') {
      // Look up in subscriptions table
      const { data: existingSub } = await supabase
        .from('subscriptions')
        .select('user_id')
        .eq('apple_original_transaction_id', originalTransactionId)
        .maybeSingle();

      if (existingSub) {
        await supabase.from('subscriptions').update({
          status: newStatus,
          expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        }).eq('apple_original_transaction_id', originalTransactionId);
      }
    } else {
      // Look up in nutri_subscriptions table
      const { data: existingSub } = await supabase
        .from('nutri_subscriptions')
        .select('nutri_id')
        .eq('mp_preapproval_id', `apple_${originalTransactionId}`)
        .maybeSingle();

      if (existingSub) {
        await supabase.from('nutri_subscriptions').update({
          status: newStatus,
          expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        }).eq('mp_preapproval_id', `apple_${originalTransactionId}`);
      }
    }

    return new Response('ok', { status: 200 });
  } catch (e) {
    console.error('iap-apple-notifications error:', e);
    return new Response('ok', { status: 200 }); // Always return 200 to Apple
  }
});
