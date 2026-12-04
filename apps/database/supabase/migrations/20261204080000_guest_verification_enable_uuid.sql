create or replace function private.guest_verification_enable(
  p_product text,
  p_scope text,
  p_scope_id uuid,
  p_reason text,
  p_actor_user_id uuid,
  p_actor_email text,
  p_client text default 'api'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_email text;
  v_client text := coalesce(nullif(pg_catalog.btrim(p_client), ''), 'api');
  v_revoked_id uuid;
  v_revoked_count integer := 0;
  v_audit private.guest_verification_audit%rowtype;
begin
  if not private.is_verified_root_staff_operator(p_actor_user_id) then
    raise exception 'Verified Tuturuuu root staff membership required' using errcode = '42501';
  end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, '')))
  into v_email
  from auth.users u
  where u.id = p_actor_user_id;
  if p_product is null or p_product not in ('meet') then
    raise exception 'Unsupported guest verification product' using errcode = '22023';
  end if;
  if p_scope is null or p_scope not in ('product', 'workspace', 'room') then
    raise exception 'Invalid guest verification scope' using errcode = '22023';
  end if;
  if (p_scope = 'product' and p_scope_id is not null)
    or (p_scope in ('workspace', 'room') and p_scope_id is null) then
    raise exception 'Scope ID does not match scope kind' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 3 or pg_catalog.char_length(v_reason) > 500 then
    raise exception 'Reason must be between 3 and 500 characters' using errcode = '22023';
  end if;
  if coalesce(v_email, '') !~ '^[^@\s]+@tuturuuu\.com$' then
    raise exception 'Verified @tuturuuu.com email required' using errcode = '42501';
  end if;
  if v_client not in ('admin-ui', 'cli', 'api') then
    raise exception 'Invalid audit client' using errcode = '22023';
  end if;

  with updated as (
    update private.guest_verification_overrides
    set revoked_at = v_now,
        revoked_by = p_actor_user_id,
        revoke_reason = v_reason
    where product = p_product
      and scope = p_scope
      and scope_id is not distinct from p_scope_id
      and revoked_at is null
    returning id
  )
  select count(*)::integer, (array_agg(id order by id))[1]
  into v_revoked_count, v_revoked_id
  from updated;

  insert into private.guest_verification_audit (
    occurred_at,
    action,
    product,
    scope,
    scope_id,
    override_id,
    actor_user_id,
    actor_email,
    reason,
    expires_at,
    client
  )
  values (
    v_now,
    'enable',
    p_product,
    p_scope,
    p_scope_id,
    v_revoked_id,
    p_actor_user_id,
    v_email,
    v_reason,
    null,
    v_client
  )
  returning * into v_audit;

  return pg_catalog.jsonb_build_object(
    'verificationRequired', true,
    'revokedCount', v_revoked_count,
    'audit', pg_catalog.jsonb_build_object(
      'id', v_audit.id,
      'occurredAt', v_audit.occurred_at,
      'action', v_audit.action,
      'product', v_audit.product,
      'scope', v_audit.scope,
      'scopeId', v_audit.scope_id,
      'overrideId', v_audit.override_id,
      'actorUserId', v_audit.actor_user_id,
      'actorEmail', v_audit.actor_email,
      'reason', v_audit.reason,
      'expiresAt', v_audit.expires_at,
      'client', v_audit.client
    )
  );
end;
$$;
revoke all on function private.guest_verification_enable(text, text, uuid, text, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.guest_verification_enable(text, text, uuid, text, uuid, text, text) to service_role;
