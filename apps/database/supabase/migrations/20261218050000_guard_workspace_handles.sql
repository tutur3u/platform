-- Workspace handles are path segments on tuturuuu.com and in every app.
-- This trigger applies the handle format and the reserved list
-- (packages/utils/src/workspace-handle.ts RESERVED_WORKSPACE_HANDLES,
-- kept in step by workspace-handle-sql.test.ts) to every write that sets
-- or changes a handle, whichever role issues it. Handles that do not
-- change are not re-checked, so updating other columns of an existing row
-- keeps working. A NULL handle stays allowed.

-- tuturuuu: no-grant (trigger)
create or replace function private.guard_workspace_handle()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.handle is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.handle is not distinct from old.handle then
    return new;
  end if;

  if new.handle !~ '^[a-z0-9]([a-z0-9_-]{0,62}[a-z0-9])?$'
    or new.handle = any (array[
      'about', 'acceptable-use', 'account', 'add-account', 'admin', 'ai', 'api',
      'apps', 'auth', 'blog', 'branding', 'calendar', 'careers', 'changelog',
      'chat', 'cite', 'cms', 'colab', 'community-guidelines', 'contact',
      'contact-link', 'contacts', 'contributors', 'dashboard', 'design', 'docs',
      'documents', 'download', 'drive', 'en', 'external', 'facebook-mockup',
      'finance', 'forms', 'games', 'git', 'hive', 'home', 'infrastructure',
      'integrations', 'internal', 'inventory', 'invite', 'learn', 'legal',
      'lettin', 'lms', 'login', 'logout', 'mail', 'mastermind', 'media', 'meet',
      'meet-together', 'mind', 'mira', 'models', 'monitoring',
      'native-integrity', 'nova', 'onboarding', 'p', 'parley', 'partners',
      'pay', 'personal', 'pitch', 'playground', 'portfolio', 'pricing',
      'privacy', 'products', 'qr-generator', 'research', 'rewise', 'roadmap',
      's', 'screenshots', 'security', 'serwist', 'settings', 'share', 'shared',
      'sheets', 'shortener', 'signup', 'slides', 'socials', 'solutions', 'sso',
      'static', 'store', 'storefront', 'tasks', 'teach', 'terms', 'tools',
      'track', 'u', 'ui', 'users', 'verify-token', 'vi', 'visualizations',
      'whiteboards', 'wiki', 'women-in-tech', 'workshops', 'workspace', 'worlds'
    ]::text[]) then
    raise exception 'Invalid or reserved workspace handle' using errcode = '22023';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_workspace_handle() from public, anon, authenticated;

drop trigger if exists guard_workspace_handle on public.workspaces;
create trigger guard_workspace_handle
before insert or update of handle on public.workspaces
for each row execute function private.guard_workspace_handle();
