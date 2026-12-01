create table private.mail_admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  address text not null,
  mailbox_id uuid,
  member_id uuid,
  operation text not null check (operation in ('inspect', 'grant', 'ensure_owner')),
  created_at timestamptz not null default clock_timestamp()
);
alter table private.mail_admin_audit enable row level security;
revoke all on table private.mail_admin_audit from public, anon, authenticated, service_role;

-- The operator must be a verified, active Tuturuuu staff account with root admin
-- access. The Auth row is share-locked until commit, so a ban or deletion
-- cannot land between this check and the write that depends on it.
-- tuturuuu: no-grant (internal)
create function private.mail_admin_actor_verified(p_actor uuid)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  root_id constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if p_actor is null
    or not coalesce(public.is_org_member(p_actor, root_id), false)
    or not coalesce(public.has_workspace_permission(root_id, p_actor, 'admin'), false)
  then
    return false;
  end if;

  perform 1 from auth.users u
  where u.id = p_actor and u.email ~ '^[^[:space:]@]+@tuturuuu[.]com$'
    and u.deleted_at is null and u.is_anonymous is false
    and (u.banned_until is null or u.banned_until <= statement_timestamp())
    and private.staff_identity_verified(u.id)
  for share of u;
  return found;
end;
$$;
revoke all on function private.mail_admin_actor_verified(uuid)
  from public, anon, authenticated, service_role;

create function private.mail_admin_operation(
  p_actor uuid,
  p_operation text,
  p_address text,
  p_member text default null,
  p_apply boolean default false,
  p_ensure_owner boolean default false
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  managed_domain private.mail_domains%rowtype;
  mailbox private.mail_mailboxes%rowtype;
  employee_route jsonb;
  member record;
  resolved_member_id uuid;
  existing_role text;
  members jsonb;
  delivery_modes jsonb;
  observed_addresses text[];
  routing jsonb;
  inserted boolean;
  provisioned boolean := false;
  resolved_role text := case when p_ensure_owner then 'owner' else 'viewer' end;
begin
  -- Prevent new employee reservations or Auth address changes during apply.
  -- Taken before the operator's Auth row lock: the Auth statement trigger takes
  -- the advisory lock first, so the same order avoids a lock inversion.
  if p_apply is true then
    perform pg_advisory_xact_lock(hashtextextended('employee-address-reservations', 0));
  end if;

  if not private.mail_admin_actor_verified(p_actor) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  -- The local part mirrors the mail_mailboxes_normalized_address constraint.
  if p_address is null or length(p_address) > 254
    or p_address !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@tuturuuu[.]com$'
    or length(split_part(p_address, '@', 1)) > 64
    or p_operation is null or p_operation not in ('inspect', 'grant')
    or p_apply is null or p_ensure_owner is null
    or (p_operation = 'inspect' and (p_apply or p_ensure_owner or p_member is not null))
    or (p_operation = 'grant' and (p_member is null or length(p_member) > 254))
  then
    return jsonb_build_object('error', 'invalid_input');
  end if;

  -- Apply locks managed identity and state in domain, then mailbox order.
  select * into managed_domain from private.mail_domains
    where domain = 'tuturuuu.com' and canonical_domain_id is null
    for share;
  if not found then
    return jsonb_build_object('error', 'domain_unavailable');
  end if;

  if p_operation = 'inspect' then
    employee_route := private.employee_inbound_mailbox(p_address, managed_domain.id);
    select * into mailbox from private.mail_mailboxes
      where lower(address) = p_address and domain_id = managed_domain.id;
    select coalesce(jsonb_agg(jsonb_build_object('userId', user_id, 'role', role)
      order by user_id), '[]'::jsonb)
    into members from private.mail_mailbox_members where mailbox_id = mailbox.id;

    select jsonb_agg(jsonb_build_object(
      'domain', ingress.domain, 'inboundProvider', ingress.inbound_provider,
      'mode', case
        when ingress.status <> 'active' or managed_domain.status <> 'active'
          then 'disabled'
        when ingress.catch_all_enabled and exists (
          select 1 from private.mail_mailboxes target
          where target.id = ingress.catch_all_mailbox_id and target.status = 'active'
            and target.domain_id in (managed_domain.id, ingress.catch_all_domain_id)
        ) then 'exact_and_catch_all'
        else 'exact_only'
      end
    ) order by (ingress.id = managed_domain.id) desc, ingress.domain),
      array_agg(split_part(p_address, '@', 1) || '@' || ingress.domain)
    into delivery_modes, observed_addresses
    from private.mail_domains ingress
    where ingress.id = managed_domain.id
      or ingress.canonical_domain_id = managed_domain.id;

    -- Inbound jobs report transport-level state. Multi-recipient SES jobs can
    -- succeed for one address while another has no proven delivery.
    select coalesce(jsonb_agg(jsonb_build_object(
      'stage', outcome.stage, 'provider', outcome.provider,
      'outcome', outcome.status, 'at', outcome.at
    ) order by outcome.at desc, outcome.stage, outcome.id), '[]'::jsonb)
    into routing
    from (
      select * from (
        select 'job' as stage, j.provider, j.status,
          coalesce(j.processed_at, j.updated_at) as at, j.id
        from private.mail_inbound_jobs j
        where j.receipt_recipients @> array[p_address]
          and j.provider in ('cloudflare', 'ses')
          and j.created_at >= statement_timestamp() - interval '30 days'
        order by at desc, j.id limit 20
      ) jobs
      union all
      select * from (
        select 'delivery' as stage, m.provider, m.delivery_route as status,
          m.received_at as at, m.id
        from private.mail_messages m
        where lower(m.observed_recipient) = any(observed_addresses)
          and m.envelope_to = p_address and m.direction = 'inbound'
          and m.provider in ('cloudflare', 'ses') and m.delivery_route in ('exact', 'catch_all')
          and m.received_at >= statement_timestamp() - interval '30 days'
        order by at desc, m.id limit 20
      ) deliveries
      order by at desc, stage, id limit 20
    ) outcome;

    insert into private.mail_admin_audit (actor_id, address, mailbox_id, operation)
    values (p_actor, p_address, mailbox.id, 'inspect');

    return jsonb_build_object(
      'address', p_address, 'domainStatus', managed_domain.status, 'deliveryModes', delivery_modes,
      'employeeRoute', case
        when employee_route->'managed' = 'false'::jsonb then 'unmanaged'
        when jsonb_typeof(employee_route->'mailbox') = 'object' then 'active'
        else 'unavailable'
      end,
      'mailbox', case when mailbox.id is not null then jsonb_build_object(
        'id', mailbox.id, 'status', mailbox.status, 'type', mailbox.type,
        'ownerIds', coalesce((select jsonb_agg(entry->'userId')
          from jsonb_array_elements(members) entry where entry->>'role' = 'owner'), '[]'::jsonb),
        'members', members
      ) end,
      'recentRouting', routing
    );
  end if;

  if managed_domain.status <> 'active' or managed_domain.verified_at is null then
    return jsonb_build_object('error', 'domain_unavailable');
  end if;

  if p_apply then
    select * into mailbox from private.mail_mailboxes
      where lower(address) = p_address
      for update;
    -- Every writer lock is held: re-verify the operator against current Auth
    -- and role state before any decision or write that depends on it.
    if not private.mail_admin_actor_verified(p_actor) then
      return jsonb_build_object('error', 'forbidden');
    end if;
  else
    select * into mailbox from private.mail_mailboxes
      where lower(address) = p_address;
  end if;
  -- Employee ingress requires one owner and no delegates. Leave its lifecycle
  -- and pending reservations to the employee administration service.
  employee_route := private.employee_inbound_mailbox(p_address, managed_domain.id);
  if employee_route->'managed' is distinct from 'false'::jsonb then
    return jsonb_build_object('error', 'employee_mailbox');
  end if;
  if mailbox.id is null and not p_ensure_owner then
    return jsonb_build_object('error', 'mailbox_not_found');
  end if;
  -- Employee mailboxes keep their sole owner on every grant, whatever the
  -- address lookup says: a record bound to an employee or an adoption is never
  -- extended with delegates.
  if mailbox.id is not null and (
    exists (select 1 from private.employee_mailbox_adoptions a where a.mailbox_id = mailbox.id for share)
    or exists (select 1 from private.infrastructure_employees e where e.mailbox_id = mailbox.id for share)
  ) then
    return jsonb_build_object('error', 'employee_mailbox');
  end if;
  -- A grant cannot restore a disabled, archived, or orphaned personal mailbox.
  if mailbox.id is not null and (
    mailbox.domain_id <> managed_domain.id or mailbox.status <> 'active' or mailbox.archived_at is not null
    or (not p_ensure_owner and mailbox.type = 'personal' and not exists (
      select 1 from private.mail_mailbox_members owner_membership
      join auth.users owner_user on owner_user.id = owner_membership.user_id
      where owner_membership.mailbox_id = mailbox.id and owner_membership.role = 'owner'
        and owner_user.id = mailbox.created_by and lower(owner_user.email) = p_address
        and owner_user.email_confirmed_at is not null and owner_user.deleted_at is null
        and owner_user.is_anonymous is false and coalesce(owner_user.email_change, '') = ''
        and (owner_user.banned_until is null or owner_user.banned_until <= statement_timestamp())
      for share of owner_membership, owner_user
    ))
  ) then
    return jsonb_build_object('error', 'mailbox_ineligible');
  end if;

  -- A personal mailbox with any owner other than its creator is ambiguous.
  if mailbox.id is not null and mailbox.type = 'personal' and exists (
    select 1 from private.mail_mailbox_members o
    where o.mailbox_id = mailbox.id and o.role = 'owner'
      and o.user_id is distinct from mailbox.created_by
    for share
  ) then
    return jsonb_build_object('error', 'owner_conflict');
  end if;

  -- An exact Auth ID or verified login email only. A name, mailbox alias,
  -- unconfirmed email, or multiple matching Auth rows never resolves an account.
  begin
    if p_member ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select id into strict resolved_member_id from auth.users where id = p_member::uuid;
    else
      select id into strict resolved_member_id from auth.users where lower(email) = p_member;
    end if;
  exception
    when no_data_found then return jsonb_build_object('error', 'member_not_found');
    when too_many_rows then return jsonb_build_object('error', 'member_ambiguous');
  end;

  select u.id, lower(u.email) as email, profile.display_name into member
  from auth.users u
  join public.users profile on profile.id = u.id
  where u.id = resolved_member_id
    and (u.id::text = p_member or lower(u.email) = p_member)
    and u.email ~ '^[^[:space:]@]+@tuturuuu[.]com$'
    and u.deleted_at is null and u.is_anonymous is false and coalesce(u.email_change, '') = ''
    and (u.banned_until is null or u.banned_until <= statement_timestamp())
    and private.staff_identity_verified(u.id)
  for share of u, profile;
  if not found then
    return jsonb_build_object('error', 'member_ineligible');
  end if;

  if p_ensure_owner then
    if member.email <> p_address then
      return jsonb_build_object('error', 'owner_address_mismatch');
    end if;

    if mailbox.id is null and not p_apply then
      return jsonb_build_object(
        'address', p_address, 'mailboxId', null, 'memberId', member.id,
        'dryRun', true, 'role', 'owner', 'outcome', 'would_provision'
      );
    end if;

    if mailbox.id is null then
      -- The unique address may have been claimed by another Mail entry point.
      -- In that case lock and revalidate the winner using the same guard.
      insert into private.mail_mailboxes (
        address, type, status, domain_id, created_by, display_name, sender_name
      ) values (
        p_address, 'personal', 'active', managed_domain.id, member.id,
        coalesce(nullif(btrim(member.display_name), ''), split_part(p_address, '@', 1)),
        coalesce(nullif(btrim(member.display_name), ''), split_part(p_address, '@', 1))
      )
      on conflict (lower(address)) do nothing
      returning * into mailbox;
      provisioned := found;
      if not provisioned then
        select * into mailbox from private.mail_mailboxes
          where lower(address) = p_address and domain_id = managed_domain.id
          for update;
      end if;
    end if;

    -- An existing record needs positive ownership evidence. Never repurpose
    -- a shared mailbox or one with any conflicting membership.
    if mailbox.id is null or mailbox.domain_id <> managed_domain.id
      or mailbox.type <> 'personal' or mailbox.status <> 'active'
      or mailbox.archived_at is not null or mailbox.created_by is distinct from member.id
      or mailbox.metadata ? 'mail_group'
      or exists (
        select 1 from private.employee_mailbox_adoptions a where a.mailbox_id = mailbox.id
      )
      or exists (
        select 1 from private.mail_mailbox_members m
        where m.mailbox_id = mailbox.id and (m.user_id <> member.id or m.role <> 'owner')
        for share
      )
    then
      return jsonb_build_object('error', 'owner_conflict');
    end if;
  end if;

  -- Mail groups admit only a member with their own active exact personal mailbox.
  if mailbox.metadata ? 'mail_group' and not exists (
    select 1 from private.mail_mailboxes personal
    where lower(personal.address) = member.email and personal.created_by = member.id
      and personal.domain_id = managed_domain.id and personal.type = 'personal'
      and personal.status = 'active' and personal.archived_at is null
    for share
  ) then
    return jsonb_build_object('error', 'member_ineligible');
  end if;

  if p_apply then
    insert into private.mail_mailbox_members (mailbox_id, user_id, role, created_by)
    values (mailbox.id, member.id, resolved_role, p_actor)
    on conflict (mailbox_id, user_id) do nothing
    returning true into inserted;

    if inserted then
      existing_role := resolved_role;
      if p_ensure_owner then
        perform private.link_personal_mailbox_workspaces(mailbox.id);
      end if;
      insert into private.mail_admin_audit (actor_id, address, mailbox_id, member_id, operation)
      values (p_actor, p_address, mailbox.id, member.id,
        case when p_ensure_owner then 'ensure_owner' else 'grant' end);
    end if;
  end if;

  if existing_role is null then
    select role into existing_role from private.mail_mailbox_members
    where mailbox_id = mailbox.id and user_id = member.id
    for share;
    if p_apply and existing_role is null then
      -- An independent removal raced the apply. The caller can inspect and reconcile.
      raise exception using errcode = '40001', message = 'Mailbox membership changed concurrently';
    end if;
  end if;

  return jsonb_build_object(
    'address', p_address, 'mailboxId', mailbox.id, 'memberId', member.id,
    'dryRun', not p_apply, 'role', coalesce(existing_role, resolved_role),
    'outcome', case when provisioned then 'provisioned' when inserted then 'granted'
      when existing_role is not null then 'already_member' else 'would_grant' end
  );
end;
$$;
revoke all on function private.mail_admin_operation(uuid, text, text, text, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function private.mail_admin_operation(uuid, text, text, text, boolean, boolean)
  to service_role;
