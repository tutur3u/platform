-- Deleting a pending email invitation needs manage_workspace_members, unless
-- the invitation is addressed to the caller.
-- Migration: 20261223060060_email_invite_delete_permission.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

create function pg_temp.fid(n integer) returns uuid
language sql immutable as $$
  select ('c2230005-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.act_as(n integer) returns text
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.fid(n), 'email', 'invite-' || n || '@example.test',
    'role', 'authenticated', 'aal', 'aal2')::text, true)
$$;
-- Rows removed by a direct delete of one invitation, as the current role.
create function pg_temp.removed(invitee text) returns bigint
language plpgsql as $$
declare n bigint;
begin
  delete from public.workspace_email_invites
  where ws_id = pg_temp.fid(10) and email = invitee;
  get diagnostics n = row_count;
  return n;
end $$;

-- 1 creator, 2 member manager, 3 plain member, 4 guest whose role holds the
-- permission, 5 invited outsider.
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, email, raw_app_meta_data)
select pg_temp.fid(n), 'invite-' || n || '@example.test', '{}' from generate_series(1, 5) as n;
insert into public.users (id)
select pg_temp.fid(n) from generate_series(1, 5) as n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values (pg_temp.fid(10), 'Invite delete', pg_temp.fid(1), false);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.fid(10), pg_temp.fid(n),
  (case when n = 4 then 'GUEST' else 'MEMBER' end)::public.workspace_member_type
from generate_series(1, 4) as n
on conflict (ws_id, user_id) do update set type = excluded.type;
update public.workspace_default_permissions set enabled = false
where ws_id = pg_temp.fid(10);
insert into public.workspace_roles (id, ws_id, name)
values (pg_temp.fid(30), pg_temp.fid(10), 'Members');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values (pg_temp.fid(30), pg_temp.fid(10), 'manage_workspace_members', true);
-- Guests cannot be given a role. The row for 4 stands for one left behind.
alter table public.workspace_role_members disable trigger guard_role_member_requires_membership;
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.fid(30), pg_temp.fid(2)), (pg_temp.fid(30), pg_temp.fid(4));
alter table public.workspace_role_members enable trigger guard_role_member_requires_membership;
insert into public.workspace_email_invites (ws_id, email, type, invited_by)
select pg_temp.fid(10), address, 'MEMBER', pg_temp.fid(1)
from unnest(array['a@example.test', 'b@example.test', 'c@example.test',
  'invite-5@example.test']) as address;

set local role authenticated;
select pg_temp.act_as(3);
select is((select count(*) from public.workspace_email_invites
  where ws_id = pg_temp.fid(10)), 4::bigint, 'a plain member still sees pending invitations');
select is(pg_temp.removed('a@example.test'), 0::bigint,
  'a plain member cannot delete another person''s invitation');
select pg_temp.act_as(4);
select is(pg_temp.removed('a@example.test'), 0::bigint, 'a guest cannot delete an invitation');
select pg_temp.act_as(5);
select is(pg_temp.removed('a@example.test'), 0::bigint,
  'an invited person cannot delete another person''s invitation');
select is(pg_temp.removed('invite-5@example.test'), 1::bigint,
  'an invited person can delete their own invitation');
select pg_temp.act_as(2);
select is(pg_temp.removed('a@example.test'), 1::bigint,
  'a member with manage_workspace_members can delete an invitation');
select pg_temp.act_as(1);
select is(pg_temp.removed('b@example.test'), 1::bigint,
  'the workspace creator can delete an invitation');
reset role;
select is((select array_agg(email order by email) from public.workspace_email_invites
  where ws_id = pg_temp.fid(10)), array['c@example.test'], 'only the untouched invitation is left');

select * from finish();
rollback;
