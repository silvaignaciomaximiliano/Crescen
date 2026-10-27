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

/**
 * shouldFallbackToYesterday — (f)-1. Decisión PURA de si el revalidate de DB, al no encontrar
 * fila de HOY, debe caer a la fila de AYER con cycle_ended_at IS NULL.
 *
 * SOLO Whoop: su ciclo cruza medianoche (metric_date de ayer sigue siendo el día activo hasta
 * despertar). Apple/HC usan día CALENDARIO — no existe "ciclo abierto de ayer", y sus filas nunca
 * setean cycle_ended_at, así que el fallback aceptaba una fila de ayer y reanclaba cycleDateKey al
 * día anterior (bug Android 95). Para apple/HC → false (no caer a ayer; el sync del día calendario
 * crea la fila de hoy).
 */
export function shouldFallbackToYesterday(
  provider: 'whoop' | 'apple' | 'health_connect' | null | undefined,
): boolean {
  return provider === 'whoop';
}

/**
 * confirmsCalendarDayOnSourceResolve — (f)-2. Decisión PURA de si, al resolver el source, el día
 * (cycleDateKey) queda CONFIRMADO por construcción como el día calendario de hoy, SIN esperar una
 * lectura de la API.
 *
 * Modelo CALENDARIO (día = todayKey() por definición, no hay ciclo que la API deba confirmar):
 *   - apple / health_connect → true.
 *   - MODO OBJETIVO (source null + trackingMode='target') → true: provider 'manual', también
 *     calendario, sin wearable que confirme por API. Sin esto quedaría trabado en Guard1 igual que
 *     el bug de HC (confirmación nunca llega porque no hay sync de salud).
 * Whoop → false (sigue confirmando por el ciclo activo que entrega la API). source null en modo
 * wearable → false (aún no eligió wearable; no confirmar un día que no corresponde a nada).
 */
export function confirmsCalendarDayOnSourceResolve(
  source: 'whoop' | 'apple' | 'health_connect' | null | undefined,
  trackingMode?: 'wearable' | 'target',
): boolean {
  if (source === 'apple' || source === 'health_connect') return true;
  if (source == null && trackingMode === 'target') return true;
  return false;
}

/**
 * shouldCheckClosedDay — (f)-3. Decisión PURA de si addFood debe verificar is_closed y aplicar la
 * redirección al día actual. SOLO apple/health_connect (modelo CALENDARIO, donde el día vigente es
 * todayKey() por construcción y un día anterior cerrado sí es una anomalía a corregir).
 *
 * WHOOP QUEDA FUERA: su día es el cycleDateKey del ciclo (modelo fisiológico que cruza medianoche),
 * NO el día calendario. Redirigir a todayKey() podría sacar la comida del día de su ciclo vigente.
 * Para Whoop (y source null) addFood se comporta como antes del commit 2e2a1d4: sin consulta de
 * is_closed y sin redirección.
 */
export function shouldCheckClosedDay(
  source: 'whoop' | 'apple' | 'health_connect' | null | undefined,
): boolean {
  return source === 'apple' || source === 'health_connect';
}

/**
 * resolveAddFoodDate — (f)-3. Decisión PURA de a qué fecha escribir una comida: si el día vigente
 * está CERRADO (is_closed=true), la comida va al DÍA ACTUAL (todayKey calendario) para no caer en
 * un summary congelado (quedaría huérfana). Si el día está abierto (o no se sabe), usa el vigente.
 *
 * Solo se invoca cuando shouldCheckClosedDay(source) es true (apple/HC). Para Whoop ni siquiera se
 * llama (el provider salta el bloque entero).
 *
 * @param currentDateKey  el dateKey vigente del FoodLogProvider
 * @param todayDateKey    el día calendario actual (todayKey())
 * @param isClosed        si el summary de currentDateKey tiene is_closed=true
 * @returns { date: fecha a escribir, redirected: si hubo redirección }
 */
export function resolveAddFoodDate(
  currentDateKey: string,
  todayDateKey: string,
  isClosed: boolean,
): { date: string; redirected: boolean } {
  if (isClosed && currentDateKey !== todayDateKey) {
    return { date: todayDateKey, redirected: true };
  }
  return { date: currentDateKey, redirected: false };
}
