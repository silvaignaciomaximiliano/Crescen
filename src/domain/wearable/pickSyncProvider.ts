/**
 * pickSyncProvider — decisión PURA de qué sync correr en foreground / auto-refresh / reintentos,
 * dado el source activo y el estado de Whoop. Extraído de useWearableMetrics.runActiveSync (A1)
 * para poder testearlo sin render.
 *
 * REGLA (A1): el ternario viejo `source==='apple'||'health_connect' ? HC : Whoop` caía en Whoop
 * cuando source era null (cuenta nueva en onboarding, antes de que onAllow setee el source) →
 * corría el provider equivocado y bloqueaba el sync real por el mutex compartido.
 *   - apple / health_connect        → 'health' (syncFromHealthPlatform)
 *   - whoop, o whoopStatus==='connected' (aunque source aún no sea 'whoop') → 'whoop'
 *   - resto (source null sin Whoop) → 'none' (NO-OP; se espera a que source resuelva)
 */
export type SyncProviderChoice = 'health' | 'whoop' | 'none';

export function pickSyncProvider(
  source: 'whoop' | 'apple' | 'health_connect' | null | undefined,
  whoopStatus: string | null | undefined,
): SyncProviderChoice {
  if (source === 'apple' || source === 'health_connect') return 'health';
  if (source === 'whoop' || whoopStatus === 'connected') return 'whoop';
  return 'none';
}

/**
 * shouldMarkFirstSync — decisión PURA de si un sync que terminó debe marcar firstSyncDone (A3).
 * Solo cuenta si el sync fue del PROVIDER ACTIVO y EFECTIVAMENTE LEYÓ (didRead). Un sync del
 * provider equivocado (p.ej. Whoop con source null) o abortado antes de leer NO cuenta — si no,
 * un 'no_data' falso aparece por un sync que nunca tocó el provider real.
 *
 * @param activeSource   el source activo al terminar el sync (sourceRef.current)
 * @param syncProvider   qué provider corrió este sync ('whoop' | 'health')
 * @param didRead        si el sync llegó a leer datos (no abortó por token/init/permiso/marca)
 */
export function shouldMarkFirstSync(
  activeSource: 'whoop' | 'apple' | 'health_connect' | null | undefined,
  syncProvider: 'whoop' | 'health',
  didRead: boolean,
): boolean {
  if (!didRead) return false;
  if (syncProvider === 'whoop') return activeSource === 'whoop';
  // 'health' cubre apple y health_connect
  return activeSource === 'apple' || activeSource === 'health_connect';
}

/**
 * pickSuggestedBrand — punto 6. Dado los dataOrigins (packageName→presencia) de la ventana de
 * discovery de 3 días y la marca ELEGIDA (clave interna), sugiere OTRA marca HABILITADA que SÍ
 * escribió, para el banner "¿Usas {X}?".
 *
 * PURA (testeable). Reglas:
 *   - Excluir el paquete de la marca elegida.
 *   - Traducir cada paquete a su CLAVE INTERNA vía keyByPackage (inverso de PACKAGE_BY_BRAND).
 *   - Quedarse solo con las que tienen clave conocida Y están habilitadas (enabledBrands[key]).
 *   - Si hay varias → desempate por ORDEN FIJO de preferencia (preferenceOrder), no por volumen
 *     (decisión: con dos marcas habilitadas alcanza).
 *   - Si ninguna califica (detectada deshabilitada / desconocida / solo la elegida) → null
 *     (el banner queda sin sugerencia).
 *
 * @param dataOrigins     Record<packageName, number> del discovery (presencia; no se usa el valor)
 * @param chosenKey       clave interna de la marca elegida (wearable_model), para excluir su pkg
 * @param packageByBrand  PACKAGE_BY_BRAND (clave interna → package)
 * @param enabledBrands   HC_BRAND_ENABLED (clave interna → bool)
 * @param preferenceOrder orden fijo de desempate (claves internas), p.ej. ['Garmin','Samsung',...]
 * @returns la clave interna sugerida, o null
 */
export function pickSuggestedBrand(
  dataOrigins: Record<string, number> | null | undefined,
  chosenKey: string | null | undefined,
  packageByBrand: Record<string, string>,
  enabledBrands: Record<string, boolean>,
  preferenceOrder: string[],
): string | null {
  if (!dataOrigins) return null;
  const chosenPkg = chosenKey ? packageByBrand[chosenKey] : undefined;
  // Invertir packageByBrand → clave interna por package.
  const keyByPackage: Record<string, string> = {};
  for (const k of Object.keys(packageByBrand)) keyByPackage[packageByBrand[k]] = k;

  // Claves internas candidatas: paquetes presentes (≠ el elegido) que mapean a una marca
  // habilitada.
  const candidates = new Set<string>();
  for (const pkg of Object.keys(dataOrigins)) {
    if (pkg === chosenPkg) continue;
    const key = keyByPackage[pkg];
    if (!key) continue;                 // desconocida (Huawei/Xiaomi/Google Fit) → sin sugerencia
    if (key === chosenKey) continue;    // misma marca elegida
    if (enabledBrands[key] !== true) continue; // deshabilitada → sin sugerencia
    candidates.add(key);
  }
  if (candidates.size === 0) return null;

  // Desempate por orden fijo de preferencia; si alguna candidata no está en el orden, va al final.
  for (const key of preferenceOrder) {
    if (candidates.has(key)) return key;
  }
  // Ninguna en el orden declarado → devolver cualquiera determinística (la primera alfabética).
  return Array.from(candidates).sort()[0] ?? null;
}
