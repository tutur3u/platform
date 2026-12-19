begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(46);
select set_config('request.jwt.claims', '{}', true);

-- Synthetic data only.
create function pg_temp.pid_for(n integer) returns uuid
language sql immutable strict as $$
  select ('a72a0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.portal(actor integer, handle uuid default null)
returns jsonb language sql stable security invoker as $$
  select private.read_partner_parent_portal('easy', pg_temp.pid_for(actor), handle)
$$;
create function pg_temp.family() returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid_for(31)
$$;
create function pg_temp.preview(p_kind text, p_ws integer default 10)
returns table (digest text, release_id uuid, release_state text)
language sql stable as $$
  select digest, release_id, release_state
  from private.staff_parent_portal_preview('easy', pg_temp.pid_for(p_ws), pg_temp.family())
  where kind = p_kind
$$;
create function pg_temp.publish(p_kind text, p_source integer, p_digest text, p_actor integer default 1)
returns integer language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid_for(10), pg_temp.family(),
    pg_temp.pid_for(p_actor),
    jsonb_build_array(jsonb_build_object('kind', p_kind, 'id', pg_temp.pid_for(p_source),
      'digest', p_digest)))
$$;
grant execute on function pg_temp.pid_for(integer), pg_temp.portal(integer, uuid),
  pg_temp.family(), pg_temp.preview(text, integer), pg_temp.publish(text, integer, text, integer)
  to service_role;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values
  ('private.staff_parent_portal_verify(text,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb)'),
  ('private.staff_parent_portal_preview(text,uuid,uuid)'),
  ('private.staff_parent_portal_preview_details(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer)'),
  ('private.staff_parent_portal_revoke_family(text,uuid,uuid,uuid)')) fns(f);

-- Staff 1, parent 2, student account 4. Workspaces 10 and 20.
insert into auth.users (id, raw_app_meta_data)
select pg_temp.pid_for(n), '{}' from (values (1), (2), (4)) t(n);
insert into public.users (id)
select pg_temp.pid_for(n) from (values (1), (2), (4)) t(n) on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted)
select pg_temp.pid_for(n), 'Tenant ' || n, pg_temp.pid_for(1), false, false
from (values (10), (20)) t(n);
insert into public.workspace_users (id, ws_id, display_name)
values (pg_temp.pid_for(11), pg_temp.pid_for(10), 'Sam');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid_for(10), pg_temp.pid_for(4), pg_temp.pid_for(11))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.pid_for(31), pg_temp.pid_for(10), pg_temp.pid_for(2), pg_temp.pid_for(4),
  pg_temp.pid_for(11), 'active', now());
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('easy', pg_temp.pid_for(10), true);

insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid_for(50), pg_temp.pid_for(10), 'Reading', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.pid_for(50), pg_temp.pid_for(11), 'STUDENT');
insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.pid_for(56), pg_temp.pid_for(10), pg_temp.pid_for(50), 'Reading mark', 'points');
insert into public.user_indicators (user_id, indicator_id, value)
values (pg_temp.pid_for(11), pg_temp.pid_for(56), 7);
insert into private.workspace_wallets (id, ws_id, name, currency)
values (pg_temp.pid_for(60), pg_temp.pid_for(10), 'Synthetic wallet', 'VND');
insert into public.transaction_categories (id, ws_id, name, is_expense)
values (pg_temp.pid_for(61), pg_temp.pid_for(10), 'Synthetic category', false);
insert into public.finance_invoices
  (id, ws_id, wallet_id, category_id, customer_id, price, total_diff, paid_amount, created_at)
values (pg_temp.pid_for(62), pg_temp.pid_for(10), pg_temp.pid_for(60), pg_temp.pid_for(61),
  pg_temp.pid_for(11), 151, -1, 50, now());

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid_for(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education in the synthetic tenant');

-- Verification
select is((select count(*) from private.staff_parent_portal_families('easy', pg_temp.pid_for(10), true, true, true)
  where link_id = pg_temp.pid_for(31) and verification_id is null), 1::bigint,
  'staff see the accepted link as not yet verified');
select is((select count(*) from private.staff_parent_portal_families('easy', pg_temp.pid_for(20), true, true, true)),
  0::bigint, 'another workspace lists nothing');
select is(pg_temp.portal(2), '{"children":[]}'::jsonb, 'an accepted link alone shows nothing');
select throws_ok($$select private.staff_parent_portal_verify('easy', pg_temp.pid_for(10), pg_temp.pid_for(31), pg_temp.pid_for(2))$$,
  '42501', null, 'the guardian cannot verify themself');
select throws_ok($$select private.staff_parent_portal_verify('easy', pg_temp.pid_for(20), pg_temp.pid_for(31), pg_temp.pid_for(1))$$,
  'P0002', null, 'a link cannot be verified from another workspace');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid_for(10), pg_temp.pid_for(31), pg_temp.pid_for(1)),
  null, 'staff record the verification');
select throws_ok($$select private.staff_parent_portal_verify('easy', pg_temp.pid_for(10), pg_temp.pid_for(31), pg_temp.pid_for(1))$$,
  '23505', null, 'an active verification is not recorded twice');
select is(pg_temp.portal(2), jsonb_build_object('children', jsonb_build_array(
  jsonb_build_object('id', pg_temp.family(), 'name', 'Sam'))), 'the verified child is listed');
select is(pg_temp.portal(2, pg_temp.family()) - 'child',
  '{"results":[],"invoices":[]}'::jsonb, 'verification discloses no items');

-- Preview is read-only and per family.
select is((select array_agg(release_state order by kind) from private.staff_parent_portal_preview(
  'easy', pg_temp.pid_for(10), pg_temp.family())), array['unpublished','unpublished'],
  'preview lists the invoice and mark as not shared');
select is((select count(*) from private.staff_parent_portal_preview('easy', pg_temp.pid_for(20), pg_temp.family())),
  0::bigint, 'preview is scoped to the family workspace');
select is((select source_id from private.staff_parent_portal_preview_details(
  'easy', pg_temp.pid_for(10), pg_temp.family(), true, true, true)
  where kind = 'invoice' and invoice_created_at is not null and result is null and feedback is null),
  pg_temp.pid_for(62), 'staff can distinguish the invoice by ID and creation time');
select is((select count(*) from private.staff_parent_portal_preview_details(
  'easy', pg_temp.pid_for(20), pg_temp.family(), true, true, true)), 0::bigint, 'different workspace sees no details');
select is(pg_temp.portal(2, pg_temp.family()) - 'child',
  '{"results":[],"invoices":[]}'::jsonb, 'preview discloses nothing');

-- Explicit publication of one selected item.
select throws_ok($$select pg_temp.publish('invoice', 62, repeat('0', 64))$$,
  '40001', null, 'a digest the staff never saw is refused');
select throws_ok($$select pg_temp.publish('invoice', 62, (select digest from pg_temp.preview('invoice')), 2)$$,
  '42501', null, 'the guardian cannot publish');
select is((select count(*) from private.parent_portal_releases), 0::bigint, 'refused publishes write nothing');
select is(pg_temp.publish('invoice', 62, (select digest from pg_temp.preview('invoice'))), 1,
  'staff publish the selected invoice');
select is(pg_temp.portal(2, pg_temp.family()) -> 'invoices' -> 0 ->> 'paidAmount', '50',
  'the parent reads the published invoice through the existing read path');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.family()) -> 'results'), 0,
  'the unselected mark stays private');
select is(pg_temp.publish('invoice', 62, (select digest from pg_temp.preview('invoice'))), 0,
  'publishing an unchanged item again writes nothing');

-- A payment changes the invoice: it hides until staff re-publish.
reset role;
update public.finance_invoices set paid_amount = 150 where id = pg_temp.pid_for(62);
set local role service_role;
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.family()) -> 'invoices'), 0,
  'a changed invoice is hidden rather than shown with stale figures');
select is((select release_state from pg_temp.preview('invoice')), 'changed', 'staff see the change');
select is(pg_temp.publish('invoice', 62, (select digest from pg_temp.preview('invoice'))), 1,
  'staff deliberately re-publish the new figures');
select is(pg_temp.portal(2, pg_temp.family()) -> 'invoices' -> 0 ->> 'paidAmount', '150',
  'the parent sees the re-published payment');

-- Mark correction follows the same rule.
select is(pg_temp.publish('metric', 56, (select digest from pg_temp.preview('metric'))), 1, 'publish the mark');
reset role;
update public.user_indicators set value = 9 where indicator_id = pg_temp.pid_for(56);
set local role service_role;
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.family()) -> 'results'), 0, 'a corrected mark hides');
select is((select release_state from pg_temp.preview('metric')), 'changed', 'and is flagged for staff');

-- Withdraw one item, then the whole family.
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid_for(10), pg_temp.family(),
  (select release_id from pg_temp.preview('invoice')), pg_temp.pid_for(1))$$, 'staff withdraw the invoice');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.family()) -> 'invoices'), 0, 'the withdrawn invoice is gone');
select lives_ok($$select private.staff_parent_portal_revoke_family('easy', pg_temp.pid_for(10), pg_temp.family(),
  pg_temp.pid_for(1))$$, 'staff revoke the family');
select is(pg_temp.portal(2), '{"children":[]}'::jsonb, 'a revoked family sees nothing');
select is((select count(*) from private.parent_portal_releases where revoked_at is null), 0::bigint,
  'revoking the family withdraws every release');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid_for(10), pg_temp.pid_for(31), pg_temp.pid_for(1)),
  null, 'staff can verify the family again');
select is(pg_temp.portal(2, pg_temp.family()) - 'child', '{"results":[],"invoices":[]}'::jsonb,
  're-verification does not restore earlier releases');

reset role;
select * from finish();
rollback;
