import { useState, useCallback, useEffect, useRef, createContext, useContext } from 'react';
import React from 'react';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as SecureStore from 'expo-secure-store';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { aesEncrypt } from '../lib/crypto';
import { captureError, addBreadcrumb } from '../lib/sentry';
import { trackEvent } from '../lib/analytics';

// Required for iOS/Android OAuth redirect to return to app
WebBrowser.maybeCompleteAuthSession();

const WHOOP_AUTH_URL = 'https://api.prod.whoop.com/oauth/oauth2/auth';
const PROXY_URL      = `${SUPABASE_URL}/functions/v1/whoop-token`;
const WHOOP_CLIENT_ID = '2d5cf21a-bc06-4e2e-9509-9ca3025ca8ad';

const SCOPES = [
  'read:recovery', 'read:sleep', 'read:workout',
  'read:cycles', 'read:body_measurement', 'offline',
].join(' ');

// Redirect URI: web uses origin, native uses scheme
function getRedirectUri(): string {
  if (Platform.OS === 'web') {
    return window.location.origin + (window.location.pathname.startsWith('/app') ? '/app/' : '/');
  }
  // Native: use exact scheme-based redirect registered in Whoop Dashboard
  return 'crescen://oauth/whoop';
}

export type WhoopAuthStatus = 'idle' | 'loading' | 'connected' | 'error';

// ─── Token Storage (cross-platform) ─────────────────────────────────────────
async function getStoredTokens(): Promise<{ accessToken: string; refreshToken: string; expiresAt: number } | null> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem('whoop_tokens');
      return raw ? JSON.parse(raw) : null;
    } else {
      const raw = await SecureStore.getItemAsync('whoop_tokens');
      return raw ? JSON.parse(raw) : null;
    }
  } catch { return null; }
}

async function setStoredTokens(tokens: { accessToken: string; refreshToken: string; expiresAt: number }) {
  const json = JSON.stringify(tokens);
  if (Platform.OS === 'web') {
    localStorage.setItem('whoop_tokens', json);
  } else {
    await SecureStore.setItemAsync('whoop_tokens', json);
  }
}

async function clearStoredTokens() {
  if (Platform.OS === 'web') {
    localStorage.removeItem('whoop_tokens');
    localStorage.removeItem('whoop_oauth_state');
  } else {
    await SecureStore.deleteItemAsync('whoop_tokens');
  }
}

// ─── Refresh lock: shared promise to prevent concurrent token rotations ──────
let refreshPromise: Promise<string | null> | null = null;

// ─── Read tokens from DB (fallback for cross-device token rotation) ───────────
async function getTokensFromDB(): Promise<{ accessToken: string; refreshToken: string; expiresAt: number } | null> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: profile } = await supabase
      .from('profiles')
      .select('whoop_tokens_enc')
      .eq('id', user.id)
      .single();
    if (!profile?.whoop_tokens_enc) return null;
    const { aesDecrypt } = await import('../lib/crypto');
    const json = await aesDecrypt(profile.whoop_tokens_enc, user.id);
    return JSON.parse(json);
  } catch (e: any) {
    // Report decryption/parse failures — this was previously silenced and hid the bug
    captureError(new Error(`getTokensFromDB failed: ${e?.message || e}`), {
      level: 'warning',
      tags: { source: 'whoop_token_db', failure_type: 'decrypt_or_parse' },
      extra: { platform: Platform.OS, error: e?.message?.slice(0, 200) },
    });
    return null;
  }
}

// ─── Cross-device rotation lock ──────────────────────────────────────────────
// Whoop rotates+invalidates the refresh token on every refresh (single-use). With
// one token slot per user, two devices refreshing concurrently invalidate each
// other and take turns logging out. These helpers serialize rotation across
// devices via an advisory lock column (profiles.whoop_token_rotating_at) and let
// a device that got displaced recover the newer token instead of hard-failing.

// TTL: how long another device's rotation lock is respected before we ignore it.
// Safety net for a HARD process crash only — the normal path clears the lock in a
// finally within tens of ms. 8s matches the network-timeout budget elsewhere.
const TOKEN_ROTATION_LOCK_TTL_MS = 8000;

// Re-read backoff after a 400: give a concurrently-rotating device time to write
// its new token to the DB, then adopt it. NOT MEASURED — a read-after-write on a
// single profiles row by PK should be tens of ms (Supabase reads hit the primary,
// no replica lag on the standard plan). These are a conservative guess; if a
// device still sees the stale token after this window, widen it. Do NOT treat as
// a validated number. Total worst case ≈ 1.05s, in background, showing last value.
const TOKEN_RECOVERY_REREAD_DELAYS_MS = [150, 300, 600];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Read the rotation lock timestamp (ms epoch) or null. */
async function readRotationLock(userId: string): Promise<number | null> {
  try {
    const { data } = await supabase
      .from('profiles')
      .select('whoop_token_rotating_at')
      .eq('id', userId)
      .single();
    if (!data?.whoop_token_rotating_at) return null;
    return new Date(data.whoop_token_rotating_at).getTime();
  } catch {
    return null;
  }
}

/** Set/clear the rotation lock. Pass null to release. */
async function setRotationLock(userId: string, value: string | null): Promise<void> {
  try {
    await supabase
      .from('profiles')
      .update({ whoop_token_rotating_at: value })
      .eq('id', userId);
  } catch {
    // Best-effort: a failed lock write must not break rotation. The TTL covers it.
  }
}

// ─── Hook (internal — use via Provider) ──────────────────────────────────────
function useWhoopAuthInternal() {
  const [status, setStatus] = useState<WhoopAuthStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  // Check for existing tokens on mount and when app state changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tokens = await getStoredTokens();
      if (__DEV__) console.log(`[whoopAuth] initial token check: tokens=${tokens ? 'YES' : 'NULL'}`);
      if (!cancelled) {
        if (tokens) setStatus('connected');
      }

      // Web: listen for popup message
      if (Platform.OS === 'web') {
        const handler = (event: MessageEvent) => {
          if (event.data?.type === 'whoop_connected') setStatus('connected');
        };
        window.addEventListener('message', handler);
        return () => window.removeEventListener('message', handler);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Re-check tokens periodically (covers race with useAppStorage restoring tokens from Supabase)
  useEffect(() => {
    if (status !== 'idle') return;
    let attempts = 0;
    if (__DEV__) console.log(`[whoopAuth] polling started (status=idle)`);
    const interval = setInterval(async () => {
      attempts++;
      const tokens = await getStoredTokens();
      if (tokens) {
        if (__DEV__) console.log(`[whoopAuth] polling found tokens at attempt #${attempts}`);
        setStatus('connected');
        clearInterval(interval);
      } else if (attempts >= 20) {
        if (__DEV__) console.log(`[whoopAuth] polling exhausted (20 attempts), status stays idle`);
        clearInterval(interval);
      }
    }, 500);
    return () => clearInterval(interval);
  }, [status]);

  // Sync effect: ensure local tokens are persisted to DB (cross-device recovery source).
  // Runs once when status becomes 'connected'. Compares refreshToken to detect if
  // the DB has stale tokens from another session (e.g., mobile tokens invalidated by web OAuth).
  const recoveryDoneRef = useRef(false);
  useEffect(() => {
    if (status !== 'connected' || recoveryDoneRef.current) return;
    recoveryDoneRef.current = true;

    (async () => {
      try {
        const tokens = await getStoredTokens();
        if (!tokens) return;

        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        // Read DB tokens (if any)
        const { data: profile } = await supabase
          .from('profiles')
          .select('whoop_tokens_enc')
          .eq('id', user.id)
          .single();

        if (!profile?.whoop_tokens_enc) {
          // DB is empty — upload local tokens
          const tokensEnc = await aesEncrypt(JSON.stringify(tokens), user.id);
          await supabase.from('profiles')
            .update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() })
            .eq('id', user.id);
          if (__DEV__) console.log(`[whoopAuth] sync: uploaded local tokens to DB (was empty)`);
          return;
        }

        // DB has tokens — decrypt and compare refreshToken
        const { aesDecrypt } = await import('../lib/crypto');
        let dbTokens: { accessToken: string; refreshToken: string; expiresAt: number };
        try {
          const json = await aesDecrypt(profile.whoop_tokens_enc, user.id);
          dbTokens = JSON.parse(json);
        } catch {
          // Decryption failed — overwrite with local (DB data is corrupt)
          const tokensEnc = await aesEncrypt(JSON.stringify(tokens), user.id);
          await supabase.from('profiles')
            .update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() })
            .eq('id', user.id);
          if (__DEV__) console.log(`[whoopAuth] sync: overwrote corrupt DB tokens`);
          return;
        }

        if (dbTokens.refreshToken === tokens.refreshToken) {
          // Same tokens — already synced, nothing to do
          return;
        }

        // Different refreshToken — local tokens are from a newer OAuth session.
        // Overwrite DB so other devices can recover.
        const tokensEnc = await aesEncrypt(JSON.stringify(tokens), user.id);
        await supabase.from('profiles')
          .update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() })
          .eq('id', user.id);
        if (__DEV__) console.log(`[whoopAuth] sync: local tokens differ from DB — overwrote DB`);
        addBreadcrumb({ category: 'whoop', message: `Token sync: overwrote DB (local refreshToken differs). localExpiresAt=${new Date(tokens.expiresAt).toISOString()}`, level: 'info' });
      } catch (e) {
        if (__DEV__) console.warn(`[whoopAuth] sync effect failed:`, e);
      }
    })();
  }, [status]);

  // ─── Connect ────────────────────────────────────────────────────────────────
  const popupTimeoutRef = { current: null as ReturnType<typeof setTimeout> | null };

  const connect = useCallback(async () => {
    setStatus('loading');
    setError(null);

    const state = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    const redirectUri = getRedirectUri();

    const authParams = new URLSearchParams({
      response_type: 'code',
      client_id: WHOOP_CLIENT_ID,
      redirect_uri: redirectUri,
      scope: SCOPES,
      state,
    });

    const authUrl = `${WHOOP_AUTH_URL}?${authParams.toString()}`;

    if (Platform.OS === 'web') {
      // Web: popup flow
      localStorage.setItem('whoop_oauth_state', state);
      window.open(authUrl, '_blank', 'width=600,height=700');

      let resolved = false;
      const handler = (event: MessageEvent) => {
        if (event.data?.type === 'whoop_connected') {
          resolved = true;
          window.removeEventListener('message', handler);
          if (popupTimeoutRef.current) clearTimeout(popupTimeoutRef.current);
          setStatus('connected');
        }
      };
      window.addEventListener('message', handler);
      popupTimeoutRef.current = setTimeout(() => {
        window.removeEventListener('message', handler);
        if (!resolved) {
          setStatus('error');
          setError('Tiempo de espera agotado.');
        }
      }, 5 * 60 * 1000);
    } else {
      // Native: open browser, capture redirect with code
      const browserStartedAt = Date.now();
      try {
        const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
        const secondsInBrowser = Math.round((Date.now() - browserStartedAt) / 1000);

        if (result.type === 'success' && result.url) {
          const url = new URL(result.url);
          const code = url.searchParams.get('code');
          const returnedState = url.searchParams.get('state');

          if (!code || returnedState !== state) {
            setStatus('error');
            setError('Estado OAuth inválido.');
            return;
          }

          // Exchange code for tokens via proxy
          await exchangeCode(code, redirectUri);
          setStatus('connected');
          trackEvent('wearable_connect_completed', undefined, { provider: 'whoop', seconds_in_browser: secondsInBrowser });
        } else {
          // User cancelled (or browser dismissed). result.type es 'cancel' o 'dismiss'.
          setStatus('idle');
          trackEvent('wearable_connect_failed', undefined, {
            provider: 'whoop',
            reason: 'user_cancelled',
            result_type: result.type,
            seconds_in_browser: secondsInBrowser,
          });
        }
      } catch (e: any) {
        const secondsInBrowser = Math.round((Date.now() - browserStartedAt) / 1000);
        setStatus('error');
        setError(e.message || 'Error al conectar con Whoop.');
        trackEvent('wearable_connect_failed', undefined, {
          provider: 'whoop',
          reason: e.message || 'oauth_error',
          seconds_in_browser: secondsInBrowser,
        });
      }
    }
  }, [status]);

  // ─── Disconnect ─────────────────────────────────────────────────────────────
  const disconnect = useCallback(async () => {
    await clearStoredTokens();
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase.from('profiles').update({
          whoop_tokens_enc: null,
          updated_at: new Date().toISOString(),
        }).eq('id', user.id);
      }
    } catch { /* no crítico */ }
    setStatus('idle');
    setError(null);
  }, []);

  // ─── Get Valid Token (with proactive refresh + DB-first concurrency) ─────────
  const getValidToken = useCallback(async (): Promise<string | null> => {
    const stored = await getStoredTokens();
    if (__DEV__) console.log(`[wearable-sync] getValidToken: stored=${stored ? 'YES' : 'NULL'}, expiresAt=${stored?.expiresAt ? new Date(stored.expiresAt).toISOString() : 'N/A'}, now=${new Date().toISOString()}`);
    if (!stored) {
      // No local tokens — check DB (another device may have refreshed)
      const dbTokens = await getTokensFromDB();
      if (dbTokens) {
        await setStoredTokens(dbTokens);
        return dbTokens.accessToken;
      }
      return null;
    }

    const THIRTY_MIN = 30 * 60 * 1000;
    if (stored.expiresAt > Date.now() + THIRTY_MIN) {
      // Token is fresh — no refresh needed
      if (status === 'error') { setStatus('connected'); setError(null); }
      return stored.accessToken;
    }

    // Token expired or near expiry — check DB first (another device may have already refreshed)
    const dbTokens = await getTokensFromDB();
    if (dbTokens && dbTokens.expiresAt > stored.expiresAt + 60_000) {
      // DB has a fresher token (written by another device) — use it without refresh
      if (__DEV__) console.log(`[wearable-sync] getValidToken: DB has fresher token (expiresAt=${new Date(dbTokens.expiresAt).toISOString()})`);
      await setStoredTokens(dbTokens);
      if (status === 'error') { setStatus('connected'); setError(null); }
      return dbTokens.accessToken;
    }

    // ─── Pre-check: is network available? ─────────────────────────────────
    // If no network, don't attempt refresh. Return null to signal "cannot sync now"
    // but DON'T mark as terminal failure — the token isn't dead, just unreachable.
    let isOnline = true;
    try {
      const NetInfo = require('@react-native-community/netinfo').default;
      const state = await NetInfo.fetch();
      isOnline = !!(state.isConnected && state.isInternetReachable !== false);
    } catch {
      // NetInfo unavailable (web) — assume online, let fetch fail naturally
    }

    if (!isOnline) {
      // Network unavailable — return existing token if it might still work,
      // otherwise null. Do NOT discard or mark as terminal.
      if (__DEV__) console.log(`[wearable-sync] getValidToken: offline, skipping refresh`);
      // Return stored token even if expired — caller will get a network error
      // from the API call and handle it as offline, not as disconnected
      return stored.accessToken;
    }

    // Token needs refresh — use shared promise lock to prevent concurrent rotations
    if (refreshPromise) {
      const result = await refreshPromise;
      if (result) return result;
      const reread = await getStoredTokens();
      return reread?.expiresAt && reread.expiresAt > Date.now() ? reread.accessToken : null;
    }

    // We are the first — take ownership of the refresh
    refreshPromise = (async (): Promise<string | null> => {
      let fresh = dbTokens || stored; // Use DB token if available (most recent)

      // If someone else already refreshed while we waited to start, use their result
      if (fresh.expiresAt > Date.now() + THIRTY_MIN) {
        if (status === 'error') { setStatus('connected'); setError(null); }
        return fresh.accessToken;
      }

      const { data: { user } } = await supabase.auth.getUser();

      // ─── Cross-device rotation lock ──────────────────────────────────────
      // If another device is rotating right now (recent lock), do NOT rotate —
      // that would invalidate its token and start the mutual-invalidation cycle.
      // Instead, wait a short backoff and adopt whatever fresher token it writes.
      if (user) {
        const lockAt = await readRotationLock(user.id);
        const lockActive = lockAt !== null && (Date.now() - lockAt) < TOKEN_ROTATION_LOCK_TTL_MS;
        if (lockActive) {
          for (const delay of TOKEN_RECOVERY_REREAD_DELAYS_MS) {
            await sleep(delay);
            const other = await getTokensFromDB();
            if (other && other.refreshToken !== fresh.refreshToken && other.expiresAt > Date.now()) {
              await setStoredTokens(other);
              if (status === 'error') { setStatus('connected'); setError(null); }
              addBreadcrumb({ category: 'whoop', message: `Rotation lock: adopted token from concurrently-rotating device`, level: 'info' });
              return other.accessToken;
            }
          }
          // Lock was set but no new token appeared within the window — fall through
          // and rotate ourselves (the other device may have crashed mid-rotation).
        }
      }

      // Take the lock (best-effort). Cleared in finally so a handled error releases
      // it immediately; the TTL is only the safety net for a hard process crash.
      if (user) await setRotationLock(user.id, new Date().toISOString());

      try {
        const res = await fetch(PROXY_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'refresh_token',
            refresh_token: fresh.refreshToken,
          }),
        });

        if (!res.ok) {
          const responseStatus = res.status;
          let responseBody = '';
          try { responseBody = await res.text(); } catch {}

          if (responseStatus === 400 || responseStatus === 401) {
            // The refresh token is dead. Before declaring terminal, re-read the DB
            // with a short backoff: another device may be mid-rotation and about to
            // write a fresher token. Adopt it and retry the refresh in-place.
            for (const delay of TOKEN_RECOVERY_REREAD_DELAYS_MS) {
              const recovery = await getTokensFromDB();
              if (recovery && recovery.refreshToken !== fresh.refreshToken) {
                if (recovery.expiresAt > Date.now()) {
                  // Fresher token already valid — adopt and use immediately.
                  await setStoredTokens(recovery);
                  if (status === 'error') { setStatus('connected'); setError(null); }
                  addBreadcrumb({ category: 'whoop', message: `Refresh recovery: adopted valid token from DB after 400`, level: 'info' });
                  return recovery.accessToken;
                }
                // Different but also near/expired — retry the refresh with it once.
                fresh = recovery;
                await setStoredTokens(recovery);
                const retry = await fetch(PROXY_URL, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: recovery.refreshToken }),
                });
                if (retry.ok) {
                  const rdata = await retry.json();
                  const rrefreshed = {
                    accessToken: rdata.access_token,
                    refreshToken: rdata.refresh_token || recovery.refreshToken,
                    expiresAt: Date.now() + rdata.expires_in * 1000,
                  };
                  await setStoredTokens(rrefreshed);
                  setStatus('connected'); setError(null);
                  if (user) {
                    try {
                      const tokensEnc = await aesEncrypt(JSON.stringify(rrefreshed), user.id);
                      await supabase.from('profiles').update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() }).eq('id', user.id);
                    } catch {}
                  }
                  addBreadcrumb({ category: 'whoop', message: `Refresh recovery: rotated successfully with DB token after 400`, level: 'info' });
                  return rrefreshed.accessToken;
                }
                break; // recovered token also failed → genuinely terminal
              }
              await sleep(delay);
            }

            // Genuinely terminal: DB never produced a working different token.
            const recoveryTokens = await getTokensFromDB();
            const recoveryReason = !recoveryTokens
              ? 'no_tokens_in_db'
              : recoveryTokens.refreshToken === fresh.refreshToken
                ? 'db_has_same_dead_token'
                : 'db_token_also_expired';

            console.error(`[Whoop] Refresh TERMINAL failure: ${responseStatus} — recovery: ${recoveryReason}`);
            captureError(new Error(`Whoop refresh terminal failure: ${responseStatus}`), {
              level: 'error',
              tags: { source: 'whoop_refresh', failure_type: 'terminal', recovery_reason: recoveryReason },
              extra: { responseStatus, responseBody: responseBody.slice(0, 200), recoveryReason },
            });
            setStatus('error');
            setError('Conexión con Whoop perdida. Reconecta desde Configuración.');
            return null;
          }

          // TRANSIENT: server error — don't mark disconnected, return existing token
          console.warn(`[Whoop] Refresh transient failure: ${responseStatus} — ${responseBody}`);
          captureError(new Error(`Whoop refresh transient failure: ${responseStatus}`), {
            level: 'warning',
            tags: { source: 'whoop_refresh', failure_type: 'transient' },
            extra: { responseStatus, responseBody: responseBody.slice(0, 200) },
          });
          return fresh.accessToken; // Return existing token — might still work for API calls
        }

        const data = await res.json();
        const refreshed = {
          accessToken: data.access_token,
          refreshToken: data.refresh_token || fresh.refreshToken,
          expiresAt: Date.now() + data.expires_in * 1000,
        };
        // Persist the rotated token. Whoop already invalidated the OLD refresh token
        // the moment this POST succeeded, so FAILING to save the new one leaves a dead
        // token behind → the next refresh 400s (db_has_same_dead_token, the 108 events).
        //
        // ORDER: DB FIRST, storage SECOND. The DB is the recovery source (getTokensFromDB
        // reads it before refreshing and after a 400). A DB write that failed used to be
        // silent AND left recovery with the dead token — the actual bug. By writing DB
        // first, if storage then fails the next getValidToken repairs itself from the DB
        // (adopts the fresher DB token). The reverse (old order) could not recover: a dead
        // DB had nothing to recover from. Both writes report their own failure_type.
        setStatus('connected');
        setError(null);

        // 1) DB — the recovery source. A failure here is the serious one (breaks recovery).
        try {
          if (user) {
            const tokensEnc = await aesEncrypt(JSON.stringify(refreshed), user.id);
            const { error: dbErr } = await supabase.from('profiles')
              .update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() })
              .eq('id', user.id);
            if (dbErr) throw dbErr;
          }
        } catch (dbWriteErr: any) {
          captureError(new Error(`Whoop token DB write failed: ${dbWriteErr?.message || dbWriteErr}`), {
            level: 'error',
            tags: { source: 'whoop_refresh', failure_type: 'db_write' },
            extra: { platform: Platform.OS, error: dbWriteErr?.message?.slice(0, 200) },
          });
        }

        // 2) Local storage — fast path for this session. If it fails, recovery still works
        // via the DB (written above), so report but don't abort. Classified as
        // 'storage_write' so it never hides in the general 'network' catch below.
        try {
          await setStoredTokens(refreshed);
        } catch (storageErr: any) {
          captureError(new Error(`Whoop token storage write failed: ${storageErr?.message || storageErr}`), {
            level: 'error',
            tags: { source: 'whoop_refresh', failure_type: 'storage_write' },
            extra: { platform: Platform.OS, error: storageErr?.message?.slice(0, 200) },
          });
        }

        return refreshed.accessToken;
      } catch (e: any) {
        // Network error during refresh — DON'T mark terminal, just can't refresh right now
        console.warn(`[Whoop] Refresh network error: ${e?.message || e}`);
        captureError(new Error(`Whoop refresh network error: ${e?.message || e}`), {
          level: 'warning',
          tags: { source: 'whoop_refresh', failure_type: 'network' },
        });
        // Return existing token — caller's API call will fail with network error
        // and the sync will be retried when connectivity returns
        return fresh.accessToken;
      } finally {
        // Release the rotation lock regardless of success/error. The TTL only
        // covers a hard crash where this finally never runs.
        if (user) await setRotationLock(user.id, null);
      }
    })();

    try {
      return await refreshPromise;
    } finally {
      refreshPromise = null;
    }
  }, [status]);

  return { status, error, connect, disconnect, getValidToken };
}

// ─── Context (singleton — all screens share same status) ─────────────────────
interface WhoopAuthCtx {
  status: WhoopAuthStatus;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  getValidToken: () => Promise<string | null>;
}

const WhoopAuthContext = createContext<WhoopAuthCtx>({
  status: 'idle', error: null,
  connect: async () => {}, disconnect: async () => {}, getValidToken: async () => null,
});

export function WhoopAuthProvider({ children }: { children: React.ReactNode }) {
  const value = useWhoopAuthInternal();
  return React.createElement(WhoopAuthContext.Provider, { value }, children);
}

export function useWhoopAuth(): WhoopAuthCtx {
  return useContext(WhoopAuthContext);
}

// ─── Exchange authorization code for tokens ──────────────────────────────────
async function exchangeCode(code: string, redirectUri: string) {
  const res = await fetch(PROXY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Token error ${res.status}: ${txt}`);
  }

  const data = await res.json();
  if (!data.access_token) throw new Error('No access_token en respuesta');

  const tokens = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  await setStoredTokens(tokens);

  // Persist to Supabase immediately so tokens survive reinstall/device change
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const tokensEnc = await aesEncrypt(JSON.stringify(tokens), user.id);
      await supabase.from('profiles')
        .update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() })
        .eq('id', user.id);

      // Detect: is another Crescen user already using this Whoop account?
      // Whoop doesn't expose account ID in the token response, but we can detect
      // if this user's previous whoop_client_id matches another user's.
      // Simpler signal: if we just rotated tokens, the previous holder is now disconnected.
      // Log it so we can detect multi-account usage via Sentry.
      const { count } = await supabase
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .neq('id', user.id)
        .not('whoop_tokens_enc', 'is', null);
      if ((count ?? 0) > 0) {
        // Other users have Whoop connected — potential token sharing (multi-account or test scenario)
        captureError('Whoop OAuth: multiple Crescen users have active Whoop tokens', {
          level: 'warning',
          tags: { source: 'whoop_oauth', issue: 'potential_shared_account' },
          extra: { user_id: user.id, other_users_with_tokens: count },
        });
      }
    }
  } catch {
    // Non-blocking — recovery effect will pick this up on next launch if it fails
  }
}
