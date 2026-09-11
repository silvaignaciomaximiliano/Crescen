/**
 * checkRateLimit — real per-user rate limiting backed by the rate_limits table.
 *
 * Replaces the old in-memory Map() (per-isolate, reset on cold start, not shared
 * across concurrent isolates → the nominal limit was never the effective one).
 *
 * Calls the rate_limit_hit(user_id, func) RPC (atomic INCR + cleanup, see
 * scripts/migration_rate_limits.sql) and compares the returned count against max.
 *
 * FAIL-OPEN: if the RPC errors or throws (table down, transport failure), we
 * ALLOW the request. Rate limiting guards COST, not data/access — blocking a
 * legitimate user over an infra hiccup is worse than one extra AI call. Only an
 * explicit count > max rejects.
 *
 * @returns true = allowed, false = rate-limited (reject with 429).
 */
export async function checkRateLimit(
  supabase: any,
  userId: string,
  func: string,
  max: number,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('rate_limit_hit', {
      p_user_id: userId,
      p_func: func,
    });
    if (error) {
      // Infra error → fail open (allow). Log for visibility; do not block the user.
      console.warn(`[rateLimit] rate_limit_hit failed for ${func}, allowing:`, error.message);
      return true;
    }
    const count = typeof data === 'number' ? data : Number(data);
    if (!Number.isFinite(count)) return true; // unexpected shape → fail open
    return count <= max;
  } catch (e) {
    console.warn(`[rateLimit] rate_limit_hit threw for ${func}, allowing:`, e);
    return true; // fail open
  }
}

/**
 * checkRateLimitDaily — per-user DAILY cap, backed by the SAME rate_limits table via the
 * rate_limit_hit_daily(user_id, func) RPC (day-granularity window, see
 * scripts/migration_rate_limits_daily.sql).
 *
 * Layered ON TOP of the per-minute checkRateLimit: the minute limit curbs bursts, this
 * curbs sustained volume + multi-account abuse of expensive LLM calls. Same FAIL-OPEN
 * philosophy — an infra hiccup allows the request (cost guard, not access guard).
 *
 * Pass a DISTINCT `func` from the minute limiter (e.g. 'ai-coach-daily' vs 'ai-coach') so
 * the two counters don't collide.
 *
 * @returns true = allowed, false = daily cap reached (reject with 429).
 */
export async function checkRateLimitDaily(
  supabase: any,
  userId: string,
  func: string,
  maxPerDay: number,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('rate_limit_hit_daily', {
      p_user_id: userId,
      p_func: func,
    });
    if (error) {
      console.warn(`[rateLimit] rate_limit_hit_daily failed for ${func}, allowing:`, error.message);
      return true;
    }
    const count = typeof data === 'number' ? data : Number(data);
    if (!Number.isFinite(count)) return true; // unexpected shape → fail open
    return count <= maxPerDay;
  } catch (e) {
    console.warn(`[rateLimit] rate_limit_hit_daily threw for ${func}, allowing:`, e);
    return true; // fail open
  }
}
