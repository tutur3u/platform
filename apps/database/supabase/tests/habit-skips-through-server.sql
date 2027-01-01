begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

select ok(
  (select relrowsecurity from pg_class
    where oid = 'public.habit_skipped_occurrences'::regclass),
  'row rules are on');
select is(
  (select count(*)::integer from pg_policies
    where schemaname = 'public' and tablename = 'habit_skipped_occurrences'
      and permissive = 'PERMISSIVE'),
  0, 'no rule admits a client');
select ok(
  not has_table_privilege('authenticated', 'public.habit_skipped_occurrences',
    'select, insert, update, delete, truncate')
  and not has_table_privilege('anon', 'public.habit_skipped_occurrences',
    'select, insert, update, delete, truncate'),
  'clients have no right on the table');

insert into auth.users(id) values
  ('00000000-0000-4000-8000-00000000b701'),
  ('00000000-0000-4000-8000-00000000b702'),
  ('00000000-0000-4000-8000-00000000b703');
insert into public.users(id) values
  ('00000000-0000-4000-8000-00000000b701'),
  ('00000000-0000-4000-8000-00000000b702'),
  ('00000000-0000-4000-8000-00000000b703')
on conflict do nothing;
insert into public.workspaces(id, name, personal, creator_id) values
  ('00000000-0000-4000-8000-00000000b711', 'Habit skip fixture', false,
    '00000000-0000-4000-8000-00000000b701');
insert into public.workspace_members(ws_id, user_id, type) values
  ('00000000-0000-4000-8000-00000000b711',
    '00000000-0000-4000-8000-00000000b701', 'MEMBER'),
  ('00000000-0000-4000-8000-00000000b711',
    '00000000-0000-4000-8000-00000000b702', 'GUEST')
on conflict do nothing;
insert into public.workspace_habits(id, ws_id, name) values
  ('00000000-0000-4000-8000-00000000b721',
    '00000000-0000-4000-8000-00000000b711', 'Synthetic');

-- The server skips a day, undoes it and skips it again.
set local role service_role;
select lives_ok($$
  insert into public.habit_skipped_occurrences(ws_id, habit_id, occurrence_date)
  values ('00000000-0000-4000-8000-00000000b711',
    '00000000-0000-4000-8000-00000000b721', '2027-01-04')
$$, 'the server skips a day');
select lives_ok($$
  update public.habit_skipped_occurrences set revoked_at = now()
  where habit_id = '00000000-0000-4000-8000-00000000b721'
$$, 'the server undoes the skip');
select is(
  (select count(*)::integer from public.habit_skipped_occurrences
    where habit_id = '00000000-0000-4000-8000-00000000b721'
      and revoked_at is null),
  0, 'the day counts again');
select lives_ok($$
  insert into public.habit_skipped_occurrences(
    ws_id, habit_id, occurrence_date, revoked_at)
  values ('00000000-0000-4000-8000-00000000b711',
    '00000000-0000-4000-8000-00000000b721', '2027-01-04', null)
  on conflict (ws_id, habit_id, occurrence_date)
  do update set revoked_at = excluded.revoked_at
$$, 'the server skips the same day again');
select is(
  (select count(*)::integer from public.habit_skipped_occurrences
    where habit_id = '00000000-0000-4000-8000-00000000b721'
      and revoked_at is null),
  1, 'one active skip is left');
reset role;

-- A member, a guest and a person outside the workspace.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-00000000b701","role":"authenticated"}', true);
select throws_ok('select id from public.habit_skipped_occurrences',
  '42501', 'permission denied for table habit_skipped_occurrences',
  'a member does not read skips directly');
select throws_ok('delete from public.habit_skipped_occurrences',
  '42501', 'permission denied for table habit_skipped_occurrences',
  'a member does not delete skips directly');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-00000000b702","role":"authenticated"}', true);
select throws_ok('select id from public.habit_skipped_occurrences',
  '42501', 'permission denied for table habit_skipped_occurrences',
  'a guest does not read skips directly');
select throws_ok($$
  insert into public.habit_skipped_occurrences(ws_id, habit_id, occurrence_date)
  values ('00000000-0000-4000-8000-00000000b711',
    '00000000-0000-4000-8000-00000000b721', '2027-01-05')
$$, '42501', 'permission denied for table habit_skipped_occurrences',
  'a guest does not skip a day directly');
select throws_ok(
  'update public.habit_skipped_occurrences set revoked_at = now()',
  '42501', 'permission denied for table habit_skipped_occurrences',
  'a guest does not undo a skip directly');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-00000000b703","role":"authenticated"}', true);
select throws_ok('select id from public.habit_skipped_occurrences',
  '42501', 'permission denied for table habit_skipped_occurrences',
  'a person outside does not read skips');
reset role;
set local role anon;
select throws_ok('select id from public.habit_skipped_occurrences',
  '42501', 'permission denied for table habit_skipped_occurrences',
  'a signed-out client does not read skips');
reset role;

select * from finish();
rollback;
