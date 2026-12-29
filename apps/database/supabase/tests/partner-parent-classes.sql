-- Publishing by class: what each class lists, approval without an email,
-- homework marks and details at publication.
-- Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a77c0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam(p_link integer) returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(p_link)
$$;
create function pg_temp.families(p_group integer, p_invoices boolean default true,
  p_reports boolean default true, p_scores boolean default true)
returns jsonb language sql stable as $$
  select private.staff_parent_portal_class('easy', pg_temp.pid(10), pg_temp.pid(p_group),
    p_invoices, p_reports, p_scores, false, false, false, null, pg_temp.pid(1)) -> 'families'
$$;
-- The items of one parent link in a class, by title or invoice number.
create function pg_temp.items(p_group integer, p_link integer) returns table (n integer, item jsonb)
language sql stable as $$
  select right(i ->> 'source_id', 12)::integer, i
  from jsonb_array_elements(pg_temp.families(p_group)) f, jsonb_array_elements(f -> 'items') i
  where f ->> 'linkId' = pg_temp.pid(p_link)::text
$$;
create function pg_temp.publish(p_link integer, p_sources integer[], p_scores boolean default true)
returns integer language sql volatile as $$
  select (private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10), pg_temp.fam(p_link),
    pg_temp.pid(1), (select jsonb_agg(jsonb_build_object('kind', item->>'kind', 'id', item->>'source_id',
      'expectedVersion', item->>'expectedVersion', 'digest', item->>'digest', 'attachmentDigest', item->>'attachmentDigest'))
      from (select distinct on (n) n,item from (select * from pg_temp.items(50,p_link)
        union all select * from pg_temp.items(51,p_link)) choices where n = any(p_sources)) chosen),
      p_scores, false, false)->>'published')::integer
$$;
select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values
  ('private.parent_portal_review_digest(text,timestamptz,uuid)'),
  ('private.staff_parent_portal_preview_checked(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer)'),
  ('private.staff_parent_portal_publish_checked(text,uuid,uuid,uuid,jsonb)'),
  ('private.parent_portal_is_homework(text)'),
  ('private.parent_portal_classes(uuid,uuid)'),
  ('private.staff_parent_portal_classes(text,uuid)'),
  ('private.staff_parent_portal_class(text,uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],uuid)'),
  ('private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean)')) fns(f);
select is(has_function_privilege('service_role', f, 'execute'), callable, 'service role and ' || f)
from (values
  ('private.parent_portal_is_homework(text)', false),
  ('private.parent_portal_classes(uuid,uuid)', false),
  ('private.staff_parent_portal_classes(text,uuid)', true),
  ('private.staff_parent_portal_class(text,uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],uuid)', true),
  ('private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean)', true))
  fns(f, callable);

select is(private.parent_portal_is_homework(label), expected, 'homework: ' || coalesce(label, 'null'))
from (values ('BTVN Unit 3', true), ('Bài tập về nhà', true), ('bai tap tuan 2', true),
  ('Homework 1', true), (normalize('Bài tập', nfd), true), ('Midterm test', false),
  ('Speaking', false), ('Kiểm tra 15 phút', false), ('XBTVNX', false), (null, false)) t(label, expected);

-- Staff 1, parents 2 and 3, students 4 to 7. Classes 50 and 51 are listed;
-- 52 is archived, 53 is a guest group and 54 belongs to workspace 20.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 7) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 7) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted, timezone)
select pg_temp.pid(n), 'Tenant ' || n, pg_temp.pid(1), false, false, 'Asia/Ho_Chi_Minh'
from (values (10), (20)) t(n);
insert into public.workspace_secrets (ws_id, name, value) values (pg_temp.pid(10), 'ENABLE_EDUCATION', 'true');
insert into private.parent_portal_partners (partner, ws_id, enabled) values ('easy', pg_temp.pid(10), true);
insert into public.workspace_users (id, ws_id, display_name)
select pg_temp.pid(n), pg_temp.pid(10), name
from (values (14, 'Sam'), (15, 'Mia'), (16, 'Kim'), (17, 'Lee')) t(n, name);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
select pg_temp.pid(10), pg_temp.pid(n), pg_temp.pid(n + 10) from generate_series(4, 6) n
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
select pg_temp.pid(link), pg_temp.pid(10), pg_temp.pid(parent), pg_temp.pid(student),
  pg_temp.pid(student + 10), 'active', now()
from (values (31, 2, 4), (32, 3, 5), (33, 2, 6)) t(link, parent, student);
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest, archived)
select pg_temp.pid(n), pg_temp.pid(ws), name, true, guest, old
from (values (50, 10, 'Math', false, false), (51, 10, 'Art', false, false), (52, 10, 'Old', false, true),
  (53, 10, 'Trial', true, false), (54, 20, 'Other', false, false)) t(n, ws, name, guest, old);
-- Sam studies Math and Art, Mia and Lee study Math, Kim is only in the old class.
insert into public.workspace_user_groups_users (group_id, user_id, role)
select pg_temp.pid(g), pg_temp.pid(u), 'STUDENT'
from (values (50, 14), (51, 14), (50, 15), (50, 17), (52, 16), (53, 14)) t(g, u);

select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(31), pg_temp.pid(1)),
  null, 'Sam''s parent is verified');

insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, period_start, period_end, updated_at,
   generation_status, report_approval_status, approved_at, approved_by, delivery_status)
select pg_temp.pid(n), pg_temp.pid(14), pg_temp.pid(50), 'Report ' || n, 'Done', 'Good', 8,
  '2026-11-01'::date + (n - 60) * interval '1 month', '2026-11-30', now(), 'ready',
  state::public.approval_status, case when state = 'APPROVED' then now() end,
  case when state = 'APPROVED' then pg_temp.pid(14) end, 'draft'
from (values (60, 'APPROVED')) t(n, state);
insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, period_start, period_end, updated_at,
   generation_status, report_approval_status)
values (pg_temp.pid(61), pg_temp.pid(14), pg_temp.pid(50), 'Report 61', 'Done', 'Good', 8,
  '2026-12-01', '2026-12-31', now(), 'ready', 'PENDING');
insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
select pg_temp.pid(n), pg_temp.pid(10), pg_temp.pid(g), name, 'points'
from (values (70, 50, 'Unit 3'), (71, 50, 'Midterm'), (72, 51, 'BTVN 1')) t(n, g, name);
insert into private.user_group_metric_categories (id, ws_id, name)
values (pg_temp.pid(79), pg_temp.pid(10), 'Bài tập về nhà');
insert into private.user_group_metric_category_links (category_id, metric_id)
values (pg_temp.pid(79), pg_temp.pid(70));
insert into public.user_indicators (user_id, indicator_id, value)
select pg_temp.pid(14), pg_temp.pid(n), 8 from generate_series(70, 72) n;
-- Lee teaches Math, then moves to Art. Mia studies Math only.
savepoint reassigned;
insert into public.workspace_members(ws_id,user_id,type)
values (pg_temp.pid(10),pg_temp.pid(7),'MEMBER') on conflict do nothing;
insert into public.workspace_default_permissions(ws_id,permission,enabled,member_type) values
  (pg_temp.pid(10),'manage_users',false,'MEMBER'),
  (pg_temp.pid(10),'view_user_groups_reports',true,'MEMBER'),
  (pg_temp.pid(10),'send_user_group_report_emails',true,'MEMBER'),
  (pg_temp.pid(10),'view_user_groups_scores',true,'MEMBER'),
  (pg_temp.pid(10),'update_user_groups_scores',true,'MEMBER')
on conflict (ws_id,permission,member_type) do update set enabled=excluded.enabled;
insert into public.workspace_user_linked_users(ws_id,platform_user_id,virtual_user_id)
values (pg_temp.pid(10),pg_temp.pid(7),pg_temp.pid(17))
on conflict (platform_user_id,ws_id) do update set virtual_user_id=excluded.virtual_user_id;
update public.workspace_user_groups_users set role='TEACHER'
where group_id=pg_temp.pid(50) and user_id=pg_temp.pid(17);
select private.staff_parent_portal_verify('easy',pg_temp.pid(10),pg_temp.pid(32),pg_temp.pid(1));
create function pg_temp.stale_send(f uuid, metric integer) returns jsonb language sql volatile as $$
  select private.staff_parent_portal_publish_with_details('easy',pg_temp.pid(10),f,pg_temp.pid(7),
    jsonb_build_array(jsonb_build_object('kind','metric','id',pg_temp.pid(metric),
      'expectedVersion',pg_temp.pid(999),'digest',repeat('0',64))),false,false,false)
$$;
select throws_ok($$select pg_temp.stale_send(pg_temp.fam(32),70)$$,'40001','parent_portal_preview_stale',
  'a current teacher can learn that the preview is stale');
delete from public.workspace_user_groups_users where group_id=pg_temp.pid(50) and user_id=pg_temp.pid(17);
insert into public.workspace_user_groups_users(group_id,user_id,role)
values (pg_temp.pid(51),pg_temp.pid(17),'TEACHER');
select is(private.parent_portal_staff_groups(pg_temp.pid(10),pg_temp.pid(7),array['metric'],null),
  array[pg_temp.pid(51)],'teacher now has only Art');
select throws_ok($$select pg_temp.stale_send(pg_temp.fam(32),72)$$,'P0002','parent_portal_family_unavailable',
  'a current Art metric does not reveal a Math family');
select throws_ok($$select pg_temp.stale_send(pg_temp.pid(999),72)$$,'P0002','parent_portal_family_unavailable',
  'an unknown family gives the same refusal');
select throws_ok($$select private.staff_parent_portal_comment('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(7),'metric',pg_temp.pid(70),'test')$$,'P0002','parent_portal_family_unavailable','cannot edit former class');
select throws_ok(format('select private.staff_parent_portal_share_comment(''easy'',%L,%L,%L,''metric'',%L,%L)',
  pg_temp.pid(10),pg_temp.fam(31),pg_temp.pid(7),pg_temp.pid(70),body),
  'P0002','parent_portal_family_unavailable','cannot share or stop a former class comment')
from (values ('test'),(null::text)) t(body);
update public.workspace_default_permissions set enabled=false
where ws_id=pg_temp.pid(10) and member_type='MEMBER' and permission='update_user_groups_scores';
select throws_ok($$select private.staff_parent_portal_comment('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(7),'metric',pg_temp.pid(72),'test')$$,'42501','parent_portal_forbidden',
  'a teacher who lost score update rights cannot edit a current class comment');
select throws_ok($$select private.staff_parent_portal_share_comment('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(7),'metric',pg_temp.pid(72),null)$$,'42501','parent_portal_forbidden',
  'stopping a shared comment also checks score update rights');
create temporary table previous_family as select pg_temp.fam(32) id;
select private.staff_parent_portal_revoke_family('easy',pg_temp.pid(10),pg_temp.fam(32),pg_temp.pid(1));
select throws_ok($$select pg_temp.stale_send(id,72) from previous_family$$,'P0002','parent_portal_family_unavailable',
  'a revoked family gives the same refusal');
update public.workspace_default_permissions set enabled=true
where ws_id=pg_temp.pid(10) and member_type='MEMBER' and permission='update_user_groups_scores';
insert into public.workspace_user_groups_users(group_id,user_id,role)
values (pg_temp.pid(50),pg_temp.pid(17),'TEACHER');
select is(pg_temp.publish(31,array[70,71,72]),3,'publish marks in both classes');
select private.staff_parent_portal_comment('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(7),'metric',pg_temp.pid(70),'Math only');
select private.staff_parent_portal_share_comment('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(7),'metric',pg_temp.pid(70),'Math only');
create function pg_temp.teacher_class(g integer) returns jsonb language sql stable as $$
  select private.staff_parent_portal_class('easy',pg_temp.pid(10),pg_temp.pid(g),
    false,true,true,false,false,false,null,pg_temp.pid(7))
$$;
select ok(pg_temp.teacher_class(50)::text like '%Math only%', 'current Math teacher sees the shared comment');
delete from public.workspace_user_groups_users where group_id=pg_temp.pid(50) and user_id=pg_temp.pid(14);
select ok(pg_temp.teacher_class(51)::text like '%'||pg_temp.pid(72)::text||'%'
  and pg_temp.teacher_class(51)::text not like '%Math only%'
  and pg_temp.teacher_class(51)::text not like '%'||pg_temp.pid(70)::text||'%',
  'Art still has Art marks but not former Math marks or their shared comments');
select private.staff_parent_portal_revoke_release('easy',pg_temp.pid(10),pg_temp.fam(31),
  (select id from private.parent_portal_releases where metric_id=pg_temp.pid(71)),pg_temp.pid(1));
create temporary table denied_cases as
  select pg_temp.fam(31) as family,id as release,case when revoked_at is null then 'active' else 'withdrawn' end as label
  from private.parent_portal_releases where metric_id in (pg_temp.pid(71),pg_temp.pid(72))
  union all select id,pg_temp.pid(998),'revoked family' from previous_family
  union all select pg_temp.pid(997),pg_temp.pid(998),'unknown';
create function pg_temp.teacher_within(f uuid,r uuid) returns boolean language sql stable as $$
  select private.staff_parent_portal_within('easy',pg_temp.pid(10),f,
    jsonb_build_array(jsonb_build_object('releaseId',r,'allowedKinds',array['metric'])),
    array[pg_temp.pid(50),pg_temp.pid(51)],pg_temp.pid(7))
$$;
select ok(pg_temp.teacher_within(family,release),'the current teacher can access the active release')
from denied_cases where label='active';
update public.workspace_users set archived_until=now()+interval '1 day' where id=pg_temp.pid(17);
select ok(not pg_temp.teacher_within(family,release),'temporarily archived teacher denied '||label) from denied_cases;
update public.workspace_users set archived=true, archived_until=null where id=pg_temp.pid(17);
select ok(exists (select from public.workspace_user_groups_users
  where group_id=pg_temp.pid(51) and user_id=pg_temp.pid(17) and role='TEACHER')
  and public.has_workspace_permission(pg_temp.pid(10),pg_temp.pid(7),'update_user_groups_scores')
  and public.has_workspace_permission(pg_temp.pid(10),pg_temp.pid(7),'send_user_group_report_emails'),
  'archived teacher retains assignment and workspace rights in this fixture');
select is(private.staff_parent_portal_scoped_classes('easy',pg_temp.pid(10),pg_temp.pid(7))->'classes',
  '[]'::jsonb,'archived teachers cannot see linked counts');
select ok(not pg_temp.teacher_within(family,release),'archived teacher denied '||label) from denied_cases;
select throws_ok(format('select private.staff_parent_portal_revoke_release(''easy'',%L,%L,%L,%L)',
  pg_temp.pid(10),family,release,pg_temp.pid(7)),'P0002','parent_portal_release_unavailable','withdraw '||label)
from denied_cases;
select throws_ok(format('select private.staff_parent_portal_undo_release(''easy'',%L,%L,%L,%L,%L)',
  pg_temp.pid(10),family,release,pg_temp.pid(7),pg_temp.pid(999)),
  '42501','parent_portal_undo_unconfirmed','stale undo '||label) from denied_cases;
select throws_ok(format('select private.staff_parent_portal_comment(''easy'',%L,%L,%L,''metric'',%L,''hidden'')',
  pg_temp.pid(10),family,pg_temp.pid(7),pg_temp.pid(72)),
  'P0002','parent_portal_family_unavailable','comment '||label) from denied_cases;
select throws_ok(format('select private.staff_parent_portal_share_comment(''easy'',%L,%L,%L,''metric'',%L,null)',
  pg_temp.pid(10),family,pg_temp.pid(7),pg_temp.pid(72)),
  'P0002','parent_portal_family_unavailable','stop '||label) from denied_cases;
select is((select count(*) from private.parent_portal_releases where metric_id=pg_temp.pid(72)
  and revoked_at is null),1::bigint,'active release unchanged');
select ok(not exists (select from private.parent_portal_exam_comments where metric_id=pg_temp.pid(72)),
  'no comment written');
rollback to savepoint reassigned;

select throws_ok(format('select private.parent_portal_publish_reviewed(''easy'',%L,%L,%L,%L::jsonb)',
  pg_temp.pid(10),pg_temp.fam(31),pg_temp.pid(1),
  jsonb_build_array(jsonb_build_object('kind','metric','id',pg_temp.pid(70)) || invalid)),
  '22023','parent_portal_items_invalid','rejects withdrawal fields and nonboolean include flags')
from (values ('{"releaseId":null}'::jsonb),('{"allowedKinds":[]}'),('{"includePosts":"t"}'),
  ('{"includeAttendance":1}'),('{"includeScores":null}')) t(invalid);

insert into private.workspace_wallets (id, ws_id, name, currency)
values (pg_temp.pid(80), pg_temp.pid(10), 'Wallet', 'VND');
insert into public.transaction_categories (id, ws_id, name, is_expense)
values (pg_temp.pid(81), pg_temp.pid(10), 'Fees', false);
insert into public.finance_invoices (id, ws_id, wallet_id, category_id, customer_id, price, total_diff, paid_amount, created_at)
select pg_temp.pid(n), pg_temp.pid(10), pg_temp.pid(80), pg_temp.pid(81), pg_temp.pid(14), 100, 0, 0, now()
from generate_series(82, 83) n;
insert into public.finance_invoice_user_groups (invoice_id, user_group_id)
values (pg_temp.pid(82), pg_temp.pid(51));

select is(private.staff_parent_portal_classes('easy', pg_temp.pid(10)), jsonb_build_object(
  'classes', jsonb_build_array(
    jsonb_build_object('id', pg_temp.pid(51), 'name', 'Art', 'published', true, 'students', 1, 'linked', 1),
    jsonb_build_object('id', pg_temp.pid(50), 'name', 'Math', 'published', true, 'students', 3, 'linked', 1)),
  'unclassed', 1), 'current classes with their linked students, and the one family outside them');
select is((select jsonb_agg(jsonb_build_array(n, item -> 'result', item -> 'feedback') order by n)
  from pg_temp.items(50, 31) where n in (60, 70)),
  jsonb_build_array(jsonb_build_array(60, 'Done', 'Good'), jsonb_build_array(70, null, null)),
  'staff read a report''s own words before sending it');
select throws_ok($$select private.staff_parent_portal_classes('easy', pg_temp.pid(20))$$,
  '0A000', null, 'another workspace has no portal');
select throws_ok($$select private.staff_parent_portal_class('easy', pg_temp.pid(20), pg_temp.pid(54), true, true, true)$$,
  '0A000', null, 'or class list');
select throws_ok(format('select pg_temp.families(%s)', n), 'P0002', null, 'class ' || n || ' is not listed')
from (values (52), (53), (54), (99)) t(n);

select is((select jsonb_agg(jsonb_build_array(f ->> 'childName', f ->> 'linkId' is not null,
    f ->> 'verificationId' is not null, f -> 'eligible')) from jsonb_array_elements(pg_temp.families(50)) f),
  '[["Lee",false,false,false],["Mia",true,false,true],["Sam",true,true,true]]'::jsonb,
  'students without a parent, waiting for verification and ready');
select is((select jsonb_agg(f ->> 'childName') from jsonb_array_elements(
    private.staff_parent_portal_class('easy', pg_temp.pid(10), null, true, true, true) -> 'families') f),
  '["Kim"]'::jsonb, 'the family of a student in no listed class');
select is((select f -> 'items' from jsonb_array_elements(pg_temp.families(50)) f where f ->> 'childName' = 'Mia'),
  '[]'::jsonb, 'nothing is listed before the parent is verified');

select results_eq($$select n from pg_temp.items(50, 31) order by n$$,
  array[60, 70, 71, 83], 'the class lists its own items and the invoice for no class');
select results_eq($$select n from pg_temp.items(51, 31) order by n$$,
  array[72, 82, 83], 'so does the student''s other class');
select results_eq($$select n from pg_temp.items(50, 31) where (item ->> 'homework')::boolean$$,
  array[70], 'a homework category marks homework');
select results_eq($$select n from pg_temp.items(51, 31) where (item ->> 'homework')::boolean$$,
  array[72], 'and so does the name');
select is((select item ->> 'month' from pg_temp.items(50, 31) where n = 60), '2026-11',
  'a report belongs to its period');
select is((select f -> 'pending' from jsonb_array_elements(pg_temp.families(50)) f where f ->> 'childName' = 'Sam'),
  jsonb_build_array(jsonb_build_object('kind', 'report', 'id', pg_temp.pid(61), 'title', 'Report 61',
    'month', '2026-12', 'day', null, 'reason', 'pending')),
  'a report waiting for approval is named, not offered');
select is((select jsonb_agg(distinct i ->> 'kind') from jsonb_array_elements(
    pg_temp.families(50, false, false, true)) f, jsonb_array_elements(f -> 'items') i), '["metric"]'::jsonb,
  'kinds staff cannot see are left out');
select is((select jsonb_build_array(f -> 'pending', f -> 'learningUsed', f -> 'invoicesUsed')
    from jsonb_array_elements(pg_temp.families(50, false, false, true)) f where f ->> 'childName' = 'Sam'),
  '[[],null,null]'::jsonb, 'along with their counts');

select is(private.read_partner_parent_portal('easy', pg_temp.pid(2), pg_temp.fam(31)) -> 'results',
  '[]'::jsonb, 'approval alone puts nothing on the family page');
select is(private.read_partner_parent_reports('easy', pg_temp.pid(2), pg_temp.fam(31)) -> 'reports',
  '[]'::jsonb, 'the approved report is absent from the report list before staff share it');
select is(private.read_partner_parent_reports('easy', pg_temp.pid(2), pg_temp.fam(31), pg_temp.pid(60)) -> 'report',
  'null'::jsonb, 'knowing the approved report ID gives no access before staff share it');

select throws_ok($$select private.staff_parent_portal_publish_with_details('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(1),jsonb_build_array(jsonb_build_object('kind','invoice','id',pg_temp.pid(82),
    'expectedVersion',item->>'expectedVersion','digest',item->>'digest','attachmentDigest',repeat('0',64))),false,false,false)
  from pg_temp.items(51,31) where n=82$$,'40001',null,'stale details are rejected');
create temp table original_class_plan on commit drop as
  select jsonb_build_array(jsonb_build_object('kind','report','id',pg_temp.pid(60),
    'expectedVersion',null,'digest',item->>'digest')) plan from pg_temp.items(50,31) where n=60;
select private.staff_parent_portal_revoke_family('easy',pg_temp.pid(10),pg_temp.fam(31),pg_temp.pid(1));
select private.staff_parent_portal_verify('easy',pg_temp.pid(10),pg_temp.pid(31),pg_temp.pid(1));
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy',pg_temp.pid(10),
  pg_temp.fam(31),pg_temp.pid(1),plan,false,false,false) from original_class_plan$$,'40001',null,
  're-verification invalidates the first class confirmation even with no prior release');
select ok(not exists(select from private.parent_portal_releases where report_id=pg_temp.pid(60)),
  'the previous verification never published this report');
-- Exercise the actual old site's detailed preview and publication names.
-- Roll back each scenario so a failed assertion cannot change the next case.
create function pg_temp.legacy_case(k text, n integer, reverify boolean)
returns boolean language plpgsql as $$
declare
  items jsonb;
  receipt uuid;
  blocked boolean := false;
begin
  begin
    if k='attempt' then
      insert into public.course_tests (id,course_id,name,is_published,is_score_published)
        values (pg_temp.pid(96),pg_temp.pid(50),'Quiz',true,true);
      insert into public.course_test_attempts (id,test_id,user_id,submitted_at,score)
        values (pg_temp.pid(n),pg_temp.pid(96),pg_temp.pid(4),now(),8.5);
    end if;
    select jsonb_build_array(jsonb_build_object('kind',p.kind,'id',p.source_id,'digest',p.digest))
      into strict items from private.staff_parent_portal_preview_details(
        'easy',pg_temp.pid(10),pg_temp.fam(31),true,true,true) p
      where p.kind=k and p.source_id=pg_temp.pid(n);
    if reverify then
      perform private.staff_parent_portal_revoke_family('easy',pg_temp.pid(10),pg_temp.fam(31),pg_temp.pid(1));
      perform private.staff_parent_portal_verify('easy',pg_temp.pid(10),pg_temp.pid(31),pg_temp.pid(1));
    else
      if private.staff_parent_portal_publish('easy',pg_temp.pid(10),pg_temp.fam(31),
          pg_temp.pid(1),items) is distinct from 1 then raise exception 'legacy send failed'; end if;
      select id into strict receipt from private.parent_portal_releases
        where verification_id=pg_temp.fam(31) and revoked_at is null;
      perform private.staff_parent_portal_revoke_release('easy',pg_temp.pid(10),pg_temp.fam(31),
        receipt,pg_temp.pid(1));
    end if;
    begin
      perform private.staff_parent_portal_publish('easy',pg_temp.pid(10),pg_temp.fam(31),
        pg_temp.pid(1),items);
    exception when sqlstate '40001' then
      blocked := not exists (select from private.parent_portal_releases
        where verification_id=pg_temp.fam(31) and revoked_at is null);
    end;
    raise exception using errcode='Z0012';
  exception when sqlstate 'Z0012' then return blocked;
  end;
end;
$$;
select ok(pg_temp.legacy_case(k,n,reverify),
  'legacy ' || k || case when reverify then ' rejects first send after reverification'
    else ' rejects lost reply after withdrawal' end)
from (values ('report',60),('attempt',97),('metric',70),('invoice',82)) sources(k,n)
cross join (values (true),(false)) cases(reverify);
create temp table legacy_preview on commit drop as
  select jsonb_build_array(jsonb_build_object('kind',kind,'id',source_id,'digest',digest)) as items
  from private.staff_parent_portal_preview_details('easy',pg_temp.pid(10),pg_temp.fam(31),true,true,true)
  where source_id=pg_temp.pid(60);
select throws_ok($$select private.staff_parent_portal_publish('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(1),jsonb_build_array(jsonb_build_object('kind',kind,'id',source_id,'digest',digest)))
  from private.parent_portal_preview_source('easy',pg_temp.pid(10),pg_temp.fam(31))
  where source_id=pg_temp.pid(60)$$,'40001',null,'a pre-migration raw preview requires refresh');
select ok(not has_function_privilege(r::name,'private.parent_portal_preview_source(text,uuid,uuid)',
  'execute'),r || ' cannot call the raw preview') from (values ('anon'),('authenticated'),('service_role')) roles(r);
create temp table single_preview on commit drop as
  select jsonb_build_array(jsonb_build_object('kind',kind,'id',source_id,'digest',digest)) as items
  from private.staff_parent_portal_preview_checked('easy',pg_temp.pid(10),pg_temp.fam(31),true,true,true)
  where source_id=pg_temp.pid(60);
create temp table before_send on commit drop as
  select jsonb_build_array(jsonb_build_object('kind','report','id',pg_temp.pid(60),
    'expectedVersion',null,'digest',item->>'digest')) as items from pg_temp.items(50,31) where n=60;
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(1),jsonb_set(items,'{0,attachmentDigest}',to_jsonb(repeat('0',64))),false,false,false)
  from before_send$$,'40001',null,'stale report records are refused');
select is(pg_temp.publish(31, array[60, 70, 82]), 3, 'an approved report goes out without an email');
select is((select count(*) from jsonb_array_elements(
    private.read_partner_parent_portal('easy', pg_temp.pid(2), pg_temp.fam(31)) -> 'results')),
  2::bigint, 'and the parent reads it');
select is((select jsonb_build_array(count(distinct c.release_id), count(distinct d.release_id))
    from private.parent_portal_releases r
    left join private.parent_portal_report_records c on c.release_id = r.id
    left join private.parent_portal_invoice_copies d on d.release_id = r.id
    where r.verification_id = pg_temp.fam(31)), '[1,1]'::jsonb,
  'the report keeps its class records and the invoice its details');
select is((select records->'marks' from private.parent_portal_report_records c
  join private.parent_portal_releases r on c.release_id=r.id where r.report_id=pg_temp.pid(60)),
  'null'::jsonb,'bulk report never carries an unticked mark');
select is((select item ->> 'shared_details' from pg_temp.items(51, 31) where n = 82), 'current',
  'the class shows the invoice details as current');
select is(pg_temp.publish(31, array[60, 70, 82]), 0, 'a fresh preview of published items changes nothing');
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10),
  pg_temp.fam(31), pg_temp.pid(1), jsonb_build_array(jsonb_build_object('kind', 'report',
  'id', pg_temp.pid(61), 'expectedVersion',null,'digest', repeat('0', 64))), true, true, true)$$, 'P0002', null,
  'an unapproved report is refused');
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10),
  pg_temp.fam(31), pg_temp.pid(1), jsonb_build_array(jsonb_build_object('kind', 'metric',
  'id', pg_temp.pid(71), 'expectedVersion',null,'digest', repeat('0', 64))), true, true, true)$$, '40001', null,
  'and so is a mark that is not the one staff saw');
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(20),
  pg_temp.fam(31), pg_temp.pid(1), jsonb_build_array(jsonb_build_object('kind', 'metric',
  'id', pg_temp.pid(71), 'expectedVersion',null,'digest', repeat('0', 64))), true, true, true)$$, 'P0002', null,
  'another workspace cannot reach the family');
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10),
  pg_temp.fam(31), pg_temp.pid(2), jsonb_build_array(jsonb_build_object('kind', 'metric',
  'id', pg_temp.pid(71), 'expectedVersion',null,'digest', repeat('0', 64))), true, true, true)$$, '42501', null,
  'a parent cannot publish to their own family');

select is((select item -> 'seen' from pg_temp.items(50, 31) where n = 60), 'false'::jsonb, 'not read yet');
update private.parent_portal_notices set read_at = now()
where verification_id = pg_temp.fam(31) and kind = 'report';
select is((select item -> 'seen' from pg_temp.items(50, 31) where n = 60), 'true'::jsonb,
  'read once the parent read its notification');

create temp table receipt on commit drop as select id, publication_version from private.parent_portal_releases
  where verification_id = pg_temp.fam(31) and report_id = pg_temp.pid(60);
savepoint legacy_manager;
insert into public.workspace_members(ws_id,user_id,type)
values (pg_temp.pid(10),pg_temp.pid(7),'MEMBER') on conflict do nothing;
insert into public.workspace_default_permissions(ws_id,permission,enabled,member_type) values
  (pg_temp.pid(10),'manage_users',true,'MEMBER'),
  (pg_temp.pid(10),'view_users_private_info',true,'MEMBER'),
  (pg_temp.pid(10),'view_user_groups_reports',true,'MEMBER'),
  (pg_temp.pid(10),'send_user_group_report_emails',false,'MEMBER')
on conflict (ws_id,permission,member_type) do update set enabled=excluded.enabled;
update private.parent_portal_releases set published_by=pg_temp.pid(7) where id in (select id from receipt);
select ok(public.has_workspace_permission(pg_temp.pid(10),pg_temp.pid(7),'manage_users')
  and public.has_workspace_permission(pg_temp.pid(10),pg_temp.pid(7),'view_users_private_info')
  and not public.has_workspace_permission(pg_temp.pid(10),pg_temp.pid(7),'send_user_group_report_emails'),
  'legacy manager retains both manager rights but has lost delivery rights');
select throws_ok($$select private.staff_parent_portal_undo_release('easy',pg_temp.pid(10),pg_temp.fam(31),
  id,pg_temp.pid(7),publication_version) from private.parent_portal_releases where report_id=pg_temp.pid(60)$$,
  '42501','parent_portal_undo_unconfirmed','the old website must count this refused receipt as failed');
select ok(exists(select from private.parent_portal_releases where report_id=pg_temp.pid(60) and revoked_at is null),
  'a refusal leaves the active report untouched');
rollback to savepoint legacy_manager;
update private.parent_portal_releases set published_by = published_by where id in (select id from receipt);
select throws_ok($$select private.staff_parent_portal_undo_release('easy',pg_temp.pid(10),pg_temp.fam(31),
  id,pg_temp.pid(1),publication_version) from receipt$$,'PT409',null,'undo rejects a later publication');
select ok(not has_function_privilege(r::name,'private.staff_parent_portal_undo_release(text,uuid,uuid,uuid,uuid,uuid)',
  'execute'),r || ' cannot undo') from (values ('anon'),('authenticated')) roles(r);
select throws_ok($$select private.staff_parent_portal_undo_release('easy',pg_temp.pid(10),pg_temp.fam(31),
  id,pg_temp.pid(2),publication_version) from private.parent_portal_releases where report_id=pg_temp.pid(60)$$,
  '42501','parent_portal_undo_unconfirmed','another actor cannot undo');
select lives_ok($$select private.staff_parent_portal_undo_release('easy',pg_temp.pid(10),pg_temp.fam(31),
  id,pg_temp.pid(1),publication_version) from private.parent_portal_releases where report_id=pg_temp.pid(60)$$,
  'the current receipt withdraws the report');
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(1),items,false,false,false) from before_send$$,'40001',null,'an old retry cannot undo withdrawal');
select ok(not exists(select from private.parent_portal_releases where report_id=pg_temp.pid(60)
  and revoked_at is null),'the report remains withdrawn');
select throws_ok($$select private.staff_parent_portal_publish('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(1),items) from legacy_preview$$,'40001',null,'legacy retries cannot restore a withdrawn report');
select ok(not has_function_privilege(r::name,'private.parent_portal_publish_reviewed(text,uuid,uuid,uuid,jsonb)',
  'execute'),r || ' cannot call the raw publisher') from (values ('anon'),('authenticated'),('service_role')) roles(r);
select throws_ok($$select private.staff_parent_portal_publish_checked('easy',pg_temp.pid(10),pg_temp.fam(31),
  pg_temp.pid(1),items) from single_preview$$,'40001',null,'a single-family retry cannot restore a release either');
select is(private.staff_parent_portal_publish_checked('easy',pg_temp.pid(10),pg_temp.fam(31),pg_temp.pid(1),
  (select jsonb_build_array(jsonb_build_object('kind',kind,'id',source_id,'digest',digest))
    from private.staff_parent_portal_preview_checked('easy',pg_temp.pid(10),pg_temp.fam(31),true,true,true)
    where source_id=pg_temp.pid(60))),1,'a freshly reviewed release succeeds');
select * from finish();
rollback;
