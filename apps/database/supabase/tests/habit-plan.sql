begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;

select plan(19);

insert into auth.users(id) values ('00000000-0000-4000-8000-00000000b601');
insert into public.users(id)
values ('00000000-0000-4000-8000-00000000b601')
on conflict do nothing;
insert into public.workspaces(id, name, personal, creator_id)
values (
  '00000000-0000-4000-8000-00000000b611',
  'Habit plan fixture',
  false,
  '00000000-0000-4000-8000-00000000b601'
);
-- In the words of an app that knows none of the new columns.
insert into public.workspace_habit_trackers(id, ws_id, name, created_by)
values (
  '00000000-0000-4000-8000-00000000b621',
  '00000000-0000-4000-8000-00000000b611',
  'Drink water',
  '00000000-0000-4000-8000-00000000b601'
);

create function pg_temp.set_habit(assignment text) returns text
language sql as $$
  select format(
    'update public.workspace_habit_trackers set %s where id = %L',
    assignment,
    '00000000-0000-4000-8000-00000000b621'
  )
$$;

select results_eq(
  $$
    select is_private, rest_days, weekly_days, plan_history
    from public.workspace_habit_trackers
    where id = '00000000-0000-4000-8000-00000000b621'
  $$,
  $$ values (false, '{}'::smallint[], null::smallint, '{}'::jsonb) $$,
  'a habit of an older app is not private and has no plan of its own'
);

select lives_ok(
  pg_temp.set_habit(
    $$is_private = true, rest_days = '{0,6}', weekly_days = 5,
      plan_history = '{"v": 1, "was": [[2557, 4, 65, 5]], "pauses": [[2500, 2510]]}'$$
  ),
  'a full plan is taken'
);
select lives_ok(
  pg_temp.set_habit($$name = 'Drink more water'$$),
  'an edit of the name alone is taken'
);
select results_eq(
  $$
    select is_private, rest_days, weekly_days, plan_history #>> '{was,0,1}'
    from public.workspace_habit_trackers
    where id = '00000000-0000-4000-8000-00000000b621'
  $$,
  $$ values (true, '{0,6}'::smallint[], 5::smallint, '4') $$,
  'an edit of the name alone keeps the mark and the plan'
);
select lives_ok(
  pg_temp.set_habit($$rest_days = '{0,1,2,3,4,5}'$$),
  'six days off are taken'
);

select throws_ok(
  pg_temp.set_habit('is_private = null'), '23502', null,
  'private is yes or no'
);
select throws_ok(
  pg_temp.set_habit($$rest_days = '{7}'$$), '23514', null,
  'a week has no eighth day'
);
select throws_ok(
  pg_temp.set_habit($$rest_days = '{-1}'$$), '23514', null,
  'a day off is not below zero'
);
select throws_ok(
  pg_temp.set_habit($$rest_days = '{null}'$$), '23514', null,
  'a day off is not empty'
);
select throws_ok(
  pg_temp.set_habit($$rest_days = '{{0,1},{2,3}}'$$), '23514', null,
  'days off are one simple list'
);
select throws_ok(
  pg_temp.set_habit($$rest_days = '{0,1,2,3,4,5,6}'$$), '23514', null,
  'not every day is off'
);
select throws_ok(
  pg_temp.set_habit('weekly_days = 0'), '23514', null,
  'a week without a day is refused'
);
select throws_ok(
  pg_temp.set_habit('weekly_days = 8'), '23514', null,
  'more than seven days are refused'
);
select throws_ok(
  pg_temp.set_habit($$plan_history = '[]'$$), '23514', null,
  'the earlier plans are an object'
);
select lives_ok(
  pg_temp.set_habit(
    $$plan_history = jsonb_build_object('was', repeat('x', 8181))$$
  ),
  'earlier plans of exactly 8192 bytes are taken'
);
-- The general limit of this table answers before the check does.
select throws_ok(
  pg_temp.set_habit(
    $$plan_history = jsonb_build_object('was', repeat('x', 8182))$$
  ),
  '22001', null,
  'one byte more is refused'
);

select ok(
  not has_table_privilege(
    'authenticated', 'public.workspace_habit_trackers',
    'select, insert, update, delete'
  )
  and not has_table_privilege(
    'anon', 'public.workspace_habit_trackers', 'select, insert, update, delete'
  )
  and not has_any_column_privilege(
    'authenticated', 'public.workspace_habit_trackers', 'select, insert, update'
  )
  and not has_any_column_privilege(
    'anon', 'public.workspace_habit_trackers', 'select, insert, update'
  ),
  'no client reads or writes the new columns directly'
);
select ok(
  has_table_privilege(
    'service_role', 'public.workspace_habit_trackers', 'select'
  )
  and has_column_privilege(
    'service_role', 'public.workspace_habit_trackers', 'plan_history', 'insert'
  )
  and has_column_privilege(
    'service_role', 'public.workspace_habit_trackers', 'plan_history', 'update'
  ),
  'the server reads and writes them'
);
select is(
  (
    select count(*)::integer
    from pg_policies
    where schemaname = 'public'
      and tablename = 'workspace_habit_trackers'
      and permissive = 'PERMISSIVE'
  ),
  0,
  'no rule opens the table to clients'
);

select * from finish();

rollback;
