/**
 * useClassifyDeferred — Background food classification.
 *
 * Triggers ai-classify edge function for foods with tipo = null.
 * Runs after food registration without blocking the user.
 * Also processes existing unclassified records on app launch (once per session).
 *
 * Behavior:
 * - classifyFood(id): queue a single food for classification (after save)
 * - processUnclassified(): classify all user's unclassified foods (batch)
 * - Both are fire-and-forget: failures are reported to Sentry, never shown to user
 */
import { useCallback, useRef } from 'react';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { reportEvent } from '../lib/sentryReport';

const BATCH_DELAY_MS = 3000; // Wait 3s to batch multiple registrations

export function useClassifyDeferred() {
  const { user } = useAuth();
  const pendingIds = useRef<string[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionProcessed = useRef(false);

  /**
   * Queue a food ID for deferred classification.
   * Batches multiple calls within BATCH_DELAY_MS into one request.
   */
  const classifyFood = useCallback((foodId: string) => {
    if (!user || !foodId) return;

    pendingIds.current.push(foodId);

    // Debounce: wait for more registrations before firing
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      const ids = [...pendingIds.current];
      pendingIds.current = [];
      if (ids.length === 0) return;

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;

        const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-classify`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ food_ids: ids }),
        });

        if (!res.ok) {
          const errText = await res.text();
          reportEvent({
            flow: 'classify', level: 'warning',
            title: '[CLASSIFY] Edge function failed',
            provider: 'ai', outcome: 'failed',
            fingerprint: ['classify-edge-error'],
            extra: { status: res.status, body: errText, ids },
          });
        }
      } catch (e) {
        reportEvent({
          flow: 'classify', level: 'warning',
          title: '[CLASSIFY] Network error',
          provider: 'ai', outcome: 'failed',
          fingerprint: ['classify-network-error'],
          extra: { error: (e as any)?.message, ids },
        });
      }
    }, BATCH_DELAY_MS);
  }, [user]);

  /**
   * Process all unclassified foods for the current user (batch mode).
   * Called once per session on app launch.
   */
  const processUnclassified = useCallback(async () => {
    if (!user || sessionProcessed.current) return;
    sessionProcessed.current = true;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;

      const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-classify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ batch_all: true }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.classified > 0) {
          reportEvent({
            flow: 'classify', level: 'info',
            title: `[CLASSIFY] Batch completed: ${data.classified}/${data.total}`,
            provider: 'ai', outcome: 'ok',
            fingerprint: ['classify-batch-ok'],
            extra: data,
          });
        }
      }
    } catch {
      // Silently fail — classification is non-blocking
    }
  }, [user]);

  return { classifyFood, processUnclassified };
}
