begin;
set local search_path = pg_catalog, pg_temp;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table private.meet_ai_room_settings
  drop constraint meet_ai_room_settings_credit_source_check,
  add constraint meet_ai_room_settings_credit_source_check
    check (credit_source in ('host_workspace', 'personal', 'workspace', 'workspace_key'));

create function public.meet_workspace_key_capability()
returns text language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$ select 'meet-key-v1'::text $$;

revoke all on function public.meet_workspace_key_capability()
  from public, anon, authenticated;
grant execute on function public.meet_workspace_key_capability() to service_role;

create table private.workspace_ai_provider_key_uses (
  id uuid primary key,
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('google', 'openai', 'anthropic')),
  -- Keep the credential identity after a replacement or revocation.
  secret_id uuid not null,
  value_rev bigint not null,
  feature_group text not null check (feature_group in ('mira', 'meet', 'chat', 'tools')),
  feature text not null check (feature ~ '^[a-z][a-z_]{0,63}$'),
  actor_user_id uuid references public.users(id) on delete set null,
  at timestamptz not null default clock_timestamp()
);

create index workspace_ai_provider_key_uses_ws_at_idx
  on private.workspace_ai_provider_key_uses (ws_id, at);

alter table private.workspace_ai_provider_key_uses enable row level security;
revoke all on private.workspace_ai_provider_key_uses from public, anon, authenticated;
grant select, insert on private.workspace_ai_provider_key_uses to service_role;

-- The Worker writes a receipt immediately before provider dispatch. This lock
-- bounds each workspace across callers even when they run in separate isolates.
create function public.admit_workspace_ai_provider_key_use(
  p_use_id uuid,
  p_ws_id uuid,
  p_provider text,
  p_secret_id uuid,
  p_value_rev bigint,
  p_feature_group text,
  p_feature text,
  p_actor_user_id uuid
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('workspace_ai_provider_key_use:' || p_ws_id::text, 0));

  if not exists (
    select 1
    from private.workspace_ai_provider_keys k
    where k.ws_id = p_ws_id and k.provider = p_provider
      and k.secret_id = p_secret_id and k.value_rev = p_value_rev
      and k.status = 'active' and p_feature_group = any(k.enabled_groups)
    for share
  ) then
    return 'key_changed';
  end if;

  -- The DB client can retry after a lost response. Reuse the same receipt.
  if exists (
    select 1
    from private.workspace_ai_provider_key_uses u
    where u.id = p_use_id and u.ws_id = p_ws_id and u.provider = p_provider
      and u.secret_id = p_secret_id and u.value_rev = p_value_rev
      and u.feature_group = p_feature_group and u.feature = p_feature
      and u.actor_user_id is not distinct from p_actor_user_id
  ) then
    return 'admitted';
  end if;

  if (
    select count(*) from private.workspace_ai_provider_key_uses u
    where u.ws_id = p_ws_id
      and u.at >= date_trunc('day', clock_timestamp(), 'UTC')
  ) >= 2000 then
    return 'rate_limited';
  end if;

  if p_feature = 'meet_room_voice' and (
    select count(*) from private.workspace_ai_provider_key_uses u
    where u.ws_id = p_ws_id and u.feature = p_feature
      and u.at >= date_trunc('day', clock_timestamp(), 'UTC')
  ) >= 40 then
    return 'rate_limited';
  end if;

  insert into private.workspace_ai_provider_key_uses (
    id, ws_id, provider, secret_id, value_rev, feature_group, feature, actor_user_id
  ) values (
    p_use_id, p_ws_id, p_provider, p_secret_id, p_value_rev,
    p_feature_group, p_feature, p_actor_user_id
  );
  return 'admitted';
end;
$$;

revoke all on function public.admit_workspace_ai_provider_key_use(uuid, uuid, text, uuid, bigint, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.admit_workspace_ai_provider_key_use(uuid, uuid, text, uuid, bigint, text, text, uuid)
  to service_role;

-- Workspace-key runs have no platform credit hold. Settle their run and usage
-- atomically so the chat receipt code can safely reconcile after a lost reply.
create function private.settle_meet_workspace_key_run(
  p_run_id uuid,
  p_status text,
  p_provider_cost_usd numeric,
  p_input_tokens integer,
  p_output_tokens integer,
  p_latency_ms integer,
  p_error_class text,
  p_metadata jsonb
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_run private.ai_studio_runs%rowtype;
begin
  if p_status not in ('succeeded', 'failed', 'aborted') then
    return false;
  end if;
  select * into v_run from private.ai_studio_runs
  where id = p_run_id and reservation_id is null and reserved_credits = 0
    and api_key_id is null and metadata ->> 'app' = 'meet'
    and metadata ->> 'credentialSource' = 'workspace'
    and metadata ->> 'billing' = 'byok'
  for update;
  if not found then return false; end if;
  if v_run.status in ('succeeded', 'failed', 'aborted') then
    return v_run.status = p_status;
  end if;

  update private.ai_studio_runs set
    status = p_status,
    provider_cost_usd = p_provider_cost_usd,
    input_tokens = p_input_tokens,
    output_tokens = p_output_tokens,
    latency_ms = p_latency_ms,
    error_class = p_error_class,
    metadata = coalesce(p_metadata, '{}'::jsonb) || v_run.metadata,
    completed_at = clock_timestamp()
  where id = p_run_id;

  insert into private.ai_studio_usage (
    run_id, ws_id, model_id, feature, billed_credits, provider_cost_usd,
    input_tokens, output_tokens
  ) values (
    p_run_id, v_run.ws_id, v_run.model_id, v_run.feature, 0,
    p_provider_cost_usd, p_input_tokens, p_output_tokens
  ) on conflict (run_id) do nothing;
  return true;
end;
$$;
revoke all on function private.settle_meet_workspace_key_run(uuid, text, numeric, integer, integer, integer, text, jsonb)
  from public, anon, authenticated;
grant execute on function private.settle_meet_workspace_key_run(uuid, text, numeric, integer, integer, integer, text, jsonb)
  to service_role;

commit;
