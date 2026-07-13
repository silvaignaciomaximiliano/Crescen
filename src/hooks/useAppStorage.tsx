import React, { useState, useEffect, useCallback, useContext, createContext } from 'react';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { aesEncrypt as encrypt, aesDecrypt as decrypt } from '../lib/crypto';

export interface AppProfile {
  name?:    string;
  weight:   string;
  height:   string;
  age:      string;
  goal:     'deficit' | 'manten' | 'super';
  protKg:   string;
  balanceMin?: string;
  balanceMax?: string;
  wearableModel?: string;
  isNutri?: boolean;
}

// — SecureStore helpers —
async function secureSet(key: string, value: string) {
  if (Platform.OS === 'web') { localStorage.setItem(key, value); return; }
  await SecureStore.setItemAsync(key, value);
}

async function secureDel(key: string) {
  if (Platform.OS === 'web') { localStorage.removeItem(key); return; }
  await SecureStore.deleteItemAsync(key);
}

// — Context —
interface AppStorageCtx {
  onboarded:          boolean | null;
  profile:            AppProfile | null;
  completeOnboarding: (prof: AppProfile, cid: string, cs: string, tokens: string, isNutri?: boolean, specialties?: string[]) => Promise<void>;
  saveProfile:        (prof: AppProfile) => Promise<void>;
  resetApp:           () => Promise<void>;
}

const AppStorageContext = createContext<AppStorageCtx>({
  onboarded: null,
  profile: null,
  completeOnboarding: async () => {},
  saveProfile: async () => {},
  resetApp: async () => {},
});

export function AppStorageProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [profile,   setProfile]   = useState<AppProfile | null>(null);

  useEffect(() => {
    if (!user) {
      setOnboarded(null);
      setProfile(null);
      return;
    }

    async function load() {
      const { data, error } = await supabase
        .from('profiles')
        .select('name, weight, height, age, goal, prot_kg, balance_min, balance_max, wearable_model, is_nutri, whoop_client_id, whoop_tokens_enc, whoop_secret_enc')
        .eq('id', user!.id)
        .single();

      if (error || !data) {
        setOnboarded(false);
        return;
      }

      // Nutri without wearable only needs name + is_nutri to be onboarded
      const isNutriNoWearable = data.is_nutri && !data.wearable_model;
      if (!isNutriNoWearable && (!data.weight || !data.height || !data.age || !data.goal)) {
        setOnboarded(false);
        return;
      }

      setProfile({
        name:       data.name || '',
        weight:     String(data.weight),
        height:     String(data.height),
        age:        String(data.age),
        goal:       data.goal as AppProfile['goal'],
        protKg:     String(data.prot_kg),
        balanceMin: data.balance_min ? String(data.balance_min) : undefined,
        balanceMax: data.balance_max ? String(data.balance_max) : undefined,
        wearableModel: data.wearable_model || undefined,
        isNutri: data.is_nutri || false,
      });

      // Restaurar credenciales Whoop desde Supabase → localStorage
      if (data.whoop_client_id) {
        await secureSet('whoop_client_id', data.whoop_client_id);
      }
      if (data.whoop_tokens_enc) {
        try {
          const tokens = await decrypt(data.whoop_tokens_enc, user!.id);
          await secureSet('whoop_tokens', tokens);
        } catch { /* tokens corruptos, ignorar */ }
      }
      if (data.whoop_secret_enc) {
        try {
          const secret = await decrypt(data.whoop_secret_enc, user!.id);
          await secureSet('whoop_client_secret', secret);
        } catch { /* ignorar */ }
      }

      setOnboarded(true);
    }

    load();
  }, [user]);

  const completeOnboarding = useCallback(async (
    prof: AppProfile, cid: string, cs: string, tokens: string, isNutri?: boolean, specialties?: string[]
  ) => {
    if (!user) return;

    // On native, tokens might already be in SecureStore from OAuth (not in the argument)
    let actualTokens = tokens;
    if (!actualTokens && Platform.OS !== 'web') {
      try {
        const stored = await SecureStore.getItemAsync('whoop_tokens');
        if (stored) actualTokens = stored;
      } catch {}
    }

    // Cifrar y guardar en Supabase (crypto.subtle may not be available on native)
    let tokensEnc: string | null = null;
    let secretEnc: string | null = null;
    try {
      const results = await Promise.all([
        actualTokens ? encrypt(actualTokens, user.id) : Promise.resolve(null),
        cs           ? encrypt(cs, user.id)           : Promise.resolve(null),
      ]);
      tokensEnc = results[0];
      secretEnc = results[1];
    } catch {
      // crypto.subtle not available on native — skip encryption, tokens stay in SecureStore only
    }

    const { error: upsertError } = await supabase.from('profiles').upsert({
      id:               user.id,
      name:             prof.name || null,
      weight:           parseFloat(prof.weight) || null,
      height:           parseFloat(prof.height) || null,
      age:              parseInt(prof.age) || null,
      goal:             prof.goal || null,
      prot_kg:          parseFloat(prof.protKg) || null,
      wearable_model:   prof.wearableModel || null,
      is_nutri:         isNutri || false,
      specialties:      specialties && specialties.length ? specialties : null,
      whoop_client_id:  cid,
      whoop_tokens_enc: tokensEnc,
      whoop_secret_enc: secretEnc,
      updated_at:       new Date().toISOString(),
    });

    if (upsertError) {
      // Retry without wearable_model (column might not exist yet)
      await supabase.from('profiles').upsert({
        id:               user.id,
        name:             prof.name || null,
        weight:           parseFloat(prof.weight),
        height:           parseFloat(prof.height),
        age:              parseInt(prof.age),
        goal:             prof.goal,
        prot_kg:          parseFloat(prof.protKg),
        whoop_client_id:  cid,
        whoop_tokens_enc: tokensEnc,
        whoop_secret_enc: secretEnc,
        updated_at:       new Date().toISOString(),
      });
    }

    // También en SecureStore/localStorage para acceso inmediato (solo si hay valor)
    await Promise.all([
      cid          ? secureSet('whoop_client_id',     cid)          : Promise.resolve(),
      cs           ? secureSet('whoop_client_secret', cs)           : Promise.resolve(),
      actualTokens ? secureSet('whoop_tokens',        actualTokens) : Promise.resolve(),
    ]);

    setProfile({ ...prof, isNutri: isNutri || false });
    setOnboarded(true);
  }, [user]);

  const saveProfile = useCallback(async (prof: AppProfile) => {
    if (!user) return;
    await supabase.from('profiles').upsert({
      id:          user.id,
      name:        prof.name || null,
      weight:      parseFloat(prof.weight) || null,
      height:      parseFloat(prof.height) || null,
      age:         parseInt(prof.age) || null,
      goal:        prof.goal,
      prot_kg:     parseFloat(prof.protKg) || null,
      balance_min: prof.balanceMin ? parseInt(prof.balanceMin) : null,
      balance_max: prof.balanceMax ? parseInt(prof.balanceMax) : null,
      updated_at:  new Date().toISOString(),
    });
    setProfile(prof);
  }, [user]);

  const resetApp = useCallback(async () => {
    if (user) {
      await supabase.from('profiles').upsert({
        id:               user.id,
        whoop_client_id:  null,
        whoop_tokens_enc: null,
        whoop_secret_enc: null,
        updated_at:       new Date().toISOString(),
      });
    }
    await Promise.all([
      secureDel('whoop_client_id'),
      secureDel('whoop_client_secret'),
      secureDel('whoop_tokens'),
    ]);
    if (Platform.OS === 'web') {
      ['whoop_client_id','whoop_client_secret','whoop_tokens',
       'whoop_pending_auth','whoop_oauth_state','whoop_onboarding_step']
        .forEach(k => localStorage.removeItem(k));
    }
    setOnboarded(false);
    setProfile(null);
  }, [user]);

  return (
    <AppStorageContext.Provider value={{ onboarded, profile, completeOnboarding, saveProfile, resetApp }}>
      {children}
    </AppStorageContext.Provider>
  );
}

export function useAppStorage() {
  return useContext(AppStorageContext);
}
