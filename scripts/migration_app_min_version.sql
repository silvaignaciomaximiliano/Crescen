-- ============================================================================
-- migration_app_min_version.sql
-- Verificación de versión mínima con bloqueo forzado (por tienda).
--
-- Una fila por plataforma ('ios' | 'android'). El cliente lee esta tabla al
-- arrancar y al volver a foreground, compara el build INSTALADO contra los
-- umbrales, y:
--   installed_build <  min_build          -> BLOQUEO DURO (ForceUpdateScreen)
--   installed_build <  recommended_build   -> banner recomendado (dismissable)
--   en otro caso                            -> nada
--
-- Web NO consulta esta tabla (se actualiza sola al recargar).
--
-- FAIL-OPEN: si la tabla es inalcanzable o no hay fila, el cliente usa
-- min_build = 0 / recommended_build = 0 -> NUNCA bloquea. Un error nuestro no
-- puede dejar a nadie afuera.
--
-- Se compara BUILD (int monotónico: iOS buildNumber / Android versionCode),
-- NO el version string, para evitar parsing de semver.
-- ============================================================================

create table if not exists public.app_min_version (
  platform          text primary key check (platform in ('ios', 'android')),
  min_build         integer not null default 0,   -- build mínimo OBLIGATORIO (bloquea si installed < min_build)
  recommended_build integer not null default 0,   -- build recomendado (avisa, no bloquea)
  store_url         text    not null,             -- URL de la tienda para esa plataforma
  message           text,                          -- override opcional del copy (null = usar copy por defecto de la app)
  updated_at        timestamptz not null default now()
);

-- ─── RLS: lectura pública, escritura solo service_role/postgres ──────────────
alter table public.app_min_version enable row level security;

-- Lectura para todos (info pública, no sensible). anon + authenticated.
drop policy if exists "app_min_version_read" on public.app_min_version;
create policy "app_min_version_read"
  on public.app_min_version
  for select
  to anon, authenticated
  using (true);

-- ─── GRANTS: revocar el default de Supabase, escritura solo service_role ─────
-- CRÍTICO: Supabase otorga GRANT sobre tablas nuevas del schema public a anon y
-- authenticated vía default privileges. RLS sin policy de escritura NO alcanza:
-- el GRANT sigue ahí y quedaría abierto si se agrega una policy permisiva o si
-- RLS se desactiva. Con la anon key (viaja en el bundle) cualquiera podría haber
-- reescrito min_build y BLOQUEADO a todos los usuarios de la app.
-- Por eso se REVOCA explícitamente. Idempotente: seguro de re-correr.
revoke all on table public.app_min_version from anon;
revoke all on table public.app_min_version from authenticated;
-- Lectura vía la policy de SELECT de arriba (necesita el privilegio SELECT):
grant select on table public.app_min_version to anon, authenticated;
-- Escritura solo service_role (bypassa RLS). postgres ya es owner.
grant all on table public.app_min_version to service_role;

-- ─── Seed inicial: arranca SIN bloquear a nadie (fail-safe) ──────────────────
-- min_build = 0 y recommended_build = 0 -> ningún build queda por debajo.
-- IMPORTANTE iOS: reemplazar {APP_ID} por el App ID numérico de App Store Connect
-- (App Information -> Apple ID). La URL del bundle id NO sirve para deep-link a la ficha.
insert into public.app_min_version (platform, min_build, recommended_build, store_url)
values
  ('ios',     0, 0, 'https://apps.apple.com/app/id{APP_ID}'),
  ('android', 0, 0, 'https://play.google.com/store/apps/details?id=app.crescen.android')
on conflict (platform) do nothing;

-- ============================================================================
-- CÓMO EMPUJAR UNA ACTUALIZACIÓN
-- ============================================================================
-- Recomendada (banner, no bloquea) — subir solo recommended_build:
--   update public.app_min_version set recommended_build = 119, updated_at = now() where platform = 'ios';
--   update public.app_min_version set recommended_build = 65,  updated_at = now() where platform = 'android';
--
-- Obligatoria (bloqueo duro) — subir min_build:
--   update public.app_min_version set min_build = 119, updated_at = now() where platform = 'ios';
--   update public.app_min_version set min_build = 65,  updated_at = now() where platform = 'android';
--
-- (Fijar store_url de iOS con el App ID real, una sola vez:)
--   update public.app_min_version set store_url = 'https://apps.apple.com/app/id0000000000' where platform = 'ios';
--
-- ============================================================================
-- ⚠️ REVERSIÓN DE EMERGENCIA — DESBLOQUEAR A TODOS
-- ============================================================================
-- Si publicaste un min_build equivocado y dejaste a usuarios afuera, corré ESTO
-- en el SQL editor de Supabase. Desbloquea en el próximo chequeo (arranque o
-- foreground, o a los 15 min). NO requiere publicar un build nuevo.
--
--   update public.app_min_version set min_build = 0, updated_at = now();
--
-- (Opcional, también apagar el banner recomendado:)
--   update public.app_min_version set min_build = 0, recommended_build = 0, updated_at = now();
-- ============================================================================
