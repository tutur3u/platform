-- Remove Tuturuuu Desktop from the code targets, then from the PKCE-only list,
-- so `desktop` is never a target without its challenge duty. A code that is
-- still waiting keeps its challenge and expires within five minutes.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- tuturuuu: no-grant (internal)
create or replace function private.cross_app_internal_app_names()
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select array[
    'ai', 'apps', 'calendar', 'chat', 'cms', 'colab', 'contacts', 'docs',
    'docs-app', 'drive', 'finance', 'forms', 'git', 'hive', 'infra',
    'inventory', 'learn', 'lettin', 'mail', 'mastermind', 'meet', 'mind',
    'mira', 'nova', 'parley', 'pay', 'platform', 'qr', 'rewise', 'sheets',
    'slides', 'storefront', 'tanstack-web', 'tasks', 'teach', 'tools', 'track',
    'whiteboards', 'wiki', 'workspace', 'worlds'
  ]::text[]
$$;

revoke all on function private.cross_app_internal_app_names()
  from public, anon, authenticated;

-- tuturuuu: no-grant (internal)
create or replace function private.cross_app_worker_only_target_names()
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select array['mastermind', 'worlds']::text[]
$$;

revoke all on function private.cross_app_worker_only_target_names()
  from public, anon, authenticated;
