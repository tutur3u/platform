begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

select hasnt_column('public', 'workspace_habit_tracker_entries', 'revision', 'entry revision is removed');
select hasnt_column('public', 'workspace_habit_tracker_entry_receipts', 'entry_revision', 'receipt revision is removed');
select ok(to_regprocedure('public.record_habit_tracker_entry_if_absent(uuid,uuid,uuid,text,text,text,date,timestamptz,jsonb,numeric,text,text[])') is null, 'conditional create is removed');
select ok(to_regprocedure('public.habit_tracker_entry_operation_state(uuid,uuid,uuid,text)') is null, 'operation state proof is removed');

insert into auth.users (id) values ('00000000-0000-4000-8000-00000000c801');
insert into public.users (id) values ('00000000-0000-4000-8000-00000000c801') on conflict do nothing;
insert into public.workspaces (id, name, personal, creator_id)
values ('00000000-0000-4000-8000-00000000c811', 'Habit rollback contract', false, '00000000-0000-4000-8000-00000000c801');
insert into public.workspace_habit_trackers (id, ws_id, name)
values ('00000000-0000-4000-8000-00000000c821', '00000000-0000-4000-8000-00000000c811', 'Mood');

select ok((select entry_id is not null and not replayed from public.record_habit_tracker_entry_with_receipt(
  '00000000-0000-4000-8000-00000000c811', '00000000-0000-4000-8000-00000000c821',
  '00000000-0000-4000-8000-00000000c801', 'contract:legacy', repeat('a', 64),
  'event_log', '2026-12-31', now(), '{"value":1}', 1, null, '{}'
)), 'ordinary keyed creation survives rollback');
select * from finish();
rollback;
