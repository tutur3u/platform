-- Daily reports: what is offered, what a parent reads, and sending from the
-- reports page. Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a78c0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam(p_link integer) returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(p_link)
$$;
create function pg_temp.sam(p_daily boolean default true, p_groups uuid[] default null)
returns jsonb language sql stable as $$
  select f from jsonb_array_elements(private.staff_parent_portal_class('easy', pg_temp.pid(10),
    pg_temp.pid(50), true, true, true, true, true, p_daily, p_groups, pg_temp.pid(1)) -> 'families') f
  where f ->> 'childName' = 'Sam'
$$;
create function pg_temp.targets(p_items jsonb, p_groups uuid[] default null)
returns table (n integer, who integer, item jsonb) language sql stable as $$
  select right(i ->> 'id', 12)::integer, right(i ->> 'contactId', 12)::integer, i
  from jsonb_array_elements(private.staff_parent_portal_targets(
    'easy', pg_temp.pid(10), p_items, pg_temp.pid(1), p_groups) -> 'items') i
$$;
create function pg_temp.daily(p_post integer, p_contact integer default 14) returns jsonb
language sql stable as $$
  select jsonb_build_object('kind', 'daily', 'id', pg_temp.pid(p_post), 'contactId', pg_temp.pid(p_contact))
$$;
create function pg_temp.state(p_item jsonb) returns jsonb language sql stable as $$
  select jsonb_build_array(item -> 'reason', item -> 'families' -> 0 -> 'state')
  from pg_temp.targets(jsonb_build_array(p_item))
$$;
create function pg_temp.publish(p_items integer[]) returns integer language sql volatile as $$
  select (private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10), pg_temp.fam(31),
    pg_temp.pid(1), (select jsonb_agg(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest,
        'expectedVersion', (select r.publication_version from private.parent_portal_releases r where r.id = p.release_id)))
      from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam(31)) p
      where p.source_id in (select pg_temp.pid(n) from unnest(p_items) n)), false, true, true) ->> 'published')::integer
$$;
create function pg_temp.read() returns jsonb language sql stable as $$
  select private.read_partner_parent_daily('easy', pg_temp.pid(2), pg_temp.fam(31)) -> 'daily'
$$;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r) cross join (values
  ('private.parent_portal_daily(uuid,uuid)'),
  ('private.read_partner_parent_daily(text,uuid,uuid)'),
  ('private.staff_parent_portal_daily(text,uuid,uuid,uuid,uuid,uuid[])'),
  ('private.staff_parent_portal_within(text,uuid,uuid,jsonb,uuid[],uuid)'),
  ('private.staff_parent_portal_targets(text,uuid,jsonb,uuid,uuid[],boolean,boolean)'),
  ('private.staff_parent_portal_class(text,uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],uuid)')) fns(f);
select is(has_function_privilege('service_role', f, 'execute'), callable, 'service role and ' || f)
from (values
  ('private.parent_portal_daily(uuid,uuid)', false),
  ('private.parent_portal_items_in_groups(text,uuid,uuid,jsonb,uuid[])',false),
  ('private.staff_parent_portal_within(text,uuid,uuid,jsonb,uuid[],uuid)',true),
  ('private.read_partner_parent_daily(text,uuid,uuid)', true),
  ('private.staff_parent_portal_targets(text,uuid,jsonb,uuid,uuid[],boolean,boolean)', true)) fns(f, callable);

-- Staff 1, parents 2 and 3, students 4 to 6. Sam is verified, Mia's parent
-- waits for verification and Lee has none. Class 50 is shared, 51 is hidden.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 6) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 6) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted, timezone)
values (pg_temp.pid(10), 'Tenant', pg_temp.pid(1), false, false, 'Asia/Ho_Chi_Minh');
insert into public.workspace_secrets (ws_id, name, value) values (pg_temp.pid(10), 'ENABLE_EDUCATION', 'true');
insert into private.parent_portal_partners (partner, ws_id, enabled, reports_from)
values ('easy', pg_temp.pid(10), true, now() - interval '10 days');
insert into public.workspace_users (id, ws_id, display_name)
select pg_temp.pid(n), pg_temp.pid(10), name from (values (14, 'Sam'), (15, 'Mia'), (16, 'Lee')) t(n, name);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
select pg_temp.pid(10), pg_temp.pid(n), pg_temp.pid(n + 10) from generate_series(4, 5) n
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
select pg_temp.pid(link), pg_temp.pid(10), pg_temp.pid(parent), pg_temp.pid(student),
  pg_temp.pid(student + 10), 'active', now()
from (values (31, 2, 4), (32, 3, 5)) t(link, parent, student);
insert into public.workspace_user_groups (id, ws_id, name, is_course_published)
values (pg_temp.pid(50), pg_temp.pid(10), 'Math', true), (pg_temp.pid(51), pg_temp.pid(10), 'Art', false);
insert into public.workspace_user_groups_users (group_id, user_id, role)
select pg_temp.pid(g), pg_temp.pid(u), 'STUDENT' from (values (50, 14), (50, 15), (50, 16), (51, 14)) t(g, u);
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(31), pg_temp.pid(1)),
  null, 'Sam''s parent is verified');

-- 60 is ready, 61 waits, 62 is rejected, 63 is not ticked, 64 is before
-- sharing began, 65 is past the 60 days and 66 is in the hidden class.
insert into private.user_group_posts (id, group_id, title, content, created_at, post_approval_status, approved_by, approved_at, homework_content)
select pg_temp.pid(n), pg_temp.pid(g), 'Post ' || n, 'We read a story.', now() - age, 'APPROVED', pg_temp.pid(16), now(),
  '[{"id": "a", "title": "Workbook", "description": "Page 12", "max_score": 10}]'
from (values (60, 50, interval '1 day'), (61, 50, '1 day'), (62, 50, '1 day'), (63, 50, '1 day'),
  (64, 50, '30 days'), (65, 50, '70 days'), (66, 51, '1 day')) t(n, g, age);
insert into private.user_group_post_checks
  (post_id, user_id, is_completed, notes, homework_results, approval_status, approved_by, approved_at,
   rejected_by, rejected_at, rejection_reason)
select pg_temp.pid(n), pg_temp.pid(u), true, 'Asked good questions.',
  '{"a": {"completed": true, "score": 9}}', s::public.approval_status,
  case when s = 'APPROVED' then pg_temp.pid(16) end, case when s = 'APPROVED' then now() - age end,
  case when s = 'REJECTED' then pg_temp.pid(16) end, case when s = 'REJECTED' then now() end,
  case when s = 'REJECTED' then 'No' end
from (values (60, 14, 'APPROVED', interval '1 hour'), (60, 15, 'APPROVED', '1 hour'),
  (60, 16, 'APPROVED', '1 hour'), (61, 14, 'PENDING', '0'), (62, 14, 'REJECTED', '0'),
  (64, 14, 'APPROVED', '29 days'), (65, 14, 'APPROVED', '69 days'), (66, 14, 'APPROVED', '1 hour')) t(n, u, s, age);
insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, period_start, period_end, updated_at,
   generation_status, report_approval_status, approved_at, approved_by, rejected_at, rejected_by, rejection_reason)
select pg_temp.pid(n), pg_temp.pid(14), pg_temp.pid(50), 'Report ' || n, 'Done', 'Good', 8,
  '2026-11-01', '2026-11-30', now(), generation, s::public.approval_status,
  case when s = 'APPROVED' then now() - age end, case when s = 'APPROVED' then pg_temp.pid(16) end,
  case when s = 'REJECTED' then now() end, case when s = 'REJECTED' then pg_temp.pid(16) end,
  case when s = 'REJECTED' then 'No' end
from (values (70, 'APPROVED', 'ready', interval '0'), (71, 'APPROVED', 'ready', '20 days'),
  (72, 'PENDING', 'ready', '0'), (73, 'REJECTED', 'ready', '0'), (74, 'PENDING', 'generating', '0')) t(n, s, generation, age);

select is((select count(*) from pg_temp.targets(jsonb_build_array(pg_temp.daily(60)))), 0::bigint,
  'daily sharing stays off until both consumers are ready');
update private.parent_portal_partners set daily_enabled = true where partner = 'easy';
select throws_ok($$select private.staff_parent_portal_targets('easy',pg_temp.pid(10),
  jsonb_build_array(pg_temp.daily(60)),pg_temp.pid(4),null)$$,'42501',null,
  'null scope cannot promote a student to manager');

select is((select jsonb_agg(jsonb_build_array(right(i ->> 'source_id', 2)::integer, i -> 'older')
    order by i ->> 'source_id') from jsonb_array_elements(pg_temp.sam() -> 'items') i),
  '[[60,false],[64,true],[70,false],[71,true]]'::jsonb,
  'approved reports are offered, and those from before sharing began are marked');
select is((select jsonb_agg(jsonb_build_array(right(i ->> 'id', 2)::integer, i ->> 'kind', i ->> 'reason')
    order by i ->> 'id') from jsonb_array_elements(pg_temp.sam() -> 'pending') i),
  '[[61,"daily","pending"],[62,"daily","rejected"],[72,"report","pending"],[73,"report","rejected"],
    [74,"report","generating"]]'::jsonb, 'the others are named with the reason');
select is((select count(*) from jsonb_array_elements(pg_temp.sam(false) -> 'items'
    || (pg_temp.sam(false) -> 'pending')) i where i ->> 'kind' = 'daily'), 0::bigint,
  'daily reports are left out for staff who cannot see class posts');
select ok(pg_temp.sam(true, array[pg_temp.pid(51)]) is null,
  'no family or verification data for staff of another class');

select is(pg_temp.state(x.item), x.expected, x.label) from (values
  (pg_temp.daily(60), '[null, "new"]'::jsonb, 'an approved daily report can be sent'),
  (pg_temp.daily(61), '["pending", "new"]', 'one waiting for approval cannot'),
  (pg_temp.daily(62), '["rejected", "new"]', 'nor a rejected one'),
  (pg_temp.daily(63), '["not_ticked", "new"]', 'nor one without a homework tick'),
  (pg_temp.daily(65), '["too_old", "new"]', 'nor one past the 60 days'),
  (pg_temp.daily(66), '["class_hidden", "new"]', 'nor one of a hidden class'),
  (pg_temp.daily(60, 15), '["not_verified", null]', 'nor to a parent nobody verified'),
  (pg_temp.daily(60, 16), '["no_parent", null]', 'nor without a parent'),
  (jsonb_build_object('kind', 'report', 'id', pg_temp.pid(71), 'contactId', pg_temp.pid(14)),
    '[null, "new"]', 'an older monthly report can still be chosen')) x(item, expected, label);
select is((select count(*) from pg_temp.targets(jsonb_build_array(pg_temp.daily(60)), array[pg_temp.pid(51)])),
  0::bigint, 'staff of another class get no answer');
select is(private.staff_parent_portal_within('easy', pg_temp.pid(10), pg_temp.fam(31), items, array[pg_temp.pid(g)],pg_temp.pid(1)),
  expected, label) from (values
  (jsonb_build_array(pg_temp.daily(60) - 'contactId'), 50, true, 'a post belongs to its class'),
  (jsonb_build_array(pg_temp.daily(60) - 'contactId'), 51, false, 'and to no other'),
  (jsonb_build_array(pg_temp.daily(60) - 'contactId', pg_temp.daily(66) - 'contactId'), 50, false,
    'one foreign item refuses them all'),
  ('[]'::jsonb, 50, false, 'nothing is not allowed')) t(items, g, expected, label);

select is(pg_temp.read(), '[]'::jsonb, 'nothing is read before it is shared');

select is((select count(*) from pg_temp.targets(jsonb_build_array(pg_temp.daily(66, 15)),
  array[pg_temp.pid(51)])), 0::bigint, 'no blocked row or family data for a nonmember');
select ok(not exists (select from jsonb_array_elements(private.staff_parent_portal_class(
  'easy', pg_temp.pid(10), pg_temp.pid(50), true, true, true, true, true) -> 'families') f
  cross join lateral jsonb_array_elements(f -> 'items') i where i ?| array['day','older','result']
  or i::text like '%postIds%'), 'old class clients receive only the old keys');

-- The reports page sends what its status answer covers, and nothing newer.
savepoint sending;
update private.external_user_monthly_reports set period_start=current_date-3,period_end=current_date
where id=pg_temp.pid(70);
create function pg_temp.both() returns jsonb language sql stable as $$
  select jsonb_build_array(pg_temp.daily(60),
    jsonb_build_object('kind', 'report', 'id', pg_temp.pid(70), 'contactId', pg_temp.pid(14)))
$$;
create function pg_temp.send(p_seen jsonb) returns integer language sql volatile as $$
  select (private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10), pg_temp.fam(31),
    pg_temp.pid(1), (select jsonb_agg(jsonb_build_object('kind', i ->> 'kind', 'id', i ->> 'id')
      || (i -> 'families' -> 0) - 'state' - 'parentName' - 'verificationId') from jsonb_array_elements(p_seen) i),
    false, true, true) ->> 'published')::integer
$$;
create temporary table seen as
  select private.staff_parent_portal_targets('easy', pg_temp.pid(10), pg_temp.both(), pg_temp.pid(1), null, true, true) -> 'items' as items;
select is((select jsonb_agg(i #>> '{families,0,attachmentDigest}' is not null order by i ->> 'id')
  from seen, jsonb_array_elements(items) i), '[false, true]'::jsonb, 'a monthly report goes with its class records');
select is(pg_temp.send(items), 2, 'both reports are sent as the page showed them') from seen;
select ok((select records::text !~ '"(score|value)": *[0-9]' from private.parent_portal_report_records), 'the class records hold no marks');
select isnt((select jsonb_agg(i -> 'digest' order by i ->> 'id') from pg_temp.targets(pg_temp.both()) t(n, who, i)),
  (select jsonb_agg(i -> 'digest' order by i ->> 'id') from seen, jsonb_array_elements(items) i),
  'the digest covers what each family has');
select throws_ok($$select pg_temp.send(items) from seen$$, '40001', null, 'an answer from before a send is refused');
-- This monthly report was actually sent before the withdrawal.
create function pg_temp.sent_month() returns jsonb language sql stable as $$
  select private.parent_portal_visible_records(s.records,pg_temp.fam(31),false)
  from private.parent_portal_report_records s join private.parent_portal_releases r on r.id=s.release_id
  where r.report_id=pg_temp.pid(70) and r.verification_id=pg_temp.fam(31)
$$;
select ok(pg_temp.sent_month()::text like '%Asked good questions%', 'approved feedback in sent month');
select private.staff_parent_portal_revoke_release('easy',pg_temp.pid(10),pg_temp.fam(31),
  (select id from private.parent_portal_releases where post_id=pg_temp.pid(60)),pg_temp.pid(1));
select ok(pg_temp.sent_month()::text not like '%Asked good questions%', 'withdrawal hides prior feedback');
update private.user_group_post_checks set notes='Corrected note'
where post_id=pg_temp.pid(60) and user_id=pg_temp.pid(14);
select is(pg_temp.publish(array[60]),1,'publish the corrected daily separately');
select is(pg_temp.read() #>> '{0,lesson,feedback}','Corrected note','daily read shows the correction');
select ok(pg_temp.sent_month()::text not like '%Asked good questions%' and
  pg_temp.sent_month()::text not like '%Corrected note%', 'resend cannot restore or modify the sent month');
select ok(private.parent_portal_visible_records(private.parent_portal_build_report_records(
  pg_temp.pid(70),pg_temp.fam(31)),pg_temp.fam(31),false)::text like '%Corrected note%',
  'a new month may include the newly approved feedback');
rollback to savepoint sending;
update private.external_user_monthly_reports set period_start=current_date-3,period_end=current_date
where id=pg_temp.pid(70);
select is(pg_temp.publish(array[60, 70]), 2, 'a daily and a monthly report go out together');
select is(pg_temp.publish(array[60, 70]), 0, 'sending again changes nothing');
select is(pg_temp.read() -> 0 -> 'lesson', jsonb_build_object('date',
    ((now() - interval '1 day') at time zone 'Asia/Ho_Chi_Minh')::date,
    'title', 'Post 60', 'summary', 'We read a story.', 'status', null, 'feedback', 'Asked good questions.',
    'homework', jsonb_build_array(jsonb_build_object('title', 'Workbook', 'description', 'Page 12',
      'completed', true, 'score', '9', 'maxScore', '10')), 'homeworkCompleted', true),
  'the parent reads the post, the note and the homework with its mark');
select is(private.staff_parent_portal_within('easy', pg_temp.pid(10), pg_temp.fam(31),
  jsonb_build_array(jsonb_build_object('releaseId', r.id, 'allowedKinds', array[kind])),
  array[pg_temp.pid(50)],pg_temp.pid(1)), kind = 'daily', 'withdrawal needs the actual release kind ' || kind)
from private.parent_portal_releases r cross join (values ('daily'), ('report')) kinds(kind)
where r.post_id = pg_temp.pid(60) and r.verification_id = pg_temp.fam(31);
select is((select jsonb_agg(private.parent_portal_daily(pg_temp.pid(60), pg_temp.pid(14)) #> '{homework,0,score}')
  from (values (1)) t(n)), '["9"]'::jsonb, 'a mark within its maximum is sent');
savepoint changed_maximum;
update private.user_group_posts set homework_content = jsonb_set(homework_content, '{0,max_score}', '5') where id = pg_temp.pid(60);
update private.user_group_posts set post_approval_status = 'APPROVED', approved_by = pg_temp.pid(16), approved_at = now() where id = pg_temp.pid(60);
select is(private.parent_portal_daily(pg_temp.pid(60), pg_temp.pid(14)) #> '{homework,0,score}', 'null'::jsonb,
  'a mark above a lowered maximum is left out');
update private.user_group_posts set homework_content = jsonb_set(homework_content, '{0,max_score}', 'null') where id = pg_temp.pid(60);
update private.user_group_posts set post_approval_status = 'APPROVED', approved_by = pg_temp.pid(16), approved_at = now() where id = pg_temp.pid(60);
select is(private.parent_portal_daily(pg_temp.pid(60), pg_temp.pid(14)) #> '{homework,0,score}', 'null'::jsonb,
  'a mark without a maximum is left out');
rollback to savepoint changed_maximum;
savepoint deleted_check;
delete from private.user_group_post_checks where post_id = pg_temp.pid(60) and user_id = pg_temp.pid(14);
select ok(private.staff_parent_portal_within('easy',pg_temp.pid(10),pg_temp.fam(31),
  jsonb_build_array(jsonb_build_object('releaseId',r.id,'allowedKinds',array['daily'])),
  array[pg_temp.pid(50)],pg_temp.pid(1)),'a deleted check does not prevent withdrawal')
from private.parent_portal_releases r where r.post_id = pg_temp.pid(60) and r.verification_id = pg_temp.fam(31);
rollback to savepoint deleted_check;
savepoint withdrawn_copy;
update private.external_user_monthly_reports set period_start=current_date-3,period_end=current_date
where id=pg_temp.pid(70);
select ok(private.parent_portal_build_report_records(pg_temp.pid(70),pg_temp.fam(31))::text like '%Asked good questions%',
  'the monthly builder includes approved feedback');
select private.staff_parent_portal_revoke_release('easy',pg_temp.pid(10),pg_temp.fam(31),
  (select id from private.parent_portal_releases where post_id=pg_temp.pid(60)),pg_temp.pid(1));
create temporary table withdrawn_snapshot as
  select private.parent_portal_build_report_records(pg_temp.pid(70),pg_temp.fam(31)) as records;
select ok(records::text not like '%Asked good questions%' and records::text not like '%Post 60%',
  'withdrawn work is absent before hashing and storage') from withdrawn_snapshot;
update private.user_group_post_checks set notes='New feedback', approval_status='APPROVED',
  approved_by=pg_temp.pid(16), approved_at=now() where post_id=pg_temp.pid(60) and user_id=pg_temp.pid(14);
select is(pg_temp.publish(array[60]),1,'staff can resend the daily report');
select ok(private.parent_portal_visible_records(records,pg_temp.fam(31),true)::text not like '%Asked good questions%',
  'resending cannot restore withdrawn feedback to the new monthly copy') from withdrawn_snapshot;
rollback to savepoint withdrawn_copy;
savepoint pending_post;
update private.user_group_posts set post_approval_status = 'PENDING', approved_by = null, approved_at = null
where id = pg_temp.pid(60);
select is(pg_temp.read(), '[]'::jsonb, 'approved homework cannot keep a pending post visible');
select is(pg_temp.state(pg_temp.daily(60)) ->> 0, 'pending', 'cannot send an unapproved post');
rollback to savepoint pending_post;
select is(private.read_partner_parent_daily('easy', pg_temp.pid(3), pg_temp.fam(31)),
  '{"child": null}'::jsonb, 'another parent reads nothing');
select throws_ok($$select private.staff_parent_portal_daily('easy',pg_temp.pid(10),
  pg_temp.fam(31),pg_temp.pid(60),pg_temp.pid(1),'{}'::uuid[])$$,'P0002',null,'empty scope denies daily');
select throws_ok($$select private.staff_parent_portal_report_records('easy',pg_temp.pid(10),
  pg_temp.fam(31),pg_temp.pid(70),true,true,true,array[pg_temp.pid(51)],pg_temp.pid(1))$$,
  'P0002',null,'another class cannot read the requested report itself');
select is((select jsonb_agg(jsonb_array_length(private.staff_parent_portal_report_records('easy', pg_temp.pid(10),
    pg_temp.fam(31), pg_temp.pid(70), true, true, true, g, pg_temp.pid(1)) -> 'reports') order by n)
  from (values (1, null::uuid[]), (2, array[pg_temp.pid(50)])) t(n, g)), '[1, 1]'::jsonb,
  'the reports beside a preview are only those of the classes staff can open');
select is(jsonb_array_length(private.read_partner_parent_portal('easy', pg_temp.pid(2), pg_temp.fam(31)) -> 'results'),
  1, 'daily reports stay out of the results older apps list');
select is((select jsonb_agg(v.body ->> 'kind' order by v.body ->> 'kind')
    from private.parent_portal_visible_notices('easy', pg_temp.pid(2)) v), '["daily", "report"]'::jsonb,
  'and each kind has its own notification');
select is((pg_temp.sam() -> 'learningUsed')::integer, 1, 'nor do they take a place in that list');
select is(pg_temp.state(pg_temp.daily(60)), '[null, "sent"]'::jsonb, 'the reports page shows it as sent');
update private.parent_portal_notices set read_at = now()
where verification_id = pg_temp.fam(31) and kind = 'daily';
select is(pg_temp.state(pg_temp.daily(60)), '[null, "seen"]'::jsonb, 'then as seen');

update private.user_group_post_checks set notes = 'Asked very good questions.'
where post_id = pg_temp.pid(60) and user_id = pg_temp.pid(14);
select is(pg_temp.read(), '[]'::jsonb, 'an edited report is hidden');
select is(pg_temp.state(pg_temp.daily(60)), '[null, "changed"]'::jsonb, 'until staff share it again');
select is(pg_temp.publish(array[60]), 1, 'which they can');
select is(jsonb_array_length(pg_temp.read()), 1, 'and the parent reads the new text');

-- The email job marks approved results of old posts SKIPPED.
savepoint skipped;
update private.user_group_post_checks set approval_status = 'SKIPPED'
where post_id = pg_temp.pid(60) and user_id = pg_temp.pid(14);
select is(jsonb_array_length(pg_temp.read()), 1, 'a family keeps a report the email job closed');
select is((select i ->> 'release_state' from jsonb_array_elements(pg_temp.sam() -> 'items') i
  where i ->> 'source_id' = pg_temp.pid(60)::text), 'published', 'staff still see it as shared');
select is(pg_temp.state(pg_temp.daily(60)), '["too_old", "sent"]'::jsonb, 'and that parents have it');
update private.user_group_post_checks set notes = 'Edited without approval.'
where post_id = pg_temp.pid(60) and user_id = pg_temp.pid(14);
select is(pg_temp.read(), '[]'::jsonb, 'an edit made after that is hidden');
select is((select i ->> 'release_state' from jsonb_array_elements(pg_temp.sam() -> 'items') i
  where i ->> 'source_id' = pg_temp.pid(60)::text), 'unavailable', 'and cannot be sent');
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10),
  pg_temp.fam(31), pg_temp.pid(1), jsonb_build_array(jsonb_build_object('kind', 'daily',
  'id', pg_temp.pid(60), 'expectedVersion', (select publication_version from private.parent_portal_releases
    where post_id = pg_temp.pid(60) and verification_id = pg_temp.fam(31)), 'digest', private.parent_portal_records_digest(
    private.parent_portal_daily(pg_temp.pid(60), pg_temp.pid(14))))), true, true, true)$$, 'P0002', null,
  'not even by asking for it directly');
rollback to savepoint skipped;
select is((select count(*) from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(31), true, true, true) where kind = 'daily'), 0::bigint,
  'the page for one family leaves daily reports to the class');
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(31),
  (select id from private.parent_portal_releases where post_id = pg_temp.pid(60)), pg_temp.pid(1))$$, 'it can be taken back');
select is(pg_temp.read(), '[]'::jsonb, 'and is gone');
select throws_ok($$select private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10),
  pg_temp.fam(31), pg_temp.pid(1), jsonb_build_array(jsonb_build_object('kind', 'daily',
  'id', pg_temp.pid(61), 'expectedVersion', null, 'digest', repeat('0', 64))), true, true, true)$$, 'P0002', null,
  'an unapproved daily report is refused');

select * from finish();
rollback;
