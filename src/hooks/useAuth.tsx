import { useState, useEffect, useCallback, createContext, useContext, useRef } from 'react';
import { Platform, AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabaseClient';
import type { Session, User } from '@supabase/supabase-js';
import { GOOGLE_WEB_CLIENT_ID, GOOGLE_IOS_CLIENT_ID } from '../config/googleSignIn';
import { addBreadcrumb } from '../lib/sentry';

const LOCK_THRESHOLD_MS = 2 * 60 * 1000; // 2 min

interface AuthCtx {
  user:        User | null;
  session:     Session | null;
  loading:     boolean;
  recoveryMode: boolean;
  sessionExpired: boolean;
  locked:      boolean;
  setLocked:   (v: boolean) => void;
  clearRecoveryMode: () => void;
  signUp:      (email: string, password: string) => Promise<string | null>;
  signIn:      (email: string, password: string) => Promise<string | null>;
  signInWithGoogle: () => Promise<string | null>;
  signInWithApple:  () => Promise<string | null>;
  signOut:     () => Promise<void>;
  resetPassword: (email: string) => Promise<string | null>;
  updateEmail:   (newEmail: string) => Promise<string | null>;
  updatePassword: (newPassword: string) => Promise<string | null>;
}

const AuthContext = createContext<AuthCtx>({
  user: null, session: null, loading: true,
  recoveryMode: false,
  sessionExpired: false,
  locked: false,
  setLocked: () => {},
  clearRecoveryMode: () => {},
  signUp: async () => null,
  signIn: async () => null,
  signInWithGoogle: async () => null,
  signInWithApple: async () => null,
  signOut: async () => {},
  resetPassword: async () => null,
  updateEmail: async () => null,
  updatePassword: async () => null,
});

import React from 'react';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user,    setUser]    = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [locked, setLocked] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const hadSessionRef = useRef(false);
  const backgroundTimestamp = useRef<number | null>(null);

  // Background/foreground re-lock
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', async (next) => {
      if (next === 'background') {
        backgroundTimestamp.current = Date.now();
      }
      // Lock immediately on inactive (covers multitask preview snapshot)
      if (next === 'inactive') {
        const biometricEnabled = await SecureStore.getItemAsync('crescen_biometric_enabled');
        if (biometricEnabled === 'true' && session) {
          setLocked(true);
        }
      }
      if (next === 'active') {
        const biometricEnabled = await SecureStore.getItemAsync('crescen_biometric_enabled');
        if (biometricEnabled === 'true' && session && backgroundTimestamp.current) {
          if (Date.now() - backgroundTimestamp.current > LOCK_THRESHOLD_MS) {
            setLocked(true);
          } else {
            // Came back within threshold — unlock (was locked by inactive)
            setLocked(false);
          }
        }
        backgroundTimestamp.current = null;
      }
    });
    return () => sub.remove();
  }, [session]);

  useEffect(() => {
    // Detectar type=recovery en la URL ANTES de que Supabase lo procese (web only)
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hash) {
      const hash = window.location.hash;
      if (hash.includes('type=recovery')) {
        setRecoveryMode(true);
        if (window.history?.replaceState) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
      }
    }

    // Sesión inicial — confiar en tokens locales, validar en background
    (async () => {
      if (Platform.OS !== 'web') {
        try {
          const installed = await AsyncStorage.getItem('crescen_installed');
          if (!installed) {
            // Fresh install — clear stale Keychain data from previous installation
            const keysToClean = [
              'crescen_biometric_enabled',
              'crescen_wearable_source',
              'crescen_wearable_brand',
              'whoop_tokens',
              'whoop_client_id',
              'whoop_client_secret',
            ];
            for (const k of keysToClean) {
              try { await SecureStore.deleteItemAsync(k); } catch {}
            }
            // Also sign out Supabase to clear its Keychain tokens
            try { await supabase.auth.signOut(); } catch {}
            // Mark as installed
            await AsyncStorage.setItem('crescen_installed', 'true');
          }
        } catch {}
      }

      // Step 1: Read session from local storage (instant, no network)
      try {
        const { data } = await supabase.auth.getSession();
        if (data.session) {
          // Trust local session — enter the app immediately
          setSession(data.session);
          setUser(data.session.user);

          // Check biometric lock on cold start
          if (Platform.OS !== 'web') {
            try {
              const biometricEnabled = await SecureStore.getItemAsync('crescen_biometric_enabled');
              if (biometricEnabled === 'true') {
                const LocalAuth = require('expo-local-authentication');
                const hasHw = await LocalAuth.hasHardwareAsync();
                const enrolled = await LocalAuth.isEnrolledAsync();
                if (hasHw && enrolled) {
                  setLocked(true);
                }
              }
            } catch {}
          }

          // Step 2: Validate in background (non-blocking)
          // If the token was revoked server-side, onAuthStateChange will EVENTUALLY emit
          // SIGNED_OUT when the SDK's auto-refresh fails. However, this takes seconds —
          // during that window, edge function calls will get 401. The authFetch wrapper
          // handles this by refreshing on 401 and emitting sessionInvalid if refresh fails.
          // getUser() here is a best-effort trigger to speed up SDK detection.
          supabase.auth.getUser(data.session.access_token).catch(() => {});
        } else {
          // No session in local storage — genuinely logged out
          setSession(null);
          setUser(null);
        }
      } catch {
        // Storage read failed — rare, treat as no session
        setSession(null);
        setUser(null);
      }
      setLoading(false);
    })();

    // Cambios de sesión (login, logout, refresh, recovery)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // Breadcrumb con evento + timestamp: si el dashboard vuelve a caerse ~2min tras entrar,
      // se compara la hora con este evento. Un TOKEN_REFRESHED coincidente confirma la causa.
      addBreadcrumb({ category: 'auth', message: `auth event: ${event}`, level: 'info', data: { event, ts: new Date().toISOString(), hasSession: !!session } });
      setSession(session);
      setUser(session?.user ?? null);

      // Track whether we ever had a valid session (for expired detection)
      if (session) {
        hadSessionRef.current = true;
        setSessionExpired(false); // Clear expired banner on successful login
      }

      // Detect session expiry: SIGNED_OUT emitted AFTER having had a session.
      // Does NOT trigger on deliberate signOut (handled separately) or first load without session.
      if (!session && hadSessionRef.current && event === 'SIGNED_OUT') {
        setSessionExpired(true);
      }

      // Detectar token de recovery (backup por si el hash ya se limpió)
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // Listen for session invalidation from authFetch (401 after failed refresh)
  useEffect(() => {
    const { onSessionInvalid } = require('../lib/authFetch');
    const unsub = onSessionInvalid(() => {
      // Mark session as expired and clear user — triggers login screen with banner
      hadSessionRef.current = false; // Prevent double "expired" banner
      setSessionExpired(true);
      setUser(null);
      setSession(null);
    });
    return unsub;
  }, []);

  const clearRecoveryMode = useCallback(() => {
    setRecoveryMode(false);
  }, []);

  // #9 FIX: Auto-logout after 30 min inactivity (web only)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const TIMEOUT = 30 * 60 * 1000; // 30 minutes
    let timer: ReturnType<typeof setTimeout>;

    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const { data } = await supabase.auth.getSession();
        if (data.session) {
          await supabase.auth.signOut();
        }
      }, TIMEOUT);
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach(e => window.addEventListener(e, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      clearTimeout(timer);
      events.forEach(e => window.removeEventListener(e, resetTimer));
    };
  }, []);

  const clearWhoopStorage = () => {
    if (Platform.OS !== 'web') return;
    // Solo limpiar estado OAuth pendiente, NO los tokens ni credenciales
    ['whoop_pending_auth','whoop_oauth_state','whoop_onboarding_step']
      .forEach(k => localStorage.removeItem(k));
  };

  const signUp = useCallback(async (email: string, password: string): Promise<string | null> => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: 'https://crescen.app/app/' },
    });
    if (!error) {
      clearWhoopStorage();
      // Limpiar estado previo para que onboarding arranque limpio
      if (Platform.OS === 'web') {
        localStorage.removeItem('crescen_onboarded');
        localStorage.removeItem('crescen_profile');
        localStorage.removeItem('crescen_progreso_visited');
      }
    }
    return error?.message ?? null;
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<string | null> => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (!error) clearWhoopStorage();
    return error?.message ?? null;
  }, []);

  /**
   * Map a raw Supabase/OAuth error to a Spanish message in the same tone as the
   * email/password flow (informal "vos", no new register). Centralized so both
   * social handlers share it instead of surfacing raw English strings.
   * @param provider  'Google' | 'Apple' — used in the generic fallback.
   */
  const socialErrorMessage = useCallback((raw: string | null | undefined, provider: 'Google' | 'Apple'): string | null => {
    if (!raw) return null;
    const m = raw.toLowerCase();
    if (m.includes('network') || m.includes('failed to fetch') || m.includes('timeout')) {
      return 'Sin conexión. Revisa tu internet e intenta de nuevo.';
    }
    // Any other Supabase/OAuth error → generic, no raw English leaking to the UI.
    return `No pudimos conectar con ${provider}. Intenta de nuevo.`;
  }, []);

  /** Sign in with Google via Supabase OAuth (web: redirect) or native id_token */
  const signInWithGoogle = useCallback(async (): Promise<string | null> => {
    if (Platform.OS === 'web') {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin + '/app/',
        },
      });
      return socialErrorMessage(error?.message, 'Google');
    }

    // Native (iOS + Android): use @react-native-google-signin/google-signin
    try {
      const { GoogleSignin, statusCodes } = await import('@react-native-google-signin/google-signin');

      GoogleSignin.configure({
        webClientId: GOOGLE_WEB_CLIENT_ID,
        iosClientId: Platform.OS === 'ios' ? GOOGLE_IOS_CLIENT_ID : undefined,
        offlineAccess: false,
      });

      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const response = await GoogleSignin.signIn();

      const idToken = response.data?.idToken;
      if (!idToken) {
        return 'No se obtuvo el token de Google. Intentá de nuevo.';
      }

      const { error } = await supabase.auth.signInWithIdToken({
        provider: 'google',
        token: idToken,
      });

      if (!error) clearWhoopStorage();
      return socialErrorMessage(error?.message, 'Google');
    } catch (err: any) {
      const { statusCodes } = await import('@react-native-google-signin/google-signin');
      if (err?.code === statusCodes.SIGN_IN_CANCELLED) {
        return null; // user cancelled — not an error
      }
      if (err?.code === statusCodes.IN_PROGRESS) {
        return null; // already in progress
      }
      if (err?.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        return 'Google Play Services no está disponible en este dispositivo.';
      }
      return socialErrorMessage(err?.message, 'Google');
    }
  }, [socialErrorMessage]);

  /** Sign in with Apple via Supabase OAuth (web: redirect) or native id_token (iOS) */
  const signInWithApple = useCallback(async (): Promise<string | null> => {
    if (Platform.OS !== 'ios') {
      // Web: OAuth redirect flow
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'apple',
        options: {
          redirectTo: Platform.OS === 'web' ? window.location.origin + '/app/' : 'crescen://auth/callback',
        },
      });
      return socialErrorMessage(error?.message, 'Apple');
    }

    // iOS native: use expo-apple-authentication
    try {
      const AppleAuthentication = await import('expo-apple-authentication');

      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });

      const identityToken = credential.identityToken;
      if (!identityToken) {
        return 'No se obtuvo el token de Apple. Intentá de nuevo.';
      }

      const { error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: identityToken,
      });

      if (error) return socialErrorMessage(error.message, 'Apple');

      // Persist fullName if Apple provided it (only on first login ever)
      if (credential.fullName) {
        const givenName = credential.fullName.givenName ?? '';
        const familyName = credential.fullName.familyName ?? '';
        const fullName = [givenName, familyName].filter(Boolean).join(' ');
        if (fullName) {
          await supabase.auth.updateUser({ data: { full_name: fullName } });
        }
      }

      clearWhoopStorage();
      return null;
    } catch (err: any) {
      // User cancelled
      if (err?.code === 'ERR_REQUEST_CANCELED' || err?.code === '1001') {
        return null;
      }
      return socialErrorMessage(err?.message, 'Apple');
    }
  }, [socialErrorMessage]);

  const signOut = useCallback(async () => {
    // Mark as deliberate signout — prevents "session expired" banner
    hadSessionRef.current = false;
    // Clear offline cache for current user before signing out
    const currentUserId = user?.id;
    if (currentUserId) {
      const { clearUserCache } = await import('../lib/offlineCache');
      await clearUserCache(currentUserId);
    }
    await supabase.auth.signOut();
    // Limpiar todo el estado local
    if (Platform.OS === 'web') {
      const keys = Object.keys(localStorage);
      keys.forEach(k => {
        if (!k.startsWith('sb-')) localStorage.removeItem(k);
      });
    } else {
      // Native: limpiar SecureStore (tokens de wearable del usuario anterior)
      const keysToDelete = ['whoop_tokens', 'whoop_client_id', 'whoop_client_secret', 'crescen_wearable_source', 'crescen_wearable_brand'];
      for (const key of keysToDelete) {
        try { await SecureStore.deleteItemAsync(key); } catch {}
      }
    }
  }, []);

  const resetPassword = useCallback(async (email: string): Promise<string | null> => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: 'https://crescen.app/app',
    });
    return error?.message ?? null;
  }, []);

  const updateEmail = useCallback(async (newEmail: string): Promise<string | null> => {
    const { error } = await supabase.auth.updateUser({ email: newEmail });
    return error?.message ?? null;
  }, []);

  const updatePassword = useCallback(async (newPassword: string): Promise<string | null> => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return error?.message ?? null;
  }, []);

  return (
    <AuthContext.Provider value={{ user, session, loading, recoveryMode, sessionExpired, locked, setLocked, clearRecoveryMode, signUp, signIn, signInWithGoogle, signInWithApple, signOut, resetPassword, updateEmail, updatePassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
