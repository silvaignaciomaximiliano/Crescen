/**
 * Health Connect Service — Android integration.
 * Wraps react-native-health-connect for Crescen.
 * Only runs on Android; all calls are no-ops on other platforms.
 *
 * IMPORTANT: Errors are NOT silenced. Functions return null on failure
 * and report to Sentry. A null return means "query failed", distinct from
 * 0 which means "query succeeded, no calories burned".
 */
import { Platform } from 'react-native';
import { reportEvent, crumb } from '../lib/sentryReport';

let HealthConnect: any = null;

function getHC() {
  if (Platform.OS !== 'android') return null;
  if (HealthConnect) return HealthConnect;
  try {
    HealthConnect = require('react-native-health-connect');
    return HealthConnect;
  } catch { return null; }
}

/**
 * Initialize Health Connect SDK. Returns true if available.
 */
export async function initHealthConnect(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const HC = getHC();
  if (!HC) return false;
  try {
    const available = await HC.initialize();
    return available;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] initialize failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-init-error'],
      extra: { error: (e as any)?.message },
    });
    return false;
  }
}

/**
 * Permission result from Health Connect request + verification.
 * 'all' = critical calorie perms + others granted
 * 'partial' = some perms granted but NO calorie perms (can't read expenditure)
 * 'denied' = nothing granted or request failed
 * 'unavailable' = the HC client could not be initialized (SDK not ready). This is NOT the
 *   same as the user denying: it must route to the "Health Connect not available" screen,
 *   never to the "activate permissions in Settings" copy.
 */
export type HCPermissionResult = 'all' | 'partial' | 'denied' | 'unavailable';

/**
 * Request permissions for all required record types, then VERIFY what was actually granted.
 * The verification step (getGrantedPermissions) is critical: requestPermission returns
 * after the dialog closes regardless of user action, and may include stale grants.
 *
 * FIRST STEP — initialize the client. HC.requestPermission / getGrantedPermissions throw
 * "Health Connect client is not initialized" if initialize() wasn't awaited first.
 * getSdkStatus() (used by getHealthConnectAvailability) does NOT initialize the client, so a
 * caller that only checked availability still needs this. We init HERE, inside the function
 * that uses the client, so every caller is covered without having to remember (the sync path
 * also inits on its own; initialize() is idempotent, so a double init is harmless). A failed
 * init returns 'unavailable' → the caller routes to the not-available screen, not "no access".
 */
export async function requestHealthConnectPermissions(): Promise<HCPermissionResult> {
  if (Platform.OS !== 'android') return 'denied';
  const HC = getHC();
  if (!HC) return 'denied';

  // Initialize the native client before any HC operation. Without this, requestPermission
  // throws "Health Connect client is not initialized" and the user falls into "no access"
  // even though HC is installed and working.
  const initialized = await initHealthConnect();
  if (!initialized) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] initialize failed before requestPermission',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-init-before-request'],
    });
    return 'unavailable';
  }

  try {
    // The app needs exactly: active + basal calories + sleep, OR total calories (= active+basal)
    // + sleep. Nothing else. Steps and HeartRate were requested but NEVER fed the balance
    // (Steps had no reader at all; HeartRate was read only by the permission probe, which no
    // longer needs it) — removed to not declare permissions the app doesn't use (Google policy).
    const permissions = [
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
      { accessType: 'read', recordType: 'BasalMetabolicRate' },
      { accessType: 'read', recordType: 'TotalCaloriesBurned' },
      { accessType: 'read', recordType: 'SleepSession' },
    ];
    await HC.requestPermission(permissions);

    // POST-VERIFICATION: don't trust the return of requestPermission.
    // Read actual granted permissions to confirm critical ones are present.
    const granted: { accessType: string; recordType: string }[] = await HC.getGrantedPermissions();
    crumb('sync', `[HC] requestPermission + verify: ${granted?.length ?? 0} permissions granted`);

    if (!granted || granted.length === 0) return 'denied';

    // Critical: at least one calorie read permission (Total OR Active)
    const hasCalories = granted.some(
      (p) => p.accessType === 'read' && (p.recordType === 'TotalCaloriesBurned' || p.recordType === 'ActiveCaloriesBurned')
    );

    if (hasCalories) return 'all';

    // Has SOME permissions but not calories → partial
    return 'partial';
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] requestPermission failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-permission-error'],
      extra: { error: (e as any)?.message },
    });
    return 'denied';
  }
}

/**
 * Check if Health Connect is available on the device.
 */
export async function isHealthConnectAvailable(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const HC = getHC();
  if (!HC) return false;
  try {
    const status = await HC.getSdkStatus();
    return status === 3; // SDK_AVAILABLE = 3
  } catch { return false; }
}

/**
 * Get Health Connect SDK availability status.
 * Returns: 'available' | 'not_installed' | 'update_required' | 'unavailable'
 * - available: HC is ready to use
 * - not_installed: HC app not on device (can be installed from Play Store)
 * - update_required: HC app needs update
 * - unavailable: not Android or SDK can't load (no Google Play Services)
 */
export type HCAvailability = 'available' | 'not_installed' | 'update_required' | 'unavailable';

export async function getHealthConnectAvailability(): Promise<HCAvailability> {
  if (Platform.OS !== 'android') return 'unavailable';
  const HC = getHC();
  if (!HC) return 'unavailable';
  try {
    const status = await HC.getSdkStatus();
    // SDK statuses: 1 = UNAVAILABLE, 2 = PROVIDER_UPDATE_REQUIRED, 3 = AVAILABLE
    if (status === 3) return 'available';
    if (status === 2) return 'update_required';
    return 'not_installed';
  } catch {
    return 'unavailable';
  }
}

/**
 * ═══ HEALTH CONNECT CALORIE DECISION TABLE ═══
 *
 * Different wearable manufacturers write different record type combinations:
 * - Garmin, Samsung: TotalCaloriesBurned (active + basal combined)
 * - Huawei, Fitbit: ActiveCaloriesBurned + BasalMetabolicRate (separate)
 * - Apple Health: own path, not affected (always active + basal as accrued values)
 *
 * We read via the NATIVE AGGREGATION (aggregateRecord), NOT raw records:
 *   TotalCaloriesBurned  → ENERGY_TOTAL          (kcal, already active+basal)
 *   ActiveCaloriesBurned → ACTIVE_CALORIES_TOTAL (kcal)
 *   BasalMetabolicRate   → BASAL_CALORIES_TOTAL  (kcal, integrated over the interval)
 *
 * | Total | Active | Basal | Strategy                  | Completeness      | Branch       |
 * |-------|--------|-------|---------------------------|-------------------|--------------|
 * | ✓     | any    | any   | Use Total (ignore others) | complete          | total        |
 * | ✗     | ✓      | ✓     | Active + Basal (summed)   | complete          | active_basal |
 * | ✗     | ✓      | ✗     | Active only               | partial_no_basal  | active_only  |
 * | ✗     | ✗      | ✓     | Basal only                | partial_no_active | basal_only   |
 * | ✗     | ✗      | ✗     | No data                   | none              | none         |
 *
 * RULE: Total includes Active+Basal. If Total exists, NEVER add Active or Basal.
 *
 * NO PRORATION. The old code read BasalMetabolicRate as raw InstantRecords (exposed as a
 * RATE, inKilocaloriesPerDay) and did `BMR × hoursElapsed / 24` — a straight-line estimate
 * that assumed the basal was constant all day, and needed two plausibility guards to catch
 * manufacturers writing accumulated values disguised as a rate. The native aggregation
 * BASAL_CALORIES_TOTAL returns the basal energy already integrated over the interval, so the
 * proration and the guards are gone. `partial_no_active` now means "real basal, no activity",
 * NOT "estimated basal" — the app no longer invents the basal component.
 *
 * partial_no_basal still underestimates (active without basal) — the app MUST declare it.
 *
 * ─── PENDING DEVICE VERIFICATION (not confirmable from the repo) ──────────
 * 1. aggregateRecord with a single-origin dataOriginFilter returns the correct total and does
 *    NOT re-sum across records of that same origin.
 * 2. AggregateResult.dataOrigins is actually POPULATED by react-native-health-connect v3.5.3.
 *    It's the discriminator for "has data" vs "value is 0". The hasData() helper below has a
 *    fallback (kcal > 0) so that IF dataOrigins comes empty on a real device, the completeness
 *    states degrade toward "show the measured expenditure" rather than collapsing to 'none' —
 *    it fails toward no-data-shown, never toward an invented number. Confirm on a Galaxy.
 * 3. BASAL_CALORIES_TOTAL on a real Samsung device returns the expected daily basal.
 * ─────────────────────────────────────────────────────────────────────────
 */

export type CalorieCompleteness = 'complete' | 'partial_no_basal' | 'partial_no_active' | 'none';

/** Tipo de dispositivo de Health Connect (metadata.device.type). Numérico en la lib; lo mapeamos
 *  a nombre legible para el diagnóstico. */
/** Desglose por record type de calorías (SOLO diagnóstico): cuántos registros y cuánta kcal aportó
 *  cada tipo para un origen dado. Responde "¿Garmin escribe solo Total, o también Active/Basal?". */
export type HCRecordTypeBreakdown = {
  /** Cantidad de registros de ese record type. */
  recordCount: number;
  /** Suma de kcal de esos registros (cada tipo por separado; NO se mezclan). */
  kcal: number;
};

export type HCDeviceInfo = {
  /** 'watch' | 'phone' | 'ring' | 'scale' | 'chest_strap' | 'fitness_band' | 'head_mounted' | 'unknown' */
  type: string;
  /** Fabricante (metadata.device.manufacturer), si viene. */
  manufacturer?: string;
  /** Modelo (metadata.device.model), si viene. */
  model?: string;
  /** Cuántos registros de calorías de ese origen aportaron esta info (muestreo del diagnóstico). */
  recordCount: number;
  /** Record types de calorías encontrados para este origen, cada uno con su cantidad y suma de kcal.
   *  Claves: 'TotalCaloriesBurned' | 'ActiveCaloriesBurned' | 'BasalMetabolicRate'. */
  recordTypes?: Partial<Record<'TotalCaloriesBurned' | 'ActiveCaloriesBurned' | 'BasalMetabolicRate', HCRecordTypeBreakdown>>;
  /** metadata.lastModifiedTime MÁS RECIENTE entre sus registros de calorías (ISO). Cuándo escribió
   *  Garmin por última vez — distinto del endTime 23:59 del registro diario. */
  lastModifiedTime?: string;
  /** startTime del registro cuyo lastModifiedTime es el más reciente (ISO). */
  lastModifiedRecordStart?: string;
  /** endTime del registro cuyo lastModifiedTime es el más reciente (ISO) — típicamente 23:59. */
  lastModifiedRecordEnd?: string;
};

/** Diagnostic data from a calorie read — enough to reconstruct why the result was what it was. */
export interface CalorieReadDiagnostics {
  totalKcal: number;
  activeKcal: number;
  basalKcal: number;
  decisionBranch: 'total' | 'active_basal' | 'active_only' | 'basal_only' | 'none';
  /** Map of dataOrigin packageName → presence (1). Multiple entries = potential duplication. */
  dataOrigins: Record<string, number>;
  /** The filter applied (null = discovery mode, no filter) */
  appliedFilter: string | null;
  /** SOLO DIAGNÓSTICO (prueba Samsung: ¿banda vs. teléfono?). Por cada origen (packageName), el
   *  tipo de dispositivo + fabricante/modelo de sus registros de calorías (metadata.device de HC).
   *  NO alimenta la lógica de balance/completeness — es info para Sentry. undefined si el read
   *  diagnóstico falló o no corrió. (Android/HC-only.) */
  deviceByOrigin?: Record<string, HCDeviceInfo>;
  /** SOLO DIAGNÓSTICO iOS (prueba Garmin vía Apple Salud). Por cada FUENTE de Salud (source.name),
   *  y por tipo de energía (active/basal): cantidad de muestras, suma de kcal, y start/end de la
   *  última muestra. Objetivo: ver si Garmin escribe muestras intradía (varias por día, con su hora
   *  real) o un bloque diario, y si al sincronizar tarde caen en el día correcto. Lo llena
   *  useWearableMetrics en la rama iOS (el tipo vive acá por reuso de CalorieReadDiagnostics).
   *  undefined fuera de iOS o si el read diagnóstico falló. */
  appleEnergySources?: Record<string, AppleEnergySourceInfo>;
}

/** SOLO DIAGNÓSTICO iOS — por fuente de Apple Salud, el desglose de active/basal. */
export type AppleEnergySourceInfo = {
  /** bundleIdentifier de la fuente (ej. 'com.garmin.connect.mobile'), si viene. */
  bundleId?: string;
  active?: AppleEnergyTypeBreakdown;
  basal?: AppleEnergyTypeBreakdown;
};
export type AppleEnergyTypeBreakdown = {
  /** Cantidad de muestras de ese tipo de energía para esta fuente. */
  sampleCount: number;
  /** Suma de kcal de esas muestras. */
  kcal: number;
  /** startDate de la ÚLTIMA muestra (mayor endDate) — ISO. */
  lastSampleStart?: string;
  /** endDate de la ÚLTIMA muestra — ISO. Hora real de la muestra (≠ hora de escritura). */
  lastSampleEnd?: string;
};

export interface CalorieReadResult {
  total: number;
  /** Number of calorie record types that returned data (0 = nothing). Used as a has-data signal. */
  recordCount: number;
  completeness: CalorieCompleteness;
  diagnostics: CalorieReadDiagnostics;
}

/**
 * Read calorie expenditure from Health Connect via the native aggregation.
 * Aggregates the 3 record types in parallel and applies the decision table above.
 *
 * ─── WHY dataOriginFilter EXISTS ─────────────────────────────────────────
 * Health Connect does NOT deduplicate across the apps that wrote the same record type: the
 * user-configured priority does not apply to reads, and aggregation SUMS across origins. If
 * Garmin and Samsung both write 2400 kcal for the same day, the aggregate would be 4800.
 *
 * The dataOriginFilter prevents this by restricting the read to a single source. It is set
 * after the discovery read identifies which apps are writing. DO NOT remove the filter — it
 * prevents calorie inflation that leads to real-world overconsumption based on false data.
 * (With a single-origin filter, the aggregation sums only that one origin — no inflation.)
 *
 * NOTE: iOS (HealthKit) uses the OPPOSITE strategy ON PURPOSE. There, queryStatisticsForQuantity
 * with cumulativeSum deduplicates across sources automatically via the user's configured
 * priority, so we do NOT filter by source on iOS. Different strategies for the same problem,
 * driven by platform capability differences. DO NOT unify them.
 * ─────────────────────────────────────────────────────────────────────────
 */
// Health Connect Device.type → nombre legible. Valores de la plataforma (androidx.health.connect
// Device.TYPE_*): 1=WATCH, 2=PHONE, 3=SCALE, 4=RING, 5=HEAD_MOUNTED, 6=FITNESS_BAND,
// 7=CHEST_STRAP, 8=SMART_DISPLAY. 0/ausente = UNKNOWN. La lib puede devolver el número o ya el
// string; cubrimos ambos. SOLO para el diagnóstico — no se usa en ninguna decisión.
const HC_DEVICE_TYPE_NAMES: Record<string, string> = {
  '0': 'unknown', '1': 'watch', '2': 'phone', '3': 'scale', '4': 'ring',
  '5': 'head_mounted', '6': 'fitness_band', '7': 'chest_strap', '8': 'smart_display',
};
function hcDeviceTypeName(raw: any): string {
  if (raw == null) return 'unknown';
  const key = String(raw).toLowerCase();
  // Si ya viene como string legible (p.ej. 'WATCH'), normalizar; si es número, mapear.
  if (HC_DEVICE_TYPE_NAMES[key]) return HC_DEVICE_TYPE_NAMES[key];
  return key || 'unknown';
}

type HCCalRecordType = 'TotalCaloriesBurned' | 'ActiveCaloriesBurned' | 'BasalMetabolicRate';

/** kcal de un registro según su record type (cada tipo expone la energía distinto):
 *   - Total/Active: energy.inKilocalories (acumulado del intervalo).
 *   - Basal: es una TASA (inKilocaloriesPerDay); se toma tal cual como referencia diaria. */
function recordKcal(recordType: HCCalRecordType, rec: any): number {
  if (recordType === 'BasalMetabolicRate') {
    return Math.round(rec?.basalMetabolicRate?.inKilocaloriesPerDay || 0);
  }
  return Math.round(rec?.energy?.inKilocalories || 0);
}

/**
 * SOLO DIAGNÓSTICO — lee registros de calorías (Total/Active/Basal) para extraer, por origen
 * (packageName): (a) tipo de dispositivo + fabricante/modelo (metadata.device); (b) qué record
 * types aparecen, cada uno con su cantidad de registros y suma de kcal por separado (¿Garmin
 * escribe solo Total o también Active/Basal?); (c) el metadata.lastModifiedTime MÁS RECIENTE de
 * sus registros + el startTime/endTime de ESE registro (a qué hora escribió Garmin por última
 * vez, distinto del endTime 23:59 del registro diario). Envuelto en try/catch que NUNCA lanza:
 * si falla, devuelve {} y la lógica principal no se entera. NO toca total/completeness/
 * decisionBranch/dataOrigins. Respeta el mismo dataOriginFilter que la agregación.
 */
async function readDeviceByOrigin(
  HC: any, start: Date, end: Date, dataOriginFilter?: string[],
): Promise<Record<string, HCDeviceInfo>> {
  const out: Record<string, HCDeviceInfo> = {};
  const timeFilter = { operator: 'between' as const, startTime: start.toISOString(), endTime: end.toISOString() };
  const readReq = (recordType: string): any => {
    const r: any = { recordType, timeRangeFilter: timeFilter };
    if (dataOriginFilter && dataOriginFilter.length > 0) r.dataOriginFilter = dataOriginFilter;
    return r;
  };
  try {
    const types: HCCalRecordType[] = ['TotalCaloriesBurned', 'ActiveCaloriesBurned', 'BasalMetabolicRate'];
    const results = await Promise.all(
      types.map(t => HC.readRecords(t, readReq(t)).catch(() => null)),
    );
    // Recorrer por TIPO (así sabemos a qué record type pertenece cada registro para el desglose).
    types.forEach((recordType, i) => {
      for (const rec of (results[i]?.records ?? [])) {
        const pkg = rec?.metadata?.dataOrigin ?? rec?.metadata?.dataOrigin?.packageName ?? 'unknown';
        const dev = rec?.metadata?.device ?? {};
        const type = hcDeviceTypeName(dev?.type);
        const manufacturer = dev?.manufacturer || undefined;
        const model = dev?.model || undefined;
        const kcal = recordKcal(recordType, rec);
        const lastMod: string | undefined = rec?.metadata?.lastModifiedTime || undefined;
        const recStart: string | undefined = rec?.startTime || rec?.time || undefined;
        const recEnd: string | undefined = rec?.endTime || rec?.time || undefined;

        let e = out[pkg];
        if (!e) {
          e = { type, manufacturer, model, recordCount: 0, recordTypes: {} };
          out[pkg] = e;
        }
        e.recordCount += 1;
        // Device type: si un origen mezcla dispositivos (banda + teléfono bajo el mismo package),
        // concatenar para que se vea (ej. "watch+phone"). Conservar el primer no-unknown.
        if (e.type !== type && type !== 'unknown') {
          e.type = e.type === 'unknown' ? type : (e.type.includes(type) ? e.type : `${e.type}+${type}`);
        }
        if (!e.manufacturer && manufacturer) e.manufacturer = manufacturer;
        if (!e.model && model) e.model = model;

        // (1) Desglose por record type: cantidad + suma de kcal, cada tipo por separado.
        const rt = (e.recordTypes ??= {});
        const bucket = (rt[recordType] ??= { recordCount: 0, kcal: 0 });
        bucket.recordCount += 1;
        bucket.kcal += kcal;

        // (2) lastModifiedTime más reciente + start/end de ESE registro.
        if (lastMod && (!e.lastModifiedTime || lastMod > e.lastModifiedTime)) {
          e.lastModifiedTime = lastMod;
          e.lastModifiedRecordStart = recStart;
          e.lastModifiedRecordEnd = recEnd;
        }
      }
    });
  } catch {
    // Diagnóstico best-effort: cualquier fallo → mapa vacío, sin afectar el read principal.
  }
  return out;
}

export async function getTotalCaloriesBurned(start: Date, end: Date, dataOriginFilter?: string[]): Promise<CalorieReadResult> {
  const emptyDiag: CalorieReadDiagnostics = { totalKcal: 0, activeKcal: 0, basalKcal: 0, decisionBranch: 'none', dataOrigins: {}, appliedFilter: dataOriginFilter?.[0] ?? null };
  if (Platform.OS !== 'android') return { total: 0, recordCount: 0, completeness: 'none', diagnostics: emptyDiag };
  const HC = getHC();
  if (!HC) return { total: 0, recordCount: 0, completeness: 'none', diagnostics: emptyDiag };

  const timeFilter = { operator: 'between' as const, startTime: start.toISOString(), endTime: end.toISOString() };

  try {
    // Aggregate request shared by the 3 types (dataOriginFilter included only when provided).
    const req = (recordType: string): any => {
      const r: any = { recordType, timeRangeFilter: timeFilter };
      if (dataOriginFilter && dataOriginFilter.length > 0) r.dataOriginFilter = dataOriginFilter;
      return r;
    };

    // Aggregate all 3 types in parallel (Health Connect is on-device, negligible cost).
    // A failing aggregate for one type resolves to null → treated as "no data" for that type.
    // SOLO DIAGNÓSTICO: readDeviceByOrigin corre en paralelo (no bloquea ni afecta el resultado;
    // nunca lanza). Da el tipo de dispositivo por origen para la prueba Samsung (banda vs teléfono).
    const [totalAgg, activeAgg, basalAgg, deviceByOrigin] = await Promise.all([
      HC.aggregateRecord(req('TotalCaloriesBurned')).catch(() => null),
      HC.aggregateRecord(req('ActiveCaloriesBurned')).catch(() => null),
      HC.aggregateRecord(req('BasalMetabolicRate')).catch(() => null),
      readDeviceByOrigin(HC, start, end, dataOriginFilter),
    ]);

    // kcal from each aggregate (0 if the aggregate is missing).
    const totalKcal = Math.round(totalAgg?.ENERGY_TOTAL?.inKilocalories || 0);
    const activeKcal = Math.round(activeAgg?.ACTIVE_CALORIES_TOTAL?.inKilocalories || 0);
    const basalKcal = Math.round(basalAgg?.BASAL_CALORIES_TOTAL?.inKilocalories || 0);

    // "Has data" per type: ÚNICA señal válida = dataOrigins NO vacío. NO se usa kcal > 0.
    //
    // POR QUÉ SE QUITÓ EL FALLBACK `|| kcal > 0` (confirmado en dispositivo, build con Garmin
    // sincronizando, 2026-10-23): `aggregateRecord(ENERGY_TOTAL)` sobre una ventana SIN registros
    // NO devuelve 0 — devuelve un RELLENO sintético (~1565 kcal, derivado del perfil/modelo del
    // provider) con dataOrigins VACÍO. El viejo fallback `kcal > 0` tomaba ese fantasma como "hay
    // dato" y lo metía al balance. Prueba de dispositivo:
    //   · ventana con datos:  1 registro Garmin 1605 → aggregate 1605, dataOrigins=[garmin pkg].
    //   · ventana sin datos (mismo instante): 0 registros → aggregate 1565, dataOrigins=[].
    // O sea el fantasma es RELLENO (se reemplaza cuando hay registros reales), NO sumando, y
    // dataOrigins SÍ se puebla con datos reales en esta versión de la lib (3.5.3) → es el
    // discriminador fiable. La premisa que justificaba el fallback ("la lib podría no poblar
    // dataOrigins") quedó DESMENTIDA en dispositivo. NO reintroducir `kcal > 0`.
    // Se aplica a los TRES tipos (Total/Active/Basal): el basal es derivado del perfil, así que
    // es el más propenso a un relleno sintético — confiar solo en dataOrigins lo cubre igual.
    const hasData = (agg: any): boolean => (agg?.dataOrigins?.length ?? 0) > 0;
    const hasTotal = hasData(totalAgg);
    const hasActive = hasData(activeAgg);
    const hasBasal = hasData(basalAgg);

    // Merge dataOrigins from all 3 aggregates into a presence map (consumers check keys for
    // discovery / conflict detection — >1 key = potential duplication).
    const dataOrigins: Record<string, number> = {};
    for (const agg of [totalAgg, activeAgg, basalAgg]) {
      for (const o of (agg?.dataOrigins ?? [])) dataOrigins[o] = 1;
    }
    const appliedFilter = dataOriginFilter?.[0] ?? null;

    // === Decision table ===

    if (hasTotal) {
      // Total exists — use exclusively (already includes active + basal). Never add the others.
      crumb('sync', `[HC] Strategy: Total — ${totalKcal} kcal`, {
        start: start.toISOString(), end: end.toISOString(), total: totalKcal,
        ignored: { active: activeKcal, basal: basalKcal },
      });

      const diagnostics: CalorieReadDiagnostics = {
        totalKcal, activeKcal: 0, basalKcal: 0, decisionBranch: 'total', dataOrigins, appliedFilter, deviceByOrigin,
      };
      return { total: totalKcal, recordCount: 1, completeness: 'complete', diagnostics };
    }

    // No Total — compose from Active + Basal, both aggregated real values (no proration).
    const combined = (hasActive ? activeKcal : 0) + (hasBasal ? basalKcal : 0);

    let completeness: CalorieCompleteness;
    let decisionBranch: CalorieReadDiagnostics['decisionBranch'];
    if (hasActive && hasBasal) { completeness = 'complete'; decisionBranch = 'active_basal'; }
    else if (hasActive && !hasBasal) { completeness = 'partial_no_basal'; decisionBranch = 'active_only'; }
    else if (!hasActive && hasBasal) { completeness = 'partial_no_active'; decisionBranch = 'basal_only'; }
    else { completeness = 'none'; decisionBranch = 'none'; }

    const recordCount = (hasActive ? 1 : 0) + (hasBasal ? 1 : 0);

    crumb('sync', `[HC] Strategy: Active+Basal — active=${activeKcal}, basal=${basalKcal}, total=${combined}, ${completeness}`, {
      start: start.toISOString(), end: end.toISOString(), combined, completeness,
    });

    const diagnostics: CalorieReadDiagnostics = {
      totalKcal: 0, activeKcal: hasActive ? activeKcal : 0, basalKcal: hasBasal ? basalKcal : 0,
      decisionBranch, dataOrigins, appliedFilter, deviceByOrigin,
    };
    return { total: combined, recordCount, completeness, diagnostics };
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getTotalCaloriesBurned failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-total-calories-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e;
  }
}

/**
 * Get total active calories burned for a date range.
 * Returns null on error.
 */
export async function getActiveCaloriesBurned(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'android') return 0;
  const HC = getHC();
  if (!HC) return 0;
  try {
    const result = await HC.readRecords('ActiveCaloriesBurned', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const records = result?.records || [];
    const total = Math.round(records.reduce((sum: number, r: any) => sum + (r.energy?.inKilocalories || 0), 0));
    crumb('sync', `[HC] ActiveCaloriesBurned: ${total} kcal, ${records.length} records`, {
      start: start.toISOString(), end: end.toISOString(), count: records.length, total,
    });
    return total;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getActiveCaloriesBurned failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-active-calories-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e;
  }
}

/**
 * Get sleep sessions for a date range.
 * Returns total sleep minutes for today.
 */
export async function getSleepMinutes(start: Date, end: Date): Promise<number> {
  if (Platform.OS !== 'android') return 0;
  const HC = getHC();
  if (!HC) return 0;
  try {
    const result = await HC.readRecords('SleepSession', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const records = result?.records || [];
    let totalMinutes = 0;
    for (const session of records) {
      const s = new Date(session.startTime).getTime();
      const e = new Date(session.endTime).getTime();
      totalMinutes += (e - s) / 60000;
    }
    const rounded = Math.round(totalMinutes);
    crumb('sync', `[HC] SleepSession: ${rounded} min, ${records.length} sessions`, {
      start: start.toISOString(), end: end.toISOString(), count: records.length, minutes: rounded,
    });
    return rounded;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getSleepMinutes failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-sleep-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e;
  }
}

/**
 * Get sleep data for the last 7 nights (for sparkline).
 */
export async function getSleepLast7Nights(): Promise<(number | null)[]> {
  if (Platform.OS !== 'android') return Array(7).fill(null);
  const HC = getHC();
  if (!HC) return Array(7).fill(null);
  try {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
    const result = await HC.readRecords('SleepSession', {
      timeRangeFilter: { operator: 'between', startTime: sevenDaysAgo.toISOString(), endTime: now.toISOString() },
    });
    const records = result?.records || [];
    crumb('sync', `[HC] SleepLast7Nights: ${records.length} sessions`);

    // Group by night
    const nights: (number | null)[] = Array(7).fill(null);
    for (let i = 0; i < 7; i++) {
      const dayStart = new Date(now);
      dayStart.setDate(dayStart.getDate() - (6 - i));
      dayStart.setHours(18, 0, 0, 0);
      const prevDay = new Date(dayStart);
      prevDay.setDate(prevDay.getDate() - 1);
      prevDay.setHours(18, 0, 0, 0);

      let mins = 0;
      let hasSleep = false;
      for (const session of records) {
        const sStart = new Date(session.startTime);
        const sEnd = new Date(session.endTime);
        if (sEnd > prevDay && sStart < dayStart) {
          const overlapStart = sStart > prevDay ? sStart : prevDay;
          const overlapEnd = sEnd < dayStart ? sEnd : dayStart;
          const m = (overlapEnd.getTime() - overlapStart.getTime()) / 60000;
          if (m > 0) { mins += m; hasSleep = true; }
        }
      }
      nights[i] = hasSleep ? Math.round(mins) : null;
    }
    return nights;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getSleepLast7Nights failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-sleep-7nights-error'],
      extra: { error: (e as any)?.message },
    });
    return Array(7).fill(null);
  }
}

/**
 * Get heart rate samples.
 */
export async function getHeartRate(start: Date, end: Date): Promise<{ value: number; time: string }[]> {
  if (Platform.OS !== 'android') return [];
  const HC = getHC();
  if (!HC) return [];
  try {
    const result = await HC.readRecords('HeartRate', {
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    const records = result?.records || [];
    const samples: { value: number; time: string }[] = [];
    for (const r of records) {
      if (r.samples) {
        for (const s of r.samples) {
          samples.push({ value: s.beatsPerMinute, time: s.time });
        }
      }
    }
    crumb('sync', `[HC] HeartRate: ${samples.length} samples from ${records.length} records`, {
      start: start.toISOString(), end: end.toISOString(), sampleCount: samples.length,
      firstValue: samples[0]?.value,
    });
    return samples;
  } catch (e) {
    reportEvent({
      flow: 'sync', level: 'warning',
      title: '[HC WARN] getHeartRate failed',
      provider: 'health_connect', outcome: 'failed',
      fingerprint: ['hc-hr-error'],
      extra: { error: (e as any)?.message, start: start.toISOString(), end: end.toISOString() },
    });
    throw e;
  }
}
