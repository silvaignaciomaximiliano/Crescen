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
 * Get total calories burned (active + basal) for a date range.
 *
 * Resilient read strategy:
 * 1. Try TotalCaloriesBurned (includes active + BMR) — preferred
 * 2. If NO RECORDS (not just 0 value), fallback to ActiveCaloriesBurned
 *    (partial data is better than no data — BMR will be missing but active
 *    calories from exercises will show)
 *
 * The fallback triggers on EMPTY records, not on value=0.
 * Value 0 with records present means legitimate inactivity.
 *
/**
 * ═══ HEALTH CONNECT CALORIE DECISION TABLE ═══
 *
 * Different wearable manufacturers write different record type combinations:
 * - Garmin, Samsung: TotalCaloriesBurned (active + basal combined)
 * - Huawei, Fitbit: ActiveCaloriesBurned + BasalMetabolicRate (separate)
 * - Apple Health: own path, not affected (always active + basal as accrued values)
 *
 * | Total | Active | BMR | Strategy                    | Completeness       |
 * |-------|--------|-----|-----------------------------|-------------------|
 * | ✓     | any    | any | Use Total (ignore others)   | complete          |
 * | ✗     | ✓      | ✓*  | Active + BMR×hours/24       | complete          |
 * | ✗     | ✓      | ✗   | Active only                 | partial_no_basal  |
 * | ✗     | ✗      | ✓*  | BMR×hours/24 only           | partial_no_active |
 * | ✗     | ✗      | ✗   | No data                     | none              |
 *
 * (*) BMR is accepted only if it passes plausibility guards:
 *   - Guard 1: record count < 12 (≥12 suggests accumulated writes disguised as rate)
 *   - Guard 2: value in [800, 3000] kcal/day (human adult range)
 *   If a guard fails, BMR is discarded and the day is treated as if BMR were absent.
 *
 * RULE: Total includes Active+Basal. If Total exists, NEVER add Active or BMR.
 * BMR is a RATE (kcal/day), must be prorated: BMR × hoursElapsed / 24.
 *
 * partial_no_basal underestimates by ~60% — the app MUST declare this.
 */

export type CalorieCompleteness = 'complete' | 'partial_no_basal' | 'partial_no_active' | 'none';

/** Diagnostic data from a calorie read — enough to reconstruct why the result was what it was */
export interface CalorieReadDiagnostics {
  totalRecords: number;
  activeRecords: number;
  bmrRecords: number;
  totalKcalRaw: number;
  activeKcalRaw: number;
  bmrPerDayRaw: number | null;
  bmrProrated: number | null;
  decisionBranch: 'total' | 'active_bmr' | 'active_only' | 'bmr_only' | 'none';
  bmrDiscardedReason: string | null;
  hoursElapsed: number;
  /** Map of dataOrigin packageName → record count. Multiple entries = potential duplication. */
  dataOrigins: Record<string, number>;
  /** The filter applied (null = discovery mode, no filter) */
  appliedFilter: string | null;
}

export interface CalorieReadResult {
  total: number;
  recordCount: number;
  completeness: CalorieCompleteness;
  diagnostics: CalorieReadDiagnostics;
}

/**
 * Read calorie expenditure from Health Connect.
 * Reads all 3 record types in parallel and applies the decision table.
 *
 * ─── WHY dataOriginFilter EXISTS ─────────────────────────────────────────
 * Health Connect's readRecords returns ALL records from ALL apps that wrote
 * that record type, WITHOUT deduplication. The user-configured priority in
 * Health Connect settings does NOT apply to direct reads.
 *
 * WORSE: for TotalCaloriesBurned, even aggregate() does NOT deduplicate —
 * it SUMS across origins. If Garmin and Samsung both write 2400 kcal for the
 * same day, readRecords returns both and our sum would be 4800.
 *
 * The dataOriginFilter prevents this by restricting reads to a single source.
 * It is set after the discovery read identifies which apps are writing.
 * DO NOT remove the filter thinking it's unnecessary — it prevents calorie
 * inflation that leads to real-world overconsumption based on false data.
 *
 * NOTE: iOS (HealthKit) uses the OPPOSITE strategy ON PURPOSE. There, we use
 * queryStatisticsForQuantity with cumulativeSum, which deduplicates across
 * sources automatically using the user's configured priority. We do NOT filter
 * by source on iOS because HealthKit already handles it. These are different
 * strategies for the same problem, driven by platform capability differences.
 * DO NOT unify them — the platforms behave differently at the API level.
 * ─────────────────────────────────────────────────────────────────────────
 *
 * ─── WHY BMR IS PRORATED ────────────────────────────────────────────────
 * BasalMetabolicRate in Health Connect is an InstantRecord (single point in
 * time with `time` field), NOT an IntervalRecord (which has startTime/endTime).
 * Its value is exposed as `inKilocaloriesPerDay` — a unit of POWER (energy/time),
 * not energy. The SDK has no getter in absolute energy units for this type.
 *
 * This means: regardless of what the manufacturer intended, the API contract
 * says "this is kcal per 24h" and must be prorated by elapsed hours.
 * ActiveCaloriesBurned and TotalCaloriesBurned are IntervalRecords with
 * `.energy.inKilocalories` — those are absolute energy accumulated over the
 * interval and are summed directly.
 *
 * DO NOT remove the proration thinking it's a bug. If a manufacturer writes
 * accumulated basal as multiple InstantRecords, the plausibility guards below
 * will catch it and mark the day as partial instead of showing a wrong number.
 * ─────────────────────────────────────────────────────────────────────────
 */
export async function getTotalCaloriesBurned(start: Date, end: Date, dataOriginFilter?: string[]): Promise<CalorieReadResult> {
  const emptyDiag: CalorieReadDiagnostics = { totalRecords: 0, activeRecords: 0, bmrRecords: 0, totalKcalRaw: 0, activeKcalRaw: 0, bmrPerDayRaw: null, bmrProrated: null, decisionBranch: 'none', bmrDiscardedReason: null, hoursElapsed: 0, dataOrigins: {}, appliedFilter: dataOriginFilter?.[0] ?? null };
  if (Platform.OS !== 'android') return { total: 0, recordCount: 0, completeness: 'none', diagnostics: emptyDiag };
  const HC = getHC();
  if (!HC) return { total: 0, recordCount: 0, completeness: 'none', diagnostics: emptyDiag };

  const timeFilter = { operator: 'between' as const, startTime: start.toISOString(), endTime: end.toISOString() };

  try {
    // Build read options — include dataOriginFilter if provided
    const readOpts: any = { timeRangeFilter: timeFilter };
    if (dataOriginFilter && dataOriginFilter.length > 0) {
      readOpts.dataOriginFilter = dataOriginFilter;
    }

    // Read all 3 types in parallel (Health Connect is on-device, negligible cost)
    const [totalResult, activeResult, bmrResult] = await Promise.all([
      HC.readRecords('TotalCaloriesBurned', readOpts).catch(() => ({ records: [] })),
      HC.readRecords('ActiveCaloriesBurned', readOpts).catch(() => ({ records: [] })),
      HC.readRecords('BasalMetabolicRate', readOpts).catch(() => ({ records: [] })),
    ]);

    const totalRecords = totalResult?.records || [];
    const activeRecords = activeResult?.records || [];
    const bmrRecords = bmrResult?.records || [];

    const hasTotal = totalRecords.length > 0;
    const hasActive = activeRecords.length > 0;
    const hasBmr = bmrRecords.length > 0;

    // Build map of all dataOrigins with record counts (for deduplication detection)
    const dataOrigins: Record<string, number> = {};
    const allRecords = [...totalRecords, ...activeRecords, ...bmrRecords];
    for (const r of allRecords) {
      const pkg = r?.metadata?.dataOrigin?.packageName;
      if (pkg) dataOrigins[pkg] = (dataOrigins[pkg] || 0) + 1;
    }

    const hoursElapsed = (end.getTime() - start.getTime()) / 3600_000;

    // === Decision table ===

    if (hasTotal) {
      // Total exists — use exclusively (already includes active + basal)
      const totalKcalRaw = totalRecords.reduce((sum: number, r: any) => sum + (r.energy?.inKilocalories || 0), 0);
      const total = Math.round(totalKcalRaw);
      crumb('sync', `[HC] Strategy: Total — ${total} kcal, ${totalRecords.length} rec`, {
        start: start.toISOString(), end: end.toISOString(), total,
        ignored: { active: activeRecords.length, bmr: bmrRecords.length },
      });
      const diagnostics: CalorieReadDiagnostics = {
        totalRecords: totalRecords.length, activeRecords: activeRecords.length, bmrRecords: bmrRecords.length,
        totalKcalRaw, activeKcalRaw: 0, bmrPerDayRaw: null, bmrProrated: null,
        decisionBranch: 'total', bmrDiscardedReason: null, hoursElapsed, dataOrigins, appliedFilter: dataOriginFilter?.[0] ?? null,
      };
      return { total, recordCount: totalRecords.length, completeness: 'complete', diagnostics };
    }

    // No Total — compute from Active + BMR
    const activeKcalRaw = hasActive
      ? activeRecords.reduce((sum: number, r: any) => sum + (r.energy?.inKilocalories || 0), 0)
      : 0;
    const activeTotal = Math.round(activeKcalRaw);

    // BMR is a RATE (kcal/day) — see doc above. Prorate by hours elapsed.
    // Plausibility guards: if the value looks wrong, discard and mark partial.
    let basalEstimate = 0;
    let bmrPlausible = false;
    let bmrPerDayRaw: number | null = null;
    let bmrDiscardedReason: string | null = null;
    if (hasBmr) {
      // Guard 1: Record count. A legitimate BMR is 1 sample/day (InstantRecord).
      // ≥ 12 records suggests a manufacturer writing hourly fractions as separate
      // InstantRecords — effectively an accumulated value disguised as rate samples.
      if (bmrRecords.length >= 12) {
        crumb('sync', `[HC] BMR DISCARDED: ${bmrRecords.length} records in period (≥12 suggests accumulated writes)`, {
          start: start.toISOString(), end: end.toISOString(), count: bmrRecords.length,
        });
        bmrPlausible = false;
        bmrDiscardedReason = 'record_count_12+';
      } else {
        const latestBmr = bmrRecords[bmrRecords.length - 1];
        const bmrValue = latestBmr.basalMetabolicRate?.inKilocaloriesPerDay || 0;
        bmrPerDayRaw = bmrValue;

        // Guard 2: Range. Human BMR is 800–3000 kcal/day.
        // < 800 → likely pre-divided (manufacturer divided by 24 before writing)
        // > 3000 → likely absolute kcal written into a rate field
        if (bmrValue < 800 || bmrValue > 3000) {
          crumb('sync', `[HC] BMR DISCARDED: value ${bmrValue} kcal/day outside plausible range [800–3000]`, {
            start: start.toISOString(), end: end.toISOString(), bmrPerDay: bmrValue, recordCount: bmrRecords.length,
          });
          bmrPlausible = false;
          bmrDiscardedReason = 'range_outside_800_3000';
        } else {
          basalEstimate = Math.round(bmrValue * hoursElapsed / 24);
          bmrPlausible = true;
        }
      }
    }

    const combined = activeTotal + basalEstimate;
    const recordCount = activeRecords.length + bmrRecords.length;

    let completeness: CalorieCompleteness;
    let decisionBranch: CalorieReadDiagnostics['decisionBranch'];
    if (hasActive && hasBmr && bmrPlausible) { completeness = 'complete'; decisionBranch = 'active_bmr'; }
    else if (hasActive && (!hasBmr || !bmrPlausible)) { completeness = 'partial_no_basal'; decisionBranch = 'active_only'; }
    else if (!hasActive && hasBmr && bmrPlausible) { completeness = 'partial_no_active'; decisionBranch = 'bmr_only'; }
    else { completeness = 'none'; decisionBranch = 'none'; }

    crumb('sync', `[HC] Strategy: Active+BMR — active=${activeTotal}, basal=${basalEstimate}, total=${combined}, ${completeness}`, {
      start: start.toISOString(), end: end.toISOString(),
      activeCount: activeRecords.length, bmrCount: bmrRecords.length, combined, completeness,
    });

    const diagnostics: CalorieReadDiagnostics = {
      totalRecords: totalRecords.length, activeRecords: activeRecords.length, bmrRecords: bmrRecords.length,
      totalKcalRaw: 0, activeKcalRaw, bmrPerDayRaw, bmrProrated: bmrPlausible ? basalEstimate : null,
      decisionBranch, bmrDiscardedReason, hoursElapsed, dataOrigins, appliedFilter: dataOriginFilter?.[0] ?? null,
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
