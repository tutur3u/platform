-- Parent accounts: invites for students without an account, their states, and
-- what happens when a parent deletes their own account.
-- Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.aid(n integer) returns uuid
language sql immutable strict as $$
  select ('ac0a0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.token(n integer) returns text language sql immutable as $$
  select encode(sha256(n::text::bytea), 'hex')
$$;
create function pg_temp.invite(p_contact integer, p_name text, p_email text, p_token integer,
  p_guardian uuid default null, p_link uuid default null, p_actor integer default 1)
returns uuid language sql volatile as $$
  select private.staff_parent_portal_invite('easy', pg_temp.aid(10), pg_temp.aid(p_actor),
    pg_temp.aid(p_contact), p_guardian, p_link, p_name, p_email, pg_temp.token(p_token),
    clock_timestamp() + interval '14 days')
$$;
create function pg_temp.list(p_search text default null, p_state text default null, p_group uuid default null)
returns jsonb language sql stable as $$
  select private.staff_parent_portal_accounts('easy', pg_temp.aid(10), p_search, p_group, p_state)
$$;
create function pg_temp.parents(p_contact integer) returns jsonb language sql stable as $$
  select s -> 'parents' from jsonb_array_elements(pg_temp.list() -> 'students') s
  where s ->> 'contactId' = pg_temp.aid(p_contact)::text
$$;
create function pg_temp.status(p_contact integer) returns text language sql stable as $$
  select string_agg(p ->> 'status', ',') from jsonb_array_elements(pg_temp.parents(p_contact)) p
$$;
create function pg_temp.guardian(p_contact integer) returns uuid language sql stable as $$
  select (pg_temp.parents(p_contact) -> 0 ->> 'guardianId')::uuid
$$;
create function pg_temp.rename(p_contact integer, p_name text) returns void language sql volatile as $$
  select private.staff_parent_portal_rename_parent('easy', pg_temp.aid(10), pg_temp.aid(1),
    (p ->> 'guardianId')::uuid, case when p ->> 'guardianId' is null then (p ->> 'linkId')::uuid end, p_name)
  from (select pg_temp.parents(p_contact) -> 0) parents(p)
$$;
-- Accepts an invite and gives the new link a known ID.
create function pg_temp.accept(p_token integer, p_parent integer, p_link integer default null) returns jsonb
language plpgsql volatile as $$
declare link jsonb := private.accept_parent_portal_invite(pg_temp.aid(10), pg_temp.token(p_token), pg_temp.aid(p_parent));
begin
  if p_link is not null then
    update public.tulearn_parent_student_links set id = pg_temp.aid(p_link) where id = (link ->> 'id')::uuid;
  end if;
  return link;
end;
$$;
create function pg_temp.verify(p_link integer, p_actor integer) returns uuid language sql volatile as $$
  select private.staff_parent_portal_verify('easy', pg_temp.aid(10), pg_temp.aid(p_link), pg_temp.aid(p_actor))
$$;
create function pg_temp.children(p_parent integer) returns jsonb language sql stable as $$
  select private.read_partner_parent_portal('easy', pg_temp.aid(p_parent)) -> 'children'
$$;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values
  ('private.staff_parent_portal_accounts(text,uuid,text,uuid,text,integer,integer)'),
  ('private.staff_parent_portal_invite(text,uuid,uuid,uuid,uuid,uuid,text,text,text,timestamptz)'),
  ('private.staff_parent_portal_cancel_invite(text,uuid,uuid,uuid,text)'),
  ('private.staff_parent_portal_remove_guardian(text,uuid,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_disconnect(text,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_rename_parent(text,uuid,uuid,uuid,uuid,text)'),
  ('private.accept_parent_portal_invite(uuid,text,uuid)'),
  ('private.account_deletion_ends_parent_access(uuid)'),
  ('private.parent_portal_close_parents(uuid[])')) functions(f);
select ok(not has_table_privilege(r::name, 'private.parent_portal_guardians', 'select'),
  r || ' cannot read parent names and emails directly')
from (values ('anon'), ('authenticated'), ('service_role')) roles(r);

-- Staff 1 and 8, parents 2 and 3, a second account for parent 2 (6), student account 4.
insert into auth.users (id, raw_app_meta_data, email, email_confirmed_at)
select pg_temp.aid(n), '{}', address, now() from (values (1, 'staff@example.com'), (2, 'Lan@example.com'),
  (3, 'minh@example.com'), (4, 'student@example.com'), (6, 'lan.new@example.com'), (8, 'other@example.com')) a(n, address);
insert into public.users (id, display_name)
select pg_temp.aid(n), 'Person ' || n from unnest(array[1, 2, 3, 4, 6, 8]) n
on conflict (id) do update set display_name = excluded.display_name;
insert into public.workspaces (id, name, creator_id, personal, deleted)
values (pg_temp.aid(10), 'EASY Synthetic', pg_temp.aid(1), false, false);
insert into public.workspace_users (id, ws_id, display_name, archived) values
  (pg_temp.aid(11), pg_temp.aid(10), 'Bảo Ngọc', false),
  (pg_temp.aid(12), pg_temp.aid(10), 'Đức Anh', false),
  (pg_temp.aid(13), pg_temp.aid(10), 'Gia Hân', false),
  (pg_temp.aid(14), pg_temp.aid(10), 'Old Student', true),
  (pg_temp.aid(15), pg_temp.aid(10), 'Not a student', false);
-- Only student 12 has an account.
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id, created_at)
values (pg_temp.aid(10), pg_temp.aid(4), pg_temp.aid(12), now() - interval '1 day')
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into private.parent_portal_partners (partner, ws_id, enabled) values ('easy', pg_temp.aid(10), true);
insert into public.workspace_secrets (ws_id, name, value) values (pg_temp.aid(10), 'ENABLE_EDUCATION', 'true')
on conflict do nothing;
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.aid(50), pg_temp.aid(10), 'Math', true, false), (pg_temp.aid(51), pg_temp.aid(10), 'Art', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role) values
  (pg_temp.aid(50), pg_temp.aid(11), 'STUDENT'), (pg_temp.aid(51), pg_temp.aid(11), 'STUDENT'),
  (pg_temp.aid(50), pg_temp.aid(12), 'STUDENT'), (pg_temp.aid(51), pg_temp.aid(13), 'STUDENT'),
  (pg_temp.aid(50), pg_temp.aid(14), 'STUDENT');

select is(pg_temp.list() -> 'counts',
  '{"all": 3, "none": 3, "invited": 0, "verified": 0, "attention": 0}'::jsonb,
  'students in a class are listed, and archived people and other contacts are not');
select is((select s -> 'classes' from jsonb_array_elements(pg_temp.list() -> 'students') s
  where s ->> 'contactId' = pg_temp.aid(11)::text), '["Art", "Math"]'::jsonb, 'each student shows their classes');
select is(jsonb_array_length(pg_temp.list('bao ngoc') -> 'students'), 1, 'a search ignores Vietnamese marks');
select is(jsonb_array_length(pg_temp.list('DUC') -> 'students'), 1, 'and case');
select is(jsonb_array_length(pg_temp.list(null, null, pg_temp.aid(51)) -> 'students'), 2, 'a class narrows the list');

-- Invites.
select throws_ok($$select pg_temp.invite(11, ' ', 'lan@example.com', 1)$$, '22023', null, 'a parent needs a name');
select throws_ok($$select pg_temp.invite(11, 'Lan', 'lan', 1)$$, '22023', null, 'and an email address');
select throws_ok($$select pg_temp.invite(14, 'Lan', 'lan@example.com', 1)$$, 'P0002', null, 'an archived student has no invites');
select throws_ok($$select pg_temp.invite(12, 'Me', 'me@example.com', 1, null, null, 4)$$, '42501', null,
  'a student cannot invite their own parent as staff');
select throws_ok($$select pg_temp.invite(12, 'Me', 'Staff@example.com', 1)$$, '42501', null, 'staff cannot invite themselves');
select throws_ok($$select pg_temp.invite(12, 'Student', ' Student@Example.com ', 91)$$,
  '42501', 'parent_portal_self_verification', 'an account of the student cannot be invited');
update public.workspace_users set email = 'lan@example.com' where id = pg_temp.aid(11);
select lives_ok($$select pg_temp.invite(11, ' Lan ', 'Lan@Example.com ', 1)$$,
  'a student without an account can use a parent address on their contact');
select is(pg_temp.parents(11) -> 0 ->> 'email', 'lan@example.com', 'the email is stored in one form');
select is(pg_temp.status(11), 'invited', 'the parent waits to accept');
select throws_ok($$select pg_temp.invite(11, 'Lan again', 'LAN@example.com', 2)$$, '23505', null, 'an email is invited once per student');
select throws_ok($$select pg_temp.invite(11, 'Lan', 'lan@example.com', 2, pg_temp.guardian(11))$$, '55000',
  'parent_portal_invite_recent', 'a double click does not send twice');
update public.tulearn_parent_invites set created_at = now() - interval '15 days', expires_at = now() - interval '1 day'
where token_hash = pg_temp.token(1);
select is(pg_temp.status(11), 'expired', 'an old invite runs out');
select is(pg_temp.list() #>> '{counts,attention}', '1', 'and needs attention');
select lives_ok($$select pg_temp.invite(11, 'Lan', 'lan@example.com', 2, pg_temp.guardian(11))$$, 'staff invite the parent again');
select ok(not exists (select 1 from public.tulearn_parent_invites where token_hash = pg_temp.token(1)), 'the older invite stops working');
select throws_ok($$select private.staff_parent_portal_cancel_invite('easy', pg_temp.aid(10), pg_temp.aid(1),
  pg_temp.guardian(11), pg_temp.token(1))$$, 'P0002', null, 'a failed email cannot cancel a newer invite');

-- Acceptance, verification and reading, with no student account.
select is(pg_temp.accept(2, 3), null, 'another account cannot use the invite');
update auth.users set email_confirmed_at = null where id = pg_temp.aid(2);
select is(pg_temp.accept(2, 2), null, 'nor one that did not confirm its email');
update auth.users set email_confirmed_at = now() where id = pg_temp.aid(2);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.aid(10), pg_temp.aid(2), pg_temp.aid(11));
select is(pg_temp.accept(2, 2), null, 'a student account added after invitation cannot accept');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.aid(10), pg_temp.aid(6), pg_temp.aid(11));
select is(pg_temp.accept(2, 2), null, 'the same rule holds with two accounts');
select throws_ok($$select pg_temp.invite(11, 'Second', 'lan.new@example.com', 92)$$,
  '42501', 'parent_portal_self_verification', 'the second account cannot be invited either');
delete from public.workspace_user_linked_users where virtual_user_id = pg_temp.aid(11);
select is(pg_temp.accept(2, 2, 31) ->> 'learn_access', 'false', 'the link does not open Learn');
select is(pg_temp.accept(2, 2) ->> 'id', pg_temp.aid(31)::text, 'opening the invite again answers with the same link');
select is(pg_temp.status(11), 'to_verify', 'an accepted parent waits for staff');
select is(pg_temp.children(2), '[]'::jsonb, 'and reads nothing before that');
select throws_ok($$select pg_temp.verify(31, 2)$$, '42501', null, 'a parent cannot verify themselves');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.aid(10), pg_temp.aid(2), pg_temp.aid(11));
select throws_ok($$select pg_temp.verify(31, 1)$$, '42501', 'parent_portal_self_verification',
  'staff cannot verify an account linked to the student since acceptance');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.aid(10), pg_temp.aid(6), pg_temp.aid(11));
select throws_ok($$select pg_temp.verify(31, 1)$$, '42501', 'parent_portal_self_verification',
  'staff cannot verify the parent when the student has two accounts either');
delete from public.workspace_user_linked_users where virtual_user_id = pg_temp.aid(11);
select lives_ok($$select pg_temp.verify(31, 1)$$, 'staff verify the parent');
select is(pg_temp.status(11), 'verified', 'the parent is verified');
select is(pg_temp.children(2) -> 0 ->> 'name', 'Bảo Ngọc', 'the parent sees the student');
select throws_ok($$select pg_temp.invite(11, 'Lan', 'lan2@example.com', 3, pg_temp.guardian(11))$$, '55000',
  'parent_portal_guardian_linked', 'a connected parent is not invited over');
select throws_ok($$select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(10), pg_temp.aid(1),
  pg_temp.guardian(11), null)$$, '55000', null, 'or removed while connected');

-- An invoice reaches them; the student has no test results to offer.
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.aid(10), pg_temp.aid(2), pg_temp.aid(11));
select is(pg_temp.children(2), '[]'::jsonb, 'a parent now bound to the student loses access');
select is(pg_temp.status(11), 'unavailable', 'staff see the changed binding');
delete from public.workspace_user_linked_users
where ws_id = pg_temp.aid(10) and platform_user_id = pg_temp.aid(2);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.aid(10), pg_temp.aid(8), pg_temp.aid(11))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
select is(jsonb_array_length(pg_temp.children(2)), 1, 'an account the student gets later does not cut the parent off');

-- A link that names an account still depends on it.
select pg_temp.invite(12, 'Minh', 'minh@example.com', 4);
select is(pg_temp.accept(4, 3, 32) - 'id' @> jsonb_build_object('learn_access', false,
  'student_platform_user_id', pg_temp.aid(4)), true, 'a link names the account of a student who has one, and still not Learn');
select pg_temp.verify(32, 1);
select throws_ok($$select pg_temp.invite(12, 'Partner', 'partner@example.com', 9, null, null, 3)$$, '42501', null,
  'a parent who is staff cannot invite another parent of their child');
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.aid(35), pg_temp.aid(10), pg_temp.aid(8), pg_temp.aid(4), pg_temp.aid(12), 'active', now());
select throws_ok($$select pg_temp.verify(35, 3)$$, '42501', null, 'or verify one');
select throws_ok($$select private.staff_parent_portal_disconnect('easy', pg_temp.aid(10), pg_temp.aid(3), pg_temp.aid(35))$$,
  '42501', null, 'or turn one down');
-- Staff turn down whoever accepted.
select throws_ok($$select private.staff_parent_portal_disconnect('easy', pg_temp.aid(99), pg_temp.aid(1), pg_temp.aid(35))$$,
  'P0002', null, 'another workspace cannot disconnect them');
select private.staff_parent_portal_disconnect('easy', pg_temp.aid(10), pg_temp.aid(1), pg_temp.aid(35));
select is(pg_temp.status(12), 'verified', 'the one turned down is gone and the other parent stays');
select is(jsonb_array_length(pg_temp.children(3)), 1, 'a link with the student account works');
update public.workspace_user_linked_users set virtual_user_id = pg_temp.aid(15) where platform_user_id = pg_temp.aid(4);
select is(pg_temp.children(3), '[]'::jsonb, 'and stops when the contact has another account or none');
select is(pg_temp.status(12), 'unavailable', 'staff see that it stopped');
update public.workspace_user_linked_users set virtual_user_id = pg_temp.aid(12) where platform_user_id = pg_temp.aid(4);

-- A parent also linked in Learn, here with a newer link, is one parent to staff.
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at, created_at)
values (pg_temp.aid(36), pg_temp.aid(10), pg_temp.aid(3), pg_temp.aid(4), pg_temp.aid(12), 'active',
  clock_timestamp(), clock_timestamp() + interval '1 minute');
select is(pg_temp.status(12), 'verified', 'a second link of the same parent adds no row and hides nothing');
select is(pg_temp.parents(12) -> 0 ->> 'linkId', pg_temp.aid(32)::text, 'the row keeps the verified link');
select throws_ok($$select pg_temp.verify(36, 1)$$, '23505', 'parent_portal_already_verified', 'the same parent is not verified twice');
select results_eq($$select link_id from private.staff_parent_portal_families('easy', pg_temp.aid(10), true, true, true)
  where contact_id = pg_temp.aid(12)$$, $$select pg_temp.aid(32)$$, 'the family list shows them once');
select is((select jsonb_agg(p -> 'ready') from jsonb_array_elements(
  private.staff_parent_portal_message_people('easy', pg_temp.aid(10)) -> 'people') p where p ->> 'childName' = 'Đức Anh'),
  '[true]'::jsonb, 'so does the message list');
insert into private.parent_portal_verifications (partner, ws_id, link_id, parent_id, student_id, contact_id, accepted_at, verified_at, verified_by)
select 'easy', ws_id, id, parent_user_id, student_platform_user_id, student_workspace_user_id, accepted_at, clock_timestamp(), pg_temp.aid(1)
from public.tulearn_parent_student_links where id = pg_temp.aid(36);
select private.staff_parent_portal_revoke_family('easy', pg_temp.aid(10),
  (pg_temp.parents(12) -> 0 ->> 'verificationId')::uuid, pg_temp.aid(1));
select is(pg_temp.children(3), '[]'::jsonb, 'stopping ends sharing through both links');
select is(pg_temp.status(12), 'stopped', 'and staff see one stopped parent');
select lives_ok($$select pg_temp.verify(32, 1)$$, 'they can be verified again');
select is(jsonb_array_length(pg_temp.children(3)), 1, 'and read the student once');

-- The student moves to another account: the older link stops, the newer one works.
savepoint moved;
insert into auth.users (id, raw_app_meta_data, email, email_confirmed_at)
values (pg_temp.aid(9), '{}', 'student.new@example.com', now());
insert into public.users (id, display_name) values (pg_temp.aid(9), 'Person 9') on conflict (id) do nothing;
delete from public.workspace_user_linked_users where virtual_user_id = pg_temp.aid(12);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id, created_at)
values (pg_temp.aid(10), pg_temp.aid(9), pg_temp.aid(12), now() - interval '1 day')
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id, created_at = excluded.created_at;
update public.tulearn_parent_student_links set student_platform_user_id = pg_temp.aid(9) where id = pg_temp.aid(36);
update private.parent_portal_verifications set accepted_at = accepted_at - interval '1 day' where link_id = pg_temp.aid(36);
select is(pg_temp.parents(12) -> 0 ->> 'linkId', pg_temp.aid(36)::text, 'staff see the link that can work');
select is(pg_temp.status(12), 'to_verify', 'and verify it');
select lives_ok($$select pg_temp.verify(36, 1)$$, 'the stopped link does not block it');
select is((select count(*)::int from private.parent_portal_verifications
  where parent_id = pg_temp.aid(3) and revoked_at is null), 1, 'one verification stays');
select is(jsonb_array_length(pg_temp.children(3)), 1, 'and the parent reads the student through it');
rollback to savepoint moved;

-- Who reads invites and links directly. 26 is a plain member, 21 has "Manage users", 22 sent both
-- invites and made both links without that right, 23 has it in another workspace only, 24 is the
-- parent of the portal invite and of both links, 25 the student of both links.
insert into auth.users (id, raw_app_meta_data) select pg_temp.aid(n), '{}' from generate_series(21, 26) n;
insert into public.users (id) select pg_temp.aid(n) from generate_series(21, 26) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal) values (pg_temp.aid(60), 'Other center', pg_temp.aid(24), false);
insert into public.workspace_members (ws_id, user_id, type) values
  (pg_temp.aid(10), pg_temp.aid(8), 'MEMBER'), (pg_temp.aid(10), pg_temp.aid(21), 'MEMBER'),
  (pg_temp.aid(10), pg_temp.aid(26), 'MEMBER'),
  (pg_temp.aid(10), pg_temp.aid(22), 'MEMBER'), (pg_temp.aid(60), pg_temp.aid(23), 'MEMBER')
on conflict do nothing;
update public.workspace_default_permissions set enabled = false where ws_id in (pg_temp.aid(10), pg_temp.aid(60));
insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.aid(61), pg_temp.aid(10), 'Reception'), (pg_temp.aid(62), pg_temp.aid(60), 'Reception');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  (pg_temp.aid(61), pg_temp.aid(10), 'manage_users', true), (pg_temp.aid(62), pg_temp.aid(60), 'manage_users', true);
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.aid(61), pg_temp.aid(21)), (pg_temp.aid(62), pg_temp.aid(23));
insert into public.tulearn_parent_invites (ws_id, student_workspace_user_id, parent_email, token_hash,
  invited_by, expires_at, learn_access, status, parent_user_id, accepted_at)
values
  (pg_temp.aid(10), pg_temp.aid(13), 'learn.reader@example.com', pg_temp.token(95), pg_temp.aid(22),
    now() + interval '1 day', true, 'pending', null, null),
  (pg_temp.aid(10), pg_temp.aid(13), 'portal.reader@example.com', pg_temp.token(96), pg_temp.aid(22),
    now() + interval '1 day', false, 'accepted', pg_temp.aid(24), now());
insert into public.tulearn_parent_student_links (id, ws_id, parent_user_id, student_platform_user_id,
  student_workspace_user_id, status, created_by, accepted_at, learn_access)
select pg_temp.aid(n), pg_temp.aid(10), pg_temp.aid(24), pg_temp.aid(25), pg_temp.aid(13), 'active',
  pg_temp.aid(22), now(), n = 71
from generate_series(71, 72) n;
-- The kinds of rows a signed-in person reads, over the whole table.
create function pg_temp.reads(p_person integer, p_table text) returns text language plpgsql volatile as $$
declare kinds text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', pg_temp.aid(p_person), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  execute format('select coalesce(string_agg(distinct case when learn_access then ''learn'' else ''portal'' end, '',''), ''none'')
    from public.%I', p_table) into kinds;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  return kinds;
end;
$$;
select is(pg_temp.reads(person, 'tulearn_parent_invites'), kinds, 'invites: ' || who)
from (values (21, 'learn', 'a member with "Manage users" reads those of Learn only'), (26, 'none', 'a plain member reads none'),
  (22, 'none', 'the person who sent them reads none without that right'),
  (23, 'none', '"Manage users" in another workspace gives nothing'), (24, 'portal', 'a parent reads the one they accepted'),
  (25, 'none', 'the student reads none')) t(person, kinds, who);
select is(pg_temp.reads(person, 'tulearn_parent_student_links'), kinds, 'links: ' || who)
from (values (21, 'learn', 'a member with "Manage users" reads those of Learn only'), (26, 'none', 'a plain member reads none'),
  (22, 'none', 'the person who made them reads none without that right'),
  (23, 'none', '"Manage users" in another workspace gives nothing'), (24, 'learn,portal', 'the parent reads both of theirs'),
  (25, 'learn,portal', 'the student reads both that name them')) t(person, kinds, who);
delete from public.tulearn_parent_invites where token_hash in (pg_temp.token(95), pg_temp.token(96));
delete from public.tulearn_parent_student_links where id in (pg_temp.aid(71), pg_temp.aid(72));

-- The parent deletes their account.
insert into private.parent_portal_devices (partner, parent_id, token, platform, language)
select 'easy', pg_temp.aid(2), 'synthetic-device-token-1234', 'ios', 'vi';
select ok(private.account_deletion_ends_parent_access(pg_temp.aid(2)), 'the deletion page can warn a parent');
select ok(not private.account_deletion_ends_parent_access(pg_temp.aid(1)), 'and nobody else');
insert into public.tulearn_parent_invites
  (ws_id, student_workspace_user_id, parent_email, token_hash, expires_at, learn_access)
values
  (pg_temp.aid(10), pg_temp.aid(13), 'lan@example.com', pg_temp.token(93), now() + interval '1 day', false),
  (pg_temp.aid(10), pg_temp.aid(13), 'someone@example.com', pg_temp.token(94), now() + interval '1 day', true);
delete from auth.users where id = pg_temp.aid(2);
select is((select status::text from public.tulearn_parent_invites where token_hash = pg_temp.token(93)),
  'revoked', 'a pending invitation to the deleted address ends too');
select is((select status::text from public.tulearn_parent_invites where token_hash = pg_temp.token(94)),
  'pending', 'another address keeps its invitation');
select is(pg_temp.status(11), 'account_deleted', 'staff see that the account is gone');
select is(pg_temp.parents(11) -> 0 ->> 'name', 'Lan', 'the center keeps the parent it recorded');
select is(pg_temp.children(2), '[]'::jsonb, 'nothing is shared with the deleted account');
select is((select count(*)::int from private.parent_portal_verifications where parent_id = pg_temp.aid(2) and revoked_at is null),
  0, 'its verification ended');
select is((select count(*)::int from private.parent_portal_devices where parent_id = pg_temp.aid(2)), 0, 'its devices get no more alerts');
select is(pg_temp.status(12), 'verified', 'other parents are not affected');
select ok(exists (select 1 from public.workspace_users where id = pg_temp.aid(11)), 'the student stays');

-- A new account connects to the same parent, and staff verify again.
select lives_ok($$select pg_temp.invite(11, 'Lan', 'lan.new@example.com', 5, pg_temp.guardian(11))$$, 'staff invite them again');
select is(pg_temp.status(11), 'invited', 'the student still has one parent listed');
select pg_temp.accept(5, 6, 33);
select is(pg_temp.status(11), 'to_verify', 'the new account is not trusted by its email');
select is(pg_temp.children(6), '[]'::jsonb, 'and reads nothing until staff verify it');

-- Ending a connection for good.
select pg_temp.verify(33, 1);
insert into public.tulearn_parent_invites (ws_id, student_workspace_user_id, parent_email, token_hash, invited_by, expires_at)
values (pg_temp.aid(10), pg_temp.aid(11), 'Lan.new@example.com', pg_temp.token(20), pg_temp.aid(1), now() + interval '7 days');
select private.staff_parent_portal_disconnect('easy', pg_temp.aid(10), pg_temp.aid(1), pg_temp.aid(33));
select is((select status::text from public.tulearn_parent_invites where token_hash = pg_temp.token(20)), 'revoked',
  'an invite still in their inbox stops working');
select is(pg_temp.children(6), '[]'::jsonb, 'a disconnected parent reads nothing');
select is(pg_temp.status(11), 'stopped', 'and stays listed as stopped');
select is(pg_temp.accept(5, 6), null, 'their old invite does not bring them back');
select lives_ok($$select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(10), pg_temp.aid(1),
  pg_temp.guardian(11), null)$$, 'they can now be removed');

-- A link made outside the portal.
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.aid(34), pg_temp.aid(10), pg_temp.aid(8), null, pg_temp.aid(13), 'active', now());
select is(pg_temp.status(13), 'to_verify', 'a link without a record is listed');
select is(pg_temp.parents(13) -> 0 ->> 'email', 'other@example.com', 'with the email of its account');
select is(jsonb_array_length(pg_temp.list('other@') -> 'students'), 1, 'which the search finds');
select lives_ok($$select pg_temp.rename(13, ' Cô Hoa ')$$, 'staff name that parent');
select is(pg_temp.parents(13) -> 0 ->> 'name', 'Cô Hoa', 'the list shows the name staff chose');
select is((select display_name from public.users where id = pg_temp.aid(8)), 'Person 8', 'the account keeps its own name');
select is((select string_agg(distinct p ->> 'parentName', ',') from jsonb_array_elements(
  private.staff_parent_portal_message_people('easy', pg_temp.aid(10)) -> 'people') p
  where p ->> 'parentId' = pg_temp.aid(8)::text), 'Cô Hoa', 'messages use the same name');
select is((select parent_name from private.staff_parent_portal_families('easy', pg_temp.aid(10), false, false, false)
  where link_id = pg_temp.aid(34)), 'Cô Hoa', 'so do families');
select is((select f ->> 'parentName' from jsonb_array_elements(private.staff_parent_portal_class('easy',
  pg_temp.aid(10), pg_temp.aid(51), true, true, true) -> 'families') f where f ->> 'linkId' = pg_temp.aid(34)::text),
  'Cô Hoa', 'and classes');
select pg_temp.invite(15, 'Hoa', 'other@example.com', 96);
select lives_ok($$select pg_temp.rename(15, 'Hoa Trần')$$, 'renaming them where they are only invited');
select is(pg_temp.parents(13) -> 0 ->> 'name', 'Hoa Trần', 'renames them for the other student too');
select lives_ok($$select pg_temp.rename(13, 'Hoa Lê')$$, 'and the other way round');
select is(pg_temp.parents(15) -> 0 ->> 'name', 'Hoa Lê', 'the invited parent follows');
select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(10), pg_temp.aid(1), pg_temp.guardian(15), null);
select throws_ok($$select pg_temp.rename(13, ' ')$$, '22023', null, 'a name cannot be empty');
select throws_ok($$select private.staff_parent_portal_rename_parent('easy', pg_temp.aid(99), pg_temp.aid(1),
  null, pg_temp.aid(34), 'X')$$, '0A000', null, 'another workspace cannot rename them');
select throws_ok($$select private.staff_parent_portal_rename_parent('easy', pg_temp.aid(10), pg_temp.aid(1),
  null, pg_temp.aid(98), 'X')$$, 'P0002', null, 'an unknown link has no parent to rename');
savepoint connected;
update public.tulearn_parent_student_links set status = 'revoked', revoked_at = now() where id = pg_temp.aid(34);
select is((select count(*)::int from private.parent_portal_parent_names), 0, 'the name goes with the last connection');
rollback to savepoint connected;
delete from auth.users where id = pg_temp.aid(8);
select is(pg_temp.status(13), 'account_deleted', 'also once its account is deleted');
select lives_ok($$select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(10), pg_temp.aid(1), null, pg_temp.aid(34))$$,
  'staff take it off the list');
select is(pg_temp.status(13), null, 'and it stays off');

-- An account deleted before the database closed links by itself: the link and its verification still work.
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at, created_at)
values (pg_temp.aid(37), pg_temp.aid(10), pg_temp.aid(8), null, pg_temp.aid(13), 'active', now(), now() + interval '1 second');
select pg_temp.verify(37, 1);
select is(pg_temp.status(13), 'account_deleted', 'staff see that an account deleted earlier is gone');
select throws_ok($$select pg_temp.invite(13, 'Hoa', 'hoa.new@example.com', 8, null, pg_temp.aid(37))$$, '55000',
  'parent_portal_guardian_linked', 'its link has to end before a new invite');
select lives_ok($$select private.staff_parent_portal_revoke_family('easy', pg_temp.aid(10),
  (pg_temp.parents(13) -> 0 ->> 'verificationId')::uuid, pg_temp.aid(1))$$, 'staff stop sharing with it');
select is(pg_temp.status(13), 'account_deleted', 'and still see why');
select lives_ok($$select private.staff_parent_portal_disconnect('easy', pg_temp.aid(10), pg_temp.aid(1), pg_temp.aid(37))$$,
  'they disconnect it');
select lives_ok($$select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(10), pg_temp.aid(1), null, pg_temp.aid(37))$$,
  'and take it off the list');
select is(pg_temp.status(13), null, 'where it stays off too');

-- Removing a parent clears what the center kept about them.
select pg_temp.invite(15, 'Unused', 'unused@example.com', 95);
select throws_ok($$select private.refuse_contact_merge_with_unmoved_data(pg_temp.aid(15), false)$$,
  'P0001', 'CONTACT_MERGE_BLOCKED', 'the merge preserves an invited parent');
select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(10), pg_temp.aid(1),
  (select id from private.parent_portal_guardians where contact_id = pg_temp.aid(15)), null);
select lives_ok($$select private.refuse_contact_merge_with_unmoved_data(pg_temp.aid(15), false)$$,
  'a removed invitation without a link no longer prevents merging');
select pg_temp.invite(13, 'Hoa', 'hoa@example.com', 6);
select throws_ok($$select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(99), pg_temp.aid(1),
  pg_temp.guardian(13), null)$$, 'P0002', null, 'another workspace cannot remove them');
select private.staff_parent_portal_remove_guardian('easy', pg_temp.aid(10), pg_temp.aid(1), pg_temp.guardian(13), null);
select is((select count(*)::int from public.tulearn_parent_invites where parent_email = 'hoa@example.com'), 0, 'the invite is gone');
select is((select count(*)::int from private.parent_portal_guardians where email = 'hoa@example.com' or name = 'Hoa'), 0, 'so are the name and email');

update private.parent_portal_partners set enabled = false where ws_id = pg_temp.aid(10);
select throws_ok($$select pg_temp.list()$$, '0A000', null, 'a portal that is off lists nobody');
select throws_ok($$select pg_temp.invite(13, 'Hoa', 'hoa@example.com', 7)$$, '0A000', null, 'and invites nobody');
select * from finish();
rollback;
