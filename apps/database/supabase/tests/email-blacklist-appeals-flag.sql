-- The email_blacklist_appeals flag stays on the server. Root-workspace members
-- with manage_workspace_secrets, whom the platform-admin policy admits to every
-- workspace's secrets, can neither read nor write it over the Data API. Writes
-- store 'true' or 'false', a workspace holds one flag row, and the shared config
-- writer changes the row that is read or fails. Synthetic fixtures only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

create temp table fab_users (label text primary key, id uuid not null);
insert into fab_users values
  ('manager', 'fab00000-0000-4000-8000-000000000001'),
  ('creator', 'fab00000-0000-4000-8000-000000000002');
grant select on fab_users to authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select id, 'fab-' || label || '@example.com', now(), '{}'::jsonb, '{}'::jsonb from fab_users
on conflict (id) do nothing;

create function pg_temp.uid(p_label text) returns uuid language sql stable as $$
  select id from fab_users where label = p_label
$$;

-- Runs one statement under a role; returns its single text result, 'ok' when it
-- returns none, or the SQLSTATE it raised.
create function pg_temp.as_role(p_user uuid, p_sql text, p_role text default 'authenticated')
returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', p_role)::text, true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql into r;
    r := coalesce(r, 'ok');
  exception when others then r := sqlstate;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;

insert into public.workspaces (id, name, personal, creator_id) values
  ('00000000-0000-0000-0000-000000000000', 'Tuturuuu', false, pg_temp.uid('creator'))
on conflict (id) do nothing;
insert into public.workspaces (id, name, personal, creator_id) values
  ('fab00000-0000-4000-8000-0000000000a1', 'FAB target', false, pg_temp.uid('creator')),
  ('fab00000-0000-4000-8000-0000000000a2', 'FAB legacy', false, pg_temp.uid('creator')),
  ('fab00000-0000-4000-8000-0000000000a3', 'FAB writer', false, pg_temp.uid('creator'));
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', pg_temp.uid('manager'), 'MEMBER')
on conflict (ws_id, user_id) do update set type = 'MEMBER';
insert into public.workspace_roles (id, ws_id, name)
values ('fab00000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'FAB secrets manager');
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values ('00000000-0000-0000-0000-000000000000', 'fab00000-0000-4000-8000-0000000000b1', 'manage_workspace_secrets', true)
on conflict (ws_id, permission, role_id) do update set enabled = excluded.enabled;
insert into public.workspace_role_members (role_id, user_id)
values ('fab00000-0000-4000-8000-0000000000b1', pg_temp.uid('manager'))
on conflict (role_id, user_id) do nothing;

insert into public.workspace_secrets (ws_id, name, value) values
  ('fab00000-0000-4000-8000-0000000000a1', 'email_blacklist_appeals', 'true'),
  ('fab00000-0000-4000-8000-0000000000a1', 'FAB_OTHER', 'one');

select ok(
  public.has_workspace_permission('00000000-0000-0000-0000-000000000000', pg_temp.uid('manager'), 'manage_workspace_secrets'),
  'fixture: manager holds manage_workspace_secrets on the root workspace');
select is(pg_temp.as_role(pg_temp.uid('manager'), $q$select count(*)::text from public.workspace_secrets
  where ws_id = 'fab00000-0000-4000-8000-0000000000a1' and name = 'FAB_OTHER'$q$), '1',
  'the root secret manager reads other secrets of the workspace');
select is(pg_temp.as_role(pg_temp.uid('manager'), $q$select count(*)::text from public.workspace_secrets
  where name = 'email_blacklist_appeals'$q$), '0',
  'the root secret manager cannot see the flag row');
select is(pg_temp.as_role(pg_temp.uid('manager'), $q$select string_agg(value, ',') from public.workspace_secrets
  where ws_id = 'fab00000-0000-4000-8000-0000000000a1'$q$), 'one',
  'the flag value is absent from a full read of the workspace secrets');
select ok(pg_temp.as_role(pg_temp.uid('manager'), $q$select count(*)::text from public.workspace_secrets
  where name = 'email_blacklist_appeals'$q$, 'anon') in ('0', '42501'),
  'anon cannot see the flag row');
select is(pg_temp.as_role(pg_temp.uid('manager'), $q$insert into public.workspace_secrets (ws_id, name, value)
  values ('fab00000-0000-4000-8000-0000000000a3', 'email_blacklist_appeals', 'true')$q$), '42501',
  'the root secret manager cannot create the flag');
select isnt(pg_temp.as_role(pg_temp.uid('manager'), $q$update public.workspace_secrets set name = 'email_blacklist_appeals'
  where ws_id = 'fab00000-0000-4000-8000-0000000000a1' and name = 'FAB_OTHER'$q$), 'ok',
  'the root secret manager cannot rename another secret to the flag');
select is(pg_temp.as_role(pg_temp.uid('manager'), $q$with changed as (update public.workspace_secrets set value = 'false'
  where name = 'email_blacklist_appeals' returning 1) select count(*)::text from changed$q$), '0',
  'the root secret manager cannot change the flag');
select ok(public.email_appeal_is_enabled('fab00000-0000-4000-8000-0000000000a1'),
  'the refused writes left the flag on');

select is(pg_temp.as_role(pg_temp.uid('manager'), $q$insert into public.workspace_secrets (ws_id, name, value)
  values ('fab00000-0000-4000-8000-0000000000a3', 'email_blacklist_appeals', 'yes')$q$, 'service_role'), '22023',
  'a new flag write must be true or false');
select is(pg_temp.as_role(pg_temp.uid('manager'), $q$insert into public.workspace_secrets (ws_id, name, value)
  values ('fab00000-0000-4000-8000-0000000000a1', 'email_blacklist_appeals', 'false')$q$, 'service_role'), '23505',
  'a workspace holds one flag row');

-- The shared config writer creates the flag row, then changes the row that is read.
select is((select status from public.put_workspace_secret_config('fab00000-0000-4000-8000-0000000000a3', 'email_blacklist_appeals', 'true')),
  'ok', 'the shared config writer creates the flag row');
select ok(public.email_appeal_is_enabled('fab00000-0000-4000-8000-0000000000a3'),
  'the created flag reads on');
select is((select status from public.put_workspace_secret_config('fab00000-0000-4000-8000-0000000000a3', 'email_blacklist_appeals', 'false')),
  'ok', 'the shared config writer turns the flag off');
select ok(not public.email_appeal_is_enabled('fab00000-0000-4000-8000-0000000000a3'),
  'the effective flag follows the shared config writer');

-- A row under the name from before the flag migration is never the flag.
alter table public.workspace_secrets disable trigger email_appeal_flag_insert;
alter table public.workspace_secrets disable trigger email_appeal_flag_record;
insert into public.workspace_secrets (ws_id, name, value, created_at) values
  ('fab00000-0000-4000-8000-0000000000a2', 'email_blacklist_appeals', 'true', '2020-01-01'),
  ('fab00000-0000-4000-8000-0000000000a1', 'email_blacklist_appeals', 'true', '2020-01-01');
alter table public.workspace_secrets enable trigger email_appeal_flag_insert;
alter table public.workspace_secrets enable trigger email_appeal_flag_record;
select ok(not public.email_appeal_is_enabled('fab00000-0000-4000-8000-0000000000a2'),
  'an earlier true row alone reads off');
-- With an earlier true row and a true flag row, the oldest-row writer cannot
-- report ok while the flag stays on.
select throws_ok(
  $$select * from public.put_workspace_secret_config('fab00000-0000-4000-8000-0000000000a1', 'email_blacklist_appeals', 'false')$$,
  '55000', 'email_appeal_flag_legacy_row',
  'the shared config writer fails instead of writing an earlier row');
select ok(public.email_appeal_is_enabled('fab00000-0000-4000-8000-0000000000a1'),
  'the failed write left the effective flag as it was');

select * from finish();
rollback;
