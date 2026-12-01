begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(20);

-- Helper runs a single SQL statement under a target login role and resets role
-- before returning either the scalar text result or the raised SQLSTATE.
create function pg_temp.run_as(p_role text, p_sql text)
returns text
language plpgsql
as $$
declare
  v_result text;
begin
  execute format('set local role %I', p_role);
  begin
    if p_sql ~* '^\s*select' then
      execute p_sql into v_result;
      v_result := coalesce(v_result, 'ok');
    else
      execute p_sql;
      v_result := 'ok';
    end if;
  exception when others then
    v_result := sqlstate;
  end;
  execute 'reset role';
  return v_result;
end;
$$;

-- 1. All three LOGIN roles exist with exact restrictive PG16 capabilities.
select is(
  (
    select count(*)::integer
    from pg_catalog.pg_roles
    where rolname in (
      'tuturuuu_ai_provider_admin_login',
      'tuturuuu_ai_provider_verify_login',
      'tuturuuu_ai_provider_runtime_login'
    )
      and rolcanlogin
      and rolinherit
      and not rolsuper
      and not rolcreatedb
      and not rolcreaterole
      and not rolreplication
      and not rolbypassrls
  ),
  3::integer,
  'all three AI provider login roles exist with restrictive capabilities and inherit enabled'
);

-- 2. All three LOGIN roles are created passwordless.
select is(
  (
    select count(*)::integer
    from pg_catalog.pg_authid
    where rolname in (
      'tuturuuu_ai_provider_admin_login',
      'tuturuuu_ai_provider_verify_login',
      'tuturuuu_ai_provider_runtime_login'
    )
      and rolpassword is null
  ),
  3::integer,
  'all three AI provider login roles start passwordless'
);

-- 3. Search path is pinned on every login role.
select is(
  (
    select count(*)::integer
    from pg_catalog.pg_roles
    where rolname in (
      'tuturuuu_ai_provider_admin_login',
      'tuturuuu_ai_provider_verify_login',
      'tuturuuu_ai_provider_runtime_login'
    )
      and 'search_path=pg_catalog, pg_temp' = any(rolconfig)
  ),
  3::integer,
  'all three AI provider login roles pin search_path to pg_catalog, pg_temp'
);

-- 4. Exact 1-to-1 membership with inherit=true, set=false, admin=false.
select is_empty(
  $$
    with expected(login_role, group_role) as (
      values
        ('tuturuuu_ai_provider_admin_login', 'ai_provider_credentials_admin'),
        ('tuturuuu_ai_provider_verify_login', 'ai_provider_credentials_verify'),
        ('tuturuuu_ai_provider_runtime_login', 'ai_provider_credentials_runtime')
    ),
    actual as (
      select
        l.rolname as login_role,
        g.rolname as group_role,
        m.inherit_option,
        m.set_option,
        m.admin_option
      from pg_catalog.pg_auth_members as m
      join pg_catalog.pg_roles as l on l.oid = m.member
      join pg_catalog.pg_roles as g on g.oid = m.roleid
      where l.rolname in (select login_role from expected)
    )
    select e.login_role, 'missing_or_wrong_options'::text as issue
    from expected as e
    where not exists (
      select 1
      from actual as a
      where a.login_role = e.login_role
        and a.group_role = e.group_role
        and a.inherit_option
        and not a.set_option
        and not a.admin_option
    )
    union all
    select a.login_role, ('extra_membership:' || a.group_role)::text as issue
    from actual as a
    left join expected as e
      on e.login_role = a.login_role and e.group_role = a.group_role
    where e.login_role is null
  $$,
  'each login role belongs exclusively to its matching credential group with inherit=true, set=false, admin=false'
);

-- 5. pg_has_role confirms USAGE (inherited) is true while SET is false.
select is_empty(
  $$
    select login_role, group_role
    from (values
      ('tuturuuu_ai_provider_admin_login', 'ai_provider_credentials_admin'),
      ('tuturuuu_ai_provider_verify_login', 'ai_provider_credentials_verify'),
      ('tuturuuu_ai_provider_runtime_login', 'ai_provider_credentials_runtime')
    ) as pairs(login_role, group_role)
    where not pg_has_role(login_role, group_role, 'USAGE')
       or pg_has_role(login_role, group_role, 'SET')
  $$,
  'each login role inherits USAGE from its group without SET ROLE privilege'
);

-- 6. No API role or definer role is linked to the login roles.
select is_empty(
  $$
    select other_role, login_role
    from unnest(array[
      'anon', 'authenticated', 'authenticator', 'service_role',
      'ai_provider_credentials_definer', 'ai_provider_credentials_admin',
      'ai_provider_credentials_verify', 'ai_provider_credentials_runtime'
    ]) as others(other_role)
    cross join unnest(array[
      'tuturuuu_ai_provider_admin_login',
      'tuturuuu_ai_provider_verify_login',
      'tuturuuu_ai_provider_runtime_login'
    ]) as logins(login_role)
    where pg_has_role(other_role, login_role, 'MEMBER')
       or (other_role = 'ai_provider_credentials_definer' and pg_has_role(login_role, other_role, 'MEMBER'))
  $$,
  'API and definer roles have no membership relationship with the login roles'
);

-- 7. No direct or effective table privileges on any private schema relation.
select is_empty(
  $$
    select login_role, schemaname || '.' || tablename as relation_name
    from unnest(array[
      'tuturuuu_ai_provider_admin_login',
      'tuturuuu_ai_provider_verify_login',
      'tuturuuu_ai_provider_runtime_login'
    ]) as logins(login_role)
    cross join pg_catalog.pg_tables
    where schemaname = 'private'
      and has_table_privilege(
        login_role,
        format('%I.%I', schemaname, tablename),
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'
      )
  $$,
  'login roles hold zero privileges on any table in the private schema'
);

-- 8. Exact inherited EXECUTE matrix across all platform provider credential RPCs.
select is_empty(
  $$
    select signature, login_role
    from (values
      ('private.claim_platform_provider_credential(text,text,bigint)', 'tuturuuu_ai_provider_runtime_login'),
      ('private.read_platform_provider_verification_envelope(uuid,text,text,bigint)', 'tuturuuu_ai_provider_verify_login'),
      ('private.list_platform_provider_credentials(text,uuid,integer)', 'tuturuuu_ai_provider_admin_login'),
      ('private.mutate_platform_provider_credential(text,uuid,uuid,uuid,text,text,bigint,bigint,bytea,bigint,text,text,integer,bytea,bytea)', 'tuturuuu_ai_provider_admin_login'),
      ('private.list_platform_provider_credential_events(uuid,text,timestamptz,uuid,integer)', 'tuturuuu_ai_provider_admin_login'),
      ('private.list_platform_provider_credential_slots(text)', 'tuturuuu_ai_provider_admin_login'),
      ('private.platform_provider_credential_provider(uuid,text)', 'tuturuuu_ai_provider_admin_login'),
      ('private.replay_platform_provider_operation(uuid,uuid,uuid,text,text,bytea)', 'tuturuuu_ai_provider_admin_login')
    ) as routines(signature, allowed_login)
    cross join unnest(array[
      'tuturuuu_ai_provider_admin_login',
      'tuturuuu_ai_provider_verify_login',
      'tuturuuu_ai_provider_runtime_login'
    ]) as logins(login_role)
    where has_function_privilege(login_role, signature, 'EXECUTE')
      is distinct from (login_role = allowed_login)
  $$,
  'each login role inherits EXECUTE exclusively on its own group RPCs'
);

-- Transactional test fixture only (rolled back at end of test): PG16 grants
-- CREATEROLE creators ADMIN without SET on created roles, so enable SET for
-- current_user after all catalog assertions above have verified deployed grants.
grant
  tuturuuu_ai_provider_admin_login,
  tuturuuu_ai_provider_verify_login,
  tuturuuu_ai_provider_runtime_login
  to current_user with inherit false, set true;

-- 9-12. Runtime execution checks as tuturuuu_ai_provider_admin_login.
select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_admin_login',
    $$select count(*)::text from private.list_platform_provider_credential_slots('staging')$$
  ),
  '4'::text,
  'admin login can execute inherited admin slot RPC'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_admin_login',
    $$set local role ai_provider_credentials_admin$$
  ),
  '42501'::text,
  'admin login cannot SET ROLE to ai_provider_credentials_admin'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_admin_login',
    $$select state::text from private.claim_platform_provider_credential('openai', 'staging')$$
  ),
  '42501'::text,
  'admin login cannot execute runtime claim RPC'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_admin_login',
    $$select count(*)::text from private.provider_credentials$$
  ),
  '42501'::text,
  'admin login cannot read private.provider_credentials directly'
);

-- 13-16. Runtime execution checks as tuturuuu_ai_provider_verify_login.
select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_verify_login',
    $$select count(*)::text from private.read_platform_provider_verification_envelope('00000000-0000-4000-8000-000000000000', 'openai', 'staging', 1)$$
  ),
  '0'::text,
  'verify login can execute inherited verification envelope RPC'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_verify_login',
    $$set local role ai_provider_credentials_verify$$
  ),
  '42501'::text,
  'verify login cannot SET ROLE to ai_provider_credentials_verify'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_verify_login',
    $$select state::text from private.claim_platform_provider_credential('openai', 'staging')$$
  ),
  '42501'::text,
  'verify login cannot execute runtime claim RPC'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_verify_login',
    $$select count(*)::text from private.provider_credential_payloads$$
  ),
  '42501'::text,
  'verify login cannot read private.provider_credential_payloads directly'
);

-- 17-20. Runtime execution checks as tuturuuu_ai_provider_runtime_login.
select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_runtime_login',
    $$select state::text from private.claim_platform_provider_credential('openai', 'staging')$$
  ),
  'unmigrated'::text,
  'runtime login can execute inherited runtime claim RPC'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_runtime_login',
    $$set local role ai_provider_credentials_runtime$$
  ),
  '42501'::text,
  'runtime login cannot SET ROLE to ai_provider_credentials_runtime'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_runtime_login',
    $$select count(*)::text from private.list_platform_provider_credential_slots('staging')$$
  ),
  '42501'::text,
  'runtime login cannot execute admin slot RPC'
);

select is(
  pg_temp.run_as(
    'tuturuuu_ai_provider_runtime_login',
    $$select count(*)::text from private.provider_credential_defaults$$
  ),
  '42501'::text,
  'runtime login cannot read private.provider_credential_defaults directly'
);

select * from finish();
rollback;
