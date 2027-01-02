-- Handing in homework: who can, with which files, and what staff can no longer
-- remove. Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a90a0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam(p_link integer) returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(p_link)
$$;
create function pg_temp.day(p_link integer default 31) returns uuid language sql stable as $$
  select id from private.parent_portal_releases where verification_id = pg_temp.fam(p_link)
    and post_id = pg_temp.pid(60) and revoked_at is null
$$;
create function pg_temp.read(p_parent integer default 2, p_link integer default 31, p_day integer default 31)
returns jsonb language sql stable as $$
  select private.read_partner_parent_class_day('easy', pg_temp.pid(p_parent), pg_temp.fam(p_link), pg_temp.day(p_day))
$$;
create function pg_temp.hand_ins() returns jsonb language sql stable as $$
  select private.read_partner_parent_hand_ins('easy', pg_temp.pid(2), pg_temp.fam(31))
$$;
create function pg_temp.answer(p_files integer[], p_item integer default 71, p_text text default '')
returns jsonb language sql immutable as $$
  select jsonb_build_object(pg_temp.pid(p_item), jsonb_build_object('text', p_text,
    'files', to_jsonb(array(select pg_temp.pid(n) from unnest(p_files) n))))
$$;
create function pg_temp.save(p_version integer, p_answers jsonb, p_submit boolean default false,
  p_parent integer default 2, p_link integer default 31) returns jsonb language sql volatile as $$
  select private.save_partner_parent_homework('easy', pg_temp.pid(p_parent), pg_temp.fam(p_link),
    pg_temp.day(p_link), p_version, p_answers, p_submit)
$$;
create function pg_temp.file(n integer, p_contact integer default 14, p_item integer default 71,
  p_ready boolean default true, p_age interval default '0') returns void language sql volatile as $$
  insert into private.homework_submission_files (id, ws_id, post_id, contact_id, item_id, kind, path,
    mime, size_bytes, uploaded_by, created_at, ready_at)
  values (pg_temp.pid(n), pg_temp.pid(10), pg_temp.pid(60), pg_temp.pid(p_contact), pg_temp.pid(p_item),
    'image', 'f/' || n, 'image/jpeg', 10, pg_temp.pid(2), now() - p_age, case when p_ready then now() end)
$$;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r) cross join (values
  ('private.partner_parent_class_days(text,uuid,uuid,uuid)'),
  ('private.read_partner_parent_hand_ins(text,uuid,uuid)'),
  ('private.read_partner_parent_class_day(text,uuid,uuid,uuid)'),
  ('private.save_partner_parent_homework(text,uuid,uuid,uuid,integer,jsonb,boolean)'),
  ('private.claim_unused_homework_files(uuid)'),
  ('private.return_homework(uuid,uuid,uuid,uuid,timestamptz,jsonb)')) fns(f);
select ok(not has_table_privilege(r, t, 'select,insert,update,delete'), r || ' cannot reach ' || t)
from unnest(array['anon', 'authenticated']) r,
  unnest(array['private.homework_submissions', 'private.homework_submission_files', 'private.homework_returns']) t;
select ok(not has_table_privilege('service_role', 'private.homework_submissions', p),
  'the server cannot ' || p || ' work directly') from unnest(array['insert', 'update', 'delete']) p;
select ok(relrowsecurity, 'row level security is on for ' || relname) from pg_class
where oid in ('private.homework_submissions'::regclass, 'private.homework_submission_files'::regclass,
  'private.homework_returns'::regclass);

-- Sam (14) has parents 2 and 3, Mia (15) has parent 6.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 6) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 6) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted, timezone)
values (pg_temp.pid(10), 'Tenant', pg_temp.pid(1), false, false, 'Asia/Ho_Chi_Minh');
insert into public.workspace_secrets (ws_id, name, value) values (pg_temp.pid(10), 'ENABLE_EDUCATION', 'true');
insert into private.parent_portal_partners (partner, ws_id, enabled, reports_from, daily_enabled)
values ('easy', pg_temp.pid(10), true, now() - interval '10 days', true);
insert into public.workspace_users (id, ws_id, display_name)
select pg_temp.pid(n), pg_temp.pid(10), name from (values (14, 'Sam'), (15, 'Mia'), (16, 'Staff')) t(n, name);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
select pg_temp.pid(10), pg_temp.pid(n), pg_temp.pid(n + 10) from generate_series(4, 5) n
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
select pg_temp.pid(link), pg_temp.pid(10), pg_temp.pid(parent), pg_temp.pid(student),
  pg_temp.pid(student + 10), 'active', now()
from (values (31, 2, 4), (32, 3, 4), (33, 6, 5)) t(link, parent, student);
insert into public.workspace_user_groups (id, ws_id, name, is_course_published)
values (pg_temp.pid(50), pg_temp.pid(10), 'English', true);
insert into public.workspace_user_groups_users (group_id, user_id, role)
select pg_temp.pid(50), pg_temp.pid(u), 'STUDENT' from unnest(array[14, 15]) u;
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(link), pg_temp.pid(1)),
  null, 'parent of link ' || link || ' is verified') from unnest(array[31, 32, 33]) link;

insert into private.user_group_posts (id, group_id, title, content, created_at, post_approval_status,
  approved_by, approved_at, homework_content)
values (pg_temp.pid(60), pg_temp.pid(50), 'Unit 6', 'The past.', now() - interval '1 day', 'APPROVED',
  pg_temp.pid(16), now(), jsonb_build_array(
    jsonb_build_object('id', pg_temp.pid(71), 'title', 'Workbook', 'description', null, 'max_score', 10),
    jsonb_build_object('id', pg_temp.pid(72), 'title', 'Read', 'description', null, 'max_score', null)));
insert into private.user_group_post_checks (post_id, user_id, is_completed, approval_status, approved_by, approved_at)
select pg_temp.pid(60), pg_temp.pid(u), false, 'APPROVED', pg_temp.pid(16), now() from unnest(array[14, 15]) u;

create function pg_temp.publish(p_link integer) returns integer language sql volatile as $$
  select (private.staff_parent_portal_publish_with_details('easy', pg_temp.pid(10), pg_temp.fam(p_link),
    pg_temp.pid(1), (select jsonb_agg(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest,
        'expectedVersion', (select r.publication_version from private.parent_portal_releases r where r.id = p.release_id)))
      from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam(p_link)) p
      where p.kind = 'daily'), false, true, true) ->> 'published')::integer
$$;
create function pg_temp.lesson() returns jsonb language sql stable as $$
  select private.read_partner_parent_daily('easy', pg_temp.pid(2), pg_temp.fam(31)) #> '{daily,0,lesson}'
$$;
select is(private.parent_portal_daily(pg_temp.pid(60), pg_temp.pid(14)) -> 'homeworkCompleted', 'false'::jsonb,
  'plain homework that is not done says so');
update private.user_group_posts set homework_details_content = jsonb_build_object(
  'note', null, 'items', '{}'::jsonb, 'deadline', '2026-12-28T13:00:00.000Z',
  'hand_in', jsonb_build_object(pg_temp.pid(71), '{"image":{"min":1,"max":3}}'::jsonb))
where id = pg_temp.pid(60);
update private.user_group_posts set post_approval_status = 'APPROVED', approved_by = pg_temp.pid(16),
  approved_at = now() where id = pg_temp.pid(60);
select is(pg_temp.save(0, '{}'), '{"status":"missing"}'::jsonb, 'nothing is handed in before the day is sent');
select is(pg_temp.publish(link), 1, 'the day is sent to link ' || link) from unnest(array[31, 32, 33]) link;
select is(pg_temp.lesson() -> 'homeworkCompleted', 'null'::jsonb,
  'homework to hand in is not reported as undone before it is checked');

select is(pg_temp.hand_ins(), jsonb_build_array(jsonb_build_object('id', pg_temp.day(), 'handIn', true,
  'deadline', '2026-12-28T13:00:00.000Z', 'submittedAt', null, 'returnedAt', null, 'redo', false)), 'the list knows what is to be handed in');
select is(pg_temp.read() - array['formatted_content', 'homework_content', 'homework_details_content'],
  jsonb_build_object('wsId', pg_temp.pid(10), 'postId', pg_temp.pid(60), 'contactId', pg_temp.pid(14),
    'content', 'The past.', 'version', 0, 'draft', null, 'answers', null, 'submittedAt', null,
    'review', null, 'returnedAt', null, 'files', '[]'::jsonb), 'the parent reads the day with no work yet');
select is(pg_temp.read(3), null, 'not through the link of the other parent');
select is(pg_temp.read(6, 31, 31), null, 'another family reads nothing');
select is(pg_temp.read(2, 31, 33), null, 'nor a day sent to another family');
select is(private.read_partner_parent_class_day('easy', pg_temp.pid(2), pg_temp.fam(31), null), null,
  'a day must be named');
select is(pg_temp.save(0, '{}', false, 6), '{"status":"missing"}'::jsonb, 'another family hands in nothing');

select pg_temp.file(80), pg_temp.file(81), pg_temp.file(82, 15), pg_temp.file(83, 14, 72),
  pg_temp.file(84, 14, 71, false), pg_temp.file(85, 14, 71, true, '3 days'), pg_temp.file(86, 14, 71, true, '3 days');
select is(pg_temp.save(0, pg_temp.answer(array[n])), '{"status":"files"}'::jsonb, 'an answer cannot take ' || label)
from (values (82, 'the file of another child'), (83, 'a file of another question'),
  (84, 'an unchecked file'), (89, 'a file that does not exist')) t(n, label);
select is(pg_temp.save(0, pg_temp.answer(array[80, 80])), '{"status":"files"}'::jsonb, 'nor one file twice');
select is(pg_temp.save(0, pg_temp.answer(array[80], 72)), '{"status":"changed"}'::jsonb,
  'a question that asks for nothing takes no answer');
select throws_ok($$select pg_temp.save(0, '[]')$$, '22023', null, 'answers are an object');

select is(pg_temp.save(0, pg_temp.answer(array[80, 85])), '{"status":"saved","version":1,"submittedAt":null}'::jsonb,
  'a draft is kept');
select is(pg_temp.read() #>> array['draft', pg_temp.pid(71)::text, 'files', '0'], pg_temp.pid(80)::text,
  'and read again');
select is(pg_temp.read(3, 32, 32) -> 'version', '1'::jsonb, 'by the other parent too');
select is(pg_temp.save(0, pg_temp.answer(array[81])), '{"status":"changed"}'::jsonb,
  'an older copy does not overwrite it');
select is((select jsonb_agg(id) from private.claim_unused_homework_files(pg_temp.pid(14))),
  jsonb_build_array(pg_temp.pid(86)), 'only an old file that nothing names is given up');
select is(pg_temp.save(1, pg_temp.answer(array[86])), '{"status":"files"}'::jsonb, 'and can no longer be used');

select lives_ok($$update private.user_group_posts set title = 'Unit 6b' where id = pg_temp.pid(60)$$,
  'a draft stops no edit');
update private.user_group_posts set title = 'Unit 6', post_approval_status = 'APPROVED',
  approved_by = pg_temp.pid(16), approved_at = now() where id = pg_temp.pid(60);
select is(pg_temp.save(1, pg_temp.answer(array[80, 81]), true) ->> 'status', 'saved', 'the work is handed in');
select is(pg_temp.read() -> 'draft', 'null'::jsonb, 'which ends the draft');
select isnt(pg_temp.hand_ins() #>> '{0,submittedAt}', null, 'the list shows it');
select is((select count(*) from private.homework_submission_files where post_id = pg_temp.pid(60) and used_at is not null), 2::bigint,
  'and its files are kept');
select throws_ok($$update private.homework_submission_files set removing_at = now() where id = pg_temp.pid(80)$$,
  '23514', null, 'for good');
select is(pg_temp.save(2, pg_temp.answer(array[81]), true, 3, 32) ->> 'version', '3',
  'either parent can change it');
savepoint replaced;
update private.homework_submission_files set created_at = now() - interval '3 days'
where id in (pg_temp.pid(80), pg_temp.pid(81));
select is((select jsonb_object_agg(c.id, true) from private.claim_unused_homework_files(pg_temp.pid(14)) c
  where c.id in (pg_temp.pid(80), pg_temp.pid(81))), jsonb_build_object(pg_temp.pid(80), true),
  'a file the new work replaced is given up, and one it names is not');
rollback to savepoint replaced;

-- Marking. Question 72 now takes a written answer too.
savepoint marking;
create function pg_temp.mark(p_first boolean, p_second boolean, p_score jsonb default '8',
  p_comment jsonb default '"Good."') returns jsonb language sql immutable as $$
  select jsonb_build_object(
    pg_temp.pid(71), jsonb_build_object('passed', p_first, 'score', p_score, 'comment', p_comment),
    pg_temp.pid(72), jsonb_build_object('passed', p_second, 'score', null, 'comment', null))
$$;
create function pg_temp.give(p_review jsonb, p_contact integer default 14, p_ws integer default 10,
  p_at timestamptz default null) returns jsonb language sql volatile as $$
  select private.return_homework(pg_temp.pid(p_ws), pg_temp.pid(60), pg_temp.pid(p_contact), pg_temp.pid(1),
    coalesce(p_at, (select submitted_at from private.homework_submissions
      where post_id = pg_temp.pid(60) and contact_id = pg_temp.pid(14))), p_review)
$$;
create function pg_temp.told() returns bigint language sql stable as $$
  select count(*) from private.parent_portal_notices where kind = 'homework'
    and parent_id in (pg_temp.pid(2), pg_temp.pid(3), pg_temp.pid(6))
$$;
update private.user_group_posts set homework_details_content = jsonb_set(homework_details_content,
  array['hand_in', pg_temp.pid(72)::text], '{"text":{"required":true}}'),
  post_approval_status = 'APPROVED', approved_by = pg_temp.pid(16), approved_at = now()
where id = pg_temp.pid(60);
update private.user_group_posts set post_approval_status = 'APPROVED', approved_by = pg_temp.pid(16),
  approved_at = now() where id = pg_temp.pid(60);
select is(pg_temp.save(3, pg_temp.answer(array[81]) || pg_temp.answer('{}', 72, 'It rained.'), true) ->> 'status',
  'saved', 'both questions are handed in');

select is(pg_temp.give(pg_temp.mark(true, true), 15), '{"status":"missing"}'::jsonb, 'nothing to mark for Mia');
select is(pg_temp.give(pg_temp.mark(true, true), 14, 11), '{"status":"missing"}'::jsonb, 'nor in another workspace');
select is(pg_temp.give(pg_temp.mark(true, true), 14, 10, now() - interval '1 day'), '{"status":"changed"}'::jsonb,
  'work that was handed in again since is not marked');
select is(pg_temp.give(pg_temp.mark(true, true) - pg_temp.pid(72)::text), '{"status":"changed"}'::jsonb,
  'every question needs a mark');
select is(pg_temp.give(pg_temp.mark(true, true) || jsonb_build_object(pg_temp.pid(73), '{}'::jsonb)),
  '{"status":"changed"}'::jsonb, 'and no other');
select throws_ok(format('select pg_temp.give(%L)', review), '22023', null, label)
from (values (pg_temp.mark(true, true, '11'), 'a score above the highest is refused'),
  (pg_temp.mark(true, true, '-1'), 'and one below zero'), (pg_temp.mark(true, true, '"8"'), 'and words'),
  (pg_temp.mark(null, true), 'a mark says whether it passed'),
  (pg_temp.mark(true, true, '8', to_jsonb(repeat('a', 1001))), 'a comment has a limit'),
  (jsonb_set(pg_temp.mark(true, true), array[pg_temp.pid(72)::text, 'score'], '1'),
    'a question without marks takes no score')) t(review, label);
select is(pg_temp.told(), 0::bigint, 'none of these told anyone');
savepoint returned;
select is(pg_temp.give(pg_temp.mark(false, false)) ->> 'status', 'returned', 'work is returned to do again');
select is(pg_temp.save(5, pg_temp.answer(array[80]) || pg_temp.answer('{}', 72, 'It rained.'), true) ->> 'status',
  'saved', 'and handed in with another file');
update private.homework_submission_files set created_at = now() - interval '3 days'
where id in (pg_temp.pid(80), pg_temp.pid(81));
select is((select count(*) from private.claim_unused_homework_files(pg_temp.pid(14)) c
  where c.id in (pg_temp.pid(80), pg_temp.pid(81))), 0::bigint, 'the returned attempt keeps its file');
rollback to savepoint returned;

select is(pg_temp.give(pg_temp.mark(true, false)) - 'returnedAt', '{"status":"returned","told":2}'::jsonb,
  'the work is returned to both parents');
select is(pg_temp.told(), 2::bigint, 'with a notice each');
select is((select v.body - 'childId' - 'itemId' from private.parent_portal_visible_notices('easy', pg_temp.pid(2)) v
  where v.body ->> 'kind' = 'homework'), '{"kind":"homework","updated":false,"childName":"Sam","count":1,
  "title":"Unit 6","amount":null,"currency":null}'::jsonb, 'that names the lesson');
select is(pg_temp.read() -> 'review', pg_temp.mark(true, false), 'the parent reads the marks');
select is(pg_temp.hand_ins() #> '{0,redo}', 'true'::jsonb, 'and that something is to be done again');
select is((select is_completed from private.user_group_post_checks where post_id = pg_temp.pid(60)
  and user_id = pg_temp.pid(14)), false, 'the homework is not done yet');

-- The first question is closed: whatever is sent for it, its answer stays.
select is(pg_temp.save(5, pg_temp.answer(array[80]) || pg_temp.answer('{}', 72, 'It rained all day.'))
  ->> 'status', 'saved', 'the other question can be done again');
select is(pg_temp.read() -> 'draft', pg_temp.answer(array[81]) || pg_temp.answer('{}', 72, 'It rained all day.'),
  'a closed question keeps what was handed in');
select is(pg_temp.give(pg_temp.mark(true, false, '9')) -> 'told', '2'::jsonb, 'a mark can be corrected');
select is(pg_temp.told(), 2::bigint, 'which replaces the notices');
select is((select count(*) from private.homework_returns r join private.homework_submissions s on s.id = r.submission_id
  where s.post_id = pg_temp.pid(60)), 1::bigint, 'and is not another attempt');
select is(pg_temp.read() #>> array['draft', pg_temp.pid(72)::text, 'text'], 'It rained all day.',
  'the draft is still there');
select is(pg_temp.save(7, pg_temp.answer('{}', 72, 'It rained all day.'), true) ->> 'status', 'saved',
  'the work is handed in again');
select is(pg_temp.read() -> 'answers', pg_temp.answer(array[81]) || pg_temp.answer('{}', 72, 'It rained all day.'),
  'whole');
select is(pg_temp.give(pg_temp.mark(true, true)) ->> 'status', 'returned', 'and passes');
select is((select jsonb_agg(jsonb_build_array(r.attempt, r.answers_content #>> array[pg_temp.pid(72)::text, 'text'],
    r.review_content #> array[pg_temp.pid(72)::text, 'passed']) order by r.attempt)
  from private.homework_returns r join private.homework_submissions s on s.id = r.submission_id
  where s.post_id = pg_temp.pid(60)), '[[1, "It rained.", false], [2, "It rained all day.", true]]'::jsonb,
  'both attempts are kept');
select is(pg_temp.hand_ins() #> '{0,redo}', 'false'::jsonb, 'nothing is left to do');
select is(pg_temp.save(9, '{}'), '{"status":"changed"}'::jsonb, 'work that passed takes no changes');
select is((select is_completed from private.user_group_post_checks where post_id = pg_temp.pid(60)
  and user_id = pg_temp.pid(14)), true, 'the homework counts as done');
update private.user_group_post_checks set is_completed = false, notes = notes
where post_id = pg_temp.pid(60) and user_id = pg_temp.pid(14);
select is((select is_completed from private.user_group_post_checks where post_id = pg_temp.pid(60)
  and user_id = pg_temp.pid(14)), true, 'also after the result is saved again');
select isnt(pg_temp.lesson(), null, 'the approved daily report stays readable throughout');
update private.parent_portal_releases set published_at = statement_timestamp() where id = pg_temp.day();
select is(pg_temp.told(), 4::bigint, 'sending the report again keeps the notices');
rollback to savepoint marking;

select throws_ok($$update private.user_group_posts set homework_content = homework_content - 0
  where id = pg_temp.pid(60)$$, 'PT409', null, 'a question with work stays');
select throws_ok($$update private.user_group_posts set homework_content = '[]' where id = pg_temp.pid(60)$$,
  'PT409', null, 'also when all are removed');
select throws_ok($$delete from private.user_group_posts where id = pg_temp.pid(60)$$, 'PT409', null,
  'and so does its post');
savepoint editing;
select lives_ok($$update private.user_group_posts set homework_content = homework_content - 1
  where id = pg_temp.pid(60)$$, 'a question without work can go');
select is(pg_temp.read(), null, 'an edited day is hidden until it is sent again');
select is(pg_temp.save(3, pg_temp.answer(array[81]), true), '{"status":"missing"}'::jsonb, 'and takes no work');
rollback to savepoint editing;
savepoint withdrawn;
select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(31), pg_temp.day(), pg_temp.pid(1));
select is(pg_temp.hand_ins(), '[]'::jsonb, 'a withdrawn day is gone');
rollback to savepoint withdrawn;
select lives_ok($$delete from public.workspace_user_groups where id = pg_temp.pid(50)$$,
  'a class can still be deleted as a whole');
select is((select count(*) from private.homework_submissions where post_id = pg_temp.pid(60)), 1::bigint,
  'which keeps the work');

select * from finish();
rollback;
