begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

insert into auth.users (id) values ('00000000-0000-4000-8000-00000000c701');
insert into public.users (id) values ('00000000-0000-4000-8000-00000000c701') on conflict do nothing;
insert into public.workspaces (id, name, personal, creator_id)
values ('00000000-0000-4000-8000-00000000c711', 'Habit entry contract', false, '00000000-0000-4000-8000-00000000c701');
insert into public.workspace_habit_trackers (id, ws_id, name, tracking_mode)
values ('00000000-0000-4000-8000-00000000c721', '00000000-0000-4000-8000-00000000c711', 'Mood', 'daily_summary');

create function pg_temp.habit_entry_write(operation_key text, value integer)
returns table (entry_id uuid, replayed boolean)
language sql
as $$
  select * from public.record_habit_tracker_entry_if_absent(
    '00000000-0000-4000-8000-00000000c711', '00000000-0000-4000-8000-00000000c721',
    '00000000-0000-4000-8000-00000000c701', operation_key, repeat('a', 64),
    'daily_summary', '2026-12-31', now(), jsonb_build_object('value', value), value, null, '{}'
  );
$$;

create function pg_temp.habit_entry_state(operation_key text)
returns table (entry jsonb, is_own_version boolean, revision bigint, request_hash text)
language sql
as $$
  select * from public.habit_tracker_entry_operation_state(
    '00000000-0000-4000-8000-00000000c711', '00000000-0000-4000-8000-00000000c721',
    '00000000-0000-4000-8000-00000000c701', operation_key
  );
$$;

select ok(not has_function_privilege('authenticated', 'public.record_habit_tracker_entry_if_absent(uuid,uuid,uuid,text,text,text,date,timestamptz,jsonb,numeric,text,text[])', 'EXECUTE'), 'authenticated cannot call conditional create');
select ok(has_function_privilege('service_role', 'public.record_habit_tracker_entry_if_absent(uuid,uuid,uuid,text,text,text,date,timestamptz,jsonb,numeric,text,text[])', 'EXECUTE'), 'service role can call conditional create');
select ok(not has_function_privilege('anon', 'public.habit_tracker_entry_operation_state(uuid,uuid,uuid,text)', 'EXECUTE'), 'anonymous callers cannot read operation state');
select ok(not has_function_privilege('authenticated', 'public.habit_tracker_entry_operation_state(uuid,uuid,uuid,text)', 'EXECUTE'), 'authenticated callers cannot read operation state directly');
select is((select replayed from pg_temp.habit_entry_write('contract:first', 1)), false, 'empty day accepts a new entry');
select is((select replayed from pg_temp.habit_entry_write('contract:first', 1)), true, 'same key replays on an occupied day');
select throws_ok($$select * from pg_temp.habit_entry_write('contract:later', 2)$$, 'P0410', 'this day already has a habit tracker entry', 'different key cannot overwrite the day');
select is((select count(*) from public.workspace_habit_tracker_entry_receipts where tracker_id = '00000000-0000-4000-8000-00000000c721'), 1::bigint, 'rejected operation rolls back its receipt');
select ok((select is_own_version from pg_temp.habit_entry_state('contract:first')), 'receipt knows its own entry revision');
update public.workspace_habit_tracker_entries set values = '{"value":1}', revision = 99
where tracker_id = '00000000-0000-4000-8000-00000000c721';
select is((select revision from pg_temp.habit_entry_state('contract:first')), 2::bigint, 'every update advances revision, irrespective of the submitted revision');
select is((select is_own_version from pg_temp.habit_entry_state('contract:first')), false, 'same-transaction edit invalidates proof');
delete from public.workspace_habit_tracker_entries where tracker_id = '00000000-0000-4000-8000-00000000c721';
select ok((select entry is null and revision is null and not is_own_version from pg_temp.habit_entry_state('contract:first')), 'foreign-key deletion clears the matching entry and proof');
select * from finish();
rollback;
