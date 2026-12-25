-- An app handoff is made only for a sign-in session that still exists.
-- Both generate_cross_app_token overloads check it; generate_cross_app_token_pkce
-- mints through the five-argument one, so it is covered too. Everything else in
-- the two functions is unchanged from 20261027151020, and so are their grants.
-- A refusal uses SQLSTATE 28000 with the message 'Sign-in session has ended'.
-- Rollback: apps/database/rollbacks/20261223060310_require_live_session_for_app_handoff.rollback.sql

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- tuturuuu: no-grant (internal)
create or replace function private.assert_cross_app_live_session(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Handoffs of one account share this lock. Work that ends sessions can take
  -- it exclusively, so a handoff is made before the end or not at all. The
  -- lookup below is a new statement and sees what was committed meanwhile.
  perform pg_advisory_xact_lock_shared(
    hashtextextended('cross_app_live_session:' || p_user_id::text, 0)
  );

  if not exists (
    select 1
    from auth.sessions s
    where s.id::text = auth.jwt() ->> 'session_id'
      and s.user_id = p_user_id
      and (s.not_after is null or s.not_after > clock_timestamp())
  ) then
    raise exception 'Sign-in session has ended'
      using errcode = '28000';
  end if;
end;
$$;

revoke all on function private.assert_cross_app_live_session(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.generate_cross_app_token(
  p_user_id uuid,
  p_origin_app text,
  p_target_app text,
  p_expiry_seconds integer default 300
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_token text;
  v_caller uuid;
  v_lifetime integer;
begin
  v_caller := auth.uid();

  if v_caller is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;

  if p_user_id is distinct from v_caller then
    raise exception 'Cannot generate cross-app token for another user'
      using errcode = '42501';
  end if;

  perform private.assert_cross_app_live_session(v_caller);
  perform private.assert_cross_app_token_apps(p_origin_app, p_target_app);
  v_lifetime := private.cross_app_token_lifetime_seconds(
    p_origin_app,
    p_expiry_seconds
  );
  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into private.cross_app_tokens (
    user_id,
    token,
    expires_at,
    origin_app,
    target_app,
    session_data
  ) values (
    p_user_id,
    v_token,
    now() + (v_lifetime * interval '1 second'),
    p_origin_app,
    p_target_app,
    private.cross_app_verified_session_data(p_user_id, null)
  );

  return v_token;
end;
$$;

create or replace function public.generate_cross_app_token(
  p_user_id uuid,
  p_origin_app text,
  p_target_app text,
  p_expiry_seconds integer,
  p_session_data jsonb
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_token text;
  v_caller uuid;
  v_lifetime integer;
begin
  v_caller := auth.uid();

  if v_caller is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;

  if p_user_id is distinct from v_caller then
    raise exception 'Cannot generate cross-app token for another user'
      using errcode = '42501';
  end if;

  perform private.assert_cross_app_live_session(v_caller);
  perform private.assert_cross_app_token_apps(p_origin_app, p_target_app);
  v_lifetime := private.cross_app_token_lifetime_seconds(
    p_origin_app,
    p_expiry_seconds
  );
  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into private.cross_app_tokens (
    user_id,
    token,
    expires_at,
    origin_app,
    target_app,
    session_data
  ) values (
    p_user_id,
    v_token,
    now() + (v_lifetime * interval '1 second'),
    p_origin_app,
    p_target_app,
    private.cross_app_verified_session_data(p_user_id, p_session_data)
  );

  return v_token;
end;
$$;

revoke all on function public.generate_cross_app_token(uuid, text, text, integer)
  from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.generate_cross_app_token(uuid,text,text,integer) review=live-session-handoff
grant execute on function public.generate_cross_app_token(uuid, text, text, integer)
  to authenticated;
revoke all on function public.generate_cross_app_token(uuid, text, text, integer, jsonb)
  from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.generate_cross_app_token(uuid,text,text,integer,jsonb) review=live-session-handoff
grant execute on function public.generate_cross_app_token(uuid, text, text, integer, jsonb)
  to authenticated;
