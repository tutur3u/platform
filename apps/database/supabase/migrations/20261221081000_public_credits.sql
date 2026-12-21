-- Supervised migration only. No password in source. Provision pooler credentials separately.
create role credits_reader login noinherit nosuperuser nocreatedb nocreaterole
  noreplication nobypassrls connection limit 8;
alter role credits_reader set statement_timeout = '5s';
alter role credits_reader set search_path = pg_catalog;
grant usage on schema public to credits_reader;

alter table public.workspace_external_project_bindings
  add column public_credits_enabled boolean not null default false;

create table private.credits_policy_audit (
  actor uuid not null, ws_id uuid not null, project text not null,
  was_enabled boolean not null, enabled boolean not null,
  changed_at timestamptz not null default clock_timestamp()
);
revoke all on private.credits_policy_audit from public, anon, authenticated, service_role, credits_reader;
alter table private.credits_policy_audit enable row level security;

create function public.set_workspace_public_credits(p_ws uuid, p_project text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  actor uuid := auth.uid();
  previous boolean;
  affected integer;
begin
  if actor is null or not coalesce(public.is_org_member(actor,p_ws),false)
      or not coalesce(public.has_workspace_permission(p_ws,actor,'publish_external_projects'),false) then
    raise insufficient_privilege;
  end if;
  select public_credits_enabled into previous
  from public.workspace_external_project_bindings
  where ws_id=p_ws and canonical_project_id=p_project and is_enabled for update;
  if not found then return false; end if;
  if not coalesce(public.is_org_member(actor,p_ws),false)
      or not coalesce(public.has_workspace_permission(p_ws,actor,'publish_external_projects'),false) then
    raise insufficient_privilege;
  end if;
  update public.workspace_external_project_bindings set public_credits_enabled=p_enabled
    where ws_id=p_ws and canonical_project_id=p_project and is_enabled;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Unexpected binding cardinality'; end if;
  insert into private.credits_policy_audit(actor,ws_id,project,was_enabled,enabled)
    values(actor,p_ws,p_project,previous,p_enabled);
  return true;
end $$;
revoke all on function public.set_workspace_public_credits(uuid,text,boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.set_workspace_public_credits(uuid,text,boolean) review=E307n
grant execute on function public.set_workspace_public_credits(uuid,text,boolean) to authenticated;

-- A same-ID CMS upsert preserves consent. Actual changes reset via credits_disable.
-- tuturuuu: no-grant (trigger)
create function private.reset_public_credits() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  new.public_credits_enabled := false;
  return new;
end $$;
revoke all on function private.reset_public_credits() from public,anon,authenticated,service_role;
create trigger credits_reset before insert
on public.workspace_external_project_bindings for each row execute function private.reset_public_credits();
create trigger credits_disable before update on public.workspace_external_project_bindings
for each row when (not new.is_enabled or new.canonical_project_id is distinct from old.canonical_project_id
  or new.ws_id is distinct from old.ws_id) execute function private.reset_public_credits();

-- Existing table-wide UPDATE grants cannot be used to change consent directly.
-- tuturuuu: no-grant (trigger)
create function private.guard_public_credits() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if current_user <> pg_get_userbyid((select proowner from pg_proc
    where oid='public.set_workspace_public_credits(uuid,text,boolean)'::regprocedure)) then
    raise insufficient_privilege using message = 'credits_guard requires the policy RPC';
  end if;
  return new;
end $$;
revoke all on function private.guard_public_credits() from public,anon,authenticated,service_role;
create trigger credits_guard before update of public_credits_enabled
on public.workspace_external_project_bindings for each row execute function private.guard_public_credits();

-- Break the project/binding policy cycle. Only a boolean for a public project is observable.
-- tuturuuu: no-grant (internal)
create function public.credits_project_visible(p_id text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.workspace_external_project_bindings b
    join public.canonical_external_projects p on p.id=b.canonical_project_id
    where p.id=p_id and p.adapter='custom' and p.is_active and b.is_enabled and b.public_credits_enabled
  )
$$;
revoke all on function public.credits_project_visible(text) from public,anon,authenticated,service_role;
grant execute on function public.credits_project_visible(text) to credits_reader;

-- Pair each positive policy with a restrictive ceiling in case of existing PUBLIC policies.
grant select (id,adapter,is_active) on public.canonical_external_projects to credits_reader;
create policy credits_visible on public.canonical_external_projects
  for select to credits_reader using (is_active and adapter='custom' and public.credits_project_visible(id));
create policy credits_ceiling on public.canonical_external_projects
  as restrictive for select to credits_reader using (is_active and adapter='custom' and public.credits_project_visible(id));

grant select (ws_id,canonical_project_id,is_enabled,public_credits_enabled) on public.workspace_external_project_bindings to credits_reader;
create policy credits_visible on public.workspace_external_project_bindings
  for select to credits_reader using (is_enabled and public_credits_enabled and public.credits_project_visible(canonical_project_id));
create policy credits_ceiling on public.workspace_external_project_bindings
  as restrictive for select to credits_reader using (is_enabled and public_credits_enabled and public.credits_project_visible(canonical_project_id));

grant select (id,ws_id,slug,is_enabled) on public.workspace_external_project_collections to credits_reader;
create policy credits_visible on public.workspace_external_project_collections
  for select to credits_reader using (is_enabled and slug='side-banners' and exists (
    select 1 from public.workspace_external_project_bindings b
    where b.is_enabled and b.public_credits_enabled
      and b.ws_id=workspace_external_project_collections.ws_id));
create policy credits_ceiling on public.workspace_external_project_collections
  as restrictive for select to credits_reader using (is_enabled and slug='side-banners' and exists (
    select 1 from public.workspace_external_project_bindings b
    where b.is_enabled and b.public_credits_enabled
      and b.ws_id=workspace_external_project_collections.ws_id));

grant select (id,ws_id,collection_id,slug,status,profile_data) on public.workspace_external_project_entries to credits_reader;
create policy credits_visible on public.workspace_external_project_entries
  for select to credits_reader using (status='published' and slug='_site-settings' and exists (
    select 1 from public.workspace_external_project_collections c
    where c.is_enabled and c.slug='side-banners'
      and c.ws_id=workspace_external_project_entries.ws_id and c.id=workspace_external_project_entries.collection_id));
create policy credits_ceiling on public.workspace_external_project_entries
  as restrictive for select to credits_reader using (status='published' and slug='_site-settings' and exists (
    select 1 from public.workspace_external_project_collections c
    where c.is_enabled and c.slug='side-banners'
      and c.ws_id=workspace_external_project_entries.ws_id and c.id=workspace_external_project_entries.collection_id));

-- Fail the supervised transaction on inherited access or missing RLS.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution, E307n
do $$
declare
  excess text;
begin
  -- E307o/E307s R3. Effective EXECUTE includes PUBLIC. Do not filter on schema
  -- USAGE or anon parity. Approved signatures are resolved by OID. Platform-owned
  -- pg_graphql helpers are exempt only when owned by supabase_admin in schema
  -- graphql and unreachable to credits_reader (no schema USAGE).
  if pg_catalog.to_regnamespace('graphql') is not null
    and pg_catalog.has_schema_privilege('credits_reader', 'graphql', 'USAGE') then
    raise exception 'R3 credits_reader unexpectedly has USAGE on schema graphql';
  end if;
  if pg_catalog.to_regnamespace('pgsodium') is not null
    and pg_catalog.has_schema_privilege('credits_reader', 'pgsodium', 'USAGE') then
    raise exception 'R3 credits_reader unexpectedly has USAGE on schema pgsodium';
  end if;
  select pg_catalog.string_agg(
    pg_catalog.format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.oidvectortypes(p.proargtypes)),
    E'\n' order by n.nspname, p.proname, p.oid
  ) into excess
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and n.nspname <> 'pg_catalog'
    and pg_catalog.has_function_privilege('credits_reader', p.oid, 'EXECUTE')
    and p.oid not in ('public.credits_project_visible(text)'::pg_catalog.regprocedure)
    and not (
      n.nspname = 'graphql'
      and pg_catalog.pg_get_userbyid(p.proowner) = 'supabase_admin'
      and not pg_catalog.has_schema_privilege('credits_reader', n.oid, 'USAGE')
      and coalesce(
        p.oid in (
          pg_catalog.to_regprocedure('graphql.get_schema_version()'),
          pg_catalog.to_regprocedure('graphql.increment_schema_version()')
        ),
        false
      )
    )
    and not (
      n.nspname = 'pgsodium'
      and pg_catalog.pg_get_userbyid(p.proowner) = 'supabase_admin'
      and not pg_catalog.has_schema_privilege('credits_reader', n.oid, 'USAGE')
      and case
        when n.nspname = 'pgsodium' then
          pg_catalog.format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.oidvectortypes(p.proargtypes)) in (
            'pgsodium.create_key(pgsodium.key_type, text, bytea, bytea, uuid, bytea, timestamp with time zone, text)',
            'pgsodium.disable_security_label_trigger()',
            'pgsodium.enable_security_label_trigger()',
            'pgsodium.get_key_by_id(uuid)',
            'pgsodium.get_key_by_name(text)',
            'pgsodium.get_named_keys(text)',
            'pgsodium.mask_role(regrole, text, text)',
            'pgsodium.update_mask(oid, boolean)'
          )
        else false
      end
    );
  if excess is not null then
    raise exception 'R3 unexpected credits_reader SECURITY DEFINER EXECUTE: %', excess;
  end if;

  -- Effective privileges include PUBLIC. Check each sequence privilege separately.
  select string_agg(item, E'\n' order by item) into excess
  from (
    select format('USAGE schema %I', n.nspname) as item
    from pg_namespace n
    where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
      and has_schema_privilege('credits_reader',n.oid,'USAGE')
      and has_schema_privilege('anon',n.oid,'USAGE') is not true
    union all
    select format('EXECUTE %I.%I(%s)',n.nspname,p.proname,oidvectortypes(p.proargtypes))
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where has_schema_privilege('credits_reader',n.oid,'USAGE')
      and has_function_privilege('credits_reader',p.oid,'EXECUTE')
      and has_function_privilege('anon',p.oid,'EXECUTE') is not true
      and p.oid <> 'public.credits_project_visible(text)'::regprocedure
    union all
    select format('%s sequence %I.%I',v.privilege,n.nspname,c.relname)
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join (values ('USAGE'),('SELECT'),('UPDATE')) as v(privilege)
    where case when c.relkind='S' then
      has_sequence_privilege('credits_reader',c.oid,v.privilege)
      and has_sequence_privilege('anon',c.oid,v.privilege) is not true
    else false end
  ) as differences;
  if excess is not null then
    raise exception 'credits_reader privileges exceed anon: %', excess;
  end if;
  if exists (select 1 from pg_auth_members where member='credits_reader'::regrole)
    or has_schema_privilege('credits_reader','private','USAGE')
    or has_schema_privilege('credits_reader','public','CREATE')
    or exists (
      select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p','v','m','f') and (
        has_table_privilege('credits_reader',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')
        or has_any_column_privilege('credits_reader',c.oid,'INSERT,UPDATE')
        or case when c.relname in ('canonical_external_projects','workspace_external_project_bindings',
          'workspace_external_project_collections','workspace_external_project_entries')
          then not c.relrowsecurity or has_table_privilege('credits_reader',c.oid,'SELECT')
          else has_any_column_privilege('credits_reader',c.oid,'SELECT') end
      )
    ) then
    raise exception 'Unexpected effective credits reader access or missing RLS';
  end if;
end $$;
