begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local timezone = 'Asia/Ho_Chi_Minh';
select plan(9);

create function pg_temp.pending_fixture_id(n integer) returns uuid
language sql immutable as $$
  select ('c1980000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into auth.users (id)
select pg_temp.pending_fixture_id(n) from generate_series(1, 2) as n;
insert into public.workspaces (id, name, creator_id, personal)
values (pg_temp.pending_fixture_id(10), 'Pending group fixture', pg_temp.pending_fixture_id(1), false);
insert into public.workspace_members (ws_id, user_id)
values (pg_temp.pending_fixture_id(10), pg_temp.pending_fixture_id(2));
insert into public.workspace_default_permissions (ws_id, member_type, permission, enabled)
values (pg_temp.pending_fixture_id(10), 'MEMBER', 'admin', true)
on conflict (ws_id, permission, member_type) do update set enabled = true;

insert into public.workspace_configs (id, ws_id, value) values
  ('INVOICE_USE_ATTENDANCE_BASED_CALCULATION', pg_temp.pending_fixture_id(10), 'false'),
  ('INVOICE_BLOCKED_GROUP_IDS_FOR_PENDING', pg_temp.pending_fixture_id(10), pg_temp.pending_fixture_id(31)::text);
insert into public.workspace_users (id, ws_id, full_name) values
  (pg_temp.pending_fixture_id(20), pg_temp.pending_fixture_id(10), 'Converted student'),
  (pg_temp.pending_fixture_id(21), pg_temp.pending_fixture_id(10), 'Guest only'),
  (pg_temp.pending_fixture_id(22), pg_temp.pending_fixture_id(10), 'Paid student');
insert into public.workspace_user_groups (id, ws_id, name, starting_date, ending_date, is_guest, is_course_published) values
  (pg_temp.pending_fixture_id(30), pg_temp.pending_fixture_id(10), 'Payable class', '2025-11-01', '2025-11-30', false, false),
  (pg_temp.pending_fixture_id(31), pg_temp.pending_fixture_id(10), 'Blocked guest course', '2025-11-01', '2025-11-30', true, true),
  (pg_temp.pending_fixture_id(32), pg_temp.pending_fixture_id(10), 'Contacts guest group', '2025-11-01', '2025-11-30', true, false);
insert into private.workspace_user_group_sessions (ws_id, group_id, starts_at, ends_at)
select pg_temp.pending_fixture_id(10), pg_temp.pending_fixture_id(n), '2025-11-15 10:00+07', '2025-11-15 11:00+07'
from generate_series(30, 31) as n;
insert into public.workspace_user_groups_users (user_id, group_id, role, created_at) values
  (pg_temp.pending_fixture_id(20), pg_temp.pending_fixture_id(31), 'STUDENT', '2025-11-01 00:00+07'),
  (pg_temp.pending_fixture_id(20), pg_temp.pending_fixture_id(32), null, '2025-11-01 00:00+07'),
  (pg_temp.pending_fixture_id(21), pg_temp.pending_fixture_id(31), 'STUDENT', '2025-11-01 00:00+07'),
  (pg_temp.pending_fixture_id(22), pg_temp.pending_fixture_id(30), 'STUDENT', '2025-11-05 00:00+07');

insert into public.workspace_user_groups_users (user_id, group_id, role, created_at)
values (pg_temp.pending_fixture_id(20), pg_temp.pending_fixture_id(30), 'STUDENT', '2025-11-05 00:00+07');

insert into private.workspace_wallets (id, ws_id, name)
values (pg_temp.pending_fixture_id(40), pg_temp.pending_fixture_id(10), 'Tuition wallet');
insert into public.transaction_categories (id, ws_id, name, is_expense)
values (pg_temp.pending_fixture_id(41), pg_temp.pending_fixture_id(10), 'Tuition', false);
insert into public.finance_invoices (
  id, ws_id, wallet_id, category_id, customer_id, price, paid_amount, completed_at, subscription_months
) values (
  pg_temp.pending_fixture_id(42), pg_temp.pending_fixture_id(10), pg_temp.pending_fixture_id(40),
  pg_temp.pending_fixture_id(41), pg_temp.pending_fixture_id(22), 100, 100,
  '2025-11-20 12:00+07', array[date '2025-11-01']
);
insert into public.finance_invoice_user_groups (invoice_id, user_group_id)
values (pg_temp.pending_fixture_id(42), pg_temp.pending_fixture_id(30));

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select ok(private.admin_sync_guest_group_memberships(
  pg_temp.pending_fixture_id(10), pg_temp.pending_fixture_id(20), pg_temp.pending_fixture_id(2), false
), 'Contacts can remove the ordinary guest link');
select results_eq(
  $$select group_id from public.workspace_user_groups_users
    where user_id = pg_temp.pending_fixture_id(20) order by group_id$$,
  $$values (pg_temp.pending_fixture_id(30)), (pg_temp.pending_fixture_id(31))$$,
  'The payable enrollment and protected blocked guest course both remain after conversion'
);

select results_eq(
  $$select user_id, group_id, months_owed from public.get_pending_invoices(pg_temp.pending_fixture_id(10))$$,
  $$values (pg_temp.pending_fixture_id(20), pg_temp.pending_fixture_id(30), '2025-11'::text)$$,
  'The class list returns the converted student and only their payable class'
);
select is(public.get_pending_invoices_count(pg_temp.pending_fixture_id(10)), 1::bigint,
  'The class list and export count agree');
select results_eq(
  $$select user_id, group_ids, months_owed
    from public.get_pending_invoices_grouped_by_user(pg_temp.pending_fixture_id(10))$$,
  $$values (pg_temp.pending_fixture_id(20), array[pg_temp.pending_fixture_id(30)], array['2025-11'])$$,
  'The grouped list and export contain only the converted student and payable class'
);
select is(public.get_pending_invoices_grouped_by_user_count(pg_temp.pending_fixture_id(10)), 1::bigint,
  'The grouped list and export count agree');

select is_empty(
  $$select * from public.get_pending_invoices(pg_temp.pending_fixture_id(10), p_user_ids =>
    array[pg_temp.pending_fixture_id(21)])$$,
  'A student only in the blocked group is excluded'
);
select is_empty(
  $$select * from public.get_pending_invoices(pg_temp.pending_fixture_id(10), p_user_ids =>
    array[pg_temp.pending_fixture_id(22)])$$,
  'A completed payment for the payable class and month clears the pending row'
);
select is(
  (select count(*) from public.get_pending_invoices_base(pg_temp.pending_fixture_id(10), false)
    where user_id = pg_temp.pending_fixture_id(21) and group_id = pg_temp.pending_fixture_id(31)),
  1::bigint,
  'The blocked-only fixture has billable sessions before the group exclusion is applied'
);

reset role;
select * from finish();
rollback;
