-- E307zb G4 (c4) + G5: Public credits policy, service_role CMS upsert/disable,
-- credits_reader isolation (probe-a4 46/46), Companion r3 ACL, and caller-scope pgTAP suite.
-- Synthetic fixtures only; rolled back at end; zero seed rows in migrations.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(73);

-- =============================================================================
-- Part A (1-6): Deployed catalog, Companion r3, and Credits r4 ACL invariants
-- Verified BEFORE transactional SET grant on credits_reader.
-- =============================================================================

-- 1. credits_reader role attributes and pinned session GUCs
select ok(
  exists (
    select 1
    from pg_catalog.pg_roles r
    where r.rolname = 'credits_reader'
      and r.rolcanlogin
      and not r.rolinherit
      and not r.rolsuper
      and not r.rolcreatedb
      and not r.rolcreaterole
      and not r.rolreplication
      and not r.rolbypassrls
      and r.rolconnlimit = 8
      and 'statement_timeout=5s' = any(r.rolconfig)
      and 'search_path=pg_catalog' = any(r.rolconfig)
  ),
  'credits_reader exists with restrictive attributes, connection limit 8, and pinned GUCs'
);

-- 2. credits_reader has zero role memberships (including predefined RW roles)
select ok(
  not exists (
    select 1
    from pg_catalog.pg_auth_members
    where member = 'credits_reader'::pg_catalog.regrole
  )
    and not pg_catalog.pg_has_role('credits_reader', 'pg_read_all_data'::pg_catalog.regrole, 'MEMBER')
    and not pg_catalog.pg_has_role('credits_reader', 'pg_write_all_data'::pg_catalog.regrole, 'MEMBER'),
  'credits_reader has zero role memberships and is not in predefined RW roles'
);

-- 3. Companion r3 ACL on public.has_workspace_permission(uuid,uuid,text)
select ok(
  not pg_catalog.has_function_privilege('public', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE')
    and pg_catalog.has_function_privilege('anon', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE')
    and pg_catalog.has_function_privilege('authenticated', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE')
    and pg_catalog.has_function_privilege('service_role', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE')
    and pg_catalog.has_function_privilege('pg_read_all_data', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE')
    and pg_catalog.has_function_privilege('pg_write_all_data', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE'),
  'Companion r3 revokes PUBLIC EXECUTE while preserving API roles and predefined RW roles'
);

-- 4. credits_reader denied has_workspace_permission EXECUTE and graphql USAGE
select ok(
  not pg_catalog.has_function_privilege('credits_reader', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE')
    and (
      pg_catalog.to_regnamespace('graphql') is null
      or not pg_catalog.has_schema_privilege('credits_reader', 'graphql', 'USAGE')
    ),
  'credits_reader denied has_workspace_permission EXECUTE and graphql USAGE'
);

-- 5. set_workspace_public_credits SECURITY DEFINER and authenticated-only EXECUTE
select ok(
  (select prosecdef from pg_catalog.pg_proc
   where oid = 'public.set_workspace_public_credits(uuid,text,boolean)'::pg_catalog.regprocedure)
    and pg_catalog.has_function_privilege('authenticated', 'public.set_workspace_public_credits(uuid,text,boolean)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('public', 'public.set_workspace_public_credits(uuid,text,boolean)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'public.set_workspace_public_credits(uuid,text,boolean)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('service_role', 'public.set_workspace_public_credits(uuid,text,boolean)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('credits_reader', 'public.set_workspace_public_credits(uuid,text,boolean)'::pg_catalog.regprocedure, 'EXECUTE'),
  'set_workspace_public_credits is SECURITY DEFINER and executable by authenticated only'
);

-- 6. credits_project_visible SECURITY DEFINER and credits_reader-only EXECUTE
select ok(
  (select prosecdef from pg_catalog.pg_proc
   where oid = 'public.credits_project_visible(text)'::pg_catalog.regprocedure)
    and pg_catalog.has_function_privilege('credits_reader', 'public.credits_project_visible(text)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('public', 'public.credits_project_visible(text)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'public.credits_project_visible(text)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', 'public.credits_project_visible(text)'::pg_catalog.regprocedure, 'EXECUTE')
    and not pg_catalog.has_function_privilege('service_role', 'public.credits_project_visible(text)'::pg_catalog.regprocedure, 'EXECUTE'),
  'credits_project_visible is SECURITY DEFINER and executable by credits_reader only'
);

-- Transactional test fixture only (rolled back at end of test): PG16/17 grants
-- CREATEROLE creators ADMIN without SET on created roles, so enable SET for
-- current_user after all catalog assertions above have verified deployed grants.
grant credits_reader to current_user with inherit false, set true;

-- Helper: execute one query strictly as credits_reader with search_path = pg_catalog, then restore session role for pgTAP.
create function pg_temp.as_credits_reader_jsonb(p_sql text) returns jsonb
language plpgsql as $$
declare
  v_res jsonb;
begin
  execute 'set local role credits_reader';
  execute 'set local search_path = pg_catalog';
  execute p_sql into v_res;
  execute 'reset role';
  execute 'set local search_path = public, extensions';
  return v_res;
exception when others then
  execute 'reset role';
  execute 'set local search_path = public, extensions';
  raise;
end $$;

-- Helper: execute one statement strictly as credits_reader with search_path = pg_catalog and return SQLSTATE.
create function pg_temp.as_credits_reader_sqlstate(p_sql text) returns text
language plpgsql as $$
declare
  v_state text := '00000';
begin
  execute 'set local role credits_reader';
  execute 'set local search_path = pg_catalog';
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
  end;
  execute 'reset role';
  execute 'set local search_path = public, extensions';
  return v_state;
end $$;

-- Synthetic fixtures only (rolled back at end).
insert into auth.users (id) values
  ('e3070000-0000-4000-8000-000000000001'),
  ('e3070000-0000-4000-8000-000000000002'),
  ('e3070000-0000-4000-8000-000000000003')
on conflict do nothing;
insert into public.users (id) values
  ('e3070000-0000-4000-8000-000000000001'),
  ('e3070000-0000-4000-8000-000000000002'),
  ('e3070000-0000-4000-8000-000000000003')
on conflict do nothing;

insert into public.workspaces (id, name, personal, creator_id) values
  ('e3070000-0000-4000-8000-0000000000a1', 'E307 Sentinel WS A', false, 'e3070000-0000-4000-8000-000000000001'),
  ('e3070000-0000-4000-8000-0000000000b1', 'E307 Hidden WS B', false, 'e3070000-0000-4000-8000-000000000002');
insert into public.workspace_members (ws_id, user_id, type) values
  ('e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-000000000001', 'MEMBER'),
  ('e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-000000000003', 'MEMBER'),
  ('e3070000-0000-4000-8000-0000000000b1', 'e3070000-0000-4000-8000-000000000002', 'MEMBER')
on conflict do nothing;

insert into public.canonical_external_projects (id, display_name, adapter, is_active) values
  ('e307-sentinel-proj', 'E307 Sentinel Project', 'custom', true),
  ('e307-hidden-proj', 'E307 Hidden Project', 'custom', true);
insert into public.workspace_external_project_bindings (ws_id, canonical_project_id, is_enabled) values
  ('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true),
  ('e3070000-0000-4000-8000-0000000000b1', 'e307-hidden-proj', true);

insert into public.workspace_external_project_collections (id, ws_id, slug, title, collection_type, is_enabled) values
  ('e3070000-0000-4000-8000-0000000001a1', 'e3070000-0000-4000-8000-0000000000a1', 'side-banners', 'Side Banners', 'singleton', true),
  ('e3070000-0000-4000-8000-0000000001a2', 'e3070000-0000-4000-8000-0000000000a1', 'other-collection', 'Other Collection', 'singleton', true),
  ('e3070000-0000-4000-8000-0000000001b1', 'e3070000-0000-4000-8000-0000000000b1', 'side-banners', 'Side Banners B', 'singleton', true);

insert into public.workspace_external_project_entries (id, ws_id, collection_id, slug, title, status, profile_data) values
  ('e3070000-0000-4000-8000-0000000002a1', 'e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-0000000001a1',
   '_site-settings', 'Site Settings', 'published',
   '{"schema":"fysh-settings/1","sideBanners":true,"credits":["E307-SENTINEL-ALPHA","E307-SENTINEL-BETA"]}'),
  ('e3070000-0000-4000-8000-0000000002a2', 'e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-0000000001a1',
   'non-settings', 'Non Settings', 'published',
   '{"schema":"fysh-settings/1","sideBanners":true,"credits":["SECRET-NON-SETTINGS"]}'),
  ('e3070000-0000-4000-8000-0000000002a3', 'e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-0000000001a2',
   '_site-settings', 'Other Coll Settings', 'published',
   '{"schema":"fysh-settings/1","sideBanners":true,"credits":["SECRET-OTHER-COLL"]}'),
  ('e3070000-0000-4000-8000-0000000002b1', 'e3070000-0000-4000-8000-0000000000b1', 'e3070000-0000-4000-8000-0000000001b1',
   '_site-settings', 'WS B Settings', 'published',
   '{"schema":"fysh-settings/1","sideBanners":true,"credits":["SECRET-WS-B"]}');

-- =============================================================================
-- Part B (7-52): Ported probe-a4 46/46 proof suite (A4 (i), (ii), (iv))
-- =============================================================================

-- 7-10: (ii) Pre-opt-in invisibility (flag off by default on INSERT)
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.canonical_external_projects'), '0'::jsonb, 'pre-opt-in: 0 canonical projects visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_bindings'), '0'::jsonb, 'pre-opt-in: 0 bindings visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_collections'), '0'::jsonb, 'pre-opt-in: 0 collections visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_entries'), '0'::jsonb, 'pre-opt-in: 0 entries visible');

-- 11-14: Direct UPDATE blocked by credits_guard; RPC enforces membership and writes audit
set local role service_role;
select throws_ok(
  $$update public.workspace_external_project_bindings set public_credits_enabled = true where ws_id = 'e3070000-0000-4000-8000-0000000000a1'$$,
  '42501', 'credits_guard requires the policy RPC',
  'service_role direct update of public_credits_enabled blocked by credits_guard'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000001"}', true);
select throws_ok(
  $$select public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000b1', 'e307-hidden-proj', true)$$,
  '42501', null,
  'authenticated actor1 denied opt-in on non-member workspace B'
);
select is(
  public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true),
  true,
  'authenticated creator actor1 opts in workspace A via policy RPC'
);
reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

select is(
  (select count(*) from private.credits_policy_audit
   where actor = 'e3070000-0000-4000-8000-000000000001'
     and ws_id = 'e3070000-0000-4000-8000-0000000000a1'
     and project = 'e307-sentinel-proj' and was_enabled = false and enabled = true),
  1::bigint,
  'policy RPC wrote exact audit record'
);

-- 15-22: (i) Sentinel content and deterministic ETag as credits_reader + strict isolation
select is(
  pg_temp.as_credits_reader_jsonb($q$
    with origin as (
      select not pg_catalog.pg_is_in_recovery()
        and pg_catalog.current_setting('transaction_read_only') = 'off' as writer
    ), eligible as (
      select b.ws_id, p.id
      from public.workspace_external_project_bindings b
      join public.canonical_external_projects p on p.id = b.canonical_project_id
      where b.ws_id = 'e3070000-0000-4000-8000-0000000000a1'::uuid and b.is_enabled
        and b.public_credits_enabled and p.adapter = 'custom' and p.is_active
    ), allowed as (
      select * from eligible where (select count(*) from eligible) = 1
    )
    select pg_catalog.jsonb_build_object(
      'writer', o.writer,
      'workspace', a.ws_id::text,
      'project', a.id,
      'present', e.id is not null,
      'valid', (
        e.profile_data->>'schema' = 'fysh-settings/1'
        and pg_catalog.jsonb_typeof(e.profile_data->'sideBanners') = 'boolean'
        and coalesce(pg_catalog.octet_length((e.profile_data->'credits')::text), 0) <= 16384
      ),
      'credits', e.profile_data->'credits',
      'etag', 'W/"' || pg_catalog.encode(
        pg_catalog.sha256(
          pg_catalog.convert_to(
            '["credits-v2",' || pg_catalog.to_json(a.ws_id::text)::text || ',' || pg_catalog.to_json(a.id)::text || ',' || (
              select '[' || pg_catalog.string_agg(pg_catalog.to_json(elem)::text, ',' order by ord) || ']'
              from pg_catalog.jsonb_array_elements_text(e.profile_data->'credits') with ordinality as t(elem, ord)
            ) || ']',
            'UTF8'
          )
        ),
        'hex'
      ) || '"'
    )
    from origin o
    left join allowed a on o.writer
    left join public.workspace_external_project_collections c
      on c.ws_id = a.ws_id and c.slug = 'side-banners' and c.is_enabled
    left join public.workspace_external_project_entries e
      on e.ws_id = a.ws_id and e.collection_id = c.id
        and e.slug = '_site-settings' and e.status = 'published'
  $q$),
  jsonb_build_object(
    'writer', true,
    'workspace', 'e3070000-0000-4000-8000-0000000000a1',
    'project', 'e307-sentinel-proj',
    'present', true,
    'valid', true,
    'credits', '["E307-SENTINEL-ALPHA","E307-SENTINEL-BETA"]'::jsonb,
    'etag', 'W/"ec8f552d4f6d88ea58829b77aef24259a522191ae3ba0847b82d096ccef72b26"'
  ),
  '(i) credits_reader reads exact published sentinel and deterministic ETag for WS A'
);

select is(pg_temp.as_credits_reader_jsonb('select pg_catalog.jsonb_agg(id order by id) from public.canonical_external_projects'), '["e307-sentinel-proj"]'::jsonb, '(i)/(ii) only opted-in canonical project visible');
select is(pg_temp.as_credits_reader_jsonb('select pg_catalog.jsonb_agg(ws_id::text order by ws_id) from public.workspace_external_project_bindings'), '["e3070000-0000-4000-8000-0000000000a1"]'::jsonb, '(i)/(ii) only opted-in workspace binding visible (WS B invisible)');
select is(pg_temp.as_credits_reader_jsonb('select pg_catalog.jsonb_agg(id::text order by id) from public.workspace_external_project_collections'), '["e3070000-0000-4000-8000-0000000001a1"]'::jsonb, '(i)/(ii) only side-banners collection visible (other-collection & WS B invisible)');
select is(pg_temp.as_credits_reader_jsonb('select pg_catalog.jsonb_agg(id::text order by id) from public.workspace_external_project_entries'), '["e3070000-0000-4000-8000-0000000002a1"]'::jsonb, '(i)/(ii) only published _site-settings entry visible');

select is(pg_temp.as_credits_reader_sqlstate('select settings from public.workspace_external_project_bindings'), '42501', 'credits_reader denied ungranted column settings');
select is(pg_temp.as_credits_reader_sqlstate('select * from private.credits_policy_audit'), '42501', 'credits_reader denied private.credits_policy_audit');
select ok(
  not pg_catalog.has_function_privilege('credits_reader', 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure, 'EXECUTE')
    and (
      pg_catalog.to_regnamespace('graphql') is null
      or not pg_catalog.has_schema_privilege('credits_reader', 'graphql', 'USAGE')
    ),
  'credits_reader lacks X1 EXECUTE and lacks graphql USAGE'
);

-- 23-38: (iv) DML (INSERT, UPDATE, DELETE, TRUNCATE) denied for credits_reader on all 4 tables
select is(pg_temp.as_credits_reader_sqlstate($$insert into public.canonical_external_projects(id,display_name,adapter) values ('x','x','custom')$$), '42501', '(iv) INSERT denied on canonical_external_projects');
select is(pg_temp.as_credits_reader_sqlstate($$update public.canonical_external_projects set is_active = false$$), '42501', '(iv) UPDATE denied on canonical_external_projects');
select is(pg_temp.as_credits_reader_sqlstate($$delete from public.canonical_external_projects$$), '42501', '(iv) DELETE denied on canonical_external_projects');
select is(pg_temp.as_credits_reader_sqlstate($$truncate public.canonical_external_projects$$), '42501', '(iv) TRUNCATE denied on canonical_external_projects');

select is(pg_temp.as_credits_reader_sqlstate($$insert into public.workspace_external_project_bindings(ws_id,canonical_project_id,is_enabled) values ('e3070000-0000-4000-8000-0000000000a1','e307-sentinel-proj',true)$$), '42501', '(iv) INSERT denied on workspace_external_project_bindings');
select is(pg_temp.as_credits_reader_sqlstate($$update public.workspace_external_project_bindings set is_enabled = false$$), '42501', '(iv) UPDATE denied on workspace_external_project_bindings');
select is(pg_temp.as_credits_reader_sqlstate($$delete from public.workspace_external_project_bindings$$), '42501', '(iv) DELETE denied on workspace_external_project_bindings');
select is(pg_temp.as_credits_reader_sqlstate($$truncate public.workspace_external_project_bindings$$), '42501', '(iv) TRUNCATE denied on workspace_external_project_bindings');

select is(pg_temp.as_credits_reader_sqlstate($$insert into public.workspace_external_project_collections(ws_id,slug,title,collection_type) values ('e3070000-0000-4000-8000-0000000000a1','x','x','singleton')$$), '42501', '(iv) INSERT denied on workspace_external_project_collections');
select is(pg_temp.as_credits_reader_sqlstate($$update public.workspace_external_project_collections set is_enabled = false$$), '42501', '(iv) UPDATE denied on workspace_external_project_collections');
select is(pg_temp.as_credits_reader_sqlstate($$delete from public.workspace_external_project_collections$$), '42501', '(iv) DELETE denied on workspace_external_project_collections');
select is(pg_temp.as_credits_reader_sqlstate($$truncate public.workspace_external_project_collections$$), '42501', '(iv) TRUNCATE denied on workspace_external_project_collections');

select is(pg_temp.as_credits_reader_sqlstate($$insert into public.workspace_external_project_entries(ws_id,collection_id,slug,title) values ('e3070000-0000-4000-8000-0000000000a1','e3070000-0000-4000-8000-0000000001a1','x','x')$$), '42501', '(iv) INSERT denied on workspace_external_project_entries');
select is(pg_temp.as_credits_reader_sqlstate($$update public.workspace_external_project_entries set status = 'draft'$$), '42501', '(iv) UPDATE denied on workspace_external_project_entries');
select is(pg_temp.as_credits_reader_sqlstate($$delete from public.workspace_external_project_entries$$), '42501', '(iv) DELETE denied on workspace_external_project_entries');
select is(pg_temp.as_credits_reader_sqlstate($$truncate public.workspace_external_project_entries$$), '42501', '(iv) TRUNCATE denied on workspace_external_project_entries');

-- 39: (ii) Draft entry invisibility
update public.workspace_external_project_entries
set status = 'draft' where id = 'e3070000-0000-4000-8000-0000000002a1';
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_entries'), '0'::jsonb, '(ii) draft _site-settings entry is invisible');
update public.workspace_external_project_entries
set status = 'published' where id = 'e3070000-0000-4000-8000-0000000002a1';

-- 40: (ii) Deleted entry invisibility
delete from public.workspace_external_project_entries
where id = 'e3070000-0000-4000-8000-0000000002a1';
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_entries'), '0'::jsonb, '(ii) deleted _site-settings entry is invisible');

-- 41-45: (ii) Flag-off via policy RPC hides all 4 tables
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000001"}', true);
select is(
  public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', false),
  true,
  'authenticated actor1 opts out workspace A via policy RPC'
);
reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.canonical_external_projects'), '0'::jsonb, '(ii) flag-off: 0 canonical projects visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_bindings'), '0'::jsonb, '(ii) flag-off: 0 bindings visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_collections'), '0'::jsonb, '(ii) flag-off: 0 collections visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_entries'), '0'::jsonb, '(ii) flag-off: 0 entries visible');

-- 46-52: (ii) Re-enable then disable binding AS service_role resets public_credits_enabled and hides all 4 tables
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000001"}', true);
select is(
  public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true),
  true,
  're-opt-in workspace A before disabled-binding check'
);
reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

set local role service_role;
update public.workspace_external_project_bindings
set is_enabled = false, updated_by = 'e3070000-0000-4000-8000-000000000001'
where ws_id = 'e3070000-0000-4000-8000-0000000000a1';
reset role;
select is(
  (select public_credits_enabled from public.workspace_external_project_bindings where ws_id = 'e3070000-0000-4000-8000-0000000000a1'),
  false,
  '(ii) disabling binding as service_role resets public_credits_enabled to false without credits_guard'
);
select is(
  (select count(*) from private.credits_policy_audit where ws_id = 'e3070000-0000-4000-8000-0000000000a1'),
  3::bigint,
  'all 3 policy RPC transitions audited'
);

select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.canonical_external_projects'), '0'::jsonb, '(ii) disabled binding: 0 canonical projects visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_bindings'), '0'::jsonb, '(ii) disabled binding: 0 bindings visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_collections'), '0'::jsonb, '(ii) disabled binding: 0 collections visible');
select is(pg_temp.as_credits_reader_jsonb('select to_jsonb(count(*)) from public.workspace_external_project_entries'), '0'::jsonb, '(ii) disabled binding: 0 entries visible');

-- =============================================================================
-- Part C (53-66): E307zb G4 (c4) — service_role CMS upsert/disable & credits_guard
-- Mirrors apps/cms/src/lib/external-projects/admin-store.ts and
-- apps/web/src/lib/external-projects/studio-setup.ts verbatim.
-- =============================================================================

-- 53-54: AS service_role, same-ID CMS upsert re-enabling the disabled binding succeeds and keeps public_credits_enabled = false
set local role service_role;
select lives_ok(
  $$insert into public.workspace_external_project_bindings (ws_id, canonical_project_id, is_enabled, updated_by)
    values ('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true, 'e3070000-0000-4000-8000-000000000001')
    on conflict (ws_id) do update set
      canonical_project_id = excluded.canonical_project_id,
      is_enabled = excluded.is_enabled,
      updated_by = excluded.updated_by,
      ws_id = excluded.ws_id$$,
  'G4(c4): service_role same-ID CMS upsert after disable succeeds without credits_guard'
);
reset role;
select is(
  (select public_credits_enabled from public.workspace_external_project_bindings where ws_id = 'e3070000-0000-4000-8000-0000000000a1'),
  false,
  'G4(c4): public_credits_enabled ends false after disable + same-ID CMS upsert'
);

-- 55-57: Re-opt-in, then AS service_role same-ID CMS upsert on active binding succeeds and preserves consent
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000001"}', true);
select is(
  public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true),
  true,
  'G4(c4): re-opt-in workspace A before active same-ID CMS upsert check'
);
reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

set local role service_role;
select lives_ok(
  $$insert into public.workspace_external_project_bindings (ws_id, canonical_project_id, is_enabled, updated_by)
    values ('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true, 'e3070000-0000-4000-8000-000000000001')
    on conflict (ws_id) do update set
      canonical_project_id = excluded.canonical_project_id,
      is_enabled = excluded.is_enabled,
      updated_by = excluded.updated_by,
      ws_id = excluded.ws_id$$,
  'G4(c4): service_role same-ID CMS upsert on opted-in binding succeeds without credits_guard'
);
reset role;
select is(
  (select public_credits_enabled from public.workspace_external_project_bindings where ws_id = 'e3070000-0000-4000-8000-0000000000a1'),
  true,
  'G4(c4): active same-ID CMS upsert preserves consent'
);

-- 58-61: AS service_role, admin-store unbind upsert (is_enabled=false) resets flag to false, then same-ID CMS upsert keeps flag false
set local role service_role;
select lives_ok(
  $$insert into public.workspace_external_project_bindings (ws_id, canonical_project_id, is_enabled, updated_by)
    values ('e3070000-0000-4000-8000-0000000000a1', null, false, 'e3070000-0000-4000-8000-000000000001')
    on conflict (ws_id) do update set
      canonical_project_id = excluded.canonical_project_id,
      is_enabled = excluded.is_enabled,
      updated_by = excluded.updated_by,
      ws_id = excluded.ws_id$$,
  'G4(c4): service_role admin-store unbind CMS upsert succeeds without credits_guard'
);
reset role;
select is(
  (select public_credits_enabled from public.workspace_external_project_bindings where ws_id = 'e3070000-0000-4000-8000-0000000000a1'),
  false,
  'G4(c4): admin-store unbind CMS upsert resets public_credits_enabled to false'
);

set local role service_role;
select lives_ok(
  $$insert into public.workspace_external_project_bindings (ws_id, canonical_project_id, is_enabled, updated_by)
    values ('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true, 'e3070000-0000-4000-8000-000000000001')
    on conflict (ws_id) do update set
      canonical_project_id = excluded.canonical_project_id,
      is_enabled = excluded.is_enabled,
      updated_by = excluded.updated_by,
      ws_id = excluded.ws_id$$,
  'G4(c4): service_role studio-setup same-ID upsert after unbind succeeds without credits_guard'
);
reset role;
select is(
  (select public_credits_enabled from public.workspace_external_project_bindings where ws_id = 'e3070000-0000-4000-8000-0000000000a1'),
  false,
  'G4(c4): public_credits_enabled stays false after re-bind CMS upsert'
);

-- 62-64: Re-opt-in, then different-ID CMS upsert AS service_role resets public_credits_enabled to false
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000001"}', true);
select is(
  public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-sentinel-proj', true),
  true,
  'G4(c4): re-opt-in workspace A before different-ID CMS upsert check'
);
reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

set local role service_role;
select lives_ok(
  $$insert into public.workspace_external_project_bindings (ws_id, canonical_project_id, is_enabled, updated_by)
    values ('e3070000-0000-4000-8000-0000000000a1', 'e307-hidden-proj', true, 'e3070000-0000-4000-8000-000000000001')
    on conflict (ws_id) do update set
      canonical_project_id = excluded.canonical_project_id,
      is_enabled = excluded.is_enabled,
      updated_by = excluded.updated_by,
      ws_id = excluded.ws_id$$,
  'G4(c4): service_role different-ID CMS upsert succeeds without credits_guard'
);
reset role;
select is(
  (select public_credits_enabled from public.workspace_external_project_bindings where ws_id = 'e3070000-0000-4000-8000-0000000000a1'),
  false,
  'G4(c4): different-ID CMS upsert resets public_credits_enabled to false'
);

-- 65-66: Direct UPDATE of public_credits_enabled by service_role -> 42501 credits_guard (both false->true and via conflict DO UPDATE)
set local role service_role;
select throws_ok(
  $$update public.workspace_external_project_bindings set public_credits_enabled = true where ws_id = 'e3070000-0000-4000-8000-0000000000a1'$$,
  '42501', 'credits_guard requires the policy RPC',
  'G4(c4): direct UPDATE of public_credits_enabled by service_role raises 42501 credits_guard'
);
select throws_ok(
  $$insert into public.workspace_external_project_bindings (ws_id, canonical_project_id, is_enabled, public_credits_enabled)
    values ('e3070000-0000-4000-8000-0000000000a1', 'e307-hidden-proj', true, true)
    on conflict (ws_id) do update set public_credits_enabled = true$$,
  '42501', 'credits_guard requires the policy RPC',
  'G4(c4): upsert directly setting public_credits_enabled by service_role raises 42501 credits_guard'
);
reset role;

-- =============================================================================
-- Part D (67-73): G5 caller-scope assertions for policy RPC and Companion r3 X1
-- =============================================================================

-- 67. Non-member authenticated actor2 denied set_workspace_public_credits on WS A
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000002"}', true);
select throws_ok(
  $$select public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-hidden-proj', true)$$,
  '42501', null,
  'G5 caller-scope: non-member authenticated actor2 denied policy RPC on WS A'
);

-- 68. Plain member actor3 (without publish_external_projects) denied set_workspace_public_credits on WS A
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000003"}', true);
select throws_ok(
  $$select public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-hidden-proj', true)$$,
  '42501', null,
  'G5 caller-scope: member without publish_external_projects denied policy RPC'
);

-- 69. Null auth.uid() denied set_workspace_public_credits
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$select public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-hidden-proj', true)$$,
  '42501', null,
  'G5 caller-scope: null auth.uid() denied policy RPC'
);

-- 70. Authenticated actor2 cannot impersonate creator actor1 in has_workspace_permission after Companion r3
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000002"}', true);
select is(
  public.has_workspace_permission('e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-000000000001', 'publish_external_projects'),
  false,
  'G5 caller-scope: authenticated actor2 cannot impersonate actor1 in has_workspace_permission'
);

-- 71. Authenticated creator actor1 self-check works in has_workspace_permission after Companion r3
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"e3070000-0000-4000-8000-000000000001"}', true);
select is(
  public.has_workspace_permission('e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-000000000001', 'publish_external_projects'),
  true,
  'G5 caller-scope: authenticated creator actor1 self-check succeeds after Companion r3'
);
reset role;

-- 72-73. anon denied policy RPC (42501) and caller-bound to false on has_workspace_permission (no 42501)
set local role anon;
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok(
  $$select public.set_workspace_public_credits('e3070000-0000-4000-8000-0000000000a1', 'e307-hidden-proj', true)$$,
  '42501', null,
  'G5 caller-scope: anon denied set_workspace_public_credits'
);
select is(
  public.has_workspace_permission('e3070000-0000-4000-8000-0000000000a1', 'e3070000-0000-4000-8000-000000000001', 'publish_external_projects'),
  false,
  'G5 caller-scope: anon has_workspace_permission stays callable for RLS and evaluates false'
);
reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

select * from finish();
rollback;
