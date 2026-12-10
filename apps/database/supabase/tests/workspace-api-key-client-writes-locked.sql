-- Regression contract: anon and authenticated never write
-- public.workspace_api_keys directly. Revoking a key clears key_hash, and that
-- stays final only while the server routes, which refuse to write a key without
-- a hash, are the sole writers.
-- 20260312113000_lock_description_tables_to_server_apis.sql enabled RLS on the
-- table, dropped every policy and revoked all privileges from anon and
-- authenticated. If a later migration re-grants client writes, this file must
-- fail.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

create temporary view api_key_client_roles as
  select oid from pg_catalog.pg_roles where rolname in ('anon', 'authenticated');

create temporary view api_key_client_table_grants as
  select roles.oid::regrole::text as role_name, privileges.name as privilege_name
  from api_key_client_roles as roles
  cross join (values ('DELETE'), ('TRUNCATE')) as privileges(name)
  where has_table_privilege(roles.oid, 'public.workspace_api_keys'::regclass, privileges.name);

-- PUBLIC applies to every client. USAGE includes transitively inherited roles.
create temporary view api_key_client_write_policies as
  select p.polname::text collate "default" as name
  from pg_catalog.pg_policy as p
  where p.polrelid = 'public.workspace_api_keys'::regclass
    and p.polpermissive
    and p.polcmd in ('a', 'w', 'd', '*')
    and exists (
      select 1
      from unnest(p.polroles) as policy_roles(oid)
      where case when policy_roles.oid = 0 then true else exists (
        select 1 from api_key_client_roles as roles
        where pg_has_role(roles.oid, policy_roles.oid, 'USAGE')
      ) end
    );

-- Follow view definitions through pg_rewrite, including views layered on views.
create temporary view api_key_related_relations as
  with recursive related(oid) as (
    select 'public.workspace_api_keys'::regclass::oid
    union
    select rewrite.ev_class
    from related
    join pg_catalog.pg_depend as dep on dep.refobjid = related.oid
    join pg_catalog.pg_rewrite as rewrite on rewrite.oid = dep.objid
    where dep.refclassid = 'pg_catalog.pg_class'::regclass
      and dep.classid = 'pg_catalog.pg_rewrite'::regclass
      and rewrite.rulename = '_RETURN'
  )
  select oid from related;

-- These schemas are exposed by the Supabase API configuration.
create temporary view api_key_client_writable_views as
  select format('%I.%I', ns.nspname, rel.relname) collate "default" as name
  from api_key_related_relations as related
  join pg_catalog.pg_class as rel on rel.oid = related.oid
  join pg_catalog.pg_namespace as ns on ns.oid = rel.relnamespace
  where rel.relkind = 'v'
    and ns.nspname in ('public', 'graphql_public', 'storage', 'private')
    and exists (
      select 1 from api_key_client_roles as roles
      where has_schema_privilege(roles.oid, ns.oid, 'USAGE')
        -- pg_relation_is_updatable uses one bit per command, including trigger support.
        and (
          (pg_relation_is_updatable(rel.oid, true) & 4 <> 0
            and has_any_column_privilege(roles.oid, rel.oid, 'UPDATE'))
          or (pg_relation_is_updatable(rel.oid, true) & 8 <> 0
            and has_any_column_privilege(roles.oid, rel.oid, 'INSERT'))
          or (pg_relation_is_updatable(rel.oid, true) & 16 <> 0
            and has_table_privilege(roles.oid, rel.oid, 'DELETE'))
        )
    );

-- Parsed SQL bodies record dependencies. Quoted bodies retain their source text.
-- Flag direct key-table references conservatively, including read-only functions.
create temporary view api_key_client_rpcs as
  with recursive related(oid) as (
    (
      select proc.oid from pg_catalog.pg_proc as proc
      where proc.prosrc ~* '\mworkspace_api_keys\M'
      union
      select dep.objid
      from api_key_related_relations as rel
      join pg_catalog.pg_depend as dep on dep.refobjid = rel.oid
      where dep.refclassid = 'pg_catalog.pg_class'::regclass
        and dep.classid = 'pg_catalog.pg_proc'::regclass
    )
    union
    select dep.objid
    from related
    join pg_catalog.pg_depend as dep on dep.refobjid = related.oid
    where dep.refclassid = 'pg_catalog.pg_proc'::regclass
      and dep.classid = 'pg_catalog.pg_proc'::regclass
  )
  select format('%I.%I(%s)', ns.nspname, proc.proname,
    pg_get_function_identity_arguments(proc.oid)) collate "default" as name
  from related
  join pg_catalog.pg_proc as proc on proc.oid = related.oid
  join pg_catalog.pg_namespace as ns on ns.oid = proc.pronamespace
  where proc.prokind = 'f'
    and proc.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
    and ns.nspname in ('public', 'graphql_public', 'storage', 'private')
    and exists (
      select 1 from api_key_client_roles as roles
      where has_schema_privilege(roles.oid, ns.oid, 'USAGE')
        and has_function_privilege(roles.oid, proc.oid, 'EXECUTE')
    );

select ok(
  (select relrowsecurity from pg_catalog.pg_class
   where oid = 'public.workspace_api_keys'::regclass),
  'row level security is enabled on workspace_api_keys'
);
-- has_any_column_privilege covers a table-wide grant and any column grant.
select ok(
  not has_any_column_privilege('authenticated', 'public.workspace_api_keys', 'UPDATE'),
  'authenticated cannot UPDATE any column of workspace_api_keys'
);
select ok(
  not has_any_column_privilege('authenticated', 'public.workspace_api_keys', 'INSERT'),
  'authenticated cannot INSERT any column of workspace_api_keys'
);
select ok(
  not has_any_column_privilege('anon', 'public.workspace_api_keys', 'UPDATE'),
  'anon cannot UPDATE any column of workspace_api_keys'
);
select ok(
  not has_any_column_privilege('anon', 'public.workspace_api_keys', 'INSERT'),
  'anon cannot INSERT any column of workspace_api_keys'
);
select is_empty(
  $$select role_name from api_key_client_table_grants where privilege_name = 'DELETE'$$,
  'client roles cannot DELETE from workspace_api_keys'
);
select is_empty(
  $$select role_name from api_key_client_table_grants where privilege_name = 'TRUNCATE'$$,
  'client roles cannot TRUNCATE workspace_api_keys'
);
-- The account_required_mfa policy is RESTRICTIVE: it can only narrow access.
select is_empty(
  $$select name from api_key_client_write_policies$$,
  'no permissive client-role write policy exists on workspace_api_keys'
);
select is_empty(
  $$select name from api_key_client_writable_views$$,
  'no client-writable API view depends on workspace_api_keys'
);
select is_empty(
  $$select name from api_key_client_rpcs$$,
  'no client-executable API RPC references workspace_api_keys'
);
select ok(
  has_table_privilege('service_role', 'public.workspace_api_keys', 'INSERT')
    and has_table_privilege('service_role', 'public.workspace_api_keys', 'UPDATE'),
  'control: service_role keeps the writes the API key routes use'
);

-- A member whose role grants manage_api_keys, and a revoked (hashless) key.
insert into auth.users (id) values
  ('5a100000-0000-4000-8000-000000000001'),
  ('5a100000-0000-4000-8000-000000000002');
insert into public.users (id) values
  ('5a100000-0000-4000-8000-000000000001'),
  ('5a100000-0000-4000-8000-000000000002')
on conflict do nothing;
insert into public.workspaces (id, name, personal, creator_id)
values ('5a100000-0000-4000-8000-0000000000a1', 'API key write lock', false,
  '5a100000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type)
values ('5a100000-0000-4000-8000-0000000000a1',
  '5a100000-0000-4000-8000-000000000002', 'MEMBER')
on conflict do nothing;
insert into public.workspace_roles (id, ws_id, name)
values ('5a100000-0000-4000-8000-0000000000c1',
  '5a100000-0000-4000-8000-0000000000a1', 'API key manager');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values ('5a100000-0000-4000-8000-0000000000c1',
  '5a100000-0000-4000-8000-0000000000a1', 'manage_api_keys', true);
insert into public.workspace_role_members (role_id, user_id)
values ('5a100000-0000-4000-8000-0000000000c1',
  '5a100000-0000-4000-8000-000000000002');
insert into public.workspace_api_keys (id, ws_id, name, key_prefix, key_hash, expires_at)
values ('5a100000-0000-4000-8000-0000000000b1',
  '5a100000-0000-4000-8000-0000000000a1', 'revoked key', 'ttr_lock001',
  null, 'epoch');

select ok(
  public.has_workspace_permission(
    '5a100000-0000-4000-8000-0000000000a1',
    '5a100000-0000-4000-8000-000000000002',
    'manage_api_keys'
  ),
  'control: the member is authorized to manage API keys'
);

-- The message pins the refusal to the missing grant, not to a row policy.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"5a100000-0000-4000-8000-000000000002"}', true);
select throws_ok(
  $$update public.workspace_api_keys
    set key_hash = 'restored-hash', expires_at = null
    where id = '5a100000-0000-4000-8000-0000000000b1'$$,
  '42501', 'permission denied for table workspace_api_keys',
  'an authorized member cannot restore the hash of a revoked key'
);
select throws_ok(
  $$insert into public.workspace_api_keys (ws_id, name, key_prefix, key_hash)
    values ('5a100000-0000-4000-8000-0000000000a1', 'direct', 'ttr_lock002',
      'direct-hash')$$,
  '42501', 'permission denied for table workspace_api_keys',
  'an authorized member cannot insert a key directly'
);
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok(
  $$update public.workspace_api_keys
    set key_hash = 'restored-hash', expires_at = null
    where id = '5a100000-0000-4000-8000-0000000000b1'$$,
  '42501', 'permission denied for table workspace_api_keys',
  'anon cannot restore the hash of a revoked key'
);
select throws_ok(
  $$insert into public.workspace_api_keys (ws_id, name, key_prefix, key_hash)
    values ('5a100000-0000-4000-8000-0000000000a1', 'direct', 'ttr_lock003',
      'direct-hash')$$,
  '42501', 'permission denied for table workspace_api_keys',
  'anon cannot insert a key directly'
);
reset role;

select ok(
  (select key_hash is null from public.workspace_api_keys
   where id = '5a100000-0000-4000-8000-0000000000b1'),
  'the revoked key still has no hash'
);

-- Each catalog assertion above uses an empty result as its pass condition.
-- These transactional controls prove the same queries report the injected rows.
grant delete on public.workspace_api_keys to anon;
select results_eq(
  $$select role_name from api_key_client_table_grants where privilege_name = 'DELETE'$$,
  $$values ('anon')$$,
  'control: the DELETE assertion detects a direct grant'
);
revoke delete on public.workspace_api_keys from anon;

grant truncate on public.workspace_api_keys to authenticated;
select results_eq(
  $$select role_name from api_key_client_table_grants where privilege_name = 'TRUNCATE'$$,
  $$values ('authenticated')$$,
  'control: the TRUNCATE assertion detects a direct grant'
);
revoke truncate on public.workspace_api_keys from authenticated;

create policy api_key_delete_probe on public.workspace_api_keys
  as permissive for delete to public using (false);
select results_eq(
  $$select name from api_key_client_write_policies$$,
  $$values ('api_key_delete_probe')$$,
  'control: the policy assertion detects a permissive DELETE policy for PUBLIC'
);
drop policy api_key_delete_probe on public.workspace_api_keys;

create role api_key_guard_probe nologin;
grant api_key_guard_probe to authenticated with inherit true;
grant delete on public.workspace_api_keys to api_key_guard_probe;
select results_eq(
  $$select role_name from api_key_client_table_grants where privilege_name = 'DELETE'$$,
  $$values ('authenticated')$$,
  'control: the DELETE assertion detects a privilege inherited by authenticated'
);

create policy api_key_inherited_delete_probe on public.workspace_api_keys
  as permissive for delete to api_key_guard_probe using (false);
select results_eq(
  $$select name from api_key_client_write_policies$$,
  $$values ('api_key_inherited_delete_probe')$$,
  'control: the policy assertion detects a policy for an inherited role'
);

create view public.api_key_guard_probe_base as
  select id from public.workspace_api_keys where false with local check option;
revoke all on public.api_key_guard_probe_base from public, anon, authenticated;
create view public.api_key_guard_probe_view as select id from public.api_key_guard_probe_base;
revoke all on public.api_key_guard_probe_view from public, anon, authenticated;
grant update (id) on public.api_key_guard_probe_view to api_key_guard_probe;
select results_eq(
  $$select name from api_key_client_writable_views$$,
  $$values ('public.api_key_guard_probe_view')$$,
  'control: the view assertion detects an inherited column grant on a layered view'
);

create function public.api_key_guard_probe_text_rpc() returns boolean
  language sql as $$select exists (select 1 from public.workspace_api_keys where false)$$;
revoke all on function public.api_key_guard_probe_text_rpc() from public, anon, authenticated;
grant execute on function public.api_key_guard_probe_text_rpc() to api_key_guard_probe;
select results_eq(
  $$select name from api_key_client_rpcs$$,
  $$values ('public.api_key_guard_probe_text_rpc()')$$,
  'control: the RPC assertion detects an inherited grant to a function with a quoted body'
);
revoke execute on function public.api_key_guard_probe_text_rpc() from api_key_guard_probe;

create function public.api_key_guard_probe_parsed_rpc() returns boolean
  language sql return public.api_key_guard_probe_text_rpc();
revoke all on function public.api_key_guard_probe_parsed_rpc() from public, anon, authenticated;
grant execute on function public.api_key_guard_probe_parsed_rpc() to authenticated;
select results_eq(
  $$select name from api_key_client_rpcs$$,
  $$values ('public.api_key_guard_probe_parsed_rpc()')$$,
  'control: the RPC assertion follows a parsed function dependency to the key table'
);

select * from finish();
rollback;
