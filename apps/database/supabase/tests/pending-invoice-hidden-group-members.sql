begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local timezone = 'Asia/Ho_Chi_Minh';
select plan(22);

create function pg_temp.fixture_id(n integer) returns uuid
language sql immutable as $$
  select ('c1990000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- Workspace 10 switches the rule on and off. Workspace 11 has the same shape
-- and is never switched on.
insert into auth.users (id) values (pg_temp.fixture_id(1));
insert into public.workspaces (id, name, creator_id, personal)
select pg_temp.fixture_id(n), 'Hidden members ' || n, pg_temp.fixture_id(1), false
from generate_series(10, 11) as n;

insert into public.workspace_users (id, ws_id, full_name)
select pg_temp.fixture_id(n), pg_temp.fixture_id(10), 'Contact ' || n
from generate_series(20, 26) as n;
insert into public.workspace_users (id, ws_id, full_name)
values (pg_temp.fixture_id(120), pg_temp.fixture_id(11), 'Other contact');

-- 30 payable, 31 plain guest, 32 published guest course, 33 guest course with a
-- lesson, 34 guest course with a test, 35 ordinary group, 36 not selected.
insert into public.workspace_user_groups
  (id, ws_id, name, starting_date, ending_date, is_guest, is_course_published)
select pg_temp.fixture_id(n), pg_temp.fixture_id(10), 'Group ' || n, '2025-11-01', '2025-11-30',
  n between 31 and 34 or n = 36, n = 32
from generate_series(30, 36) as n;
insert into public.workspace_user_groups
  (id, ws_id, name, starting_date, ending_date, is_guest, is_course_published)
values
  (pg_temp.fixture_id(130), pg_temp.fixture_id(11), 'Other payable', '2025-11-01', '2025-11-30', false, false),
  (pg_temp.fixture_id(131), pg_temp.fixture_id(11), 'Other guest', '2025-11-01', '2025-11-30', true, false);

insert into public.workspace_course_module_groups (id, group_id, title, sort_key)
values (pg_temp.fixture_id(40), pg_temp.fixture_id(33), 'Guest lessons', 1);
insert into public.workspace_course_modules (id, group_id, module_group_id, name, sort_key)
values (pg_temp.fixture_id(41), pg_temp.fixture_id(33), pg_temp.fixture_id(40), 'Guest lesson', 1);
insert into public.course_tests (id, course_id, name)
values (pg_temp.fixture_id(42), pg_temp.fixture_id(34), 'Guest test');

insert into private.workspace_user_group_sessions (ws_id, group_id, starts_at, ends_at)
values
  (pg_temp.fixture_id(10), pg_temp.fixture_id(30), '2025-11-15 10:00+07', '2025-11-15 11:00+07'),
  (pg_temp.fixture_id(11), pg_temp.fixture_id(130), '2025-11-15 10:00+07', '2025-11-15 11:00+07');

-- Everyone studies in the payable class. Contacts 21-26 also belong to group
-- 31-36 of the same index; contact 20 belongs to nothing else.
insert into public.workspace_user_groups_users (user_id, group_id, role, created_at)
select pg_temp.fixture_id(n), pg_temp.fixture_id(30), 'STUDENT', '2025-11-01 00:00+07'
from generate_series(20, 26) as n;
insert into public.workspace_user_groups_users (user_id, group_id, role, created_at)
select pg_temp.fixture_id(n), pg_temp.fixture_id(n + 10), null, '2025-11-01 00:00+07'
from generate_series(21, 26) as n;
insert into public.workspace_user_groups_users (user_id, group_id, role, created_at) values
  (pg_temp.fixture_id(120), pg_temp.fixture_id(130), 'STUDENT', '2025-11-01 00:00+07'),
  (pg_temp.fixture_id(120), pg_temp.fixture_id(131), null, '2025-11-01 00:00+07');

insert into public.workspace_configs (id, ws_id, value) values
  ('INVOICE_USE_ATTENDANCE_BASED_CALCULATION', pg_temp.fixture_id(10), 'false'),
  ('INVOICE_USE_ATTENDANCE_BASED_CALCULATION', pg_temp.fixture_id(11), 'false'),
  ('INVOICE_BLOCKED_GROUP_IDS_FOR_PENDING', pg_temp.fixture_id(10), (
    select string_agg(pg_temp.fixture_id(n)::text, ',') from generate_series(31, 35) as n
  )),
  ('INVOICE_BLOCKED_GROUP_IDS_FOR_PENDING', pg_temp.fixture_id(11),
    pg_temp.fixture_id(131)::text || ',' || pg_temp.fixture_id(31)::text);

create function pg_temp.listed(p_ws integer) returns setof integer
language sql as $$
  select right(user_id::text, 12)::integer
  from public.get_pending_invoices(pg_temp.fixture_id(p_ws)) order by 1
$$;
create function pg_temp.grouped(p_ws integer) returns setof integer
language sql as $$
  select right(user_id::text, 12)::integer
  from public.get_pending_invoices_grouped_by_user(pg_temp.fixture_id(p_ws)) order by 1
$$;

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select results_eq(
  $$select pg_temp.listed(10)$$, 'values (20), (21), (22), (23), (24), (25), (26)',
  'Off: the class list keeps every member of an excluded group'
);
select results_eq(
  $$select pg_temp.grouped(10)$$, 'values (20), (21), (22), (23), (24), (25), (26)',
  'Off: the grouped list keeps every member of an excluded group'
);
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10)), 7::bigint, 'Off: class count');
select is(public.get_pending_invoices_grouped_by_user_count(pg_temp.fixture_id(10)), 7::bigint,
  'Off: grouped count');

reset role;
insert into public.workspace_configs (id, ws_id, value)
values ('INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING', pg_temp.fixture_id(10), 'false');
set local role service_role;
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10)), 7::bigint,
  'An explicit false matches the default');
reset role;
update public.workspace_configs set value = 'unexpected'
where ws_id = pg_temp.fixture_id(10) and id = 'INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING';
set local role service_role;
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10)), 7::bigint,
  'An unrecognized value stays off');

reset role;
update public.workspace_configs set value = 'true'
where ws_id = pg_temp.fixture_id(10) and id = 'INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING';
set local role service_role;

select results_eq(
  $$select pg_temp.listed(10)$$, 'values (20), (22), (23), (24), (26)',
  'On: the class list hides guests and ordinary excluded-group members only'
);
select results_eq(
  $$select pg_temp.grouped(10)$$, 'values (20), (22), (23), (24), (26)',
  'On: the grouped list hides the same members'
);
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10)), 5::bigint, 'On: class count agrees');
select is(public.get_pending_invoices_grouped_by_user_count(pg_temp.fixture_id(10)), 5::bigint,
  'On: grouped count agrees');
select is_empty(
  $$select * from public.get_pending_invoices(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(21)])$$,
  'On: a guest with a class enrollment is hidden'
);
select is(
  public.get_pending_invoices_count(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(25)]), 0::bigint,
  'On: a member of an ordinary excluded group is hidden'
);
select is(
  public.get_pending_invoices_count(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(22)]), 1::bigint,
  'On: a student in a published guest course stays billable'
);
select is(
  public.get_pending_invoices_count(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(23)]), 1::bigint,
  'On: a student in a guest course with a lesson stays billable'
);
select is(
  public.get_pending_invoices_count(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(24)]), 1::bigint,
  'On: a student in a guest course with a test stays billable'
);
select is(
  public.get_pending_invoices_count(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(26)]), 1::bigint,
  'On: a guest group that is not excluded hides nobody'
);

select results_eq(
  $$select pg_temp.listed(11)$$, 'values (120)',
  'Another workspace with the same setup is unchanged'
);
select is(public.get_pending_invoices_grouped_by_user_count(pg_temp.fixture_id(11)), 1::bigint,
  'Another workspace keeps its grouped count');

reset role;
select is(
  private.pending_invoice_member_hidden_group_ids(
    pg_temp.fixture_id(10), array[pg_temp.fixture_id(131), pg_temp.fixture_id(31)]
  ),
  array[pg_temp.fixture_id(31)],
  'A group from another workspace never hides members'
);
insert into public.workspace_configs (id, ws_id, value)
values ('INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING', pg_temp.fixture_id(11), 'true');
set local role service_role;
select is_empty($$select pg_temp.listed(11)$$, 'Each workspace switches the rule on for itself');

reset role;
select ok(
  not has_function_privilege('anon', 'private.pending_invoice_member_hidden_group_ids(uuid,uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'private.pending_invoice_member_hidden_group_ids(uuid,uuid[])', 'execute')
  and not has_function_privilege('service_role', 'private.pending_invoice_member_hidden_group_ids(uuid,uuid[])', 'execute'),
  'Only the owning pending RPCs can call the helper'
);
select ok(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=pg_catalog, pg_temp'])
    from pg_catalog.pg_proc as p join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'get_pending_invoices', 'get_pending_invoices_count',
      'get_pending_invoices_grouped_by_user', 'get_pending_invoices_grouped_by_user_count')),
  'The pending RPCs keep their definer search paths'
);

select * from finish();
rollback;
