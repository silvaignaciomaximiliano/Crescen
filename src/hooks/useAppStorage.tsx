import React, { useState, useEffect, useCallback, useContext, createContext, useRef } from 'react';
import * as SecureStore from 'expo-secure-store';
import { Platform, AppState } from 'react-native';
import { supabase } from '../lib/supabaseClient';
import { RANGE_PRESETS_BY_GOAL } from '../domain/energyBalance/classifyEnergyBalance';
import { useAuth } from './useAuth';
import { aesEncrypt as encrypt, aesDecrypt as decrypt } from '../lib/crypto';
import { parseDecimal } from '../utils/parseDecimal';
import { captureError } from '../lib/sentry';

export interface AppProfile {
  name?:    string;
  weight:   string;
  height:   string;
  age:      string;
  goal:     'deficit' | 'manten' | 'super';
  protGoal: string;            // Total grams (e.g. "148"). Source of truth.
  carbGoal?: string;           // Total grams carbohydrates (e.g. "200"). Optional.
  protRangeMin?: string;       // Percentage min for protein (e.g. "90")
  protRangeMax?: string;       // Percentage max for protein (e.g. "100")
  carbRangeMin?: string;       // Percentage min for carbs (e.g. "90")
  carbRangeMax?: string;       // Percentage max for carbs (e.g. "100")
  protMonthThreshold?: string; // Monthly threshold: % of days in goal to consider month "cumplido" (e.g. "90")
  carbMonthThreshold?: string; // Monthly threshold for carbs (e.g. "90")
  goalsCustomized?: boolean;   // True once user edits prot/carb goals. Explicit flag, never inferred.
  balanceMin?: string;
  balanceMax?: string;
  /** Modo de seguimiento. 'wearable' = balance contra el gasto del wearable (default, el de siempre).
   * 'target' = sin wearable, sigue un OBJETIVO de calorías (cuánto quiere comer). Flag EXPLÍCITO,
   * nunca inferido de source null (que es ambiguo entre "cargando"/"sin wearable"/"modo objetivo"). */
  trackingMode?: 'wearable' | 'target';
  /** Objetivo de calorías del usuario (kcal/día) en modo 'target'. Null en modo wearable. */
  caloricTarget?: string;
  /** Rango % del objetivo de calorías (modo target). PROPIO — NO reusa balanceMin/Max del perfil
   * (esos son el rango sobre el GASTO). Default 90/110 (simétrico: comer el objetivo). */
  targetRangeMin?: string;
  targetRangeMax?: string;
  wearableModel?: string;
  /** Health Connect dataOrigin packageName to filter reads. Prevents calorie duplication. */
  wearableDataOrigin?: string;
  /** The single active wearable provider. Governs sync, reads, and day closure.
   * Only written on explicit user choice. NULL = no provider selected yet. */
  activeProvider?: 'whoop' | 'apple' | 'health_connect' | null;
  isNutri?: boolean;
  nutriCaloricRef?: number;       // Referencia calórica del nutricionista (informativa)
  nutriCaloricRefDate?: string;   // Fecha de la referencia (YYYY-MM-DD)
  /** ISO timestamp of explicit Coach consent (Apple 5.1.2(i)). undefined = not yet
   * accepted → Coach shows the gate and blocks sending. Set only after the DB confirms. */
  coachConsentAt?: string;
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
  profileLoadFailed:  boolean;
  profileLoading:     boolean;
  completeOnboarding: (prof: AppProfile, cid: string, cs: string, tokens: string, isNutri?: boolean, specialties?: string[]) => Promise<void>;
  saveProfile:        (prof: AppProfile) => Promise<void>;
  resetApp:           () => Promise<void>;
}

const AppStorageContext = createContext<AppStorageCtx>({
  onboarded: null,
  profile: null,
  profileLoadFailed: false,
  profileLoading: true,
  completeOnboarding: async () => {},
  saveProfile: async () => {},
  resetApp: async () => {},
});

export function AppStorageProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [profile,   setProfile]   = useState<AppProfile | null>(null);
  const [profileLoadFailed, setProfileLoadFailed] = useState(false);
  // True while the initial profile load is in flight (or retrying after a transient
  // error). Consumers that DERIVE state from the profile (e.g. App.tsx deriving the
  // wearable `source` from active_provider) must NOT treat a null/absent field as
  // authoritative while this is true — otherwise a resume-time reload window can clear
  // `source` and flash "Sin wearable conectado" over live data.
  const [profileLoading, setProfileLoading] = useState(true);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);

  useEffect(() => {
    if (!user) {
      setOnboarded(null);
      setProfile(null);
      setProfileLoadFailed(false);
      setProfileLoading(false);
      retryCountRef.current = 0;
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
      return;
    }

    setProfileLoading(true);
    async function load() {
      const { data, error } = await supabase
        .from('profiles')
        .select('name, weight, height, age, goal, prot_goal, carb_goal, prot_range_min, prot_range_max, carb_range_min, carb_range_max, prot_month_threshold, carb_month_threshold, goals_customized, balance_min, balance_max, tracking_mode, caloric_target, target_range_min, target_range_max, wearable_model, wearable_data_origin, active_provider, is_nutri, nutri_caloric_ref, nutri_caloric_ref_date, whoop_client_id, whoop_tokens_enc, whoop_secret_enc, onboarding_completed, coach_consent_at')
        .eq('id', user!.id)
        .single();

      if (error || !data) {
        // Distinguish "profile doesn't exist" from "network/auth error".
        // PGRST116 = "JSON object requested, multiple (or no) rows returned" → no profile row.
        const isNoRows = error?.code === 'PGRST116' || (!error && !data);
        if (isNoRows) {
          setOnboarded(false);
          setProfileLoadFailed(false);
          setProfileLoading(false);
          return;
        }
        // Network/transient error: show connectivity warning after 3s, keep retrying.
        retryCountRef.current += 1;
        if (retryCountRef.current >= 2) {
          // After ~3s (first attempt + 1 retry), show the warning
          setProfileLoadFailed(true);
        }
        // Schedule retry (every 3s, indefinitely until success or user kills app)
        retryTimerRef.current = setTimeout(() => load(), 3000);
        return;
      }

      // Success — clear retry state
      retryCountRef.current = 0;
      setProfileLoadFailed(false);
      setProfileLoading(false);
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }

      // Onboarded = profile exists with explicit onboarding_completed flag.
      // PRINCIPLE: onboarding completes once and never re-triggers for existing users.
      // Fallback for legacy users: if no flag but has weight (completed old onboarding), consider onboarded.
      if (!data.onboarding_completed && !data.weight) {
        setOnboarded(false);
        return;
      }

      // Protein goal: read from prot_goal (total grams). Null = user hasn't set one yet.
      const protGoalValue = data.prot_goal ? String(data.prot_goal) : '';

      setProfile({
        name:       data.name || '',
        weight:     String(data.weight),
        height:     String(data.height),
        age:        String(data.age),
        goal:       data.goal as AppProfile['goal'],
        protGoal:   protGoalValue,
        carbGoal:   data.carb_goal ? String(data.carb_goal) : undefined,
        protRangeMin: data.prot_range_min ? String(data.prot_range_min) : undefined,
        protRangeMax: data.prot_range_max ? String(data.prot_range_max) : undefined,
        carbRangeMin: data.carb_range_min ? String(data.carb_range_min) : undefined,
        carbRangeMax: data.carb_range_max ? String(data.carb_range_max) : undefined,
        protMonthThreshold: data.prot_month_threshold != null ? String(data.prot_month_threshold) : undefined,
        carbMonthThreshold: data.carb_month_threshold != null ? String(data.carb_month_threshold) : undefined,
        goalsCustomized: data.goals_customized || false,
        balanceMin: data.balance_min ? String(data.balance_min) : undefined,
        balanceMax: data.balance_max ? String(data.balance_max) : undefined,
        trackingMode: (data.tracking_mode as AppProfile['trackingMode']) || 'wearable',
        caloricTarget: data.caloric_target ? String(data.caloric_target) : undefined,
        targetRangeMin: data.target_range_min != null ? String(data.target_range_min) : undefined,
        targetRangeMax: data.target_range_max != null ? String(data.target_range_max) : undefined,
        wearableModel: data.wearable_model || undefined,
        wearableDataOrigin: data.wearable_data_origin || undefined,
        activeProvider: data.active_provider || null,
        isNutri: data.is_nutri || false,
        nutriCaloricRef: data.nutri_caloric_ref || undefined,
        nutriCaloricRefDate: data.nutri_caloric_ref_date || undefined,
        coachConsentAt: data.coach_consent_at || undefined,
      });

      // Restaurar credenciales Whoop desde Supabase → localStorage
      if (data.whoop_client_id) {
        await secureSet('whoop_client_id', data.whoop_client_id);
      }
      if (__DEV__) console.log(`[appStorage] whoop_tokens_enc present: ${!!data.whoop_tokens_enc}, length: ${data.whoop_tokens_enc?.length ?? 0}`);
      if (data.whoop_tokens_enc) {
        try {
          if (__DEV__) console.log(`[appStorage] decrypting whoop_tokens_enc (${data.whoop_tokens_enc.length} chars) with key=${user!.id.slice(0,8)}...`);
          const tokens = await decrypt(data.whoop_tokens_enc, user!.id);
          if (__DEV__) console.log(`[appStorage] decrypt SUCCESS, writing to localStorage (${tokens.length} chars)`);
          await secureSet('whoop_tokens', tokens);
          if (__DEV__) {
            const verify = localStorage.getItem('whoop_tokens');
            console.log(`[appStorage] localStorage verify: whoop_tokens=${verify ? 'EXISTS (' + verify.length + ' chars)' : 'NULL'}`);
          }
        } catch (e) {
          if (__DEV__) console.error(`[appStorage] decrypt FAILED:`, e);
        }
      } else {
        if (__DEV__) console.log(`[appStorage] whoop_tokens_enc is NULL/empty — no tokens to restore`);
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
    return () => {
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
    };
    // Key by user?.id, NOT the user object: Supabase TOKEN_REFRESHED replaces the user object
    // periodically. Keying on the object re-ran the profile load (which restores Whoop tokens to
    // storage and re-sets onboarded) on every refresh — churn. user?.id only changes on real login.
  }, [user?.id]);

  // Task 5: Revalidate profile when app returns to foreground.
  // Also retries initial load if it failed (profileLoadedRef.current = false + onboarded = null).
  const profileLoadedRef = useRef(false);
  useEffect(() => {
    if (!user) return;
    profileLoadedRef.current = !!profile;

    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active') return;
      // If profile never loaded (network error on initial load), trigger full reload
      if (!profileLoadedRef.current) {
        // Re-run the initial load. Reset retry count so the warning logic starts fresh.
        retryCountRef.current = 0;
        const { data, error } = await supabase
          .from('profiles')
          .select('onboarding_completed, weight')
          .eq('id', user.id)
          .maybeSingle();
        if (data) {
          // Connection restored — trigger a full re-mount by toggling user dependency
          // Simplest: just reload the window on web, or re-run the initial effect.
          // Since we can't re-trigger the [user] effect, call the same query inline:
          setProfileLoadFailed(false);
          // Let the retry timer's next iteration succeed (it's still running)
        }
        return;
      }
      // Normal foreground revalidation: pick up nutri changes, goal updates, etc.
      try {
        const { data } = await supabase
          .from('profiles')
          .select('goal, balance_min, balance_max, tracking_mode, caloric_target, target_range_min, target_range_max, prot_goal, carb_goal, prot_range_min, prot_range_max, carb_range_min, carb_range_max, prot_month_threshold, carb_month_threshold, weight, nutri_caloric_ref, nutri_caloric_ref_date, active_provider, wearable_model')
          .eq('id', user.id)
          .single();
        if (!data) return;
        setProfile(prev => {
          if (!prev) return prev;
          const protGoalValue = data.prot_goal
            ? String(data.prot_goal)
            : (prev.protGoal || '');
          return {
            ...prev,
            // Revalidate the wearable source on foreground: a confirmed DB read is
            // authoritative. This is what lets `source` recover after returning from an
            // external app (browser/IAP) without a cold restart. `|| null` is safe here
            // because we're inside a successful read (data != null) — not a transient.
            activeProvider: (data.active_provider as AppProfile['activeProvider']) || null,
            wearableModel: data.wearable_model || prev.wearableModel,
            goal: data.goal as AppProfile['goal'] || prev.goal,
            balanceMin: data.balance_min ? String(data.balance_min) : prev.balanceMin,
            balanceMax: data.balance_max ? String(data.balance_max) : prev.balanceMax,
            trackingMode: (data.tracking_mode as AppProfile['trackingMode']) || prev.trackingMode || 'wearable',
            caloricTarget: data.caloric_target ? String(data.caloric_target) : prev.caloricTarget,
            targetRangeMin: data.target_range_min != null ? String(data.target_range_min) : prev.targetRangeMin,
            targetRangeMax: data.target_range_max != null ? String(data.target_range_max) : prev.targetRangeMax,
            protGoal: protGoalValue,
            carbGoal: data.carb_goal ? String(data.carb_goal) : prev.carbGoal,
            protRangeMin: data.prot_range_min ? String(data.prot_range_min) : prev.protRangeMin,
            protRangeMax: data.prot_range_max ? String(data.prot_range_max) : prev.protRangeMax,
            carbRangeMin: data.carb_range_min ? String(data.carb_range_min) : prev.carbRangeMin,
            carbRangeMax: data.carb_range_max ? String(data.carb_range_max) : prev.carbRangeMax,
            protMonthThreshold: data.prot_month_threshold != null ? String(data.prot_month_threshold) : prev.protMonthThreshold,
            carbMonthThreshold: data.carb_month_threshold != null ? String(data.carb_month_threshold) : prev.carbMonthThreshold,
            weight: data.weight ? String(data.weight) : prev.weight,
            nutriCaloricRef: data.nutri_caloric_ref || undefined,
            nutriCaloricRefDate: data.nutri_caloric_ref_date || undefined,
          };
        });
      } catch { /* offline — keep current values */ }
    });
    return () => sub.remove();
  }, [user, profile?.goal]);

  const completeOnboarding = useCallback(async (
    prof: AppProfile, cid: string, cs: string, tokens: string, isNutri?: boolean, specialties?: string[]
  ) => {
    if (!user) return;

    // GUARD: never overwrite an existing completed profile.
    // This prevents the bug where a transient error causes onboarded=false,
    // the user sees onboarding, and completing it would overwrite real data.
    const { data: existing } = await supabase
      .from('profiles')
      .select('onboarding_completed')
      .eq('id', user.id)
      .maybeSingle();
    if (existing?.onboarding_completed) {
      // Profile already exists and is complete — skip the write, just mark as onboarded
      setOnboarded(true);
      return;
    }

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

    const payload: Record<string, any> = {
      id:               user.id,
      is_nutri:         isNutri || false,
      onboarding_completed: true,
      updated_at:       new Date().toISOString(),
      balance_min:      prof.balanceMin ? parseInt(prof.balanceMin) : (RANGE_PRESETS_BY_GOAL[prof.goal]?.deficitMin ?? 70),
      balance_max:      prof.balanceMax ? parseInt(prof.balanceMax) : (RANGE_PRESETS_BY_GOAL[prof.goal]?.deficitMax ?? 90),
    };
    // Only include fields with real values — never overwrite existing data with null
    if (prof.name) payload.name = prof.name;
    const w = parseDecimal(prof.weight);
    if (w !== null && w >= 20 && w <= 300) payload.weight = w;
    const h = parseDecimal(prof.height);
    if (h !== null && h >= 50 && h <= 250) payload.height = h;
    if (prof.age && parseInt(prof.age)) payload.age = parseInt(prof.age);
    if (prof.goal) payload.goal = prof.goal;
    if (prof.protGoal && parseInt(prof.protGoal)) payload.prot_goal = parseInt(prof.protGoal);
    if (prof.wearableModel) payload.wearable_model = prof.wearableModel;
    // Persist the chosen wearable source at onboarding completion. GENERAL (not
    // Whoop-specific): whichever provider the user connected. Without this, a fresh
    // Whoop user ended up with active_provider=NULL in the DB — and since the derive
    // effect (App.tsx) treats the DB as authoritative, every launch re-read NULL,
    // cleared `source`, and showed "Sin wearable conectado" in red despite live data.
    // The caller (App.tsx onComplete) sets prof.activeProvider from the actual flow
    // (Whoop via tokens, Apple/HC via the picked brand). When Apple/HC get re-enabled
    // behind APPLE_HEALTH_ENABLED / HEALTH_CONNECT_ENABLED, this covers them too — no special case.
    if (prof.activeProvider) payload.active_provider = prof.activeProvider;
    // Conectar un wearable devuelve el modo a 'wearable' (deja de seguir un objetivo). Explícito:
    // un provider real = hay gasto → balance contra gasto. Si no hay provider, respeta el modo que
    // venga (prof.trackingMode) o conserva el actual por default de la columna.
    if (prof.activeProvider) payload.tracking_mode = 'wearable';
    else if (prof.trackingMode) payload.tracking_mode = prof.trackingMode;
    if (specialties && specialties.length) payload.specialties = specialties;
    if (cid) payload.whoop_client_id = cid;
    if (tokensEnc) payload.whoop_tokens_enc = tokensEnc;
    if (secretEnc) payload.whoop_secret_enc = secretEnc;

    const { error: upsertError } = await supabase.from('profiles').upsert(payload);

    if (upsertError) {
      // Retry without the newer columns (might not exist yet in older DBs)
      delete payload.wearable_model;
      delete payload.active_provider;
      await supabase.from('profiles').upsert(payload);
    }

    // También en SecureStore/localStorage para acceso inmediato (solo si hay valor)
    await Promise.all([
      cid          ? secureSet('whoop_client_id',     cid)          : Promise.resolve(),
      cs           ? secureSet('whoop_client_secret', cs)           : Promise.resolve(),
      actualTokens ? secureSet('whoop_tokens',        actualTokens) : Promise.resolve(),
    ]);

    const preset = RANGE_PRESETS_BY_GOAL[prof.goal];
    setProfile({
      ...prof,
      isNutri: isNutri || false,
      balanceMin: prof.balanceMin ?? String(preset?.deficitMin ?? 70),
      balanceMax: prof.balanceMax ?? String(preset?.deficitMax ?? 90),
    });
    setOnboarded(true);
  }, [user]);

  const saveProfile = useCallback(async (prof: AppProfile) => {
    if (!user) return;
    const payload: Record<string, any> = {
      id:              user.id,
      updated_at:      new Date().toISOString(),
    };
    // Only include fields that have real values — never overwrite with null
    if (prof.name) payload.name = prof.name;
    const w = parseDecimal(prof.weight);
    if (w !== null && w >= 20 && w <= 300) payload.weight = w;
    const h = parseDecimal(prof.height);
    if (h !== null && h >= 50 && h <= 250) payload.height = h;
    if (prof.age && parseInt(prof.age)) payload.age = parseInt(prof.age);
    if (prof.goal) payload.goal = prof.goal;
    if (prof.protGoal && parseInt(prof.protGoal)) payload.prot_goal = parseInt(prof.protGoal);
    if (prof.carbGoal !== undefined) payload.carb_goal = prof.carbGoal ? parseInt(prof.carbGoal) : null;
    if (prof.protRangeMin) payload.prot_range_min = parseInt(prof.protRangeMin);
    if (prof.protRangeMax) payload.prot_range_max = parseInt(prof.protRangeMax);
    if (prof.carbRangeMin) payload.carb_range_min = parseInt(prof.carbRangeMin);
    if (prof.carbRangeMax) payload.carb_range_max = parseInt(prof.carbRangeMax);
    if (prof.protMonthThreshold !== undefined) payload.prot_month_threshold = prof.protMonthThreshold ? parseInt(prof.protMonthThreshold) : null;
    if (prof.carbMonthThreshold !== undefined) payload.carb_month_threshold = prof.carbMonthThreshold ? parseInt(prof.carbMonthThreshold) : null;
    if (prof.goalsCustomized) payload.goals_customized = true;
    if (prof.wearableModel !== undefined) payload.wearable_model = prof.wearableModel || null;
    if (prof.wearableDataOrigin !== undefined) payload.wearable_data_origin = prof.wearableDataOrigin || null;
    if (prof.activeProvider !== undefined) payload.active_provider = prof.activeProvider || null;
    if (prof.coachConsentAt !== undefined) payload.coach_consent_at = prof.coachConsentAt || null;
    if (prof.balanceMin) payload.balance_min = parseInt(prof.balanceMin);
    if (prof.balanceMax) payload.balance_max = parseInt(prof.balanceMax);
    // Modo objetivo (sin wearable). tracking_mode SIEMPRE se escribe cuando viene (es el flag que
    // gobierna el modo; incluye volver a 'wearable' al conectar un wearable). caloric_target y los
    // rangos solo se escriben cuando traen valor (no pisar con null un objetivo ya definido).
    if (prof.trackingMode !== undefined) payload.tracking_mode = prof.trackingMode;
    if (prof.caloricTarget !== undefined) payload.caloric_target = prof.caloricTarget ? parseInt(prof.caloricTarget) : null;
    if (prof.targetRangeMin) payload.target_range_min = parseInt(prof.targetRangeMin);
    if (prof.targetRangeMax) payload.target_range_max = parseInt(prof.targetRangeMax);

    const { error: upsertError } = await supabase.from('profiles').upsert(payload);
    if (upsertError) {
      captureError(`saveProfile upsert failed: ${upsertError.message}`, {
        level: 'error',
        tags: { source: 'profile_save' },
        extra: { code: upsertError.code, details: upsertError.details, hint: upsertError.hint, payload_keys: Object.keys(payload), active_provider_value: payload.active_provider },
      });
    }
    // Mantener el CACHE de marca de Health Connect (crescen_wearable_model_<user>) en sincronía
    // con wearable_model, en el MISMO lugar que escribe la DB. El sync de Android lee ese cache
    // antes que la DB para no caer a sin-filtro cuando la query a profiles falla (ver
    // useWearableMetrics). Si el cambio de marca NO actualizara el cache acá, una query fallida
    // tras cambiar (p.ej. Garmin→Samsung) haría que el sync filtre por la marca VIEJA desde el
    // cache. Por eso se escribe/invalida en cada cambio de wearableModel, no solo cuando el sync
    // resuelve de la DB. Clave presente aunque valga null/'' = borrar (marca removida).
    if (user && prof.wearableModel !== undefined) {
      const brandCacheKey = `crescen_wearable_model_${user.id}`;
      try {
        if (prof.wearableModel) await secureSet(brandCacheKey, prof.wearableModel);
        else await secureDel(brandCacheKey);
      } catch {}
    }
    // Merge, NO reemplazar: los editores de Configuración arman un objeto PARCIAL (solo los
    // campos que editan) y omiten activeProvider/wearableModel. Un setProfile(prof) directo
    // tumbaba esos campos en memoria → el effect que deriva source los leía como "sin wearable"
    // y llamaba setSource(null) con Whoop vivo (bug de la desconexión a los ~2min).
    // Preservar del perfil previo las claves AUSENTES en `prof`. Las claves PRESENTES (aunque
    // valgan undefined, ej. carbGoal cuando el usuario lo vació) sí se aplican — el spread solo
    // copia claves propias de `prof`, así "no lo mando" (ausente) ≠ "lo vacío" (presente=undefined).
    setProfile(prev => (prev ? { ...prev, ...prof } : prof));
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
    <AppStorageContext.Provider value={{ onboarded, profile, profileLoadFailed, profileLoading, completeOnboarding, saveProfile, resetApp }}>
      {children}
    </AppStorageContext.Provider>
  );
}

export function useAppStorage() {
  return useContext(AppStorageContext);
}
