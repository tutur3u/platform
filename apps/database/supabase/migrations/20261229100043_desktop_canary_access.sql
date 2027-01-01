-- Who may use the Canary version of the desktop app.
-- Accounts with a confirmed address of exactly tuturuuu.com may, unless the
-- address is blocked. Everybody else needs an invitation from a root
-- administrator and accepts it themselves while signed in. It gives Canary only.
-- Nothing here belongs to a client role: the servers check the signed-in person
-- and call these functions with that person's ID.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Every ID a request ever brought along, and nothing else about it: no person,
-- no date, no kind. Invitations and blocks are deleted for good, and a late
-- repeat of such a request still can't bring an address back.
create table private.canary_used_ids (id uuid primary key);

create table private.canary_invitations (
  id uuid primary key,
  email text not null check (
    email = lower(btrim(email)) and length(email) between 3 and 320
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
    and split_part(email, '@', 2) <> 'tuturuuu.com'
  ),
  -- The account that accepted. Deleting the account deletes the row.
  user_id uuid references auth.users (id) on delete cascade,
  invited_at timestamptz not null,
  ends_at timestamptz not null,
  -- Until then it can be accepted, and afterwards used.
  open_until timestamptz not null,
  accepted_at timestamptz,
  ended_at timestamptz,
  constraint canary_invitations_acceptance
    check ((user_id is null) = (accepted_at is null)),
  constraint canary_invitations_length
    check (ends_at > invited_at and ends_at <= invited_at + interval '1 year'),
  constraint canary_invitations_open
    check (open_until > invited_at and open_until <= ends_at)
);
comment on table private.canary_invitations is
'People from outside who were invited to Canary. Rows go within 90 days after their end, or with the account.';
create unique index canary_invitations_one_open
  on private.canary_invitations (email) where ended_at is null;
create index canary_invitations_user on private.canary_invitations (user_id);
create index canary_invitations_newest
  on private.canary_invitations (invited_at desc, id desc);

create table private.canary_blocks (
  id uuid primary key,
  email text not null check (
    email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@tuturuuu[.]com$'
  ),
  blocked_at timestamptz not null,
  lifted_at timestamptz
);
comment on table private.canary_blocks is
'Addresses of the team that may not use Canary. Rows go within 90 days after the block was lifted.';
create unique index canary_blocks_one_open
  on private.canary_blocks (email) where lifted_at is null;

alter table private.canary_used_ids enable row level security;
alter table private.canary_invitations enable row level security;
alter table private.canary_blocks enable row level security;
revoke all on private.canary_used_ids, private.canary_invitations,
  private.canary_blocks
from public, anon, authenticated, service_role;

-- Is the person a root administrator right now?
-- tuturuuu: no-grant (internal)
create function private.canary_is_manager(p_actor uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from public.workspace_members member
    where member.ws_id = '00000000-0000-0000-0000-000000000000'
      and member.user_id = p_actor and member.type = 'MEMBER'
  ) and public.has_workspace_permission(
    '00000000-0000-0000-0000-000000000000', p_actor, 'admin'
  ) is true
$$;
revoke all on function private.canary_is_manager(uuid)
from public, anon, authenticated, service_role;

-- Ends a change unless a root administrator makes it. At least one source of
-- the right has to be locked here, so it can't be taken away before the change
-- is saved. It comes before every other lock.
-- tuturuuu: no-grant (internal)
create function private.canary_require_manager(p_actor uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_root constant uuid := '00000000-0000-0000-0000-000000000000';
  v_member boolean;
  v_held boolean;
begin
  -- The account first, as when it is deleted, so the two can't block each other.
  perform 1 from auth.users where id = p_actor for key share;
  perform 1 from public.workspace_members
  where ws_id = v_root and user_id = p_actor and type = 'MEMBER' for share;
  v_member := found;
  perform 1 from public.workspaces
  where id = v_root and creator_id = p_actor for share;
  v_held := found;
  perform 1 from public.workspace_role_members held
  join public.workspace_role_permissions granted on granted.role_id = held.role_id
  where held.user_id = p_actor and granted.ws_id = v_root
    and granted.permission = 'admin' and granted.enabled
  for share;
  v_held := v_held or found;
  perform 1 from public.workspace_default_permissions
  where ws_id = v_root and permission = 'admin' and member_type = 'MEMBER'
    and enabled
  for share;
  v_held := v_held or found;
  if not (v_member and v_held and private.canary_is_manager(p_actor)) then
    raise exception 'CANARY_NOT_ALLOWED' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.canary_require_manager(uuid)
from public, anon, authenticated, service_role;

-- What an administrator sees of one invitation.
-- tuturuuu: no-grant (internal)
create function private.canary_invitation_view(
  p_row private.canary_invitations, p_now timestamptz
)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'id', p_row.id,
    'email', p_row.email,
    'state', case
      when p_row.ended_at is not null or p_row.open_until <= p_now then 'ended'
      when p_row.accepted_at is null then 'invited'
      else 'active'
    end,
    'invitedAt', p_row.invited_at,
    'acceptedAt', p_row.accepted_at,
    'openUntil', p_row.open_until,
    'endsAt', p_row.ends_at,
    'endedAt', case
      when p_row.ended_at is not null then p_row.ended_at
      when p_row.open_until <= p_now then p_row.open_until
    end
  )
$$;
revoke all on function private.canary_invitation_view(private.canary_invitations, timestamptz)
from public, anon, authenticated, service_role;

-- Takes an ID that no request had before.
-- tuturuuu: no-grant (internal)
create function private.canary_use_id(p_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into private.canary_used_ids (id) values (p_id) on conflict do nothing;
  if not found then
    raise exception 'CANARY_ID_USED' using errcode = '23505';
  end if;
end;
$$;
revoke all on function private.canary_use_id(uuid)
from public, anon, authenticated, service_role;

-- The caller chooses the ID. Sending the same invitation again returns it, and
-- the same ID with other values is refused.
create function private.canary_invite(
  p_actor uuid, p_id uuid, p_email text, p_ends_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  v_email constant text := lower(btrim(p_email));
  v_now timestamptz;
  v_row private.canary_invitations;
begin
  if p_actor is null or p_id is null or v_email is null or p_ends_at is null then
    raise exception 'CANARY_INVALID' using errcode = '22023';
  end if;
  perform private.canary_require_manager(p_actor);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('canary:' || v_email, 0)
  );
  -- Read after every wait, so it is never older than an ending just saved.
  v_now := clock_timestamp();

  select * into v_row from private.canary_invitations where id = p_id;
  if found then
    if v_row.email = v_email and v_row.ends_at = p_ends_at then
      return private.canary_invitation_view(v_row, v_now);
    end if;
    raise exception 'CANARY_ID_USED' using errcode = '23505';
  end if;
  perform private.canary_use_id(p_id);

  -- One that ran out makes room for a new one.
  update private.canary_invitations set ended_at = open_until
  where email = v_email and ended_at is null and open_until <= v_now;
  if exists (
    select 1 from private.canary_invitations
    where email = v_email and ended_at is null
  ) then
    raise exception 'CANARY_ALREADY_INVITED' using errcode = '23505';
  end if;

  insert into private.canary_invitations
    (id, email, invited_at, ends_at, open_until)
  values (
    p_id, v_email, v_now, p_ends_at,
    least(p_ends_at, v_now + interval '30 days')
  )
  returning * into v_row;
  return private.canary_invitation_view(v_row, v_now);
end;
$$;

-- Ends exactly this invitation. A repeated call changes nothing, and can't
-- reach a newer invitation of the same person.
create function private.canary_end(p_actor uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row private.canary_invitations;
begin
  perform private.canary_require_manager(p_actor);
  perform 1 from private.canary_invitations where id = p_id for update;
  update private.canary_invitations
  set ended_at = least(open_until, clock_timestamp())
  where id = p_id and ended_at is null;
  select * into v_row from private.canary_invitations
  where id = p_id;
  return case when found
    then private.canary_invitation_view(v_row, clock_timestamp()) end;
end;
$$;

-- Deletes exactly this invitation, when the person asks for it.
create function private.canary_forget(p_actor uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.canary_require_manager(p_actor);
  perform 1 from private.canary_invitations where id = p_id for update;
  delete from private.canary_invitations where id = p_id;
end;
$$;

-- Stable: the right and the addresses are read at one moment, so somebody who
-- just lost the right can't see what was added afterwards.
create function private.canary_list(
  p_actor uuid, p_before timestamptz default null, p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  v_now constant timestamptz := clock_timestamp();
begin
  if not private.canary_is_manager(p_actor) then
    raise exception 'CANARY_NOT_ALLOWED' using errcode = '42501';
  end if;
  return (
    with due as (
      select invitation, invitation.invited_at, invitation.id
      from private.canary_invitations invitation
      where coalesce(invitation.ended_at, invitation.open_until)
          > v_now - interval '90 days'
        and (p_before is null
          or (invitation.invited_at, invitation.id) < (p_before, p_before_id))
      order by invitation.invited_at desc, invitation.id desc
      limit 26
    ), numbered as (
      select *, row_number() over (order by invited_at desc, id desc) as place
      from due
    )
    select jsonb_build_object(
      'items', coalesce(
        jsonb_agg(private.canary_invitation_view(invitation, v_now)
          order by place) filter (where place <= 25),
        '[]'::jsonb
      ),
      'more', count(*) > 25,
      'blocks', (
        select coalesce(jsonb_agg(
          jsonb_build_object('id', block.id, 'email', block.email,
            'blockedAt', block.blocked_at) order by block.email), '[]'::jsonb)
        from private.canary_blocks block where block.lifted_at is null
      )
    )
    from numbered
  );
end;
$$;

-- Refuses Canary to one address of the team, until the block is lifted.
create function private.canary_block(p_actor uuid, p_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_email constant text := lower(btrim(p_email));
  v_row private.canary_blocks;
begin
  if p_actor is null or p_id is null or v_email is null then
    raise exception 'CANARY_INVALID' using errcode = '22023';
  end if;
  perform private.canary_require_manager(p_actor);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('canary:' || v_email, 0)
  );
  select * into v_row from private.canary_blocks where id = p_id;
  if found and v_row.email = v_email then return; end if;
  perform private.canary_use_id(p_id);
  -- An address that is blocked already stays as it is. The ID is used all the
  -- same, so a late repeat of this request can't block it again.
  if not exists (
    select 1 from private.canary_blocks
    where email = v_email and lifted_at is null
  ) then
    insert into private.canary_blocks (id, email, blocked_at)
    values (p_id, v_email, clock_timestamp());
  end if;
end;
$$;

create function private.canary_unblock(p_actor uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.canary_require_manager(p_actor);
  perform 1 from private.canary_blocks where id = p_id for update;
  update private.canary_blocks
  set lifted_at = clock_timestamp()
  where id = p_id and lifted_at is null;
end;
$$;

-- The confirmed address of an account that may be used right now.
-- tuturuuu: no-grant (internal)
create function private.canary_address(p_user_id uuid)
returns text
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select lower(account.email) from auth.users account
  where account.id = p_user_id
    and account.email_confirmed_at is not null
    and account.is_anonymous is not true
    and account.deleted_at is null
    and (account.banned_until is null or account.banned_until <= clock_timestamp())
$$;
revoke all on function private.canary_address(uuid)
from public, anon, authenticated, service_role;

-- The decision for one request. It reads the account, the blocks and the
-- invitation at one moment and changes nothing.
create function private.canary_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select case
      when account.email ~ '^[^@[:space:]]+@tuturuuu[.]com$' then not exists (
        select 1 from private.canary_blocks
        where email = account.email and lifted_at is null
      )
      else exists (
        select 1 from private.canary_invitations
        where user_id = p_user_id and email = account.email
          and accepted_at is not null and ended_at is null
          and open_until > clock_timestamp()
      )
    end
    from (select private.canary_address(p_user_id) as email) account
    where account.email is not null
  ), false)
$$;

-- The open invitation of the signed-in person, for the page that asks them.
create function private.canary_my_invitation(p_user_id uuid)
returns jsonb
language sql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  select jsonb_build_object('id', id, 'endsAt', ends_at,
    'accepted', accepted_at is not null)
  from private.canary_invitations
  where email = private.canary_address(p_user_id)
    and (user_id is null or user_id = p_user_id)
    and ended_at is null and open_until > clock_timestamp()
$$;

-- The person says yes themselves. From here on the invitation belongs to this
-- account, and only while the account keeps the address.
create function private.canary_accept(p_user_id uuid, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  -- The account first, as when it is deleted, so the two can't block each other.
  perform 1 from auth.users where id = p_user_id for key share;
  -- The time is read after the wait for the entry, so a late yes stays late.
  perform 1 from private.canary_invitations where id = p_id for update;
  update private.canary_invitations
  set user_id = p_user_id, accepted_at = clock_timestamp(), open_until = ends_at
  where id = p_id and email = private.canary_address(p_user_id)
    and user_id is null and ended_at is null and open_until > clock_timestamp();
  if found then return true; end if;
  return exists (
    select 1 from private.canary_invitations
    where id = p_id and user_id = p_user_id and ended_at is null
      and email = private.canary_address(p_user_id)
      and open_until > clock_timestamp()
  );
end;
$$;

-- The person declines or stops. Their invitation goes at once.
create function private.canary_leave(p_user_id uuid, p_id uuid)
returns void
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  delete from private.canary_invitations
  where id = p_id and (user_id = p_user_id or (
    user_id is null and email = private.canary_address(p_user_id)
  ))
$$;

-- Deletes what is due, the oldest first and at most p_limit of each kind. Cron
-- Control calls it once a day. Nothing may stay longer than 90 days, so the last
-- ten are left for runs that fail. 'late' counts what is still there after 85
-- days and has to be zero.
create function private.canary_cleanup(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_invitations integer;
  v_blocks integer;
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'CANARY_INVALID' using errcode = '22023';
  end if;
  delete from private.canary_invitations where id in (
    select id from private.canary_invitations
    where coalesce(ended_at, open_until) <= clock_timestamp() - interval '80 days'
    order by coalesce(ended_at, open_until)
    limit p_limit
  );
  get diagnostics v_invitations = row_count;
  delete from private.canary_blocks where id in (
    select id from private.canary_blocks
    where lifted_at <= clock_timestamp() - interval '80 days'
    order by lifted_at
    limit p_limit
  );
  get diagnostics v_blocks = row_count;
  return jsonb_build_object(
    'invitations', v_invitations,
    'blocks', v_blocks,
    'late', (
      select count(*) from private.canary_invitations
      where coalesce(ended_at, open_until) <= clock_timestamp() - interval '85 days'
    ) + (
      select count(*) from private.canary_blocks
      where lifted_at <= clock_timestamp() - interval '85 days'
    )
  );
end;
$$;

revoke all on function private.canary_invite(uuid, uuid, text, timestamptz) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_invite(uuid,uuid,text,timestamptz) review=canary-access
grant execute on function private.canary_invite(uuid, uuid, text, timestamptz) to service_role;
revoke all on function private.canary_end(uuid, uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_end(uuid,uuid) review=canary-access
grant execute on function private.canary_end(uuid, uuid) to service_role;
revoke all on function private.canary_forget(uuid, uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_forget(uuid,uuid) review=canary-access
grant execute on function private.canary_forget(uuid, uuid) to service_role;
revoke all on function private.canary_list(uuid, timestamptz, uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_list(uuid,timestamptz,uuid) review=canary-access
grant execute on function private.canary_list(uuid, timestamptz, uuid) to service_role;
revoke all on function private.canary_block(uuid, uuid, text) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_block(uuid,uuid,text) review=canary-access
grant execute on function private.canary_block(uuid, uuid, text) to service_role;
revoke all on function private.canary_unblock(uuid, uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_unblock(uuid,uuid) review=canary-access
grant execute on function private.canary_unblock(uuid, uuid) to service_role;
revoke all on function private.canary_access(uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_access(uuid) review=canary-access
grant execute on function private.canary_access(uuid) to service_role;
revoke all on function private.canary_my_invitation(uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_my_invitation(uuid) review=canary-access
grant execute on function private.canary_my_invitation(uuid) to service_role;
revoke all on function private.canary_accept(uuid, uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_accept(uuid,uuid) review=canary-access
grant execute on function private.canary_accept(uuid, uuid) to service_role;
revoke all on function private.canary_leave(uuid, uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_leave(uuid,uuid) review=canary-access
grant execute on function private.canary_leave(uuid, uuid) to service_role;
revoke all on function private.canary_cleanup(integer) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.canary_cleanup(integer) review=canary-access
grant execute on function private.canary_cleanup(integer) to service_role;
