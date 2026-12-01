-- Restore ordinary Contacts student-roster management for update_user_groups
-- while keeping manage_courses mandatory for teacher/manager assignments and
-- any published or LMS course group (matching admin_sync_guest_group_memberships).
-- Also prevent update_user_groups callers from deleting or reparenting
-- workspace_course_modules rows to strip course protection from a draft course.
-- Trigger inventory addendum (has_workspace_permission caller added here; it
-- evaluates auth.uid() for end-user requests):
--   public.protect_workspace_course_module_group_transfer()
set local lock_timeout = '2s';
set local statement_timeout = '10s';

-- Protect draft courses with modules from having their modules deleted or moved
-- out of the group by update_user_groups-only callers via direct PostgREST writes.
drop policy if exists workspace_course_modules_write_group_managers
on public.workspace_course_modules;
drop policy if exists workspace_course_modules_insert_group_managers
on public.workspace_course_modules;
drop policy if exists workspace_course_modules_update_group_managers
on public.workspace_course_modules;
drop policy if exists workspace_course_modules_delete_course_managers
on public.workspace_course_modules;

create policy workspace_course_modules_insert_group_managers
on public.workspace_course_modules for insert to authenticated
with check (
  exists (
    select 1
    from public.workspace_user_groups as grp
    where grp.id = workspace_course_modules.group_id
      and public.has_workspace_permission(grp.ws_id, (select auth.uid()), 'update_user_groups')
  )
);

create policy workspace_course_modules_update_group_managers
on public.workspace_course_modules for update to authenticated
using (
  exists (
    select 1
    from public.workspace_user_groups as grp
    where grp.id = workspace_course_modules.group_id
      and public.has_workspace_permission(grp.ws_id, (select auth.uid()), 'update_user_groups')
  )
)
with check (
  exists (
    select 1
    from public.workspace_user_groups as grp
    where grp.id = workspace_course_modules.group_id
      and public.has_workspace_permission(grp.ws_id, (select auth.uid()), 'update_user_groups')
  )
);

create policy workspace_course_modules_delete_course_managers
on public.workspace_course_modules for delete to authenticated
using (
  exists (
    select 1
    from public.workspace_user_groups as grp
    where grp.id = workspace_course_modules.group_id
      and public.has_workspace_permission(grp.ws_id, (select auth.uid()), 'manage_courses')
  )
);

-- tuturuuu: no-grant (trigger)
create or replace function public.protect_workspace_course_module_group_transfer()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role text;
  v_ws_id uuid;
begin
  if new.group_id is not distinct from old.group_id then
    return new;
  end if;

  v_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  if not (
    v_role in ('anon', 'authenticated')
    or (v_role is distinct from 'service_role' and (select auth.uid()) is not null)
  ) then
    return new;
  end if;

  select grp.ws_id
  into v_ws_id
  from public.workspace_user_groups as grp
  where grp.id = old.group_id;

  if v_ws_id is null
    or public.has_workspace_permission(v_ws_id, (select auth.uid()), 'manage_courses') is distinct from true
  then
    raise exception 'moving course modules requires manage_courses' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.protect_workspace_course_module_group_transfer()
from public, anon, authenticated, service_role;

drop trigger if exists trg_protect_workspace_course_module_group_transfer
on public.workspace_course_modules;
drop trigger if exists trg_check_workspace_course_module_group_transfer
on public.workspace_course_modules;
create trigger trg_check_workspace_course_module_group_transfer
before update of group_id
on public.workspace_course_modules
for each row
execute function public.protect_workspace_course_module_group_transfer();

-- Group membership RLS: allow update_user_groups for STUDENT add/remove on
-- ordinary unpublished Contacts groups with no course modules or course tests;
-- keep manage_courses required for TEACHER/manager changes and LMS courses.
drop policy if exists "Course managers insert group memberships"
on public.workspace_user_groups_users;
drop policy if exists "Course managers update group memberships"
on public.workspace_user_groups_users;
drop policy if exists "Course managers delete group memberships"
on public.workspace_user_groups_users;
drop policy if exists "Group roster insert permissions"
on public.workspace_user_groups_users;
drop policy if exists "Group roster update permissions"
on public.workspace_user_groups_users;
drop policy if exists "Group roster delete permissions"
on public.workspace_user_groups_users;

create policy "Group roster insert permissions"
on public.workspace_user_groups_users for insert to authenticated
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

create policy "Group roster update permissions"
on public.workspace_user_groups_users for update to authenticated
using (
  exists (
    select 1 from public.workspace_user_groups as g
    where g.id = workspace_user_groups_users.group_id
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
)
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

create policy "Group roster delete permissions"
on public.workspace_user_groups_users for delete to authenticated
using (
  exists (
    select 1 from public.workspace_user_groups as g
    where g.id = workspace_user_groups_users.group_id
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

create or replace function "private"."admin_upsert_workspace_user_group_members_with_audit_actor"(
  p_ws_id uuid,
  p_group_id uuid,
  p_user_ids uuid[],
  p_role text default 'STUDENT',
  p_actor_auth_uid uuid default null
)
returns setof "public"."workspace_user_groups_users"
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  invalid_count integer;
  v_can_manage_courses boolean;
  v_can_update_user_groups boolean;
  v_effective_role text;
  v_is_course_published boolean;
  v_requested_count integer;
  v_returned_count integer;
  v_non_student_exists boolean;
begin
  if p_actor_auth_uid is null
    or not public.is_org_member(p_actor_auth_uid, p_ws_id)
  then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;

  v_can_manage_courses :=
    public.has_workspace_permission(p_ws_id, p_actor_auth_uid, 'manage_courses') is true;
  v_can_update_user_groups :=
    public.has_workspace_permission(p_ws_id, p_actor_auth_uid, 'update_user_groups') is true;
  v_effective_role := coalesce(nullif(btrim(p_role), ''), 'STUDENT');

  if not v_can_manage_courses and not v_can_update_user_groups then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;

  if not v_can_manage_courses and v_effective_role <> 'STUDENT' then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;

  select workspace_group.is_course_published
  into v_is_course_published
  from public.workspace_user_groups as workspace_group
  where workspace_group.id = p_group_id
    and workspace_group.ws_id = p_ws_id
  for update;
  if not found then
    raise exception 'user_group_not_found' using errcode = '42501';
  end if;

  if not v_can_manage_courses and (
    v_is_course_published is distinct from false
    or exists (
      select 1
      from public.workspace_course_modules as lesson
      where lesson.group_id = p_group_id
    )
    or exists (
      select 1
      from public.course_tests as assessment
      where assessment.course_id = p_group_id
    )
  ) then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;

  select count(*)
  into invalid_count
  from unnest(coalesce(p_user_ids, array[]::uuid[])) as requested_user(user_id)
  left join "public"."workspace_users" workspace_user
    on workspace_user."id" = requested_user.user_id
   and workspace_user."ws_id" = p_ws_id
  where workspace_user."id" is null;

  if invalid_count > 0 then
    raise exception 'user_group_member_workspace_mismatch' using errcode = '42501';
  end if;

  select count(distinct requested_user.user_id)::integer
  into v_requested_count
  from unnest(coalesce(p_user_ids, array[]::uuid[])) as requested_user(user_id);

  if not v_can_manage_courses then
    -- Lock every matching existing membership row unconditionally to serialize
    -- against concurrent direct-RLS promotions to TEACHER.
    perform 1
    from public.workspace_user_groups_users as existing
    where existing.group_id = p_group_id
      and existing.user_id = any(coalesce(p_user_ids, array[]::uuid[]))
    for update;

    select exists (
      select 1
      from public.workspace_user_groups_users as existing
      where existing.group_id = p_group_id
        and existing.user_id = any(coalesce(p_user_ids, array[]::uuid[]))
        and existing.role is not null
        and existing.role <> 'STUDENT'
    )
    into v_non_student_exists;

    if v_non_student_exists then
      raise exception 'course membership requires manage_courses' using errcode = '42501';
    end if;
  end if;

  perform set_config('audit.override_auth_uid', coalesce(p_actor_auth_uid::text, ''), true);

  return query
  with upserted as (
    insert into "public"."workspace_user_groups_users" (
      "group_id",
      "user_id",
      "role"
    )
    select distinct
      p_group_id,
      requested_user.user_id,
      v_effective_role
    from unnest(coalesce(p_user_ids, array[]::uuid[])) as requested_user(user_id)
    on conflict ("group_id", "user_id")
    do update set "role" = excluded."role"
    where v_can_manage_courses
      or "public"."workspace_user_groups_users"."role" is null
      or "public"."workspace_user_groups_users"."role" = 'STUDENT'
    returning *
  )
  select * from upserted;

  get diagnostics v_returned_count = row_count;
  if not v_can_manage_courses and v_returned_count < v_requested_count then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;
end;
$function$;

revoke all on function private.admin_upsert_workspace_user_group_members_with_audit_actor(uuid, uuid, uuid[], text, uuid)
from public, anon, authenticated;
grant execute on function private.admin_upsert_workspace_user_group_members_with_audit_actor(uuid, uuid, uuid[], text, uuid)
to service_role;

create or replace function "private"."admin_delete_workspace_user_group_member_with_audit_actor"(
  p_ws_id uuid,
  p_group_id uuid,
  p_user_id uuid,
  p_actor_auth_uid uuid default null
)
returns "public"."workspace_user_groups_users"
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  deleted_row "public"."workspace_user_groups_users";
  v_can_manage_courses boolean;
  v_can_update_user_groups boolean;
  v_is_course_published boolean;
  v_existing_role text;
begin
  if p_actor_auth_uid is null
    or not public.is_org_member(p_actor_auth_uid, p_ws_id)
  then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;

  v_can_manage_courses :=
    public.has_workspace_permission(p_ws_id, p_actor_auth_uid, 'manage_courses') is true;
  v_can_update_user_groups :=
    public.has_workspace_permission(p_ws_id, p_actor_auth_uid, 'update_user_groups') is true;

  if not v_can_manage_courses and not v_can_update_user_groups then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;

  select workspace_group.is_course_published
  into v_is_course_published
  from public.workspace_user_groups as workspace_group
  where workspace_group.id = p_group_id
    and workspace_group.ws_id = p_ws_id
  for update;
  if not found then
    raise exception 'user_group_not_found' using errcode = '42501';
  end if;

  if not v_can_manage_courses and (
    v_is_course_published is distinct from false
    or exists (
      select 1
      from public.workspace_course_modules as lesson
      where lesson.group_id = p_group_id
    )
    or exists (
      select 1
      from public.course_tests as assessment
      where assessment.course_id = p_group_id
    )
  ) then
    raise exception 'course membership requires manage_courses' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from "public"."workspace_users" workspace_user
    where workspace_user."id" = p_user_id
      and workspace_user."ws_id" = p_ws_id
  ) then
    raise exception 'user_group_member_workspace_mismatch' using errcode = '42501';
  end if;

  if not v_can_manage_courses then
    select existing.role
    into v_existing_role
    from public.workspace_user_groups_users as existing
    where existing.group_id = p_group_id
      and existing.user_id = p_user_id
    for update;

    if found
      and v_existing_role is not null
      and v_existing_role <> 'STUDENT'
    then
      raise exception 'course membership requires manage_courses' using errcode = '42501';
    end if;
  end if;

  perform set_config('audit.override_auth_uid', coalesce(p_actor_auth_uid::text, ''), true);

  delete from "public"."workspace_user_groups_users"
  where "group_id" = p_group_id
    and "user_id" = p_user_id
  returning * into deleted_row;

  return deleted_row;
end;
$function$;

revoke all on function private.admin_delete_workspace_user_group_member_with_audit_actor(uuid, uuid, uuid, uuid)
from public, anon, authenticated;
grant execute on function private.admin_delete_workspace_user_group_member_with_audit_actor(uuid, uuid, uuid, uuid)
to service_role;
