create or replace function public._resolve_workspace_tier(p_ws_id uuid)
returns public.workspace_product_tier
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select greatest(
    'FREE'::public.workspace_product_tier,
    (
      select product.tier
      from public.workspace_subscriptions subscription
      join private.workspace_subscription_products product on product.id = subscription.product_id
      where subscription.ws_id = p_ws_id and subscription.status = 'active'
      order by subscription.created_at desc
      limit 1
    ),
    (
      select grant_row.tier
      from private.workspace_review_plan_grants grant_row
      where grant_row.ws_id = p_ws_id
        and grant_row.created_at <= statement_timestamp()
        and grant_row.revoked_at is null
        and grant_row.expires_at > statement_timestamp()
      order by grant_row.tier desc
      limit 1
    )
  );
$$;

revoke all on function public._resolve_workspace_tier(uuid) from public, anon, authenticated;
grant execute on function public._resolve_workspace_tier(uuid) to service_role;


create or replace function public.get_workspace_storage_limit(p_ws_id uuid)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_caller_role text := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);
  v_limit_value text;
begin
  if v_caller_role not in ('postgres', 'supabase_admin', 'service_role')
    and not public.is_org_member(auth.uid(), p_ws_id) then
    raise exception 'Workspace access denied' using errcode = '42501';
  end if;

  select secret.value into v_limit_value
  from public.workspace_secrets secret
  where secret.ws_id = p_ws_id and secret.name = 'STORAGE_LIMIT_BYTES'
  limit 1;

  if v_limit_value is not null then
    begin
      return v_limit_value::bigint;
    exception
      when invalid_text_representation or numeric_value_out_of_range then
        null;
    end;
  end if;

  if p_ws_id = '00000000-0000-0000-0000-000000000000'::uuid then
    return 1099511627776;
  end if;

  return case public._resolve_workspace_tier(p_ws_id)
    when 'FREE' then 104857600
    when 'PLUS' then 21474836480
    else 107374182400
  end;
end;
$$;

revoke execute on function public.get_workspace_storage_limit(uuid) from public, anon;
-- tuturuuu: reviewed(function-grant): public.get_workspace_storage_limit(uuid) review=existing-authenticated-storage-contract
grant execute on function public.get_workspace_storage_limit(uuid) to authenticated, service_role;
