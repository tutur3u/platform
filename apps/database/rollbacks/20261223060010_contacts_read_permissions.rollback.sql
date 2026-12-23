-- Reverses apps/database/supabase/migrations/20261223060010_contacts_read_permissions.sql.
-- Restores the previous policies. Use it only if a reader was missed, and fix
-- that reader next.
--
-- It restores the previous policies, drops the helper function, and grants
-- insert, update and delete on both tables to signed-in users. Leave out the
-- last two grants to restore only the policies. Nothing else is granted.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy user_group_attendance_select_permitted on public.user_group_attendance;
create policy "Allow access for workspace users"
on public.user_group_attendance for all to authenticated
using (
  exists (select 1 from public.workspace_users as u where u.id = user_group_attendance.user_id)
  and exists (select 1 from public.workspace_user_groups as g where g.id = user_group_attendance.group_id)
)
with check (
  exists (select 1 from public.workspace_users as u where u.id = user_group_attendance.user_id)
  and exists (select 1 from public.workspace_user_groups as g where g.id = user_group_attendance.group_id)
);

drop policy workspace_users_select_permitted on public.workspace_users;
create policy "Enable all access for workspace members"
on public.workspace_users for all to authenticated
using (public.is_org_member((select auth.uid()), ws_id))
with check (public.is_org_member((select auth.uid()), ws_id));

alter policy "Group roster insert permissions"
on public.workspace_user_groups_users
with check (
  exists (
    select 1 from public.workspace_user_groups as g
    join public.workspace_users as contact on contact.ws_id = g.ws_id
    where g.id = workspace_user_groups_users.group_id
      and contact.id = workspace_user_groups_users.user_id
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

alter policy "Group roster update permissions"
on public.workspace_user_groups_users
with check (
  exists (
    select 1 from public.workspace_user_groups as g
    join public.workspace_users as contact on contact.ws_id = g.ws_id
    where g.id = workspace_user_groups_users.group_id
      and contact.id = workspace_user_groups_users.user_id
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
  and exists (
    select 1 from public.workspace_users as wu
    where wu.id = workspace_user_linked_users.virtual_user_id
      and wu.ws_id = workspace_user_linked_users.ws_id
  )
);

drop function private.contact_in_member_workspace(uuid, uuid);

grant insert, update, delete on table public.workspace_users to authenticated;
grant insert, update, delete on table public.user_group_attendance to authenticated;
commit;
