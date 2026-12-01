begin;
set local search_path = public, extensions;
select plan(10);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('39550000-0000-4000-8000-000000000001', 'meet-key-fixture@example.com', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.workspaces (id, name, personal, creator_id) values
  ('39550000-0000-4000-8000-000000000002', 'Meet key fixture', false, '39550000-0000-4000-8000-000000000001');

select is((select status from public.put_workspace_ai_provider_key(
  '39550000-0000-4000-8000-000000000002', 'google',
  '39550000-0000-4000-8000-000000000003', null,
  '39550000-0000-4000-8000-000000000004', 1::smallint,
  '\x01'::bytea, '\x02'::bytea, '1234', '39550000-0000-4000-8000-000000000001'
)), 'ok', 'fixture stores the workspace key revision');

create function pg_temp.admit_key_use(
  p_request uuid, p_revision bigint default 0, p_group text default 'meet'
) returns text language sql as $$
  select public.admit_workspace_ai_provider_key_use(
    p_request,
    '39550000-0000-4000-8000-000000000002', 'google',
    '39550000-0000-4000-8000-000000000003', p_revision,
    p_group, 'meet_room_voice', '39550000-0000-4000-8000-000000000001'
  );
$$;

select ok(not has_function_privilege('authenticated',
  'public.admit_workspace_ai_provider_key_use(uuid,uuid,text,uuid,bigint,text,text,uuid)', 'execute'),
  'authenticated callers cannot authorize a provider key use');
select ok(not has_table_privilege('authenticated',
  'private.workspace_ai_provider_key_uses', 'select'),
  'authenticated callers cannot read raw use receipts');

set local role service_role;
select public.meet_workspace_key_capability() as capability \gset
select pg_temp.admit_key_use('39550000-0000-4000-8000-000000000010') as admitted \gset
select pg_temp.admit_key_use('39550000-0000-4000-8000-000000000010') as retried \gset
select pg_temp.admit_key_use('39550000-0000-4000-8000-000000000011', 1) as changed \gset
reset role;

select is(:'capability'::text, 'meet-key-v1', 'PostgREST capability marks the new schema');
select is(:'admitted'::text, 'admitted', 'service role admits the current enabled revision');
select is(:'retried'::text, 'admitted', 'the same audit id may recover a lost DB response');
select is(:'changed'::text, 'key_changed', 'the wrong credential revision never dispatches');
select is((select count(*) from private.workspace_ai_provider_key_uses
  where ws_id = '39550000-0000-4000-8000-000000000002'), 1::bigint,
  'retry writes one audit entry');

insert into private.workspace_ai_provider_key_uses (
  id, ws_id, provider, secret_id, value_rev, feature_group, feature
) select gen_random_uuid(), '39550000-0000-4000-8000-000000000002', 'google',
  '39550000-0000-4000-8000-000000000003', 0, 'meet', 'meet_room_voice'
from generate_series(1, 39);

select pg_temp.admit_key_use('39550000-0000-4000-8000-000000000012') as capped \gset
select is(:'capped'::text, 'rate_limited', 'workspace room voice mints have a daily cap');

update private.workspace_ai_provider_keys set enabled_groups = array['chat']
where ws_id = '39550000-0000-4000-8000-000000000002' and provider = 'google';
select is(pg_temp.admit_key_use('39550000-0000-4000-8000-000000000010'), 'key_changed',
  'removing the Meet group stops dispatch even when a receipt exists');

select * from finish();
rollback;
