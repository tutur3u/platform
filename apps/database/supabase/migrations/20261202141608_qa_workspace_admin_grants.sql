-- Temporary, TTL-bounded, audited non-owner workspace admin grants for active
-- QA test users inside their isolated QA run workspace (schema, triggers, and
-- read-time expiry enforcement in public.has_workspace_permission).

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table private.qa_test_user_events
  drop constraint accounts_event_action,
  add constraint accounts_event_action check (
    action in (
      'create',
      'session',
      'delete',
      'workspace_create',
      'workspace_delete',
      'workspace_admin_grant',
      'workspace_admin_revoke',
      'invite',
      'role',
      'admin',
      'disable',
      'enable',
      'human-delete',
      'test-create',
      'test-delete'
    )
  );

create table private.qa_workspace_admin_grants (
  id uuid primary key default gen_random_uuid(),
  run_id text not null references private.qa_test_runs (id) on delete restrict,
  ws_id uuid not null check (ws_id <> '00000000-0000-0000-0000-000000000000'::uuid),
  user_id uuid not null references private.qa_test_users (user_id) on delete restrict,
  role_id uuid not null unique,
  operator_user_id uuid not null,
  granted_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by_actor text check (revoked_by_actor is null or revoked_by_actor in ('operator', 'cron')),
  revoked_by_user_id uuid,
  revoke_reason text check (
    revoke_reason is null or revoke_reason in ('manual', 'expired', 'cleanup', 'user_delete')
  ),
  check (expires_at > granted_at and expires_at <= granted_at + interval '4 hours'),
  check (
    (revoked_at is null) = (revoked_by_actor is null)
    and (revoked_at is null) = (revoke_reason is null)
  )
);

create unique index qa_workspace_admin_grants_active_unique
  on private.qa_workspace_admin_grants (ws_id, user_id)
  where revoked_at is null;

create index qa_workspace_admin_grants_expiry
  on private.qa_workspace_admin_grants (expires_at)
  where revoked_at is null;

create index qa_workspace_admin_grants_run_active
  on private.qa_workspace_admin_grants (run_id)
  where revoked_at is null;

alter table private.qa_workspace_admin_grants enable row level security;
alter table private.qa_workspace_admin_grants force row level security;
revoke all on table private.qa_workspace_admin_grants
  from public, anon, authenticated, service_role;

-- Service-side permission consumers use the same grant fence as RLS.
create function private.workspace_active_role_permissions(p_ws_id uuid, p_user_id uuid)
returns public.workspace_role_permission[]
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(array_agg(distinct wrp.permission), '{}'::public.workspace_role_permission[])
  from public.workspace_role_members wrm
  join public.workspace_roles wr on wr.id = wrm.role_id and wr.ws_id = p_ws_id
  join public.workspace_role_permissions wrp on wrp.role_id = wrm.role_id and wrp.ws_id = p_ws_id
  left join private.qa_workspace_admin_grants qg on qg.role_id = wrm.role_id
  where wrm.user_id = p_user_id
    and wrp.enabled
    and (qg.id is null or (
      qg.user_id = p_user_id
      and qg.ws_id = p_ws_id
      and qg.revoked_at is null
      and qg.expires_at > statement_timestamp()
    ));
$$;
revoke all on function private.workspace_active_role_permissions(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.workspace_active_role_permissions(uuid, uuid)
  to service_role;

-- No durable admin grants in registered QA run workspaces. These checks also
-- apply to role and default-permission writes made through a service client.
-- tuturuuu: no-grant (internal)
create function private.require_tracked_qa_workspace_admin(p_ws_id uuid, p_role_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from private.qa_test_runs where workspace_id = p_ws_id)
    and not exists (
      select 1 from private.qa_workspace_admin_grants
      where role_id = p_role_id and ws_id = p_ws_id
        and revoked_at is null and expires_at > clock_timestamp()
    )
  then
    raise exception 'QA run workspace admin roles must have an active tracked grant'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_tracked_qa_workspace_admin(uuid, uuid)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (trigger)
create function private.guard_qa_workspace_admin_role_member()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_grant private.qa_workspace_admin_grants%rowtype;
begin
  select * into v_grant
  from private.qa_workspace_admin_grants
  where role_id = new.role_id;
  if v_grant.id is null then
    perform private.require_tracked_qa_workspace_admin(wrp.ws_id, new.role_id)
    from public.workspace_role_permissions wrp
    where wrp.role_id = new.role_id and wrp.permission = 'admin' and wrp.enabled;
    return new;
  end if;
  if new.user_id is distinct from v_grant.user_id
    or v_grant.revoked_at is not null
    or v_grant.expires_at <= clock_timestamp()
  then
    raise exception 'QA workspace admin role is confined to its active QA grant'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_qa_workspace_admin_role_member()
  from public, anon, authenticated, service_role;
create trigger guard_qa_workspace_admin_role_member
  before insert or update of role_id, user_id on public.workspace_role_members
  for each row execute function private.guard_qa_workspace_admin_role_member();

-- tuturuuu: no-grant (trigger)
create function private.guard_qa_workspace_admin_role_permission()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_grant private.qa_workspace_admin_grants%rowtype;
begin
  if new.permission = 'admin' and new.enabled then
    perform private.require_tracked_qa_workspace_admin(new.ws_id, new.role_id);
  end if;
  select * into v_grant
  from private.qa_workspace_admin_grants
  where role_id = new.role_id;
  if v_grant.id is null then
    return new;
  end if;
  if new.ws_id is distinct from v_grant.ws_id
    or new.permission::text <> 'admin'
    or v_grant.revoked_at is not null
    or v_grant.expires_at <= clock_timestamp()
  then
    raise exception 'QA workspace admin role permits only workspace admin while active'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_qa_workspace_admin_role_permission()
  from public, anon, authenticated, service_role;
create trigger guard_qa_workspace_admin_role_permission
  before insert or update on public.workspace_role_permissions
  for each row execute function private.guard_qa_workspace_admin_role_permission();

-- tuturuuu: no-grant (trigger)
create function private.guard_qa_workspace_default_admin()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.require_tracked_qa_workspace_admin(new.ws_id, null);
  return new;
end;
$$;
revoke all on function private.guard_qa_workspace_default_admin()
  from public, anon, authenticated, service_role;
create trigger guard_qa_workspace_default_admin
  before insert or update on public.workspace_default_permissions
  for each row when (new.permission = 'admin' and new.enabled)
  execute function private.guard_qa_workspace_default_admin();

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
--
-- public.has_workspace_permission starts from the body in
-- 20261124133000_lms_course_manager_permission.sql and fails closed for any
-- expired or revoked QA workspace admin grant role at read time.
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

  -- Explicit-grant permission: only membership of the recorded root role.
  -- Creator, admin and default permissions never imply it.
  if p_permission = 'manage_mastermind' then
    return p_ws_id = '00000000-0000-0000-0000-000000000000'::uuid
      and public.is_org_member(p_user_id, p_ws_id)
      and exists (
        select 1
        from public.workspace_role_members wrm
        join public.workspace_roles wr
          on wr.id = wrm.role_id
         and wr.ws_id = p_ws_id
        join public.workspace_role_permissions wrp
          on wrp.role_id = wrm.role_id
         and wrp.ws_id = p_ws_id
        join private.mastermind_access_role mar
          on mar.role_id = wrm.role_id
        where wrm.user_id = p_user_id
          and wrp.permission::text = 'manage_mastermind'
          and wrp.enabled = true
      );
  end if;

  -- Explicit-grant permission: only an enabled grant on a root role the user
  -- holds. Creator, admin and default permissions never imply it.
  if p_permission = 'operate_mira_channels' then
    return p_ws_id = '00000000-0000-0000-0000-000000000000'::uuid
      and public.is_org_member(p_user_id, p_ws_id)
      and exists (
        select 1
        from public.workspace_role_members wrm
        join public.workspace_roles wr
          on wr.id = wrm.role_id
         and wr.ws_id = p_ws_id
        join public.workspace_role_permissions wrp
          on wrp.role_id = wrm.role_id
         and wrp.ws_id = p_ws_id
        where wrm.user_id = p_user_id
          and wrp.permission::text = 'operate_mira_channels'
          and wrp.enabled = true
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
      and not exists (
        select 1
        from private.qa_workspace_admin_grants qg
        where qg.role_id = wrm.role_id
          and (
            qg.user_id is distinct from p_user_id
            or qg.ws_id is distinct from p_ws_id
            or qg.revoked_at is not null
            or qg.expires_at <= statement_timestamp()
          )
      )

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
      and not exists (
        select 1
        from private.qa_workspace_admin_grants qg
        where qg.role_id = wrm.role_id
          and (
            qg.user_id is distinct from p_user_id
            or qg.ws_id is distinct from p_ws_id
            or qg.revoked_at is not null
            or qg.expires_at <= statement_timestamp()
          )
      )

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
  'Checks member workspace permissions. Priority: 0) manage_mastermind only via membership of the recorded root Mastermind role, and operate_mira_channels only via an enabled root role grant, 1) workspace creators, 2) manage_courses only via an enabled role grant held by a member, 3) MEMBER role/default admin except manage_subscription (excluding expired/revoked QA workspace admin grants), 4) MEMBER role/default explicit grants (excluding expired/revoked QA workspace admin grants). GUEST defaults are evaluated separately and missing guest rows deny access.';

revoke all on function public.has_workspace_permission(uuid, uuid, text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.has_workspace_permission(uuid,uuid,text) anon-required review=https://github.com/tutur3u/platform/pull/7178
grant execute on function public.has_workspace_permission(uuid, uuid, text)
  to public, anon, authenticated, service_role;

commit;
