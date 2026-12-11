-- Attribute and check changes to the account behind an existing teacher.
-- Trigger inventory addendum (end-user requests bind to auth.uid(); trusted
-- manager-link RPCs supply an audit actor for their service-role requests):
--   private.guard_and_audit_group_manager_account_link()
set local lock_timeout = '2s';
set local statement_timeout = '10s';

-- tuturuuu: no-grant (internal)
create function private.contact_is_group_manager(p_ws_id uuid, p_contact_id uuid)
returns boolean
language sql stable set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from public.workspace_user_groups_users as membership
    join public.workspace_user_groups as grp on grp.id = membership.group_id
    where grp.ws_id = p_ws_id and membership.user_id = p_contact_id
      and membership.role = 'TEACHER'
  );
$$;
revoke all on function private.contact_is_group_manager(uuid, uuid)
from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.can_attach_group_manager_account(
  p_ws_id uuid, p_contact_id uuid, p_actor_id uuid, p_account_id uuid
) returns boolean
language sql stable set search_path = pg_catalog, pg_temp
as $$
  select not private.contact_is_group_manager(p_ws_id, p_contact_id)
    or (
      p_actor_id is not null
      and public.is_org_member(p_actor_id, p_ws_id)
      and (
        public.has_workspace_permission(p_ws_id, p_actor_id, 'manage_courses') is true
        or (
          not private.is_protected_group_manager_account(p_ws_id, p_actor_id, p_account_id)
          and not private.group_manager_scope_exceeds_actor(p_ws_id, p_actor_id, p_account_id)
        )
      )
    );
$$;
revoke all on function private.can_attach_group_manager_account(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (trigger)
create function private.guard_and_audit_group_manager_account_link()
returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_actor uuid := case when auth.role() in ('anon', 'authenticated') then auth.uid()
    else coalesce(auth.uid(), nullif(current_setting('audit.override_auth_uid', true), '')::uuid)
  end;
  v_appointer uuid := case when auth.role() in ('anon', 'authenticated') then v_actor
    else coalesce(
      nullif(current_setting('app.contact_group_manager_link_appointer', true), '')::uuid, v_actor
    )
  end;
  v_old_contact uuid;
  v_new_contact uuid;
  v_old_manager boolean := false;
  v_new_manager boolean := false;
  v_before jsonb;
  v_after jsonb;
  v_key constant text[] := array['platform_user_id', 'ws_id'];
begin
  if tg_op = 'UPDATE' and (new.ws_id, new.platform_user_id, new.virtual_user_id)
    is not distinct from (old.ws_id, old.platform_user_id, old.virtual_user_id) then
    return new;
  end if;

  if tg_op <> 'INSERT' then v_old_contact := old.virtual_user_id; end if;
  if tg_op <> 'DELETE' then v_new_contact := new.virtual_user_id; end if;

  -- Match the invite, merge and roster writers' stable contact lock order.
  perform 1 from public.workspace_users
  where id in (v_old_contact, v_new_contact) order by id for update;

  if tg_op <> 'INSERT' then
    v_old_manager := private.contact_is_group_manager(old.ws_id, old.virtual_user_id)
      and exists (select 1 from public.workspace_users where id = old.virtual_user_id)
      and exists (select 1 from public.users where id = old.platform_user_id)
      and exists (select 1 from public.workspaces where id = old.ws_id);
    v_before := to_jsonb(old);
  end if;
  if tg_op <> 'DELETE' then
    v_new_manager := private.contact_is_group_manager(new.ws_id, new.virtual_user_id);
    v_after := to_jsonb(new);
  end if;

  if v_old_manager and (
    v_actor is null or not public.is_org_member(v_actor, old.ws_id)
    or (
      public.has_workspace_permission(old.ws_id, v_actor, 'manage_courses') is distinct from true
      and private.is_protected_group_manager_account(old.ws_id, v_actor, old.platform_user_id)
    )
  ) then
    raise exception 'user_group_manager_protected_principal' using errcode = '42501';
  end if;

  if v_new_manager and (v_actor is null or not private.can_attach_group_manager_account(
    new.ws_id, new.virtual_user_id, v_appointer, new.platform_user_id
  )) then
    raise exception 'user_group_manager_protected_principal' using errcode = '42501';
  end if;

  if v_old_manager or v_new_manager then
    insert into audit.record_version (
      record_id, old_record_id, op, table_oid, table_schema, table_name, record, old_record, auth_uid
    ) values (
      audit.to_record_id(tg_relid, v_key, v_after),
      audit.to_record_id(tg_relid, v_key, v_before),
      tg_op::audit.operation, tg_relid, tg_table_schema, tg_table_name, v_after, v_before, v_actor
    );
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function private.guard_and_audit_group_manager_account_link()
from public, anon, authenticated, service_role;

create trigger guard_and_audit_group_manager_account_link
after insert or update or delete on public.workspace_user_linked_users
for each row execute function private.guard_and_audit_group_manager_account_link();

create or replace function private.invite_contact_account_link(
  p_ws_id uuid, p_contact_id uuid, p_account_id uuid, p_actor_id uuid
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_invitation_id uuid;
  v_linked_profile uuid;
  v_replaceable_profile uuid;
begin
  if not exists (
    select 1 from public.workspace_members
    where ws_id = p_ws_id and user_id = p_actor_id
  ) or not (
    public.has_workspace_permission(p_ws_id, p_actor_id, 'update_users')
    and public.has_workspace_permission(p_ws_id, p_actor_id, 'view_users_private_info')
    and public.has_workspace_permission(p_ws_id, p_actor_id, 'view_users_public_info')
  ) then
    raise exception 'Insufficient permissions' using errcode = '42501';
  end if;

  perform 1 from public.workspace_users
  where id = p_contact_id and ws_id = p_ws_id for update;
  if not found then return null; end if;

  select links.virtual_user_id, provisioned.profile_id
  into v_linked_profile, v_replaceable_profile
  from public.workspace_user_linked_users links
  left join private.contact_account_provisioned_profiles provisioned
    on provisioned.ws_id = links.ws_id
    and provisioned.account_id = links.platform_user_id
    and provisioned.profile_id = links.virtual_user_id
  where links.ws_id = p_ws_id and links.platform_user_id = p_account_id;

  if not private.can_attach_group_manager_account(
    p_ws_id, p_contact_id, p_actor_id, p_account_id
  ) or not exists (
    select 1 from public.workspace_members
    where ws_id = p_ws_id and user_id = p_account_id
  ) or exists (
    select 1 from public.workspace_user_linked_users
    where ws_id = p_ws_id
      and virtual_user_id = p_contact_id
  ) or (
    v_linked_profile is not null and (
      v_replaceable_profile is null or not coalesce(
        public.has_workspace_permission(p_ws_id, p_actor_id, 'delete_users'),
        false
      )
    )
  ) then
    insert into private.contact_account_link_audit
      (ws_id, contact_id, actor_id, outcome)
    values (p_ws_id, p_contact_id, p_actor_id, 'ineligible');
    return null;
  end if;

  with superseded as (
    update private.contact_account_link_invitations
    set consumed_at = statement_timestamp()
    where ws_id = p_ws_id and contact_id = p_contact_id and consumed_at is null
    returning id, account_id, invited_by
  )
  insert into private.contact_account_link_audit
    (ws_id, contact_id, actor_id, outcome, invitation_id, account_id, invited_by)
  select p_ws_id, p_contact_id, p_actor_id, 'revoked', id, account_id, invited_by
  from superseded;

  insert into private.contact_account_link_invitations
    (ws_id, contact_id, account_id, invited_by, replacement_profile_id)
  values (p_ws_id, p_contact_id, p_account_id, p_actor_id, v_replaceable_profile)
  returning id into v_invitation_id;

  insert into private.contact_account_link_audit
    (ws_id, contact_id, actor_id, outcome, invitation_id, account_id, invited_by)
  values (p_ws_id, p_contact_id, p_actor_id, 'invited', v_invitation_id, p_account_id, p_actor_id);
  return v_invitation_id;
end;
$$;

revoke all on function private.invite_contact_account_link(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.invite_contact_account_link(uuid,uuid,uuid,uuid) review=service-role-contact-account-link
grant execute on function private.invite_contact_account_link(uuid, uuid, uuid, uuid) to service_role;

create or replace function private.confirm_contact_account_link(
  p_ws_id uuid, p_contact_id uuid, p_invitation_id uuid, p_actor_id uuid
) returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_invitation private.contact_account_link_invitations%rowtype;
  v_outcome text := 'confirmation_required';
  v_merge_result jsonb;
  v_replacement_id uuid;
  v_previous_actor text := current_setting('audit.override_auth_uid', true);
  v_previous_appointer text := current_setting('app.contact_group_manager_link_appointer', true);
begin
  select replacement_profile_id into v_replacement_id
  from private.contact_account_link_invitations
  where id = p_invitation_id and ws_id = p_ws_id and contact_id = p_contact_id
    and account_id = p_actor_id and consumed_at is null;

  -- A consent merge takes the same sorted contact locks as a direct merge.
  perform 1 from public.workspace_users
  where id in (p_contact_id, v_replacement_id) and ws_id = p_ws_id order by id for update;
  if exists (select 1 from public.workspace_users where id = p_contact_id and ws_id = p_ws_id) then
    select * into v_invitation
    from private.contact_account_link_invitations
    where id = p_invitation_id and ws_id = p_ws_id
      and contact_id = p_contact_id and account_id = p_actor_id
      and expires_at > statement_timestamp() and consumed_at is null
    for update;
  end if;

  if v_invitation.id is not null then
    v_outcome := 'ineligible';
    perform 1 from public.workspace_members
    where ws_id = p_ws_id and user_id = p_actor_id for share;
    if found and private.can_attach_group_manager_account(
      p_ws_id, p_contact_id, v_invitation.invited_by, p_actor_id
    ) and exists (
      select 1 from public.workspace_members
      where ws_id = p_ws_id and user_id = v_invitation.invited_by
    ) and (
      public.has_workspace_permission(p_ws_id, v_invitation.invited_by, 'update_users')
      and public.has_workspace_permission(p_ws_id, v_invitation.invited_by, 'view_users_private_info')
      and public.has_workspace_permission(p_ws_id, v_invitation.invited_by, 'view_users_public_info')
    ) and not exists (
      select 1 from public.workspace_user_linked_users
      where ws_id = p_ws_id and virtual_user_id = p_contact_id
    ) then
      perform set_config('audit.override_auth_uid', p_actor_id::text, true);
      perform set_config('app.contact_group_manager_link_appointer', v_invitation.invited_by::text, true);
      if v_invitation.replacement_profile_id is null then
        insert into public.workspace_user_linked_users
          (ws_id, virtual_user_id, platform_user_id)
        values (p_ws_id, p_contact_id, p_actor_id)
        on conflict (platform_user_id, ws_id) do nothing;
        if found then v_outcome := 'linked'; end if;
      else
        perform 1
        from public.workspace_users source
        join public.workspace_user_linked_users links
          on links.virtual_user_id = source.id and links.ws_id = source.ws_id
        join private.contact_account_provisioned_profiles provisioned
          on provisioned.ws_id = links.ws_id
          and provisioned.account_id = links.platform_user_id
          and provisioned.profile_id = links.virtual_user_id
        where source.ws_id = p_ws_id
          and source.id = v_invitation.replacement_profile_id
          and links.platform_user_id = p_actor_id
        for update of source, links, provisioned;

        if found then
          v_merge_result := private.merge_workspace_users_for_actor(
            v_invitation.replacement_profile_id, p_contact_id, p_ws_id,
            v_invitation.invited_by
          );
          if (v_merge_result->>'success')::boolean then
            if not exists (
              select 1 from public.workspace_user_linked_users
              where ws_id = p_ws_id and virtual_user_id = p_contact_id
                and platform_user_id = p_actor_id
            ) then
              raise exception 'Consented contact merge did not transfer the account';
            end if;
            v_outcome := 'linked';
          end if;
        end if;
      end if;
      perform set_config('app.contact_group_manager_link_appointer', coalesce(v_previous_appointer, ''), true);
      perform set_config('audit.override_auth_uid', coalesce(v_previous_actor, ''), true);
    end if;

    update private.contact_account_link_invitations
    set consumed_at = statement_timestamp() where id = v_invitation.id;
  end if;

  insert into private.contact_account_link_audit
    (ws_id, contact_id, actor_id, outcome, invitation_id, account_id, invited_by, merge_result)
  values (p_ws_id, p_contact_id, p_actor_id, v_outcome,
    v_invitation.id, v_invitation.account_id, v_invitation.invited_by,
    case when v_outcome = 'linked' then v_merge_result end);
  return v_outcome;
end;
$$;

revoke all on function private.confirm_contact_account_link(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.confirm_contact_account_link(uuid,uuid,uuid,uuid) review=service-role-contact-account-link
grant execute on function private.confirm_contact_account_link(uuid, uuid, uuid, uuid) to service_role;

create or replace function private.unlink_contact_account_link(
  p_ws_id uuid, p_contact_id uuid, p_account_id uuid, p_actor_id uuid
) returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_previous_actor text := current_setting('audit.override_auth_uid', true);
  v_unlinked boolean;
begin
  if p_actor_id is null or (
    p_actor_id is distinct from p_account_id and not (
      exists (
        select 1 from public.workspace_members
        where ws_id = p_ws_id and user_id = p_actor_id
      ) and coalesce(
        public.has_workspace_permission(p_ws_id, p_actor_id, 'update_users'),
        false
      )
    )
  ) then
    raise exception 'Insufficient permissions' using errcode = '42501';
  end if;

  perform 1 from public.workspace_users
  where id = p_contact_id and ws_id = p_ws_id for update;
  if not found then return 'ineligible'; end if;

  perform set_config('audit.override_auth_uid', p_actor_id::text, true);
  delete from public.workspace_user_linked_users
  where ws_id = p_ws_id and virtual_user_id = p_contact_id
    and platform_user_id = p_account_id;
  v_unlinked := found;
  perform set_config('audit.override_auth_uid', coalesce(v_previous_actor, ''), true);
  if not v_unlinked then return 'ineligible'; end if;

  insert into private.contact_account_link_audit
    (ws_id, contact_id, actor_id, account_id, outcome)
  values (p_ws_id, p_contact_id, p_actor_id, p_account_id, 'unlinked');
  return 'unlinked';
end;
$$;

revoke all on function private.unlink_contact_account_link(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.unlink_contact_account_link(uuid,uuid,uuid,uuid) review=service-role-contact-account-link
grant execute on function private.unlink_contact_account_link(uuid, uuid, uuid, uuid)
  to service_role;
