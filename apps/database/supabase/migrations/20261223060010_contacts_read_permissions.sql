-- Direct reads of contacts (public.workspace_users) need the same contact
-- permissions as the API, and only the server writes contacts.
--
-- Deploy the application first. Its server code reads contacts with the
-- service role after its own permission checks and works before and after this
-- migration. No mobile or browser client reads or writes this table directly.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Policies on other tables only need to know that a contact belongs to a
-- workspace. This answers that without showing the contact, and only to
-- members of that workspace.
create or replace function private.contact_in_member_workspace(
  p_contact_id uuid,
  p_ws_id uuid
)
returns boolean
language sql stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select public.is_org_member((select auth.uid()), p_ws_id)
    and exists (
      select 1 from public.workspace_users
      where id = p_contact_id and ws_id = p_ws_id
    )
$$;

revoke all on function private.contact_in_member_workspace(uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.contact_in_member_workspace(uuid,uuid) review=contact-policy-caller
grant execute on function private.contact_in_member_workspace(uuid, uuid)
  to authenticated;

-- These policies only confirm that the contact belongs to the workspace, so
-- account links and class rosters keep the same rows.
alter policy "Allow select for workspace users"
on public.workspace_user_linked_users
using (
  (
    platform_user_id = (select auth.uid())
    or exists (
      select 1 from public.workspace_members as wm
      where wm.user_id = workspace_user_linked_users.platform_user_id
        and wm.ws_id = workspace_user_linked_users.ws_id
    )
  )
  and private.contact_in_member_workspace(virtual_user_id, ws_id)
);

alter policy "Group roster insert permissions"
on public.workspace_user_groups_users
with check (
  exists (
    select 1 from public.workspace_user_groups as g
    where g.id = workspace_user_groups_users.group_id
      and private.contact_in_member_workspace(
        workspace_user_groups_users.user_id, g.ws_id
      )
      and (
        public.has_workspace_permission(g.ws_id, (select auth.uid()), 'manage_courses')
        or (
          public.has_workspace_permission(g.ws_id, (select auth.uid()), 'update_user_groups')
          and (
            workspace_user_groups_users.role is null
            or workspace_user_groups_users.role = 'STUDENT'
          )
          and g.is_course_published is false
          and not exists (
            select 1 from public.workspace_course_modules as lesson
            where lesson.group_id = g.id
          )
          and not exists (
            select 1 from public.course_tests as assessment
            where assessment.course_id = g.id
          )
        )
      )
  )
);

-- The USING clause does not read contacts and stays as it is.
alter policy "Group roster update permissions"
on public.workspace_user_groups_users
with check (
  exists (
    select 1 from public.workspace_user_groups as g
    where g.id = workspace_user_groups_users.group_id
      and private.contact_in_member_workspace(
        workspace_user_groups_users.user_id, g.ws_id
      )
      and (
        public.has_workspace_permission(g.ws_id, (select auth.uid()), 'manage_courses')
        or (
          public.has_workspace_permission(g.ws_id, (select auth.uid()), 'update_user_groups')
          and (
            workspace_user_groups_users.role is null
            or workspace_user_groups_users.role = 'STUDENT'
          )
          and g.is_course_published is false
          and not exists (
            select 1 from public.workspace_course_modules as lesson
            where lesson.group_id = g.id
          )
          and not exists (
            select 1 from public.course_tests as assessment
            where assessment.course_id = g.id
          )
        )
      )
  )
);

drop policy "Enable all access for workspace members"
on public.workspace_users;

-- One row holds the fields of both contact permissions, and a policy cannot
-- hide columns, so a direct read needs both. People still read their own.
create policy workspace_users_select_permitted
on public.workspace_users for select to authenticated
using (
  public.is_org_member((select auth.uid()), ws_id)
  and (
    (
      public.has_workspace_permission(ws_id, (select auth.uid()), 'view_users_public_info')
      and public.has_workspace_permission(ws_id, (select auth.uid()), 'view_users_private_info')
    )
    or exists (
      select 1 from public.workspace_user_linked_users as own_link
      where own_link.virtual_user_id = workspace_users.id
        and own_link.ws_id = workspace_users.ws_id
        and own_link.platform_user_id = (select auth.uid())
    )
  )
);

revoke insert, update, delete, truncate on table public.workspace_users
  from anon, authenticated;

-- Direct reads of attendance need check_user_attendance, as in the API.
drop policy "Allow access for workspace users"
on public.user_group_attendance;

create policy user_group_attendance_select_permitted
on public.user_group_attendance for select to authenticated
using (
  exists (
    select 1 from public.workspace_user_groups as g
    where g.id = user_group_attendance.group_id
      and private.contact_in_member_workspace(
        user_group_attendance.user_id, g.ws_id
      )
      and public.has_workspace_permission(g.ws_id, (select auth.uid()), 'check_user_attendance')
  )
);

revoke insert, update, delete, truncate on table public.user_group_attendance
  from anon, authenticated;

-- Stop, and undo everything above, unless the tables have exactly these policies
-- and client roles have no write access to contacts or attendance.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  with expected (relation, policy, mode, command, roles) as (values
    ('workspace_users', 'workspace_users_select_permitted', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('workspace_users', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('user_group_attendance', 'user_group_attendance_select_permitted', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('user_group_attendance', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('workspace_user_linked_users', 'Allow select for workspace users', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('workspace_user_linked_users', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('workspace_user_groups_users', 'Group roster delete permissions', 'PERMISSIVE', 'DELETE', '{authenticated}'),
    ('workspace_user_groups_users', 'Group roster insert permissions', 'PERMISSIVE', 'INSERT', '{authenticated}'),
    ('workspace_user_groups_users', 'Group roster update permissions', 'PERMISSIVE', 'UPDATE', '{authenticated}'),
    ('workspace_user_groups_users', 'workspace_user_groups_users_select_members', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('workspace_user_groups_users', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}')
  ), actual as (
    select tablename::text, policyname::text, permissive, cmd, roles::text
    from pg_catalog.pg_policies
    where schemaname = 'public' and tablename in (select relation from expected)
  ), differences as (
    select 'missing' as state, missing.*
    from (table expected except table actual) as missing
    union all
    select 'unexpected', unexpected.*
    from (table actual except table expected) as unexpected
  )
  select string_agg(format('%s %s on %s (%s %s to %s)',
    state, policy, relation, mode, command, roles), '; ') into problem
  from differences;
  if problem is not null then
    raise exception 'policies differ: %', problem;
  end if;

  select string_agg(c.relname, ', ') into problem
  from pg_catalog.pg_class as c
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('workspace_users', 'user_group_attendance', 'workspace_user_linked_users', 'workspace_user_groups_users')
    and not c.relrowsecurity;
  if problem is not null then
    raise exception 'row security is off: %', problem;
  end if;

  select string_agg(format('%s %s %s', role_name, privilege, relation), '; ') into problem
  from unnest(array['anon', 'authenticated']) as role_name,
    unnest(array['public.workspace_users',
      'public.user_group_attendance']) as relation,
    unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
  where has_table_privilege(role_name, relation, privilege)
    or case when privilege in ('INSERT', 'UPDATE')
      then has_any_column_privilege(role_name, relation, privilege) else false end;
  if problem is not null then
    raise exception 'unexpected access: %', problem;
  end if;
end
$$;

commit;
