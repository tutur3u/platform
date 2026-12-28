-- Feedback on gradebook marks, and removing and restoring a gradebook column.
-- Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a78d0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values ('private.read_teach_marks(uuid)'),('private.save_teach_marks(uuid,uuid,uuid,jsonb)'),
  ('private.save_teach_results(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb)'),
  ('private.edit_teach_post(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb)'),
  ('private.move_unambiguous_mark_feedback()'),
  ('private.remove_user_group_metric(uuid,uuid,uuid,uuid)'),
  ('private.restore_user_group_metric(uuid,uuid,uuid)'),
  ('private.user_group_post_marking_progress(uuid)')) fns(f);
select ok(not has_table_privilege(r::name, v, 'select'),r || ' cannot read ' || v)
from (values ('anon'), ('authenticated'), ('service_role')) roles(r)
cross join (values ('private.parent_portal_metric_bindings'),
  ('private.parent_portal_exam_comments'), ('private.parent_portal_unresolved_feedback')) views(v);
select hasnt_column('public','user_indicators','feedback','old mark readers never receive feedback');
select ok(not has_table_privilege(r::name, 'private.teach_mark_feedback', 'select'),
  r || ' cannot read feedback')
from (values ('anon'), ('authenticated'), ('service_role')) roles(r);
set local role anon;
select throws_ok('select feedback from private.teach_mark_feedback','42501',null,'anonymous read refused');
reset role;
set local role authenticated;
select throws_ok('select feedback from private.teach_mark_feedback','42501',null,'signed-in read refused');
select throws_ok('select * from private.read_teach_marks(null)','42501',null,'signed-in RPC refused');
reset role;
select ok(has_column_privilege('authenticated', 'public.user_indicators', 'value', 'select'),
  'a mark stays readable under its row policy');
select ok(not has_table_privilege(r::name, t, 'select'), r || ' cannot read ' || t)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values ('private.removed_user_group_metrics'),
  ('private.parent_portal_exam_comments'), ('private.parent_portal_attempt_comments')) tables(t);

insert into auth.users (id, email) values (pg_temp.pid(1), 'teach-feedback-owner@example.test');
insert into public.workspaces (id, name, creator_id) values
  (pg_temp.pid(10), 'Feedback center', pg_temp.pid(1)),
  (pg_temp.pid(11), 'Other center', pg_temp.pid(1));
insert into public.workspace_users (id, ws_id, full_name, archived) values
  (pg_temp.pid(20), pg_temp.pid(10), 'First pupil', false),
  (pg_temp.pid(21), pg_temp.pid(10), 'Second pupil', false),
  (pg_temp.pid(22), pg_temp.pid(10), 'Archived pupil', true),
  (pg_temp.pid(23), pg_temp.pid(10), 'Teacher', false);
insert into public.workspace_user_groups (id, ws_id, name) values
  (pg_temp.pid(30), pg_temp.pid(10), 'Class'), (pg_temp.pid(31), pg_temp.pid(10), 'Other class');
insert into public.workspace_user_groups_users (group_id, user_id, role) values
  (pg_temp.pid(30), pg_temp.pid(20), 'STUDENT'), (pg_temp.pid(30), pg_temp.pid(21), 'STUDENT'),
  (pg_temp.pid(30), pg_temp.pid(22), 'STUDENT'), (pg_temp.pid(30), pg_temp.pid(23), 'TEACHER');
insert into public.user_group_metrics (id, ws_id, group_id, name, unit, factor)
values (pg_temp.pid(40), pg_temp.pid(10), pg_temp.pid(30), 'Unit 6', 'points', 2);
grant execute on function pg_temp.pid(integer) to service_role;
set local role service_role;
insert into public.user_indicators(user_id,indicator_id,value,creator_id)
values (pg_temp.pid(20),pg_temp.pid(40),8.5,pg_temp.pid(23));
select private.save_teach_marks(pg_temp.pid(10),pg_temp.pid(30),pg_temp.pid(23),
  jsonb_build_array(jsonb_build_object('user_id',pg_temp.pid(20),'indicator_id',pg_temp.pid(40),'feedback','Clear progress.'),
                    jsonb_build_object('user_id',pg_temp.pid(21),'indicator_id',pg_temp.pid(40),'feedback','Was away.')));
select is((select value from private.read_teach_marks(pg_temp.pid(30)) where user_id=pg_temp.pid(20)),
  8.5::numeric,'comment-only changes preserve the mark');
select throws_ok($$select private.save_teach_marks(pg_temp.pid(10),pg_temp.pid(31),pg_temp.pid(23),
  jsonb_build_array(jsonb_build_object('user_id',pg_temp.pid(20),'indicator_id',pg_temp.pid(40),'feedback','other')))$$,
  '22023',null,'wrong class cannot change a mark');
update public.user_indicators set value=9 where user_id=pg_temp.pid(20);
select results_eq($$select value,feedback from private.read_teach_marks(pg_temp.pid(30)) where user_id=pg_temp.pid(20)$$,
  $$values (9::numeric,'Clear progress.'::text)$$,'old score writer preserves new feedback');
select private.save_teach_marks(pg_temp.pid(10),pg_temp.pid(30),pg_temp.pid(23),
  jsonb_build_array(jsonb_build_object('user_id',pg_temp.pid(20),'indicator_id',pg_temp.pid(40),'value',8.5)));
reset role;
select throws_ok($$update private.teach_mark_feedback set feedback = '  '
  where indicator_id = pg_temp.pid(40)$$, '23514', null, 'blank feedback is refused');
select throws_ok($$update private.teach_mark_feedback set feedback = repeat('x', 2001)
  where indicator_id = pg_temp.pid(40)$$, '23514', null, 'feedback has a limit');

select is(private.remove_user_group_metric(pg_temp.pid(10), pg_temp.pid(31), pg_temp.pid(40), pg_temp.pid(1)),
  false, 'a column of another class is not removed');
select is(private.remove_user_group_metric(pg_temp.pid(11), pg_temp.pid(30), pg_temp.pid(40), pg_temp.pid(1)),
  false, 'a column of another workspace is not removed');
select is(private.remove_user_group_metric(pg_temp.pid(10), pg_temp.pid(30), pg_temp.pid(40), pg_temp.pid(1)),
  true, 'the column is removed');
select is((select count(*)::int from private.teach_mark_feedback where indicator_id=pg_temp.pid(40)),0,
  'removed marks leave no live feedback');
select is((select count(*)::int from public.user_indicators where indicator_id = pg_temp.pid(40)), 0,
  'its marks leave the gradebook');
select is(private.restore_user_group_metric(pg_temp.pid(11), pg_temp.pid(30), pg_temp.pid(40)),
  false, 'another workspace cannot restore it');

insert into private.user_group_metric_categories (id, ws_id, name) values
  (pg_temp.pid(91), pg_temp.pid(10), 'Practice'),
  (pg_temp.pid(92), pg_temp.pid(11), 'Other center');
update private.removed_user_group_metrics
set content = jsonb_set(content, '{categories}', jsonb_build_array(pg_temp.pid(91), pg_temp.pid(92)))
where id = pg_temp.pid(40);

-- The second pupil leaves the workspace before the column comes back.
delete from public.workspace_users where id = pg_temp.pid(21);
select is(private.restore_user_group_metric(pg_temp.pid(10), pg_temp.pid(30), pg_temp.pid(40)),
  true, 'the column is restored');
create temporary table restored on commit drop as
  select id from public.user_group_metrics where group_id = pg_temp.pid(30) and name = 'Unit 6';
select isnt((select id from restored), pg_temp.pid(40), 'report copies cannot match a restored mark by its former ID');
select results_eq($$select category_id from private.user_group_metric_category_links
  where metric_id = (select id from restored)$$, $$values (pg_temp.pid(91))$$,
  'a restored column links only to categories of its workspace');
select results_eq($$select name, unit, factor::int from public.user_group_metrics where id = (select id from restored)$$,
  $$values ('Unit 6', 'points', 2)$$, 'with its settings');
select results_eq($$select user_id, value, creator_id, feedback from public.user_indicators join private.teach_mark_feedback using(user_id,indicator_id)
  where indicator_id = (select id from restored)$$,
  $$values (pg_temp.pid(20), 8.5::numeric, pg_temp.pid(23), 'Clear progress.')$$,
  'with the marks and feedback of pupils who still exist');
select is(private.restore_user_group_metric(pg_temp.pid(10), pg_temp.pid(30), pg_temp.pid(40)),
  false, 'it is restored once');

select private.remove_user_group_metric(pg_temp.pid(10), pg_temp.pid(30), (select id from restored), pg_temp.pid(1));
update private.removed_user_group_metrics set removed_at = statement_timestamp() - interval '31 days'
where id = (select id from restored);
select is(private.restore_user_group_metric(pg_temp.pid(10), pg_temp.pid(30), (select id from restored)),
  false, 'a column cannot be restored after 30 days');
select private.remove_user_group_metric(pg_temp.pid(10), pg_temp.pid(30), pg_temp.pid(99), pg_temp.pid(1));
select is((select count(*)::int from private.removed_user_group_metrics where id = (select id from restored)), 0,
  'and is erased by the next removal');

insert into private.user_group_posts (id, group_id, title, homework_content) values
  (pg_temp.pid(50), pg_temp.pid(30), 'Writing', jsonb_build_array(
    jsonb_build_object('id', pg_temp.pid(60), 'title', 'Writing', 'description', null, 'max_score', 10))),
  (pg_temp.pid(51), pg_temp.pid(30), 'Reading', '[]');
insert into private.user_group_post_checks (post_id, user_id, is_completed, notes, homework_results) values
  (pg_temp.pid(50), pg_temp.pid(20), true, null, jsonb_build_object(pg_temp.pid(60),
    jsonb_build_object('completed', true, 'score', 0))),
  (pg_temp.pid(50), pg_temp.pid(22), true, null, jsonb_build_object(pg_temp.pid(60),
    jsonb_build_object('completed', true, 'score', 9))),
  (pg_temp.pid(51), pg_temp.pid(20), false, null, '{}');
select results_eq($$select post_id, marked::int from private.user_group_post_marking_progress(pg_temp.pid(30)) order by 1$$,
  $$values (pg_temp.pid(50), 1), (pg_temp.pid(51), 0)$$,
  'progress counts a zero, and leaves out archived pupils and empty results');

-- The same snapshot is used twice, as when two teachers open a result together.
update private.user_group_post_checks set approval_status='APPROVED'
  where post_id=pg_temp.pid(51) and user_id=pg_temp.pid(20);
create temp table original_result on commit drop as
  select jsonb_build_object('user_id',user_id,'notes',notes,'homework_results',homework_results,
    'is_completed',is_completed,'approval_status',approval_status,'email_id',email_id,'review_revision',review_revision,'created_at',created_at) as snapshot, mark_version
  from private.user_group_post_checks where post_id=pg_temp.pid(51) and user_id=pg_temp.pid(20);
create function pg_temp.edit_result(clear boolean) returns void language sql volatile as $$
  select private.save_teach_results(pg_temp.pid(10),pg_temp.pid(30),pg_temp.pid(51),pg_temp.pid(1),
    false,'[]',jsonb_build_array(jsonb_build_object('expected',snapshot,'version',mark_version,'user_id',pg_temp.pid(20),
    'blank',clear,'patch',jsonb_build_object('notes',case when not clear then 'New comment' end,
      'is_completed',false)))) from original_result
$$;
select lives_ok('select pg_temp.edit_result(false)','first teacher saves');
select throws_ok('select pg_temp.edit_result(false)','PT409',null,'second stale patch conflicts');
update original_result set snapshot=(select jsonb_build_object('user_id',user_id,'notes',notes,
  'homework_results',homework_results,'is_completed',is_completed,'approval_status',approval_status,
  'email_id',email_id,'review_revision',review_revision,'created_at',created_at)
  from private.user_group_post_checks where post_id=pg_temp.pid(51) and user_id=pg_temp.pid(20));
select throws_ok('select pg_temp.edit_result(false)','PT409',null,'a fresh server snapshot cannot replace the displayed version');
select throws_ok('select pg_temp.edit_result(true)','PT409',null,'stale clear cannot erase a comment');
select results_eq($$select notes, approval_status::text from private.user_group_post_checks
  where post_id=pg_temp.pid(51) and user_id=pg_temp.pid(20)$$,
  $$values ('New comment'::text,'PENDING'::text)$$,'changed feedback remains and requires approval');

insert into public.users(id) values(pg_temp.pid(3)),(pg_temp.pid(4)) on conflict do nothing;
insert into public.workspace_user_linked_users(ws_id,platform_user_id,virtual_user_id)
values (pg_temp.pid(10),pg_temp.pid(3),pg_temp.pid(20)),(pg_temp.pid(10),pg_temp.pid(4),pg_temp.pid(20));
insert into public.user_group_metrics(id,ws_id,group_id,name,unit,factor)
values(pg_temp.pid(49),pg_temp.pid(10),pg_temp.pid(30),'Test','points',1);
insert into public.user_indicators(user_id,indicator_id,value) values(pg_temp.pid(20),pg_temp.pid(49),6);
insert into private.parent_portal_attempt_comments(ws_id,student_id,metric_id,comment)
select pg_temp.pid(10),pg_temp.pid(n),pg_temp.pid(49),'Draft '||n from generate_series(3,4) n;
select private.move_unambiguous_mark_feedback();
select is((select count(*) from private.parent_portal_unresolved_feedback where metric_id=pg_temp.pid(49)),
  2::bigint,'two drafts for one mark stay individually listed');
select is((select feedback from private.teach_mark_feedback where indicator_id=pg_temp.pid(49)),null::text,
  'ambiguous feedback is never merged');

select throws_ok($$select private.remove_user_group_metric(pg_temp.pid(10),pg_temp.pid(30),pg_temp.pid(49),pg_temp.pid(1))$$,
  'PT409',null,'unresolved drafts prevent removal');
delete from public.workspace_user_linked_users where ws_id=pg_temp.pid(10) and platform_user_id=pg_temp.pid(4);
-- A legacy link in a different workspace can point at the same contact.
-- Its draft has the same destination key but is not eligible to move.
insert into public.workspace_user_linked_users(ws_id,platform_user_id,virtual_user_id)
values (pg_temp.pid(11),pg_temp.pid(4),pg_temp.pid(20));
update private.parent_portal_attempt_comments set ws_id=pg_temp.pid(11)
where student_id=pg_temp.pid(4) and metric_id=pg_temp.pid(49);
select private.move_unambiguous_mark_feedback();
select is((select comment from private.parent_portal_attempt_comments
  where ws_id=pg_temp.pid(11) and student_id=pg_temp.pid(4) and metric_id=pg_temp.pid(49)),
  'Draft 4','an ineligible draft with the same mark and linked contact survives');
select is((select feedback from private.teach_mark_feedback where indicator_id=pg_temp.pid(49)),'Draft 3',
  'the single unambiguous comment moves to its mark');
select is((select count(*) from private.parent_portal_unresolved_feedback where metric_id=pg_temp.pid(49)),
  1::bigint,'unmatched comments remain available for reconciliation');
update private.user_group_post_checks set homework_results=jsonb_build_object(pg_temp.pid(60),
  jsonb_build_object('completed',true,'score',9)) where post_id=pg_temp.pid(50) and user_id=pg_temp.pid(20);
select throws_ok($$select private.edit_teach_post(pg_temp.pid(10),pg_temp.pid(30),pg_temp.pid(50),pg_temp.pid(23),
  true,to_jsonb(mark_version),
  jsonb_build_object('homework_content',jsonb_set(homework_content,'{0,max_score}','5')))
  from private.user_group_posts where id=pg_temp.pid(50)$$,'PT409',null,'lowering the maximum rechecks saved scores');
create temp table open_form on commit drop as select mark_version from private.user_group_posts where id=pg_temp.pid(50);
select private.edit_teach_post(pg_temp.pid(10),pg_temp.pid(30),pg_temp.pid(50),pg_temp.pid(23),
  true,to_jsonb(mark_version),jsonb_build_object('homework_content',jsonb_set(homework_content,'{0,max_score}','20')))
  from private.user_group_posts where id=pg_temp.pid(50);
select throws_ok($$select private.edit_teach_post(pg_temp.pid(10),pg_temp.pid(30),pg_temp.pid(50),pg_temp.pid(23),
  true,to_jsonb(mark_version),'{"title":"Stale"}') from open_form$$,'PT409',null,
  'the original title dialog cannot overwrite a newer maximum');
select is((select homework_content#>>'{0,max_score}' from private.user_group_posts where id=pg_temp.pid(50)),
  '20','a concurrent maximum change survives');
select * from finish();
rollback;
