-- Formatted class posts: what the columns accept, when an approver must look
-- again, and who can reach the files.
-- Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a89d0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.revision() returns bigint language sql volatile as $$
  select review_revision from private.user_group_posts where id = pg_temp.pid(30)
$$;

insert into auth.users (id, email) values (pg_temp.pid(1), 'class-post-formatting@example.test');
insert into public.workspaces (id, name, creator_id)
values (pg_temp.pid(10), 'Synthetic school', pg_temp.pid(1));
insert into public.workspace_user_groups (id, ws_id, name)
values (pg_temp.pid(20), pg_temp.pid(10), 'Synthetic class');
insert into private.user_group_posts (id, group_id, title, content)
values (pg_temp.pid(30), pg_temp.pid(20), 'Lesson', 'Words');

create temp table seen (revision bigint) on commit drop;
insert into seen select pg_temp.revision();
update private.user_group_posts
set formatted_content = '{"type":"doc","content":[]}' where id = pg_temp.pid(30);
select ok(pg_temp.revision() > (select revision from seen),
  'formatting alone asks for a new look');
update seen set revision = pg_temp.revision();
update private.user_group_posts
set homework_details_content = '{"note":{"text":"Hi","content":null},"items":{}}' where id = pg_temp.pid(30);
select ok(pg_temp.revision() > (select revision from seen),
  'a note about the homework asks for a new look');
select throws_ok($$update private.user_group_posts set formatted_content = '[]' where id = pg_temp.pid(30)$$,
  '23514', null, 'formatted text is a document');
select throws_ok($$update private.user_group_posts set homework_details_content = '"x"' where id = pg_temp.pid(30)$$,
  '23514', null, 'homework details are an object');
select lives_ok($$update private.user_group_posts set formatted_content =
  jsonb_build_object('type', 'doc', 'text', repeat('x', 60000)) where id = pg_temp.pid(30)$$,
  'a long formatted text fits');

create function pg_temp.media(p_kind text, p_mime text, p_size bigint) returns void
language sql volatile as $$
  insert into private.user_group_post_media (id, ws_id, kind, path, mime, size_bytes, uploaded_by)
  values (gen_random_uuid(), pg_temp.pid(10), p_kind, gen_random_uuid()::text, p_mime, p_size, pg_temp.pid(1))
$$;
select lives_ok($$select pg_temp.media('image', 'image/png', 10485760)$$, 'an image of 10 MB');
select throws_ok($$select pg_temp.media('image', 'image/png', 10485761)$$, '23514', null, 'no larger image');
select throws_ok($$select pg_temp.media('image', 'video/mp4', 10)$$, '23514', null, 'no video as an image');
select lives_ok($$select pg_temp.media('video', 'video/mp4', 104857600)$$, 'a video of 100 MB');
select throws_ok($$select pg_temp.media('video', 'video/mp4', 104857601)$$, '23514', null, 'no larger video');
update private.user_group_post_media set used_at = now() where ws_id = pg_temp.pid(10);
select throws_ok($$update private.user_group_post_media set removing_at = now() where ws_id = pg_temp.pid(10)$$,
  '23514', null, 'a file a post was saved with is never removed');

select ok(not has_table_privilege(r, 'private.user_group_post_media', 'select,insert,update,delete'),
  r || ' cannot reach the files') from unnest(array['anon', 'authenticated']) r;
select ok(has_table_privilege('service_role', 'private.user_group_post_media', p), 'the server can ' || p)
from unnest(array['select', 'insert', 'update', 'delete']) p;
select ok((select relrowsecurity from pg_class where oid = 'private.user_group_post_media'::regclass),
  'row level security is on');

select * from finish();
rollback;
