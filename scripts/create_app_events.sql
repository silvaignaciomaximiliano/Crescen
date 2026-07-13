-- Analytics: app_events table
-- Tracks screen views, user actions, and time spent per screen.

CREATE TABLE IF NOT EXISTS app_events (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event TEXT NOT NULL,         -- 'screen_view', 'screen_leave', 'food_registered', 'ai_estimate', 'tray_registered', 'session_start'
  screen TEXT,                 -- 'hoy', 'progreso', 'coach', 'registrar', 'config'
  metadata JSONB,             -- { duration_seconds, food_name, kcal, source, items_count, etc }
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Index for querying by user and date
CREATE INDEX IF NOT EXISTS idx_app_events_user_date ON app_events (user_id, created_at DESC);

-- Index for querying by event type
CREATE INDEX IF NOT EXISTS idx_app_events_event ON app_events (event, created_at DESC);

-- RLS: users can only insert their own events
ALTER TABLE app_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can insert own events"
  ON app_events FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can read own events"
  ON app_events FOR SELECT
  USING (auth.uid() = user_id);

-- Useful queries:
-- 
-- Sessions today:
--   SELECT COUNT(DISTINCT user_id) FROM app_events WHERE event='screen_view' AND created_at > now() - interval '1 day';
--
-- Most used screens:
--   SELECT screen, COUNT(*) FROM app_events WHERE event='screen_view' GROUP BY screen ORDER BY count DESC;
--
-- Average time per screen:
--   SELECT screen, AVG((metadata->>'duration_seconds')::int) as avg_seconds
--   FROM app_events WHERE event='screen_leave' AND metadata->>'duration_seconds' IS NOT NULL
--   GROUP BY screen ORDER BY avg_seconds DESC;
--
-- Foods registered per day:
--   SELECT created_at::date, COUNT(*) FROM app_events WHERE event='food_registered' GROUP BY 1 ORDER BY 1 DESC;
--
-- Daily active users (last 30 days):
--   SELECT created_at::date, COUNT(DISTINCT user_id) FROM app_events
--   WHERE created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1;
