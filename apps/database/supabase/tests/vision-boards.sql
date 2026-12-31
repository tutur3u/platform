-- Vision boards: only the owner of the personal workspace reaches them, the same
-- request twice changes nothing, a board never lacks a photo, and files are left
-- to the clean-up in every way an upload or a board can end.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('7f510000-0000-4000-8000-000000000001', 'vision-owner@example.test'),
  ('7f510000-0000-4000-8000-000000000002', 'vision-other@example.test');
insert into public.users (id)
select id from auth.users where id::text like '7f510000-%' on conflict (id) do nothing;

create function pg_temp.person(p_last text) returns uuid language sql immutable
  as $$ select ('7f510000-0000-4000-8000-0000000000' || p_last)::uuid $$;
-- A sign-up may already have made the personal workspace.
insert into public.workspaces (name, personal, creator_id)
select 'Vision', true, person from unnest(array[pg_temp.person('01'), pg_temp.person('02')]) person
where not exists (select 1 from public.workspaces w where w.personal and w.creator_id = person);
insert into public.workspaces (id, name, creator_id)
values (pg_temp.person('30'), 'Vision team', pg_temp.person('01'));
create temporary table place as
select (select id from public.workspaces where personal and creator_id = pg_temp.person('01')) as mine,
  (select id from public.workspaces where personal and creator_id = pg_temp.person('02')) as theirs,
  pg_temp.person('30') as team;
grant all on place to service_role;

create function pg_temp.board(p_last text) returns uuid language sql immutable
  as $$ select ('7f520000-0000-4000-8000-0000000000' || p_last)::uuid $$;
create function pg_temp.photo(p_last text) returns uuid language sql immutable
  as $$ select ('7f530000-0000-8000-8000-0000000000' || p_last)::uuid $$;
create function pg_temp.key(p_ws uuid, p_photo text, p_try text) returns text language sql immutable
  as $$ select p_ws || '/.tuturuuu/vision/' || pg_temp.photo(p_photo) || '-' || repeat(p_try, 32) || '.webp' $$;
create function pg_temp.put(p_board text, p_content text, p_revision integer default null,
  p_photos uuid[] default '{}', p_actor text default '01', p_ws uuid default null, p_format integer default 1)
returns jsonb language sql as $$
  select private.vision_put_board(coalesce(p_ws, (select mine from place)), pg_temp.person(p_actor),
    pg_temp.board(p_board), 'Made up', p_content, p_format::smallint, p_photos, now(), now(), p_revision)
$$;
create function pg_temp.step(p_board text, p_step text, p_revision integer, p_actor text default '01')
returns text language sql as $$
  select private.vision_step((select mine from place), pg_temp.person(p_actor), pg_temp.board(p_board), p_step, p_revision) ->> 'status'
$$;
create function pg_temp.reserve(p_photo text, p_try text, p_size integer default 1000,
  p_actor text default '01', p_ws uuid default null, p_elsewhere bigint default null)
returns text language sql as $$
  select private.vision_reserve_photo(coalesce(p_ws, (select mine from place)), pg_temp.person(p_actor),
    pg_temp.photo(p_photo), repeat('a', 64), p_size, 100, 100,
    pg_temp.key(coalesce(p_ws, (select mine from place)), p_photo, p_try), p_elsewhere) ->> 'status'
$$;
create function pg_temp.finish(p_photo text, p_try text, p_is_there boolean default true) returns text language sql
  as $$ select private.vision_finish_photo(pg_temp.key((select mine from place), p_photo, p_try), p_is_there) $$;
create function pg_temp.queued(p_photo text, p_try text) returns boolean language sql
  as $$ select exists (select 1 from private.vision_photo_removals
    where object_key = pg_temp.key((select mine from place), p_photo, p_try)) $$;

-- Rights ----------------------------------------------------------------------
select is((
  select count(*)::integer from pg_constraint
  where contype = 'f' and confrelid = 'auth.users'::regclass and confdeltype = 'c'
    and conrelid in ('private.vision_boards'::regclass, 'private.vision_photos'::regclass)
), 2, 'boards and photos go with the account');
select is((
  select count(*)::integer from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'private' and c.relkind = 'r' and c.relname like 'vision\_%' and c.relrowsecurity
), 4, 'all four tables have row level security');
select ok(not exists (
  select from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join unnest(array['anon', 'authenticated', 'authenticator']) r(role_name)
  where n.nspname = 'private' and c.relkind = 'r' and c.relname like 'vision\_%'
    and has_table_privilege(r.role_name, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
), 'client roles reach no table');
select is((
  select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname like 'vision\_%'
), 16, 'every function is known to this test');
select ok(not exists (
  select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join unnest(array['anon', 'authenticated', 'authenticator']) r(role_name)
  where n.nspname = 'private' and p.proname like 'vision\_%'
    and has_function_privilege(r.role_name, p.oid, 'EXECUTE')
), 'client roles run no function');
select ok(not has_function_privilege('service_role', 'private.vision_queue_removal()', 'EXECUTE'),
  'nobody calls the trigger function');
select ok(not exists (
  select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname like 'vision\_%'
    and not coalesce(p.proconfig @> array['search_path=pg_catalog, pg_temp'], false)
), 'every function has a fixed search path');
set local role authenticated;
select throws_ok('select 1 from private.vision_boards', '42501', null, 'a signed-in person cannot read the table');
reset role;

set local role service_role;
-- Who -------------------------------------------------------------------------
select is(pg_temp.put('01', 'one') ->> 'status', 'ok', 'the owner creates a board');
select is(pg_temp.put('02', 'x', p_actor => '02') ->> 'status', 'not_found', 'another person cannot create one here');
select is(pg_temp.put('02', 'x', p_ws => (select team from place)) ->> 'status', 'not_found', 'nor can anybody in a team workspace');
select is(pg_temp.put('02', 'x', p_ws => gen_random_uuid()) ->> 'status', 'not_found', 'nor where there is no workspace');
select is(private.vision_read_board((select mine from place), pg_temp.person('02'), pg_temp.board('01')),
  private.vision_read_board((select mine from place), pg_temp.person('02'), pg_temp.board('99')),
  'a board of somebody else reads like one that is not there');
select is(private.vision_list_boards((select mine from place), pg_temp.person('02'), null) ->> 'status', 'not_found', 'another person gets no list');
select is(private.vision_room((select mine from place), pg_temp.person('02'), 0), '{"status": "not_found"}'::jsonb, 'nor how much is free');
select is(private.vision_room((select team from place), pg_temp.person('01'), 0), '{"status": "not_found"}'::jsonb, 'a team workspace has no room for boards');
select is(private.vision_read_board((select mine from place), null, pg_temp.board('01')) ->> 'status', 'not_found', 'nobody is not the owner');
select is(pg_temp.step('01', 'trash', 1, '02'), 'not_found', 'another person cannot delete it');
select is(pg_temp.put('01', 'theirs', p_actor => '02', p_ws => (select theirs from place)) ->> 'status', 'ok',
  'the same ID in another workspace is another board');

-- The same request twice --------------------------------------------------------
select is(pg_temp.put('01', 'one') -> 'board' ->> 'revision', '1', 'creating again gives the board that is there');
select is(pg_temp.put('01', 'two') ->> 'status', 'different', 'creating with other content changes nothing');
select is(pg_temp.put('01', 'two', 1) -> 'board' ->> 'revision', '2', 'a change raises the revision');
select is(pg_temp.put('01', 'two', 1) -> 'board' ->> 'revision', '2', 'the same change again is a success');
select is(pg_temp.put('01', 'three', 1) ->> 'status', 'newer', 'another change on the old revision is refused');
select is(pg_temp.put('09', 'x', 1) ->> 'status', 'not_found', 'a change needs a board');
select is(private.vision_read_board((select mine from place), pg_temp.person('01'), pg_temp.board('01')) -> 'board' ->> 'content',
  'two', 'the content comes back as it was sent');
select is(pg_temp.put('01', 'wide', 2, p_format => 2) -> 'board' ->> 'format', '2', 'a wider board has format 2');
select is(pg_temp.put('01', 'narrow', 3) ->> 'status', 'newer', 'and never goes back to format 1');

select is(pg_temp.step('01', 'restore', 3), 'not_in_trash', 'only a board in the trash comes back');
select is(pg_temp.step('01', 'erase', 3), 'not_in_trash', 'and only from there it is erased');
select is(pg_temp.step('01', 'trash', 3), 'ok', 'into the trash');
select is(pg_temp.step('01', 'trash', 3), 'ok', 'the same again is a success');
select is(pg_temp.put('01', 'wide', p_format => 2) ->> 'status', 'in_trash', 'an old create does not bring it back');
select is(pg_temp.put('01', 'wide', 4, p_format => 2) ->> 'status', 'in_trash', 'and a change is refused');
select is(pg_temp.step('01', 'restore', 3), 'newer', 'nor does a restore with an old revision');
select is(pg_temp.step('01', 'restore', 4), 'ok', 'a restore brings it back');
select is(pg_temp.step('01', 'trash', 3), 'newer', 'the old request for the trash is over');
select is(pg_temp.step('01', 'trash', 5), 'ok', 'into the trash again');
select is(pg_temp.step('01', 'erase', 6), 'ok', 'erased');
select is(pg_temp.step('01', 'erase', 6), 'ok', 'the same again is a success');
select is(pg_temp.step('01', 'restore', 6), 'erased', 'an erased board stays erased');
select is(pg_temp.put('01', 'wide', p_format => 2) ->> 'status', 'erased', 'also for an old create');
select is((select title || content from private.vision_boards where ws_id = (select mine from place) and id = pg_temp.board('01')),
  '', 'and nothing of its content is left');

-- Photos ------------------------------------------------------------------------
select is(pg_temp.put('10', 'photo', p_photos => array[pg_temp.photo('01')]), jsonb_build_object(
  'status', 'photos_missing', 'photos', jsonb_build_array(pg_temp.photo('01'))), 'a board names the photo it lacks');
select is(pg_temp.reserve('01', 'a', p_actor => '02'), 'not_found', 'another person cannot upload here');
select is(pg_temp.reserve('01', 'a'), 'waiting', 'an upload begins');
select is(pg_temp.put('10', 'photo', p_photos => array[pg_temp.photo('01')]) ->> 'status', 'photos_missing', 'a photo that waits is not there yet');
select is(private.vision_read_photo((select mine from place), pg_temp.person('01'), pg_temp.photo('01')) ->> 'status', 'not_found', 'and cannot be read');
select is(pg_temp.reserve('01', 'b'), 'waiting', 'a second attempt takes over');
select ok(pg_temp.queued('01', 'a'), 'the file of the first is left to the clean-up');
select is(pg_temp.finish('01', 'a'), 'lost', 'the first attempt no longer counts');
select is(pg_temp.finish('01', 'b'), 'stored', 'the second does');
select is(pg_temp.finish('01', 'b'), 'stored', 'also when it says so twice');
select is(pg_temp.reserve('01', 'c'), 'stored', 'the same photo again is there already');
select is(pg_temp.reserve('01', 'c', 999), 'different', 'other bytes under its ID are refused');
select is(private.vision_read_photo((select mine from place), pg_temp.person('01'), pg_temp.photo('01')) ->> 'object_key',
  pg_temp.key((select mine from place), '01', 'b'), 'the owner reads it');
select is(private.vision_read_photo((select mine from place), pg_temp.person('02'), pg_temp.photo('01')) ->> 'status', 'not_found', 'nobody else does');
select is(pg_temp.put('10', 'photo', p_photos => array[pg_temp.photo('01')]) ->> 'status', 'ok', 'now the board is kept');
select is(pg_temp.put('11', 'photo', p_photos => array[pg_temp.photo('01')]) ->> 'status', 'ok', 'two boards share a photo');
select is(pg_temp.reserve('02', 'a'), 'waiting', 'an upload that fails');
select is(pg_temp.finish('02', 'a', false), 'lost', 'ends');
select ok(pg_temp.queued('02', 'a') and not exists (select 1 from private.vision_photos where id = pg_temp.photo('02')),
  'and leaves its file to the clean-up');

select is(pg_temp.step('10', 'trash', 1) || pg_temp.step('10', 'erase', 2), 'okok', 'one of the two boards is erased');
select ok(not pg_temp.queued('01', 'b'), 'the photo stays for the other');
select is(pg_temp.step('11', 'trash', 1), 'ok', 'the other goes into the trash');
select ok(not pg_temp.queued('01', 'b'), 'the photo stays in the trash');
select is(pg_temp.step('11', 'erase', 2), 'ok', 'and is erased too');
select ok(pg_temp.queued('01', 'b'), 'its photo goes at once');

-- Limits ------------------------------------------------------------------------
select is(
  (private.vision_room((select mine from place), pg_temp.person('01'), null) ->> 'free_bytes')::bigint
    + (select coalesce(sum(size), 0) from private.vision_photos where ws_id = (select mine from place)),
  public.get_workspace_storage_limit((select mine from place)), 'an empty workspace has room for all but its photos');
reset role;
insert into storage.objects (bucket_id, name, metadata)
select 'workspaces', mine || '/made-up.txt', '{"size": 5000}'::jsonb from place;
set local role service_role;
select is(
  (private.vision_room((select mine from place), pg_temp.person('01'), 0) ->> 'free_bytes')::bigint
    - (private.vision_room((select mine from place), pg_temp.person('01'), null) ->> 'free_bytes')::bigint,
  5000::bigint, 'files of the workspace count, unless another provider has them');
select is(pg_temp.reserve('03', 'a', p_elsewhere => public.get_workspace_storage_limit((select mine from place))),
  'full', 'a full workspace takes no photo');
select is(pg_temp.reserve('03', 'a', 400000, p_elsewhere => public.get_workspace_storage_limit((select mine from place)) - 700000),
  'waiting', 'a photo that fits is counted at once');
select is(pg_temp.reserve('04', 'a', 400000, p_elsewhere => public.get_workspace_storage_limit((select mine from place)) - 700000),
  'full', 'so a second one at the same time does not fit');
select throws_ok($$select pg_temp.reserve('05', 'a', 450001)$$, '23514', null, 'one byte too many');
select throws_ok($$select private.vision_reserve_photo((select mine from place), pg_temp.person('01'), pg_temp.photo('05'),
  repeat('a', 64), 1000, 100, 100, (select mine from place) || '/documents/secret.webp', 0)$$, '23514', null, 'a file elsewhere has no place here');
select throws_ok($$insert into private.vision_photo_removals (object_key) values ('documents/secret.webp')$$,
  '23514', null, 'nor on the list of files to remove');

-- Clean-up ----------------------------------------------------------------------
select is((select count(*)::integer from private.vision_claim_removals()), 0, 'nothing is removed within the first hour');
update private.vision_photo_removals set not_before = now() - interval '1 minute';
select ok((select count(*) from private.vision_claim_removals()) >= 3, 'after it, the files are claimed');
select is((select count(*)::integer from private.vision_claim_removals()), 0, 'and only once at a time');
select is(pg_temp.finish('01', 'a'), 'lost', 'a file that arrives now');
select private.vision_forget_removals((select array_agg(object_key) from private.vision_photo_removals));
select ok(pg_temp.queued('01', 'a') and not pg_temp.queued('01', 'b'), 'is removed in a later round');
update private.vision_photo_removals set not_before = now() - interval '1 minute', attempts = 10
where object_key = pg_temp.key((select mine from place), '01', 'a');
select is((select count(*)::integer from private.vision_claim_removals() c
  where c.object_key = pg_temp.key((select mine from place), '01', 'a')), 1, 'a file that failed ten times is tried again');
select ok((select claimed_until > now() + interval '23 hours' and claimed_until < now() + interval '25 hours' and attempts = 11
  from private.vision_photo_removals where object_key = pg_temp.key((select mine from place), '01', 'a')), 'but only once a day');

select is(pg_temp.put('12', 'old') ->> 'status', 'ok', 'a board');
select is(pg_temp.step('12', 'trash', 1), 'ok', 'in the trash');
update private.vision_boards set trashed_at = now() - interval '31 days' where id = pg_temp.board('12');
update private.vision_photos set unused_since = now() - interval '8 days' where id = pg_temp.photo('03');
select count(*) from private.vision_claim_removals();
select ok((select erased_at is not null and content = '' from private.vision_boards where id = pg_temp.board('12')),
  'is erased after 30 days');
select ok(pg_temp.queued('03', 'a'), 'and a photo without a board goes after 7');

-- Ends of a workspace -------------------------------------------------------------
select is(pg_temp.reserve('06', 'a'), 'waiting', 'an upload begins');
select is(pg_temp.reserve('07', 'a') || pg_temp.finish('07', 'a'), 'waitingstored', 'a photo');
select is(pg_temp.finish('07', 'a', false), 'stored', 'a late failure of the same attempt changes nothing');
select ok(not pg_temp.queued('07', 'a'), 'and never lists a photo that is kept');
select is(pg_temp.put('13', 'last', p_photos => array[pg_temp.photo('07')]) ->> 'status', 'ok', 'on a board');
insert into private.vision_photo_removals (object_key) values (pg_temp.key((select mine from place), '07', 'a'));
select throws_ok('select private.vision_claim_removals()', '55000', null, 'a photo in use on the list stops the clean-up');
delete from private.vision_photo_removals where object_key = pg_temp.key((select mine from place), '07', 'a');
select throws_ok($q$do $do$ begin
  delete from private.vision_photos where id = pg_temp.photo('07');
  set constraints all immediate;
end $do$$q$, '23503', null, 'a photo that a board has cannot be deleted');
set constraints all deferred;

reset role;
-- The guard for personal workspaces has its own tests. Here only the owner changes.
set constraints all immediate;
alter table public.workspaces disable trigger user;
-- Each person has at most one personal workspace.
update public.workspaces set personal = false where id = (select theirs from place);
update public.workspaces set creator_id = pg_temp.person('02') where id = (select mine from place);
set local role service_role;
select is(private.vision_read_board((select mine from place), pg_temp.person('02'), pg_temp.board('13')) ->> 'status',
  'not_found', 'a new creator does not see the boards of the one before');
select is(private.vision_list_boards((select mine from place), pg_temp.person('02'), null) -> 'boards', '[]'::jsonb, 'nor a list of them');
select is(private.vision_read_photo((select mine from place), pg_temp.person('02'), pg_temp.photo('07')) ->> 'status', 'not_found', 'nor their photos');
select is(pg_temp.reserve('07', 'b', p_actor => '02'), 'not_found', 'nor learns that a photo is there');
select is(private.vision_read_board((select mine from place), pg_temp.person('01'), pg_temp.board('13')) ->> 'status',
  'not_found', 'and the one before has lost the workspace');
reset role;
update public.workspaces set creator_id = pg_temp.person('01'), personal = false where id = (select mine from place);
alter table public.workspaces enable trigger user;
set local role service_role;
select is(private.vision_read_board((select mine from place), pg_temp.person('01'), pg_temp.board('13')) ->> 'status',
  'not_found', 'a workspace that became one of a team shows no board');
reset role;

set constraints all deferred;
delete from public.workspaces where id = (select mine from place);
set constraints all immediate;
select ok(not exists (select 1 from private.vision_boards where ws_id = (select mine from place)), 'the boards go with the workspace');
select ok(pg_temp.queued('07', 'a') and pg_temp.queued('06', 'a'), 'and their files stay on the list');
set local role service_role;
delete from private.vision_photo_removals where object_key = pg_temp.key((select mine from place), '06', 'a');
select is(pg_temp.finish('06', 'a'), 'lost', 'an upload that ends after the workspace');
select ok(pg_temp.queued('06', 'a'), 'puts its own file on the list');
reset role;

select * from finish();
rollback;
