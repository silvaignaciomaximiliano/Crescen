// ============================================================
// App Store Server API client (Deno / Supabase Edge).
//
// Signs the ES256 bearer JWT with WebCrypto (crypto.subtle), NOT jsonwebtoken.
// The Apple-published @apple/app-store-server-library depends on jsonwebtoken,
// which breaks on Deno with: `"alg" parameter "ES256" requires curve
// "prime256v1"` (denoland/deno#22879 — the P-256/prime256v1 curve-name mismatch
// in the node:crypto compat layer). WebCrypto sidesteps that entirely.
//
// We use the API for the subscription status endpoint:
//   GET /inApps/v1/subscriptions/{originalTransactionId}
// ============================================================

const PROD_HOST = 'https://api.storekit.itunes.apple.com';
const SANDBOX_HOST = 'https://api.storekit-sandbox.itunes.apple.com';
const AUDIENCE = 'appstoreconnect-v1';

// ─── base64url helpers ───────────────────────────────────────────────────────
function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlFromString(s: string): string {
  return b64url(new TextEncoder().encode(s));
}

// ─── Import the Apple .p8 private key (PKCS#8 PEM) into a WebCrypto key ───────
async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return await crypto.subtle.importKey(
    'pkcs8',
    der.buffer,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

// ─── Create the ES256 bearer token for the App Store Server API ──────────────
// Apple requires the bundle id in the `bid` claim for the App Store Server API.
// Omitting it yields a 401 — a very common mistake.
async function createBearerToken(
  issuerId: string, keyId: string, privateKeyPem: string, bundleId: string,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' };
  const payload = {
    iss: issuerId,
    iat: now,
    exp: now + 900, // 15 min — well under Apple's 60 min max
    aud: AUDIENCE,
    bid: bundleId,  // REQUIRED by the App Store Server API
  };

  const signingInput = `${b64urlFromString(JSON.stringify(header))}.${b64urlFromString(JSON.stringify(payload))}`;
  const key = await importPrivateKey(privateKeyPem);
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(signingInput),
  );
  // WebCrypto returns the raw r||s signature (64 bytes) — exactly what JWS ES256 wants.
  return `${signingInput}.${b64url(new Uint8Array(sig))}`;
}

export interface AppleSubscriptionStatus {
  found: boolean;               // false → Apple returned 404 for this transaction
  status: number | null;        // Apple status code: 1=active, 2=expired, 3=retry, 4=grace, 5=revoked
  expiresDate: number | null;   // ms epoch
  productId: string | null;
  environment: 'Production' | 'Sandbox' | null;
  raw?: unknown;
}

// ─── Decode a signed JWS transaction/renewal payload (base64url, no verify) ──
// The data comes from an authenticated Apple response over TLS, so we trust the
// channel; we only need to read the fields.
function decodeJws(jws: string): any {
  try {
    const parts = jws.split('.');
    if (parts.length !== 3) return null;
    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return null;
  }
}

/**
 * Query subscription status for an originalTransactionId.
 *
 * Environment handling: our notification URL is the same for both environments,
 * and a given transaction lives in exactly ONE environment. We try Production
 * first; Apple returns HTTP 4xx (typically 404) when the transaction isn't in
 * that environment, so on a not-found we retry against Sandbox. The first host
 * that returns 200 wins. This avoids having to know the environment up front.
 */
// Result of one host attempt, preserving diagnostics for observability.
type HostResult =
  | { kind: 'ok'; value: AppleSubscriptionStatus }
  | { kind: 'not_found'; httpStatus: number }
  | { kind: 'http_error'; httpStatus: number; body: string }
  | { kind: 'network_error'; message: string };

function summarizeHost(label: string, r: HostResult): string {
  switch (r.kind) {
    case 'ok': return `${label}=ok(200)`;
    case 'not_found': return `${label}=404`;
    case 'http_error': return `${label}=HTTP ${r.httpStatus} body="${r.body.slice(0, 300)}"`;
    case 'network_error': return `${label}=network_error("${r.message}")`;
  }
}

export async function getSubscriptionStatus(
  originalTransactionId: string,
  creds: { issuerId: string; keyId: string; privateKeyPem: string; bundleId: string },
): Promise<AppleSubscriptionStatus> {
  const token = await createBearerToken(creds.issuerId, creds.keyId, creds.privateKeyPem, creds.bundleId);

  const tryHost = async (host: string): Promise<HostResult> => {
    let res: Response;
    try {
      res = await fetch(`${host}/inApps/v1/subscriptions/${originalTransactionId}`, {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      });
    } catch (e) {
      return { kind: 'network_error', message: e instanceof Error ? e.message : String(e) };
    }

    if (res.status === 404) return { kind: 'not_found', httpStatus: 404 };

    if (!res.ok) {
      let body = '';
      try { body = await res.text(); } catch { /* ignore */ }
      return { kind: 'http_error', httpStatus: res.status, body };
    }

    const body = await res.json();
    // Response shape: { data: [{ subscriptionGroupIdentifier, lastTransactions: [{ status, signedTransactionInfo, signedRenewalInfo }] }] }
    const group = body?.data?.[0];
    const last = group?.lastTransactions?.[0];
    if (!last) {
      return { kind: 'http_error', httpStatus: res.status, body: 'HTTP 200 but no lastTransactions in response' };
    }

    const txn = last.signedTransactionInfo ? decodeJws(last.signedTransactionInfo) : null;
    return {
      kind: 'ok',
      value: {
        found: true,
        status: typeof last.status === 'number' ? last.status : null,
        expiresDate: txn?.expiresDate ?? null,
        productId: txn?.productId ?? null,
        environment: txn?.environment ?? null,
        raw: body,
      },
    };
  };

  // Production first.
  const prod = await tryHost(PROD_HOST);
  if (prod.kind === 'ok') return prod.value;

  // Retry Sandbox only when Production says the transaction isn't there (404).
  // Do NOT retry on an auth/http error — it would just repeat and mask the cause.
  if (prod.kind === 'not_found') {
    const sandbox = await tryHost(SANDBOX_HOST);
    if (sandbox.kind === 'ok') return sandbox.value;
    if (sandbox.kind === 'not_found') {
      // Genuinely not found in either environment.
      return { found: false, status: null, expiresDate: null, productId: null, environment: null };
    }
    // Sandbox errored → surface both with full diagnostics (status + body).
    throw new Error(`App Store Server API error — ${summarizeHost('prod', prod)}, ${summarizeHost('sandbox', sandbox)}`);
  }

  // Production returned an http/network error → surface it with status + body.
  throw new Error(`App Store Server API error — ${summarizeHost('prod', prod)}`);
}
