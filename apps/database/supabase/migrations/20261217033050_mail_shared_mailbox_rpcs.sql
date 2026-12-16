-- Audited, permission-checked SECURITY DEFINER RPCs for first-class shared
-- mailbox lifecycle (create, delete) and member management (add/update, remove).

-- Create a first-class shared mailbox on tuturuuu.com with the verified root
-- admin actor as initial owner, recording both mail_mailbox_audit and mail_events.
create or replace function private.create_shared_mailbox(
  p_actor_id uuid,
  p_address text,
  p_display_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  normalized_address text := lower(btrim(coalesce(p_address, '')));
  local_part text;
  resolved_display_name text;
  managed_domain private.mail_domains%rowtype;
  employee_route jsonb;
  created_mailbox private.mail_mailboxes%rowtype;
  created_member private.mail_mailbox_members%rowtype;
  audit_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('employee-address-reservations', 0));

  if not private.mail_admin_actor_verified(p_actor_id) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  if length(normalized_address) > 254
    or normalized_address !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@tuturuuu[.]com$'
    or length(split_part(normalized_address, '@', 1)) > 64
  then
    return jsonb_build_object('error', 'invalid_address');
  end if;

  select *
  into managed_domain
  from private.mail_domains
  where domain = 'tuturuuu.com'
    and canonical_domain_id is null
    and status = 'active'
    and verified_at is not null
  for share;

  if not found then
    return jsonb_build_object('error', 'domain_unavailable');
  end if;

  -- Never claim an employee-managed address or pending employee reservation.
  employee_route := private.employee_inbound_mailbox(normalized_address, managed_domain.id);
  if employee_route->'managed' is distinct from 'false'::jsonb then
    return jsonb_build_object('error', 'address_reserved');
  end if;

  if exists (
    select 1 from private.mail_mailboxes m where lower(m.address) = normalized_address
  ) then
    return jsonb_build_object('error', 'address_exists');
  end if;

  -- Never shadow an existing non-deleted personal Tuturuuu account (including
  -- temporarily banned or pending-confirmation accounts).
  if exists (
    select 1
    from auth.users u
    where lower(u.email) = normalized_address
      and u.deleted_at is null
      and u.is_anonymous is false
  ) then
    return jsonb_build_object('error', 'account_owns_address');
  end if;

  local_part := split_part(normalized_address, '@', 1);
  resolved_display_name := coalesce(nullif(btrim(coalesce(p_display_name, '')), ''), initcap(replace(local_part, '-', ' ')));
  if length(resolved_display_name) > 160 then
    return jsonb_build_object('error', 'invalid_display_name');
  end if;

  insert into private.mail_mailboxes (
    address,
    type,
    status,
    domain_id,
    display_name,
    sender_name,
    created_by
  ) values (
    normalized_address,
    'shared',
    'active',
    managed_domain.id,
    resolved_display_name,
    resolved_display_name,
    p_actor_id
  )
  returning * into created_mailbox;

  insert into private.mail_mailbox_members (
    mailbox_id,
    user_id,
    role,
    created_by
  ) values (
    created_mailbox.id,
    p_actor_id,
    'owner',
    p_actor_id
  )
  returning * into created_member;

  insert into private.mail_mailbox_audit (
    mailbox_id,
    address,
    actor_user_id,
    target_user_id,
    action,
    new_role,
    metadata
  ) values (
    created_mailbox.id,
    created_mailbox.address,
    p_actor_id,
    p_actor_id,
    'mailbox_created',
    'owner',
    jsonb_build_object('displayName', created_mailbox.display_name)
  )
  returning id into audit_id;

  insert into private.mail_events (
    mailbox_id,
    actor_user_id,
    event_type,
    payload
  ) values (
    created_mailbox.id,
    p_actor_id,
    'shared_mailbox_created',
    jsonb_build_object(
      'auditId', audit_id,
      'ownerUserId', p_actor_id
    )
  );

  return jsonb_build_object(
    'mailbox', to_jsonb(created_mailbox),
    'member', to_jsonb(created_member),
    'auditId', audit_id
  );
end;
$$;

revoke all on function private.create_shared_mailbox(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.create_shared_mailbox(uuid, text, text)
  to service_role;

-- Delete an active shared mailbox, reverting its address to catch-all (or
-- personal account) routing. Refuses if the mailbox is currently an active
-- domain catch-all destination or not a shared mailbox.
create or replace function private.delete_shared_mailbox(
  p_actor_id uuid,
  p_mailbox_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  mailbox private.mail_mailboxes%rowtype;
  actor_is_owner boolean := false;
  actor_is_root_admin boolean := false;
  audit_id uuid;
begin
  if p_actor_id is null or p_mailbox_id is null then
    return jsonb_build_object('error', 'invalid_input');
  end if;

  select *
  into mailbox
  from private.mail_mailboxes
  where id = p_mailbox_id
  for update;

  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  if mailbox.type <> 'shared' then
    return jsonb_build_object('error', 'not_shared_mailbox');
  end if;

  select exists (
    select 1
    from private.mail_mailbox_members mm
    where mm.mailbox_id = mailbox.id
      and mm.user_id = p_actor_id
      and mm.role = 'owner'
      and private.mail_user_is_readable_for_domain(p_actor_id, mailbox.domain_id)
  )
  into actor_is_owner;

  actor_is_root_admin := coalesce(private.mail_admin_actor_verified(p_actor_id), false);

  if not actor_is_owner and not actor_is_root_admin then
    return jsonb_build_object('error', 'forbidden');
  end if;

  if exists (
    select 1
    from private.mail_domains d
    where d.catch_all_mailbox_id = mailbox.id
    for share
  ) then
    return jsonb_build_object('error', 'catch_all_target');
  end if;

  if exists (
    select 1 from private.employee_mailbox_adoptions a where a.mailbox_id = mailbox.id
  ) or exists (
    select 1 from private.infrastructure_employees e where e.mailbox_id = mailbox.id
  ) then
    return jsonb_build_object('error', 'employee_mailbox');
  end if;

  insert into private.mail_mailbox_audit (
    mailbox_id,
    address,
    actor_user_id,
    action,
    metadata
  ) values (
    mailbox.id,
    mailbox.address,
    p_actor_id,
    'mailbox_deleted',
    jsonb_build_object('revertsToCatchAll', true)
  )
  returning id into audit_id;

  delete from private.mail_mailboxes where id = mailbox.id;

  return jsonb_build_object(
    'deleted', true,
    'mailboxId', mailbox.id,
    'address', mailbox.address,
    'auditId', audit_id
  );
end;
$$;

revoke all on function private.delete_shared_mailbox(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.delete_shared_mailbox(uuid, uuid)
  to service_role;

-- Permission-checked, audited add/update of a mailbox member.
-- Owners can manage all roles (including owner). Managers (admin) can manage
-- admin/sender/viewer but cannot grant/modify owner. Last owner/manager cannot
-- be demoted.
create or replace function private.upsert_mailbox_member_audited(
  p_actor_id uuid,
  p_mailbox_id uuid,
  p_target_user_id uuid,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  mailbox private.mail_mailboxes%rowtype;
  actor_role text;
  existing_role text;
  other_readable_owners integer := 0;
  other_readable_managers integer := 0;
  saved_member private.mail_mailbox_members%rowtype;
  audit_action text;
  audit_id uuid;
begin
  if p_actor_id is null or p_mailbox_id is null or p_target_user_id is null
    or p_role is null or p_role not in ('owner', 'admin', 'sender', 'viewer')
  then
    return jsonb_build_object('error', 'invalid_input');
  end if;

  select *
  into mailbox
  from private.mail_mailboxes
  where id = p_mailbox_id
  for update;

  if not found or mailbox.status <> 'active' then
    return jsonb_build_object('error', 'not_found');
  end if;

  if not private.mail_user_is_readable_for_domain(p_actor_id, mailbox.domain_id) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  if exists (
    select 1 from private.employee_mailbox_adoptions a where a.mailbox_id = mailbox.id for share
  ) or exists (
    select 1 from private.infrastructure_employees e where e.mailbox_id = mailbox.id for share
  ) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  select mm.role
  into actor_role
  from private.mail_mailbox_members mm
  where mm.mailbox_id = mailbox.id
    and mm.user_id = p_actor_id;

  if actor_role is null or actor_role not in ('owner', 'admin') then
    return jsonb_build_object('error', 'forbidden');
  end if;

  -- Only an owner can assign the owner role; personal mailboxes stay single-owner.
  if p_role = 'owner' and (actor_role <> 'owner' or mailbox.type <> 'shared') then
    return jsonb_build_object('error', 'forbidden');
  end if;

  -- Target must be an active, confirmed, readable account eligible for this domain.
  if not private.mail_user_is_readable_for_domain(p_target_user_id, mailbox.domain_id) then
    return jsonb_build_object('error', 'target_ineligible');
  end if;

  -- Distribution groups require an active personal mailbox on the same domain.
  if mailbox.metadata ? 'mail_group' and not exists (
    select 1
    from private.mail_mailboxes personal
    where personal.created_by = p_target_user_id
      and personal.type = 'personal'
      and personal.status = 'active'
      and personal.domain_id = mailbox.domain_id
  ) then
    return jsonb_build_object('error', 'target_ineligible');
  end if;

  select mm.role
  into existing_role
  from private.mail_mailbox_members mm
  where mm.mailbox_id = mailbox.id
    and mm.user_id = p_target_user_id
  for update;

  -- Only an owner of a shared mailbox may change an existing owner's role.
  if existing_role = 'owner' and (actor_role <> 'owner' or mailbox.type <> 'shared') then
    return jsonb_build_object('error', 'forbidden');
  end if;

  if existing_role is not null and existing_role <> p_role and mailbox.type = 'shared' then
    select
      count(*) filter (
        where mm.role = 'owner'
          and private.mail_user_is_readable_for_domain(mm.user_id, mailbox.domain_id)
      )::integer,
      count(*) filter (
        where mm.role in ('owner', 'admin')
          and private.mail_user_is_readable_for_domain(mm.user_id, mailbox.domain_id)
      )::integer
    into other_readable_owners, other_readable_managers
    from private.mail_mailbox_members mm
    where mm.mailbox_id = mailbox.id
      and mm.user_id <> p_target_user_id;

    if existing_role = 'owner' and p_role <> 'owner' and other_readable_owners < 1 then
      return jsonb_build_object('error', 'last_owner');
    end if;

    if existing_role in ('owner', 'admin')
      and p_role not in ('owner', 'admin')
      and other_readable_managers < 1
    then
      return jsonb_build_object('error', 'last_manager');
    end if;
  end if;

  if existing_role is null then
    insert into private.mail_mailbox_members (
      mailbox_id,
      user_id,
      role,
      created_by
    ) values (
      mailbox.id,
      p_target_user_id,
      p_role,
      p_actor_id
    )
    returning * into saved_member;
    audit_action := 'member_added';
  else
    update private.mail_mailbox_members
    set role = p_role
    where mailbox_id = mailbox.id
      and user_id = p_target_user_id
    returning * into saved_member;
    audit_action := 'member_role_updated';
  end if;

  insert into private.mail_mailbox_audit (
    mailbox_id,
    address,
    actor_user_id,
    target_user_id,
    action,
    previous_role,
    new_role
  ) values (
    mailbox.id,
    mailbox.address,
    p_actor_id,
    p_target_user_id,
    audit_action,
    existing_role,
    p_role
  )
  returning id into audit_id;

  insert into private.mail_events (
    mailbox_id,
    actor_user_id,
    event_type,
    payload
  ) values (
    mailbox.id,
    p_actor_id,
    audit_action,
    jsonb_build_object(
      'auditId', audit_id,
      'targetUserId', p_target_user_id,
      'previousRole', existing_role,
      'newRole', p_role
    )
  );

  return jsonb_build_object(
    'member', to_jsonb(saved_member),
    'auditId', audit_id
  );
end;
$$;

revoke all on function private.upsert_mailbox_member_audited(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.upsert_mailbox_member_audited(uuid, uuid, uuid, text)
  to service_role;

-- Permission-checked, audited removal of a mailbox member.
-- Refuses removing the last member, last owner, last manager, or last readable
-- member of a catch-all destination.
create or replace function private.remove_mailbox_member_audited(
  p_actor_id uuid,
  p_mailbox_id uuid,
  p_target_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  mailbox private.mail_mailboxes%rowtype;
  actor_role text;
  target_role text;
  target_readable boolean := false;
  is_catch_all boolean := false;
  other_total integer := 0;
  other_readable integer := 0;
  other_readable_owners integer := 0;
  other_readable_managers integer := 0;
  audit_id uuid;
begin
  if p_actor_id is null or p_mailbox_id is null or p_target_user_id is null then
    return jsonb_build_object('error', 'invalid_input');
  end if;

  select *
  into mailbox
  from private.mail_mailboxes
  where id = p_mailbox_id
  for update;

  if not found or mailbox.status <> 'active' then
    return jsonb_build_object('error', 'not_found');
  end if;

  if not private.mail_user_is_readable_for_domain(p_actor_id, mailbox.domain_id) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  select mm.role
  into actor_role
  from private.mail_mailbox_members mm
  where mm.mailbox_id = mailbox.id
    and mm.user_id = p_actor_id;

  if actor_role is null or actor_role not in ('owner', 'admin') then
    return jsonb_build_object('error', 'forbidden');
  end if;

  select mm.role
  into target_role
  from private.mail_mailbox_members mm
  where mm.mailbox_id = mailbox.id
    and mm.user_id = p_target_user_id
  for update;

  if target_role is null then
    return jsonb_build_object('error', 'not_found');
  end if;

  -- Only an owner of a shared mailbox may remove another owner.
  if target_role = 'owner' and (actor_role <> 'owner' or mailbox.type <> 'shared') then
    return jsonb_build_object('error', 'forbidden');
  end if;

  select exists (
    select 1
    from private.mail_domains d
    where d.catch_all_enabled
      and d.catch_all_mailbox_id = mailbox.id
    for share
  )
  into is_catch_all;

  select
    count(*)::integer,
    count(*) filter (
      where private.mail_user_is_readable_for_domain(mm.user_id, mailbox.domain_id)
    )::integer,
    count(*) filter (
      where mm.role = 'owner'
        and private.mail_user_is_readable_for_domain(mm.user_id, mailbox.domain_id)
    )::integer,
    count(*) filter (
      where mm.role in ('owner', 'admin')
        and private.mail_user_is_readable_for_domain(mm.user_id, mailbox.domain_id)
    )::integer
  into
    other_total,
    other_readable,
    other_readable_owners,
    other_readable_managers
  from private.mail_mailbox_members mm
  where mm.mailbox_id = mailbox.id
    and mm.user_id <> p_target_user_id;

  target_readable := private.mail_user_is_readable_for_domain(p_target_user_id, mailbox.domain_id);

  if is_catch_all and target_readable and other_readable < 1 then
    return jsonb_build_object('error', 'last_catch_all_reader');
  end if;

  if mailbox.type = 'shared' then
    if other_total < 1 or (target_readable and other_readable < 1) then
      return jsonb_build_object('error', 'last_member');
    end if;

    if target_role = 'owner' and target_readable and other_readable_owners < 1 then
      return jsonb_build_object('error', 'last_owner');
    end if;

    if target_role in ('owner', 'admin') and target_readable and other_readable_managers < 1 then
      return jsonb_build_object('error', 'last_manager');
    end if;
  end if;

  delete from private.mail_mailbox_members
  where mailbox_id = mailbox.id
    and user_id = p_target_user_id;

  insert into private.mail_mailbox_audit (
    mailbox_id,
    address,
    actor_user_id,
    target_user_id,
    action,
    previous_role
  ) values (
    mailbox.id,
    mailbox.address,
    p_actor_id,
    p_target_user_id,
    'member_removed',
    target_role
  )
  returning id into audit_id;

  insert into private.mail_events (
    mailbox_id,
    actor_user_id,
    event_type,
    payload
  ) values (
    mailbox.id,
    p_actor_id,
    'member_removed',
    jsonb_build_object(
      'auditId', audit_id,
      'targetUserId', p_target_user_id,
      'previousRole', target_role
    )
  );

  return jsonb_build_object(
    'removed', true,
    'auditId', audit_id
  );
end;
$$;

revoke all on function private.remove_mailbox_member_audited(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.remove_mailbox_member_audited(uuid, uuid, uuid)
  to service_role;
