/**
 * AES-GCM encryption/decryption utilities.
 * Shared across the app — single source of truth.
 */

async function deriveKey(userId: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    'raw', enc.encode(userId.padEnd(32, '0').slice(0, 32)),
    { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']
  );
}

export async function aesEncrypt(text: string, userId: string): Promise<string> {
  if (!text) return '';
  const key = await deriveKey(userId);
  const iv  = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const ct  = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
  const buf = new Uint8Array([...iv, ...new Uint8Array(ct)]);
  return btoa(String.fromCharCode(...buf));
}

export async function aesDecrypt(b64: string, userId: string): Promise<string> {
  if (!b64) return '';
  try {
    const key = await deriveKey(userId);
    const buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const iv  = buf.slice(0, 12);
    const ct  = buf.slice(12);
    const pt  = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return new TextDecoder().decode(pt);
  } catch { return ''; }
}
