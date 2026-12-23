-- A class's first and last day are calendar days in the workspace's time zone,
-- Vietnam time by default, whether the web form (local midnight) or Teach and the
-- phone app (00:00 UTC) saved them. Lessons, joining days and months follow the
-- same calendar. Nothing after the last day is billed. Runs in UTC like production,
-- with fixed 2025 dates so the results do not depend on the current date.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local timezone = 'UTC';
select plan(37);

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
create function pg_temp.fixture_id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad((96000 + n)::text, 12, '0'))::uuid
$$;

insert into public.workspaces(id, name, personal, creator_id, timezone)
select pg_temp.fixture_id(n), 'Class day fixture ' || n, false, '00000000-0000-0000-0000-000000000001', zone
from (values
  (1, 'auto'), (2, 'Pacific/Auckland'), (3, 'America/New_York'), (4, 'Not/A_Zone'), (5, 'GMT+7'), (6, ''), (9, 'UTC')
) workspace(n, zone);
insert into private.workspace_wallets(id, ws_id, name)
values (pg_temp.fixture_id(7), pg_temp.fixture_id(1), 'Class day wallet');
insert into public.transaction_categories(id, ws_id, name, is_expense)
values (pg_temp.fixture_id(8), pg_temp.fixture_id(1), 'Tuition', false);

insert into public.workspace_user_groups(id, ws_id, name, starting_date, ending_date)
select pg_temp.fixture_id(n), pg_temp.fixture_id(ws), 'Class ' || n, starts, ends
from (values
  -- Web form in Vietnam: starts 1 July, ends 1 August.
  (11, 1, timestamptz '2025-06-30 17:00+00', timestamptz '2025-07-31 17:00+00'),
  -- Teach and the phone app: the same two days.
  (12, 1, '2025-07-01 00:00+00', '2025-08-01 00:00+00'),
  -- No class dates.
  (13, 1, null, null),
  -- Web form in Vietnam: ends 31 July, so August stays out.
  (14, 1, '2025-06-30 17:00+00', '2025-07-30 17:00+00'),
  -- Web form in Vietnam: ends 1 August, with lessons on until 29 August.
  (15, 1, '2025-06-30 17:00+00', '2025-07-31 17:00+00'),
  -- Web form in Vietnam: ends 15 July.
  (16, 1, '2025-06-30 17:00+00', '2025-07-14 17:00+00'),
  -- Web form in Vietnam: starts 10 July.
  (17, 1, '2025-07-09 17:00+00', '2025-07-31 17:00+00'),
  -- Auckland's 1 July and 1 August start at 12:00 UTC, still the day before in Vietnam.
  (21, 2, '2025-06-30 12:00+00', '2025-07-31 12:00+00'),
  -- New York: 1 July saved as local midnight, and by Teach as 00:00 UTC.
  (31, 3, '2025-07-01 04:00+00', '2025-08-01 04:00+00'),
  (32, 3, '2025-07-01 00:00+00', '2025-08-01 00:00+00'),
  -- Lessons near midnight on the last day: New York and Auckland, 1 July to 1 August.
  (33, 3, '2025-07-01 04:00+00', '2025-08-01 04:00+00'),
  (22, 2, '2025-06-30 12:00+00', '2025-07-31 12:00+00'),
  -- New York without class dates, so billing starts on the day the student joined.
  (34, 3, null, null),
  -- Unknown, ambiguous and empty zone names use Vietnam time.
  (41, 4, '2025-06-30 17:00+00', '2025-07-31 17:00+00'),
  (51, 5, '2025-06-30 17:00+00', '2025-07-31 17:00+00'),
  (61, 6, '2025-06-30 17:00+00', '2025-07-31 17:00+00'),
  -- Filled in from Vietnam while the workspace itself is set to UTC.
  (91, 9, '2025-06-30 17:00+00', '2025-07-31 17:00+00')
) class(n, ws, starts, ends);

-- One student per class (class + 100), plus paid students 201-203 in class 11.
insert into public.workspace_users(id, ws_id, full_name)
select pg_temp.fixture_id(student), pg_temp.fixture_id(ws), 'Student ' || student
from (values (111, 1), (112, 1), (113, 1), (114, 1), (115, 1), (116, 1), (117, 1), (121, 2), (131, 3), (132, 3), (141, 4), (151, 5), (161, 6), (191, 9),
  (201, 1), (202, 1), (203, 1)) student(student, ws);
insert into public.workspace_user_groups_users(user_id, group_id, role, created_at)
select pg_temp.fixture_id(student), pg_temp.fixture_id(case when student > 200 then 11 else student - 100 end),
  'STUDENT', '2025-06-02 00:00+07'
from unnest(array[111, 112, 113, 114, 115, 116, 117, 121, 131, 132, 141, 151, 161, 191, 201, 202, 203]) student;

-- 122 and 133 joined early. 134 joined at 21:00 on 10 July in New York, already
-- 11 July in Vietnam. 122 and 133 have lessons and no marks, 134 the reverse.
insert into public.workspace_users(id, ws_id, full_name) values
  (pg_temp.fixture_id(122), pg_temp.fixture_id(2), 'Student 122'),
  (pg_temp.fixture_id(133), pg_temp.fixture_id(3), 'Student 133'),
  (pg_temp.fixture_id(134), pg_temp.fixture_id(3), 'Student 134');

-- Everyone else is marked present on 30 June, 3 July and 1 August.
insert into public.user_group_attendance(user_id, group_id, date, status)
select member.user_id, member.group_id, day, 'PRESENT'
from public.workspace_user_groups_users member
cross join unnest(array['2025-06-30', '2025-07-03', '2025-08-01']::date[]) day
where member.group_id in (select id from public.workspace_user_groups
  where ws_id in (select pg_temp.fixture_id(n) from generate_series(1, 9) n));
insert into public.user_group_attendance(user_id, group_id, date, status)
select pg_temp.fixture_id(class + 100), pg_temp.fixture_id(class), day, 'PRESENT'
from (values
  (15, date '2025-08-08'), (15, '2025-08-15'), (15, '2025-08-22'), (15, '2025-08-29'),
  (16, '2025-07-15'), (16, '2025-07-16'),
  (17, '2025-07-09'), (17, '2025-07-17')
) extra(class, day);
insert into public.workspace_user_groups_users(user_id, group_id, role, created_at)
select pg_temp.fixture_id(class + 100), pg_temp.fixture_id(class), 'STUDENT', joined
from (values
  (22, timestamptz '2025-06-02 00:00+07'), (33, '2025-06-02 00:00+07'), (34, '2025-07-10 21:00-04')
) member(class, joined);
insert into public.user_group_attendance(user_id, group_id, date, status)
values (pg_temp.fixture_id(134), pg_temp.fixture_id(34), '2025-07-10', 'PRESENT');
insert into private.workspace_user_group_sessions(ws_id, group_id, starts_at, ends_at)
select pg_temp.fixture_id(1), pg_temp.fixture_id(11), starts_at, starts_at + interval '1 hour'
from unnest(array['2025-06-30 18:00+07', '2025-07-03 18:00+07', '2025-08-01 18:00+07']::timestamptz[]) starts_at
union all
select pg_temp.fixture_id(1), pg_temp.fixture_id(15), starts_at, starts_at + interval '1 hour'
from generate_series(timestamptz '2025-08-01 18:00+07', '2025-08-29 18:00+07', '7 days') starts_at;
insert into private.workspace_user_group_sessions(ws_id, group_id, starts_at, ends_at, start_timezone, end_timezone)
select pg_temp.fixture_id(ws), pg_temp.fixture_id(class), starts_at, starts_at + interval '1 hour', zone, zone
from (values
  -- 31 July 22:00 (1 August in Vietnam), 1 August 18:00 (2 August in Vietnam), 2 August.
  (3, 33, timestamptz '2025-07-31 22:00-04', 'America/New_York'),
  (3, 33, '2025-08-01 18:00-04', 'America/New_York'),
  (3, 33, '2025-08-02 00:30-04', 'America/New_York'),
  -- 1 July 00:30 (30 June in Vietnam), 1 August 23:00, 2 August 00:30 (1 August in Vietnam).
  (2, 22, '2025-07-01 00:30+12', 'Pacific/Auckland'),
  (2, 22, '2025-08-01 23:00+12', 'Pacific/Auckland'),
  (2, 22, '2025-08-02 00:30+12', 'Pacific/Auckland')
) lesson(ws, class, starts_at, zone);

-- The invoice form's route test has the same days and expects the same numbers.
-- Class 18 starts on 10 July (web form in Vietnam), class 19 has no dates. Each
-- has a lesson, and every student a mark, on 5, 10, 15, 20 and 25 July.
insert into public.workspace_user_groups(id, ws_id, name, starting_date) values
  (pg_temp.fixture_id(18), pg_temp.fixture_id(1), 'Class 18', '2025-07-09 17:00+00'),
  (pg_temp.fixture_id(19), pg_temp.fixture_id(1), 'Class 19', null);
insert into public.workspace_users(id, ws_id, full_name)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1), 'Student ' || n from unnest(array[118, 119, 204, 205, 206, 207]) n;
insert into public.workspace_user_groups_users(user_id, group_id, role, created_at)
select pg_temp.fixture_id(student), pg_temp.fixture_id(class), 'STUDENT', joined
from (values
  (119, 19, timestamptz '2025-07-20 02:00+00'), (204, 18, '2025-06-01 17:00+00'),
  (118, 18, '2025-07-20 02:00+00'), (205, 18, '2025-07-09 17:30+00'),
  (206, 18, '2025-06-01 17:00+00'), (207, 18, '2025-06-01 17:00+00')
) member(student, class, joined);
insert into public.user_group_attendance(user_id, group_id, date, status)
select member.user_id, member.group_id, date '2025-07-01' + day - 1, 'PRESENT'
from public.workspace_user_groups_users member cross join unnest(array[5, 10, 15, 20, 25]) day
where member.group_id in (pg_temp.fixture_id(18), pg_temp.fixture_id(19));
insert into private.workspace_user_group_sessions(ws_id, group_id, starts_at, ends_at)
select pg_temp.fixture_id(1), pg_temp.fixture_id(class), starts_at, starts_at + interval '1 hour'
from unnest(array[18, 19]) class
cross join unnest(array['2025-07-05 18:00+07', '2025-07-10 18:00+07', '2025-07-15 18:00+07',
  '2025-07-20 18:00+07', '2025-07-25 18:00+07']::timestamptz[]) starts_at;

-- 201 paid August by month, 202 paid up to September with an older invoice,
-- 203 paid June by month although the class starts in July.
insert into public.finance_invoices(id, ws_id, wallet_id, category_id, customer_id, price, paid_amount, completed_at, valid_until, subscription_months)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1), pg_temp.fixture_id(7), pg_temp.fixture_id(8),
  pg_temp.fixture_id(student), 400000, 400000, '2025-06-25 10:00+07', valid_until, months
from (values
  (301, 201, null::timestamptz, array['2025-08-01']::date[]),
  (302, 202, timestamptz '2025-09-01 00:00+00', null),
  (303, 203, null, array['2025-06-01']::date[])
) paid(n, student, valid_until, months);
insert into public.finance_invoice_user_groups(invoice_id, user_group_id)
select pg_temp.fixture_id(n), pg_temp.fixture_id(11) from generate_series(301, 303) n;
-- Older invoices in class 18: 206 paid up to 15 July, 207 up to 1 August, both
-- saved as midnight in Vietnam.
insert into public.finance_invoices(id, ws_id, wallet_id, category_id, customer_id, price, paid_amount, completed_at, valid_until)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1), pg_temp.fixture_id(7), pg_temp.fixture_id(8),
  pg_temp.fixture_id(student), 400000, 400000, '2025-06-25 10:00+07', valid_until
from (values (306, 206, timestamptz '2025-07-14 17:00+00'), (307, 207, '2025-07-31 17:00+00')) paid(n, student, valid_until);
insert into public.finance_invoice_user_groups(invoice_id, user_group_id)
select pg_temp.fixture_id(n), pg_temp.fixture_id(18) from unnest(array[306, 307]) n;

create function pg_temp.saved_state() returns jsonb language sql as $$
  select jsonb_build_object(
    'invoices', (select jsonb_agg(to_jsonb(i) order by i.id) from public.finance_invoices i where i.ws_id = pg_temp.fixture_id(1)),
    'marks', (select jsonb_agg(to_jsonb(a) order by a.id) from public.user_group_attendance a
      where a.user_id in (select pg_temp.fixture_id(n) from generate_series(100, 207) n)),
    'classes', (select jsonb_agg(to_jsonb(g) order by g.id) from public.workspace_user_groups g
      where g.ws_id in (select pg_temp.fixture_id(n) from generate_series(1, 9) n))
  )
$$;
create temporary table saved_before on commit drop as select pg_temp.saved_state() as state;
create temporary table pending on commit drop as
select owed.user_id, owed.month, owed.billable_days
from generate_series(1, 9) n
cross join lateral public.get_pending_invoices_base(pg_temp.fixture_id(n), true) owed;
-- Months owed by a student, as 'month:lessons'.
create function pg_temp.owed(p_student integer) returns text language sql as $$
  select coalesce(string_agg(month || ':' || billable_days, ' ' order by month), 'none')
  from pending where user_id = pg_temp.fixture_id(p_student)
$$;

select is(pg_temp.owed(111), '2025-07:1 2025-08:1', 'Web form dates: bills from the first day to the last, both on the 1st');
select is(pg_temp.owed(112), '2025-07:1 2025-08:1', 'Teach and phone dates mean the same two days');
select is(pg_temp.owed(113), '2025-06:1 2025-07:1 2025-08:1', 'Without class dates, billing starts when the student joined');
select is(pg_temp.owed(114), '2025-07:1', 'A class that ended on 31 July owes nothing for August');
select is(pg_temp.owed(115), '2025-07:1 2025-08:1', 'A class that ends on 1 August owes only that day, not the marks of 8 to 29 August');
select is(pg_temp.owed(116), '2025-07:2', 'A class that ends on 15 July owes 3 and 15 July, not 16 July');
select is(pg_temp.owed(117), '2025-07:1 2025-08:1', 'A class that starts on 10 July does not owe the marks of 3 and 9 July');
select is(pg_temp.owed(191), '2025-06:1 2025-07:1', 'A workspace set to UTC reads the days in UTC, as it asked');
select is(pg_temp.owed(134), '2025-07:1', 'The day a student joined is read in the workspace time zone');
select is(pg_temp.owed(121), '2025-07:1 2025-08:1', 'A workspace with its own time zone uses that zone');
select is(pg_temp.owed(131), '2025-07:1 2025-08:1', 'New York local midnight is read as that day');
select is(pg_temp.owed(132), '2025-07:1 2025-08:1', 'A day saved at 00:00 UTC does not move back a day in New York');
select is(pg_temp.owed(141), '2025-07:1 2025-08:1', 'An unknown time zone falls back to Vietnam time');
select is(pg_temp.owed(151), '2025-07:1 2025-08:1', 'A UTC offset is not a time zone name and falls back to Vietnam time');
select is(pg_temp.owed(161), '2025-07:1 2025-08:1', 'An empty time zone falls back to Vietnam time');

select is(pg_temp.owed(201), '2025-07:1', 'A last month already paid by month is not billed again');
select is(pg_temp.owed(202), 'none', 'Months before an older invoice''s paid-until date are not billed again');
select is(pg_temp.owed(203), '2025-07:1 2025-08:1', 'A paid month before the class starts changes nothing for the other months');

create temporary table by_lessons on commit drop as
select user_id, month, billable_days
from generate_series(1, 3) n
cross join lateral public.get_pending_invoices_base_guarded(pg_temp.fixture_id(n), false);
create function pg_temp.owed_by_lessons(p_student integer) returns text language sql as $$
  select coalesce(string_agg(month || ':' || billable_days, ' ' order by month), 'none')
  from by_lessons where user_id = pg_temp.fixture_id(p_student)
$$;
select is(pg_temp.owed_by_lessons(111), '2025-07:1 2025-08:1', 'Billing by scheduled lessons uses the same class days');
select is(pg_temp.owed_by_lessons(115), '2025-08:1', 'Billing by scheduled lessons stops on the last day too');
select is(pg_temp.owed_by_lessons(133), '2025-07:1 2025-08:1', 'New York: a lesson at 18:00 on the last day is billed, one after midnight is not');
select is(pg_temp.owed_by_lessons(122), '2025-07:1 2025-08:1', 'Auckland: the first and last day hold lessons that Vietnam dates a day earlier');
select is(array[pg_temp.owed(n), pg_temp.owed_by_lessons(n)], array[expected, expected], 'By marks and by lessons: ' || what)
from (values
  (119, '2025-07:2', 'joined mid-month'),
  (204, '2025-07:4', 'class started mid-month'),
  (118, '2025-07:2', 'both, the later one counts'),
  (205, '2025-07:4', 'joined on the first day'),
  (206, '2025-07:3', 'an older invoice paid the days before 15 July, not 15 July itself'),
  (207, 'none', 'an older invoice paid all of July')
) form(n, expected, what);
select is(pg_temp.owed_by_lessons(134), 'none', 'A class without lessons owes nothing by scheduled lessons');
select is(
  (select array_agg(day order by day) from (
    select distinct unnest(sessions) as day
    from public.get_pending_invoices_base_guarded(pg_temp.fixture_id(3), false)
    where user_id = pg_temp.fixture_id(133)) listed),
  array['2025-07-31', '2025-08-01', '2025-08-02']::date[],
  'The lesson dates sent to the Pending tab are New York dates');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000096999"}', true);
select throws_ok(
  $$ select * from public.get_pending_invoices_base_guarded(pg_temp.fixture_id(1), true) $$,
  'P0001', null, 'Someone without permission is refused before anything is read');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select is(pg_temp.saved_state(), (select state from saved_before), 'No stored invoice, saved mark or class date changes');
select is((select provolatile::text from pg_proc where oid = 'public.get_pending_invoices_base_guarded(uuid, boolean)'::regprocedure), 's',
  'The function is declared read-only');
select ok(not has_function_privilege('anon', 'public.get_pending_invoices_base_guarded(uuid, boolean)', 'execute'),
  'Anonymous visitors cannot call it');
select ok(not has_function_privilege('authenticated', 'public.get_pending_invoices_base_guarded(uuid, boolean)', 'execute'),
  'Signed-in people cannot call it');
select ok(not has_function_privilege('service_role', 'public.get_pending_invoices_base_guarded(uuid, boolean)', 'execute'),
  'The server cannot call it directly');
select ok(has_function_privilege('service_role', 'public.get_pending_invoices_base(uuid, boolean)', 'execute'),
  'The server calls get_pending_invoices_base');

select * from finish();
rollback;
