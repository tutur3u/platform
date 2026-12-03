-- Apply off-peak because reconciliation locks the workspace access tables.
set lock_timeout = '5s';
set statement_timeout = '30s';

create table if not exists private.personal_workspace_access_archive (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  source_table text not null,
  row_data jsonb not null,
  archived_at timestamptz not null default now()
);
alter table private.personal_workspace_access_archive enable row level security;
revoke all on private.personal_workspace_access_archive from public, anon, authenticated, service_role;
grant select, insert on private.personal_workspace_access_archive to service_role;

-- Archive legacy access records in the same transaction that removes them.
-- Child records are moved before parent rows can cascade the removal.
create or replace function private.reconcile_personal_workspace_access()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  lock table public.workspaces,
    public.workspace_members, public.workspace_invites, public.workspace_email_invites,
    public.workspace_invite_roles, public.workspace_email_invite_roles,
    public.workspace_invite_links, public.workspace_invite_link_uses,
    public.workspace_roles, public.workspace_role_members,
    public.workspace_guests, public.workspace_guest_permissions,
    public.workspace_default_permissions in share row exclusive mode;

  with removed as (
    delete from public.workspace_invite_roles r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_invite_roles', row_data from removed;

  with removed as (
    delete from public.workspace_email_invite_roles r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_email_invite_roles', row_data from removed;

  with removed as (
    delete from public.workspace_invite_link_uses r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_invite_link_uses', row_data from removed;

  with removed as (
    delete from public.workspace_invites r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_invites', row_data from removed;

  with removed as (
    delete from public.workspace_email_invites r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_email_invites', row_data from removed;

  with removed as (
    delete from public.workspace_invite_links r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_invite_links', row_data from removed;

  with removed as (
    delete from public.workspace_role_members r
    using public.workspaces w join public.workspace_roles role on role.ws_id = w.id
    where w.personal and r.role_id = role.id
    returning role.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_role_members', row_data from removed;

  with removed as (
    delete from public.workspace_guest_permissions r
    using public.workspaces w join public.workspace_guests guest on guest.ws_id = w.id
    where w.personal and r.guest_id = guest.id
    returning guest.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_guest_permissions', row_data from removed;

  with removed as (
    delete from public.workspace_guests r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_guests', row_data from removed;

  with removed as (
    delete from public.workspace_default_permissions r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
      and r.enabled
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_default_permissions', row_data from removed;

  with removed as (
    delete from public.workspace_members r
    using public.workspaces w
    where w.personal and r.ws_id = w.id
      and r.user_id is distinct from w.creator_id
    returning r.ws_id as workspace_id, to_jsonb(r) as row_data
  )
  insert into private.personal_workspace_access_archive (workspace_id, source_table, row_data)
  select workspace_id, 'workspace_members', row_data from removed;

end;
$$;
revoke all on function private.reconcile_personal_workspace_access()
  from public, anon, authenticated;
grant execute on function private.reconcile_personal_workspace_access() to service_role;
select private.reconcile_personal_workspace_access();

-- tuturuuu: no-grant (trigger)
create or replace function public.enforce_personal_workspace_single_member()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_workspace public.workspaces%rowtype;
begin
  select * into v_workspace
  from public.workspaces
  where id = new.ws_id
  for share;

  -- A foreign-key cascade can reach member rows before the workspace
  -- creator reference has been rekeyed in the same statement.
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1
    and new.user_id is distinct from old.user_id
    and (to_jsonb(new) - 'user_id') = (to_jsonb(old) - 'user_id')
    and not exists (select 1 from public.users where id = old.user_id)
    and exists (select 1 from public.users where id = new.user_id) then
    return new;
  end if;

  if v_workspace.personal and (new.user_id is distinct from v_workspace.creator_id
    or new.type is distinct from 'MEMBER'::public.workspace_member_type) then
    raise exception 'Personal workspace membership is reserved for its creator'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_personal_workspace_single_member()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_enforce_personal_workspace_single_member on public.workspace_members;
create trigger trg_enforce_personal_workspace_single_member
  before insert or update of ws_id, user_id, type on public.workspace_members
  for each row execute function public.enforce_personal_workspace_single_member();

-- A stale non-creator row cannot consume the creator's one membership slot
-- during same-account rekey or owner membership restoration.
-- tuturuuu: no-grant (trigger)
create or replace function public.enforce_personal_workspace_member_limit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1
    from public.workspaces workspace
    join public.workspace_members member
      on member.ws_id = workspace.id and member.user_id = workspace.creator_id
    where workspace.id = new.ws_id and workspace.personal
  ) then
    raise exception 'Personal workspaces are limited to 1 member';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_personal_workspace_member_limit()
  from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_org_member(_user_id uuid, _org_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
BEGIN
  IF pg_trigger_depth() = 0
    AND v_caller_role IN ('anon', 'authenticated')
    AND _user_id IS DISTINCT FROM v_caller_id
  THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.workspace_members wsm
    JOIN public.workspaces workspace ON workspace.id = wsm.ws_id
    WHERE (workspace.personal is not true OR workspace.creator_id = _user_id)
      AND wsm.ws_id = _org_id AND wsm.user_id = _user_id
      AND wsm.type = 'MEMBER'::public.workspace_member_type
  );
END;
$$;

REVOKE ALL ON FUNCTION public.is_org_member(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.is_org_member(uuid,uuid) review=caller-bound-workspace-membership
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid, uuid) TO authenticated, service_role;
-- The non-login vault owner checks membership before wrapping workspace secrets.
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid, uuid) TO vault_definer;

-- These member policies require an authenticated identity. Other policies
-- can still authorize anonymous access without invoking the membership helper.
alter policy "Full access for organization members"
  on public.guest_users_lead_generation to authenticated;
alter policy "Allow all for workspace members"
  on public.aurora_statistical_metrics to authenticated;
alter policy "Allow update for workspace users and the participant"
  on public.calendar_auth_tokens to authenticated;
alter policy "Users can manage their own sessions"
  on public.live_api_sessions to authenticated;
alter policy "Allow workspace members to insert"
  on public.shortened_links to authenticated;
alter policy "Allow creators to view images from their inquiry folder"
  on storage.objects to authenticated;

CREATE OR REPLACE FUNCTION public.is_member_invited(_user_id uuid, _org_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF pg_trigger_depth() = 0
    AND coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
    ) IN ('anon', 'authenticated')
    AND (_user_id IS DISTINCT FROM auth.uid())
  THEN
    RETURN false;
  END IF;

  RETURN (
EXISTS (
  SELECT 1
  FROM public.workspace_invites wsi
  JOIN public.workspaces workspace ON workspace.id = wsi.ws_id
  WHERE workspace.personal is not true
  AND wsi.ws_id = _org_id
  AND wsi.user_id = _user_id
)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.is_member_invited(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.is_member_invited(uuid,uuid) review=SR-345-caller-bound
GRANT EXECUTE ON FUNCTION public.is_member_invited(uuid, uuid) TO authenticated, service_role;

-- tuturuuu: no-grant (trigger)
CREATE OR REPLACE FUNCTION public.initialize_workspace_admin_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.personal IS TRUE THEN RETURN NEW; END IF;

  INSERT INTO public.workspace_default_permissions
    (ws_id, permission, member_type, enabled)
  VALUES
    (NEW.id, 'view_drive', 'MEMBER', true),
    (NEW.id, 'manage_drive_tasks_directory', 'MEMBER', true),
    (NEW.id, 'view_chat', 'MEMBER', true),
    (NEW.id, 'create_chat', 'MEMBER', true)
  ON CONFLICT (ws_id, permission, member_type) DO UPDATE
  SET enabled = EXCLUDED.enabled;

  RETURN NEW;
END;
$$;


REVOKE ALL ON FUNCTION public.initialize_workspace_admin_permission()
  FROM PUBLIC, anon, authenticated, service_role;

-- tuturuuu: no-grant (trigger)
create or replace function private.guard_personal_workspace_identity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.personal is true and new.creator_id is null then
    raise exception 'Personal workspaces require a creator' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' then
    if old.personal is true and
      (new.personal is not true or new.id is distinct from old.id or (
        new.creator_id is distinct from old.creator_id and not (
          -- The creator account can be rekeyed by its users.id foreign key.
          pg_trigger_depth() > 1
          and not exists (select 1 from public.users where id = old.creator_id)
          and exists (select 1 from public.users where id = new.creator_id)
        )
      )) then
      raise exception 'Personal workspace identity is immutable' using errcode = '23514';
    end if;

    if old.personal is not true and new.personal is true then
      if new.creator_id is distinct from old.creator_id or exists (
        select 1 from public.workspace_members
        where ws_id = old.id and user_id is distinct from new.creator_id
      ) or exists (
        select 1 from public.workspace_guests where ws_id = old.id
      ) then
        raise exception 'A personal workspace must have exactly one member' using errcode = '22023';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists zz_guard_personal_workspace_identity on public.workspaces;
create trigger zz_guard_personal_workspace_identity
before insert or update of id, personal, creator_id on public.workspaces
for each row execute function private.guard_personal_workspace_identity();

-- tuturuuu: no-grant (trigger)
create or replace function private.guard_personal_workspace_access_grant()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_personal boolean;
  v_account_column text;
  v_old_account uuid;
  v_new_account uuid;
begin
  case tg_table_name
    when 'workspace_role_members' then
      select ws_id into v_ws_id from public.workspace_roles where id = new.role_id for share;
    when 'workspace_user_groups_users' then
      select ws_id into v_ws_id from public.workspace_user_groups where id = new.group_id for share;
    when 'workspace_guest_permissions' then
      select ws_id into v_ws_id from public.workspace_guests where id = new.guest_id for share;
    else
      v_ws_id := new.ws_id;
  end case;

  select personal into v_personal from public.workspaces where id = v_ws_id for share;
  if v_personal then
    if tg_op = 'UPDATE' and pg_trigger_depth() > 1 then
      v_account_column := case tg_table_name
        when 'workspace_invite_links' then 'creator_id'
        when 'workspace_invites' then 'user_id'
        when 'workspace_invite_link_uses' then 'user_id'
        when 'workspace_invite_roles' then 'user_id'
        when 'workspace_guests' then 'user_id'
        when 'workspace_role_members' then 'user_id'
        else null
      end;
      if v_account_column is not null then
        v_old_account := (to_jsonb(old)->>v_account_column)::uuid;
        v_new_account := (to_jsonb(new)->>v_account_column)::uuid;
        if v_old_account is distinct from v_new_account
          and (to_jsonb(old) - v_account_column - 'updated_at') = (to_jsonb(new) - v_account_column - 'updated_at')
          and not exists (select 1 from public.users where id = v_old_account)
          and exists (select 1 from public.users where id = v_new_account) then
          return new;
        end if;
      end if;
    end if;
    raise exception 'Personal workspaces cannot grant workspace access' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_personal_workspace_identity(),
  private.guard_personal_workspace_access_grant() from public, anon, authenticated, service_role;

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_invites;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_invites
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_email_invites;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_email_invites
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_invite_links;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_invite_links
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_invite_link_uses;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_invite_link_uses
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_invite_roles;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_invite_roles
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_email_invite_roles;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_email_invite_roles
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_guests;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_guests
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_guest_permissions;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_guest_permissions
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_roles;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_roles
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_role_members;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_role_members
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_role_permissions;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_role_permissions
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_default_permissions;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_default_permissions
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_user_groups;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_user_groups
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on public.workspace_user_groups_users;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on public.workspace_user_groups_users
for each row execute function private.guard_personal_workspace_access_grant();

drop trigger if exists zz_guard_personal_workspace_access_grant on private.qa_workspace_admin_grants;
create trigger zz_guard_personal_workspace_access_grant
before insert or update on private.qa_workspace_admin_grants
for each row execute function private.guard_personal_workspace_access_grant();

drop policy if exists personal_workspace_owner_only on public.workspaces;
create policy personal_workspace_owner_only on public.workspaces
as restrictive for all to public
using (personal is not true or creator_id = (select auth.uid()))
with check (personal is not true or creator_id = (select auth.uid()));

-- Existing invite and membership rows can have self-read policies. Apply the
-- Personal boundary before those policies can reveal stale access records.
create or replace function private.personal_workspace_actor_may_read(p_ws_id uuid)
returns boolean
language sql stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from public.workspaces
    where id = p_ws_id and (personal is not true or creator_id = (select auth.uid()))
  )
$$;

revoke all on function private.personal_workspace_actor_may_read(uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.personal_workspace_actor_may_read(uuid) review=personal-policy-caller
grant execute on function private.personal_workspace_actor_may_read(uuid)
  to authenticated;

drop policy if exists personal_workspace_owner_only on public.workspace_members;
create policy personal_workspace_owner_only on public.workspace_members
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_invites;
create policy personal_workspace_owner_only on public.workspace_invites
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_email_invites;
create policy personal_workspace_owner_only on public.workspace_email_invites
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_invite_links;
create policy personal_workspace_owner_only on public.workspace_invite_links
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_invite_link_uses;
create policy personal_workspace_owner_only on public.workspace_invite_link_uses
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_invite_roles;
create policy personal_workspace_owner_only on public.workspace_invite_roles
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_email_invite_roles;
create policy personal_workspace_owner_only on public.workspace_email_invite_roles
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_guests;
create policy personal_workspace_owner_only on public.workspace_guests
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_roles;
create policy personal_workspace_owner_only on public.workspace_roles
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_role_permissions;
create policy personal_workspace_owner_only on public.workspace_role_permissions
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_default_permissions;
create policy personal_workspace_owner_only on public.workspace_default_permissions
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));

drop policy if exists personal_workspace_owner_only on public.workspace_user_groups;
create policy personal_workspace_owner_only on public.workspace_user_groups
as restrictive for select to authenticated
using (private.personal_workspace_actor_may_read(ws_id));


create or replace function private.personal_workspace_role_actor_may_read(p_role_id uuid)
returns boolean
language sql stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select private.personal_workspace_actor_may_read(ws_id)
    from public.workspace_roles where id = p_role_id
  ), false)
$$;
revoke all on function private.personal_workspace_role_actor_may_read(uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.personal_workspace_role_actor_may_read(uuid) review=personal-policy-caller
grant execute on function private.personal_workspace_role_actor_may_read(uuid)
  to authenticated;

drop policy if exists personal_workspace_owner_only on public.workspace_role_members;
create policy personal_workspace_owner_only on public.workspace_role_members
as restrictive for select to authenticated
using (private.personal_workspace_role_actor_may_read(role_id));

reset statement_timeout;
reset lock_timeout;
