-- Delegate manager changes on ordinary Contacts groups through the existing
-- audited service-role RPCs. Direct roster RLS and course gates stay intact.
set local lock_timeout = '2s';
set local statement_timeout = '10s';

-- tuturuuu: no-grant (internal)
create function private.is_protected_group_manager_account(
  p_ws_id uuid, p_actor_id uuid, p_account_id uuid
) returns boolean
language sql stable set search_path = pg_catalog, pg_temp
as $$
  select coalesce(p_account_id = p_actor_id, false)
    or exists (
      select 1 from public.workspaces
      where id in (p_ws_id, '00000000-0000-0000-0000-000000000000')
        and creator_id = p_account_id
    )
    or exists (
      select 1 from public.workspace_members
      where ws_id = '00000000-0000-0000-0000-000000000000'
        and user_id = p_account_id
    );
$$;
revoke all on function private.is_protected_group_manager_account(uuid, uuid, uuid)
from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.group_manager_scope_exceeds_actor(
  p_ws_id uuid, p_actor_id uuid, p_account_id uuid
) returns boolean
language sql stable set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from unnest(array[
      'approve_posts',
      'approve_reports',
      'check_user_attendance',
      'create_user_groups_posts',
      'create_user_groups_reports',
      'create_user_groups_scores',
      'delete_user_groups',
      'delete_user_groups_posts',
      'delete_user_groups_reports',
      'delete_user_groups_scores',
      'manage_user_report_automation',
      'manage_users',
      'send_user_group_post_emails',
      'send_user_group_report_emails',
      'update_user_attendance',
      'update_user_groups',
      'update_user_groups_posts',
      'update_user_groups_reports',
      'update_user_groups_scores',
      'view_invoices',
      'view_user_groups',
      'view_user_groups_posts',
      'view_user_groups_reports',
      'view_user_groups_scores',
      'view_users_private_info',
      'view_users_public_info'
    ]::text[]) as scope(permission)
    where public.has_workspace_permission(p_ws_id, p_account_id, scope.permission) is true
      and public.has_workspace_permission(p_ws_id, p_actor_id, scope.permission) is distinct from true
  );
$$;
revoke all on function private.group_manager_scope_exceeds_actor(uuid, uuid, uuid)
from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.assert_contacts_group_manager_targets(
  p_ws_id uuid,
  p_group_id uuid,
  p_user_ids uuid[],
  p_actor_auth_uid uuid,
  p_grant boolean
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_root_ws constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if p_ws_id = v_root_ws or (
    public.has_workspace_permission(p_ws_id, p_actor_auth_uid, 'view_user_groups') is distinct from true
    and not exists (
      select 1
      from public.workspace_user_linked_users as link
      join public.workspace_users as actor_contact
        on actor_contact.id = link.virtual_user_id and actor_contact.ws_id = p_ws_id
      join public.workspace_user_groups_users as manager
        on manager.user_id = actor_contact.id
       and manager.group_id = p_group_id
       and manager.role = 'TEACHER'
      where link.ws_id = p_ws_id and link.platform_user_id = p_actor_auth_uid
    )
  ) then
    raise exception 'user_group_manager_scope_required' using errcode = '42501';
  end if;

  -- Account link invitation, confirmation and unlink writers lock the contact
  -- first. Take the same lock before checking current and pending account links.
  perform 1
  from public.workspace_users as target
  where target.ws_id = p_ws_id and target.id = any(p_user_ids)
  order by target.id
  for update;

  if exists (
    select 1
    from unnest(p_user_ids) as requested(id)
    left join public.workspace_users as target
      on target.id = requested.id and target.ws_id = p_ws_id
    where target.id is null
  ) then
    raise exception 'user_group_member_workspace_mismatch' using errcode = '42501';
  end if;

  if exists (
    select 1
    from unnest(p_user_ids) as requested(id)
    where private.is_protected_group_manager_account(p_ws_id, p_actor_auth_uid, requested.id)
      or exists (
        select 1 from public.workspace_user_linked_users as link
        where link.ws_id = p_ws_id and link.virtual_user_id = requested.id
          and private.is_protected_group_manager_account(p_ws_id, p_actor_auth_uid, link.platform_user_id)
      )
      or exists (
        select 1 from private.contact_account_link_invitations as invitation
        where invitation.ws_id = p_ws_id and invitation.contact_id = requested.id
          and invitation.consumed_at is null and invitation.expires_at > statement_timestamp()
          and private.is_protected_group_manager_account(p_ws_id, p_actor_auth_uid, invitation.account_id)
      )
  ) then
    raise exception 'user_group_manager_protected_principal' using errcode = '42501';
  end if;

  if p_grant then
    if exists (
      select 1
      from (
        select link.platform_user_id as account_id
        from public.workspace_user_linked_users as link
        where link.ws_id = p_ws_id and link.virtual_user_id = any(p_user_ids)
        union
        select invitation.account_id
        from private.contact_account_link_invitations as invitation
        where invitation.ws_id = p_ws_id and invitation.contact_id = any(p_user_ids)
          and invitation.consumed_at is null and invitation.expires_at > statement_timestamp()
      ) as target
      where private.group_manager_scope_exceeds_actor(p_ws_id, p_actor_auth_uid, target.account_id)
    ) then
      raise exception 'user_group_manager_scope_exceeds_actor' using errcode = '42501';
    end if;

    if public.has_workspace_permission(p_ws_id, p_actor_auth_uid, 'manage_payroll') is distinct from true
      and exists (
        select 1 from unnest(p_user_ids) as requested(id)
        where not exists (
          select 1 from public.workspace_user_groups_users as assignment
          join public.workspace_user_groups as grp on grp.id = assignment.group_id
          where grp.ws_id = p_ws_id and assignment.user_id = requested.id
            and assignment.role = 'TEACHER'
        )
      )
    then
      raise exception 'user_group_manager_scope_exceeds_actor'
        using errcode = '42501', detail = 'manager_credit_requires_payroll';
    end if;
  end if;
end;
$function$;

revoke all on function private.assert_contacts_group_manager_targets(uuid, uuid, uuid[], uuid, boolean)
from public, anon, authenticated, service_role;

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
  v_manager_targets uuid[] := array[]::uuid[];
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

  if not v_can_manage_courses and v_effective_role not in ('STUDENT', 'TEACHER') then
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
    -- Lock contacts before memberships, in the same order as account-link writers.
    perform 1 from public.workspace_users
    where ws_id = p_ws_id and id = any(p_user_ids)
    order by id
    for update;

    -- Lock every matching existing membership row unconditionally to serialize
    -- against concurrent direct-RLS promotions to TEACHER.
    perform 1
    from public.workspace_user_groups_users as existing
    where existing.group_id = p_group_id
      and existing.user_id = any(coalesce(p_user_ids, array[]::uuid[]))
    for update;

    if v_effective_role = 'TEACHER' then
      v_manager_targets := p_user_ids;
    else
      select coalesce(array_agg(existing.user_id), array[]::uuid[])
      into v_manager_targets
      from public.workspace_user_groups_users as existing
      where existing.group_id = p_group_id
        and existing.user_id = any(p_user_ids)
        and existing.role = 'TEACHER';
    end if;

    if cardinality(v_manager_targets) > 0 then
      perform private.assert_contacts_group_manager_targets(
        p_ws_id, p_group_id, v_manager_targets, p_actor_auth_uid, v_effective_role = 'TEACHER'
      );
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
      or (
        "public"."workspace_user_groups_users"."role" = 'TEACHER'
        and excluded."user_id" = any(v_manager_targets)
      )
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
-- tuturuuu: reviewed(function-grant): private.admin_upsert_workspace_user_group_members_with_audit_actor(uuid,uuid,uuid[],text,uuid) review=service-role-audited-contacts-roster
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
    perform 1 from public.workspace_users
    where ws_id = p_ws_id and id = p_user_id
    for update;

    select existing.role
    into v_existing_role
    from public.workspace_user_groups_users as existing
    where existing.group_id = p_group_id
      and existing.user_id = p_user_id
    for update;

    if v_existing_role = 'TEACHER' then
      perform private.assert_contacts_group_manager_targets(
        p_ws_id, p_group_id, array[p_user_id], p_actor_auth_uid, false
      );
    elsif v_existing_role is not null
      and v_existing_role <> 'STUDENT'
    then
      raise exception 'course membership requires manage_courses' using errcode = '42501';
    end if;
  end if;

  perform set_config('audit.override_auth_uid', coalesce(p_actor_auth_uid::text, ''), true);

  delete from "public"."workspace_user_groups_users"
  where "group_id" = p_group_id
    and "user_id" = p_user_id
    -- A direct RLS writer may have inserted a teacher after the row lookup.
    and (v_can_manage_courses or "role" is not distinct from v_existing_role)
  returning * into deleted_row;

  return deleted_row;
end;
$function$;

revoke all on function private.admin_delete_workspace_user_group_member_with_audit_actor(uuid, uuid, uuid, uuid)
from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.admin_delete_workspace_user_group_member_with_audit_actor(uuid,uuid,uuid,uuid) review=service-role-audited-contacts-roster
grant execute on function private.admin_delete_workspace_user_group_member_with_audit_actor(uuid, uuid, uuid, uuid)
to service_role;
