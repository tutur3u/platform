-- Messages to parents: who can be chosen, drafts, sending to classes, single
-- parents or everyone, and sending to more parents later.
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
create function pg_temp.pids(n integer[]) returns uuid[] language sql immutable as $$
  select array(select pg_temp.pid(i) from unnest(n) with ordinality u(i, o) order by o)
$$;
create function pg_temp.save(p_id integer, p_revision integer, p_title text default 'Holiday',
  p_groups integer[] default '{}', p_parents integer[] default '{}', p_ws integer default 10)
returns jsonb language sql volatile as $$
  select private.staff_parent_portal_save_draft('easy', pg_temp.pid(p_ws), pg_temp.pid(1), pg_temp.pid(p_id),
    p_revision, p_title, ' Closed. ', false, pg_temp.pids(p_groups), pg_temp.pids(p_parents))
$$;
create function pg_temp.announce(p_id integer, p_everyone boolean, p_groups integer[] default '{}',
  p_parents integer[] default '{}', p_title text default 'Holiday', p_revision integer default 0)
returns integer language sql volatile as $$
  select (private.staff_parent_portal_announce_v2('easy', pg_temp.pid(10), pg_temp.pid(1), pg_temp.pid(p_id),
    p_revision, p_title, 'Closed.', p_everyone, pg_temp.pids(p_groups), pg_temp.pids(p_parents)) ->> 'recipients')::integer
$$;
create function pg_temp.sent(p_id integer) returns uuid language sql stable as $$
  select id from private.parent_portal_announcements where request_id = pg_temp.pid(p_id)
$$;
create function pg_temp.more(p_id integer, p_everyone boolean, p_groups integer[] default '{}',
  p_parents integer[] default '{}') returns integer language sql volatile as $$
  select (private.staff_parent_portal_send_more('easy', pg_temp.pid(10), pg_temp.pid(1), pg_temp.sent(p_id), gen_random_uuid(),
    p_everyone, pg_temp.pids(p_groups), pg_temp.pids(p_parents)) ->> 'recipients')::integer
$$;
-- Who has a message, as test numbers.
create function pg_temp.has(p_id integer) returns integer[] language sql stable as $$
  select array(select right(n.parent_id::text, 12)::integer from private.parent_portal_notices n
    where n.announcement_id = pg_temp.sent(p_id) order by 1)
$$;
create function pg_temp.listing() returns jsonb language sql stable as $$
  select private.staff_parent_portal_announcements_v2('easy', pg_temp.pid(10))
$$;

create temp table fns (f text, callable boolean) on commit drop;
insert into fns values
  ('private.parent_portal_visible_notices(text,uuid)', false),
  ('private.parent_portal_recipients(text,uuid,boolean,uuid[],uuid[])', false),
  ('private.parent_portal_message_guard(text,uuid,uuid,uuid,boolean,uuid[],uuid[])', false),
  ('private.parent_portal_deliver_message(text,uuid,uuid,boolean,uuid[],uuid[])', false),
  ('private.staff_parent_portal_message_people(text,uuid,uuid)', true),
  ('private.staff_parent_portal_save_draft(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[])', true),
  ('private.staff_parent_portal_delete_draft(text,uuid,uuid,integer)', true),
  ('private.staff_parent_portal_send_more(text,uuid,uuid,uuid,uuid,boolean,uuid[],uuid[])', true);
select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r) cross join fns;
select is(has_function_privilege('service_role', f, 'execute'), callable, 'server access to ' || f) from fns;
select ok(not has_table_privilege(r::name, 'private.parent_portal_message_drafts', 'select'),
  r || ' cannot read drafts') from (values ('anon'), ('authenticated'), ('service_role')) roles(r);

set local role anon;
select throws_ok($$select * from private.parent_portal_visible_notices('easy',null)$$,
  '42501',null,'anonymous callers cannot read the internal notice projection');
reset role;
set local role authenticated;
select throws_ok($$select * from private.parent_portal_visible_notices('easy',null)$$,
  '42501',null,'signed-in callers cannot read the internal notice projection');
reset role;

-- Staff 1. Parent 2 has Sam (Math) and Mia (Art), parent 3 has Lee (Math),
-- parent 4 has Kim (no class) and parent 5, not verified, has Lee too.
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

-- Who can be chosen.
create temp table picker on commit drop as
  select private.staff_parent_portal_message_people('easy', pg_temp.pid(10)) as p;
select is(p -> 'classes', jsonb_build_array(jsonb_build_object('id', pg_temp.pid(51), 'name', 'Art'),
  jsonb_build_object('id', pg_temp.pid(50), 'name', 'Math')), 'only current classes are offered') from picker;
select results_eq($$select x ->> 'childName', x ->> 'ready', jsonb_array_length(x -> 'classIds')
  from picker, jsonb_array_elements(p -> 'people') x order by 1, 2$$,
  $$values ('Kim', 'true', 0), ('Lee', 'false', 1), ('Lee', 'true', 1), ('Mia', 'true', 1), ('Sam', 'true', 1)$$,
  'a row per parent and child, with its classes and whether staff verified it');

-- Drafts.
select is(pg_temp.save(101, 0, ' ', '{50}') ->> 'revision', '1', 'a draft needs no title yet');
select is(pg_temp.save(101, 0, ' ', '{50}') ->> 'revision', '1', 'a repeated save changes nothing');
select is(pg_temp.save(101, 1, 'Holiday', '{50}', '{4}') ->> 'revision', '2', 'an edit is saved');
select throws_ok($$select pg_temp.save(101, 1, 'Other words')$$, 'PT409', null,
  'an edit of an older version is refused');
select throws_ok($$select pg_temp.save(102, 3)$$, 'PT409', null, 'and so is one of a deleted draft');
select throws_ok($$select pg_temp.save(102, 0, repeat('a', 121))$$, '22023', null, 'a long title is refused');
select throws_ok($$select pg_temp.save(102, 0, 'Holiday', '{}', '{}', 20)$$, '0A000', null,
  'another workspace saves none');
select is((pg_temp.listing() #> '{drafts,0}') - 'savedAt' - 'savedBy', jsonb_build_object(
  'id', pg_temp.pid(101), 'title', 'Holiday', 'body', 'Closed.', 'everyone', false,
  'classIds', jsonb_build_array(pg_temp.pid(50)), 'classNames', '["Math"]'::jsonb,
  'parentIds', jsonb_build_array(pg_temp.pid(4)), 'revision', 2), 'the draft is listed as saved');
select is((select count(*) from private.parent_portal_notices), 0::bigint, 'and nobody got it');
select ok(private.parent_portal_admin_dependents('easy'), 'a partner with a draft has dependents');

-- Sending.
select throws_ok($$select pg_temp.announce(101, true, '{}', '{}', 'Holiday', 1)$$, 'PT409', null,
  'an older version of a draft is not sent');
select throws_ok($$select pg_temp.announce(102, true, '{}', '{}', 'Holiday', 1)$$, 'PT409', null,
  'nor is a draft someone deleted');
select is((select revision from private.parent_portal_message_drafts where id = pg_temp.pid(101)), 2,
  'and the newer draft stays');
select is(pg_temp.announce(101, false, '{50}', '{4}', 'Holiday', 2), 3, 'a class and a single parent get it');
select is(pg_temp.has(101), '{2,3,4}', 'but not the parent staff never verified');
select is(jsonb_array_length(pg_temp.listing() -> 'drafts'), 0, 'the draft is gone');
select is(pg_temp.announce(101, false, '{50}', '{4}', 'Holiday', 2), 3, 'a repeated request sends nothing twice');
select throws_ok($$select pg_temp.announce(101, true, '{}', '{}', 'Other words')$$, 'PT409', null,
  'a sent message keeps its words');
select throws_ok($$select pg_temp.save(101, 2, 'Other words')$$, 'PT409', null, 'and is no draft again');
select is((pg_temp.listing() #> '{announcements,0}') - 'sentAt' - 'id',
  '{"title":"Holiday","body":"Closed.","withdrawn":false,"everyone":false,"classNames":["Math"],"chosen":true,"recipients":3,"read":0}'::jsonb,
  'the list says whom it was for');
select is(pg_temp.announce(103, false, '{50,51}', '{2}'), 2, 'two classes and a tick reach a parent once');
select throws_ok($$select pg_temp.announce(103, true)$$, 'PT409', null,
  'a repeated request for parents it did not reach is not reported as sent');
select is(pg_temp.announce(104, true), 3, 'everyone means every verified parent');
select throws_ok($$select pg_temp.announce(105, false, '{52,54}')$$, '55000', null,
  'an archived class or another workspace''s class reaches nobody');
select throws_ok($$select pg_temp.announce(105, false, '{}', '{5}')$$, '55000', null,
  'nor does a parent staff did not verify');
select is(pg_temp.sent(105), null, 'and no message is left behind');

-- A class is looked up when the message is sent.
select isnt(pg_temp.save(106, 0, 'Holiday', '{51}'), null, 'a draft for Art');
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.pid(51), pg_temp.pid(18), 'STUDENT');
select is(pg_temp.announce(106, false, '{51}', '{}', 'Holiday', 1), 2, 'reaches the student who joined since');

-- More parents later.
select is(pg_temp.announce(107, false, '{}', '{3}'), 1, 'one parent first');
update private.parent_portal_notices set read_at = now() where announcement_id = pg_temp.sent(107);
select is(pg_temp.more(107, false, '{50}'), 1, 'then the class, without repeating the first');
select is(pg_temp.more(107, false, '{50}'), 0, 'again reaches nobody new');
select is(private.staff_parent_portal_message_people('easy', pg_temp.pid(10), pg_temp.sent(107)) -> 'received',
  jsonb_build_array(jsonb_build_object('parentId', pg_temp.pid(2), 'read', false),
    jsonb_build_object('parentId', pg_temp.pid(3), 'read', true)), 'staff see who has it and who read it');
select is(pg_temp.more(107, true), 1, 'and at last everyone');
select lives_ok($$select private.staff_parent_portal_withdraw_announcement('easy', pg_temp.pid(10),
  pg_temp.pid(1), pg_temp.sent(107))$$, 'staff withdraw it');
select throws_ok($$select pg_temp.more(107, true)$$, 'P0002', null, 'a withdrawn message goes to nobody');
select throws_ok($$select private.staff_parent_portal_send_more('easy', pg_temp.pid(20), pg_temp.pid(1),
  pg_temp.sent(104), gen_random_uuid(), true, '{}', '{}')$$, '0A000', null, 'another workspace sends none');

select is(pg_temp.announce(109, false, '{}', '{3}'), 1, 'a separate message for retry');
select is(jsonb_typeof(private.staff_parent_portal_announcements('easy', pg_temp.pid(10))->'recipients'),
  'number', 'the old client still gets a recipient count');
select is(private.staff_parent_portal_announce('easy', pg_temp.pid(10), pg_temp.pid(1),
  pg_temp.pid(110), 'Reminder', 'Tomorrow')->>'recipients', '3', 'legacy broadcast still works');
-- The second child is still eligible but did not qualify for Math.
select ok(exists (select from private.parent_portal_visible_notices('easy', pg_temp.pid(2)) n
  join private.parent_portal_notices d using (id) where d.announcement_id = pg_temp.sent(101)), 'class notice visible');
delete from public.workspace_user_groups_users where group_id = pg_temp.pid(50) and user_id = pg_temp.pid(16);
select ok(not exists (select from private.parent_portal_visible_notices('easy', pg_temp.pid(2)) n
  join private.parent_portal_notices d using (id) where d.announcement_id = pg_temp.sent(101)), 'sibling cannot qualify inbox or push');
select is(private.staff_parent_portal_send_more('easy', pg_temp.pid(10), pg_temp.pid(1),
  pg_temp.sent(109), pg_temp.pid(777), false, array[pg_temp.pid(50)], '{}')->>'recipients', '0', 'no new class recipients');
insert into public.workspace_user_groups_users (group_id,user_id,role) values (pg_temp.pid(50),pg_temp.pid(16),'STUDENT');
select is(private.staff_parent_portal_send_more('easy', pg_temp.pid(10), pg_temp.pid(1),
  pg_temp.sent(109), pg_temp.pid(777), false, array[pg_temp.pid(50)], '{}')->>'recipients', '0', 'retry returns original count');

select is(pg_temp.has(109), '{3}', 'retry never reaches a newly eligible parent');

select private.staff_parent_portal_revoke_family('easy',pg_temp.pid(10),
  (select id from private.parent_portal_verifications where link_id=pg_temp.pid(31)),pg_temp.pid(1));
select private.staff_parent_portal_verify('easy',pg_temp.pid(10),pg_temp.pid(31),pg_temp.pid(1));
select ok(not exists (select from private.parent_portal_visible_notices('easy',pg_temp.pid(2)) n
  join private.parent_portal_notices d using(id) where d.announcement_id=pg_temp.sent(101)),
  'verification of the same link does not revive a class message');
select ok(not has_table_privilege(r::name,'private.parent_portal_send_receipts','select'),
  r || ' cannot read retry receipts') from (values ('anon'),('authenticated'),('service_role')) roles(r);

select is(private.staff_parent_portal_send_more('easy',pg_temp.pid(10),pg_temp.pid(1),pg_temp.sent(109),
  pg_temp.pid(778),false,array[pg_temp.pid(50),pg_temp.pid(51)],'{}'),
  private.staff_parent_portal_send_more('easy',pg_temp.pid(10),pg_temp.pid(1),pg_temp.sent(109),
  pg_temp.pid(778),false,array[pg_temp.pid(51),pg_temp.pid(50)],'{}'),
  'the same recipients in a different order reuse the receipt');

-- Deleting a draft.
select isnt(pg_temp.save(108, 0), null, 'one more draft');
select throws_ok($$select private.staff_parent_portal_delete_draft('easy', pg_temp.pid(20), pg_temp.pid(108), 1)$$,
  '0A000', null, 'another workspace deletes none');
select is(jsonb_array_length(pg_temp.listing() -> 'drafts'), 1, 'so it stays');
select isnt(pg_temp.save(108, 1, 'Revised'), null, 'another teacher saves a newer draft');
select throws_ok($$select private.staff_parent_portal_delete_draft('easy', pg_temp.pid(10), pg_temp.pid(108), 1)$$,
  'PT409', null, 'a stale deletion preserves the draft');
select lives_ok($$select private.staff_parent_portal_delete_draft('easy', pg_temp.pid(10), pg_temp.pid(108), 2)$$,
  'staff delete it');
select is(jsonb_array_length(pg_temp.listing() -> 'drafts'), 0, 'and it leaves the list');
select lives_ok($$select pg_temp.save(n, 0) from generate_series(300, 499) n$$, 'two hundred drafts');
select throws_ok($$select pg_temp.save(500, 0)$$, '54000', null, 'and no more');

select * from finish();
rollback;
