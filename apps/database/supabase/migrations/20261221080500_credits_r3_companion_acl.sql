-- Supervised & automated migration (E307zc Companion r3).
-- Embeds P1 pre-asserts and the E307v/E307z v2d guard (counts-only, zero dynamic SQL)
-- before revoking PUBLIC EXECUTE on public.has_workspace_permission(uuid,uuid,text),
-- preserving PR 7178 anon/authenticated/service_role EXECUTE (E307s) and predefined data roles (E307z).
set local lock_timeout = '5s';
set local statement_timeout = '300s';

-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution, E307zc
do $$
declare
  v2a_count integer := 0;
  v2b_count integer := 0;
  v2c_count integer := 0;
  v2e_count integer := 0;
  v2f_count integer := 0;
  v2g_count integer := 0;
begin
  -- E307zc P1(a): migration must run as postgres.
  if current_user <> 'postgres' then
    raise exception 'E307zc P1 failed: current_user must be postgres';
  end if;

  -- E307zc P1(b): both predefined data roles must exist.
  if pg_catalog.to_regrole('pg_read_all_data') is null
     or pg_catalog.to_regrole('pg_write_all_data') is null then
    raise exception 'E307zc P1 failed: predefined data roles absent';
  end if;

  -- E307zc P1(c): if cron.job exists, current_user must see all rows (SELECT + BYPASSRLS/SUPERUSER when RLS is on).
  if pg_catalog.to_regclass('cron.job') is not null then
    if not pg_catalog.has_table_privilege(current_user, 'cron.job'::pg_catalog.regclass, 'SELECT') then
      raise exception 'E307zc P1 failed: cron.job not readable';
    end if;
    if exists (
      select 1
      from pg_catalog.pg_class c
      where c.oid = 'cron.job'::pg_catalog.regclass
        and c.relrowsecurity
    ) and not exists (
      select 1
      from pg_catalog.pg_roles r
      where r.rolname = current_user
        and (r.rolsuper or r.rolbypassrls)
    ) then
      raise exception 'E307zc P1 failed: cron.job RLS hides rows from current_user';
    end if;
  end if;

  -- (d3) Assert PUBLIC currently has EXECUTE on X1; otherwise stop closed as unexpected pre-state.
  if not pg_catalog.has_function_privilege(
    'public',
    'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure,
    'EXECUTE'
  ) then
    raise exception 'unexpected pre-state';
  end if;

  with recursive
  x1 as (
    select p.oid, p.proowner, p.proacl
    from pg_catalog.pg_proc p
    where p.oid = 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure
  ),
  losing_roles as (
    select r.oid, r.rolname, r.rolsuper, r.rolbypassrls
    from pg_catalog.pg_roles r
    cross join x1
    where pg_catalog.has_function_privilege(r.oid, x1.oid, 'EXECUTE')
      and not r.rolsuper
      and not pg_catalog.pg_has_role(r.oid, x1.proowner, 'USAGE')
      and not pg_catalog.pg_has_role(r.oid, 'anon'::pg_catalog.regrole, 'USAGE')
      and not pg_catalog.pg_has_role(r.oid, 'authenticated'::pg_catalog.regrole, 'USAGE')
      and not pg_catalog.pg_has_role(r.oid, 'service_role'::pg_catalog.regrole, 'USAGE')
      and not pg_catalog.pg_has_role(r.oid, 'pg_read_all_data'::pg_catalog.regrole, 'USAGE')
      and not pg_catalog.pg_has_role(r.oid, 'pg_write_all_data'::pg_catalog.regrole, 'USAGE')
      and not exists (
        select 1
        from pg_catalog.aclexplode(coalesce(x1.proacl, pg_catalog.acldefault('f', x1.proowner))) a
        where a.grantee <> 0
          and a.privilege_type = 'EXECUTE'
          and pg_catalog.pg_has_role(r.oid, a.grantee, 'USAGE')
      )
  ),
  all_funcs as (
    select
      p.oid,
      n.nspname,
      p.proname,
      p.proargtypes,
      p.proowner,
      p.prosecdef,
      p.proacl,
      pg_catalog.regexp_replace(p.proname, '([.^$*+?()[\]{}|\\])', '\\\1', 'g') as proname_re,
      case
        when p.prosqlbody is not null then pg_catalog.pg_get_functiondef(p.oid)
        else coalesce(p.prosrc, '')
      end as body
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    join pg_catalog.pg_language l on l.oid = p.prolang
    cross join x1
    where n.nspname <> 'pg_catalog'
      and n.nspname <> 'information_schema'
      and p.prokind in ('f', 'p')
      and l.lanname not in ('c', 'internal')
      and p.oid <> x1.oid
  ),
  invoker_reach_raw as (
    select
      f.oid,
      f.nspname,
      f.proname,
      f.proname_re,
      array[f.oid] as path,
      1 as depth
    from all_funcs f
    where not f.prosecdef
      and pg_catalog.strpos(pg_catalog.lower(f.body), 'has_workspace_permission') > 0
      and f.body ~* '\mhas_workspace_permission"?\s*\('
    union all
    select
      c.oid,
      c.nspname,
      c.proname,
      c.proname_re,
      r.path || c.oid,
      r.depth + 1
    from all_funcs c
    join invoker_reach_raw r
      on not c.prosecdef
      and not (c.oid = any(r.path))
      and r.depth < 16
      and pg_catalog.strpos(pg_catalog.lower(c.body), pg_catalog.lower(r.proname)) > 0
      and c.body ~* ('\m' || r.proname_re || '"?\s*\(')
  ),
  invoker_reaches_x1 as (
    select distinct oid, nspname, proname, proname_re
    from invoker_reach_raw
  ),
  v2a as (
    select 1
    from all_funcs f
    join losing_roles lr on lr.oid = f.proowner
    where (
        pg_catalog.strpos(pg_catalog.lower(f.body), 'has_workspace_permission') > 0
        and f.body ~* '\mhas_workspace_permission"?\s*\('
      )
      or exists (
        select 1
        from invoker_reaches_x1 iv
        where iv.oid = f.oid
           or (
             pg_catalog.strpos(pg_catalog.lower(f.body), pg_catalog.lower(iv.proname)) > 0
             and f.body ~* ('\m' || iv.proname_re || '"?\s*\(')
           )
      )
  ),
  v2b as (
    select distinct lr.oid as role_oid, f.oid as func_oid, a.grantee
    from invoker_reaches_x1 iv
    join all_funcs f on f.oid = iv.oid
    cross join lateral pg_catalog.aclexplode(coalesce(f.proacl, pg_catalog.acldefault('f', f.proowner))) a
    join losing_roles lr
      on a.grantee <> 0
      and a.privilege_type = 'EXECUTE'
      and pg_catalog.pg_has_role(lr.oid, a.grantee, 'USAGE')
  ),
  x1_policies as (
    select
      pol.polroles,
      c.oid as reloid,
      c.relowner,
      c.relforcerowsecurity
    from pg_catalog.pg_policy pol
    join pg_catalog.pg_class c on c.oid = pol.polrelid
    cross join lateral (
      select
        coalesce(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), '')
        || ' '
        || coalesce(pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid), '') as expr_text
    ) e
    where c.relrowsecurity
      and (
        (
          pg_catalog.strpos(pg_catalog.lower(e.expr_text), 'has_workspace_permission') > 0
          and e.expr_text ~* '\mhas_workspace_permission"?\s*\('
        )
        or exists (
          select 1
          from invoker_reaches_x1 iv
          where pg_catalog.strpos(pg_catalog.lower(e.expr_text), pg_catalog.lower(iv.proname)) > 0
            and e.expr_text ~* ('\m' || iv.proname_re || '"?\s*\(')
        )
      )
  ),
  v2c as (
    select 1
    from x1_policies p
    join losing_roles lr
      on not lr.rolbypassrls
      and (lr.oid <> p.relowner or p.relforcerowsecurity)
      and (
        0::oid = any(p.polroles)
        or exists (
          select 1
          from pg_catalog.unnest(p.polroles) as pr(rid)
          where pr.rid <> 0
            and pg_catalog.pg_has_role(lr.oid, pr.rid, 'USAGE')
        )
      )
      and (
        pg_catalog.has_table_privilege(lr.oid, p.reloid, 'SELECT,INSERT,UPDATE,DELETE')
        or pg_catalog.has_any_column_privilege(lr.oid, p.reloid, 'SELECT,INSERT,UPDATE')
      )
  ),
  v2e as (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    cross join lateral (
      select coalesce(pg_catalog.pg_get_triggerdef(t.oid, false), '') as trig_text
    ) w
    join losing_roles lr
      on pg_catalog.has_table_privilege(lr.oid, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      or pg_catalog.has_any_column_privilege(lr.oid, c.oid, 'INSERT,UPDATE')
    where not t.tgisinternal
      and (
        exists (select 1 from invoker_reaches_x1 iv where iv.oid = t.tgfoid)
        or (
          pg_catalog.strpos(pg_catalog.lower(w.trig_text), 'has_workspace_permission') > 0
          and w.trig_text ~* '\mhas_workspace_permission"?\s*\('
        )
        or exists (
          select 1
          from invoker_reaches_x1 iv
          where pg_catalog.strpos(pg_catalog.lower(w.trig_text), pg_catalog.lower(iv.proname)) > 0
            and w.trig_text ~* ('\m' || iv.proname_re || '"?\s*\(')
        )
      )
  ),
  rel_exprs as (
    select
      c.oid as reloid,
      c.relowner,
      coalesce(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid), '') as expr_text
    from pg_catalog.pg_attrdef ad
    join pg_catalog.pg_attribute att
      on att.attrelid = ad.adrelid and att.attnum = ad.adnum and not att.attisdropped
    join pg_catalog.pg_class c on c.oid = ad.adrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname <> 'pg_catalog' and n.nspname <> 'information_schema'
    union all
    select
      c.oid as reloid,
      c.relowner,
      coalesce(pg_catalog.pg_get_expr(con.conbin, con.conrelid), '') as expr_text
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class c on c.oid = con.conrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where con.contype = 'c'
      and con.conrelid <> 0
      and n.nspname <> 'pg_catalog' and n.nspname <> 'information_schema'
    union all
    select
      tbl.oid as reloid,
      tbl.relowner,
      coalesce(pg_catalog.pg_get_expr(idx.indexprs, idx.indrelid), '')
        || ' '
        || coalesce(pg_catalog.pg_get_expr(idx.indpred, idx.indrelid), '') as expr_text
    from pg_catalog.pg_index idx
    join pg_catalog.pg_class tbl on tbl.oid = idx.indrelid
    join pg_catalog.pg_namespace n on n.oid = tbl.relnamespace
    where (idx.indexprs is not null or idx.indpred is not null)
      and n.nspname <> 'pg_catalog' and n.nspname <> 'information_schema'
    union all
    select
      c.oid as reloid,
      c.relowner,
      coalesce(pg_catalog.pg_get_viewdef(c.oid), '') as expr_text
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('v', 'm')
      and n.nspname <> 'pg_catalog' and n.nspname <> 'information_schema'
  ),
  reaching_exprs as (
    select e.reloid, e.relowner
    from rel_exprs e
    where (
        pg_catalog.strpos(pg_catalog.lower(e.expr_text), 'has_workspace_permission') > 0
        and e.expr_text ~* '\mhas_workspace_permission"?\s*\('
      )
      or exists (
        select 1
        from invoker_reaches_x1 iv
        where pg_catalog.strpos(pg_catalog.lower(e.expr_text), pg_catalog.lower(iv.proname)) > 0
          and e.expr_text ~* ('\m' || iv.proname_re || '"?\s*\(')
      )
  ),
  v2f as (
    select 1
    from reaching_exprs re
    join losing_roles lr
      on lr.oid = re.relowner
      or pg_catalog.has_table_privilege(lr.oid, re.reloid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or pg_catalog.has_any_column_privilege(lr.oid, re.reloid, 'SELECT,INSERT,UPDATE,REFERENCES')
  )
  select
    (select count(*) from v2a),
    (select count(*) from v2b),
    (select count(*) from v2c),
    (select count(*) from v2e),
    (select count(*) from v2f)
  into v2a_count, v2b_count, v2c_count, v2e_count, v2f_count;

  -- Static read-only pg_cron check (lazy PL/pgSQL planning skips this branch when cron.job does not exist).
  if pg_catalog.to_regclass('cron.job') is not null then
    with recursive
    x1 as (
      select p.oid, p.proowner, p.proacl
      from pg_catalog.pg_proc p
      where p.oid = 'public.has_workspace_permission(uuid,uuid,text)'::pg_catalog.regprocedure
    ),
    losing_roles as (
      select r.oid, r.rolname
      from pg_catalog.pg_roles r
      cross join x1
      where pg_catalog.has_function_privilege(r.oid, x1.oid, 'EXECUTE')
        and not r.rolsuper
        and not pg_catalog.pg_has_role(r.oid, x1.proowner, 'USAGE')
        and not pg_catalog.pg_has_role(r.oid, 'anon'::pg_catalog.regrole, 'USAGE')
        and not pg_catalog.pg_has_role(r.oid, 'authenticated'::pg_catalog.regrole, 'USAGE')
        and not pg_catalog.pg_has_role(r.oid, 'service_role'::pg_catalog.regrole, 'USAGE')
        and not pg_catalog.pg_has_role(r.oid, 'pg_read_all_data'::pg_catalog.regrole, 'USAGE')
        and not pg_catalog.pg_has_role(r.oid, 'pg_write_all_data'::pg_catalog.regrole, 'USAGE')
        and not exists (
          select 1
          from pg_catalog.aclexplode(coalesce(x1.proacl, pg_catalog.acldefault('f', x1.proowner))) a
          where a.grantee <> 0
            and a.privilege_type = 'EXECUTE'
            and pg_catalog.pg_has_role(r.oid, a.grantee, 'USAGE')
        )
    ),
    all_funcs as (
      select
        p.oid,
        p.proname,
        p.prosecdef,
        pg_catalog.regexp_replace(p.proname, '([.^$*+?()[\]{}|\\])', '\\\1', 'g') as proname_re,
        case
          when p.prosqlbody is not null then pg_catalog.pg_get_functiondef(p.oid)
          else coalesce(p.prosrc, '')
        end as body
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      join pg_catalog.pg_language l on l.oid = p.prolang
      cross join x1
      where n.nspname <> 'pg_catalog'
        and n.nspname <> 'information_schema'
        and p.prokind in ('f', 'p')
        and l.lanname not in ('c', 'internal')
        and p.oid <> x1.oid
    ),
    invoker_reach_raw as (
      select f.oid, f.proname, f.proname_re, array[f.oid] as path, 1 as depth
      from all_funcs f
      where not f.prosecdef
        and pg_catalog.strpos(pg_catalog.lower(f.body), 'has_workspace_permission') > 0
        and f.body ~* '\mhas_workspace_permission"?\s*\('
      union all
      select c.oid, c.proname, c.proname_re, r.path || c.oid, r.depth + 1
      from all_funcs c
      join invoker_reach_raw r
        on not c.prosecdef
        and not (c.oid = any(r.path))
        and r.depth < 16
        and pg_catalog.strpos(pg_catalog.lower(c.body), pg_catalog.lower(r.proname)) > 0
        and c.body ~* ('\m' || r.proname_re || '"?\s*\(')
    ),
    invoker_reaches_x1 as (
      select distinct oid, proname, proname_re from invoker_reach_raw
    )
    select count(*)
    into v2g_count
    from cron.job j
    join losing_roles lr on lr.rolname::text = j.username
    where (
        pg_catalog.strpos(pg_catalog.lower(coalesce(j.command, '')), 'has_workspace_permission') > 0
        and coalesce(j.command, '') ~* '\mhas_workspace_permission"?\s*\('
      )
      or exists (
        select 1
        from invoker_reaches_x1 iv
        where pg_catalog.strpos(pg_catalog.lower(coalesce(j.command, '')), pg_catalog.lower(iv.proname)) > 0
          and coalesce(j.command, '') ~* ('\m' || iv.proname_re || '"?\s*\(')
      );
  end if;

  -- (d2) RAISE carries counts only — zero function, role, table, policy, trigger, or job names.
  if v2a_count > 0 or v2b_count > 0 or v2c_count > 0
     or v2e_count > 0 or v2f_count > 0 or v2g_count > 0 then
    raise exception 'E307v v2d pre-companion guard failed: v2a=% v2b=% v2c=% v2e=% v2f=% v2g=%',
      v2a_count, v2b_count, v2c_count, v2e_count, v2f_count, v2g_count;
  end if;
end $$;

revoke execute on function public.has_workspace_permission(uuid, uuid, text)
  from public;

-- tuturuuu: reviewed(function-grant): public.has_workspace_permission(uuid,uuid,text) anon-required review=E307s
grant execute on function public.has_workspace_permission(uuid, uuid, text) -- allow-anon-grant: preserve PR 7178 RLS caller contract while revoking PUBLIC (E307s)
  to anon, authenticated, service_role;

-- tuturuuu: reviewed(function-grant): public.has_workspace_permission(uuid,uuid,text) review=E307z
grant execute on function public.has_workspace_permission(uuid, uuid, text)
  to pg_read_all_data, pg_write_all_data;
