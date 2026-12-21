-- E307zm-n3 q1b: Verify the 10 permission-checked RLS policies are scoped to
-- authenticated only with unchanged permissive predicates and enforce manager,
-- anon-denial, and non-manager authenticated-denial behavior across all 5 tables.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

-- Deparse exact expected initplan-wrapped expressions via PostgreSQL itself.
create temporary table e307_policy_expr_src(ws_id uuid);
create policy ref_changelog on e307_policy_expr_src
  using (has_workspace_permission('00000000-0000-0000-0000-000000000000'::uuid, (select auth.uid()), 'manage_changelog'::text));
create policy ref_roles on e307_policy_expr_src
  using (has_workspace_permission('00000000-0000-0000-0000-000000000000'::uuid, (select auth.uid()), 'manage_workspace_roles'::text));
create policy ref_ws_settings on e307_policy_expr_src
  using (has_workspace_permission(ws_id, (select auth.uid()), 'manage_workspace_settings'::text));

create temporary table e307_expected_exprs as
select
  max(case when polname = 'ref_changelog' then pg_get_expr(polqual, polrelid) end) as changelog_expr,
  max(case when polname = 'ref_roles' then pg_get_expr(polqual, polrelid) end) as roles_expr,
  max(case when polname = 'ref_ws_settings' then pg_get_expr(polqual, polrelid) end) as ws_settings_expr
from pg_catalog.pg_policy
where polrelid = (
  select oid from pg_catalog.pg_class
  where relname = 'e307_policy_expr_src' and relnamespace = pg_my_temp_schema()
);

-- =============================================================================
-- Part 1 (1-10): Catalog invariants for all 10 scoped policies
-- =============================================================================
select ok(
  exists (
    select 1 from pg_catalog.pg_policy p, e307_expected_exprs e
    where p.polrelid = spec.rel::regclass
      and p.polname = spec.polname
      and p.polpermissive = true
      and p.polcmd = spec.cmd
      and p.polroles = array['authenticated'::regrole::oid]
      and pg_get_expr(p.polqual, p.polrelid) is not distinct from spec.qual_expr
      and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from spec.check_expr
  ),
  'scoped policy invariant: ' || spec.rel || ' :: ' || spec.polname
)
from (
  select v.rel, v.polname, v.cmd,
    case v.qual_key
      when 'changelog' then e.changelog_expr
      when 'roles' then e.roles_expr
      when 'ws_settings' then e.ws_settings_expr
      else null
    end as qual_expr,
    case v.check_key
      when 'changelog' then e.changelog_expr
      when 'roles' then e.roles_expr
      when 'ws_settings' then e.ws_settings_expr
      else null
    end as check_expr
  from e307_expected_exprs e, (values
    ('public.changelog_entries', 'Users with manage_changelog permission can view all changelogs', 'r', 'changelog', null),
    ('public.changelog_entries', 'Users with manage_changelog permission can create changelogs', 'a', null, 'changelog'),
    ('public.changelog_entries', 'Users with manage_changelog permission can update changelogs', 'w', 'changelog', null),
    ('public.changelog_entries', 'Users with manage_changelog permission can delete changelogs', 'd', 'changelog', null),
    ('public.workspace_task_reminder_settings', 'Allow settings managers to manage reminder settings', '*', 'ws_settings', 'ws_settings'),
    ('public.workspace_configs', 'Allow settings managers to manage configs', '*', 'ws_settings', 'ws_settings'),
    ('public.workspace_settings', 'Allow settings managers to manage settings', '*', 'ws_settings', 'ws_settings'),
    ('public.user_suspensions', 'Root admins can view suspensions', 'r', 'roles', null),
    ('public.user_suspensions', 'Root admins can insert suspensions', 'a', null, 'roles'),
    ('public.user_suspensions', 'Root admins can update suspensions', 'w', 'roles', null)
  ) as v(rel, polname, cmd, qual_key, check_key)
) spec;

-- =============================================================================
-- Part 2 (11-25): Live positive manager, anon denial, and non-manager denial
-- across all 5 tables (synthetic fixtures rolled back at end)
-- =============================================================================
create function pg_temp.run_as_role_count(p_role text, p_sub text, p_sql text) returns integer
language plpgsql as $$
declare
  v_cnt integer := 0;
begin
  perform set_config('request.jwt.claim.role', p_role, true);
  if p_sub is null then
    perform set_config('request.jwt.claims', format('{"role":"%s"}', p_role), true);
  else
    perform set_config('request.jwt.claims', format('{"role":"%s","sub":"%s"}', p_role, p_sub), true);
  end if;
  execute format('set local role %I', p_role);
  execute p_sql into v_cnt;
  execute 'reset role';
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
  return v_cnt;
exception when others then
  execute 'reset role';
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
  raise;
end $$;

create function pg_temp.run_as_role_denied(p_role text, p_sub text, p_sql text) returns boolean
language plpgsql as $$
declare
  v_cnt integer := -1;
begin
  perform set_config('request.jwt.claim.role', p_role, true);
  if p_sub is null then
    perform set_config('request.jwt.claims', format('{"role":"%s"}', p_role), true);
  else
    perform set_config('request.jwt.claims', format('{"role":"%s","sub":"%s"}', p_role, p_sub), true);
  end if;
  execute format('set local role %I', p_role);
  begin
    execute p_sql into v_cnt;
  exception when sqlstate '42501' then
    execute 'reset role';
    perform set_config('request.jwt.claim.role', '', true);
    perform set_config('request.jwt.claims', '', true);
    return true;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
  return v_cnt = 0;
exception when others then
  execute 'reset role';
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
  raise;
end $$;

-- Synthetic users: mgr (root admin + ws_test creator), nonmgr (ws_test plain member), target
insert into auth.users (id) values
  ('e3070400-0000-4000-8000-000000000001'),
  ('e3070400-0000-4000-8000-000000000002'),
  ('e3070400-0000-4000-8000-000000000003')
on conflict do nothing;
insert into public.users (id) values
  ('e3070400-0000-4000-8000-000000000001'),
  ('e3070400-0000-4000-8000-000000000002'),
  ('e3070400-0000-4000-8000-000000000003')
on conflict do nothing;

-- Synthetic non-personal workspace for settings/configs/reminders
insert into public.workspaces (id, name, personal, creator_id) values
  ('e3070400-0000-4000-8000-0000000000a1', 'E307 Policy Scope WS', false, 'e3070400-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type) values
  ('e3070400-0000-4000-8000-0000000000a1', 'e3070400-0000-4000-8000-000000000001', 'MEMBER'),
  ('e3070400-0000-4000-8000-0000000000a1', 'e3070400-0000-4000-8000-000000000002', 'MEMBER'),
  ('00000000-0000-0000-0000-000000000000', 'e3070400-0000-4000-8000-000000000001', 'MEMBER')
on conflict do nothing;
delete from public.workspace_default_permissions
where ws_id = 'e3070400-0000-4000-8000-0000000000a1';

-- Grant root manage_changelog and manage_workspace_roles strictly to mgr
insert into public.workspace_roles (id, ws_id, name) values
  ('e3070400-0000-4000-8000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'E307 Root Policy Test Role');
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled) values
  ('00000000-0000-0000-0000-000000000000', 'e3070400-0000-4000-8000-0000000000f1', 'manage_changelog', true),
  ('00000000-0000-0000-0000-000000000000', 'e3070400-0000-4000-8000-0000000000f1', 'manage_workspace_roles', true);
insert into public.workspace_role_members (role_id, user_id) values
  ('e3070400-0000-4000-8000-0000000000f1', 'e3070400-0000-4000-8000-000000000001');

-- Seed 1 fixture row per table (unpublished draft for changelog_entries)
insert into public.changelog_entries (id, title, slug, content, category, is_published, published_at, creator_id) values
  ('e3070400-0000-4000-8000-000000000101', 'E307 Draft', 'e307-policy-scope-draft', '{"type":"doc"}'::jsonb, 'security', false, null, 'e3070400-0000-4000-8000-000000000001');
insert into public.workspace_task_reminder_settings (ws_id, enabled) values
  ('e3070400-0000-4000-8000-0000000000a1', true)
on conflict (ws_id) do nothing;
insert into public.workspace_configs (id, ws_id, value) values
  ('E307_POLICY_SCOPE_CFG', 'e3070400-0000-4000-8000-0000000000a1', 'v1');
insert into public.workspace_settings (ws_id) values
  ('e3070400-0000-4000-8000-0000000000a1')
on conflict (ws_id) do nothing;
insert into public.user_suspensions (id, user_id, reason) values
  ('e3070400-0000-4000-8000-000000000501', 'e3070400-0000-4000-8000-000000000003', 'E307 policy scope test');

-- Table 1: changelog_entries (unpublished draft SELECT)
select is(
  pg_temp.run_as_role_count('authenticated', 'e3070400-0000-4000-8000-000000000001',
    $$select count(*)::integer from public.changelog_entries where id = 'e3070400-0000-4000-8000-000000000101'$$),
  1, 'changelog_entries: manager sees unpublished draft'
);
select ok(
  pg_temp.run_as_role_denied('anon', null,
    $$select count(*)::integer from public.changelog_entries where id = 'e3070400-0000-4000-8000-000000000101'$$),
  'changelog_entries: anon denied unpublished draft'
);
select ok(
  pg_temp.run_as_role_denied('authenticated', 'e3070400-0000-4000-8000-000000000002',
    $$select count(*)::integer from public.changelog_entries where id = 'e3070400-0000-4000-8000-000000000101'$$),
  'changelog_entries: non-manager authenticated denied unpublished draft'
);

-- Table 2: workspace_task_reminder_settings (UPDATE exercises manager-only policy)
select is(
  pg_temp.run_as_role_count('authenticated', 'e3070400-0000-4000-8000-000000000001',
    $$with u as (update public.workspace_task_reminder_settings set enabled = false where ws_id = 'e3070400-0000-4000-8000-0000000000a1' returning 1) select count(*)::integer from u$$),
  1, 'workspace_task_reminder_settings: manager updates reminder settings'
);
select ok(
  pg_temp.run_as_role_denied('anon', null,
    $$with u as (update public.workspace_task_reminder_settings set enabled = true where ws_id = 'e3070400-0000-4000-8000-0000000000a1' returning 1) select count(*)::integer from u$$),
  'workspace_task_reminder_settings: anon denied update'
);
select ok(
  pg_temp.run_as_role_denied('authenticated', 'e3070400-0000-4000-8000-000000000002',
    $$with u as (update public.workspace_task_reminder_settings set enabled = true where ws_id = 'e3070400-0000-4000-8000-0000000000a1' returning 1) select count(*)::integer from u$$),
  'workspace_task_reminder_settings: non-manager authenticated denied update'
);

-- Table 3: workspace_configs (SELECT)
select is(
  pg_temp.run_as_role_count('authenticated', 'e3070400-0000-4000-8000-000000000001',
    $$select count(*)::integer from public.workspace_configs where id = 'E307_POLICY_SCOPE_CFG' and ws_id = 'e3070400-0000-4000-8000-0000000000a1'$$),
  1, 'workspace_configs: manager reads config'
);
select ok(
  pg_temp.run_as_role_denied('anon', null,
    $$select count(*)::integer from public.workspace_configs where id = 'E307_POLICY_SCOPE_CFG' and ws_id = 'e3070400-0000-4000-8000-0000000000a1'$$),
  'workspace_configs: anon denied'
);
select ok(
  pg_temp.run_as_role_denied('authenticated', 'e3070400-0000-4000-8000-000000000002',
    $$select count(*)::integer from public.workspace_configs where id = 'E307_POLICY_SCOPE_CFG' and ws_id = 'e3070400-0000-4000-8000-0000000000a1'$$),
  'workspace_configs: non-manager authenticated denied'
);

-- Table 4: workspace_settings (SELECT)
select is(
  pg_temp.run_as_role_count('authenticated', 'e3070400-0000-4000-8000-000000000001',
    $$select count(*)::integer from public.workspace_settings where ws_id = 'e3070400-0000-4000-8000-0000000000a1'$$),
  1, 'workspace_settings: manager reads settings'
);
select ok(
  pg_temp.run_as_role_denied('anon', null,
    $$select count(*)::integer from public.workspace_settings where ws_id = 'e3070400-0000-4000-8000-0000000000a1'$$),
  'workspace_settings: anon denied'
);
select ok(
  pg_temp.run_as_role_denied('authenticated', 'e3070400-0000-4000-8000-000000000002',
    $$select count(*)::integer from public.workspace_settings where ws_id = 'e3070400-0000-4000-8000-0000000000a1'$$),
  'workspace_settings: non-manager authenticated denied'
);

-- Table 5: user_suspensions (SELECT)
select is(
  pg_temp.run_as_role_count('authenticated', 'e3070400-0000-4000-8000-000000000001',
    $$select count(*)::integer from public.user_suspensions where id = 'e3070400-0000-4000-8000-000000000501'$$),
  1, 'user_suspensions: root manager reads suspension'
);
select ok(
  pg_temp.run_as_role_denied('anon', null,
    $$select count(*)::integer from public.user_suspensions where id = 'e3070400-0000-4000-8000-000000000501'$$),
  'user_suspensions: anon denied'
);
select ok(
  pg_temp.run_as_role_denied('authenticated', 'e3070400-0000-4000-8000-000000000002',
    $$select count(*)::integer from public.user_suspensions where id = 'e3070400-0000-4000-8000-000000000501'$$),
  'user_suspensions: non-manager authenticated denied'
);

select * from finish();
rollback;
