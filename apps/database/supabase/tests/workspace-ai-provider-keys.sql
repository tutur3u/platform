\set require_dblink 1
\ir helpers/local-dblink.inc

set search_path = public, extensions;
select plan(29);

begin;
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('39320000-0000-4000-8000-000000000001', 'ai-key-race@example.com', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.workspaces (id, name, personal, creator_id) values
  ('39320000-0000-4000-8000-000000000002', 'Provider key fixture', false, '39320000-0000-4000-8000-000000000001');
commit;

create function pg_temp.key_query(
  expected_rev bigint, request_id uuid, content bytea, actor uuid default '39320000-0000-4000-8000-000000000001'
)
returns text language sql as $$
  select format($q$
    select status from public.put_workspace_ai_provider_key(
      '39320000-0000-4000-8000-000000000002', 'openai',
      '39320000-0000-4000-8000-000000000003', %L, %L,
      1::smallint, '\x0102'::bytea, %L::bytea, '1234', %L
    )
  $q$, expected_rev, request_id, content, actor);
$$;

create function pg_temp.run_as(p_role text, p_sql text)
returns text language plpgsql as $$
declare result text;
begin
  execute format('set local role %I', p_role);
  begin
    execute p_sql into result;
  exception when others then
    result := sqlstate;
  end;
  reset role;
  return result;
end;
$$;

select is(pg_temp.run_as('service_role',
  pg_temp.key_query(null, '39320000-0000-4000-8000-000000000010', '\x11')),
  'ok', 'service role creates a key and its audit event');

create function pg_temp.payload_query()
returns text language sql as $$
  select $q$
    select encode(ciphertext, 'hex') from public.get_workspace_ai_provider_key_payload(
      '39320000-0000-4000-8000-000000000002', 'openai')
  $q$;
$$;
select is(pg_temp.run_as('service_role', pg_temp.payload_query()), '11',
  'service_role reads the effective encrypted payload through the RPC');
select is(pg_temp.run_as('anon', pg_temp.payload_query()), '42501',
  'anon cannot execute the payload RPC');
select is(pg_temp.run_as('authenticated', pg_temp.payload_query()), '42501',
  'authenticated cannot execute the payload RPC');
select is(pg_temp.run_as('service_role', 'select ciphertext from private.workspace_secret_payloads'), '42501',
  'service_role has no direct access to the ciphertext table');
select is(pg_temp.run_as('authenticated', 'select ciphertext from private.workspace_secret_payloads'), '42501',
  'authenticated has no direct access to the ciphertext table');

-- The event actor FK fails after the vault and metadata writes.
select is(pg_temp.run_as('service_role', pg_temp.key_query(0,
  '39320000-0000-4000-8000-000000000011', '\x22',
  '39320000-0000-4000-8000-000000000099')), '23503',
  'an audit append failure aborts a rotation');
select is(pg_temp.run_as('service_role', pg_temp.payload_query()), '11',
  'the old ciphertext survives a failed rotation');
select is((select value_rev from private.workspace_ai_provider_keys where ws_id =
  '39320000-0000-4000-8000-000000000002'), 0::bigint,
  'the old active revision survives a failed rotation');

select extensions.dblink_connect('pk_first', pg_temp.fixture_dblink_connstr());
select extensions.dblink_connect('pk_second', pg_temp.fixture_dblink_connstr());
select extensions.dblink_exec('pk_first', 'set role service_role; set statement_timeout = ''15s''; begin');
select extensions.dblink_exec('pk_second', 'set role service_role; set statement_timeout = ''15s''');
select pid from extensions.dblink('pk_first', 'select pg_backend_pid()') as result(pid int) \gset first_
select pid from extensions.dblink('pk_second', 'select pg_backend_pid()') as result(pid int) \gset second_

select is(
  (select status from extensions.dblink('pk_first', pg_temp.key_query(0,
    '39320000-0000-4000-8000-000000000012', '\x33')) as result(status text)),
  'ok', 'the first rotation writes inside its open transaction');
select is(extensions.dblink_send_query('pk_second', pg_temp.key_query(0,
  '39320000-0000-4000-8000-000000000013', '\x44')), 1, 'the competing rotation starts');

create function pg_temp.await_key_rotation_lock(holder int, waiter int)
returns boolean language plpgsql as $$
declare deadline timestamptz := clock_timestamp() + interval '5 seconds';
begin
  loop
    if holder = any(pg_blocking_pids(waiter)) then return true; end if;
    if clock_timestamp() >= deadline then return false; end if;
    perform pg_sleep(0.02);
  end loop;
end;
$$;
select ok(pg_temp.await_key_rotation_lock(:first_pid, :second_pid), 'the competing writer waits for the first');
select extensions.dblink_exec('pk_first', 'commit');
select is(
  (select status from extensions.dblink_get_result('pk_second') as result(status text)),
  'conflict', 'the losing rotation cannot replace an unexpected revision');
select count(*) from extensions.dblink_get_result('pk_second') as result(status text);
select is(pg_temp.run_as('service_role', pg_temp.payload_query()), '33',
  'the active ciphertext is the winning rotation');
select results_eq(
  $$select value_rev, count(*) over () from private.workspace_ai_provider_keys
    where ws_id = '39320000-0000-4000-8000-000000000002' and status = 'active'$$,
  $$values (1::bigint, 1::bigint)$$, 'only the winning revision is active');

select is((select count(*) from private.workspace_ai_provider_key_events
  where ws_id = '39320000-0000-4000-8000-000000000002' and action = 'replaced'),
  1::bigint, 'only the winning rotation appends a replacement event');
select is(public.begin_workspace_ai_provider_key_test(
  '39320000-0000-4000-8000-000000000002', 'openai', null,
  1, '39320000-0000-4000-8000-000000000099'), false, 'a different secret ID cannot reserve a probe');
select is(public.begin_workspace_ai_provider_key_test(
  '39320000-0000-4000-8000-000000000002', 'openai', null,
  1, '39320000-0000-4000-8000-000000000003'), true, 'the automatic probe is admitted');
select is((select actor_kind from private.workspace_ai_provider_key_events where
  ws_id = '39320000-0000-4000-8000-000000000002' and action = 'tested'),
  'system', 'the admitted automatic probe is attributed to the system');
select is(public.begin_workspace_ai_provider_key_test(
  '39320000-0000-4000-8000-000000000002', 'openai', '39320000-0000-4000-8000-000000000001',
  1, '39320000-0000-4000-8000-000000000003'), false, 'manual probes share the automatic revision admission');

create function pg_temp.save_query(request_id uuid)
returns text language sql as $$
  select format($q$
    select public.begin_workspace_ai_provider_key_save(
      '39320000-0000-4000-8000-000000000002', %L)
  $q$, request_id);
$$;
select is(pg_temp.run_as('service_role', 'select request_id from private.workspace_ai_provider_key_save_attempts'), '42501',
  'service_role uses the admission RPC and cannot read the underlying counter');
select is(pg_temp.run_as('service_role', 'select admitted::text from (' ||
  pg_temp.save_query('39320000-0000-4000-8000-000000000021') || ') as r(admitted)'),
  'true', 'save admission is available through the RPC');
select is(pg_temp.run_as('service_role', 'select admitted::text from (' ||
  pg_temp.save_query('39320000-0000-4000-8000-000000000021') || ') as r(admitted)'),
  'false', 'a duplicate save attempt does not reserve another provider probe');
select is((select count(*) from generate_series(1, 8) as n
  where public.begin_workspace_ai_provider_key_save(
    '39320000-0000-4000-8000-000000000002', md5('fixture save ' || n)::uuid)),
  8::bigint, 'attempts count without a successful save or audit event');

select extensions.dblink_exec('pk_first', 'begin');
select is(
  (select admitted from extensions.dblink('pk_first', pg_temp.save_query(
    '39320000-0000-4000-8000-000000000022')) as result(admitted boolean)),
  true, 'one concurrent save reserves the final slot');
select is(extensions.dblink_send_query('pk_second', pg_temp.save_query(
  '39320000-0000-4000-8000-000000000023')), 1, 'the competing save starts');
select ok(pg_temp.await_key_rotation_lock(:first_pid, :second_pid),
  'competing save admission waits for the first transaction');
select extensions.dblink_exec('pk_first', 'commit');
select is(
  (select admitted from extensions.dblink_get_result('pk_second') as result(admitted boolean)),
  false, 'the competing save cannot exceed the workspace cap');
select is((select count(*) from private.workspace_ai_provider_key_save_attempts where
  ws_id = '39320000-0000-4000-8000-000000000002'),
  10::bigint, 'no more than ten attempts have been admitted');

select extensions.dblink_disconnect('pk_second');
select extensions.dblink_disconnect('pk_first');
begin;
delete from public.workspaces where id = '39320000-0000-4000-8000-000000000002';
delete from auth.users where id = '39320000-0000-4000-8000-000000000001';
delete from public.workspaces where personal and creator_id = '39320000-0000-4000-8000-000000000001';
delete from public.users where id = '39320000-0000-4000-8000-000000000001';
commit;
select * from finish();
