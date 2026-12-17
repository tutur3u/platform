begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(39);

-- a = mailbox owner, b = root workspace creator and administrator who is not a
-- mailbox member, c = mailbox admin, d = sender, e = viewer, f = staff target who is
-- not a member. Never listed as candidates: 10 = staff outside the root
-- workspace, 11 = root guest, 12 = banned member, 13 = unconfirmed member.
create temp table mbm_users (id uuid, email text);
insert into mbm_users values
  ('5a1b0000-0000-4000-8000-00000000000a', 'mbm-owner-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-00000000000b', 'mbm-rootadmin-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-00000000000c', 'mbm-admin-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-00000000000d', 'mbm-sender-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-00000000000e', 'mbm-viewer-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-00000000000f', 'mbm-target-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-000000000010', 'mbm-outside-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-000000000011', 'mbm-guest-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-000000000012', 'mbm-banned-fixture@tuturuuu.com'),
  ('5a1b0000-0000-4000-8000-000000000013', 'mbm-unconfirmed-fixture@tuturuuu.com');

insert into auth.users (id, email, email_confirmed_at, is_anonymous, raw_app_meta_data, raw_user_meta_data)
select id, email, now(), false, '{}', '{}' from mbm_users;
insert into auth.identities (id, provider_id, user_id, identity_data, provider)
select gen_random_uuid(), id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email'
from mbm_users;
insert into public.users (id, display_name) select id, split_part(email, '@', 1) from mbm_users
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id)
values ('00000000-0000-0000-0000-000000000000', 'Shared mailbox member fixture root',
        '5a1b0000-0000-4000-8000-00000000000b')
on conflict (id) do update set creator_id = excluded.creator_id;
insert into public.workspace_members (ws_id, user_id, type)
select '00000000-0000-0000-0000-000000000000', id,
  (case when email like 'mbm-guest-%' then 'GUEST' else 'MEMBER' end)::public.workspace_member_type
from mbm_users where email not like 'mbm-outside-%'
on conflict (ws_id, user_id) do update set type = excluded.type;
-- Full membership of another workspace never counts.
insert into public.workspaces (id, name, creator_id)
values ('5a1b0000-0000-4000-8000-0000000000c1', 'Shared mailbox member fixture other',
        '5a1b0000-0000-4000-8000-000000000010');
insert into public.workspace_members (ws_id, user_id, type)
select '5a1b0000-0000-4000-8000-0000000000c1', id, 'MEMBER' from mbm_users
where email like 'mbm-outside-%' or email like 'mbm-owner-%' or email like 'mbm-guest-%'
on conflict (ws_id, user_id) do update set type = excluded.type;
update auth.users set banned_until = now() + interval '1 day'
where id = '5a1b0000-0000-4000-8000-000000000012';
update auth.users set email_confirmed_at = null
where id = '5a1b0000-0000-4000-8000-000000000013';
delete from public.workspace_default_permissions
where ws_id = '00000000-0000-0000-0000-000000000000';

-- Every permission the root workspace can hold, short of mailbox membership.
insert into public.workspace_roles (id, name, ws_id)
values ('5a1b0000-0000-4000-8000-0000000000a1', 'Mailbox member fixture admins',
        '00000000-0000-0000-0000-000000000000');
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
select '00000000-0000-0000-0000-000000000000', '5a1b0000-0000-4000-8000-0000000000a1', p, true
from unnest(array['admin', 'manage_workspace_roles']::public.workspace_role_permission[]) as p;
insert into public.workspace_role_members (role_id, user_id)
values ('5a1b0000-0000-4000-8000-0000000000a1', '5a1b0000-0000-4000-8000-00000000000b');

update private.mail_domains set status = 'active', verified_at = now()
where domain = 'tuturuuu.com';
insert into private.mail_mailboxes (id, domain_id, address, type, status, created_by)
select f.id, d.id, f.address, f.type, f.status, f.created_by
from private.mail_domains d cross join (values
  ('5a1b0000-0000-4000-8000-0000000000b1'::uuid, 'mbm-shared-fixture@tuturuuu.com',
    'shared', 'active', null::uuid),
  ('5a1b0000-0000-4000-8000-0000000000b2'::uuid, 'mbm-owner-fixture@tuturuuu.com',
    'personal', 'active', '5a1b0000-0000-4000-8000-00000000000a'::uuid)
) as f(id, address, type, status, created_by)
where d.domain = 'tuturuuu.com';
insert into private.mail_mailbox_members (mailbox_id, user_id, role) values
  ('5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000a', 'owner'),
  ('5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000c', 'admin'),
  ('5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000d', 'sender'),
  ('5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000e', 'viewer'),
  ('5a1b0000-0000-4000-8000-0000000000b2', '5a1b0000-0000-4000-8000-00000000000a', 'owner')
on conflict (mailbox_id, user_id) do update set role = excluded.role;

-- Function shape and grants.
select ok(not has_function_privilege(r.role,
  'private.list_mailbox_member_candidates(uuid,uuid,text,integer)', 'execute'),
  format('%s cannot list member candidates', r.role))
from (values ('anon'), ('authenticated')) as r(role);
select ok(has_function_privilege('service_role',
  'private.list_mailbox_member_candidates(uuid,uuid,text,integer)', 'execute'),
  'the service role lists member candidates');
select ok((select p.prosecdef and p.proconfig @> array['search_path=pg_catalog, pg_temp']
  from pg_proc p where p.oid =
    'private.list_mailbox_member_candidates(uuid,uuid,text,integer)'::regprocedure),
  'the candidate list pins its search path');
select ok(not exists (
    select 1 from pg_enum e
    where e.enumtypid = 'public.workspace_role_permission'::regtype
      and e.enumlabel = 'manage_shared_mailboxes'),
  'no workspace permission grants management of every shared mailbox');

-- Nobody outside the mailbox gains power over it.
select is(private.upsert_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000b',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000f', 'viewer')->>'error',
  'forbidden', 'a root administrator who is not a member cannot add members');
select is(private.upsert_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000b',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000b', 'owner')->>'error',
  'forbidden', 'a root administrator cannot make themselves an owner');
select is(private.remove_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000b',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000d')->>'error',
  'forbidden', 'a root administrator who is not a member cannot remove members');
select is(private.upsert_mailbox_member_audited(a.id,
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000f', 'viewer')->>'error',
  'forbidden', format('a %s cannot add members', a.role))
from (values ('5a1b0000-0000-4000-8000-00000000000d'::uuid, 'sender'),
  ('5a1b0000-0000-4000-8000-00000000000e'::uuid, 'viewer')) as a(id, role);
select is(private.upsert_mailbox_member_audited(a.id,
  '5a1b0000-0000-4000-8000-0000000000b1', a.id, 'owner')->>'error',
  'forbidden', format('a %s cannot promote themselves', a.role))
from (values ('5a1b0000-0000-4000-8000-00000000000d'::uuid, 'sender'),
  ('5a1b0000-0000-4000-8000-00000000000e'::uuid, 'viewer')) as a(id, role);
select is(private.remove_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000d',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000e')->>'error',
  'forbidden', 'a sender cannot remove members');

-- A mailbox admin never reaches owner power.
select is(private.upsert_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000c',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000c', 'owner')->>'error',
  'forbidden', 'a mailbox admin cannot make themselves an owner');
select is(private.upsert_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000c',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000f', 'owner')->>'error',
  'forbidden', 'a mailbox admin cannot grant the owner role');
select is(private.upsert_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000c',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000a', 'viewer')->>'error',
  'forbidden', 'a mailbox admin cannot demote an owner');
select is(private.remove_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000c',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000a')->>'error',
  'forbidden', 'a mailbox admin cannot remove an owner');

select is((select count(*) from private.mail_mailbox_audit
  where mailbox_id = '5a1b0000-0000-4000-8000-0000000000b1'), 0::bigint,
  'refused changes leave no membership audit row');

-- Candidates: only for a current owner of the shared mailbox.
select is((select count(*) from private.list_mailbox_member_candidates(a.id,
    '5a1b0000-0000-4000-8000-0000000000b1', null, 50)), 0::bigint,
  format('%s gets no candidates', a.label))
from (values
  ('5a1b0000-0000-4000-8000-00000000000b'::uuid, 'a root administrator who is not a member'),
  ('5a1b0000-0000-4000-8000-00000000000c'::uuid, 'a mailbox admin'),
  ('5a1b0000-0000-4000-8000-00000000000d'::uuid, 'a sender'),
  ('5a1b0000-0000-4000-8000-00000000000e'::uuid, 'a viewer'),
  (null::uuid, 'a missing actor')
) as a(id, label);
select is((select count(*) from private.list_mailbox_member_candidates(
    '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b2', null, 50)),
  0::bigint, 'a personal mailbox owner gets no candidates');
select results_eq(
  $$ select email from private.list_mailbox_member_candidates(
       '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b1', 'MBM-', 50) $$,
  array['mbm-rootadmin-fixture@tuturuuu.com', 'mbm-target-fixture@tuturuuu.com'],
  'an owner finds eligible non-members by a case-insensitive search');

select is((select count(*) from private.list_mailbox_member_candidates(
    '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b1', 'MBM-', 0)),
  1::bigint, 'a limit below one returns one row');

update auth.users set banned_until = now() + interval '1 day'
where id = '5a1b0000-0000-4000-8000-00000000000a';
select is((select count(*) from private.list_mailbox_member_candidates(
    '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b1', null, 50)),
  0::bigint, 'a banned owner gets no candidates');
update auth.users set banned_until = null where id = '5a1b0000-0000-4000-8000-00000000000a';

select ok(not exists (select 1 from private.list_mailbox_member_candidates(
    '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b1', c.q, 50)),
  format('%s is not a candidate', c.label))
from (values
  ('mbm-outside', 'a staff member outside the root workspace'),
  ('mbm-guest', 'a root workspace guest'),
  ('mbm-banned', 'a banned root member'),
  ('mbm-unconfirmed', 'an unconfirmed root member')
) as c(q, label);

-- Member type changes run from a service-role context, as the members API does.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update public.workspace_members set type = 'GUEST'
where ws_id = '00000000-0000-0000-0000-000000000000'
  and user_id = '5a1b0000-0000-4000-8000-00000000000a';
select is((select count(*) from private.list_mailbox_member_candidates(
    '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b1', null, 50)),
  0::bigint, 'an owner who is only a root workspace guest gets no candidates');
update public.workspace_members set type = 'MEMBER'
where ws_id = '00000000-0000-0000-0000-000000000000'
  and user_id = '5a1b0000-0000-4000-8000-00000000000a';

update private.mail_mailboxes set status = 'disabled'
where id = '5a1b0000-0000-4000-8000-0000000000b1';
select is((select count(*) from private.list_mailbox_member_candidates(
    '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b1', null, 50)),
  0::bigint, 'an inactive mailbox has no candidates');
update private.mail_mailboxes set status = 'active'
where id = '5a1b0000-0000-4000-8000-0000000000b1';
select ok(exists (select 1 from private.list_mailbox_member_candidates(
    '5a1b0000-0000-4000-8000-00000000000a', '5a1b0000-0000-4000-8000-0000000000b1', null, 50)),
  'the same owner lists people again once every condition holds');

-- The owner manages members, and one owner always remains.
select is(private.upsert_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000a',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000f', 'sender')#>>'{member,role}',
  'sender', 'an owner adds a member');
select is((select actor_user_id from private.mail_mailbox_audit
  where mailbox_id = '5a1b0000-0000-4000-8000-0000000000b1' and action = 'member_added'),
  '5a1b0000-0000-4000-8000-00000000000a'::uuid, 'the owner is recorded as the actor');
select is(private.upsert_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000a',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000a', 'viewer')->>'error',
  'last_owner', 'the last owner cannot step down');
select is(private.remove_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000a',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000a')->>'error',
  'last_owner', 'the last owner cannot be removed');
select ok((private.remove_mailbox_member_audited('5a1b0000-0000-4000-8000-00000000000a',
  '5a1b0000-0000-4000-8000-0000000000b1', '5a1b0000-0000-4000-8000-00000000000f')->>'removed')::boolean,
  'an owner removes a member');

select * from finish();
rollback;
