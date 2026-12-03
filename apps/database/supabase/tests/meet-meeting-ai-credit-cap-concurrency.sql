\ir helpers/local-dblink.inc
-- Two independent sessions admit against one meeting cap: the second waits on
-- the meeting's advisory lock until the first commits its hold, then sees that
-- hold and is refused.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);
-- Remove anything an interrupted earlier run left committed.
delete from private.ai_credit_reservations
 where metadata ->> 'meetingId' = '56000000-0000-4000-8000-0000000000c1';
delete from public.workspace_meetings where id = '56000000-0000-4000-8000-0000000000c1';
drop table if exists public.fixture_cap_balance;
insert into public.users (id, display_name) values
  ('56000000-0000-4000-8000-000000000001', 'Concurrent cap host')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  ('56000000-0000-4000-8000-0000000000a0', 'Concurrent cap customer',
   '56000000-0000-4000-8000-000000000001', false)
on conflict (id) do nothing;
insert into public.workspace_meetings (id, ws_id, creator_id, name, time, is_event_room) values
  ('56000000-0000-4000-8000-0000000000c1', '56000000-0000-4000-8000-0000000000a0',
   '56000000-0000-4000-8000-000000000001', 'Concurrent hall', now(), true);
create table public.fixture_cap_balance as
select id from public.get_or_create_credit_balance('56000000-0000-4000-8000-0000000000a0', null);
commit;
-- The fixture is committed because the second independent SQL connection must
-- see it; the end of this file removes it.

select dblink_connect('cap_competitor', pg_temp.fixture_dblink_connstr());
begin;
select ok(private.meet_ai_credit_cap_admits('56000000-0000-4000-8000-0000000000c1',
  '56000000-0000-4000-8000-0000000000a0', 30000), 'the first admit fits under the 50,000 default');
insert into private.ai_credit_reservations
  (ws_id, user_id, balance_id, amount, feature, status, metadata, expires_at)
values ('56000000-0000-4000-8000-0000000000a0', '56000000-0000-4000-8000-000000000001',
  (select id from public.fixture_cap_balance), 30000, 'chat', 'reserved',
  jsonb_build_object('meetingId', '56000000-0000-4000-8000-0000000000c1'),
  now() + interval '10 minutes');
select dblink_send_query('cap_competitor',
  'select private.meet_ai_credit_cap_admits(''56000000-0000-4000-8000-0000000000c1'', ''56000000-0000-4000-8000-0000000000a0'', 30000)');
-- Assert real backend lock contention, not timing.
do $$
declare deadline timestamptz := clock_timestamp() + interval '3 seconds';
begin
  loop
    exit when exists (
      select 1 from pg_stat_activity
       where query like 'select private.meet_ai_credit_cap_admits(%'
         and pid <> pg_backend_pid()
         and wait_event_type = 'Lock' and wait_event = 'advisory');
    if clock_timestamp() > deadline then
      raise exception 'The second admit did not wait on the meeting cap lock';
    end if;
    perform pg_sleep(0.01);
  end loop;
end
$$;
select pass('the second admit waits on the meeting cap lock');
commit;
select is((select admitted from dblink_get_result('cap_competitor') as t(admitted boolean)),
  false, 'after the first hold commits, the second admit is refused');
select is(private.meet_ai_credit_used('56000000-0000-4000-8000-0000000000c1'), 30000::numeric,
  'only the admitted hold is counted');
select dblink_disconnect('cap_competitor');

delete from private.ai_credit_reservations
 where metadata ->> 'meetingId' = '56000000-0000-4000-8000-0000000000c1';
delete from public.workspace_meetings where id = '56000000-0000-4000-8000-0000000000c1';
drop table if exists public.fixture_cap_balance;
select * from finish();
