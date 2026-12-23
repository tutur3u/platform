-- Platform blocks are read and changed only by the server.
-- Migration: 20261223060050_platform_blocks_server_only.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(29);

-- A member of the root workspace, linked to a contact there.
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, raw_app_meta_data)
values ('c2230004-0000-4000-8000-000000000001', '{}');
insert into public.users (id)
values ('c2230004-0000-4000-8000-000000000001') on conflict do nothing;
insert into public.workspaces (id, name, personal, creator_id)
values ('00000000-0000-0000-0000-000000000000', 'Root', false,
  'c2230004-0000-4000-8000-000000000001') on conflict (id) do nothing;
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', 'c2230004-0000-4000-8000-000000000001', 'MEMBER')
on conflict (ws_id, user_id) do update set type = excluded.type;
insert into public.workspace_users (id, ws_id, display_name)
values ('c2230004-0000-4000-8000-000000000020', '00000000-0000-0000-0000-000000000000', 'Synthetic');
insert into public.workspace_user_linked_users (platform_user_id, virtual_user_id, ws_id)
values ('c2230004-0000-4000-8000-000000000001', 'c2230004-0000-4000-8000-000000000020',
  '00000000-0000-0000-0000-000000000000') on conflict do nothing;

insert into public.blocked_ips (ip_address, reason, block_level, expires_at)
values ('203.0.113.44', 'manual', 1, now() + interval '1 hour');
insert into public.email_blacklist (entry_type, value, reason)
values ('email', 'platform-blocks@example.test', 'Synthetic');

select ok(not has_table_privilege(role, 'public.' || relation, privilege),
  format('%s cannot %s %s', role, privilege, relation))
from unnest(array['anon', 'authenticated']) as role,
  unnest(array['blocked_ips', 'email_blacklist']) as relation,
  unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege;

set local request.jwt.claims =
  '{"sub":"c2230004-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select 1 from public.blocked_ips$$, '42501', null,
  'a linked root member cannot read blocked addresses');
select throws_ok($$delete from public.blocked_ips$$, '42501', null,
  'a linked root member cannot lift a block');
select throws_ok($$select 1 from public.email_blacklist$$, '42501', null,
  'a linked root member cannot read the email blacklist');
select throws_ok($$insert into public.email_blacklist (entry_type, value)
  values ('domain', 'example.test')$$, '42501', null,
  'a linked root member cannot block a domain');
reset role;

set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select is((select count(*) from public.blocked_ips where ip_address = '203.0.113.44'), 1::bigint,
  'the server reads blocked addresses');
select lives_ok($$update public.blocked_ips set status = 'manually_unblocked'
  where ip_address = '203.0.113.44'$$, 'the server lifts a block');
select lives_ok($$insert into public.email_blacklist (entry_type, value)
  values ('domain', 'blocks.example.test')$$, 'the server blocks a domain');
select is((select count(*) from public.email_blacklist
  where value = 'platform-blocks@example.test'), 1::bigint, 'the server reads the email blacklist');
select lives_ok($$delete from public.email_blacklist where value = 'platform-blocks@example.test'$$,
  'the server removes an entry');
reset role;

select * from finish();
rollback;
