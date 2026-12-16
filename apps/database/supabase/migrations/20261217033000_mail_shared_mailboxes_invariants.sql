-- First-class shared mailbox invariants, catch-all reader guards, and audited
-- membership/lifecycle RPCs. Enforces that no active shared mailbox or active
-- catch-all destination can ever be left without an active readable member.

create table private.mail_mailbox_audit (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null,
  address text not null,
  actor_user_id uuid references public.users(id) on delete set null,
  target_user_id uuid references public.users(id) on delete set null,
  action text not null check (
    action in (
      'mailbox_created',
      'mailbox_deleted',
      'mailbox_converted_shared',
      'member_added',
      'member_role_updated',
      'member_removed'
    )
  ),
  previous_role text check (
    previous_role is null or previous_role in ('owner', 'admin', 'sender', 'viewer')
  ),
  new_role text check (
    new_role is null or new_role in ('owner', 'admin', 'sender', 'viewer')
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);

create index mail_mailbox_audit_mailbox_created_idx
  on private.mail_mailbox_audit (mailbox_id, created_at desc);

create index mail_mailbox_audit_address_created_idx
  on private.mail_mailbox_audit (lower(address), created_at desc);

alter table private.mail_mailbox_audit enable row level security;
revoke all on table private.mail_mailbox_audit
  from public, anon, authenticated, service_role;
grant select on table private.mail_mailbox_audit to service_role;

-- An account can read mail only while its Auth identity is confirmed, active,
-- non-anonymous, not deleted, and not banned.
-- tuturuuu: no-grant (internal)
create or replace function private.mail_user_is_readable(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = p_user_id
      and u.email is not null
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and u.is_anonymous is false
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
  );
$$;

revoke all on function private.mail_user_is_readable(uuid)
  from public, anon, authenticated, service_role;

-- Matches the live apps/mail access boundary: mailboxes on tuturuuu.com are
-- readable only by verified active @tuturuuu.com staff accounts; other managed
-- domains require an active confirmed readable Auth user.
-- tuturuuu: no-grant (internal)
create or replace function private.mail_user_is_readable_for_domain(
  p_user_id uuid,
  p_domain_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from auth.users u
    join private.mail_domains d on d.id = p_domain_id
    where u.id = p_user_id
      and u.email is not null
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and u.is_anonymous is false
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
      and (
        d.domain <> 'tuturuuu.com'
        or (
          lower(u.email) ~ '^[^[:space:]@]+@tuturuuu[.]com$'
          and private.staff_identity_verified(u.id)
        )
      )
  );
$$;

revoke all on function private.mail_user_is_readable_for_domain(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function private.mail_mailbox_readable_counts(p_mailbox_ids uuid[])
returns table (
  mailbox_id uuid,
  total_member_count integer,
  readable_member_count integer,
  readable_owner_count integer,
  readable_manager_count integer
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  with targets as (
    select distinct id as mailbox_id
    from unnest(coalesce(p_mailbox_ids, '{}'::uuid[])) as id
  )
  select
    t.mailbox_id,
    count(mm.user_id)::integer as total_member_count,
    count(mm.user_id) filter (
      where mm.user_id is not null
        and mb.id is not null
        and private.mail_user_is_readable_for_domain(mm.user_id, mb.domain_id)
    )::integer as readable_member_count,
    count(mm.user_id) filter (
      where mm.role = 'owner'
        and mb.id is not null
        and private.mail_user_is_readable_for_domain(mm.user_id, mb.domain_id)
    )::integer as readable_owner_count,
    count(mm.user_id) filter (
      where mm.role in ('owner', 'admin')
        and mb.id is not null
        and private.mail_user_is_readable_for_domain(mm.user_id, mb.domain_id)
    )::integer as readable_manager_count
  from targets t
  left join private.mail_mailboxes mb
    on mb.id = t.mailbox_id
  left join private.mail_mailbox_members mm
    on mm.mailbox_id = t.mailbox_id
  group by t.mailbox_id;
$$;

revoke all on function private.mail_mailbox_readable_counts(uuid[])
  from public, anon, authenticated, service_role;
grant execute on function private.mail_mailbox_readable_counts(uuid[])
  to service_role;

-- Resolves an exact confirmed, active Auth user by login email. When
-- p_domain_id is supplied, also enforces domain readability (e.g. verified
-- staff identity for tuturuuu.com). Returns 0 rows if ineligible or ambiguous.
create or replace function private.find_confirmed_readable_user_by_email(
  p_email text,
  p_domain_id uuid default null
)
returns table (
  user_id uuid,
  email text,
  display_name text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  normalized text := lower(btrim(coalesce(p_email, '')));
  matched_id uuid;
begin
  if normalized = '' or length(normalized) > 254 or position('@' in normalized) <= 1 then
    return;
  end if;

  begin
    select u.id into strict matched_id
    from auth.users u
    where lower(u.email) = normalized
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and u.is_anonymous is false
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
      and (
        p_domain_id is null
        or private.mail_user_is_readable_for_domain(u.id, p_domain_id)
      );
  exception
    when no_data_found or too_many_rows then
      return;
  end;

  return query
  select
    u.id as user_id,
    lower(u.email) as email,
    coalesce(p.display_name, '') as display_name
  from auth.users u
  join public.users p on p.id = u.id
  where u.id = matched_id;
end;
$$;

revoke all on function private.find_confirmed_readable_user_by_email(text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.find_confirmed_readable_user_by_email(text, uuid)
  to service_role;

-- Extend employee_inbound_mailbox with a machine-readable `reason` field so
-- inbound routing can route only `preflight` and `offboarded` addresses to
-- catch-all while failing closed on active-employee integrity/suspension anomalies.
create or replace function private.employee_inbound_mailbox(p_email text, p_domain_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  canonical_email text := lower(btrim(p_email));
  employee private.infrastructure_employees%rowtype;
  mailbox private.mail_mailboxes%rowtype;
begin
  select * into employee from private.infrastructure_employees where staff_email = canonical_email;
  if not found then
    -- A retained preflight intent reserves inbound routing before Auth INSERT.
    if exists (select 1 from private.employee_creation_intents where staff_email = canonical_email) then
      return jsonb_build_object('managed', true, 'mailbox', null, 'reason', 'preflight');
    end if;
    return jsonb_build_object('managed', false);
  end if;
  if employee.lifecycle_state in ('pending', 'provisioned') then
    return jsonb_build_object('managed', true, 'mailbox', null, 'reason', 'provisioning');
  end if;
  if employee.lifecycle_state <> 'active' then
    return jsonb_build_object('managed', true, 'mailbox', null, 'reason', 'offboarded');
  end if;
  if not exists (
    select 1 from auth.users
    where id = employee.user_id
      and email = canonical_email
      and email_confirmed_at is not null
      and raw_app_meta_data -> 'employee_onboarding' = 'true'::jsonb
      and (banned_until is null or banned_until <= now())
  ) then
    return jsonb_build_object('managed', true, 'mailbox', null, 'reason', 'suspended');
  end if;
  select * into mailbox
  from private.mail_mailboxes
  where id = employee.mailbox_id
    and address = canonical_email
    and domain_id = p_domain_id
    and type = 'personal'
    and status = 'active'
    and created_by = employee.user_id
    and display_name = employee.managed_name
    and sender_name = employee.managed_name;
  if not found
    or not exists (select 1 from private.mail_domains where id = p_domain_id and domain = 'tuturuuu.com' and status = 'active')
    or not exists (select 1 from private.mail_mailbox_members where mailbox_id = mailbox.id and user_id = employee.user_id and role = 'owner')
    or exists (select 1 from private.mail_mailbox_members where mailbox_id = mailbox.id and user_id <> employee.user_id)
  then
    return jsonb_build_object('managed', true, 'mailbox', null, 'reason', 'integrity');
  end if;
  return jsonb_build_object('managed', true, 'mailbox', to_jsonb(mailbox), 'reason', 'active');
end;
$$;

revoke all on function private.employee_inbound_mailbox(text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.employee_inbound_mailbox(text, uuid)
  to service_role;

-- Enforce DB-level zero-orphan invariants on private.mail_mailbox_members:
-- 1. Any active catch-all destination mailbox must always retain >= 1 active
--    readable member.
-- 2. Any active shared mailbox must always retain >= 1 member (and >= 1 active
--    readable owner/manager whenever one exists). Removing the last member is
--    refused; deleting the mailbox row itself cascades cleanly after the
--    catch-all restriction check.
-- tuturuuu: no-grant (trigger)
create or replace function private.enforce_mail_mailbox_member_invariants()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  mailbox private.mail_mailboxes%rowtype;
  is_catch_all boolean := false;
  other_total integer := 0;
  other_readable integer := 0;
  other_readable_owners integer := 0;
  other_readable_managers integer := 0;
  old_readable boolean := false;
  new_readable boolean := false;
  remaining_total integer := 0;
  remaining_readable integer := 0;
  remaining_readable_owners integer := 0;
  remaining_readable_managers integer := 0;
begin
  select *
  into mailbox
  from private.mail_mailboxes
  where id = old.mailbox_id
  for update;

  -- Parent mailbox is already being deleted via ON DELETE CASCADE.
  if not found then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if mailbox.status <> 'active' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  select exists (
    select 1
    from private.mail_domains d
    where d.catch_all_enabled
      and d.catch_all_mailbox_id = old.mailbox_id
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
  where mm.mailbox_id = old.mailbox_id
    and mm.id <> old.id;

  old_readable := private.mail_user_is_readable_for_domain(old.user_id, mailbox.domain_id);

  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.mailbox_id <> old.mailbox_id) then
    remaining_total := other_total;
    remaining_readable := other_readable;
    remaining_readable_owners := other_readable_owners;
    remaining_readable_managers := other_readable_managers;
  else
    new_readable := private.mail_user_is_readable_for_domain(new.user_id, mailbox.domain_id);
    remaining_total := other_total + 1;
    remaining_readable := other_readable + case when new_readable then 1 else 0 end;
    remaining_readable_owners :=
      other_readable_owners
      + case when new.role = 'owner' and new_readable then 1 else 0 end;
    remaining_readable_managers :=
      other_readable_managers
      + case when new.role in ('owner', 'admin') and new_readable then 1 else 0 end;
  end if;

  if is_catch_all and old_readable and remaining_readable < 1 then
    raise exception 'Cannot remove the last readable member of an active catch-all mailbox'
      using errcode = '23514';
  end if;

  if mailbox.type = 'shared' then
    if remaining_total < 1 then
      raise exception 'Cannot remove the last member of an active shared mailbox; delete the mailbox or add another member first'
        using errcode = '23514';
    end if;

    if old_readable and remaining_readable < 1 then
      raise exception 'Cannot remove the last readable member of an active shared mailbox; delete the mailbox or add another member first'
        using errcode = '23514';
    end if;

    if old.role = 'owner' and old_readable and remaining_readable_owners < 1 then
      raise exception 'Cannot remove or demote the last owner of an active shared mailbox'
        using errcode = '23514';
    end if;

    if old.role in ('owner', 'admin') and old_readable and remaining_readable_managers < 1 then
      raise exception 'Cannot remove or demote the last manager of an active shared mailbox'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_mail_mailbox_member_invariants()
  from public, anon, authenticated, service_role;

drop trigger if exists enforce_mail_mailbox_member_invariants on private.mail_mailbox_members;
create trigger enforce_mail_mailbox_member_invariants
  before delete or update of role, mailbox_id, user_id
  on private.mail_mailbox_members
  for each row execute function private.enforce_mail_mailbox_member_invariants();

-- Strengthen catch-all domain validation so an enabled catch-all destination
-- must also have >= 1 active readable member.
-- tuturuuu: no-grant (trigger)
create or replace function private.enforce_mail_domain_catch_all_target()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  actor_id uuid;
  previous_settings jsonb;
  new_settings jsonb;
  database_maintenance boolean :=
    pg_has_role(session_user, 'postgres', 'MEMBER')
    and coalesce(nullif(current_setting('role', true), 'none'), session_user::text)
      not in ('service_role', 'authenticated', 'anon', 'authenticator');
begin
  if tg_op = 'UPDATE' and new.catch_all_domain_id is distinct from old.catch_all_domain_id
     and not database_maintenance then
    raise exception 'Catch-all destination domains are managed through migrations' using errcode = '42501';
  end if;

  if new.catch_all_domain_id is not null and (
    new.domain <> 'tutur3u.com' or not exists (
      select 1 from private.mail_domains
      where id = new.catch_all_domain_id and domain = 'tuturuuu.com'
    )
  ) then
    raise exception 'catch-all destination domain is not authorized' using errcode = '23514';
  end if;

  if new.catch_all_mailbox_id is not null and not exists (
    select 1 from private.mail_mailboxes as mailbox
    where mailbox.id = new.catch_all_mailbox_id
      and mailbox.status = 'active'
      and (
        mailbox.domain_id = coalesce(new.canonical_domain_id, new.id)
        or mailbox.domain_id = new.catch_all_domain_id
      )
    for share
  ) then
    raise exception 'catch-all mailbox must be active and belong to the authorized destination domain'
      using errcode = '23514';
  end if;

  if new.catch_all_enabled and (
    new.catch_all_mailbox_id is null or not exists (
      select 1
      from private.mail_mailbox_members mm
      join private.mail_mailboxes target_mb on target_mb.id = mm.mailbox_id
      where mm.mailbox_id = new.catch_all_mailbox_id
        and private.mail_user_is_readable_for_domain(mm.user_id, target_mb.domain_id)
    )
  ) then
    raise exception 'catch-all mailbox must have at least one active readable member'
      using errcode = '23514';
  end if;

  new_settings := jsonb_build_object(
    'enabled', new.catch_all_enabled,
    'target_mailbox_id', new.catch_all_mailbox_id,
    'auto_draft_enabled', new.catch_all_auto_draft_enabled
  );
  if tg_op = 'UPDATE' then
    previous_settings := jsonb_build_object(
      'enabled', old.catch_all_enabled,
      'target_mailbox_id', old.catch_all_mailbox_id,
      'auto_draft_enabled', old.catch_all_auto_draft_enabled
    );
  else
    previous_settings := '{"enabled":false,"target_mailbox_id":null,"auto_draft_enabled":false}'::jsonb;
  end if;
  if new_settings = previous_settings then
    return new;
  end if;

  -- Allow database-owner maintenance and migrations outside PostgREST.
  if database_maintenance then
    return new;
  end if;

  actor_id := nullif(current_setting('tuturuuu.mail_catch_all_actor', true), '')::uuid;
  if actor_id is null or not exists (
    select 1 from public.workspace_members
    where ws_id = '00000000-0000-0000-0000-000000000000'
      and user_id = actor_id and type = 'MEMBER'
    for share
  ) then
    raise exception 'Root workspace admin required' using errcode = '42501';
  end if;
  insert into private.mail_catch_all_audit (domain_id, actor_id, previous_settings, new_settings)
  values (new.id, actor_id, previous_settings, new_settings);

  return new;
end;
$$;

revoke all on function private.enforce_mail_domain_catch_all_target()
  from public, anon, authenticated, service_role;
