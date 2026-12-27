begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local timezone = 'Asia/Ho_Chi_Minh';
select plan(13);

create function pg_temp.fixture_id(n integer) returns uuid
language sql immutable as $$
  select ('c1991000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into auth.users (id) values (pg_temp.fixture_id(1));
insert into public.workspaces (id, name, creator_id, personal)
values (pg_temp.fixture_id(10), 'Archived guests', pg_temp.fixture_id(1), false);
insert into public.workspace_users (id, ws_id, full_name)
select pg_temp.fixture_id(n), pg_temp.fixture_id(10), 'Contact ' || n
from generate_series(20, 23) as n;

-- 30 and 31 are payable classes. 32-34 are archived guest groups: 32 is plain,
-- 33 is a published course and 34 has a lesson.
insert into public.workspace_user_groups
  (id, ws_id, name, starting_date, ending_date, is_guest, is_course_published, archived)
select pg_temp.fixture_id(n), pg_temp.fixture_id(10), 'Group ' || n, '2025-11-01', '2025-11-30',
  n >= 32, n = 33, n >= 32
from generate_series(30, 34) as n;
insert into public.workspace_course_module_groups (id, group_id, title, sort_key)
values (pg_temp.fixture_id(40), pg_temp.fixture_id(34), 'Guest lessons', 1);
insert into public.workspace_course_modules (id, group_id, module_group_id, name, sort_key)
values (pg_temp.fixture_id(41), pg_temp.fixture_id(34), pg_temp.fixture_id(40), 'Guest lesson', 1);
insert into private.workspace_user_group_sessions (ws_id, group_id, starts_at, ends_at)
select pg_temp.fixture_id(10), pg_temp.fixture_id(n), '2025-11-15 10:00+07', '2025-11-15 11:00+07'
from generate_series(30, 34) as n;

-- Everyone studies in both payable classes. Contacts 21-23 also belong to
-- guest groups 32-34; contact 20 belongs to no guest group.
insert into public.workspace_user_groups_users (user_id, group_id, role, created_at)
select pg_temp.fixture_id(contact), pg_temp.fixture_id(class), 'STUDENT', '2025-11-01 00:00+07'
from generate_series(20, 23) as contact cross join generate_series(30, 31) as class;
insert into public.workspace_user_groups_users (user_id, group_id, role, created_at)
select pg_temp.fixture_id(n), pg_temp.fixture_id(n + 11), 'STUDENT', '2025-11-01 00:00+07'
from generate_series(21, 23) as n;

-- One lesson costs 100,000 in each payable class.
insert into public.product_categories (id, ws_id, name)
values (pg_temp.fixture_id(50), pg_temp.fixture_id(10), 'Synthetic');
insert into private.inventory_owners (id, ws_id, name)
values (pg_temp.fixture_id(51), pg_temp.fixture_id(10), 'Synthetic');
insert into private.inventory_units (id, ws_id, name)
values (pg_temp.fixture_id(52), pg_temp.fixture_id(10), 'Lesson');
insert into private.inventory_warehouses (id, ws_id, name)
values (pg_temp.fixture_id(53), pg_temp.fixture_id(10), 'Desk');
insert into public.workspace_products (id, ws_id, name, category_id, owner_id)
values (pg_temp.fixture_id(54), pg_temp.fixture_id(10), 'Tuition', pg_temp.fixture_id(50), pg_temp.fixture_id(51));
insert into private.inventory_products (product_id, unit_id, warehouse_id, amount, price)
values (pg_temp.fixture_id(54), pg_temp.fixture_id(52), pg_temp.fixture_id(53), null, 100000);
insert into public.user_group_linked_products (group_id, product_id, unit_id, warehouse_id)
select pg_temp.fixture_id(n), pg_temp.fixture_id(54), pg_temp.fixture_id(52), pg_temp.fixture_id(53)
from generate_series(30, 31) as n;

insert into public.workspace_configs (id, ws_id, value) values
  ('INVOICE_USE_ATTENDANCE_BASED_CALCULATION', pg_temp.fixture_id(10), 'false'),
  ('INVOICE_BLOCKED_GROUP_IDS_FOR_PENDING', pg_temp.fixture_id(10), (
    select string_agg(pg_temp.fixture_id(n)::text, ',') from generate_series(32, 34) as n
  ));

-- A row per contact and class, as in the Pending table and the export.
create function pg_temp.listed(p_limit integer default null, p_offset integer default 0)
returns table (contact integer, class integer)
language sql as $$
  select right(user_id::text, 12)::integer, right(group_id::text, 12)::integer
  from public.get_pending_invoices(pg_temp.fixture_id(10), p_limit, p_offset) order by 1, 2
$$;

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select results_eq(
  'select * from pg_temp.listed()',
  'values (20, 30), (20, 31), (21, 30), (21, 31), (22, 30), (22, 31), (23, 30), (23, 31)',
  'Off: members of archived guest groups stay listed in both classes'
);
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10)), 8::bigint, 'Off: class count');
select is((select sum(potential_total) from public.get_pending_invoices(pg_temp.fixture_id(10))),
  800000::numeric, 'Off: class total');

reset role;
insert into public.workspace_configs (id, ws_id, value)
values ('INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING', pg_temp.fixture_id(10), 'true');
set local role service_role;

select results_eq(
  'select * from pg_temp.listed()',
  'values (20, 30), (20, 31), (22, 30), (22, 31), (23, 30), (23, 31)',
  'On: a member of an archived guest group leaves both classes, everyone else stays'
);
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10)), 6::bigint, 'On: class count agrees');
select is((select sum(potential_total) from public.get_pending_invoices(pg_temp.fixture_id(10))),
  600000::numeric, 'On: class total agrees');
select results_eq(
  $$select right(user_id::text, 12)::integer, potential_total
    from public.get_pending_invoices_grouped_by_user(pg_temp.fixture_id(10)) order by 1$$,
  'values (20, 200000::numeric), (22, 200000::numeric), (23, 200000::numeric)',
  'On: the grouped list and its totals leave out the same member'
);
select is(public.get_pending_invoices_grouped_by_user_count(pg_temp.fixture_id(10)), 3::bigint,
  'On: grouped count agrees');
select results_eq(
  $$select page.contact, page.class from generate_series(0, 6, 2) as start
    cross join lateral pg_temp.listed(2, start) as page order by 1, 2$$,
  'values (20, 30), (20, 31), (22, 30), (22, 31), (23, 30), (23, 31)',
  'On: reading page by page, as the export does, gives the same rows'
);
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10), 'Contact 21'), 0::bigint,
  'On: a search does not find the hidden member');
select is(
  public.get_pending_invoices_count(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(22)]), 2::bigint,
  'On: a student in an archived published guest course stays billable'
);
select is(
  public.get_pending_invoices_count(pg_temp.fixture_id(10), p_user_ids => array[pg_temp.fixture_id(23)]), 2::bigint,
  'On: a student in an archived guest course with a lesson stays billable'
);

reset role;
update public.workspace_user_groups set archived = false where id = pg_temp.fixture_id(32);
set local role service_role;
select is(public.get_pending_invoices_count(pg_temp.fixture_id(10)), 6::bigint,
  'An active guest group hides the same rows');

reset role;
select * from finish();
rollback;
