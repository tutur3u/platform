-- Teacher comments on tests and marks, and the homework columns they sit
-- beside. Synthetic data only; rolls back.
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
create function pg_temp.publish(p_kind text, p_source integer) returns integer
language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid(10), pg_temp.fam(), pg_temp.pid(1),
    (select jsonb_build_array(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest))
     from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam()) p
     where p.kind = p_kind and p.source_id = pg_temp.pid(p_source)))
$$;
create function pg_temp.staff_feedback(p_source integer) returns text language sql stable as $$
  select feedback from private.staff_parent_portal_preview_details(
    'easy', pg_temp.pid(10), pg_temp.fam(), true, true, true) where source_id = pg_temp.pid(p_source)
$$;
create function pg_temp.parent_feedback() returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(x -> 'feedback' order by x ->> 'title'), '[]')
  from jsonb_array_elements(private.read_partner_parent_portal('easy', pg_temp.pid(2), pg_temp.fam()) -> 'results') x
$$;

select ok(not has_function_privilege(r::name,
  'private.staff_parent_portal_comment(text,uuid,uuid,uuid,text,uuid,text)', 'execute'), r || ' cannot comment')
from (values ('anon'), ('authenticated')) roles(r);
select ok(not has_table_privilege(r::name, 'private.parent_portal_exam_comments', p), r || ' cannot ' || p || ' comments')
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
values (pg_temp.pid(31), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(4), pg_temp.pid(11), 'active', now());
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
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(31), pg_temp.pid(1)),
  null, 'staff verify the family');

select is(pg_temp.comment('attempt', 72, 'Check your spelling'), 'Check your spelling', 'comment on a test');
select is(pg_temp.staff_feedback(72), 'Check your spelling', 'staff see it before sharing');
select is(pg_temp.staff_feedback(75), null, 'an uncommented mark has none');
select is(pg_temp.parent_feedback(), '[]'::jsonb, 'the family reads nothing before the test is shared');
select is(pg_temp.publish('attempt', 72), 1, 'share the test');
select is(pg_temp.publish('metric', 75), 1, 'share the mark');
select is(pg_temp.parent_feedback(), '["Check your spelling", null]'::jsonb, 'the family reads the comment');
select is(pg_temp.comment('metric', 75, '  Clear voice  '), 'Clear voice', 'comment on a shared mark');
select is(pg_temp.comment('attempt', 72, 'Better spelling'), 'Better spelling', 'edit a comment');
select is(pg_temp.parent_feedback(), '["Better spelling", "Clear voice"]'::jsonb, 'both reach the family at once');
select is(pg_temp.comment('attempt', 72, '  '), null, 'a blank comment clears it');
select is(pg_temp.parent_feedback(), '[null, "Clear voice"]'::jsonb, 'and the family stops reading it');

select throws_ok($$select pg_temp.comment('attempt', 73, 'x')$$, 'P0002', null, 'a classmate''s test is refused');
select throws_ok($$select pg_temp.comment('report', 72, 'x')$$, '22023', null, 'only tests and marks take comments');
select throws_ok($$select pg_temp.comment('attempt', 72, repeat('x', 2001))$$, '22023', null, 'long comments are refused');
select throws_ok($$select pg_temp.comment('attempt', 72, 'x', 4)$$, '42501', null, 'a student cannot comment on themself');
select throws_ok($$select pg_temp.comment('attempt', 72, 'x', 2)$$, '42501', null, 'nor can the guardian');

-- Homework columns: shape limits, and a changed item is a new review revision.
reset role;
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
