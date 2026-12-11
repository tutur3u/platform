begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

create function pg_temp.manager_link_id(n integer) returns uuid
language sql immutable as $$
  select ('c2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.manager_link_actor(n integer) returns text
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.manager_link_id(n), 'role', 'authenticated', 'aal', 'aal2'
  )::text, true)
$$;

-- Roll back the probe operation even when a database admits the merge.
create function pg_temp.probe_manager_merge(p_source uuid, p_target uuid, p_ws uuid, p_phased boolean)
returns text language plpgsql as $$
declare
  v_result jsonb;
  v_detail text;
begin
  if p_phased then
    v_result := public.merge_workspace_users_phase4(p_source, p_target, p_ws);
  else
    v_result := public.merge_workspace_users(p_source, p_target, p_ws);
  end if;
  raise exception using errcode = 'Z0001', message = 'Rollback merge probe',
    detail = coalesce(v_result->>'error', 'merge admitted');
exception when sqlstate 'Z0001' then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail;
end;
$$;

insert into auth.users (id, raw_app_meta_data)
select pg_temp.manager_link_id(n), '{}' from generate_series(1, 4) as n;
insert into public.users (id)
select pg_temp.manager_link_id(n) from generate_series(1, 4) as n
on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values (pg_temp.manager_link_id(10), 'Manager link fixture', pg_temp.manager_link_id(1), false);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.manager_link_id(10), pg_temp.manager_link_id(n), 'MEMBER'
from generate_series(1, 4) as n on conflict do nothing;
insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.manager_link_id(11), pg_temp.manager_link_id(10), 'Contact editors'),
  (pg_temp.manager_link_id(12), pg_temp.manager_link_id(10), 'Course managers');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
select pg_temp.manager_link_id(11), pg_temp.manager_link_id(10), permission, true
from unnest(array['update_users', 'delete_users', 'view_users_public_info', 'view_users_private_info',
  'update_user_groups', 'view_user_groups', 'manage_payroll']::public.workspace_role_permission[]) as permission;
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values (pg_temp.manager_link_id(12), pg_temp.manager_link_id(10), 'manage_courses', true);
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.manager_link_id(11), pg_temp.manager_link_id(2)),
  (pg_temp.manager_link_id(11), pg_temp.manager_link_id(3)),
  (pg_temp.manager_link_id(12), pg_temp.manager_link_id(3));
insert into public.workspace_users (id, ws_id, display_name)
select pg_temp.manager_link_id(n), pg_temp.manager_link_id(10), 'Contact ' || n
from generate_series(20, 27) as n;
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
select pg_temp.manager_link_id(10), pg_temp.manager_link_id(n), pg_temp.manager_link_id(n + 19)
from generate_series(1, 4) as n
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.workspace_user_groups (id, ws_id, name)
values (pg_temp.manager_link_id(30), pg_temp.manager_link_id(10), 'Ordinary group');
insert into public.workspace_user_groups_users (group_id, user_id, role)
select pg_temp.manager_link_id(30), pg_temp.manager_link_id(n), 'TEACHER' from generate_series(24, 26) as n;

-- The ordinary merge writers must refuse a link transfer onto a teacher.
set local role authenticated;
select pg_temp.manager_link_actor(2);
select is(pg_temp.probe_manager_merge(pg_temp.manager_link_id(21), pg_temp.manager_link_id(24),
  pg_temp.manager_link_id(10), false), 'Permission denied: manage_courses required',
  'atomic merge refuses to move the editor account onto a manager contact');
select is(pg_temp.probe_manager_merge(pg_temp.manager_link_id(20), pg_temp.manager_link_id(24),
  pg_temp.manager_link_id(10), false), 'Permission denied: manage_courses required',
  'atomic merge refuses to move the workspace owner account onto a manager contact');
select throws_ok($$select pg_temp.probe_manager_merge(pg_temp.manager_link_id(21), pg_temp.manager_link_id(24),
  pg_temp.manager_link_id(10), true)$$, '42501', 'Permission denied: manage_courses required',
  'phased merge refuses to transfer a link onto a manager contact');
reset role;
select is((select virtual_user_id from public.workspace_user_linked_users
  where ws_id = pg_temp.manager_link_id(10) and platform_user_id = pg_temp.manager_link_id(2)),
  pg_temp.manager_link_id(21), 'refused merges leave the editor account link untouched');

-- The prior contact is ordinary at unlink time. A manager membership is then
-- present before the invite and confirmation steps, including on base replay.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(private.unlink_contact_account_link(pg_temp.manager_link_id(10), pg_temp.manager_link_id(21),
  pg_temp.manager_link_id(2), pg_temp.manager_link_id(2)), 'unlinked',
  'an account can unlink its ordinary contact');
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.manager_link_id(30), pg_temp.manager_link_id(21), 'TEACHER');
select is(private.invite_contact_account_link(pg_temp.manager_link_id(10), pg_temp.manager_link_id(21),
  pg_temp.manager_link_id(2), pg_temp.manager_link_id(2)), null::uuid,
  'relink invitation refuses an editor appointing their own account');
-- Exercise confirmation separately with an invitation from before enforcement.
insert into private.contact_account_link_invitations (id, ws_id, contact_id, account_id, invited_by)
values (pg_temp.manager_link_id(31), pg_temp.manager_link_id(10), pg_temp.manager_link_id(21),
  pg_temp.manager_link_id(2), pg_temp.manager_link_id(2));
select is(private.confirm_contact_account_link(pg_temp.manager_link_id(10), pg_temp.manager_link_id(21),
  pg_temp.manager_link_id(31), pg_temp.manager_link_id(2)), 'ineligible',
  'relink confirmation rechecks an existing self-invitation');
select is((select count(*) from public.workspace_user_linked_users
  where ws_id = pg_temp.manager_link_id(10) and platform_user_id = pg_temp.manager_link_id(2)),
  0::bigint, 'the denied invitation and confirmation leave the editor unlinked');

select throws_ok($$insert into public.workspace_user_linked_users (ws_id, virtual_user_id, platform_user_id)
  values (pg_temp.manager_link_id(10), pg_temp.manager_link_id(24), pg_temp.manager_link_id(2))$$,
  '42501', 'user_group_manager_protected_principal', 'the database denies an unattributed link to a manager');

-- A privileged, attributed link move records the before-and-after link.
set local role authenticated;
select pg_temp.manager_link_actor(3);
select is(public.merge_workspace_users_phase4(pg_temp.manager_link_id(22), pg_temp.manager_link_id(25),
  pg_temp.manager_link_id(10))->>'link_transferred', 'true',
  'course authority can transfer an account link onto a manager contact');
reset role;
select results_eq($$select auth_uid, old_record->>'virtual_user_id', record->>'virtual_user_id'
  from audit.record_version where table_schema = 'public' and table_name = 'workspace_user_linked_users'
    and (record->>'ws_id')::uuid = pg_temp.manager_link_id(10) and op = 'UPDATE'
  order by id$$,
  $$values (pg_temp.manager_link_id(3), pg_temp.manager_link_id(22)::text, pg_temp.manager_link_id(25)::text)$$,
  'the manager link move audits the verified actor and both contact IDs');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$select private.admin_move_group_manager_to_linked_contact(pg_temp.manager_link_id(10),
  pg_temp.manager_link_id(30), pg_temp.manager_link_id(26), pg_temp.manager_link_id(4), pg_temp.manager_link_id(2))$$,
  '42501', 'manager consolidation requires manage_courses and update_users', 'manual manager consolidation requires course authority');
select is(private.admin_move_group_manager_to_linked_contact(pg_temp.manager_link_id(10),
  pg_temp.manager_link_id(30), pg_temp.manager_link_id(26), pg_temp.manager_link_id(4), pg_temp.manager_link_id(3)),
  pg_temp.manager_link_id(23), 'manual manager consolidation moves the role onto the linked contact');
select results_eq($$select auth_uid, coalesce(record->>'user_id', old_record->>'user_id'),
  old_record->>'role', record->>'role'
  from audit.record_version where table_name = 'workspace_user_groups_users'
    and auth_uid = pg_temp.manager_link_id(3)
    and (coalesce(record->>'group_id', old_record->>'group_id'))::uuid = pg_temp.manager_link_id(30)
  order by id$$,
  $$values (pg_temp.manager_link_id(3), pg_temp.manager_link_id(23)::text, null::text, 'TEACHER'::text),
           (pg_temp.manager_link_id(3), pg_temp.manager_link_id(26)::text, 'TEACHER', null)$$,
  'manual consolidation audits both membership changes with their actor');
select throws_ok($$select private.unlink_contact_account_link(pg_temp.manager_link_id(10),
  pg_temp.manager_link_id(23), pg_temp.manager_link_id(4), pg_temp.manager_link_id(4))$$,
  '42501', 'user_group_manager_protected_principal', 'unprivileged self-unlink cannot drop an existing manager status');

-- Exercise the database's normal cascade in a subtransaction so the same
-- workspace can also test the link-first order.
create function pg_temp.probe_workspace_cascade(p_ws_id uuid)
returns uuid language plpgsql as $$
declare
  v_removed uuid;
  v_detail text;
begin
  delete from public.workspaces where id = p_ws_id returning id into v_removed;
  raise exception using errcode = 'Z0001', message = 'Rollback workspace cascade probe',
    detail = coalesce(v_removed::text, '');
exception when sqlstate 'Z0001' then
  get stacked diagnostics v_detail = pg_exception_detail;
  return nullif(v_detail, '')::uuid;
end;
$$;

select set_config('audit.override_auth_uid', '', true);
set local role service_role;
select is(
  pg_temp.probe_workspace_cascade(pg_temp.manager_link_id(10)),
  pg_temp.manager_link_id(10),
  'hard workspace deletion succeeds without an audit actor for a linked manager'
);
reset role;

-- This trigger sorts before PostgreSQL's RI_ConstraintTrigger handlers and
-- performs the linked-users FK action while manager memberships still exist.
create function pg_temp.cascade_manager_links_first()
returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from public.workspace_user_linked_users as link
    join public.workspace_user_groups_users as membership
      on membership.user_id = link.virtual_user_id and membership.role = 'TEACHER'
    join public.workspace_user_groups as grp
      on grp.id = membership.group_id and grp.ws_id = link.ws_id
    where link.ws_id = old.id
  ) then
    raise exception 'link-first probe must run before manager memberships cascade';
  end if;
  delete from public.workspace_user_linked_users where ws_id = old.id;
  return old;
end;
$$;
create trigger "A_iri459_cascade_manager_links_first"
after delete on public.workspaces
for each row execute function pg_temp.cascade_manager_links_first();

set local role service_role;
select lives_ok(
  $$delete from public.workspaces where id = pg_temp.manager_link_id(10)$$,
  'hard workspace deletion succeeds when manager links cascade first'
);
reset role;
select results_eq(
  $$select
      (select count(*) from public.workspaces where id = pg_temp.manager_link_id(10)),
      (select count(*) from public.workspace_user_linked_users where ws_id = pg_temp.manager_link_id(10))$$,
  $$values (0::bigint, 0::bigint)$$,
  'link-first cascade removes the workspace and its manager account links'
);

select * from finish();
rollback;
