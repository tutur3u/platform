-- Class records published with a parent portal report: what is copied, who can
-- read it, and when the copy disappears. Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a75b0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam() returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(31)
$$;
create function pg_temp.staff(p_report integer, p_scores boolean default true,
  p_posts boolean default true, p_attendance boolean default true)
returns jsonb language sql stable as $$
  select private.staff_parent_portal_report_records('easy', pg_temp.pid(10), pg_temp.fam(),
    pg_temp.pid(p_report), p_scores, p_posts, p_attendance)
$$;
create function pg_temp.publish(p_report integer, p_records text, p_scores boolean default true)
returns integer language sql volatile as $$
  select private.staff_parent_portal_publish_checked('easy', pg_temp.pid(10), pg_temp.fam(), pg_temp.pid(1),
    (select jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('kind', 'report', 'id', p.source_id,
      'digest', p.digest, 'recordsDigest', p_records, 'includeScores', p_scores,
      'includePosts', true, 'includeAttendance', true)))
     from private.staff_parent_portal_preview_checked('easy', pg_temp.pid(10), pg_temp.fam(),true,true,true) p
     where p.kind = 'report' and p.source_id = pg_temp.pid(p_report)))
$$;
create function pg_temp.reports(p_parent integer, p_report uuid default null)
returns jsonb language sql stable as $$
  select private.read_partner_parent_reports('easy', pg_temp.pid(p_parent), pg_temp.fam(), p_report)
$$;
create function pg_temp.share_mark(p_source integer) returns integer language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid(10), pg_temp.fam(), pg_temp.pid(1),
    (select jsonb_build_array(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest))
     from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam()) p
     where p.source_id = pg_temp.pid(p_source)))
$$;
create function pg_temp.share_comment(p_text text) returns text language sql volatile as $$
  select private.staff_parent_portal_share_comment('easy', pg_temp.pid(10), pg_temp.fam(),
    pg_temp.pid(1), 'metric', pg_temp.pid(75), p_text)
$$;
create function pg_temp.speaking(p_records jsonb) returns jsonb language sql stable as $$
  select x from jsonb_array_elements(p_records -> 'marks') x where x ->> 'name' = 'Speaking'
$$;
create function pg_temp.release(p_report integer) returns uuid language sql stable as $$
  select id from private.parent_portal_releases where report_id = pg_temp.pid(p_report)
$$;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values
  ('private.staff_parent_portal_report_records(text,uuid,uuid,uuid,boolean,boolean,boolean,uuid[],uuid)'),
  ('private.read_partner_parent_reports(text,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb)'),
  ('private.parent_portal_build_report_records(uuid,uuid)'),
  ('private.parent_portal_limit_records(jsonb,boolean,boolean,boolean)'),
  ('private.parent_portal_visible_records(jsonb,uuid,boolean)'),
  ('private.parent_portal_mark_withdrawn(uuid,uuid)')) fns(f);
select ok(has_function_privilege('service_role', f, 'execute'), 'the web server can call ' || f)
from (values
  ('private.staff_parent_portal_report_records(text,uuid,uuid,uuid,boolean,boolean,boolean,uuid[],uuid)'),
  ('private.read_partner_parent_reports(text,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb)')) fns(f);
select ok(not has_function_privilege('service_role',
  'private.parent_portal_build_report_records(uuid,uuid)', 'execute'),
  'the record builder is internal');
select ok(not has_table_privilege(r::name, 'private.parent_portal_report_records', 'select'),
  r || ' cannot read saved records directly')
from (values ('anon'), ('authenticated'), ('service_role')) roles(r);

-- Staff 1, parents 2 and 3, student 4 and classmate 5.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 5) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 5) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted, timezone)
values (pg_temp.pid(10), 'Records tenant', pg_temp.pid(1), false, false, 'Asia/Ho_Chi_Minh'),
  (pg_temp.pid(20), 'Second tenant', pg_temp.pid(1), false, false, 'Asia/Ho_Chi_Minh');
insert into public.workspace_users (id, ws_id, display_name)
values (pg_temp.pid(11), pg_temp.pid(10), 'Sam'), (pg_temp.pid(12), pg_temp.pid(10), 'Classmate');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid(10), pg_temp.pid(4), pg_temp.pid(11))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.pid(31), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(4), pg_temp.pid(11), 'active', now()),
  (pg_temp.pid(32), pg_temp.pid(10), pg_temp.pid(3), pg_temp.pid(4), pg_temp.pid(11), 'active', now());
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('easy', pg_temp.pid(10), true)
on conflict (partner) do update set ws_id = excluded.ws_id, enabled = true;
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid(50), pg_temp.pid(10), 'English A2', true, false),
  (pg_temp.pid(59), pg_temp.pid(10), 'Other class', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role) values
  (pg_temp.pid(50), pg_temp.pid(11), 'STUDENT'), (pg_temp.pid(50), pg_temp.pid(12), 'STUDENT');

-- Report 51 covers November 2026. Report 52 has no period and was written on
-- 5 December, so it is filed under November too.
insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, cadence, period_start, period_end, created_at,
   updated_at, generation_status, report_approval_status, approved_at, approved_by, delivery_status, delivered_at)
values
  (pg_temp.pid(51), pg_temp.pid(11), pg_temp.pid(50), 'November', 'Great month', 'Read daily', 8.5, 'monthly',
   '2026-11-01', '2026-11-30', now(), now(), 'ready', 'APPROVED', now(), pg_temp.pid(11), 'sent', now()),
  (pg_temp.pid(52), pg_temp.pid(11), pg_temp.pid(50), 'Unfiled', 'Text', '', null, 'monthly',
   null, null, '2026-12-05 03:00+00', now(), 'ready', 'APPROVED', now(), pg_temp.pid(11), 'sent', now());

-- 30 November 23:30 in Vietnam is still November; 1 December 00:30 is not.
insert into private.workspace_user_group_sessions
  (id, ws_id, group_id, title, description, starts_at, ends_at, start_timezone, end_timezone, status, source)
select pg_temp.pid(n), pg_temp.pid(10), pg_temp.pid(g), title, descr, at, at + interval '1 hour',
  'Asia/Ho_Chi_Minh', 'Asia/Ho_Chi_Minh', st, 'manual'
from (values
  (61, 50, 'Unit 5: Travel', 'Past simple', '2026-11-03 18:00+07'::timestamptz, 'scheduled'),
  (62, 50, 'Unit 6: Food', null, '2026-11-30 23:30+07'::timestamptz, 'scheduled'),
  (63, 50, 'Next month', null, '2026-12-01 00:30+07'::timestamptz, 'scheduled'),
  (64, 50, 'Cancelled lesson', null, '2026-11-10 18:00+07'::timestamptz, 'cancelled'),
  (65, 59, 'Other class lesson', null, '2026-11-11 18:00+07'::timestamptz, 'scheduled')
) s(n, g, title, descr, at, st);
insert into public.user_group_attendance (group_id, user_id, date, status, notes, session_id) values
  (pg_temp.pid(50), pg_temp.pid(11), '2026-11-03', 'PRESENT', 'SECRET attendance note', pg_temp.pid(61)),
  (pg_temp.pid(50), pg_temp.pid(11), '2026-11-03', 'ABSENT', '', null),
  (pg_temp.pid(50), pg_temp.pid(11), '2026-11-17', 'LATE', '', null),
  (pg_temp.pid(50), pg_temp.pid(11), '2026-12-02', 'ABSENT', '', null),
  (pg_temp.pid(50), pg_temp.pid(12), '2026-11-20', 'ABSENT', '', null);

insert into public.course_tests (id, course_id, name, is_published, is_score_published) values
  (pg_temp.pid(70), pg_temp.pid(50), 'Unit 5 quiz', true, true),
  (pg_temp.pid(71), pg_temp.pid(50), 'Hidden score', true, false);
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score) values
  (pg_temp.pid(72), pg_temp.pid(70), pg_temp.pid(4), '2026-11-08 10:00+07', 9),
  (pg_temp.pid(73), pg_temp.pid(71), pg_temp.pid(4), '2026-11-09 10:00+07', 3),
  (pg_temp.pid(74), pg_temp.pid(70), pg_temp.pid(5), '2026-11-08 10:00+07', 1);
insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.pid(75), pg_temp.pid(10), pg_temp.pid(50), 'Speaking', '/10');
insert into public.user_indicators (user_id, indicator_id, value, created_at) values
  (pg_temp.pid(11), pg_temp.pid(75), 7.5, '2026-11-20 10:00+07'),
  (pg_temp.pid(12), pg_temp.pid(75), 2, '2026-11-20 10:00+07');

-- Post 80 is written after lesson 61 and lists two items. Post 81 has no
-- lesson that day and an unapproved check. Post 83 has the single tick only.
insert into private.user_group_posts
  (id, group_id, title, content, notes, created_at, post_approval_status, approved_by, approved_at,
   homework_content)
values
  (pg_temp.pid(80), pg_temp.pid(50), 'Travel stories', 'We told travel stories', 'SECRET post note',
   '2026-11-03 20:00+07', 'APPROVED', pg_temp.pid(11), now(), jsonb_build_array(
     jsonb_build_object('id', pg_temp.pid(90), 'title', 'Workbook p. 12', 'description', 'Exercises 1 to 4', 'max_score', 10),
     jsonb_build_object('id', pg_temp.pid(91), 'title', 'Read aloud', 'description', null, 'max_score', null),
     jsonb_build_object('id', pg_temp.pid(92), 'title', 'New words', 'description', '', 'max_score', null))),
  (pg_temp.pid(81), pg_temp.pid(50), 'Role play', 'Order food', '',
   '2026-11-05 10:00+07', 'APPROVED', pg_temp.pid(11), now(), jsonb_build_array(
     jsonb_build_object('id', pg_temp.pid(93), 'title', 'Menu', 'description', null, 'max_score', 5))),
  (pg_temp.pid(82), pg_temp.pid(50), 'Draft post', 'Not approved', '',
   '2026-11-06 10:00+07', 'PENDING', null, null, '[]'),
  (pg_temp.pid(83), pg_temp.pid(50), 'Review', '', '',
   '2026-11-17 20:00+07', 'APPROVED', pg_temp.pid(11), now(), '[]');
insert into private.user_group_post_checks
  (post_id, user_id, is_completed, notes, approval_status, approved_by, approved_at, homework_results) values
  (pg_temp.pid(80), pg_temp.pid(11), false, 'Speaks up more', 'APPROVED', pg_temp.pid(11), now(),
   jsonb_build_object(pg_temp.pid(90), '{"completed":true,"score":8.50}'::jsonb,
     pg_temp.pid(91), '{"completed":false,"score":null}'::jsonb)),
  (pg_temp.pid(80), pg_temp.pid(12), true, 'SECRET classmate note', 'APPROVED', pg_temp.pid(11), now(), '{}'),
  (pg_temp.pid(81), pg_temp.pid(11), true, 'SECRET unapproved note', 'PENDING', null, null,
   jsonb_build_object(pg_temp.pid(93), '{"completed":true,"score":5}'::jsonb)),
  (pg_temp.pid(83), pg_temp.pid(11), true, '', 'APPROVED', pg_temp.pid(11), now(), '{}');

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education');
select is((select status from public.put_workspace_secret_config(pg_temp.pid(20), 'ENABLE_EDUCATION', 'true')),
  'ok', 'in a second workspace too');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(31), pg_temp.pid(1)),
  null, 'staff verify the family');

select is(private.staff_parent_portal_comment('easy', pg_temp.pid(10), pg_temp.fam(), pg_temp.pid(1),
  'metric', pg_temp.pid(75), ' Clear voice '), 'Clear voice', 'staff comment on a mark');

-- Preview: the right month, the right student, and no staff-only text.
select is(pg_temp.staff(51) #> '{records,lessons}', '[
  {"date":"2026-11-03","title":"Travel stories","summary":"We told travel stories","status":"PRESENT",
   "feedback":"Speaks up more","homeworkCompleted":null,"homework":[
     {"title":"Workbook p. 12","description":"Exercises 1 to 4","completed":true,"score":"8.5","maxScore":"10"},
     {"title":"Read aloud","description":null,"completed":false,"score":null,"maxScore":null},
     {"title":"New words","description":null,"completed":null,"score":null,"maxScore":null}]},
  {"date":"2026-11-05","title":"Role play","summary":"Order food","status":null,
   "feedback":null,"homeworkCompleted":null,"homework":[
     {"title":"Menu","description":null,"completed":null,"score":null,"maxScore":"5"}]},
  {"date":"2026-11-17","title":"Review","summary":null,"status":"LATE",
   "feedback":null,"homeworkCompleted":true,"homework":[]},
  {"date":"2026-11-30","title":"Unit 6: Food","summary":null,"status":null,
   "feedback":null,"homeworkCompleted":null,"homework":[]}]'::jsonb,
  'a lesson carries its post, approved feedback and homework; unapproved results stay unknown');
select is(pg_temp.staff(51) #> '{records,attendance}', '{"present":1,"late":1,"absent":0}'::jsonb,
  'attendance counts only this student and month');
select is(pg_temp.staff(51) #> '{records,marks}', '[
  {"kind":"test","name":"Unit 5 quiz","value":"9","unit":null,"date":"2026-11-08","feedback":null,"commentNotShared":false},
  {"kind":"mark","name":"Speaking","value":"7.5","unit":"/10","date":"2026-11-20","feedback":null,"commentNotShared":true}]'::jsonb,
  'marks leave out unpublished scores and classmates, and say which comment stays private');
select ok(pg_temp.staff(51)::text not like '%SECRET%', 'staff notes are never copied');

reset role;
savepoint only_attendance;
insert into public.user_group_attendance(group_id,user_id,date,status,notes,session_id)
values (pg_temp.pid(50),pg_temp.pid(11),'2026-11-21','ABSENT','',null);
select ok((pg_temp.staff(51,true,true,true) -> 'records')::text like '%2026-11-21%',
  'attendance alone adds a date with permission');
select ok((pg_temp.staff(51,true,true,false) -> 'records')::text not like '%2026-11-21%',
  'private post IDs never expose an attendance-only date');
rollback to savepoint only_attendance;
-- Approval of a student's result cannot release a pending class post.
reset role;
insert into private.user_group_post_checks
  (post_id, user_id, is_completed, notes, approval_status, approved_by, approved_at) values
  (pg_temp.pid(82), pg_temp.pid(11), true, 'Well done', 'APPROVED', pg_temp.pid(11), now());
set local role service_role;
select ok(pg_temp.staff(51)::text not like '%Draft post%', 'an approved result cannot show its pending post');
reset role;
update private.user_group_post_checks set approval_status = 'PENDING', approved_by = null, approved_at = null
  where post_id = pg_temp.pid(82);
set local role service_role;
select ok(pg_temp.staff(51)::text not like '%Draft post%', 'and hides it once the result waits for approval again');
reset role;
delete from private.user_group_post_checks where post_id = pg_temp.pid(82);
set local role service_role;
select is(pg_temp.staff(52) #>> '{records,periodStart}', '2026-11-01',
  'a report without a period is filed like the Reports screen files it');
select is(pg_temp.staff(51, false) #> '{records,marks}', 'null'::jsonb,
  'staff who cannot see scores get no marks');
select is(pg_temp.staff(51, false) #> '{records,lessons,0,homework,0}',
  '{"title":"Workbook p. 12","description":"Exercises 1 to 4","completed":true,"score":null,"maxScore":null}'::jsonb,
  'nor homework marks');
select is(pg_temp.staff(51, true, false) #> '{records,lessons}', '[]'::jsonb,
  'staff who cannot see class posts get no lessons');
select is(pg_temp.staff(51, true, true, false) #> '{records,attendance}', 'null'::jsonb,
  'staff who cannot see attendance get no counts');
select is((select jsonb_agg(l -> 'status') from jsonb_array_elements(
  pg_temp.staff(51, true, true, false) #> '{records,lessons}') l), '[null, null, null, null]'::jsonb,
  'and no status on a lesson');
select is(jsonb_build_array(pg_temp.staff(52) -> 'className', pg_temp.staff(52) -> 'reports'),
  '["English A2", []]'::jsonb, 'before anything is shared the family has no scores to compare');
select isnt(pg_temp.staff(51, false) ->> 'digest', pg_temp.staff(51) ->> 'digest',
  'and cannot approve marks they did not see');
select throws_ok($$select pg_temp.staff(99)$$, 'P0002', null, 'an unknown report has no records');
select throws_ok($$select private.staff_parent_portal_report_records('easy', pg_temp.pid(20), pg_temp.fam(),
  pg_temp.pid(51), true, true, true)$$, 'P0002', null, 'a second workspace cannot preview the records');

-- Publishing needs the previewed digest.
select throws_ok($$select pg_temp.publish(51, repeat('0', 64))$$, 'PT409', null,
  'records that differ from the preview are refused');
select is(pg_temp.release(51), null, 'and nothing is published');
select throws_ok($$select pg_temp.publish(51, pg_temp.staff(51) ->> 'digest', false)$$, 'PT409', null,
  'a digest with marks is refused without the scores permission');
select is(pg_temp.publish(51, pg_temp.staff(51) ->> 'digest'), 1, 'the previewed records are published');
select is(jsonb_array_length(pg_temp.reports(2) -> 'reports'), 1, 'a report that was never shared is not listed');
select is(pg_temp.reports(2, pg_temp.pid(52)) -> 'report', 'null'::jsonb, 'nor read by its own ID');
select is(pg_temp.publish(52, null), 1, 'a report can be published without records');

-- The guardian reads the list and one report.
select is(jsonb_array_length(pg_temp.reports(2) -> 'reports'), 2, 'both reports are listed');
select ok(not (pg_temp.reports(2) #> '{reports,0}') ? 'records', 'the list carries no class records');
select is(pg_temp.reports(2, pg_temp.release(51)) #>> '{report,records,lessons,0,title}', 'Travel stories',
  'one report carries its lessons');
select ok(pg_temp.reports(2, pg_temp.release(51))::text not like '%postIds%', 'source IDs stay private');
reset role;
savepoint pending_again;
update private.user_group_posts set post_approval_status = 'PENDING', approved_by = null, approved_at = null
where id = pg_temp.pid(80);
select ok(pg_temp.reports(2, pg_temp.release(51))::text not like '%Travel stories%',
  'losing post approval hides its saved lesson');
select is(private.parent_portal_visible_records('{"lessons":[{"title":"Legacy"}]}'::jsonb,
  null, false) #>> '{lessons,0,title}', 'Legacy', 'legacy lessons remain as approved');
rollback to savepoint pending_again;
set local role service_role;
select is(pg_temp.reports(2, pg_temp.release(51)) #> '{report,attendance}',
  '{"present":1,"late":1,"absent":0}'::jsonb, 'and its attendance');
select is(pg_temp.reports(2, pg_temp.release(52)) #> '{report,records}', 'null'::jsonb,
  'a report published without records says so');
select is(pg_temp.reports(3), '{"child":null}'::jsonb, 'another parent reads nothing');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(32), pg_temp.pid(1)),
  null, 'staff verify the child''s other parent');
select is(private.read_partner_parent_reports('easy', pg_temp.pid(3), v.id, r.id) -> 'report', 'null'::jsonb,
  'who cannot open a report shared with the first')
from private.parent_portal_verifications v, (select pg_temp.release(51)) r(id) where v.link_id = pg_temp.pid(32);
select is(private.read_partner_parent_reports('easy', pg_temp.pid(3), v.id) -> 'reports', '[]'::jsonb,
  'or see it listed') from private.parent_portal_verifications v where v.link_id = pg_temp.pid(32);
select is(pg_temp.reports(2, pg_temp.pid(99)) -> 'report', 'null'::jsonb, 'an unknown report is empty');

-- Later edits stay private.
reset role;
update private.user_group_posts set title = 'Edited later' where id = pg_temp.pid(80);
set local role service_role;
select is(pg_temp.reports(2, pg_temp.release(51)) #>> '{report,records,lessons,0,title}', 'Travel stories',
  'the family keeps reading the published copy');
select is(pg_temp.staff(51) ->> 'saved', 'true', 'staff see the published copy too');
select is(pg_temp.staff(51, false) #> '{records,lessons,0,homework,0,score}', 'null'::jsonb,
  'without its scores when they may not see any');
select ok(not exists (select from jsonb_array_elements(pg_temp.staff(51,false) -> 'reports') r
  where r ->> 'score' is not null), 'comparison scores require score access too');
select is((select jsonb_agg(r -> 'score' order by r ->> 'score') from jsonb_array_elements(pg_temp.staff(51) -> 'reports') r),
  '["8.5", null]'::jsonb, 'staff read the same scores the family can compare');

-- A mark's comment reaches a report only while staff share it.
select is(pg_temp.speaking(pg_temp.reports(2, pg_temp.release(51)) #> '{report,records}') -> 'feedback',
  'null'::jsonb, 'a comment nobody shared stays out of the report');
select is(pg_temp.share_mark(75), 1, 'share the mark itself');
select is(pg_temp.share_comment('Clear voice'), 'Clear voice', 'and its comment');
select is(pg_temp.speaking(pg_temp.reports(2, pg_temp.release(51)) #> '{report,records}'),
  '{"kind":"mark","name":"Speaking","value":"7.5","unit":"/10","date":"2026-11-20","feedback":"Clear voice"}'::jsonb,
  'then the report carries it, without any internal ID');
select is(pg_temp.speaking(pg_temp.staff(51) -> 'records') -> 'commentNotShared', 'false'::jsonb,
  'staff see that it is shared');

-- Withdrawing the mark hides it in the report the family already has.
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(),
  (select id from private.parent_portal_releases where metric_id = pg_temp.pid(75)), pg_temp.pid(1))$$,
  'staff withdraw the mark');
select is(pg_temp.speaking(pg_temp.reports(2, pg_temp.release(51)) #> '{report,records}'), null,
  'the report no longer shows it');
select is(jsonb_array_length(pg_temp.reports(2, pg_temp.release(51)) #> '{report,records,marks}'), 1,
  'and keeps the other marks');
select is(pg_temp.speaking(pg_temp.staff(51) -> 'records'), null, 'staff see the same');

-- Reinstating a deleted column must never make an old report reference it.
reset role;
create function pg_temp.check_restoration() returns boolean language plpgsql as $$
declare hidden boolean;
begin
  begin
    if not private.remove_user_group_metric(pg_temp.pid(10),pg_temp.pid(50),pg_temp.pid(75),pg_temp.pid(1))
       then return false; end if;
    if not private.restore_user_group_metric(pg_temp.pid(10),pg_temp.pid(50),pg_temp.pid(75))
       then return false; end if;
    hidden := pg_temp.reports(2, pg_temp.release(51)) #> '{report,records}' is not null
      and pg_temp.speaking(pg_temp.reports(2, pg_temp.release(51)) #> '{report,records}') is null;
    raise exception using errcode='Z0011';
  exception when sqlstate 'Z0011' then return hidden;
  end;
end;
$$;
select ok(pg_temp.check_restoration(),'restoring the column keeps the withdrawn mark out of the guardian report');
set local role service_role;

-- A new report revision hides the report until it is published again.
reset role;
update private.external_user_monthly_reports set content = 'Rewritten', review_revision = review_revision + 1
where id = pg_temp.pid(51);
set local role service_role;
select is(pg_temp.reports(2, pg_temp.release(51)) -> 'report', 'null'::jsonb, 'a changed report is hidden');

-- Withdrawal deletes the copy.
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(),
  pg_temp.release(51), pg_temp.pid(1))$$, 'staff withdraw the report');
reset role;
select is((select count(*) from private.parent_portal_report_records), 0::bigint, 'the saved copy is deleted');

-- So does ending the family's access.
update private.external_user_monthly_reports set report_approval_status = 'APPROVED',
  approved_at = now(), delivery_status = 'sent', delivered_at = now(), generation_status = 'ready'
where id = pg_temp.pid(51);
set local role service_role;
select is(pg_temp.speaking(pg_temp.staff(51) -> 'records'), null, 'a new report leaves the withdrawn mark out');
select is(pg_temp.publish(51, pg_temp.staff(51) ->> 'digest'), 1, 'the report can be published again');
select lives_ok($$select private.staff_parent_portal_revoke_family('easy', pg_temp.pid(10), pg_temp.fam(),
  pg_temp.pid(1))$$, 'staff stop sharing with the family');
reset role;
select is((select count(*) from private.parent_portal_report_records), 0::bigint,
  'no copy outlives the family''s access');
set local role service_role;
select throws_ok($$select pg_temp.staff(51)$$, 'P0002', null, 'staff preview nothing for a family without access');
select is(pg_temp.reports(2), '{"child":null}'::jsonb, 'and the family reads nothing');

-- Verifying the family again starts afresh: the mark was withdrawn from the
-- earlier access, not from this one.
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(31), pg_temp.pid(1)),
  null, 'staff verify the family again');
select isnt(pg_temp.speaking(pg_temp.staff(51) -> 'records'), null, 'the mark is offered again');
reset role;
select * from finish();
rollback;
