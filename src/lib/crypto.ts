/**
 * AES-GCM encryption/decryption utilities.
 * Cross-platform: uses Web Crypto API on web, @noble/ciphers on native (React Native).
 *
 * Format: base64( IV_12bytes || ciphertext || tag_16bytes )
 * Key: raw 256-bit from userId.padEnd(32, '0').slice(0, 32) as UTF-8
 *
 * Compatible in both directions: web encrypts ↔ native decrypts, and vice versa.
 */
import { Platform } from 'react-native';
import { reportEvent } from './sentryReport';

// Lazy-loaded noble ciphers (only on native)
let _gcm: typeof import('@noble/ciphers/aes.js').gcm | null = null;
function getGcm() {
  if (!_gcm) {
    _gcm = require('@noble/ciphers/aes.js').gcm;
  }
  return _gcm!;
}

function keyBytes(userId: string): Uint8Array {
  return new TextEncoder().encode(userId.padEnd(32, '0').slice(0, 32));
}

/** Extract a plain ArrayBuffer from a Uint8Array.
 * Works around TS 5.6 where Uint8Array.buffer.slice() returns ArrayBuffer | SharedArrayBuffer.
 * In practice, TextEncoder always backs with ArrayBuffer (never Shared), so this is just
 * satisfying the type system without runtime cost beyond the slice copy that was already there. */
function toArrayBuffer(arr: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(arr.byteLength);
  new Uint8Array(ab).set(arr);
  return ab;
}

/**
 * Detect if Web Crypto is available (web browsers, Node 20+, Deno).
 * NOT available in React Native/Hermes.
 */
function hasWebCrypto(): boolean {
  return typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle !== 'undefined' &&
    typeof globalThis.crypto.subtle.importKey === 'function';
}

// ─── Encrypt ─────────────────────────────────────────────────────────────────

export async function aesEncrypt(text: string, userId: string): Promise<string> {
  if (!text) return '';

  if (hasWebCrypto()) {
    // Web: use native Web Crypto API
    const keyData = keyBytes(userId);
    const key = await crypto.subtle.importKey(
      'raw', toArrayBuffer(keyData),
      { name: 'AES-GCM' }, false, ['encrypt']
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
    const buf = new Uint8Array([...iv, ...new Uint8Array(ct)]);
    return btoa(String.fromCharCode(...buf));
  }

  // Native: use @noble/ciphers (pure JS, no native module)
  const gcm = getGcm();
  const iv = new Uint8Array(12);
  // Use expo-crypto for secure random bytes on native
  const ExpoCrypto = require('expo-crypto');
  const randomBytes = ExpoCrypto.getRandomBytes(12);
  iv.set(randomBytes);
  const aes = gcm(keyBytes(userId), iv);
  const ct = aes.encrypt(new TextEncoder().encode(text));
  const buf = new Uint8Array([...iv, ...ct]);
  return btoa(String.fromCharCode(...buf));
}

// ─── Decrypt ─────────────────────────────────────────────────────────────────

/**
 * Decrypt AES-GCM encrypted base64 string.
 * Returns the decrypted string, or throws on failure.
 * NEVER silences errors — callers must handle failures explicitly.
 */
export async function aesDecrypt(b64: string, userId: string): Promise<string> {
  if (!b64) throw new Error('aesDecrypt: empty input');

  const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  if (raw.length < 28) throw new Error(`aesDecrypt: input too short (${raw.length} bytes)`);
  const iv = raw.slice(0, 12);
  const ct = raw.slice(12);

  if (hasWebCrypto()) {
    // Web: use native Web Crypto API
    const keyData = keyBytes(userId);
    const key = await crypto.subtle.importKey(
      'raw', toArrayBuffer(keyData),
      { name: 'AES-GCM' }, false, ['decrypt']
    );
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return new TextDecoder().decode(pt);
  }

  // Native: use @noble/ciphers (pure JS)
  const gcm = getGcm();
  const aes = gcm(keyBytes(userId), iv);
  const pt = aes.decrypt(ct);
  return new TextDecoder().decode(pt);
}
