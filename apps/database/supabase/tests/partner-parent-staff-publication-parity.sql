-- Regression proof for the staff publication parity fixes (F-1211 M1-M4).
-- Synthetic data only; rolls back cleanly.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(151);
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a74a0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.portal(actor integer, handle uuid default null)
returns jsonb language sql stable security invoker as $$
  select private.read_partner_parent_portal('easy', pg_temp.pid(actor), handle)
$$;
create function pg_temp.fam(link_n integer) returns uuid language sql stable as $$
  select id from private.parent_portal_verifications
  where link_id = pg_temp.pid(link_n) and partner = 'easy'
$$;
create function pg_temp.items(link_n integer)
returns table (kind text, source_id uuid, digest text, release_id uuid, release_state text)
language sql stable as $$
  select kind, source_id, digest, release_id, release_state
  from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam(link_n))
$$;
create function pg_temp.publish(link_n integer, p_kind text, p_source integer, p_digest text)
returns integer language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid(10), pg_temp.fam(link_n),
    pg_temp.pid(1), jsonb_build_array(jsonb_build_object(
      'kind', p_kind, 'id', pg_temp.pid(p_source), 'digest', p_digest)))
$$;
create function pg_temp.verify(link_n integer) returns uuid language sql volatile as $$
  select private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(link_n),
    pg_temp.pid(1))
$$;
create function pg_temp.publish_bulk(p_from integer, p_to integer)
returns integer language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid(10), pg_temp.fam(31),
    pg_temp.pid(1),
    (select jsonb_agg(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest))
     from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam(31)) p
     where p.kind = 'attempt'
       and p.title between ('Bulk ' || lpad(p_from::text, 3, '0'))
         and ('Bulk ' || lpad(p_to::text, 3, '0'))))
$$;
create function pg_temp.page(p_kind text, p_invoices boolean, p_limit integer, p_offset integer)
returns table (kind text, source_id uuid, total_items bigint, learning_used bigint)
language sql stable as $$
  select kind, source_id, total_items, learning_used
  from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(31), p_invoices, true, true, p_kind => p_kind, p_limit => p_limit, p_offset => p_offset)
$$;
grant execute on function pg_temp.pid(integer), pg_temp.portal(integer, uuid),
  pg_temp.fam(integer), pg_temp.items(integer),
  pg_temp.publish(integer, text, integer, text), pg_temp.verify(integer),
  pg_temp.publish_bulk(integer, integer),
  pg_temp.page(text, boolean, integer, integer) to service_role;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values
  ('private.parent_portal_partner_state(text,uuid)'),
  ('private.parent_portal_link_ready(uuid,uuid)'),
  ('private.parent_portal_family_ready(uuid)'),
  ('private.parent_portal_learning_sha256(text,text)'),
  ('private.parent_portal_invoice_sha256(text,text,text)'),
  ('private.staff_parent_portal_verify(text,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_preview(text,uuid,uuid)'),
  ('private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb)'),
  ('private.staff_parent_portal_families(text,uuid,boolean,boolean,boolean,text,integer,integer)'),
  ('private.staff_parent_portal_preview_details(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer)')) fns(f);
select ok(has_function_privilege('service_role',
  'private.staff_parent_portal_families(text,uuid,boolean,boolean,boolean,text,integer,integer)', 'execute'),
  'the staff web route can list families');
select ok(has_function_privilege('service_role',
  'private.staff_parent_portal_preview_details(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer)',
  'execute'), 'the staff web route can read a preview page');
select ok(not has_function_privilege('service_role',
  'private.parent_portal_partner_state(text,uuid)', 'execute'),
  'internal helpers are not callable through the API');
select ok(has_function_privilege('service_role', f, 'execute'),
  'the staff web route can call ' || f)
from (values
  ('private.staff_parent_portal_verify(text,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_preview(text,uuid,uuid)'),
  ('private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb)')) fns(f);
select ok(not has_function_privilege('service_role', f, 'execute'),
  'internal helper ' || f || ' is not callable through the API')
from (values
  ('private.parent_portal_link_ready(uuid,uuid)'),
  ('private.parent_portal_family_ready(uuid)'),
  ('private.parent_portal_learning_sha256(text,text)'),
  ('private.parent_portal_invoice_sha256(text,text,text)')) fns(f);

-- Staff 1, parents 2 and 3, students 4, 5 and 7, an extra account 6.
-- Workspace 10 is the partner tenant; 20 has no partner row.
insert into auth.users (id, raw_app_meta_data)
select pg_temp.pid(n), '{}' from generate_series(1, 8) n;
insert into public.users (id)
select pg_temp.pid(n) from generate_series(1, 8) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted)
select pg_temp.pid(n), 'Tenant ' || n, pg_temp.pid(1), false, false
from (values (10), (20)) t(n);
insert into public.workspace_users (id, ws_id, display_name) values
  (pg_temp.pid(11), pg_temp.pid(10), 'Sam'),
  (pg_temp.pid(12), pg_temp.pid(10), 'Mia'),
  (pg_temp.pid(13), pg_temp.pid(10), 'Kim');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id) values
  (pg_temp.pid(10), pg_temp.pid(4), pg_temp.pid(11)),
  (pg_temp.pid(10), pg_temp.pid(5), pg_temp.pid(12)),
  (pg_temp.pid(10), pg_temp.pid(7), pg_temp.pid(13))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values
  (pg_temp.pid(31), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(4), pg_temp.pid(11), 'active', now()),
  (pg_temp.pid(32), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(5), pg_temp.pid(12), 'active', now()),
  (pg_temp.pid(33), pg_temp.pid(10), pg_temp.pid(3), pg_temp.pid(7), pg_temp.pid(13), 'active', now());
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('easy', pg_temp.pid(10), true);

-- Sam (contact 11, platform 4): a course with a report, a test, a mark and an invoice.
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid(50), pg_temp.pid(10), 'Math Class', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.pid(50), pg_temp.pid(11), 'STUDENT');
insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, manager_instruction, updated_at,
   generation_status, report_approval_status, approved_at, approved_by, delivery_status, delivered_at)
values (pg_temp.pid(51), pg_temp.pid(11), pg_temp.pid(50), 'December Report',
  'Great progress', 'Keep practicing', 9.5, 'Staff private instruction', now(),
  'ready', 'APPROVED', now(), pg_temp.pid(11), 'sent', now());
insert into public.course_tests (id, course_id, name, is_published, is_score_published)
values (pg_temp.pid(54), pg_temp.pid(50), 'Midterm Quiz', true, true);
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score)
values (pg_temp.pid(55), pg_temp.pid(54), pg_temp.pid(4), now(), 8.5);
insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.pid(56), pg_temp.pid(10), pg_temp.pid(50), 'Homework Mark', 'points');
insert into public.user_indicators (user_id, indicator_id, value)
values (pg_temp.pid(11), pg_temp.pid(56), 7.5);
insert into private.workspace_wallets (id, ws_id, name, currency)
values (pg_temp.pid(60), pg_temp.pid(10), 'Tuition Wallet', 'VND');
insert into public.transaction_categories (id, ws_id, name, is_expense)
values (pg_temp.pid(61), pg_temp.pid(10), 'Tuition', false);
insert into public.finance_invoices
  (id, ws_id, wallet_id, category_id, customer_id, price, total_diff, paid_amount, created_at)
values (pg_temp.pid(62), pg_temp.pid(10), pg_temp.pid(60), pg_temp.pid(61),
  pg_temp.pid(11), 2000000, -100000, 500000, now());

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education in the synthetic tenant');

-- M1: every staff path refuses a tenant the guardian read would refuse.
select is((select count(*) from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)),
  3::bigint, 'staff list the three accepted links');
select is((select count(*) from private.staff_parent_portal_families('easy', pg_temp.pid(20), true, true, true)),
  0::bigint, 'a workspace without a partner row lists nothing');

reset role;
update private.parent_portal_partners set enabled = false where ws_id = pg_temp.pid(10);
set local role service_role;
select throws_ok($$select * from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)$$,
  '0A000', null, 'a disabled partner cannot list families');
select throws_ok($$select * from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.pid(99), true, true, true)$$,
  '0A000', null, 'a disabled partner cannot preview');
select throws_ok($$select pg_temp.verify(31)$$,
  '0A000', null, 'a disabled partner cannot verify a family');
select throws_ok($$select pg_temp.publish(31, 'invoice', 62, repeat('0', 64))$$,
  '0A000', null, 'a disabled partner cannot publish');
reset role;
update private.parent_portal_partners set enabled = true where ws_id = pg_temp.pid(10);
set local role service_role;

select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'false')),
  'ok', 'switch education off');
select throws_ok($$select * from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)$$,
  '0A000', null, 'staff are refused while education is off, as the guardian read is');
select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'switch education back on');
select is((select count(*) from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)),
  3::bigint, 'staff can list again');

-- M4: verification uses the guardian read's child eligibility.
select isnt(pg_temp.verify(31), null, 'staff verify an eligible child');
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(31)), true, 'an eligible child is flagged eligible');
reset role;
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid(10), pg_temp.pid(6), pg_temp.pid(12));
set local role service_role;
select throws_ok($$select pg_temp.verify(32)$$, '55000', null,
  'a contact bound to two accounts cannot be verified');
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(32)), false, 'and is flagged as not eligible');
reset role;
update public.workspace_users set archived_until = now() + interval '1 day'
where id = pg_temp.pid(13);
set local role service_role;
select throws_ok($$select pg_temp.verify(33)$$, '55000', null,
  'a contact archived until a future date cannot be verified');
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(33)), false, 'and is flagged as not eligible');
reset role;
update public.workspace_users set archived = true, archived_until = null
where id = pg_temp.pid(13);
set local role service_role;
select throws_ok($$select pg_temp.verify(33)$$, '55000', null,
  'a permanently archived contact cannot be verified');
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(33)), false, 'a permanently archived contact stays listed as not eligible');
reset role;
update public.workspace_users set archived = false, archived_until = now() + interval '1 day'
where id = pg_temp.pid(13);
set local role service_role;

-- M2: shared counts only what the guardian can read.
select is(pg_temp.publish(31, 'invoice', 62, (select digest from pg_temp.items(31) where kind = 'invoice')),
  1, 'publish the invoice');
select is(pg_temp.publish(31, 'metric', 56, (select digest from pg_temp.items(31) where kind = 'metric')),
  1, 'publish the mark');
select is((select (active_releases, hidden_releases)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true) where link_id = pg_temp.pid(31)),
  '(2,0)', 'two releases are readable and none hidden');
select is((select (active_releases, hidden_releases)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), false, true, true, p_search => null, p_limit => 50, p_offset => 0)
  where link_id = pg_temp.pid(31)),
  '(1,0)', 'staff without invoice access do not count published invoices on the family row');
reset role;
update public.finance_invoices set paid_amount = 150 where id = pg_temp.pid(62);
set local role service_role;
select is((select release_state from pg_temp.items(31) where kind = 'invoice'), 'changed',
  'a payment marks the invoice changed');
select is((select (active_releases, hidden_releases)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true) where link_id = pg_temp.pid(31)),
  '(1,1)', 'the changed invoice counts as hidden, not shared');
select is((select (active_releases, hidden_releases)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), false, true, true, p_search => null, p_limit => 50, p_offset => 0)
  where link_id = pg_temp.pid(31)),
  '(1,0)', 'staff without invoice access do not count changed invoices as hidden');

-- M4: a release whose source stops being eligible stays listed and can be withdrawn.
reset role;
update public.workspace_user_groups set archived = true where id = pg_temp.pid(50);
set local role service_role;
select is((select release_state from pg_temp.items(31) where kind = 'metric'), 'unavailable',
  'an archived course leaves the published mark unavailable, not missing');
select is((select (active_releases, hidden_releases)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true) where link_id = pg_temp.pid(31)),
  '(0,2)', 'both releases are hidden from the guardian');
select is((select (active_releases, hidden_releases)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), false, true, true, p_search => null, p_limit => 50, p_offset => 0)
  where link_id = pg_temp.pid(31)),
  '(0,1)', 'staff without invoice access count only non-invoice hidden releases');
select is(pg_temp.portal(2, pg_temp.fam(31)) - 'child', '{"results":[],"invoices":[]}'::jsonb,
  'the guardian read agrees');
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10),
  pg_temp.fam(31), (select release_id from pg_temp.items(31) where kind = 'metric'), pg_temp.pid(1))$$,
  'staff withdraw the unavailable release');
select is((select count(*) from pg_temp.items(31) where kind = 'metric'), 0::bigint,
  'a withdrawn unavailable release is no longer listed');
reset role;
update public.workspace_user_groups set archived = false where id = pg_temp.pid(50);
set local role service_role;
select is((select release_state from pg_temp.items(31) where kind = 'metric'), 'revoked',
  'restoring the course does not restore the withdrawn release');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31)) -> 'results'), 0,
  'and the guardian still sees nothing');

-- M4: a child that stops being eligible keeps its releases listed for withdrawal.
select is(pg_temp.publish(31, 'metric', 56, (select digest from pg_temp.items(31) where kind = 'metric')),
  1, 'staff deliberately re-publish the mark');
reset role;
update public.workspace_users set archived_until = now() + interval '1 day'
where id = pg_temp.pid(11);
set local role service_role;
select is(pg_temp.portal(2, pg_temp.fam(31)), '{"child":null}'::jsonb,
  'the guardian cannot read a child archived until a future date');
select is((select array_agg(release_state order by kind) from pg_temp.items(31)),
  array['unavailable', 'unavailable'], 'staff still see both active releases, as unavailable');
select throws_ok($$select pg_temp.publish(31, 'report', 51, repeat('0', 64))$$, '55000', null,
  'nothing new can be shared with an ineligible child');
select is((select (active_releases, hidden_releases, eligible)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true) where link_id = pg_temp.pid(31)),
  '(0,2,f)', 'the family row reports the child as not eligible');
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10),
  pg_temp.fam(31), (select release_id from pg_temp.items(31) where kind = 'invoice'), pg_temp.pid(1))$$,
  'staff withdraw a release of an ineligible child');
reset role;
update public.workspace_users set archived_until = null where id = pg_temp.pid(11);
set local role service_role;
select is((select release_state from pg_temp.items(31) where kind = 'invoice'), 'revoked',
  'the withdrawn invoice stays withdrawn once the child is eligible again');

-- DB-1: permanently archived verified families remain reachable for withdrawal.
select is(pg_temp.publish(31, 'attempt', 55, (select digest from pg_temp.items(31) where kind = 'attempt')),
  1, 'publish the quiz attempt before permanent archiving');
reset role;
update public.workspace_users set archived = true where id = pg_temp.pid(11);
set local role service_role;
select is(pg_temp.portal(2, pg_temp.fam(31)), '{"child":null}'::jsonb,
  'the guardian cannot read a permanently archived child');
select is((select (active_releases, hidden_releases, eligible)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true) where link_id = pg_temp.pid(31)),
  '(0,2,f)', 'a permanently archived verified family stays listed as ineligible with hidden releases');
select is((select array_agg(release_state order by kind) from pg_temp.items(31)),
  array['unavailable', 'unavailable'], 'staff still see a permanently archived child''s active releases as unavailable');
select throws_ok($$select pg_temp.publish(31, 'report', 51, repeat('0', 64))$$, '55000', null,
  'nothing new can be shared with a permanently archived child');
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10),
  pg_temp.fam(31), (select release_id from pg_temp.items(31) where kind = 'attempt'), pg_temp.pid(1))$$,
  'staff withdraw a release while the student is permanently archived');
reset role;
update public.workspace_users set archived = false where id = pg_temp.pid(11);
set local role service_role;
select is((select release_state from pg_temp.items(31) where kind = 'attempt'), 'revoked',
  'the withdrawn attempt stays withdrawn once the student is unarchived');

-- DB-2: suspended guardians are ineligible across verify, families, preview, and publish.
reset role;
update public.workspace_users set archived_until = null where id = pg_temp.pid(13);
insert into public.user_suspensions (user_id, reason)
values (pg_temp.pid(3), 'Synthetic suspension');
set local role service_role;
select throws_ok($$select pg_temp.verify(33)$$, '55000', null,
  'a suspended guardian cannot be verified');
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(33)), false, 'a suspended guardian is flagged as not eligible');
reset role;
update public.user_suspensions set lifted_at = now() where user_id = pg_temp.pid(3);
set local role service_role;
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(33)), true, 'a lifted guardian suspension restores eligibility');
reset role;
insert into public.user_suspensions (user_id, reason, expires_at)
values (pg_temp.pid(3), 'Expired suspension', now() - interval '1 minute');
set local role service_role;
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(33)), true, 'an expired guardian suspension does not block eligibility');
reset role;
update public.workspace_users set archived_until = now() + interval '1 day'
where id = pg_temp.pid(13);
insert into public.user_suspensions (user_id, reason, expires_at)
values (pg_temp.pid(2), 'Active timed suspension', now() + interval '1 day');
set local role service_role;
select is(pg_temp.portal(2, pg_temp.fam(31)), '{"child":null}'::jsonb,
  'a suspended guardian cannot read a verified child');
select is((select (active_releases, hidden_releases, eligible)::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true) where link_id = pg_temp.pid(31)),
  '(0,1,f)', 'a verified family with a suspended guardian shows ineligible with hidden releases');
select is((select release_state from pg_temp.items(31) where kind = 'metric'), 'unavailable',
  'active releases of a suspended guardian stay listed as unavailable');
select throws_ok($$select pg_temp.publish(31, 'report', 51, repeat('0', 64))$$, '55000', null,
  'nothing new can be shared with a suspended guardian');
reset role;
update public.user_suspensions set lifted_at = now() where user_id = pg_temp.pid(2);
set local role service_role;
select is((select eligible from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where link_id = pg_temp.pid(31)), true, 'lifting the guardian suspension restores family eligibility');

-- M4: preview state follows the guardian read's source timestamp rule.
reset role;
update public.user_indicators set created_at = clock_timestamp()
where indicator_id = pg_temp.pid(56);
set local role service_role;
select is((select release_state from pg_temp.items(31) where kind = 'metric'), 'changed',
  'a mark newer than its release is hidden until re-published');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31)) -> 'results'), 0,
  'and the guardian read hides it too');
select is(pg_temp.publish(31, 'metric', 56, (select digest from pg_temp.items(31) where kind = 'metric')),
  1, 'staff re-publish it');
select is((select release_state from pg_temp.items(31) where kind = 'metric'), 'published',
  'it is shared again');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31)) -> 'results'), 1,
  'and the guardian reads it');

-- Input validation.
select throws_ok($$select private.staff_parent_portal_publish('easy', pg_temp.pid(10), pg_temp.fam(31),
  pg_temp.pid(1), jsonb_build_array(
    jsonb_build_object('kind', 'invoice', 'id', pg_temp.pid(62), 'digest', repeat('0', 64)),
    jsonb_build_object('kind', 'invoice', 'id', pg_temp.pid(62), 'digest', repeat('0', 64))))$$,
  '22023', null, 'the same item twice in one batch is refused');
select throws_ok($$select * from pg_temp.page(null, true, 0, 0)$$, '22023', null,
  'a page of zero items is refused');
select throws_ok($$select * from pg_temp.page('note', true, 10, 0)$$, '22023', null,
  'an unknown item kind is refused');
select throws_ok($$select * from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true, p_search => null, p_limit => 101, p_offset => 0)$$,
  '22023', null, 'a family page above the limit is refused');
select throws_ok($$select * from private.staff_parent_portal_families('easy', pg_temp.pid(10), null, true, true, p_search => null, p_limit => 50, p_offset => 0)$$,
  '22023', null, 'a null invoice visibility flag on families is refused');

-- M3: families are paged and searchable, with a total.
select is((select total_families from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), true, true, true, p_search => null, p_limit => 2, p_offset => 0) limit 1), 3::bigint, 'the total counts every family');
select is((select count(*) from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), true, true, true, p_search => null, p_limit => 2, p_offset => 0)), 2::bigint, 'the first page holds two');
select is((select child_name from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), true, true, true, p_search => null, p_limit => 2, p_offset => 2)), 'Sam', 'the second page holds the rest, sorted by name');
select is((select child_name from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), true, true, true, p_search => ' MI ')), 'Mia', 'search matches a name regardless of case and spaces');
select is((select count(*) from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), true, true, true, p_search => '%')), 0::bigint, 'search treats wildcards as plain text');
-- OB-5: out-of-range family slices preserve the true total without fabricating family rows.
select is((select (count(*), count(link_id), max(total_families))::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true, p_search => null, p_limit => 2, p_offset => 10)),
  '(1,0,3)', 'an out-of-range family page returns a metadata row with the true total');
select is((select (count(*), count(link_id), max(total_families))::text
  from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true, p_search => ' MI ', p_limit => 2, p_offset => 5)),
  '(1,0,1)', 'an out-of-range searched family page preserves the filtered total');
select is((select count(*) from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), true, true, true, p_search => '%', p_limit => 2, p_offset => 5)), 0::bigint,
  'an unmatched search at a non-zero offset returns zero rows');

-- M3: a long history is fully reachable and the guardian cap holds.
reset role;
insert into public.course_tests (id, course_id, name, is_published, is_score_published)
select pg_temp.pid(1000 + n), pg_temp.pid(50), 'Bulk ' || lpad(n::text, 3, '0'), true, true
from generate_series(1, 410) n;
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score)
select pg_temp.pid(2000 + n), pg_temp.pid(1000 + n), pg_temp.pid(4), now(), 5
from generate_series(1, 410) n;
set local role service_role;
select is((select total_items from pg_temp.page(null, true, 1, 0)), 414::bigint,
  'nothing is cut off at 400 items');
select is((select source_id from pg_temp.page('report', true, 100, 0)), pg_temp.pid(51),
  'the report that sorts after 400 other items is reachable');
select is((select count(*) from pg_temp.page(null, true, 100, 400)), 14::bigint,
  'the last page holds the remainder');
select is((select count(*) from pg_temp.page(null, false, 200, 0) where kind = 'invoice'), 0::bigint,
  'staff without invoice access never receive invoices');
select is((select total_items from pg_temp.page(null, false, 1, 0)), 413::bigint,
  'and their total excludes invoices');
select is((select invoices_used from private.staff_parent_portal_preview_details(
  'easy', pg_temp.pid(10), pg_temp.fam(31), false, true, true, p_kind => null, p_limit => 1, p_offset => 0)), null::bigint,
  'and their preview omits invoice usage counts');
select is(pg_temp.publish(31, 'report', 51, (select digest from pg_temp.items(31) where kind = 'report')),
  1, 'the report beyond the old 400-row window can be published');
select throws_ok($$select pg_temp.publish_bulk(1, 49)$$, '54000', null,
  'a batch that would pass 50 results per family is refused');
select is((select count(*) from private.parent_portal_releases
  where verification_id = pg_temp.fam(31) and revoked_at is null and invoice_id is null),
  2::bigint, 'the refused batch wrote nothing');
select is(pg_temp.publish_bulk(1, 48), 48, 'a batch that fills the list is accepted');
select throws_ok($$select pg_temp.publish_bulk(49, 49)$$, '54000', null,
  'one more result than a guardian can read is refused');
select is((select learning_used from pg_temp.page(null, true, 1, 0)), 50::bigint,
  'the preview reports how much of the list is used');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31)) -> 'results'), 50,
  'the guardian reads every result staff shared');

-- OB-5: empty preview slices and empty kind filters preserve totals and usage.
select is((select (count(*), count(source_id), max(total_items), max(learning_used), max(invoices_used))::text
  from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true, p_kind => null, p_limit => 100, p_offset => 500)),
  '(1,0,414,50,0)', 'an out-of-range preview slice preserves total_items and guardian usage');
select is((select (count(*), count(source_id), max(total_items), max(learning_used), bool_and(invoices_used is null))::text
  from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(31), false, true, true, p_kind => null, p_limit => 100, p_offset => 500)),
  '(1,0,413,50,t)', 'an out-of-range preview slice without invoice access keeps invoices_used null');
select is((select (count(*), count(source_id), max(total_items), max(learning_used), bool_and(invoices_used is null))::text
  from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(31), false, true, true, p_kind => 'invoice', p_limit => 100, p_offset => 0)),
  '(1,0,0,50,t)', 'filtering to invoices without invoice access preserves learning usage and hides invoice usage');

reset role;
update public.workspace_users set archived_until = null where id = pg_temp.pid(13);
insert into public.finance_invoices
  (id, ws_id, wallet_id, category_id, customer_id, price, total_diff, paid_amount, created_at)
values (pg_temp.pid(63), pg_temp.pid(10), pg_temp.pid(60), pg_temp.pid(61),
  pg_temp.pid(13), 1000000, 0, 1000000, now());
set local role service_role;
select isnt(pg_temp.verify(33), null, 'staff verify Kim to exercise empty kind filters');
select is(pg_temp.publish(33, 'invoice', 63, (select digest from pg_temp.items(33) where kind = 'invoice')),
  1, 'publish Kim''s invoice so invoice usage is non-zero');
select is((select (count(*), count(source_id), max(total_items), max(learning_used), max(invoices_used))::text
  from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(33), true, true, true, p_kind => 'report', p_limit => 100, p_offset => 0)),
  '(1,0,0,0,1)', 'an empty report filter still reports active invoice usage');
select is((select (count(*), count(source_id), max(total_items), max(learning_used), bool_and(invoices_used is null))::text
  from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(33), false, true, true, p_kind => 'report', p_limit => 100, p_offset => 0)),
  '(1,0,0,0,t)', 'an empty report filter without invoice access keeps invoices_used null');
select is((select (count(*), count(source_id), max(total_items), max(learning_used), bool_and(invoices_used is null))::text
  from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(33), false, true, true, p_kind => null, p_limit => 100, p_offset => 0)),
  '(1,0,0,0,t)', 'an invoice-only family viewed without invoice access returns zero items with null invoice usage');

-- M5: each kind the caller may not see is dropped before anything is counted.
select is((select count(*) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, false, true, p_limit => 200) where kind = 'report'), 0::bigint,
  'staff without report access never receive reports');
select is((select max(total_items) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, false, true, p_limit => 1)),
  (select max(total_items) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true, p_limit => 1))
  - (select max(total_items) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true, p_kind => 'report', p_limit => 1)),
  'and their total excludes reports');
select is((select count(*) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, false, p_limit => 200) where kind in ('attempt', 'metric')),
  0::bigint, 'staff without score access never receive test attempts or metrics');
select is((select max(total_items) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, false, p_limit => 1)),
  (select max(total_items) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true, p_limit => 1))
  - (select max(total_items) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true, p_kind => 'attempt', p_limit => 1))
  - (select max(total_items) from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true, p_kind => 'metric', p_limit => 1)),
  'and their total excludes test attempts and metrics');
select is((select bool_and(learning_used is null) from private.staff_parent_portal_preview_details(
  'easy', pg_temp.pid(10), pg_temp.fam(31), true, false, true, p_limit => 1)), true,
  'without report access the guardian learning usage is hidden');
select is((select bool_and(learning_used is null) from private.staff_parent_portal_preview_details(
  'easy', pg_temp.pid(10), pg_temp.fam(31), true, true, false, p_limit => 1)), true,
  'without score access the guardian learning usage is hidden');
select is((select (active_releases, hidden_releases)::text from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), false, false, false, p_search => null, p_limit => 100, p_offset => 0)
  where verification_id = pg_temp.fam(31)), '(0,0)',
  'family release counts include no kind the caller may not see');
select is((select active_releases from private.staff_parent_portal_families(
  'easy', pg_temp.pid(10), true, true, false, p_search => null, p_limit => 100, p_offset => 0)
  where verification_id = pg_temp.fam(31)),
  (select count(*) from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam(31))
   where release_state = 'published' and kind in ('report', 'invoice')),
  'with report and invoice access only those releases are counted');
select throws_ok($$select * from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, null, true)$$, '22023', null, 'a null report flag is refused');
select throws_ok($$select * from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, null)$$, '22023', null, 'a null score flag is refused');

-- The kind flags have no defaults: a caller that does not say which kinds it may see fails.
select throws_ok($$select * from private.staff_parent_portal_families('easy', pg_temp.pid(10))$$,
  '42883', null, 'families cannot be listed without the kind flags');
select throws_ok($$select * from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10),
  pg_temp.fam(31))$$, '42883', null, 'a preview cannot be read without the kind flags');

-- OB-7: missing, null, revoked, or foreign-workspace verifications raise P0002.
select throws_ok($$select * from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.pid(999))$$,
  'P0002', null, 'preview raises P0002 for an unknown verification');
select throws_ok($$select * from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.pid(999), true, true, true)$$,
  'P0002', null, 'preview details raises P0002 for an unknown verification');
select throws_ok($$select * from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), null, true, true, true)$$,
  'P0002', null, 'preview details raises P0002 for a null verification');

-- Withdrawal stays possible when the portal is switched off.
select is((select count(*) from private.parent_portal_releases
  where verification_id = pg_temp.fam(31) and revoked_at is null), 50::bigint,
  'fifty releases are active before the portal is switched off');
reset role;
update private.parent_portal_partners set enabled = false where ws_id = pg_temp.pid(10);
set local role service_role;
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(31),
  (select id from private.parent_portal_releases
   where verification_id = pg_temp.fam(31) and metric_id = pg_temp.pid(56)),
  pg_temp.pid(1))$$, 'staff can still withdraw one item');
select lives_ok($$select private.staff_parent_portal_revoke_family('easy', pg_temp.pid(10), pg_temp.fam(31),
  pg_temp.pid(1))$$, 'staff can still stop sharing with the family');
select is((select count(*) from private.parent_portal_releases
  where verification_id = pg_temp.fam(31) and revoked_at is null), 0::bigint,
  'every release is withdrawn');

-- OB-7: once enabled again, previewing a revoked or cross-workspace family raises P0002,
-- while listing families skips revoked rows cleanly.
reset role;
update private.parent_portal_partners set enabled = true where ws_id = pg_temp.pid(10);
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('other-partner', pg_temp.pid(20), true);
set local role service_role;
select throws_ok($$select * from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam(31))$$,
  'P0002', null, 'preview raises P0002 for a revoked family');
select throws_ok($$select * from private.staff_parent_portal_preview_details('easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true)$$,
  'P0002', null, 'preview details raises P0002 for a revoked family');
select is((select count(*) from private.staff_parent_portal_families('easy', pg_temp.pid(10), true, true, true)
  where revoked_at is not null), 1::bigint,
  'family listing skips preview on revoked families without raising P0002');
select is((select status from public.put_workspace_secret_config(pg_temp.pid(20), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education in workspace 20 for cross-workspace check');
select throws_ok($$select * from private.staff_parent_portal_preview('other-partner', pg_temp.pid(20), pg_temp.fam(33))$$,
  'P0002', null, 'preview raises P0002 for another workspace verification');
select throws_ok($$select * from private.staff_parent_portal_preview_details('other-partner', pg_temp.pid(20), pg_temp.fam(33), true, true, true)$$,
  'P0002', null, 'preview details raises P0002 for another workspace verification');

reset role;
select * from finish();
rollback;
