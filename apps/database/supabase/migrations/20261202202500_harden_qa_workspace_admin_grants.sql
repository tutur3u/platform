begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- tuturuuu: no-grant (internal)
create function private.has_active_qa_workspace_admin_grant(p_ws_id uuid, p_user_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from private.qa_workspace_admin_grants g
    where g.ws_id = p_ws_id and g.user_id = p_user_id
      and g.revoked_at is null and g.expires_at > statement_timestamp()
  )
$$;
revoke all on function private.has_active_qa_workspace_admin_grant(uuid, uuid)
  from public, anon, authenticated, service_role;

-- Request-scoped writes retain their JWT actor even inside a definer. Web
-- service-client writes check manage_workspace_roles before using that client.
-- tuturuuu: no-grant (trigger)
create function private.guard_qa_workspace_admin_role_write()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_old_ws uuid;
  v_new_ws uuid;
begin
  if v_actor is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'workspace_role_members' then
    if tg_op <> 'INSERT' then
      select ws_id into v_old_ws from public.workspace_roles where id = old.role_id;
    end if;
    if tg_op = 'DELETE' and not exists (
      select 1 from public.workspace_members m
      where m.ws_id = v_old_ws and m.user_id = old.user_id
    ) then
      return old;
    end if;
    if tg_op <> 'DELETE' then
      select ws_id into v_new_ws from public.workspace_roles where id = new.role_id;
    end if;
  else
    if tg_op <> 'INSERT' then v_old_ws := old.ws_id; end if;
    if tg_op <> 'DELETE' then v_new_ws := new.ws_id; end if;
  end if;

  -- Parent deletion removes privileges and has its own authorization.
  if tg_op = 'DELETE' and not exists (
    select 1 from public.workspaces where id = v_old_ws
  ) then
    return old;
  end if;

  if private.has_active_qa_workspace_admin_grant(v_old_ws, v_actor)
    or private.has_active_qa_workspace_admin_grant(v_new_ws, v_actor)
  then
    raise exception 'Temporary QA workspace admins cannot directly change workspace roles'
      using errcode = '42501';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function private.guard_qa_workspace_admin_role_write()
  from public, anon, authenticated, service_role;

create trigger guard_qa_workspace_admin_role_write
  before insert or update or delete on public.workspace_roles
  for each row execute function private.guard_qa_workspace_admin_role_write();
create trigger guard_qa_workspace_admin_role_write
  before insert or update or delete on public.workspace_role_permissions
  for each row execute function private.guard_qa_workspace_admin_role_write();
create trigger guard_qa_workspace_admin_role_write
  before insert or update or delete on public.workspace_role_members
  for each row execute function private.guard_qa_workspace_admin_role_write();
create trigger guard_qa_workspace_admin_role_write
  before insert or update or delete on public.workspace_default_permissions
  for each row execute function private.guard_qa_workspace_admin_role_write();

-- Disable old admin assignments only in verified isolated QA workspaces.
-- Retain their rows for audit and preserve the creator's inherent access.
-- tuturuuu: no-grant (internal)
create function private.disable_untracked_qa_workspace_admin(p_ws_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if not exists (
    select 1
    from private.qa_test_runs r
    join public.workspaces w on w.id = r.workspace_id
    join private.qa_test_users owner on owner.user_id = w.creator_id and owner.run_id = r.id
    where w.id = p_ws_id and r.workspace_deleted_at is null and w.personal = false
      and w.id <> '00000000-0000-0000-0000-000000000000'::uuid
  ) then
    return;
  end if;

  update public.workspace_role_permissions p set enabled = false
  where p.ws_id = p_ws_id and p.permission = 'admin' and p.enabled
    and not exists (
      select 1 from private.qa_workspace_admin_grants g
      where g.role_id = p.role_id and g.ws_id = p.ws_id
    );

  update public.workspace_default_permissions p set enabled = false
  where p.ws_id = p_ws_id and p.permission = 'admin' and p.enabled;
end;
$$;
revoke all on function private.disable_untracked_qa_workspace_admin(uuid)
  from public, anon, authenticated, service_role;

select private.disable_untracked_qa_workspace_admin(workspace_id)
from private.qa_test_runs
where workspace_id is not null and workspace_deleted_at is null;

-- Keep raw consumers on indexed role joins while applying the same lease
-- check as the effective permission reader.
-- tuturuuu: no-grant (internal)
create function private.workspace_role_grant_is_effective(p_role_id uuid, p_ws_id uuid, p_user_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select not exists (
    select 1 from private.qa_workspace_admin_grants g
    where g.role_id = p_role_id and (
      g.ws_id is distinct from p_ws_id
      or g.user_id is distinct from p_user_id
      or g.revoked_at is not null
      or g.expires_at <= statement_timestamp()
    )
  )
$$;
revoke all on function private.workspace_role_grant_is_effective(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- Trigger inventory (latest callers):
--   private.assign_project_ticket_key()
--   private.check_time_tracking_request_update()
--   private.enforce_workspace_whiteboard_update()
--   private.handle_post_approval()
--   private.handle_report_approval()
--   private.notify_time_tracking_request_status_change()
--   private.notify_time_tracking_request_submitted()
--   private.protect_project_ticket_identity()
--   public.enforce_workspace_member_type_update()
--   public.handle_workspace_user_group_creator_assignment()
--   public.protect_workspace_course_module_group_transfer()

create or replace function public.has_workspace_permission(
  p_ws_id uuid,
  p_user_id uuid,
  p_permission text
)
returns boolean
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if pg_trigger_depth() = 0
    and coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
    ) in ('anon', 'authenticated')
    and p_user_id is distinct from auth.uid()
  then
    return false;
  end if;

  -- Root-only permissions require an explicit role grant.
  if p_permission in ('manage_mastermind', 'operate_mira_channels') then
    return p_ws_id = '00000000-0000-0000-0000-000000000000'::uuid
      and public.is_org_member(p_user_id, p_ws_id)
      and exists (
        select 1
        from public.workspace_role_members rm
        join public.workspace_roles r on r.id = rm.role_id and r.ws_id = p_ws_id
        join public.workspace_role_permissions rp on rp.role_id = r.id and rp.ws_id = p_ws_id
        where rm.user_id = p_user_id and rp.enabled and rp.permission::text = p_permission
          and (p_permission <> 'manage_mastermind' or exists (
            select 1 from private.mastermind_access_role mar where mar.role_id = r.id
          ))
      );
  end if;

  -- Workspace creators keep full workspace access.
  if exists (
    select 1
    from public.workspaces
    where id = p_ws_id
      and creator_id = p_user_id
  ) then
    return true;
  end if;

  -- Default and role workspace permissions are member-only. Guests use the
  -- guest default evaluator in application code, plus workspace_guest_permissions
  -- for resource-scoped grants such as course access.
  if not public.is_org_member(p_user_id, p_ws_id) then
    return false;
  end if;

  -- Course managers are delegated through a workspace role by the creator.
  if p_permission = 'manage_courses' then
    return exists (
      select 1
      from public.workspace_role_members rm
      join public.workspace_role_permissions rp
        on rp.role_id = rm.role_id and rp.ws_id = p_ws_id
      where rm.user_id = p_user_id
        and rp.permission::text = 'manage_courses'
        and rp.enabled
    );
  end if;

  if p_permission = 'manage_workspace_roles'
    and private.has_active_qa_workspace_admin_grant(p_ws_id, p_user_id)
  then
    return false;
  end if;

  -- Admin grants all member permissions except manage_subscription.
  -- Temporary QA workspace admin roles count only while active and unexpired.
  if p_permission != 'manage_subscription' and exists (
    select 1
    from public.workspace_role_members wrm
    join public.workspace_role_permissions wrp
      on wrp.role_id = wrm.role_id
     and wrp.ws_id = p_ws_id
    where wrm.user_id = p_user_id
      and wrp.permission = 'admin'::public.workspace_role_permission
      and wrp.enabled = true
      and private.workspace_role_grant_is_effective(wrm.role_id, p_ws_id, p_user_id)

    union

    select 1
    from public.workspace_default_permissions wdp
    where wdp.ws_id = p_ws_id
      and wdp.permission = 'admin'::public.workspace_role_permission
      and wdp.member_type = 'MEMBER'::public.workspace_member_type
      and wdp.enabled = true
  ) then
    return true;
  end if;

  return exists (
    select 1
    from public.workspace_role_members wrm
    join public.workspace_role_permissions wrp
      on wrp.role_id = wrm.role_id
     and wrp.ws_id = p_ws_id
    where wrm.user_id = p_user_id
      and wrp.permission = p_permission::public.workspace_role_permission
      and wrp.enabled = true
      and private.workspace_role_grant_is_effective(wrm.role_id, p_ws_id, p_user_id)

    union

    select 1
    from public.workspace_default_permissions wdp
    where wdp.ws_id = p_ws_id
      and wdp.permission = p_permission::public.workspace_role_permission
      and wdp.member_type = 'MEMBER'::public.workspace_member_type
      and wdp.enabled = true
  );
end;
$$;

comment on function public.has_workspace_permission(uuid, uuid, text) is
  'Checks member workspace permissions. Priority: 0) manage_mastermind only via membership of the recorded root Mastermind role, and operate_mira_channels only via an enabled root role grant, 1) workspace creators, 2) manage_courses only via an enabled role grant held by a member, 3) MEMBER role/default admin except manage_subscription (excluding expired/revoked QA grants and role management during active QA grants), 4) MEMBER role/default explicit grants (excluding expired/revoked QA workspace admin grants). GUEST defaults are evaluated separately and missing guest rows deny access.';

revoke all on function public.has_workspace_permission(uuid, uuid, text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.has_workspace_permission(uuid,uuid,text) anon-required review=https://github.com/tutur3u/platform/pull/7178
grant execute on function public.has_workspace_permission(uuid, uuid, text)
  to public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.external_app_workspace_has_admin(
  p_ws_id uuid,
  p_excluded_user_id uuid DEFAULT NULL,
  p_include_defaults boolean DEFAULT true
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id = wm.ws_id
    WHERE wm.ws_id = p_ws_id
      AND wm.user_id IS DISTINCT FROM p_excluded_user_id
      AND (
        wm.user_id = w.creator_id
        OR (p_include_defaults AND EXISTS (
          SELECT 1
          FROM public.workspace_default_permissions wdp
          WHERE wdp.ws_id = wm.ws_id AND wdp.member_type = 'MEMBER'
            AND wdp.enabled
            AND wdp.permission IN ('admin', 'manage_workspace_members', 'manage_workspace_roles')
          HAVING bool_or(wdp.permission = 'admin') OR count(*) = 2
        ))
        OR EXISTS (
          SELECT 1
          FROM private.workspace_active_role_permissions(wm.ws_id, wm.user_id) AS effective(permissions)
          WHERE 'admin' = ANY(effective.permissions)
            OR effective.permissions @> ARRAY['manage_workspace_members', 'manage_workspace_roles']::public.workspace_role_permission[]
        )
      )
  );
$$;
revoke all on function private.external_app_workspace_has_admin(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.workspace_has_member_manager(
  p_ws_id uuid,
  p_user_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id = wm.ws_id
    WHERE wm.ws_id = p_ws_id
      AND wm.type = 'MEMBER'::public.workspace_member_type
      AND (p_user_id IS NULL OR wm.user_id = p_user_id)
      AND (
        wm.user_id = w.creator_id
        OR private.workspace_active_role_permissions(wm.ws_id, wm.user_id)
          && ARRAY['admin', 'manage_workspace_members']::public.workspace_role_permission[]
        OR EXISTS (
          SELECT 1
          FROM public.workspace_default_permissions wdp
          WHERE wdp.ws_id = wm.ws_id
            AND wdp.member_type = 'MEMBER'::public.workspace_member_type
            AND wdp.enabled
            AND wdp.permission IN ('admin', 'manage_workspace_members')
        )
      )
  );
$$;
revoke all on function private.workspace_has_member_manager(uuid, uuid)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.policy_notice_accounts()
returns table (email text, business boolean)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
    with business_workspaces as (
        select w.id, w.creator_id
        from public.workspaces w
        where coalesce(w.deleted, false) = false and w.personal = false
    ),
    business_people as (
        select bw.creator_id as user_id
        from business_workspaces bw
        union
        select wm.user_id
        from public.workspace_members wm
        join business_workspaces bw on bw.id = wm.ws_id
        where wm.type = 'MEMBER'
            and (
                'admin' = any(private.workspace_active_role_permissions(wm.ws_id, wm.user_id))
                or exists (
                    select 1
                    from public.workspace_default_permissions d
                    where d.ws_id = wm.ws_id
                        and d.member_type = 'MEMBER'
                        and d.permission = 'admin'
                        and d.enabled
                )
            )
    )
    select lower(btrim(u.email)), bool_or(bp.user_id is not null)
    from auth.users u
    left join business_people bp on bp.user_id = u.id
    where u.email is not null
        and btrim(u.email) <> ''
        and u.email_confirmed_at is not null
        and u.deleted_at is null
        and coalesce(u.is_anonymous, false) = false
        and (u.banned_until is null or u.banned_until <= now())
    group by lower(btrim(u.email));
$$;
revoke all on function private.policy_notice_accounts()
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.assert_qa_workspace_admin_operator(p_actor text, p_actor_user uuid)
returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if p_actor = 'operator' and p_actor_user is not null and (
    not private.is_verified_root_staff_operator(p_actor_user)
    or exists (select 1 from private.qa_test_users where user_id = p_actor_user)
  ) then
    raise exception 'QA workspace admin operator must be verified root staff'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.assert_qa_workspace_admin_operator(text, uuid)
  from public, anon, authenticated, service_role;

alter function private.qa_test_revoke_workspace_admin(uuid, uuid, text, uuid, text) rename to qa_test_revoke_workspace_admin_internal;
revoke all on function private.qa_test_revoke_workspace_admin_internal(uuid, uuid, text, uuid, text) from public, anon, authenticated, service_role;

create function private.qa_test_revoke_workspace_admin(
  p_user_id uuid, p_ws_id uuid, p_actor text, p_actor_user uuid, p_reason text default 'manual'
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform private.assert_qa_workspace_admin_operator(p_actor, p_actor_user);
  return private.qa_test_revoke_workspace_admin_internal(p_user_id, p_ws_id, p_actor, p_actor_user, p_reason);
end;
$$;
revoke all on function private.qa_test_revoke_workspace_admin(uuid, uuid, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function private.qa_test_revoke_workspace_admin(uuid, uuid, text, uuid, text) to service_role;

alter function private.qa_test_cleanup_workspace_admin_grants(text, boolean, text, uuid, integer) rename to qa_test_cleanup_workspace_admin_grants_internal;
revoke all on function private.qa_test_cleanup_workspace_admin_grants_internal(text, boolean, text, uuid, integer) from public, anon, authenticated, service_role;

create function private.qa_test_cleanup_workspace_admin_grants(
  p_run_id text, p_expired_only boolean, p_actor text, p_actor_user uuid, p_limit integer default 100
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform private.assert_qa_workspace_admin_operator(p_actor, p_actor_user);
  return private.qa_test_cleanup_workspace_admin_grants_internal(p_run_id, p_expired_only, p_actor, p_actor_user, p_limit);
end;
$$;
revoke all on function private.qa_test_cleanup_workspace_admin_grants(text, boolean, text, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function private.qa_test_cleanup_workspace_admin_grants(text, boolean, text, uuid, integer) to service_role;

create or replace function workspace_storage.actor_access()
returns workspace_storage.actor_access
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  with actor as (
    select auth.uid() as user_id
  ),
  member as (
    select wm.ws_id
    from public.workspace_members wm, actor
    where wm.user_id = actor.user_id
      and wm.type = 'MEMBER'::public.workspace_member_type
  ),
  grants as (
    select wrp.ws_id, wrp.permission::text as permission
    from public.workspace_role_members wrm
    join public.workspace_role_permissions wrp on wrp.role_id = wrm.role_id
    join member on member.ws_id = wrp.ws_id
    cross join actor
    where wrm.user_id = actor.user_id and wrp.enabled
      and private.workspace_role_grant_is_effective(wrm.role_id, wrp.ws_id, actor.user_id)
    union
    select wdp.ws_id, wdp.permission::text
    from public.workspace_default_permissions wdp
    join member on member.ws_id = wdp.ws_id
    where wdp.enabled
      and wdp.member_type = 'MEMBER'::public.workspace_member_type
    union
    select w.id, 'admin'
    from public.workspaces w
    join member on member.ws_id = w.id
    cross join actor
    where w.creator_id = actor.user_id
  )
  select row(
    (select user_id from actor),
    coalesce((select array_agg(ws_id) from member), '{}'),
    coalesce((select array_agg(distinct ws_id) from grants
      where permission in ('admin', 'view_drive', 'manage_drive')), '{}'),
    coalesce((select array_agg(distinct ws_id) from grants
      where permission in ('admin', 'manage_drive')), '{}')
  )::workspace_storage.actor_access
$$;
revoke all on function workspace_storage.actor_access() from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): workspace_storage.actor_access() review=20261026170000_least_privilege_workspace_storage_rls
grant execute on function workspace_storage.actor_access() to authenticated, service_role;

create or replace function private.can_review_report_entry(
  p_ws_id uuid, p_actor_auth_uid uuid, p_actor_workspace_user_id uuid, p_kind text
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_member_type public.workspace_member_type;
  v_permission public.workspace_role_permission;
BEGIN
  IF p_kind NOT IN ('periodic', 'daily') OR p_kind IS NULL THEN RETURN false; END IF;
  v_permission := CASE p_kind WHEN 'periodic' THEN 'approve_reports' ELSE 'approve_posts' END;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_user_linked_users link
    JOIN public.workspace_users actor ON actor.id = link.virtual_user_id
      AND actor.ws_id = link.ws_id
    WHERE link.ws_id = p_ws_id AND link.platform_user_id = p_actor_auth_uid
      AND link.virtual_user_id = p_actor_workspace_user_id
  ) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.workspaces ws
    WHERE ws.id = p_ws_id AND ws.creator_id = p_actor_auth_uid)
  THEN RETURN true; END IF;
  SELECT wm.type INTO v_member_type FROM public.workspace_members wm
    WHERE wm.ws_id = p_ws_id AND wm.user_id = p_actor_auth_uid;
  IF v_member_type IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.workspace_default_permissions defaults
    WHERE defaults.ws_id = p_ws_id AND defaults.member_type = v_member_type
      AND defaults.enabled AND defaults.permission IN (v_permission, 'admin'))
  THEN RETURN true; END IF;
  IF v_member_type = 'MEMBER' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.workspace_role_members rm
      JOIN public.workspace_roles wr ON wr.id = rm.role_id
        AND wr.ws_id = p_ws_id
      JOIN public.workspace_role_permissions grant_row ON grant_row.role_id = wr.id
      WHERE rm.user_id = p_actor_auth_uid AND grant_row.enabled
        AND private.workspace_role_grant_is_effective(rm.role_id, p_ws_id, p_actor_auth_uid)
        AND grant_row.permission IN (v_permission, 'admin')
    );
  END IF;
  RETURN false;
END;
$$;
revoke all on function private.can_review_report_entry(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function private.can_review_report_entry(uuid, uuid, uuid, text) to service_role;

create or replace function public.get_task_board_workspace_members(p_ws_id uuid)
returns table (
  user_id uuid, display_name text, email text, handle text, avatar_url text,
  is_creator boolean, workspace_member_type public.workspace_member_type,
  permission text, roles jsonb
)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select wm.user_id, u.display_name, upd.email, u.handle, u.avatar_url,
    w.creator_id = wm.user_id,
    wm.type,
    case when w.creator_id = wm.user_id or exists (
      select 1 from public.workspace_default_permissions dp
      where dp.ws_id = wm.ws_id and dp.member_type = wm.type and dp.enabled
        and dp.permission in ('admin', 'manage_projects')
    ) or exists (
      select 1 from public.workspace_role_members rm
      join public.workspace_roles wr on wr.id = rm.role_id and wr.ws_id = wm.ws_id
      join public.workspace_role_permissions rp on rp.role_id = wr.id and rp.ws_id = wm.ws_id
      where rm.user_id = wm.user_id and rp.enabled and rp.permission in ('admin', 'manage_projects')
        and private.workspace_role_grant_is_effective(rm.role_id, wm.ws_id, wm.user_id)
    ) then 'edit' else 'view' end,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', scoped_roles.id, 'name', scoped_roles.name) order by scoped_roles.name, scoped_roles.id)
      from (
        select distinct wr.id, wr.name from public.workspace_role_members rm
        join public.workspace_roles wr on wr.id = rm.role_id and wr.ws_id = wm.ws_id
        where rm.user_id = wm.user_id
          and private.workspace_role_grant_is_effective(rm.role_id, wm.ws_id, wm.user_id)
      ) scoped_roles
    ), '[]'::jsonb)
  from public.workspace_members wm
  join public.workspaces w on w.id = wm.ws_id
  join public.users u on u.id = wm.user_id
  left join public.user_private_details upd on upd.user_id = wm.user_id
  where wm.ws_id = p_ws_id
  order by (w.creator_id = wm.user_id) desc, lower(coalesce(u.display_name, upd.email, wm.user_id::text));
$$;
revoke all on function public.get_task_board_workspace_members(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_task_board_workspace_members(uuid) to service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.upskii_workspace_ineligibility_locked(p_user_id uuid, p_ws_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  ws public.workspaces%rowtype;
  membership text;
begin
  select * into ws from public.workspaces where id = p_ws_id for share;
  if not found or ws.deleted is true then return 'not_found'; end if;
  if ws.creator_id = p_user_id then return null; end if;
  if ws.personal is true then return 'not_member'; end if;

  select member.type::text into membership
  from public.workspace_members as member
  where member.ws_id = p_ws_id and member.user_id = p_user_id
  for share;
  if membership is distinct from 'MEMBER' then return 'not_member'; end if;

  perform 1
  from public.workspace_role_members as role_member
  join public.workspace_roles as role
    on role.id = role_member.role_id and role.ws_id = p_ws_id
  where role_member.user_id = p_user_id
  for share of role_member;
  perform 1
  from public.workspace_role_members as role_member
  join public.workspace_role_permissions as granted
    on granted.role_id = role_member.role_id and granted.ws_id = p_ws_id
  where role_member.user_id = p_user_id
    and granted.permission in ('manage_workspace_integrations', 'admin')
    and granted.enabled is true
    and private.workspace_role_grant_is_effective(role_member.role_id, p_ws_id, p_user_id)
  for share of role_member, granted;
  if found then return null; end if;

  perform 1 from public.workspace_default_permissions as fallback
  where fallback.ws_id = p_ws_id and fallback.member_type = 'MEMBER'
    and fallback.permission in ('manage_workspace_integrations', 'admin')
    and fallback.enabled is true
  for share;
  if found then return null; end if;

  return 'missing_permission';
end;
$$;
revoke all on function private.upskii_workspace_ineligibility_locked(uuid, uuid) from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.upskii_workspace_ineligibility(p_user_id uuid, p_ws_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  ws public.workspaces%rowtype;
begin
  select * into ws from public.workspaces
  where id = p_ws_id and deleted is not true;
  if not found then return 'not_found'; end if;

  if ws.creator_id = p_user_id then return null; end if;
  if ws.personal is true then return 'not_member'; end if;

  perform 1 from public.workspace_members as member
  where member.ws_id = p_ws_id and member.user_id = p_user_id
    and member.type = 'MEMBER';
  if not found then return 'not_member'; end if;

  if private.workspace_active_role_permissions(p_ws_id, p_user_id)
      && array['manage_workspace_integrations', 'admin']::public.workspace_role_permission[]
    or exists (
      select 1 from public.workspace_default_permissions
      where ws_id = p_ws_id and member_type = 'MEMBER' and enabled
        and permission in ('manage_workspace_integrations', 'admin')
    )
  then
    return null;
  end if;
  return 'missing_permission';
end;
$$;
revoke all on function private.upskii_workspace_ineligibility(uuid, uuid) from public, anon, authenticated, service_role;

-- API keys have no user binding and cannot inherit a person-specific lease.
create function private.workspace_api_key_role_permissions(p_ws_id uuid, p_role_id uuid)
returns public.workspace_role_permission[]
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(array_agg(p.permission), '{}'::public.workspace_role_permission[])
  from public.workspace_role_permissions p
  where p.ws_id = p_ws_id and p.role_id = p_role_id and p.enabled
    and not exists (select 1 from private.qa_workspace_admin_grants g where g.role_id = p.role_id);
$$;
revoke all on function private.workspace_api_key_role_permissions(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.workspace_api_key_role_permissions(uuid, uuid) to service_role;

commit;
