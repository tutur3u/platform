-- A mark changed after its report was published: when the report leaves it out
-- and when it shows the new value. Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a75c0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam() returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(31)
$$;
create function pg_temp.staff() returns jsonb language sql stable as $$
  select private.staff_parent_portal_report_records('easy', pg_temp.pid(10), pg_temp.fam(),
    pg_temp.pid(51), true, true, true)
$$;
-- Shares one previewed item; a report goes with the records of its preview.
create function pg_temp.share(p_source integer, p_records text default null)
returns integer language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid(10), pg_temp.fam(), pg_temp.pid(1),
    (select jsonb_build_array(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest)
        || case when p.kind = 'report' then jsonb_build_object('recordsDigest', p_records,
             'includeScores', true, 'includePosts', true, 'includeAttendance', true)
           else '{}'::jsonb end)
     from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam()) p
     where p.source_id = pg_temp.pid(p_source)))
$$;
create function pg_temp.family_marks() returns jsonb language sql stable as $$
  select private.read_partner_parent_reports('easy', pg_temp.pid(2), pg_temp.fam(), r.id)
    #> '{report,records,marks}'
  from private.parent_portal_releases r where r.report_id = pg_temp.pid(51)
$$;
-- One mark's value in the family's report, or null when the report has none.
create function pg_temp.reads(p_name text) returns text language sql stable as $$
  select x ->> 'value' from jsonb_array_elements(pg_temp.family_marks()) x where x ->> 'name' = p_name
$$;
create function pg_temp.staff_reads(p_name text) returns text language sql stable as $$
  select x ->> 'value' from jsonb_array_elements(pg_temp.staff() #> '{records,marks}') x
  where x ->> 'name' = p_name
$$;

select ok(not has_function_privilege(r::name,
  'private.parent_portal_visible_records(jsonb,uuid,boolean)', 'execute'), r || ' cannot call the reader')
from (values ('public'), ('anon'), ('authenticated'), ('service_role')) roles(r);

-- Staff 1, parent 2, student 4 and classmate 5.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from unnest(array[1, 2, 4, 5]) n;
insert into public.users (id) select pg_temp.pid(n) from unnest(array[1, 2, 4, 5]) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted, timezone)
values (pg_temp.pid(10), 'Changed marks tenant', pg_temp.pid(1), false, false, 'Asia/Ho_Chi_Minh');
insert into public.workspace_users (id, ws_id, display_name)
values (pg_temp.pid(11), pg_temp.pid(10), 'Sam'), (pg_temp.pid(12), pg_temp.pid(10), 'Classmate');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid(10), pg_temp.pid(4), pg_temp.pid(11))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.pid(31), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(4), pg_temp.pid(11), 'active', now());
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('easy', pg_temp.pid(10), true)
on conflict (partner) do update set ws_id = excluded.ws_id, enabled = true;
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid(50), pg_temp.pid(10), 'English A2', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role) values
  (pg_temp.pid(50), pg_temp.pid(11), 'STUDENT'), (pg_temp.pid(50), pg_temp.pid(12), 'STUDENT');
insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, cadence, period_start, period_end, created_at,
   updated_at, generation_status, report_approval_status, approved_at, approved_by, delivery_status, delivered_at)
values (pg_temp.pid(51), pg_temp.pid(11), pg_temp.pid(50), 'November', 'Great month', '', 8.5, 'monthly',
  '2026-11-01', '2026-11-30', now(), now(), 'ready', 'APPROVED', now(), pg_temp.pid(11), 'sent', now());
insert into public.course_tests (id, course_id, name, is_published, is_score_published)
values (pg_temp.pid(70), pg_temp.pid(50), 'Unit 5 quiz', true, true);
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score) values
  (pg_temp.pid(72), pg_temp.pid(70), pg_temp.pid(4), '2026-11-08 10:00+07', 9),
  (pg_temp.pid(74), pg_temp.pid(70), pg_temp.pid(5), '2026-11-08 10:00+07', 1);
insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.pid(75), pg_temp.pid(10), pg_temp.pid(50), 'Speaking', '/10');
insert into public.user_indicators (user_id, indicator_id, value, created_at) values
  (pg_temp.pid(11), pg_temp.pid(75), 7.5, '2026-11-20 10:00+07'),
  (pg_temp.pid(12), pg_temp.pid(75), 2, '2026-11-20 10:00+07');

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(31), pg_temp.pid(1)),
  null, 'staff verify the family');
select is(pg_temp.share(51, pg_temp.staff() ->> 'digest'), 1, 'staff share the report');
select is(jsonb_build_array(pg_temp.reads('Unit 5 quiz'), pg_temp.reads('Speaking')), '["9", "7.5"]'::jsonb,
  'unchanged marks show without being shared on their own');

-- A test score staff hide again without changing it.
reset role;
update public.course_tests set is_score_published = false where id = pg_temp.pid(70);
set local role service_role;
select is(pg_temp.reads('Unit 5 quiz'), null, 'an unchanged score that staff hide leaves the report');
select is(pg_temp.staff_reads('Unit 5 quiz'), null, 'and the staff preview');
select is(pg_temp.reads('Speaking'), '7.5', 'the other marks stay');
reset role;
update public.course_tests set is_score_published = true, is_published = false where id = pg_temp.pid(70);
set local role service_role;
select is(pg_temp.reads('Unit 5 quiz'), null, 'so does the score of a test that is no longer published');
reset role;
update public.course_tests set is_published = true where id = pg_temp.pid(70);
set local role service_role;
select is(pg_temp.reads('Unit 5 quiz'), '9', 'the score shows again once staff publish it again');

-- A mark that was shared on its own, then changed.
select is(pg_temp.share(75), 1, 'staff share the mark');
reset role;
update public.user_indicators set value = 8
  where user_id = pg_temp.pid(11) and indicator_id = pg_temp.pid(75);
set local role service_role;
select is(pg_temp.reads('Speaking'), null, 'a changed mark leaves the report');
select is(pg_temp.staff_reads('Speaking'), null, 'staff see that it is gone');
select is(pg_temp.reads('Unit 5 quiz'), '9', 'the unchanged marks stay');
select is(pg_temp.share(75), 1, 'staff share the new value');
select is((select x from jsonb_array_elements(pg_temp.family_marks()) x where x ->> 'name' = 'Speaking'),
  '{"kind":"mark","name":"Speaking","value":"8","unit":"/10","date":"2026-11-20","feedback":null}'::jsonb,
  'then the report shows the new value, without any internal ID');
select is(pg_temp.staff_reads('Speaking'), '8', 'and so does the staff preview');
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(),
  (select id from private.parent_portal_releases where metric_id = pg_temp.pid(75)), pg_temp.pid(1))$$,
  'staff withdraw the mark');
select is(pg_temp.reads('Speaking'), null, 'a withdrawn mark stays out');

-- A test score that was never shared on its own.
reset role;
update public.course_test_attempts set score = 9.5 where id = pg_temp.pid(72);
set local role service_role;
select is(pg_temp.reads('Unit 5 quiz'), null, 'a changed score leaves the report');
select is(pg_temp.share(72), 1, 'staff share the new score');
select is(pg_temp.reads('Unit 5 quiz'), '9.5', 'then the report shows it');
reset role;
update public.course_tests set is_score_published = false where id = pg_temp.pid(70);
set local role service_role;
select is(pg_temp.reads('Unit 5 quiz'), null, 'a new score that staff hide again leaves the report');
reset role;
update public.course_tests set is_score_published = true where id = pg_temp.pid(70);
update public.course_test_attempts set score = null where id = pg_temp.pid(72);
set local role service_role;
select is(pg_temp.reads('Unit 5 quiz'), null, 'a cleared score leaves the report');
reset role;
update public.course_test_attempts set score = 9 where id = pg_temp.pid(72);
set local role service_role;
select is(pg_temp.reads('Unit 5 quiz'), '9', 'the published value shows again once it is restored');

reset role;
select * from finish();
rollback;
