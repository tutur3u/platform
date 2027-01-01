begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;

select plan(21);

select ok(
  (
    select relrowsecurity
    from pg_class
    where oid = 'public.workspace_habit_trackers'::regclass
  ),
  'workspace_habit_trackers has RLS enabled'
);

select ok(
  (
    select relrowsecurity
    from pg_class
    where oid = 'public.workspace_habit_tracker_entries'::regclass
  ),
  'workspace_habit_tracker_entries has RLS enabled'
);

select ok(
  (
    select relrowsecurity
    from pg_class
    where oid = 'public.workspace_habit_tracker_streak_actions'::regclass
  ),
  'workspace_habit_tracker_streak_actions has RLS enabled'
);

select ok(
  not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'workspace_habit_trackers',
        'workspace_habit_tracker_entries',
        'workspace_habit_tracker_streak_actions'
      )
      and permissive = 'PERMISSIVE'
      and roles && array['public'::name, 'anon'::name, 'authenticated'::name]
  ),
  'habit tracker tables have no permissive client-facing policies'
);

select ok(
  not has_table_privilege(
    'authenticated',
    'public.workspace_habit_trackers',
    'select, insert, update, delete'
  )
  and not has_table_privilege(
    'authenticated',
    'public.workspace_habit_tracker_entries',
    'select, insert, update, delete'
  )
  and not has_table_privilege(
    'authenticated',
    'public.workspace_habit_tracker_streak_actions',
    'select, insert, update, delete'
  ),
  'authenticated role has no direct habit tracker table privileges'
);

select ok(
  not has_table_privilege(
    'anon',
    'public.workspace_habit_trackers',
    'select, insert, update, delete'
  )
  and not has_table_privilege(
    'anon',
    'public.workspace_habit_tracker_entries',
    'select, insert, update, delete'
  )
  and not has_table_privilege(
    'anon',
    'public.workspace_habit_tracker_streak_actions',
    'select, insert, update, delete'
  ),
  'anon role has no direct habit tracker table privileges'
);

select ok(
  has_table_privilege('service_role', 'public.workspace_habit_trackers', 'select')
  and has_table_privilege('service_role', 'public.workspace_habit_trackers', 'insert')
  and has_table_privilege('service_role', 'public.workspace_habit_trackers', 'update')
  and has_table_privilege('service_role', 'public.workspace_habit_trackers', 'delete')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_entries', 'select')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_entries', 'insert')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_entries', 'update')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_entries', 'delete')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_streak_actions', 'select')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_streak_actions', 'insert')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_streak_actions', 'update')
  and has_table_privilege('service_role', 'public.workspace_habit_tracker_streak_actions', 'delete'),
  'the server reads and writes the habit tracker tables'
);

-- The same answer for a full member, a guest and somebody from outside: the
-- database refuses before it looks at any row.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok('select 1 from public.workspace_habit_trackers', '42501', null, 'a full member reads workspace_habit_trackers through the server only');
select throws_ok('select 1 from public.workspace_habit_tracker_entries', '42501', null, 'a full member reads workspace_habit_tracker_entries through the server only');
select throws_ok('select 1 from public.workspace_habit_tracker_streak_actions', '42501', null, 'a full member reads workspace_habit_tracker_streak_actions through the server only');
select throws_ok(
  $$select * from public.get_workspace_habit_tracker_latest_stats('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'a full member reads the statistics through the server only');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select throws_ok('select 1 from public.workspace_habit_trackers', '42501', null, 'a guest reads workspace_habit_trackers through the server only');
select throws_ok('select 1 from public.workspace_habit_tracker_entries', '42501', null, 'a guest reads workspace_habit_tracker_entries through the server only');
select throws_ok('select 1 from public.workspace_habit_tracker_streak_actions', '42501', null, 'a guest reads workspace_habit_tracker_streak_actions through the server only');
select throws_ok(
  $$select * from public.get_workspace_habit_tracker_latest_stats('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'a guest reads the statistics through the server only');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok('select 1 from public.workspace_habit_trackers', '42501', null, 'somebody from outside reads workspace_habit_trackers through the server only');
select throws_ok('select 1 from public.workspace_habit_tracker_entries', '42501', null, 'somebody from outside reads workspace_habit_tracker_entries through the server only');
select throws_ok('select 1 from public.workspace_habit_tracker_streak_actions', '42501', null, 'somebody from outside reads workspace_habit_tracker_streak_actions through the server only');
select throws_ok(
  $$select * from public.get_workspace_habit_tracker_latest_stats('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'somebody from outside reads the statistics through the server only');
reset role;

set local role service_role;
select lives_ok('select 1 from public.workspace_habit_trackers', 'the server reads habits');
select lives_ok(
  $$select * from public.get_workspace_habit_tracker_latest_stats('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001')$$,
  'the server reads the statistics');
reset role;

select * from finish();

rollback;
