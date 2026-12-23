-- Let a one-time code name Tuturuuu Desktop, always bound to a PKCE challenge.
-- The desktop app has no web address of its own to verify a code, so `desktop`
-- is no app domain: it stays out of APP_DOMAIN_MAP in
-- packages/utils/src/internal-domains.ts. No route issues or redeems this
-- target yet.
-- Both functions replace their whole list and keep every earlier name. The
-- challenge duty comes first, so `desktop` is never a target without it.
-- Rollback: apps/database/rollbacks/20261223060097_desktop_cross_app_token_target.rollback.sql

set lock_timeout = '5s';
set statement_timeout = '60s';

-- tuturuuu: no-grant (internal)
create or replace function private.cross_app_worker_only_target_names()
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select array['desktop', 'mastermind', 'worlds']::text[]
$$;

revoke all on function private.cross_app_worker_only_target_names()
  from public, anon, authenticated;

-- tuturuuu: no-grant (internal)
create or replace function private.cross_app_internal_app_names()
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select array[
    'ai', 'apps', 'calendar', 'chat', 'cms', 'colab', 'contacts', 'desktop',
    'docs', 'docs-app', 'drive', 'finance', 'forms', 'git', 'hive', 'infra',
    'inventory', 'learn', 'lettin', 'mail', 'mastermind', 'meet', 'mind',
    'mira', 'nova', 'parley', 'pay', 'platform', 'qr', 'rewise', 'sheets',
    'slides', 'storefront', 'tanstack-web', 'tasks', 'teach', 'tools', 'track',
    'whiteboards', 'wiki', 'workspace', 'worlds'
  ]::text[]
$$;

revoke all on function private.cross_app_internal_app_names()
  from public, anon, authenticated;
