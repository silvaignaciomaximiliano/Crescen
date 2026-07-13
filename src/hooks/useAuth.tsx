import { useState, useEffect, useCallback, createContext, useContext } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '../lib/supabaseClient';
import type { Session, User } from '@supabase/supabase-js';

interface AuthCtx {
  user:        User | null;
  session:     Session | null;
  loading:     boolean;
  recoveryMode: boolean;
  clearRecoveryMode: () => void;
  signUp:      (email: string, password: string) => Promise<string | null>;
  signIn:      (email: string, password: string) => Promise<string | null>;
  signOut:     () => Promise<void>;
  resetPassword: (email: string) => Promise<string | null>;
  updateEmail:   (newEmail: string) => Promise<string | null>;
  updatePassword: (newPassword: string) => Promise<string | null>;
}

const AuthContext = createContext<AuthCtx>({
  user: null, session: null, loading: true,
  recoveryMode: false,
  clearRecoveryMode: () => {},
  signUp: async () => null,
  signIn: async () => null,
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

    // Sesión inicial — validar que el usuario aún existe en el server
    supabase.auth.getSession().then(async ({ data }) => {
      if (data.session) {
        // Verify the session is still valid server-side
        const { data: userData, error } = await supabase.auth.getUser(data.session.access_token);
        if (error || !userData?.user) {
          // Token invalid or user deleted — clear session
          await supabase.auth.signOut();
          setSession(null);
          setUser(null);
        } else {
          setSession(data.session);
          setUser(data.session.user);
        }
      } else {
        setSession(null);
        setUser(null);
      }
      setLoading(false);
    });

    // Cambios de sesión (login, logout, refresh, recovery)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      setUser(session?.user ?? null);

      // Detectar token de recovery (backup por si el hash ya se limpió)
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true);
      }
    });

    return () => subscription.unsubscribe();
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

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    // Limpiar todo el estado local
    if (Platform.OS === 'web') {
      const keys = Object.keys(localStorage);
      keys.forEach(k => {
        if (!k.startsWith('sb-')) localStorage.removeItem(k);
      });
    } else {
      // Native: limpiar SecureStore (tokens de wearable del usuario anterior)
      const keysToDelete = ['whoop_tokens', 'whoop_client_id', 'whoop_client_secret', 'crescen_wearable_source'];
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
    <AuthContext.Provider value={{ user, session, loading, recoveryMode, clearRecoveryMode, signUp, signIn, signOut, resetPassword, updateEmail, updatePassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
