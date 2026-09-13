/**
 * Min Version — verificación de versión mínima con bloqueo forzado (por tienda).
 *
 * Lee la tabla Supabase `app_min_version` (una fila por plataforma) y compara
 * el BUILD instalado contra dos umbrales:
 *   installed < min_build          -> bloqueo duro (ForceUpdateScreen)
 *   installed < recommended_build   -> banner recomendado (una vez por versión)
 *
 * Se chequea al arrancar y al volver a foreground (AppState -> active).
 *
 * FAIL-OPEN, sin excepciones: si la tabla es inalcanzable, no hay fila, o algo
 * falla, se usa min_build = 0 / recommended_build = 0 -> NUNCA bloquea. Un error
 * nuestro no puede dejar a nadie afuera. Además se cachea el último valor
 * conocido para no des/bloquear arbitrariamente ante una caída de red puntual.
 *
 * Web se EXCLUYE (no hay tienda; se actualiza sola al recargar).
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { supabase } from './supabaseClient';

export interface MinVersionStatus {
  /** El build instalado está por debajo del mínimo obligatorio -> bloquear. */
  blocked: boolean;
  /** Hay una versión recomendada más nueva (no bloquea). */
  recommended: boolean;
  /** URL de la tienda para esta plataforma. */
  storeUrl: string | null;
  /** Copy override opcional (null = usar copy por defecto de la pantalla). */
  message: string | null;
  /** Build recomendado (para marcar "visto una vez por versión"). */
  recommendedBuild: number;
}

interface MinVersionRow {
  min_build: number;
  recommended_build: number;
  store_url: string;
  message: string | null;
}

const CACHE_KEY = 'crescen_min_version';
const SEEN_KEY = 'crescen_update_recommended_seen'; // guarda el recommended_build ya mostrado

// Default fail-safe: nunca bloquea.
const SAFE_DEFAULT: MinVersionRow = {
  min_build: 0,
  recommended_build: 0,
  store_url: '',
  message: null,
};

/** Build instalado como int monotónico. iOS = buildNumber, Android = versionCode. */
export function getInstalledBuild(): number {
  if (Platform.OS === 'ios') {
    return parseInt(String(Constants.expoConfig?.ios?.buildNumber ?? '0'), 10) || 0;
  }
  if (Platform.OS === 'android') {
    return Number(Constants.expoConfig?.android?.versionCode ?? 0) || 0;
  }
  return 0; // web / desconocido
}

// ─── Cache (AsyncStorage / localStorage) ─────────────────────────────────────

async function readCache(): Promise<MinVersionRow | null> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    }
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

async function writeCache(row: MinVersionRow) {
  try {
    const json = JSON.stringify(row);
    if (Platform.OS === 'web') {
      localStorage.setItem(CACHE_KEY, json);
    } else {
      const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
      await AsyncStorage.setItem(CACHE_KEY, json);
    }
  } catch {}
}

// ─── Fetch desde Supabase ────────────────────────────────────────────────────

async function fetchRow(): Promise<MinVersionRow | null> {
  try {
    const { data, error } = await supabase
      .from('app_min_version')
      .select('min_build, recommended_build, store_url, message')
      .eq('platform', Platform.OS)
      .maybeSingle();
    if (error || !data) return null;
    return {
      min_build: Number(data.min_build) || 0,
      recommended_build: Number(data.recommended_build) || 0,
      store_url: data.store_url ?? '',
      message: data.message ?? null,
    };
  } catch { return null; }
}

// ─── "Visto una vez por versión" para el banner recomendado ──────────────────

export async function wasRecommendedSeen(recommendedBuild: number): Promise<boolean> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw = localStorage.getItem(SEEN_KEY);
    } else {
      const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
      raw = await AsyncStorage.getItem(SEEN_KEY);
    }
    return raw != null && Number(raw) === recommendedBuild;
  } catch { return false; }
}

export async function markRecommendedSeen(recommendedBuild: number): Promise<void> {
  try {
    const val = String(recommendedBuild);
    if (Platform.OS === 'web') {
      localStorage.setItem(SEEN_KEY, val);
    } else {
      const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
      await AsyncStorage.setItem(SEEN_KEY, val);
    }
  } catch {}
}

// ─── API pública ─────────────────────────────────────────────────────────────

/**
 * Chequea la versión mínima. FAIL-OPEN: cualquier fallo -> no bloquea.
 * Web -> siempre { blocked: false, recommended: false }.
 */
export async function checkMinVersion(): Promise<MinVersionStatus> {
  // Web excluida: no hay tienda, se actualiza sola al recargar.
  if (Platform.OS === 'web') {
    return { blocked: false, recommended: false, storeUrl: null, message: null, recommendedBuild: 0 };
  }

  const installed = getInstalledBuild();

  // Intenta remoto; si falla, usa cache; si no hay cache, default fail-safe.
  let row = await fetchRow();
  if (row) {
    await writeCache(row);
  } else {
    row = (await readCache()) ?? SAFE_DEFAULT;
  }

  // Guard extra: si por lo que sea el build no se pudo leer (0), no bloquear.
  const blocked = installed > 0 && installed < row.min_build;
  const recommended = installed > 0 && installed < row.recommended_build;

  return {
    blocked,
    recommended,
    storeUrl: row.store_url || null,
    message: row.message,
    recommendedBuild: row.recommended_build,
  };
}
