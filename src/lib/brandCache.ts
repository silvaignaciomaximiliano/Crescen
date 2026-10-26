/**
 * Cache local de la marca de wearable (Health Connect) — fuente ÚNICA de la clave y la escritura.
 *
 * El sync de Android lee esta clave ANTES que la DB para resolver por qué paquete filtrar
 * (useWearableMetrics). La escribe saveProfile (al guardar wearable_model) y el onAllow del
 * onboarding (ANTES de setSource, para que el primer sync no corra con la marca sin resolver —
 * ver bug A/punto 1). Centralizado acá para no duplicar la clave ni el manejo de plataforma.
 *
 * La CLAVE es la clave INTERNA del wearable (la de PACKAGE_BY_BRAND / wearable_model: 'Garmin',
 * 'Samsung', …), NO el label de display.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export function brandCacheKey(userId: string): string {
  return `crescen_wearable_model_${userId}`;
}

/** Escribe (o borra si brand es falsy) la marca en el cache local, de forma síncrona-segura. */
export async function writeBrandCache(userId: string, brand: string | null | undefined): Promise<void> {
  const key = brandCacheKey(userId);
  try {
    if (Platform.OS === 'web') {
      if (brand) localStorage.setItem(key, brand); else localStorage.removeItem(key);
      return;
    }
    if (brand) await SecureStore.setItemAsync(key, brand);
    else await SecureStore.deleteItemAsync(key);
  } catch { /* best-effort: el sync cae a la DB si el cache no está */ }
}
