/**
 * isNetworkError — true when an error is a connectivity failure, not a bug.
 *
 * Used to AVOID sending Sentry events for "user has no signal" situations. A failed
 * fetch because the phone is offline is the user's environment, not a defect — and
 * with retries (Coach, AI estimate) it would flood Sentry. We report only errors that
 * are NOT network (malformed response, 500, unexpected throw). Network failures can
 * still be tracked as breadcrumbs by the caller if useful, but not as events.
 */
export function isNetworkError(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e ?? '')).toLowerCase();
  return (
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('connection') ||
    msg.includes('offline') ||
    msg.includes('abort')
  );
}
