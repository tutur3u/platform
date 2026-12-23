-- One lesson is billed once: a mark without a lesson counts when the student has
-- no lesson mark in that class that day, or the class still has a scheduled
-- lesson that day without a mark for them. Paid months, saved marks and stored
-- invoices stay as they are. Fixed 2025 dates and a closed class keep
-- the results independent of the current date.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local timezone = 'UTC';
select plan(25);

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
create function pg_temp.fixture_id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad((97000 + n)::text, 12, '0'))::uuid
$$;

insert into public.workspaces(id, name, personal, creator_id)
values (pg_temp.fixture_id(1), 'Lesson mark fixture', false, '00000000-0000-0000-0000-000000000001');
insert into public.workspace_configs(id, ws_id, value)
values ('INVOICE_USE_ATTENDANCE_BASED_CALCULATION', pg_temp.fixture_id(1), 'true');
insert into private.workspace_wallets(id, ws_id, name)
values (pg_temp.fixture_id(2), pg_temp.fixture_id(1), 'Lesson mark wallet');
insert into public.transaction_categories(id, ws_id, name, is_expense)
values (pg_temp.fixture_id(3), pg_temp.fixture_id(1), 'Tuition', false);
insert into public.workspace_user_groups(id, ws_id, name, starting_date, ending_date) values
  (pg_temp.fixture_id(5), pg_temp.fixture_id(1), 'Class one', '2025-06-02', '2025-07-20'),
  (pg_temp.fixture_id(6), pg_temp.fixture_id(1), 'Class two', '2025-06-02', '2025-07-20');

-- Class one: 10 June, 12 June (two lessons), 17 June (one more was cancelled),
-- 19 June just before midnight and 20 June just after it, 24 June (three
-- lessons) and 10 July. Class two: 10 June.
insert into private.workspace_user_group_sessions(id, ws_id, group_id, starts_at, ends_at, status)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1), pg_temp.fixture_id(grp), starts_at, starts_at + interval '1 hour',
  case when n = 17 then 'cancelled' else 'scheduled' end
from (values
  (11, 5, timestamptz '2025-06-10 18:00+07'),
  (12, 5, timestamptz '2025-06-12 09:00+07'),
  (13, 5, timestamptz '2025-06-12 18:00+07'),
  (14, 5, timestamptz '2025-07-10 18:00+07'),
  (15, 6, timestamptz '2025-06-10 18:00+07'),
  (16, 5, timestamptz '2025-06-17 09:00+07'),
  (17, 5, timestamptz '2025-06-17 18:00+07'),
  (18, 5, timestamptz '2025-06-19 23:30+07'),
  (19, 5, timestamptz '2025-06-20 00:30+07'),
  (20, 5, timestamptz '2025-06-24 09:00+07'),
  (21, 5, timestamptz '2025-06-24 14:00+07'),
  (22, 5, timestamptz '2025-06-24 18:00+07')
) lesson(n, grp, starts_at);

insert into public.workspace_users(id, ws_id, full_name)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1), 'Student ' || n from generate_series(101, 118) n;
insert into public.workspace_user_groups_users(user_id, group_id, role, created_at)
select pg_temp.fixture_id(n), pg_temp.fixture_id(5), 'STUDENT',
  case when n = 117 then timestamptz '2025-07-15 09:00+07' else timestamptz '2025-06-02 00:00+07' end
from generate_series(101, 118) n;
insert into public.workspace_user_groups_users(user_id, group_id, role, created_at)
values (pg_temp.fixture_id(105), pg_temp.fixture_id(6), 'STUDENT', '2025-06-02 00:00+07');

insert into public.user_group_attendance(user_id, group_id, date, session_id, status)
select pg_temp.fixture_id(student), pg_temp.fixture_id(grp), day,
  case when lesson is null then null else pg_temp.fixture_id(lesson) end, status
from (values
  -- 101 present on the lesson and again without one.
  (101, 5, date '2025-06-10', 11, 'PRESENT'), (101, 5, '2025-06-10', null, 'PRESENT'),
  -- 102 absent on the lesson, present without one.
  (102, 5, '2025-06-10', 11, 'ABSENT'), (102, 5, '2025-06-10', null, 'PRESENT'),
  -- 103 marked only without a lesson.
  (103, 5, '2025-06-10', null, 'PRESENT'),
  -- 104 attended both lessons of one day, plus a mark without a lesson.
  (104, 5, '2025-06-12', 12, 'PRESENT'), (104, 5, '2025-06-12', 13, 'LATE'), (104, 5, '2025-06-12', null, 'PRESENT'),
  -- 105 lesson mark in class one, mark without a lesson in class two.
  (105, 5, '2025-06-10', 11, 'PRESENT'), (105, 6, '2025-06-10', null, 'PRESENT'),
  -- 106 the two marks are on different days.
  (106, 5, '2025-06-10', 11, 'PRESENT'), (106, 5, '2025-06-11', null, 'PRESENT'),
  -- 107 late on the lesson, absent without one.
  (107, 5, '2025-06-10', 11, 'LATE'), (107, 5, '2025-06-10', null, 'ABSENT'),
  -- 108 paid June by month; June and July both have double marks.
  (108, 5, '2025-06-10', 11, 'PRESENT'), (108, 5, '2025-06-10', null, 'PRESENT'),
  (108, 5, '2025-07-10', 14, 'PRESENT'), (108, 5, '2025-07-10', null, 'PRESENT'),
  -- 109 paid up to 1 July with an older invoice; same marks.
  (109, 5, '2025-06-10', 11, 'PRESENT'), (109, 5, '2025-06-10', null, 'PRESENT'),
  (109, 5, '2025-07-10', 14, 'PRESENT'), (109, 5, '2025-07-10', null, 'PRESENT'),
  -- 110 paid June for two lessons although the lesson was marked absent.
  (110, 5, '2025-06-10', 11, 'ABSENT'), (110, 5, '2025-06-10', null, 'PRESENT'),
  -- 112 one lesson marked, the day's other lesson attended without naming it.
  (112, 5, '2025-06-12', 12, 'PRESENT'), (112, 5, '2025-06-12', null, 'PRESENT'),
  -- 113 absent from one lesson, present at the day's other lesson.
  (113, 5, '2025-06-12', 12, 'ABSENT'), (113, 5, '2025-06-12', null, 'PRESENT'),
  -- 114 the day's other lesson was cancelled.
  (114, 5, '2025-06-17', 16, 'PRESENT'), (114, 5, '2025-06-17', null, 'PRESENT'),
  -- 115 the next lesson starts after midnight, on another day.
  (115, 5, '2025-06-19', 18, 'PRESENT'), (115, 5, '2025-06-19', null, 'PRESENT'),
  -- 116 two of the day's three lessons have no mark of their own.
  (116, 5, '2025-06-24', 20, 'PRESENT'), (116, 5, '2025-06-24', null, 'LATE'),
  -- 117 joined on 15 July; the first mark is from before that.
  (117, 5, '2025-07-10', null, 'PRESENT'), (117, 5, '2025-07-17', null, 'PRESENT'),
  -- 118 absent from the day's other lesson.
  (118, 5, '2025-06-12', 12, 'PRESENT'), (118, 5, '2025-06-12', null, 'ABSENT')
  -- 111 has no marks at all.
) mark(student, grp, day, lesson, status);

insert into public.finance_invoices(id, ws_id, wallet_id, category_id, customer_id, price, paid_amount, completed_at, valid_until, subscription_months)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1), pg_temp.fixture_id(2), pg_temp.fixture_id(3),
  pg_temp.fixture_id(student), 400000, 400000, '2025-06-25 10:00+07', valid_until, months
from (values
  (201, 108, null::timestamptz, array['2025-06-01']::date[]),
  (202, 109, timestamptz '2025-07-01 00:00+00', null),
  (203, 110, null, array['2025-06-01']::date[])
) paid(n, student, valid_until, months);
insert into public.finance_invoice_user_groups(invoice_id, user_group_id)
select pg_temp.fixture_id(n), pg_temp.fixture_id(5) from generate_series(201, 203) n;

create function pg_temp.saved_state() returns jsonb language sql as $$
  select jsonb_build_object(
    'invoices', (select jsonb_agg(to_jsonb(i) order by i.id) from public.finance_invoices i where i.ws_id = pg_temp.fixture_id(1)),
    'classes', (select jsonb_agg(to_jsonb(g) order by g.invoice_id) from public.finance_invoice_user_groups g
      where g.invoice_id in (select id from public.finance_invoices where ws_id = pg_temp.fixture_id(1))),
    'marks', (select jsonb_agg(to_jsonb(a) order by a.id) from public.user_group_attendance a
      where a.group_id in (pg_temp.fixture_id(5), pg_temp.fixture_id(6)))
  )
$$;
create temporary table saved_before on commit drop as select pg_temp.saved_state() as state;
create temporary table pending on commit drop as
select user_id, group_id, month, attendance_days, billable_days
from public.get_pending_invoices_base(pg_temp.fixture_id(1), true);
create function pg_temp.days(p_student integer, p_month text default '2025-06', p_group integer default 5)
returns integer language sql as $$
  select billable_days from pending
  where user_id = pg_temp.fixture_id(p_student) and group_id = pg_temp.fixture_id(p_group) and month = p_month
$$;

select is(pg_temp.days(101), 1, 'A lesson marked twice is billed once');
select is(pg_temp.days(102), null, 'A lesson marked absent is not billed because of a second mark without a lesson');
select is(pg_temp.days(103), 1, 'A mark without a lesson still counts when it is the only mark of the day');
select is(pg_temp.days(104), 2, 'Two marked lessons on one day are billed as two, and the extra mark is ignored');
select is(pg_temp.days(105), 1, 'A lesson mark counts in its own class');
select is(pg_temp.days(105, '2025-06', 6), 1, 'A lesson mark in one class does not hide a mark in another class');
select is(pg_temp.days(106), 2, 'A lesson mark does not hide a mark on another day');
select is(pg_temp.days(107), 1, 'A late lesson is billed whatever the mark without a lesson says');
select is(pg_temp.days(112), 2, 'A second lesson attended the same day is billed although its mark names no lesson');
select is(pg_temp.days(113), 1, 'Absent from one lesson and present at the other is billed once');
select is(pg_temp.days(114), 1, 'A cancelled lesson does not make room for a second mark');
select is(pg_temp.days(115), 1, 'A lesson after midnight belongs to the next day');
select is(pg_temp.days(116), 2, 'A mark without a lesson counts once, however many lessons have no mark');
select is(pg_temp.days(117, '2025-07'), 1, 'Marks from before the student joined are not billed');
select is(pg_temp.days(118), 1, 'An absent mark without a lesson adds nothing');
select throws_ok(
  $$ insert into public.user_group_attendance(user_id, group_id, date, status)
     values (pg_temp.fixture_id(116), pg_temp.fixture_id(5), '2025-06-24', 'PRESENT') $$,
  '23505', null, 'A day cannot hold two marks without a lesson');
select is((select attendance_days from pending where user_id = pg_temp.fixture_id(101) and month = '2025-06'), 1,
  'The attendance shown beside the amount matches the billed lessons');

select is(pg_temp.days(108), null, 'A month paid by month stays paid');
select is(pg_temp.days(108, '2025-07'), 1, 'Only the month not yet invoiced follows the rule');
select is(pg_temp.days(109), null, 'A month before an older invoice''s paid-until date stays paid');
select is(pg_temp.days(109, '2025-07'), 1, 'The first unpaid month after an older invoice follows the rule');
select is(pg_temp.days(110), null, 'A paid month is not reopened when its lesson was marked absent');
select ok(not exists(select 1 from pending where user_id = pg_temp.fixture_id(111)), 'A student without marks owes nothing');

select is(pg_temp.saved_state(), (select state from saved_before), 'No stored invoice or saved mark changes');
select is((select provolatile::text from pg_proc where oid = 'public.get_pending_invoices_base_guarded(uuid, boolean)'::regprocedure), 's',
  'The function is declared read-only');

select * from finish();
rollback;
