create table private.external_app_login_events (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  provider text not null check (provider = 'google'),
  authenticated_at timestamptz not null
);
alter table private.external_app_login_events enable row level security;
revoke all on private.external_app_login_events from public, anon, authenticated, service_role;

create function public.read_external_app_google_flow(p_code text)
returns uuid language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select user_id from auth.flow_state
  where auth_code = p_code and provider_type = 'google'
    and authentication_method = 'oauth';
$$;
revoke all on function public.read_external_app_google_flow(text) from public, anon, authenticated;
grant execute on function public.read_external_app_google_flow(text) to service_role;

create function public.record_external_app_google_login(p_user_id uuid, p_session_id uuid)
returns void language sql security definer set search_path = pg_catalog, pg_temp
as $$
  insert into private.external_app_login_events (session_id, provider, authenticated_at)
  select session.id, 'google', claims.created_at
  from auth.sessions session
  join auth.mfa_amr_claims claims on claims.session_id = session.id
  where session.id = p_session_id and session.user_id = p_user_id
    and claims.authentication_method = 'oauth'
    and session.created_at >= statement_timestamp() - interval '60 seconds'
  order by claims.created_at
  limit 1
  on conflict (session_id) do nothing;
$$;
revoke all on function public.record_external_app_google_login(uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_external_app_google_login(uuid, uuid) to service_role;

create table private.external_app_session_cutoffs (
  user_id uuid references auth.users(id) on delete cascade,
  ws_id uuid not null,
  revoked_at timestamptz not null,
  primary key (user_id, ws_id)
);
alter table private.external_app_session_cutoffs enable row level security;
revoke all on private.external_app_session_cutoffs from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (trigger)
create function private.fence_external_sessions_on_member_removal()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  insert into private.external_app_session_cutoffs(user_id, ws_id, revoked_at)
  select actor.id, old.ws_id, clock_timestamp() from auth.users actor where actor.id = old.user_id
  on conflict (user_id, ws_id) do update
    set revoked_at = greatest(excluded.revoked_at, private.external_app_session_cutoffs.revoked_at);
  return old;
end;
$$;
revoke all on function private.fence_external_sessions_on_member_removal()
from public, anon, authenticated, service_role;

create trigger fence_external_sessions_on_member_removal
after delete on public.workspace_members
for each row execute function private.fence_external_sessions_on_member_removal();

create function public.get_external_app_session_state(
  p_user_id uuid, p_session_id uuid, p_workspace_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'role', member.type,
    'sessionExpiresAt', session.not_after,
    'roleIds', array(
      select roles.id
      from public.workspace_role_members memberships
      join public.workspace_roles roles on roles.id = memberships.role_id
      where roles.ws_id = member.ws_id and memberships.user_id = member.user_id
      order by roles.id
    ),
    'authentication', coalesce(
      (select jsonb_build_object('provider', event.provider, 'authenticatedAt', event.authenticated_at)
       from private.external_app_login_events event where event.session_id = session.id), (
      select jsonb_build_object(
        'provider', claims.authentication_method,
        'authenticatedAt', claims.created_at
      )
      from auth.mfa_amr_claims claims
      where claims.session_id = session.id
        and claims.authentication_method in ('password', 'magiclink')
      order by claims.created_at
      limit 1
    ))
  )
  from auth.sessions session
  join auth.users actor on actor.id = session.user_id
  left join public.workspace_members member
    on member.user_id = actor.id and member.ws_id = p_workspace_id
  where session.id = p_session_id and actor.id = p_user_id and actor.deleted_at is null
    and (session.not_after is null or session.not_after > statement_timestamp())
    and (actor.banned_until is null or actor.banned_until <= statement_timestamp())
    and not exists (
      select from private.external_app_session_cutoffs cutoff
      where cutoff.user_id = actor.id and cutoff.ws_id = p_workspace_id
        and cutoff.revoked_at >= session.created_at
    );
$$;

revoke all on function public.get_external_app_session_state(uuid, uuid, uuid)
from public, anon, authenticated;
grant execute on function public.get_external_app_session_state(uuid, uuid, uuid)
to service_role;

create function public.revoke_external_app_origin_session(p_user_id uuid, p_session_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  with revoked as (
    delete from auth.sessions
    where id = p_session_id and user_id = p_user_id
    returning id
  )
  select exists (select from revoked);
$$;

revoke all on function public.revoke_external_app_origin_session(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.revoke_external_app_origin_session(uuid, uuid)
to service_role;
