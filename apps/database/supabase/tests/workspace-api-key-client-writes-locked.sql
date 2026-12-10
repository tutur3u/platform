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
select plan(13);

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
-- The account_required_mfa policy is RESTRICTIVE: it can only narrow access.
select is(
  (select coalesce(string_agg(policyname::text, ', ' order by policyname), '')
   from pg_catalog.pg_policies
   where schemaname = 'public' and tablename = 'workspace_api_keys'
     and permissive = 'PERMISSIVE'
     and cmd in ('INSERT', 'UPDATE', 'ALL')
     and (roles && array['authenticated', 'anon', 'public']::name[])),
  '', 'no permissive client-role write policy exists on workspace_api_keys'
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

select * from finish();
rollback;
