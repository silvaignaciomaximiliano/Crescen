/**
 * authFetch — authenticated fetch wrapper for Supabase Edge Functions.
 *
 * Solves the "dead token" problem:
 * 1. Before sending: checks if the access_token is expired or near-expiry (<60s).
 *    If so, refreshes proactively before making the request.
 * 2. After sending: if the response is 401, attempts ONE refresh + retry.
 *    If the retry also fails with 401, emits a global "session_invalid" event
 *    that the auth hook listens to → closes session → shows "Sesión expirada" banner.
 *
 * USAGE: Replace `supabase.auth.getSession()` + manual fetch with:
 *   const res = await authFetch('/functions/v1/ai-coach', { method: 'POST', body: ... });
 *
 * All callers MUST use this instead of raw fetch + getSession for edge functions.
 * The only exceptions are the auth hook itself (useAuth.tsx) which manages the session.
 */
import { supabase, SUPABASE_URL, SUPABASE_ANON } from './supabaseClient';
import { AppState } from 'react-native';

// Global event emitter for session invalidation
type SessionInvalidListener = () => void;
const listeners: SessionInvalidListener[] = [];

/** Register a listener for session invalidation (called by useAuth) */
export function onSessionInvalid(fn: SessionInvalidListener): () => void {
  listeners.push(fn);
  return () => {
    const idx = listeners.indexOf(fn);
    if (idx >= 0) listeners.splice(idx, 1);
  };
}

function emitSessionInvalid() {
  listeners.forEach(fn => fn());
}

/**
 * Get a valid access token, refreshing if expired or near-expiry.
 * Returns null if no session exists (user not logged in).
 */
export async function getValidToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return null;

  const expiresAt = data.session.expires_at; // Unix timestamp in seconds
  const now = Math.floor(Date.now() / 1000);
  const timeLeft = (expiresAt ?? 0) - now;

  // If token is valid for > 60 seconds, use it as-is
  if (timeLeft > 60) {
    return data.session.access_token;
  }

  // Token expired or near-expiry — refresh proactively
  const { data: refreshed, error } = await supabase.auth.refreshSession();
  if (error || !refreshed.session) {
    // Refresh failed — token is dead
    emitSessionInvalid();
    return null;
  }

  return refreshed.session.access_token;
}

interface AuthFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  body?: any;
  /** If true, falls back to SUPABASE_ANON when no session (for public endpoints like ai-estimate) */
  allowAnonymous?: boolean;
  /** Optional AbortSignal for caller-controlled timeouts. Aborting rejects the fetch. */
  signal?: AbortSignal;
}

/**
 * Authenticated fetch to a Supabase Edge Function.
 * Handles token refresh before and after the request.
 *
 * @param path - Function path (e.g., '/functions/v1/ai-coach')
 * @param options - Method, body, and auth options
 * @returns Response object, or null if session is invalid and no anonymous fallback
 */
export async function authFetch(path: string, options: AuthFetchOptions = {}): Promise<Response | null> {
  const { method = 'POST', body, allowAnonymous = false, signal } = options;

  // Step 1: Get a valid token (refreshing if needed)
  let token = await getValidToken();

  if (!token && !allowAnonymous) {
    emitSessionInvalid();
    return null;
  }

  const auth = token || SUPABASE_ANON;
  const url = `${SUPABASE_URL}${path}`;

  // Step 2: Make the request
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${auth}`,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });

  // Step 3: If 401, attempt ONE refresh + retry
  if (res.status === 401 && token) {
    const { data: refreshed, error } = await supabase.auth.refreshSession();
    if (error || !refreshed.session) {
      // Refresh failed definitively — session is dead
      emitSessionInvalid();
      return res; // Return the 401 response so callers can show appropriate UI
    }

    // Retry with the new token
    const retryRes = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${refreshed.session.access_token}`,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });

    if (retryRes.status === 401) {
      // Server still rejects after fresh token — session truly invalid
      emitSessionInvalid();
    }

    return retryRes;
  }

  return res;
}
