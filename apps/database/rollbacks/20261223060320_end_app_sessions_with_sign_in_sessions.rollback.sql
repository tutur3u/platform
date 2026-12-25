-- Rollback of 20261223060320_end_app_sessions_with_sign_in_sessions.sql.
-- Put back the web release that does not ask private.app_session_may_renew
-- first; without the function every renewal answers "temporarily unavailable".
-- Handoffs and command line sessions that were revoked stay revoked.
-- The times in private.app_session_ends are lost, also for a later second
-- migration: app sessions from before them can renew until they expire. Copy
-- the table first if they are to count again.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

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

drop trigger end_app_sessions_on_password_change on auth.users;
drop trigger end_app_sessions_on_password_reset on auth.users;
drop function private.end_app_sessions_on_password_change();
drop function private.end_app_sessions(uuid);
drop function private.app_session_may_renew(uuid, timestamptz);
drop table private.app_session_ends;

commit;
