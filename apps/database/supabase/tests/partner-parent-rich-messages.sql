-- Messages to parents with formatted text, images and a video: which files a
-- message can show, and who can read it in full.
-- Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a79d0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
-- A message that shows these files.
create function pg_temp.doc(variadic p_ids integer[]) returns jsonb language sql immutable as $$
  select jsonb_build_object('type', 'doc', 'content', coalesce((select jsonb_agg(
    jsonb_build_object('type', 'media', 'attrs', jsonb_build_object('mediaId', pg_temp.pid(i))) order by o)
    from unnest(p_ids) with ordinality u(i, o)), '[]'::jsonb))
$$;
create function pg_temp.start(p_id integer, p_kind text default 'image', p_mime text default 'image/jpeg',
  p_size bigint default 1000, p_ws integer default 10) returns jsonb language sql volatile as $$
  select private.staff_parent_portal_start_media('easy', pg_temp.pid(p_ws), pg_temp.pid(1), pg_temp.pid(p_id),
    p_kind, '.tuturuuu/parent-messages/' || p_id, p_mime, p_size)
$$;
create function pg_temp.finish(p_id integer, p_ws integer default 10) returns void language sql volatile as $$
  select private.staff_parent_portal_finish_media('easy', pg_temp.pid(p_ws), pg_temp.pid(p_id))
$$;
create function pg_temp.save(p_id integer, p_revision integer, p_content jsonb) returns integer
language sql volatile as $$
  select (private.staff_parent_portal_save_draft_v2('easy', pg_temp.pid(10), pg_temp.pid(1), pg_temp.pid(p_id),
    p_revision, 'Trip', 'Words', false, '{}', '{}', p_content) ->> 'revision')::integer
$$;
create function pg_temp.send(p_id integer, p_revision integer, p_content jsonb) returns integer
language sql volatile as $$
  select (private.staff_parent_portal_announce_v3('easy', pg_temp.pid(10), pg_temp.pid(1), pg_temp.pid(p_id),
    p_revision, 'Trip', 'Words', false, '{}', array[pg_temp.pid(3)], p_content) ->> 'recipients')::integer
$$;
create function pg_temp.notice(p_id integer) returns uuid language sql stable as $$
  select n.id from private.parent_portal_notices n
  join private.parent_portal_announcements a on a.id = n.announcement_id
  where a.request_id = pg_temp.pid(p_id) and n.parent_id = pg_temp.pid(3)
$$;
create function pg_temp.reads(p_parent integer, p_id integer) returns jsonb language sql stable as $$
  select private.read_partner_parent_message('easy', pg_temp.pid(p_parent), pg_temp.notice(p_id)) -> 'message'
$$;

create temp table fns (f text, callable boolean) on commit drop;
insert into fns values
  ('private.parent_portal_message_media_ids(text,uuid,jsonb)', false),
  ('private.parent_portal_unused_media(text,uuid)', false),
  ('private.staff_parent_portal_start_media(text,uuid,uuid,uuid,text,text,text,bigint)', true),
  ('private.staff_parent_portal_read_media(text,uuid,uuid[])', true),
  ('private.staff_parent_portal_finish_media(text,uuid,uuid)', true),
  ('private.staff_parent_portal_forget_media(text,uuid,uuid[])', true),
  ('private.staff_parent_portal_save_draft_v2(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[],jsonb)', true),
  ('private.staff_parent_portal_announce_v3(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[],jsonb)', true),
  ('private.read_partner_parent_message(text,uuid,uuid)', true);
select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r) cross join fns;
select is(has_function_privilege('service_role', f, 'execute'), callable, 'server access to ' || f) from fns;
select ok(not has_table_privilege(r::name, 'private.parent_portal_message_media', 'select'),
  r || ' cannot read files') from (values ('anon'), ('authenticated'), ('service_role')) roles(r);

-- Parent 3 is verified. Parent 2 is too, and gets no message here.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 9) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 9) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted)
select pg_temp.pid(n), 'Tenant ' || n, pg_temp.pid(1), false, false from (values (10), (20)) t(n);
insert into public.workspace_secrets (ws_id, name, value) values (pg_temp.pid(10), 'ENABLE_EDUCATION', 'true');
insert into private.parent_portal_partners (partner, ws_id, enabled) values ('easy', pg_temp.pid(10), true);
insert into public.workspace_users (id, ws_id, display_name)
select pg_temp.pid(n), pg_temp.pid(10), name
from (values (16, 'Sam'), (17, 'Mia'), (18, 'Lee'), (19, 'Kim')) t(n, name);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
select pg_temp.pid(10), pg_temp.pid(n), pg_temp.pid(n + 10) from generate_series(6, 9) n
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
select pg_temp.pid(link), pg_temp.pid(10), pg_temp.pid(parent), pg_temp.pid(student),
  pg_temp.pid(student + 10), 'active', now()
from (values (31, 2, 6), (32, 2, 7), (33, 3, 8), (34, 4, 9), (35, 5, 8)) t(link, parent, student);
insert into public.workspace_user_groups (id, ws_id, name, is_guest, archived)
select pg_temp.pid(n), pg_temp.pid(ws), name, false, old
from (values (50, 10, 'Math', false), (51, 10, 'Art', false), (52, 10, 'Old', true), (54, 20, 'Other', false))
  t(n, ws, name, old);
insert into public.workspace_user_groups_users (group_id, user_id, role)
select pg_temp.pid(g), pg_temp.pid(u), 'STUDENT'
from (values (50, 16), (50, 18), (51, 17), (52, 19)) t(g, u);
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(l), pg_temp.pid(1)),
  null, 'staff verify a family') from (values (31), (32), (33), (34)) links(l);


-- Files.
select is(pg_temp.start(200), '{"stale": []}'::jsonb, 'a file is recorded');
select throws_ok($$select pg_temp.start(201, 'image', 'image/svg+xml')$$, '23514', null, 'no SVG');
select throws_ok($$select pg_temp.start(201, 'image', 'image/png', 10485761)$$, '23514', null, 'no image over 10 MB');
select throws_ok($$select pg_temp.start(201, 'video', 'video/mp4', 104857601)$$, '23514', null, 'no video over 100 MB');
select throws_ok($$select pg_temp.start(201, 'image', 'image/png', 1, 20)$$, '0A000', null,
  'another workspace adds none');
select throws_ok($$select pg_temp.save(100, 0, pg_temp.doc(200))$$, '22023', null,
  'a message cannot show a file before it was checked');
select lives_ok($$select pg_temp.finish(200)$$, 'the file was checked');
select throws_ok($$select pg_temp.finish(200, 20)$$, 'P0002', null, 'another workspace checks none');
select is(private.staff_parent_portal_read_media('easy', pg_temp.pid(10), array[pg_temp.pid(200), pg_temp.pid(999)])
  #>> '{media,0,ready}', 'true', 'staff can look it up');

-- Drafts.
select is(pg_temp.save(100, 0, pg_temp.doc(200)), 1, 'a draft shows it');
select is(pg_temp.save(100, 0, pg_temp.doc(200)), 1, 'a repeated save changes nothing');
select is(pg_temp.save(100, 1, pg_temp.doc(variadic '{}')), 2, 'only the formatted text changed, and that is saved');
select is(private.staff_parent_portal_announcements_v2('easy', pg_temp.pid(10)) #> '{drafts,0,content}',
  pg_temp.doc(variadic '{}'), 'the list has the formatted text');
select is((private.staff_parent_portal_save_draft('easy', pg_temp.pid(10), pg_temp.pid(1), pg_temp.pid(100), 2,
  'Trip', 'Words', false, '{}', '{}') ->> 'revision')::integer, 3, 'a save without formatted text');
select ok(not private.staff_parent_portal_announcements_v2('easy', pg_temp.pid(10)) #> '{drafts,0}' ? 'content',
  'clears it');
select pg_temp.start(n), pg_temp.finish(n) from generate_series(210, 220) n;
select pg_temp.start(n, 'video', 'video/mp4'), pg_temp.finish(n) from generate_series(230, 231) n;
select throws_ok($$select pg_temp.save(100, 3, pg_temp.doc(210,211,212,213,214,215,216,217,218,219,220))$$,
  '22023', null, 'no eleventh image');
select throws_ok($$select pg_temp.save(100, 3, pg_temp.doc(230,231))$$, '22023', null, 'no second video');
select throws_ok($$select pg_temp.save(100, 3, pg_temp.doc(999))$$, '22023', null, 'no unknown file');
select throws_ok($$select pg_temp.save(100, 3, to_jsonb(repeat('a', 9)))$$, '22023', null, 'content is a document');
select is(pg_temp.save(100, 3, pg_temp.doc(210,211,212,213,214,215,216,217,218,219,230)), 4,
  'ten images and a video fit');

-- Sending and reading.
select is(pg_temp.send(100, 4, pg_temp.doc(210, 230)), 1, 'the message is sent');
select is(pg_temp.send(100, 4, pg_temp.doc(210, 230)), 1, 'a repeated request sends nothing twice');
select throws_ok($$select pg_temp.send(100, 4, pg_temp.doc(210))$$, 'PT409', null, 'other content is another message');
select is(private.read_partner_parent_notices('easy', pg_temp.pid(3)) #> '{notices,0,rich}', 'true'::jsonb,
  'the parent''s list says there is more to read');
select is(pg_temp.reads(3, 100) -> 'content', pg_temp.doc(210, 230), 'the parent reads it in full');
select is(jsonb_path_query_array(pg_temp.reads(3, 100), '$.media[*].path'),
  '[".tuturuuu/parent-messages/210", ".tuturuuu/parent-messages/230"]'::jsonb, 'with its files');
select is(pg_temp.reads(2, 100), 'null'::jsonb, 'another parent cannot');
select is(pg_temp.send(101, 0, null), 1, 'a message without formatted text');
select ok(not (select n.body ? 'rich' from private.parent_portal_visible_notices('easy', pg_temp.pid(3)) n
  where n.id = pg_temp.notice(101)), 'is not marked');

-- Deleting files no message shows.
update private.parent_portal_message_media set created_at = now() - interval '3 days';
select is(jsonb_array_length(pg_temp.start(240) -> 'stale'), 12, 'old unused files are named, used ones are not');
select throws_ok($$select pg_temp.save(102, 0, pg_temp.doc(200))$$, '22023', null, 'and no message can take them');
select is(jsonb_array_length(pg_temp.start(241) -> 'stale'), 12, 'they are named until they are gone');
select private.staff_parent_portal_forget_media('easy', pg_temp.pid(10),
  array(select pg_temp.pid(n) from generate_series(200, 231) n));
select is(jsonb_array_length(pg_temp.start(242) -> 'stale'), 0, 'then they are forgotten');
select is(jsonb_array_length(pg_temp.reads(3, 100) -> 'media'), 2, 'a shown file is never forgotten');
select private.staff_parent_portal_withdraw_announcement('easy', pg_temp.pid(10), pg_temp.pid(1),
  (select id from private.parent_portal_announcements where request_id = pg_temp.pid(100)));
select is(pg_temp.reads(3, 100), 'null'::jsonb, 'a withdrawn message cannot be read');

select * from finish();
rollback;
