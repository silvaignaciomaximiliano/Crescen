import { useState, useCallback, useEffect, createContext, useContext } from 'react';
import React from 'react';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as SecureStore from 'expo-secure-store';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { aesEncrypt } from '../lib/crypto';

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

// ─── Hook (internal — use via Provider) ──────────────────────────────────────
function useWhoopAuthInternal() {
  const [status, setStatus] = useState<WhoopAuthStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  // Check for existing tokens on mount and when app state changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tokens = await getStoredTokens();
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
    const interval = setInterval(async () => {
      attempts++;
      const tokens = await getStoredTokens();
      if (tokens) { setStatus('connected'); clearInterval(interval); }
      else if (attempts >= 6) clearInterval(interval); // stop after 3s
    }, 500);
    return () => clearInterval(interval);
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
        } else {
          // User cancelled
          setStatus('idle');
        }
      } catch (e: any) {
        setStatus('error');
        setError(e.message || 'Error al conectar con Whoop.');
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

  // ─── Get Valid Token (with proactive refresh) ───────────────────────────────
  const getValidToken = useCallback(async (): Promise<string | null> => {
    const stored = await getStoredTokens();
    if (!stored) return null;

    const THIRTY_MIN = 30 * 60 * 1000;
    if (stored.expiresAt > Date.now() + THIRTY_MIN) {
      // Token is fresh — if status was error, reset to connected
      if (status === 'error') setStatus('connected');
      return stored.accessToken;
    }

    // Refresh via proxy
    try {
      const res = await fetch(PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: stored.refreshToken,
        }),
      });

      if (!res.ok) {
        if (res.status === 400 || res.status === 401) {
          // Check if the current access token is still technically valid (not expired)
          if (stored.expiresAt > Date.now()) {
            // Access token still valid — just return it, don't mark error
            if (status === 'error') setStatus('connected');
            return stored.accessToken;
          }
          // Access token truly expired AND refresh failed — mark error but don't clear tokens (allow retry)
          setStatus('error');
          setError('Conexión con Whoop expirada. Reconecta desde Configuración.');
        }
        // Return access token if it hasn't expired yet
        return stored.expiresAt > Date.now() ? stored.accessToken : null;
      }

      const data = await res.json();
      const refreshed = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || stored.refreshToken,
        expiresAt: Date.now() + data.expires_in * 1000,
      };
      await setStoredTokens(refreshed);
      setStatus('connected');
      setError(null);

      // Sync to Supabase
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const tokensEnc = await aesEncrypt(JSON.stringify(refreshed), user.id);
          await supabase.from('profiles')
            .update({ whoop_tokens_enc: tokensEnc, updated_at: new Date().toISOString() })
            .eq('id', user.id);
        }
      } catch { /* no crítico */ }

      return refreshed.accessToken;
    } catch { return null; }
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

  await setStoredTokens({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  });
}
