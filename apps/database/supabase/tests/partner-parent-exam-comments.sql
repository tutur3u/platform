-- Teacher comments on tests and marks, and the homework columns they sit
-- beside: who reads a comment, and when. Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a76b0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam() returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(31)
$$;
create function pg_temp.comment(p_kind text, p_source integer, p_text text, p_actor integer default 1)
returns text language sql volatile as $$
  select private.staff_parent_portal_comment('easy', pg_temp.pid(10), pg_temp.fam(),
    pg_temp.pid(p_actor), p_kind, pg_temp.pid(p_source), p_text)
$$;
create function pg_temp.fam3() returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(32)
$$;
create function pg_temp.share(p_kind text, p_source integer, p_text text, p_actor integer default 1)
returns text language sql volatile as $$
  select private.staff_parent_portal_share_comment('easy', pg_temp.pid(10), pg_temp.fam(),
    pg_temp.pid(p_actor), p_kind, pg_temp.pid(p_source), p_text)
$$;
create function pg_temp.copies(p_scores boolean default true) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(c.value order by c.value ->> 'comment'), '[]')
  from jsonb_each(private.staff_parent_portal_shared_copies(
    'easy', pg_temp.pid(10), pg_temp.fam(), p_scores, true)) c
$$;
create function pg_temp.publish(p_kind text, p_source integer, p_fam uuid default null) returns integer
language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid(10), coalesce(p_fam, pg_temp.fam()), pg_temp.pid(1),
    (select jsonb_build_array(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest))
     from private.staff_parent_portal_preview('easy', pg_temp.pid(10), coalesce(p_fam, pg_temp.fam())) p
     where p.kind = p_kind and p.source_id = pg_temp.pid(p_source)))
$$;
create function pg_temp.staff_feedback(p_source integer) returns text language sql stable as $$
  select feedback from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(), true, true, true) where source_id = pg_temp.pid(p_source)
$$;
create function pg_temp.parent_feedback(p_parent integer default 2, p_fam uuid default null) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(x -> 'feedback' order by x ->> 'title'), '[]')
  from jsonb_array_elements(private.read_partner_parent_portal(
    'easy', pg_temp.pid(p_parent), coalesce(p_fam, pg_temp.fam())) -> 'results') x
$$;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values ('private.staff_parent_portal_comment(text,uuid,uuid,uuid,text,uuid,text)'),
  ('private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text)'),
  ('private.staff_parent_portal_shared_copies(text,uuid,uuid,boolean,boolean)')) fns(f);
select ok(not has_table_privilege(r::name, 'private.parent_portal_exam_comments', p), r || ' cannot ' || p || ' drafts')
from (values ('anon', 'select'), ('authenticated', 'select'), ('service_role', 'select'),
  ('service_role', 'insert'), ('service_role', 'update'), ('service_role', 'delete')) roles(r, p);
select ok(not has_table_privilege(r::name, 'private.parent_portal_shared_comments', p),
  r || ' cannot ' || p || ' shared comments')
from (values ('anon', 'select'), ('authenticated', 'select'), ('service_role', 'insert'),
  ('service_role', 'update'), ('service_role', 'delete')) roles(r, p);

-- Staff 1, parents 2 and 3, student 4 and classmate 5.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 5) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 5) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted, timezone)
values (pg_temp.pid(10), 'Records tenant', pg_temp.pid(1), false, false, 'Asia/Ho_Chi_Minh');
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


insert into public.course_tests (id, course_id, name, is_published, is_score_published)
values (pg_temp.pid(70), pg_temp.pid(50), 'A test', true, true);
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score) values
  (pg_temp.pid(72), pg_temp.pid(70), pg_temp.pid(4), now() - interval '1 day', 9),
  (pg_temp.pid(73), pg_temp.pid(70), pg_temp.pid(5), now() - interval '1 day', 1);
insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.pid(75), pg_temp.pid(10), pg_temp.pid(50), 'B mark', '/10');
insert into public.user_indicators (user_id, indicator_id, value, created_at) values
  (pg_temp.pid(11), pg_temp.pid(75), 7.5, now() - interval '1 day'),
  (pg_temp.pid(12), pg_temp.pid(75), 2, now() - interval '1 day');

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(l), pg_temp.pid(1)),
  null, 'staff verify a parent of the same child') from (values (31), (32)) links(l);

select is(pg_temp.comment('attempt', 72, 'Check your spelling'), 'Check your spelling', 'comment on a test');
select is(pg_temp.staff_feedback(72), 'Check your spelling', 'staff see it before sharing');
select is(pg_temp.staff_feedback(75), null, 'an uncommented mark has none');
select is(pg_temp.parent_feedback(), '[]'::jsonb, 'the family reads nothing before the test is shared');
select throws_ok($$select pg_temp.share('attempt', 72, 'Check your spelling')$$, 'P0002', null,
  'a comment waits for its test to be shared');
select is(pg_temp.publish('attempt', 72), 1, 'share the test');
select is(pg_temp.parent_feedback(), '[null]'::jsonb, 'a mark that was never shared is not listed');
select is(pg_temp.publish('metric', 75), 1, 'share the mark');
select is(pg_temp.publish('attempt', 72, pg_temp.fam3()), 1, 'share the test with the other parent too');
select is(pg_temp.parent_feedback(), '[null, null]'::jsonb, 'sharing a test does not share its comment');

select throws_ok($$select pg_temp.share('attempt', 72, 'Something else')$$, 'PT409', null,
  'only the saved comment can be shared');
select is(pg_temp.share('attempt', 72, 'Check your spelling'), 'Check your spelling', 'share the comment');
select is(pg_temp.parent_feedback(), '["Check your spelling", null]'::jsonb, 'this parent reads it');
select is(pg_temp.parent_feedback(3, pg_temp.fam3()), '[null]'::jsonb, 'the other parent does not');
select is(pg_temp.copies(), '[{"comment":"Check your spelling"}]'::jsonb, 'staff see what this parent reads');
select is(pg_temp.copies(false), '[]'::jsonb, 'unless they cannot see scores');

select is(pg_temp.comment('attempt', 72, 'Better spelling'), 'Better spelling', 'edit the comment');
select is(pg_temp.parent_feedback(), '["Check your spelling", null]'::jsonb, 'the parent keeps the earlier one');
select is(pg_temp.staff_feedback(72), 'Better spelling', 'staff see the edit');
select is(pg_temp.share('attempt', 72, 'Better spelling'), 'Better spelling', 'share the edit');
select is(pg_temp.parent_feedback(), '["Better spelling", null]'::jsonb, 'then the parent reads it');
select is(pg_temp.share('attempt', 72, null), null, 'stop sharing the comment');
select is(pg_temp.parent_feedback(), '[null, null]'::jsonb, 'the parent keeps the grade only');
select is(pg_temp.comment('metric', 75, '  Clear voice  '), 'Clear voice', 'comment on a shared mark');
select is(pg_temp.share('metric', 75, 'Clear voice'), 'Clear voice', 'share it');
select is(pg_temp.comment('attempt', 72, '  '), null, 'a blank comment clears the draft');

select throws_ok($$select pg_temp.share('metric', 75, 'Clear voice', 2)$$, '42501', null, 'the guardian cannot share');
select throws_ok($$select pg_temp.share('metric', 75, 'Clear voice', 4)$$, '42501', null, 'nor can the student');
select throws_ok($$select pg_temp.share('report', 75, 'Clear voice')$$, '22023', null, 'a report takes no comment');
select throws_ok(format('select private.staff_parent_portal_share_comment(''easy'', %L, %L, %L, ''metric'', %L, ''x'')',
  pg_temp.pid(99), pg_temp.fam(), pg_temp.pid(1), pg_temp.pid(75)), 'P0002', null, 'nor can another workspace');
select is(private.staff_parent_portal_shared_copies('easy', pg_temp.pid(99), pg_temp.fam(), true, true),
  '{}'::jsonb, 'which reads nothing shared either');
select lives_ok($$select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(),
  (select id from private.parent_portal_releases where metric_id = pg_temp.pid(75)
     and verification_id = pg_temp.fam()), pg_temp.pid(1))$$, 'withdraw the mark');
select is(pg_temp.publish('metric', 75), 1, 'and share it again');
select is(pg_temp.parent_feedback(), '[null, null]'::jsonb, 'its comment has to be shared again');

select throws_ok($$select pg_temp.comment('attempt', 73, 'x')$$, 'P0002', null, 'a classmate''s test is refused');
select throws_ok($$select pg_temp.comment('report', 72, 'x')$$, '22023', null, 'only tests and marks take comments');
select throws_ok($$select pg_temp.comment('attempt', 72, repeat('x', 2001))$$, '22023', null, 'long comments are refused');
select throws_ok($$select pg_temp.comment('attempt', 72, 'x', 4)$$, '42501', null, 'a student cannot comment on themself');
select throws_ok($$select pg_temp.comment('attempt', 72, 'x', 2)$$, '42501', null, 'nor can the guardian');

-- Comments on marks also work for a student without an account.
reset role;
update public.tulearn_parent_student_links set student_platform_user_id = null
where id = (select link_id from private.parent_portal_verifications where id = pg_temp.fam());
update private.parent_portal_verifications set student_id = null where id = pg_temp.fam();
select isnt(pg_temp.staff_feedback(75), null, 'staff see the comment on the mark');
select lives_ok($$select pg_temp.share('metric', 75, pg_temp.staff_feedback(75))$$, 'and share it');
select is(pg_temp.parent_feedback() -> 0 #>> '{}', pg_temp.staff_feedback(75), 'the parent reads it');

-- A contact-only link also checks every current account when staff write.
delete from public.workspace_user_linked_users
where ws_id = pg_temp.pid(10) and platform_user_id = pg_temp.pid(4);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid(10), pg_temp.pid(1), pg_temp.pid(11))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
select throws_ok($$select pg_temp.comment('metric', 75, 'edit')$$,
  '42501', 'parent_portal_self_publication', 'a newly linked staff account cannot edit its mark');
select throws_ok($$select pg_temp.share('metric', 75, null)$$,
  '42501', 'parent_portal_self_publication', 'a newly linked staff account cannot share its comment');
select throws_ok($$select private.parent_portal_publish_reviewed('easy', pg_temp.pid(10),
  pg_temp.fam(), pg_temp.pid(1), jsonb_build_array(jsonb_build_object('kind','metric','id',pg_temp.pid(75))))$$,
  '42501', 'parent_portal_self_publication', 'a newly linked staff account cannot publish its mark');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid(10), pg_temp.pid(4), pg_temp.pid(11));
select throws_ok($$select pg_temp.comment('metric', 75, 'edit')$$,
  '42501', 'parent_portal_self_publication', 'a second account does not allow editing');
select throws_ok($$select pg_temp.share('metric', 75, null)$$,
  '42501', 'parent_portal_self_publication', 'a second account does not allow sharing');
select throws_ok($$select private.parent_portal_publish_reviewed('easy', pg_temp.pid(10),
  pg_temp.fam(), pg_temp.pid(1), jsonb_build_array(jsonb_build_object('kind','metric','id',pg_temp.pid(75))))$$,
  '42501', 'parent_portal_self_publication', 'a second account does not allow publishing');

-- Homework columns: shape limits, and a changed item is a new review revision.
insert into private.user_group_posts (id, group_id, title) values (pg_temp.pid(80), pg_temp.pid(50), 'Lesson');
select throws_ok($$update private.user_group_posts set homework_content = '{}' where id = pg_temp.pid(80)$$,
  '23514', null, 'homework is a list');
select throws_ok($$update private.user_group_posts set homework_content =
  (select jsonb_agg(n) from generate_series(1, 21) n) where id = pg_temp.pid(80)$$, '23514', null, 'of at most 20 items');
update private.user_group_posts set homework_content = '[{"title":"Read"}]' where id = pg_temp.pid(80);
select is((select review_revision from private.user_group_posts where id = pg_temp.pid(80)), 2::bigint,
  'editing homework advances the post revision');
insert into private.user_group_post_checks (post_id, user_id, is_completed)
values (pg_temp.pid(80), pg_temp.pid(11), false);
update private.user_group_post_checks set homework_results = '{"a":{"completed":true}}' where post_id = pg_temp.pid(80);
select is((select review_revision from private.user_group_post_checks where post_id = pg_temp.pid(80)), 2::bigint,
  'editing results advances the check revision');
select * from finish();
rollback;
