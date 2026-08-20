#!/usr/bin/env node
/**
 * Generate Apple Sign-in Client Secret JWT for Supabase.
 *
 * Apple requires a JWT signed with ES256 using the .p8 private key.
 * The JWT is valid for a maximum of 6 months. After expiration,
 * regenerate and update in Supabase Dashboard → Auth → Providers → Apple.
 *
 * Usage:
 *   node scripts/generate-apple-secret.js [path-to-p8-file]
 *
 * Default .p8 path: ../AuthKey_SMW69TPMC2.p8 (relative to this script)
 *
 * SECURITY: The .p8 file is a private credential. NEVER commit it to git.
 * Store it in a secure location (password manager, encrypted vault, or
 * a secrets manager like 1Password / Bitwarden).
 *
 * Configuration:
 */
const TEAM_ID = 'XWWXWPN466';
const SERVICE_ID = 'app.crescen.web';
const KEY_ID = 'SMW69TPMC2';

// ─── Implementation ─────────────────────────────────────────────────────────

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Resolve .p8 path from argument or default
const p8Path = process.argv[2] || path.resolve(__dirname, '..', `AuthKey_${KEY_ID}.p8`);

if (!fs.existsSync(p8Path)) {
  console.error(`ERROR: .p8 file not found at: ${p8Path}`);
  console.error(`\nPlace the Apple private key file at that path, or pass it as argument:`);
  console.error(`  node scripts/generate-apple-secret.js /path/to/AuthKey.p8`);
  process.exit(1);
}

const privateKey = fs.readFileSync(p8Path, 'utf8');

// JWT Header
const header = {
  alg: 'ES256',
  kid: KEY_ID,
};

// JWT Payload — 6 months max validity (Apple's limit)
const now = Math.floor(Date.now() / 1000);
const SIX_MONTHS = 15777000; // ~6 months in seconds (182.5 days)
const exp = now + SIX_MONTHS;

const payload = {
  iss: TEAM_ID,
  sub: SERVICE_ID,
  aud: 'https://appleid.apple.com',
  iat: now,
  exp: exp,
};

// Base64URL encode
function base64url(obj) {
  return Buffer.from(JSON.stringify(obj))
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

// Sign
const headerEncoded = base64url(header);
const payloadEncoded = base64url(payload);
const signingInput = `${headerEncoded}.${payloadEncoded}`;

const sign = crypto.createSign('SHA256');
sign.update(signingInput);
const signature = sign.sign(privateKey, 'base64')
  .replace(/=/g, '')
  .replace(/\+/g, '-')
  .replace(/\//g, '_');

const jwt = `${signingInput}.${signature}`;

// Output
const expirationDate = new Date(exp * 1000);
console.log('═══════════════════════════════════════════════════════════════');
console.log('  Apple Sign-in Client Secret (JWT)');
console.log('═══════════════════════════════════════════════════════════════');
console.log('');
console.log(jwt);
console.log('');
console.log('───────────────────────────────────────────────────────────────');
console.log(`  Issued:  ${new Date(now * 1000).toISOString()}`);
console.log(`  Expires: ${expirationDate.toISOString()}`);
console.log(`  Team:    ${TEAM_ID}`);
console.log(`  Service: ${SERVICE_ID}`);
console.log(`  Key:     ${KEY_ID}`);
console.log('───────────────────────────────────────────────────────────────');
console.log('');
console.log('Paste the JWT above into Supabase Dashboard:');
console.log('  Auth → Providers → Apple → Secret Key (for OAuth)');
console.log('');
console.log(`⚠️  EXPIRES: ${expirationDate.toLocaleDateString('es-CL', { year: 'numeric', month: 'long', day: 'numeric' })}. Set a reminder to regenerate.`);
