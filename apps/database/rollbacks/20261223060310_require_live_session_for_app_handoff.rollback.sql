-- Rollback of 20261223060310_require_live_session_for_app_handoff.sql.
-- Restores both generate_cross_app_token overloads of 20261027151020 and drops
-- the session check. Both keep the grants they have.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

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

drop function if exists private.assert_cross_app_live_session(uuid);

commit;
