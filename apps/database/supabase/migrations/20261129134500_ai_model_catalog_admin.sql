alter table private.ai_gateway_models add column gateway_missing_since timestamptz;

alter table private.ai_studio_global_settings
  add column preferred_model text references private.ai_gateway_models (id) on delete restrict;

create table private.ai_model_catalog_runs (
  singleton boolean primary key default true check (singleton),
  stopped boolean not null default true,
  run_id uuid,
  lease_until timestamptz,
  next_run_at timestamptz not null default '-infinity',
  last_run jsonb
);

create table private.ai_model_catalog_audit (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  subject text,
  before_state jsonb,
  after_state jsonb not null,
  created_at timestamptz not null default now()
);

alter table private.ai_model_catalog_runs enable row level security;
alter table private.ai_model_catalog_audit enable row level security;
revoke all on private.ai_model_catalog_runs, private.ai_model_catalog_audit
  from public, anon, authenticated, service_role;
insert into private.ai_model_catalog_runs default values;

-- Meet uses this model on paid plans and with the verified-staff payer.
insert into private.ai_gateway_models (
  id, name, provider, type, input_price_per_token, output_price_per_token, is_enabled
) values (
  'google/gemini-3.1-flash-lite', 'Gemini 3.1 Flash Lite', 'google', 'language',
  0.00000025, 0.0000015, true
) on conflict (id) do update set is_enabled = true;

update private.ai_studio_global_settings
set default_models = array_append(default_models, 'google/gemini-3.1-flash-lite')
where singleton and cardinality(default_models) > 0
  and not ('google/gemini-3.1-flash-lite' = any(default_models));

-- The legacy Studio and model editors share the global preference invariant.
create function private.guard_ai_model_catalog_preference()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_table_name = 'ai_studio_global_settings' then
    if new.preferred_model is not null and (
      (cardinality(new.default_models) > 0 and not (new.preferred_model = any(new.default_models)))
      or not exists (
        select from private.ai_gateway_models
        where id = new.preferred_model and is_enabled and type = 'language'
      )
    ) then
      raise exception 'Global default model must be enabled and allowed';
    end if;
  elsif exists (
    select from private.ai_studio_global_settings
    where singleton and preferred_model = new.id
      and (not new.is_enabled or new.type <> 'language')
  ) then
    raise exception 'Cannot disable or change the type of a global default model';
  end if;
  return new;
end;
$$;
-- tuturuuu: no-grant (trigger)
revoke all on function private.guard_ai_model_catalog_preference() from public, anon, authenticated;

create trigger guard_ai_model_catalog_settings
before update of preferred_model, default_models on private.ai_studio_global_settings
for each row execute function private.guard_ai_model_catalog_preference();

create trigger guard_ai_model_catalog_model
before update of is_enabled, type on private.ai_gateway_models
for each row execute function private.guard_ai_model_catalog_preference();

create function private.ai_model_catalog_entitlements(p_model text)
returns jsonb
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'enabled', model.is_enabled,
    'globalDefault', coalesce(settings.preferred_model = model.id, false),
    'globalAllowed', cardinality(settings.default_models) = 0
      or model.id = any(settings.default_models),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'tier', allocation.tier,
        'allowed', cardinality(allocation.allowed_models) = 0
          or exists (
            select from unnest(allocation.allowed_models) as allowed(id)
            where allowed.id in (model.id, split_part(model.id, '/', 2))
          ),
        'unrestricted', cardinality(allocation.allowed_models) = 0,
        'default', coalesce(
          model.id in (allocation.default_language_model, allocation.default_image_model),
          false
        )
      ) order by allocation.tier)
      from public.ai_credit_plan_allocations allocation where allocation.is_active
    ), '[]'::jsonb)
  )
  from private.ai_gateway_models model
  cross join private.ai_studio_global_settings settings
  where model.id = p_model and settings.singleton;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.ai_model_catalog_entitlements(text) from public, anon, authenticated;

create function private.ai_model_catalog_read(
  p_id text default null, p_after text default '', p_limit integer default 50, p_query text default ''
)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select case when p_id is not null then (
    select jsonb_build_object('model', to_jsonb(model),
      'entitlements', private.ai_model_catalog_entitlements(model.id))
    from private.ai_gateway_models model where model.id = p_id
  ) else jsonb_build_object(
    'data', coalesce((
      select jsonb_agg(to_jsonb(row) order by row.id) from (
        select id, name, provider, type, is_enabled, gateway_missing_since
        from private.ai_gateway_models
        where id > p_after
          and (p_query = '' or strpos(lower(id || ' ' || name), lower(p_query)) > 0)
        order by id limit greatest(1, least(p_limit, 100))
      ) row
    ), '[]'::jsonb),
    'sync', (
      select jsonb_build_object('stopped', stopped,
        'running', coalesce(lease_until > statement_timestamp(), false),
        'lastRun', case when last_run->>'status' = 'running'
          and lease_until <= statement_timestamp()
          then last_run || '{"status":"interrupted"}'::jsonb else last_run end)
      from private.ai_model_catalog_runs where singleton
    )
  ) end;
$$;
revoke all on function private.ai_model_catalog_read(text, text, integer, text) from public, anon, authenticated;
grant execute on function private.ai_model_catalog_read(text, text, integer, text) to service_role;

create function private.ai_model_catalog_mutate(
  p_actor uuid, p_action text, p_id text, p_tier text default null, p_dry_run boolean default false
)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '4s'
as $$
declare
  model private.ai_gateway_models%rowtype;
  settings private.ai_studio_global_settings%rowtype;
  allocation public.ai_credit_plan_allocations%rowtype;
  prior jsonb;
  proposed jsonb;
  changed_plans jsonb;
begin
  if p_actor is null or p_dry_run is null or p_action is null
    or p_action not in ('enable', 'disable', 'set-default', 'link-plan', 'unlink-plan')
    or (p_action in ('link-plan', 'unlink-plan') and p_tier is null)
    or (p_action in ('enable', 'disable') and p_tier is not null) then
    return jsonb_build_object('error', 'invalid_action');
  end if;

  if not p_dry_run then
    -- Serialize entitlement changes with the legacy allocation/settings writers.
    lock table private.ai_studio_global_settings in share row exclusive mode;
    lock table public.ai_credit_plan_allocations in share row exclusive mode;
    lock table private.ai_gateway_models in share row exclusive mode;
  end if;

  select * into model from private.ai_gateway_models where id = p_id;
  if not found then return jsonb_build_object('error', 'model_not_found'); end if;
  select * into strict settings from private.ai_studio_global_settings where singleton;

  if p_tier is not null then
    select * into allocation from public.ai_credit_plan_allocations
      where tier::text = p_tier and is_active;
    if not found then return jsonb_build_object('error', 'plan_not_found'); end if;
  end if;
  prior := private.ai_model_catalog_entitlements(p_id);
  proposed := prior;

  if p_action = 'disable' and (
    settings.preferred_model = p_id or exists (
      select from public.ai_credit_plan_allocations
      where p_id in (default_language_model, default_image_model)
    )
  ) then
    return jsonb_build_object('error', 'model_is_default');
  end if;

  if p_action in ('link-plan', 'set-default') and not model.is_enabled then
    return jsonb_build_object('error', 'model_is_disabled');
  end if;

  if p_action = 'set-default' and (
    (p_tier is null and model.type <> 'language')
    or (p_tier is not null and model.type not in ('language', 'image'))
  ) then
    return jsonb_build_object('error', 'unsupported_default_type');
  end if;

  if p_action = 'unlink-plan' then
    if p_id in (allocation.default_language_model, allocation.default_image_model) then
      return jsonb_build_object('error', 'model_is_default');
    end if;
    allocation.allowed_models := array_remove(
      array_remove(allocation.allowed_models, p_id), split_part(p_id, '/', 2)
    );
    if cardinality(allocation.allowed_models) = 0 then
      return jsonb_build_object('error', 'plan_would_be_unrestricted');
    end if;
    if exists (select from unnest(allocation.allowed_models) allowed(id)
      where split_part(allowed.id, '/', 2) = split_part(p_id, '/', 2)) then
      return jsonb_build_object('error', 'plan_has_overlapping_alias');
    end if;
  end if;

  if p_action in ('link-plan', 'set-default') then
    if cardinality(settings.default_models) > 0
      and not (p_id = any(settings.default_models)) then
      settings.default_models := array_append(settings.default_models, p_id);
    end if;
    if p_tier is not null and cardinality(allocation.allowed_models) > 0
      and not (p_id = any(allocation.allowed_models)) then
      allocation.allowed_models := array_append(allocation.allowed_models, p_id);
    end if;
  end if;

  if p_action = 'set-default' then
    if p_tier is null then
      settings.preferred_model := p_id;
    elsif model.type = 'image' then
      allocation.default_image_model := p_id;
    else
      allocation.default_language_model := p_id;
    end if;
  elsif p_action in ('enable', 'disable') then
    model.is_enabled := p_action = 'enable';
  end if;

  if p_tier is not null then
    -- Validate both prospective defaults as the allocation trigger does, so
    -- preview catches an alias removal that would invalidate another default.
    if exists (
      select from (values
        (allocation.default_language_model, 'language'),
        (allocation.default_image_model, 'image')
      ) defaults(model_id, capability)
      where defaults.model_id is not null and (
        not exists (
          select from private.ai_gateway_models
          where id = defaults.model_id and type = defaults.capability and is_enabled
        ) or (
          cardinality(allocation.allowed_models) > 0 and not exists (
            select from unnest(allocation.allowed_models) allowed(id)
            where allowed.id = defaults.model_id
              or split_part(allowed.id, '/', 2) = split_part(defaults.model_id, '/', 2)
          )
        )
      )
    ) then
      return jsonb_build_object('error', 'plan_default_conflict');
    end if;
    select jsonb_agg(case when entry->>'tier' = p_tier then
      entry || jsonb_build_object(
        'allowed', cardinality(allocation.allowed_models) = 0
          or p_id = any(allocation.allowed_models)
          or split_part(p_id, '/', 2) = any(allocation.allowed_models),
        'default', coalesce(p_id in (allocation.default_language_model, allocation.default_image_model), false)
      ) else entry end order by idx)
    into changed_plans from jsonb_array_elements(prior->'plans') with ordinality plans(entry, idx);
    proposed := jsonb_set(proposed, '{plans}', changed_plans);
  end if;

  proposed := proposed || jsonb_build_object(
    'enabled', model.is_enabled,
    'globalDefault', coalesce(settings.preferred_model = p_id, false),
    'globalAllowed', cardinality(settings.default_models) = 0 or p_id = any(settings.default_models)
  );

  -- Record the actual replaced default and raw policy for reconstruction.
  prior := prior || jsonb_build_object(
    'policy', p_tier,
    'globalAllowlist', (select default_models from private.ai_studio_global_settings where singleton),
    'globalPreferredModel', (select preferred_model from private.ai_studio_global_settings where singleton),
    'planAllocation', (select jsonb_build_object(
      'allowedModels', allowed_models, 'languageDefault', default_language_model,
      'imageDefault', default_image_model
    ) from public.ai_credit_plan_allocations where id = allocation.id)
  );
  proposed := proposed || jsonb_build_object(
    'policy', p_tier, 'globalAllowlist', settings.default_models,
    'globalPreferredModel', settings.preferred_model,
    'planAllocation', case when p_tier is not null then jsonb_build_object(
      'allowedModels', allocation.allowed_models, 'languageDefault', allocation.default_language_model,
      'imageDefault', allocation.default_image_model
    ) end
  );

  if not p_dry_run then
    if p_action in ('enable', 'disable') and prior->'enabled' <> proposed->'enabled' then
      update private.ai_gateway_models set is_enabled = model.is_enabled where id = p_id;
    end if;
    if p_action in ('link-plan', 'set-default') then
      update private.ai_studio_global_settings set
        default_models = settings.default_models, preferred_model = settings.preferred_model,
        updated_by = p_actor, updated_at = now()
      where singleton and (default_models, preferred_model)
        is distinct from (settings.default_models, settings.preferred_model);
    end if;
    if p_tier is not null then
      update public.ai_credit_plan_allocations set
        allowed_models = allocation.allowed_models, default_language_model = allocation.default_language_model,
        default_image_model = allocation.default_image_model, updated_at = now()
      where id = allocation.id and (allowed_models, default_language_model, default_image_model)
        is distinct from (allocation.allowed_models, allocation.default_language_model, allocation.default_image_model);
    end if;
    insert into private.ai_model_catalog_audit(actor_id, action, subject, before_state, after_state)
      values (p_actor, p_action, p_id, prior, proposed);
  end if;
  return jsonb_build_object('dryRun', p_dry_run, 'id', p_id, 'before', prior, 'after', proposed);
end;
$$;
revoke all on function private.ai_model_catalog_mutate(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function private.ai_model_catalog_mutate(uuid, text, text, text, boolean) to service_role;

create function private.ai_model_catalog_sync(
  p_action text, p_actor uuid default null, p_run uuid default null, p_rows jsonb default null,
  p_dry_run boolean default false
)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '4s'
as $$
declare
  control private.ai_model_catalog_runs%rowtype;
  at_time timestamptz := clock_timestamp();
  report jsonb;
  ids text[];
  added integer;
  missing integer;
  restored integer;
begin
  if p_dry_run is null then raise exception 'Invalid preview mode'; end if;
  if p_dry_run then
    select * into strict control from private.ai_model_catalog_runs where singleton;
  else
    select * into strict control from private.ai_model_catalog_runs where singleton for update;
  end if;

  if p_action in ('stop', 'resume') and p_actor is not null then
    report := jsonb_build_object('stopped', p_action = 'stop');
    if not p_dry_run then
      update private.ai_model_catalog_runs set stopped = p_action = 'stop',
        run_id = null, lease_until = null,
        last_run = case when run_id is not null then
          last_run || jsonb_build_object('status', 'stopped', 'finishedAt', at_time)
          else last_run end
      where singleton and stopped is distinct from (p_action = 'stop');
      insert into private.ai_model_catalog_audit(actor_id, action, before_state, after_state)
        values (p_actor, p_action, jsonb_build_object('stopped', control.stopped), report);
    end if;
    return report || jsonb_build_object('dryRun', p_dry_run);
  end if;

  if control.stopped then return jsonb_build_object('status', 'stopped'); end if;
  at_time := clock_timestamp();
  if p_action = 'begin' then
    if p_dry_run then return jsonb_build_object('status', 'ready'); end if;
    if control.next_run_at > at_time then return jsonb_build_object('status', 'busy'); end if;
    p_run := gen_random_uuid();
    update private.ai_model_catalog_runs set run_id = p_run,
      lease_until = at_time + interval '60 seconds', next_run_at = at_time + interval '5 minutes',
      last_run = jsonb_build_object('status', 'running', 'startedAt', at_time,
        'actorId', p_actor, 'previousStatus', last_run->'status')
    where singleton;
    return jsonb_build_object('status', 'ready', 'runId', p_run);
  end if;

  if not p_dry_run and (
    p_run is null or control.run_id is distinct from p_run or control.lease_until <= at_time
    or control.last_run->'actorId' is distinct from coalesce(to_jsonb(p_actor), 'null'::jsonb)
  ) then
    return jsonb_build_object('status', 'stale');
  end if;

  if p_action = 'check' then return jsonb_build_object('status', 'ready'); end if;

  if p_action = 'failed' and not p_dry_run then
    report := jsonb_build_object('status', 'failed');
  elsif p_action = 'apply' then
    if jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text) > 4194304
      or jsonb_array_length(p_rows) not between 1 and 1500 then
      raise exception 'Invalid gateway catalog size';
    end if;
    select array_agg(distinct row.id) into ids from jsonb_to_recordset(p_rows) as row(id text);
    if cardinality(ids) <> jsonb_array_length(p_rows) or array_position(ids, null) is not null
      or exists (select from unnest(ids) id
        where length(id) > 200 or id !~ '^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.:/-]*$') then
      raise exception 'Invalid gateway model identifiers';
    end if;

    if not p_dry_run then
      lock table private.ai_studio_global_settings in share mode;
      lock table public.ai_credit_plan_allocations in share mode;
      lock table private.ai_gateway_models in share row exclusive mode;
      if clock_timestamp() >= control.lease_until then return jsonb_build_object('status', 'stale'); end if;
    end if;
    if (select count(*) from (select 1 from private.ai_gateway_models limit 4097) bounded) > 4096 then
      raise exception 'Gateway catalog exceeds local row limit';
    end if;
    select count(*) filter (where id = any(ids)), count(*) filter (
      where id <> all(ids) and gateway_missing_since is null
    ), count(*) filter (where id = any(ids) and gateway_missing_since is not null)
    into added, missing, restored from private.ai_gateway_models;
    added := cardinality(ids) - added;
    if (select count(*) from private.ai_gateway_models) + added > 4096 then
      raise exception 'Gateway catalog would exceed local row limit';
    end if;
    report := jsonb_build_object('status', 'succeeded', 'dryRun', p_dry_run,
      'synced', cardinality(ids), 'new', added, 'updated', cardinality(ids) - added,
      'deprecated', missing, 'restored', restored);
    if p_dry_run then return report; end if;

    insert into private.ai_gateway_models as catalog (
      id, name, provider, description, type, context_window, max_tokens, tags,
      input_price_per_token, output_price_per_token, input_tiers, output_tiers,
      cache_read_price_per_token, cache_write_price_per_token, web_search_price,
      search_price, image_gen_price, released_at, pricing_raw, is_enabled, synced_at
    )
    select row.id, row.name, row.provider, row.description, row.type, row.context_window,
      row.max_tokens, row.tags, row.input_price_per_token, row.output_price_per_token,
      row.input_tiers, row.output_tiers, row.cache_read_price_per_token, row.cache_write_price_per_token,
      -- The gateway publishes USD per 1,000 searches. Billing uses USD per query.
      row.web_search_price, row.web_search_price / 1000,
      row.image_gen_price, row.released_at, row.pricing_raw,
      false, at_time
    from jsonb_populate_recordset(null::private.ai_gateway_models, p_rows) row
    on conflict (id) do update set
      name = excluded.name, provider = excluded.provider, description = excluded.description,
      type = case when exists (
        select from private.ai_studio_global_settings where singleton and preferred_model = catalog.id
      ) or exists (
        select from public.ai_credit_plan_allocations
        where catalog.id in (default_language_model, default_image_model)
      ) then catalog.type else excluded.type end,
      context_window = excluded.context_window, max_tokens = excluded.max_tokens,
      tags = excluded.tags, input_price_per_token = excluded.input_price_per_token,
      output_price_per_token = excluded.output_price_per_token, input_tiers = excluded.input_tiers,
      output_tiers = excluded.output_tiers, cache_read_price_per_token = excluded.cache_read_price_per_token,
      cache_write_price_per_token = excluded.cache_write_price_per_token,
      web_search_price = coalesce(excluded.web_search_price, catalog.web_search_price),
      search_price = coalesce(excluded.search_price, catalog.search_price),
      image_gen_price = excluded.image_gen_price,
      released_at = excluded.released_at, pricing_raw = excluded.pricing_raw,
      synced_at = excluded.synced_at, gateway_missing_since = null;

    update private.ai_gateway_models set gateway_missing_since = at_time
    where id <> all(ids) and gateway_missing_since is null;
  else
    raise exception 'Invalid gateway catalog sync action';
  end if;

  report := control.last_run || report || jsonb_build_object('finishedAt', clock_timestamp());
  update private.ai_model_catalog_runs set last_run = report, run_id = null, lease_until = null
  where singleton;
  insert into private.ai_model_catalog_audit(actor_id, action, before_state, after_state)
    values (p_actor, 'sync', control.last_run, report);
  return report;
end;
$$;
revoke all on function private.ai_model_catalog_sync(text, uuid, uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function private.ai_model_catalog_sync(text, uuid, uuid, jsonb, boolean) to service_role;
