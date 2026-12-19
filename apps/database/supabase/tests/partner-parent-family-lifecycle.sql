-- Combined cross-interface pgTAP proof for staff publication + parent readback.
-- Synthetic data only; rolls back cleanly.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(38);
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.fid(n integer) returns uuid
language sql immutable strict as $$
  select ('a73a0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.portal(actor integer, handle uuid default null)
returns jsonb language sql stable security invoker as $$
  select private.read_partner_parent_portal('easy', pg_temp.fid(actor), handle)
$$;
create function pg_temp.fam(link_n integer) returns uuid language sql stable as $$
  select id from private.parent_portal_verifications
  where link_id = pg_temp.fid(link_n) and partner = 'easy'
$$;
create function pg_temp.prev(link_n integer, p_kind text)
returns table (digest text, release_id uuid, release_state text)
language sql stable as $$
  select digest, release_id, release_state
  from private.staff_parent_portal_preview('easy', pg_temp.fid(10), pg_temp.fam(link_n))
  where kind = p_kind
$$;
grant execute on function pg_temp.fid(integer), pg_temp.portal(integer, uuid),
  pg_temp.fam(integer), pg_temp.prev(integer, text) to service_role;

-- Actors: staff 1, parent 2, other parent 3, student A (4), student B (5).
insert into auth.users (id, raw_app_meta_data)
select pg_temp.fid(n), '{}' from generate_series(1, 5) n;
insert into public.users (id, display_name)
values (pg_temp.fid(1), 'Staff One'), (pg_temp.fid(2), 'Parent Two'),
  (pg_temp.fid(3), 'Parent Three'), (pg_temp.fid(4), 'Student Four'), (pg_temp.fid(5), 'Student Five')
on conflict (id) do update set display_name = excluded.display_name;

insert into public.workspaces (id, name, creator_id, personal, deleted)
values (pg_temp.fid(10), 'EASY Synthetic', pg_temp.fid(1), false, false);
insert into public.workspace_users (id, ws_id, display_name, note) values
  (pg_temp.fid(11), pg_temp.fid(10), 'Bảo', 'internal note'),
  (pg_temp.fid(12), pg_temp.fid(10), 'Anh', 'internal note');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id) values
  (pg_temp.fid(10), pg_temp.fid(4), pg_temp.fid(11)),
  (pg_temp.fid(10), pg_temp.fid(5), pg_temp.fid(12))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;

insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values
  (pg_temp.fid(31), pg_temp.fid(10), pg_temp.fid(2), pg_temp.fid(4), pg_temp.fid(11), 'active', now()),
  (pg_temp.fid(32), pg_temp.fid(10), pg_temp.fid(2), pg_temp.fid(5), pg_temp.fid(12), 'active', now()),
  (pg_temp.fid(33), pg_temp.fid(10), pg_temp.fid(3), pg_temp.fid(4), pg_temp.fid(11), 'active', now());
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('easy', pg_temp.fid(10), true);

-- Course + all 4 item kinds for Student A (contact 11, platform user 4).
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.fid(50), pg_temp.fid(10), 'Math Class', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.fid(50), pg_temp.fid(11), 'STUDENT');

insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, manager_instruction, updated_at,
   generation_status, report_approval_status, approved_at, approved_by, delivery_status, delivered_at)
values (pg_temp.fid(51), pg_temp.fid(11), pg_temp.fid(50), 'December Report',
  'Great progress', 'Keep practicing', 9.5, 'Staff private instruction', now(),
  'ready', 'APPROVED', now(), pg_temp.fid(11), 'sent', now());

insert into public.course_tests (id, course_id, name, is_published, is_score_published)
values (pg_temp.fid(54), pg_temp.fid(50), 'Midterm Quiz', true, true);
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score)
values (pg_temp.fid(55), pg_temp.fid(54), pg_temp.fid(4), now(), 8.5);

insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.fid(56), pg_temp.fid(10), pg_temp.fid(50), 'Homework Mark', 'points');
insert into public.user_indicators (user_id, indicator_id, value)
values (pg_temp.fid(11), pg_temp.fid(56), 7.5);

insert into private.workspace_wallets (id, ws_id, name, currency)
values (pg_temp.fid(60), pg_temp.fid(10), 'Tuition Wallet', 'VND');
insert into public.transaction_categories (id, ws_id, name, is_expense)
values (pg_temp.fid(61), pg_temp.fid(10), 'Tuition', false);
insert into public.finance_invoices
  (id, ws_id, wallet_id, category_id, customer_id, price, total_diff, paid_amount, note, notice, created_at)
values (pg_temp.fid(62), pg_temp.fid(10), pg_temp.fid(60), pg_temp.fid(61),
  pg_temp.fid(11), 2000000, -100000, 500000, 'Internal note', 'Internal notice', now());

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.fid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education in synthetic workspace');

-- 1. Verify parent 2 for child A (link 31) and child B (link 32), plus parent 3 for child A (link 33).
select isnt(private.staff_parent_portal_verify('easy', pg_temp.fid(10), pg_temp.fid(31), pg_temp.fid(1)),
  null, 'verify parent 2 for child A');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.fid(10), pg_temp.fid(32), pg_temp.fid(1)),
  null, 'verify parent 2 for child B');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.fid(10), pg_temp.fid(33), pg_temp.fid(1)),
  null, 'verify parent 3 for child A');

select is(jsonb_array_length(pg_temp.portal(2)->'children'), 2, 'parent 2 sees both verified children');
select is((select array_agg(kind order by kind) from private.staff_parent_portal_preview(
  'easy', pg_temp.fid(10), pg_temp.fam(31))),
  array['attempt','invoice','metric','report'], 'preview surfaces all 4 item kinds');
select is((select array_agg(distinct release_state) from private.staff_parent_portal_preview(
  'easy', pg_temp.fid(10), pg_temp.fam(31))),
  array['unpublished'], 'all 4 items start unpublished');
select is((select array[result,feedback] from private.staff_parent_portal_preview_details(
  'easy', pg_temp.fid(10), pg_temp.fam(31), true, true, true) where kind = 'report'),
  array['Great progress','Keep practicing'], 'staff preview includes the exact parent-visible body and feedback');

-- 2. Selective batch publish of all 4 items for parent 2 / child A in one atomic call.
select is(private.staff_parent_portal_publish(
  'easy', pg_temp.fid(10), pg_temp.fam(31), pg_temp.fid(1),
  (select jsonb_agg(jsonb_build_object('kind', kind, 'id', source_id, 'digest', digest))
   from private.staff_parent_portal_preview('easy', pg_temp.fid(10), pg_temp.fam(31)))
), 4, 'staff publish all 4 previewed items atomically');

-- Parent 2 reads back all 3 learning items + 1 invoice; parent 3 (other guardian of same child) still sees nothing!
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31))->'results'), 3,
  'parent 2 reads report, attempt and metric');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31))->'invoices'), 1,
  'parent 2 reads published invoice');
select is(pg_temp.portal(2, pg_temp.fam(31))->'invoices'->0->>'amount', '1900000',
  'invoice amount reflects price + total_diff');
select is(pg_temp.portal(2, pg_temp.fam(31))->'invoices'->0->>'paidAmount', '500000',
  'invoice paidAmount matches initial payment');
select is(pg_temp.portal(3, pg_temp.fam(33)) - 'child', '{"results":[],"invoices":[]}'::jsonb,
  'separate guardian of same child does not inherit releases');
select is((select active_releases from private.staff_parent_portal_families('easy', pg_temp.fid(10), true, true, true)
  where link_id = pg_temp.fid(31)), 4::bigint, 'families view reports 4 active releases');

-- 3. Mutate mark, payment, attempt score, and report content/revision.
-- Record old digests first to verify stale-digest 40001 refusal.
reset role;
create temp table pg_temp.old_digests as
  select kind, source_id, digest
  from private.staff_parent_portal_preview('easy', pg_temp.fid(10), pg_temp.fam(31));
grant select on pg_temp.old_digests to service_role;

update public.user_indicators set value = 9.25 where indicator_id = pg_temp.fid(56);
update public.finance_invoices set paid_amount = 1900000 where id = pg_temp.fid(62);
update public.course_test_attempts set score = 9.75 where id = pg_temp.fid(55);
update private.external_user_monthly_reports
  set content = 'Updated progress', score = 10
  where id = pg_temp.fid(51);
set local role service_role;

-- All 4 mutated items immediately hide from parent readback!
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31))->'results'), 0,
  'changed report, attempt and mark all hide immediately from parent');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31))->'invoices'), 0,
  'changed invoice hides immediately from parent');
select is((select array_agg(release_state order by kind) from private.staff_parent_portal_preview(
  'easy', pg_temp.fid(10), pg_temp.fam(31))),
  array['changed','changed','changed','changed'], 'preview flags all 4 items as changed');

-- Publishing with stale digests must fail atomically with 40001 and write nothing.
select throws_ok($$
  select private.staff_parent_portal_publish(
    'easy', pg_temp.fid(10), pg_temp.fam(31), pg_temp.fid(1),
    jsonb_build_array(
      (select jsonb_build_object('kind', kind, 'id', source_id, 'digest', digest)
       from private.staff_parent_portal_preview('easy', pg_temp.fid(10), pg_temp.fam(31)) where kind = 'metric'),
      (select jsonb_build_object('kind', kind, 'id', source_id, 'digest', digest)
       from pg_temp.old_digests where kind = 'invoice')
    )
  )
$$, '40001', null, 'mixed batch with one stale digest fails atomically with 40001');
select is((select release_state from pg_temp.prev(31, 'metric')), 'changed',
  'rolled-back batch leaves valid sibling item unpublished/changed');

-- 4. Staff republish changed mark + invoice + attempt + report with fresh digests.
select is(private.staff_parent_portal_publish(
  'easy', pg_temp.fid(10), pg_temp.fam(31), pg_temp.fid(1),
  (select jsonb_agg(jsonb_build_object('kind', kind, 'id', source_id, 'digest', digest))
   from private.staff_parent_portal_preview('easy', pg_temp.fid(10), pg_temp.fam(31)))
), 4, 'staff republish all 4 updated items with fresh digests');

select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31))->'results'), 3,
  'parent sees all 3 republished learning items');
select is((select elem->>'grade' from jsonb_array_elements(pg_temp.portal(2, pg_temp.fam(31))->'results') elem
  where elem->>'title' = 'Homework Mark'), '9.25', 'parent reads updated mark');
select is((select elem->>'grade' from jsonb_array_elements(pg_temp.portal(2, pg_temp.fam(31))->'results') elem
  where elem->>'title' = 'Midterm Quiz'), '9.75', 'parent reads updated test score');
select is((select elem->>'result' from jsonb_array_elements(pg_temp.portal(2, pg_temp.fam(31))->'results') elem
  where elem->>'title' = 'December Report'), 'Updated progress', 'parent reads updated monthly report');
select is(pg_temp.portal(2, pg_temp.fam(31))->'invoices'->0->>'paidAmount', '1900000',
  'parent reads updated invoice payment');

-- 5. Single item withdraw (metric and invoice) preserves other active releases.
select lives_ok($$
  select private.staff_parent_portal_revoke_release('easy', pg_temp.fid(10), pg_temp.fam(31),
    (select release_id from pg_temp.prev(31, 'metric')), pg_temp.fid(1))
$$, 'withdraw single metric release');
select lives_ok($$
  select private.staff_parent_portal_revoke_release('easy', pg_temp.fid(10), pg_temp.fam(31),
    (select release_id from pg_temp.prev(31, 'invoice')), pg_temp.fid(1))
$$, 'withdraw single invoice release');

select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31))->'results'), 2,
  'withdrawn metric omitted while report and attempt remain visible');
select is(jsonb_array_length(pg_temp.portal(2, pg_temp.fam(31))->'invoices'), 0,
  'withdrawn invoice omitted');
select is((select release_state from pg_temp.prev(31, 'metric')), 'revoked',
  'withdrawn metric shows revoked in preview');
select is((select release_state from pg_temp.prev(31, 'invoice')), 'revoked',
  'withdrawn invoice shows revoked in preview');

-- 6. Revoke whole family (link 31) while keeping sibling child B (link 32) intact.
select lives_ok($$
  select private.staff_parent_portal_revoke_family('easy', pg_temp.fid(10), pg_temp.fam(31), pg_temp.fid(1))
$$, 'revoke family for child A');
select is(pg_temp.portal(2, pg_temp.fam(31)), '{"child":null}'::jsonb,
  'revoked family child detail returns null');
select is(jsonb_array_length(pg_temp.portal(2)->'children'), 1,
  'parent 2 still sees sibling verified child B only');
select is((select count(*) from private.parent_portal_releases
  where verification_id = pg_temp.fam(31) and revoked_at is null), 0::bigint,
  'all releases for revoked family have revoked_at set');

-- 7. Re-verify family restores consent only, never old releases.
select isnt(private.staff_parent_portal_verify('easy', pg_temp.fid(10), pg_temp.fid(31), pg_temp.fid(1)),
  null, 'staff re-verify revoked family');
select is(pg_temp.portal(2, pg_temp.fam(31)) - 'child', '{"results":[],"invoices":[]}'::jsonb,
  're-verified family sees zero old releases until newly published');

reset role;
select * from finish();
rollback;
