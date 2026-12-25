-- Ending a sign-in session also ends the app and command line sessions of the
-- account. "End session", "End all other sessions" and a changed password write
-- one time per account. An app session issued before that time, or within two
-- minutes after it, is not renewed. An ordinary sign-out writes nothing.
-- The web routes ask private.app_session_may_renew before they renew, so this
-- migration goes live before the web release that uses it.
-- Rollback: apps/database/rollbacks/20261223060320_end_app_sessions_with_sign_in_sessions.rollback.sql

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- One row per account that ever ended sessions, with the latest time only. It
-- serves this one purpose, is written to no log and goes with the account.
create table private.app_session_ends (
  user_id uuid primary key references auth.users (id) on delete cascade,
  ended_at timestamptz not null
);

alter table private.app_session_ends enable row level security;
alter table private.app_session_ends force row level security;
revoke all on table private.app_session_ends
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.end_app_sessions(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  -- private.assert_cross_app_live_session holds this lock shared while it makes
  -- a handoff. A handoff is therefore made before the end and revoked below, or
  -- after it by a session that still exists.
  perform pg_advisory_xact_lock(
    hashtextextended('cross_app_live_session:' || p_user_id::text, 0)
  );

  insert into private.app_session_ends as e (user_id, ended_at)
  values (p_user_id, clock_timestamp())
  on conflict (user_id) do update
    set ended_at = greatest(e.ended_at, excluded.ended_at);

  update private.cross_app_tokens t
  set is_revoked = true
  where t.user_id = p_user_id
    and t.used_at is null
    and t.is_revoked = false
    and t.expires_at > now();

  update private.cli_sessions s
  set revoked_at = clock_timestamp(), revoked_reason = 'user'
  where s.user_id = p_user_id
    and s.revoked_at is null
    and s.expires_at > now();
end;
$$;

revoke all on function private.end_app_sessions(uuid)
  from public, anon, authenticated, service_role;

-- The two minutes cover work that began before the end: an app makes its own
-- token after the web answered, and a login registers after its code was used.
create function private.app_session_may_renew(
  p_user_id uuid,
  p_issued_at timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select p_user_id is not null
    and p_issued_at is not null
    and not exists (
      select 1
      from private.app_session_ends e
      where e.user_id = p_user_id
        and p_issued_at <= e.ended_at + interval '120 seconds'
    );
$$;

revoke all on function private.app_session_may_renew(uuid, timestamptz)
  from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant) service role only; the renewal routes verify the signed refresh token first
grant execute on function private.app_session_may_renew(uuid, timestamptz)
  to service_role;

-- A changed password ends sessions no matter which client or server set it.
-- The sign-in service can also store the same password anew during an ordinary
-- sign-in, when it encrypts it with another key. That is not a change. It then
-- writes a value that starts with '{' and no other column of the account except
-- updated_at, while a real change also resets confirmation_token. So the first
-- trigger takes every plain or removed value, the second every real change.
-- An account without a password has either no value or an empty one, and the
-- first sign-in through another provider turns one into the other.
-- tuturuuu: no-grant (internal)
create function private.end_app_sessions_on_password_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.end_app_sessions(new.id);
  return null;
end;
$$;

revoke all on function private.end_app_sessions_on_password_change()
  from public, anon, authenticated, service_role;

create trigger end_app_sessions_on_password_change
  after update of encrypted_password on auth.users
  for each row
  when (
    nullif(old.encrypted_password, '')
      is distinct from nullif(new.encrypted_password, '')
    and coalesce(left(new.encrypted_password, 1), '') <> '{'
  )
  execute function private.end_app_sessions_on_password_change();

create trigger end_app_sessions_on_password_reset
  after update of confirmation_token on auth.users
  for each row
  when (
    nullif(old.encrypted_password, '')
      is distinct from nullif(new.encrypted_password, '')
  )
  execute function private.end_app_sessions_on_password_change();

-- Unchanged from 20261027021000 except for the call of private.end_app_sessions.
create or replace function public.revoke_user_session(
  target_user_id uuid,
  session_id text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  session_found boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and (auth.uid() is null or auth.uid() is distinct from revoke_user_session.target_user_id) then
    raise exception 'Unauthorized access to sessions' using errcode = '42501';
  end if;

  select exists (
    select 1
    from auth.sessions s
    where s.id = revoke_user_session.session_id::uuid
      and s.user_id = revoke_user_session.target_user_id
  ) into session_found;

  if not session_found then
    raise exception 'Session not found or unauthorized';
  end if;

  perform private.end_app_sessions(revoke_user_session.target_user_id);

  delete from auth.sessions s
  where s.id = revoke_user_session.session_id::uuid
    and s.user_id = revoke_user_session.target_user_id;

  return true;
end;
$$;

create or replace function public.revoke_all_other_sessions(user_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  current_session_id text;
  revoked_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and (auth.uid() is null or auth.uid() is distinct from revoke_all_other_sessions.user_id) then
    raise exception 'Unauthorized access to sessions' using errcode = '42501';
  end if;

  current_session_id := auth.jwt() ->> 'session_id';

  perform private.end_app_sessions(revoke_all_other_sessions.user_id);

  delete from auth.sessions s
  where s.user_id = revoke_all_other_sessions.user_id
    and (
      current_session_id is null
      or current_session_id = ''
      or s.id::text <> current_session_id
    );

  get diagnostics revoked_count = row_count;

  return revoked_count;
end;
$$;

revoke all on function public.revoke_user_session(uuid, text) from public, anon, authenticated;
revoke all on function public.revoke_all_other_sessions(uuid) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.revoke_user_session(uuid,text) review=own-sessions-only
grant execute on function public.revoke_user_session(uuid, text) to authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.revoke_all_other_sessions(uuid) review=own-sessions-only
grant execute on function public.revoke_all_other_sessions(uuid) to authenticated, service_role;
