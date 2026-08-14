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
      try {
        const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);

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
          trackEvent('wearable_connect_completed', undefined, { provider: 'whoop' });
        } else {
          // User cancelled
          setStatus('idle');
          trackEvent('wearable_connect_failed', undefined, { provider: 'whoop', reason: 'user_cancelled' });
        }
      } catch (e: any) {
        setStatus('error');
        setError(e.message || 'Error al conectar con Whoop.');
        trackEvent('wearable_connect_failed', undefined, { provider: 'whoop', reason: e.message || 'oauth_error' });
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
      const fresh = dbTokens || stored; // Use DB token if available (most recent)

      // If someone else already refreshed while we waited to start, use their result
      if (fresh.expiresAt > Date.now() + THIRTY_MIN) {
        if (status === 'error') { setStatus('connected'); setError(null); }
        return fresh.accessToken;
      }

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
            // TERMINAL: refresh token is dead — may have been rotated by another device
            // Check DB: the other device may have written a newer token
            const recoveryTokens = await getTokensFromDB();

            if (recoveryTokens && recoveryTokens.refreshToken !== fresh.refreshToken) {
              // DB has DIFFERENT tokens (written by another session) — store locally.
              // Don't mark error: next sync cycle will use these tokens.
              await setStoredTokens(recoveryTokens);
              addBreadcrumb({ category: 'whoop', message: `Refresh recovery: found different tokens in DB, stored for next sync. expiresAt=${new Date(recoveryTokens.expiresAt).toISOString()}`, level: 'info' });
              if (__DEV__) console.log(`[wearable-sync] getValidToken: recovered different tokens from DB — will retry on next cycle`);
              return null; // Transient: next sync will use recovered tokens
            }

            // True terminal: either no tokens in DB, or DB has the same dead token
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
        await setStoredTokens(refreshed);
        setStatus('connected');
        setError(null);

        // Sync to Supabase — BLOCKING, not fire-and-forget, so other devices see the new token
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (user) {
            const tokensEnc = await aesEncrypt(JSON.stringify(refreshed), user.id);
            await supabase.from('profiles')
              .update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() })
              .eq('id', user.id);
          }
        } catch {}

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
