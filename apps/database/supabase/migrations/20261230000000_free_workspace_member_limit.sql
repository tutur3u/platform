-- At most 50 full members in a workspace on the Free plan. The rule sits on
-- workspace_members, so every way to join meets it. It is installed switched
-- off. Nobody is removed: only a new full member needs a free place. Guests
-- need none.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.free_member_limit (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  max_members integer not null default 50 check (max_members > 0)
);
insert into private.free_member_limit default values;
comment on table private.free_member_limit is
  'One row: whether the member limit of the Free plan applies, and how high it is.';

create table private.free_member_limit_exceptions (
  ws_id uuid primary key references public.workspaces (id) on delete cascade,
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);
comment on table private.free_member_limit_exceptions is
  'Workspaces the member limit of the Free plan does not apply to. Kept as data, never in code.';

alter table private.free_member_limit enable row level security;
alter table private.free_member_limit_exceptions enable row level security;
revoke all on private.free_member_limit, private.free_member_limit_exceptions
  from public, anon, authenticated, service_role;

-- The one answer to "does this account need a place?". Joining and counting
-- both ask it, so a change here changes both.
-- tuturuuu: no-grant (internal)
create function private.needs_free_member_place(
  p_ws_id uuid,
  p_user_id uuid,
  p_type public.workspace_member_type
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select p_type = 'MEMBER'::public.workspace_member_type
$$;
revoke all on function private.needs_free_member_place(
  uuid, uuid, public.workspace_member_type
) from public, anon, authenticated, service_role;

-- The limit of this workspace, or null when none applies: the switch is off,
-- the workspace is personal, internal or an exception, or it has a paid plan.
-- A trial, a late payment and a review grant count as paid, and so does an
-- older paid subscription next to a newer free one.
-- tuturuuu: no-grant (internal)
create function private.free_member_limit_of(p_ws_id uuid)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select setting.max_members
  from private.free_member_limit setting
  join public.workspaces workspace on workspace.id = p_ws_id
  where setting.enabled
    and workspace.personal is not true
    and workspace.id <> '00000000-0000-0000-0000-000000000000'::uuid
    and not exists (
      select 1 from private.free_member_limit_exceptions exception
      where exception.ws_id = p_ws_id
    )
    and not exists (
      select 1
      from public.workspace_subscriptions subscription
      join private.workspace_subscription_products product
        on product.id = subscription.product_id
      where subscription.ws_id = p_ws_id
        and subscription.status in ('active', 'trialing', 'past_due')
        and product.tier <> 'FREE'::public.workspace_product_tier
    )
    and not exists (
      select 1
      from private.workspace_review_plan_grants review
      where review.ws_id = p_ws_id
        and review.revoked_at is null
        and review.created_at <= pg_catalog.statement_timestamp()
        and review.expires_at > pg_catalog.statement_timestamp()
    )
$$;
revoke all on function private.free_member_limit_of(uuid)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.free_member_places_used(p_ws_id uuid)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select pg_catalog.count(*)::integer
  from public.workspace_members member
  where member.ws_id = p_ws_id
    and private.needs_free_member_place(member.ws_id, member.user_id, member.type)
$$;
revoke all on function private.free_member_places_used(uuid)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (trigger)
create function private.enforce_free_member_limit()
returns trigger
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_limit integer;
begin
  if not private.needs_free_member_place(new.ws_id, new.user_id, new.type) then
    return new;
  end if;

  -- An account that already holds a place keeps it.
  if tg_op = 'UPDATE' and old.ws_id = new.ws_id
    and private.needs_free_member_place(old.ws_id, old.user_id, old.type) then
    return new;
  end if;

  if private.free_member_limit_of(new.ws_id) is null then
    return new;
  end if;

  -- The creator, also after an ownership transfer, always belongs.
  if exists (
    select 1 from public.workspaces workspace
    where workspace.id = new.ws_id and workspace.creator_id = new.user_id
  ) then
    return new;
  end if;

  -- A repeated insert meets the primary key and adds nobody.
  if tg_op = 'INSERT' and exists (
    select 1 from public.workspace_members member
    where member.ws_id = new.ws_id and member.user_id = new.user_id
  ) then
    return new;
  end if;

  -- One newcomer at a time per workspace, until the transaction ends. The
  -- statements below run after the wait, so they see who came first and a plan
  -- bought meanwhile.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.ws_id::text, 81450)
  );
  v_limit := private.free_member_limit_of(new.ws_id);
  if v_limit is not null
    and private.free_member_places_used(new.ws_id) >= v_limit then
    raise exception 'FREE_MEMBER_LIMIT_REACHED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_free_member_limit()
  from public, anon, authenticated, service_role;

create trigger trg_enforce_free_member_limit
  before insert or update of ws_id, user_id, type on public.workspace_members
  for each row execute function private.enforce_free_member_limit();

-- For the server: the limit, the places used, and the open invitations that
-- would need a place. No row means that no limit applies.
create function private.get_free_member_places(p_ws_id uuid)
returns table (max_members integer, used integer, pending integer)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select applied.max_members,
    private.free_member_places_used(p_ws_id),
    (
      (
        select pg_catalog.count(*) from public.workspace_invites invite
        where invite.ws_id = p_ws_id
          and private.needs_free_member_place(p_ws_id, invite.user_id, invite.type)
      ) + (
        select pg_catalog.count(*) from public.workspace_email_invites invite
        where invite.ws_id = p_ws_id
          and private.needs_free_member_place(p_ws_id, null, invite.type)
      )
    )::integer
  from (select private.free_member_limit_of(p_ws_id) as max_members) applied
  where applied.max_members is not null
$$;
revoke all on function private.get_free_member_places(uuid)
  from public, anon, authenticated;
grant execute on function private.get_free_member_places(uuid) to service_role;
