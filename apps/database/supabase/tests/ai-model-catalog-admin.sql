begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(36);

update private.ai_studio_global_settings set preferred_model = null, default_models = '{}'
where singleton;

insert into public.users(id, display_name)
values ('85a00000-0000-4000-8000-000000000001', 'Catalog operator');
insert into private.ai_gateway_models(id, name, provider, type, is_enabled)
values ('fixture/old', 'Old', 'fixture', 'language', true),
       ('fixture/new-default', 'New default', 'fixture', 'language', true);

create function pg_temp.catalog_sync(p_action text, p_run uuid default null,
  p_rows jsonb default null, p_dry_run boolean default false)
returns jsonb language sql as $$
  select private.ai_model_catalog_sync(p_action, '85a00000-0000-4000-8000-000000000001',
    p_run, p_rows, p_dry_run);
$$;
create function pg_temp.catalog_mutate(p_action text, p_id text,
  p_tier text default null, p_dry_run boolean default false)
returns jsonb language sql as $$
  select private.ai_model_catalog_mutate('85a00000-0000-4000-8000-000000000001',
    p_action, p_id, p_tier, p_dry_run);
$$;
create temporary table snapshots(rows jsonb);
insert into snapshots values ('[
  {
    "id":"fixture/new",
    "name":"New",
    "provider":"fixture",
    "type":"language",
    "input_price_per_token":0.000001,
    "output_price_per_token":0.000002,
    "is_enabled":true
  },
  {
    "id":"fixture/new-default",
    "name":"New upstream name",
    "provider":"fixture",
    "type":"image",
    "input_price_per_token":0.000001,
    "output_price_per_token":0.000002,
    "is_enabled":false,
    "web_search_price":14,
    "search_price":14
  }
]'::jsonb);

select ok(not has_function_privilege('authenticated',
  'private.ai_model_catalog_sync(text,uuid,uuid,jsonb,boolean)', 'execute')
  and not has_function_privilege('anon',
  'private.ai_model_catalog_mutate(uuid,text,text,text,boolean)', 'execute')
  and not has_function_privilege('authenticated',
  'private.ai_model_catalog_read(text,text,integer,text)', 'execute'),
  'client roles cannot invoke catalog admin RPCs');
select ok(not has_table_privilege('authenticated', 'private.ai_model_catalog_audit', 'select')
  and not has_table_privilege('service_role', 'private.ai_model_catalog_runs', 'update'),
  'audit and stop state are available through the restricted RPCs');
select is(pg_temp.catalog_sync('begin')->>'status', 'stopped', 'sync starts stopped');

select is(pg_temp.catalog_mutate('set-default', 'fixture/new-default', null, true)->'after'->>'globalDefault',
  'true', 'global default preview projects the change');
select is((select preferred_model from private.ai_studio_global_settings where singleton),
  null::text, 'preview leaves preferences untouched');
select is((select count(*) from private.ai_model_catalog_audit), 0::bigint, 'preview writes no audit row');
select is(pg_temp.catalog_mutate('set-default', 'fixture/new-default', null)->'after'->>'globalDefault',
  'true', 'global preferred model is written');
select is((select cardinality(default_models) from private.ai_studio_global_settings where singleton),
  0, 'an unrestricted global allowlist stays unrestricted');
select is(pg_temp.catalog_mutate('disable', 'fixture/new-default')->>'error',
  'model_is_default', 'global preferred model cannot be disabled');
select throws_ok($$update private.ai_gateway_models set is_enabled = false where id = 'fixture/new-default'$$,
  'P0001', 'Cannot disable or change the type of a global default model',
  'legacy edits respect the global default invariant');

select is(pg_temp.catalog_sync('resume', null, null, true)->>'dryRun', 'true', 'resume can be previewed');
select is(pg_temp.catalog_sync('begin')->>'status', 'stopped', 'preview did not open the durable switch');
select is(pg_temp.catalog_sync('resume')->>'stopped', 'false', 'durable switch opens explicitly');
select is(pg_temp.catalog_sync('apply', null, (select rows from snapshots), true)->>'new',
  '1', 'dry run reports the would-be insertion');
select is((select count(*) from private.ai_gateway_models where id = 'fixture/new'),
  0::bigint, 'dry run did not insert');
create temporary table lease as select (pg_temp.catalog_sync('begin')->>'runId')::uuid as id;
select is(pg_temp.catalog_sync('begin')->>'status', 'busy', 'concurrent runs are refused');
select is(pg_temp.catalog_sync('stop')->>'stopped', 'true', 'the durable kill switch closes');
select is(pg_temp.catalog_sync('apply', (select id from lease), (select rows from snapshots))->>'status',
  'stopped', 'an in-flight snapshot cannot commit after stop');
select is(pg_temp.catalog_sync('resume')->>'stopped', 'false', 'operator can reopen after stop');
select is(pg_temp.catalog_sync('apply', (select id from lease), (select rows from snapshots))->>'status',
  'stale', 'resuming cannot resurrect an old lease');

-- Move only the fixture clock gate to start the next run in this transaction.
update private.ai_model_catalog_runs set next_run_at = '-infinity';
update lease set id = (pg_temp.catalog_sync('begin')->>'runId')::uuid;
select is(pg_temp.catalog_sync('apply', (select id from lease), (select rows from snapshots))->>'status',
  'succeeded', 'the complete snapshot applies in one transaction');
select ok((select not is_enabled from private.ai_gateway_models where id = 'fixture/new'),
  'new rows are disabled even when their payload requests enablement');
select ok((select is_enabled and type = 'language' and name = 'New upstream name'
  from private.ai_gateway_models where id = 'fixture/new-default'),
  'sync refreshes metadata while preserving enablement and default capability');
select ok((select is_enabled and gateway_missing_since is not null
  from private.ai_gateway_models where id = 'fixture/old'),
  'missing models are flagged while staying enabled');
select is((select last_run->>'status' from private.ai_model_catalog_runs), 'succeeded',
  'sync records its terminal status');
select ok(exists (
  select from private.ai_model_catalog_audit
  where actor_id = '85a00000-0000-4000-8000-000000000001' and action = 'set-default'
    and before_state->>'globalDefault' = 'false' and after_state->>'globalDefault' = 'true'
), 'audit records the actor and both policy states');

select is(pg_temp.catalog_mutate('link-plan', 'fixture/new', 'PRO')->>'error',
  'model_is_disabled', 'plan links require an enabled model');
select is(pg_temp.catalog_mutate('enable', 'fixture/new')->'after'->>'enabled',
  'true', 'an operator can enable a newly synchronized model');
select is(pg_temp.catalog_mutate('link-plan', 'fixture/new', 'PRO', true)
  ->'after'->'planAllocation'->'allowedModels' ? 'fixture/new',
  true, 'preview includes the new plan grant');
select is((select 'fixture/new' = any(allowed_models) from public.ai_credit_plan_allocations where tier = 'PRO'),
  false, 'link preview leaves the plan untouched');
select is(pg_temp.catalog_mutate('set-default', 'fixture/new', 'PRO')
  ->'after'->'planAllocation'->>'languageDefault',
  'fixture/new', 'setting a plan default records the grant and the default together');
select is(pg_temp.catalog_mutate('unlink-plan', 'fixture/new', 'PRO')->>'error',
  'model_is_default', 'unlink refuses the plan default');
select is(pg_temp.catalog_mutate('unlink-plan', 'fixture/new', 'ENTERPRISE')->>'error',
  'plan_would_be_unrestricted', 'unlink refuses to treat an open allocation as closed');
select is((private.ai_model_catalog_read('fixture/new')->'entitlements'->'plans'
  @> '[{"tier":"PRO","default":true,"allowed":true}]'::jsonb),
  true, 'show reads committed plan entitlements');

select is((select search_price from private.ai_gateway_models where id = 'fixture/new-default'),
  0.014::numeric, 'billing converts the model-list rate to USD per query');
update private.ai_model_catalog_runs set next_run_at = '-infinity';
update lease set id = (pg_temp.catalog_sync('begin')->>'runId')::uuid;
do $$
begin
  perform pg_temp.catalog_sync('apply', (select id from lease),
    (select rows #- '{1,web_search_price}' from snapshots));
end;
$$;
select is((select search_price from private.ai_gateway_models where id = 'fixture/new-default'),
  0.014::numeric, 'missing upstream search pricing preserves the stored billing rate');

select * from finish();
rollback;
