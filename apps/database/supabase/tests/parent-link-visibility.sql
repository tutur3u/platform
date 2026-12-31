begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(34);

create function pg_temp.pid(n integer) returns uuid
language sql immutable as $$
  select ('c1a11231-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- Runs one statement as a signed-in person (or anon) and undoes it.
-- Returns the number of rows, or 'denied'.
create function pg_temp.as_person(n integer, statement text) returns text
language plpgsql as $$
declare
  affected bigint;
  who text := case when n is null then 'anon' else 'authenticated' end;
begin
  begin
    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', pg_temp.pid(n), 'role', who, 'aal', 'aal2')::text, true);
    execute format('set local role %I', who);
    execute statement;
    get diagnostics affected = row_count;
    raise exception using errcode = 'ZZ001', message = affected::text;
  exception
    when sqlstate 'ZZ001' then return sqlerrm;
    when insufficient_privilege then return 'denied';
  end;
end;
$$;

-- 1 creator, 2 staff with manage_users, 3 plain member, 4 parent A (no member),
-- 5 learner A, 6 learner B, 7 sent an invite and left, 8 manage_users elsewhere,
-- 9 guest, 11 parent B (no member), 12 admin
insert into auth.users (id, raw_app_meta_data)
select pg_temp.pid(n), '{}' from generate_series(1, 12) as n;
insert into public.users (id)
select pg_temp.pid(n) from generate_series(1, 12) as n
on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  (pg_temp.pid(20), 'Sample centre', pg_temp.pid(1), false),
  (pg_temp.pid(21), 'Other centre', pg_temp.pid(10), false);
insert into public.workspace_members (ws_id, user_id, type) values
  (pg_temp.pid(20), pg_temp.pid(1), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(2), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(3), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(5), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(6), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(9), 'GUEST'),
  (pg_temp.pid(20), pg_temp.pid(12), 'MEMBER'),
  (pg_temp.pid(21), pg_temp.pid(8), 'MEMBER')
on conflict do nothing;
update public.workspace_default_permissions set enabled = false
where ws_id in (pg_temp.pid(20), pg_temp.pid(21));
insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.pid(30), pg_temp.pid(20), 'Reception'),
  (pg_temp.pid(31), pg_temp.pid(21), 'Reception'),
  (pg_temp.pid(32), pg_temp.pid(20), 'Admins');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  (pg_temp.pid(30), pg_temp.pid(20), 'manage_users', true),
  (pg_temp.pid(31), pg_temp.pid(21), 'manage_users', true),
  (pg_temp.pid(32), pg_temp.pid(20), 'admin', true);
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.pid(30), pg_temp.pid(2)),
  (pg_temp.pid(31), pg_temp.pid(8)),
  (pg_temp.pid(32), pg_temp.pid(12));
insert into public.workspace_users (id, ws_id, display_name) values
  (pg_temp.pid(45), pg_temp.pid(20), 'Learner A'),
  (pg_temp.pid(46), pg_temp.pid(20), 'Learner B');
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at) values
  (pg_temp.pid(51), pg_temp.pid(20), pg_temp.pid(4), pg_temp.pid(5), pg_temp.pid(45), 'active', now()),
  (pg_temp.pid(52), pg_temp.pid(20), pg_temp.pid(11), pg_temp.pid(6), pg_temp.pid(46), 'active', now());
insert into public.tulearn_parent_invites
  (id, ws_id, student_workspace_user_id, parent_email, token_hash, status, invited_by, parent_user_id, expires_at) values
  (pg_temp.pid(61), pg_temp.pid(20), pg_temp.pid(45), 'parent-a@example.test', 'sample-1', 'accepted', pg_temp.pid(7), pg_temp.pid(4), now() + interval '1 day'),
  (pg_temp.pid(62), pg_temp.pid(20), pg_temp.pid(46), 'parent-b@example.test', 'sample-2', 'pending', pg_temp.pid(2), null, now() + interval '1 day');

create function pg_temp.links(n integer) returns text language sql as $$
  select pg_temp.as_person(n, format(
    'select id from public.tulearn_parent_student_links where ws_id = %L', pg_temp.pid(20)))
$$;
create function pg_temp.invites(n integer) returns text language sql as $$
  select pg_temp.as_person(n, format(
    'select parent_email from public.tulearn_parent_invites where ws_id = %L', pg_temp.pid(20)))
$$;

select is(pg_temp.links(1), '2', 'links: creator');
select is(pg_temp.links(2), '2', 'links: member with manage_users');
select is(pg_temp.links(12), '2', 'links: admin');
select is(pg_temp.links(4), '1', 'links: parent A, own');
select is(pg_temp.links(11), '1', 'links: parent B, own');
select is(pg_temp.links(5), '1', 'links: learner A, own');
select is(pg_temp.links(6), '1', 'links: learner B, own');
select is(pg_temp.links(3), '0', 'links: plain member');
select is(pg_temp.links(9), '0', 'links: guest');
select is(pg_temp.links(7), '0', 'links: former member');
select is(pg_temp.links(8), '0', 'links: manage_users in another workspace');
select ok(pg_temp.links(null) in ('0', 'denied'), 'links: signed out');

select is(pg_temp.invites(1), '2', 'invites: creator');
select is(pg_temp.invites(2), '2', 'invites: member with manage_users');
select is(pg_temp.invites(12), '2', 'invites: admin');
select is(pg_temp.invites(4), '1', 'invites: parent A, own');
select is(pg_temp.invites(11), '0', 'invites: parent B, none accepted');
select is(pg_temp.invites(5), '0', 'invites: learner A');
select is(pg_temp.invites(6), '0', 'invites: learner B');
select is(pg_temp.invites(3), '0', 'invites: plain member');
select is(pg_temp.invites(9), '0', 'invites: guest');
select is(pg_temp.invites(7), '0', 'invites: former member');
select is(pg_temp.invites(8), '0', 'invites: manage_users in another workspace');
select ok(pg_temp.invites(null) in ('0', 'denied'), 'invites: signed out');

-- The parent and the learner see exactly their own row.
select is(pg_temp.as_person(4, format('select 1 from public.tulearn_parent_student_links where id = %L', pg_temp.pid(51))), '1', 'parent A sees link A');
select is(pg_temp.as_person(5, format('select 1 from public.tulearn_parent_student_links where id = %L', pg_temp.pid(52))), '0', 'learner A does not see link B');

-- Changes go through the server only: no signed-in person changes a row.
select ok(pg_temp.as_person(n, format('update public.tulearn_parent_student_links set status = ''revoked'' where ws_id = %L', pg_temp.pid(20))) in ('0', 'denied'), 'links: no update by person ' || n) from unnest(array[2, 3]) n;
select ok(pg_temp.as_person(n, format('delete from public.tulearn_parent_student_links where ws_id = %L', pg_temp.pid(20))) in ('0', 'denied'), 'links: no delete by person ' || n) from unnest(array[2, 3]) n;
select ok(pg_temp.as_person(n, format('update public.tulearn_parent_invites set status = ''revoked'' where ws_id = %L', pg_temp.pid(20))) in ('0', 'denied'), 'invites: no update by person ' || n) from unnest(array[2, 3]) n;
select is(pg_temp.as_person(3, format('insert into public.tulearn_parent_student_links (ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id) values (%L, %L, %L, %L)', pg_temp.pid(20), pg_temp.pid(3), pg_temp.pid(5), pg_temp.pid(45))), 'denied', 'links: no insert');
select is(pg_temp.as_person(3, format('insert into public.tulearn_parent_invites (ws_id, student_workspace_user_id, parent_email, token_hash, expires_at) values (%L, %L, ''x@example.test'', ''sample-3'', now())', pg_temp.pid(20), pg_temp.pid(45))), 'denied', 'invites: no insert');

select * from finish();
rollback;
