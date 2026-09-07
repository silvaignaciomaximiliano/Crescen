-- ============================================================
-- iap_notification_log — trazabilidad de App Store Server Notifications V2
-- Se escribe SIEMPRE (éxitos incluidos) para confirmar que las renovaciones
-- entran, no solo para enterarse cuando fallan.
-- ============================================================

CREATE TABLE IF NOT EXISTS iap_notification_log (
  id                       BIGSERIAL PRIMARY KEY,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  notification_type        TEXT,           -- SUBSCRIBED, DID_RENEW, EXPIRED, ... | RECONSTRUCT (support tool)
  subtype                  TEXT,           -- GRACE_PERIOD, AUTO_RENEW_DISABLED, etc.
  original_transaction_id  TEXT,           -- clave de la suscripción de Apple
  product_id               TEXT,           -- crescen_pro_coach_monthly, etc.
  environment              TEXT,           -- Sandbox | Production (de payload.data.environment)
  outcome                  TEXT NOT NULL,  -- notificaciones: processed, ignored_type, rejected_jws, rejected_bundle, rejected_product, apple_not_found, user_not_found, config_error, transient_error
                                           -- reconstrucción: reconstruct_dry_run, reconstruct_applied, reconstruct_unchanged, reconstruct_apple_not_found, reconstruct_error
                                           -- revalidación cliente (notification_type=REVALIDATE): revalidate_active, revalidate_expired, revalidate_not_found, revalidate_error
  new_status               TEXT,           -- active, expired, cancelled (si se determinó)
  expires_at               TIMESTAMPTZ,    -- expiración extraída de la notificación
  detail                   TEXT            -- mensaje libre para diagnóstico
);

-- Índices para las consultas típicas de diagnóstico
CREATE INDEX IF NOT EXISTS idx_iap_notif_log_txn ON iap_notification_log (original_transaction_id);
CREATE INDEX IF NOT EXISTS idx_iap_notif_log_created ON iap_notification_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_iap_notif_log_outcome ON iap_notification_log (outcome);

-- RLS: la tabla la escribe la edge function con service_role (bypassa RLS).
-- Ningún cliente debe leerla ni escribirla. Activamos RLS sin policies:
-- service_role sigue teniendo acceso, anon/authenticated quedan sin acceso.
ALTER TABLE iap_notification_log ENABLE ROW LEVEL SECURITY;

-- Revocar explícitamente cualquier acceso de los roles públicos a la tabla.
REVOKE ALL ON public.iap_notification_log FROM anon, authenticated;
