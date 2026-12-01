-- Passwordless LOGIN roles for the three isolated platform AI provider
-- credential connections (Admin, Verify, Runtime). Each login role inherits
-- privileges exclusively from its matching NOLOGIN group role without
-- SET ROLE or ADMIN options and holds no direct grants on private tables.
-- Out-of-band SCRAM-SHA-256 verifiers are applied by the gated production
-- workflow from protected environment secrets.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- tuturuuu: reviewed(dynamic-sql-review): static DDL checking prerequisite NOLOGIN group roles and idempotently creating three fixed passwordless LOGIN roles; no EXECUTE, no GRANT/REVOKE.
do $login_roles_create$
declare
  entry record;
begin
  for entry in select * from (values
    ('ai_provider_credentials_admin'),
    ('ai_provider_credentials_verify'),
    ('ai_provider_credentials_runtime')
  ) as groups(group_role) loop
    if not exists (
      select 1
      from pg_catalog.pg_roles
      where rolname = entry.group_role
        and not rolsuper
        and not rolreplication
        and not rolbypassrls
        and not rolcanlogin
        and not rolcreatedb
        and not rolcreaterole
        and not rolinherit
    ) then
      raise exception using errcode = '42501',
        message = 'platform_provider_credential_group_role_invalid';
    end if;
  end loop;

  if not exists (
    select 1 from pg_catalog.pg_roles
    where rolname = 'tuturuuu_ai_provider_admin_login'
  ) then
    create role tuturuuu_ai_provider_admin_login
      login inherit nocreatedb nocreaterole nobypassrls noreplication;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_roles
    where rolname = 'tuturuuu_ai_provider_verify_login'
  ) then
    create role tuturuuu_ai_provider_verify_login
      login inherit nocreatedb nocreaterole nobypassrls noreplication;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_roles
    where rolname = 'tuturuuu_ai_provider_runtime_login'
  ) then
    create role tuturuuu_ai_provider_runtime_login
      login inherit nocreatedb nocreaterole nobypassrls noreplication;
  end if;
end
$login_roles_create$;

-- Pin search_path on each login role so unqualified names resolve only to
-- pg_catalog or pg_temp.
alter role tuturuuu_ai_provider_admin_login set search_path = pg_catalog, pg_temp;
alter role tuturuuu_ai_provider_verify_login set search_path = pg_catalog, pg_temp;
alter role tuturuuu_ai_provider_runtime_login set search_path = pg_catalog, pg_temp;

-- Grant exact 1-to-1 group membership with INHERIT enabled and both ADMIN
-- and SET disabled (static top-level DDL, no dynamic SQL).
grant ai_provider_credentials_admin to tuturuuu_ai_provider_admin_login
  with admin false, inherit true, set false;
grant ai_provider_credentials_verify to tuturuuu_ai_provider_verify_login
  with admin false, inherit true, set false;
grant ai_provider_credentials_runtime to tuturuuu_ai_provider_runtime_login
  with admin false, inherit true, set false;

-- Defense in depth: revoke any direct privileges on credential tables.
revoke all on table
  private.provider_credentials,
  private.provider_credential_payloads,
  private.provider_credential_defaults,
  private.provider_credential_events
from
  tuturuuu_ai_provider_admin_login,
  tuturuuu_ai_provider_verify_login,
  tuturuuu_ai_provider_runtime_login;

-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog verification of login role capabilities, 1-to-1 membership, SET absence, and zero private table privileges; no EXECUTE, no GRANT/REVOKE.
do $login_roles_verify$
declare
  entry record;
  v_member_count integer;
  v_valid_member_count integer;
begin
  for entry in select * from (values
    ('tuturuuu_ai_provider_admin_login', 'ai_provider_credentials_admin'),
    ('tuturuuu_ai_provider_verify_login', 'ai_provider_credentials_verify'),
    ('tuturuuu_ai_provider_runtime_login', 'ai_provider_credentials_runtime')
  ) as expected(login_role, group_role) loop
    if not exists (
      select 1
      from pg_catalog.pg_roles
      where rolname = entry.login_role
        and rolcanlogin
        and rolinherit
        and not rolsuper
        and not rolcreatedb
        and not rolcreaterole
        and not rolreplication
        and not rolbypassrls
    ) then
      raise exception using errcode = '42501',
        message = 'platform_provider_login_role_has_unexpected_privileges';
    end if;

    select count(*)::integer,
           count(*) filter (
             where g.rolname = entry.group_role
               and m.inherit_option
               and not m.set_option
               and not m.admin_option
           )::integer
    into v_member_count, v_valid_member_count
    from pg_catalog.pg_auth_members as m
    join pg_catalog.pg_roles as l on l.oid = m.member
    join pg_catalog.pg_roles as g on g.oid = m.roleid
    where l.rolname = entry.login_role;

    if v_member_count <> 1 or v_valid_member_count <> 1 then
      raise exception using errcode = '42501',
        message = 'platform_provider_login_role_membership_invalid';
    end if;

    if pg_has_role(entry.login_role, entry.group_role, 'SET') then
      raise exception using errcode = '42501',
        message = 'platform_provider_login_role_set_option_unexpected';
    end if;

    if exists (
      select 1
      from unnest(array[
        'private.provider_credentials',
        'private.provider_credential_payloads',
        'private.provider_credential_defaults',
        'private.provider_credential_events'
      ]) as relations(relation_name)
      where has_table_privilege(
        entry.login_role,
        relation_name,
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'
      )
    ) then
      raise exception using errcode = '42501',
        message = 'platform_provider_login_role_table_access_excessive';
    end if;
  end loop;
end
$login_roles_verify$;

-- tuturuuu: reviewed(dynamic-sql-review): read-only effective EXECUTE matrix verification across the three fixed login roles; static SQL, no EXECUTE, no GRANT/REVOKE.
do $login_rpc_matrix$
declare
  entry record;
  candidate text;
begin
  for entry in select * from (values
    ('private.claim_platform_provider_credential(text,text,bigint)', 'tuturuuu_ai_provider_runtime_login'),
    ('private.read_platform_provider_verification_envelope(uuid,text,text,bigint)', 'tuturuuu_ai_provider_verify_login'),
    ('private.list_platform_provider_credentials(text,uuid,integer)', 'tuturuuu_ai_provider_admin_login'),
    ('private.mutate_platform_provider_credential(text,uuid,uuid,uuid,text,text,bigint,bigint,bytea,bigint,text,text,integer,bytea,bytea)', 'tuturuuu_ai_provider_admin_login'),
    ('private.list_platform_provider_credential_events(uuid,text,timestamptz,uuid,integer)', 'tuturuuu_ai_provider_admin_login'),
    ('private.list_platform_provider_credential_slots(text)', 'tuturuuu_ai_provider_admin_login'),
    ('private.platform_provider_credential_provider(uuid,text)', 'tuturuuu_ai_provider_admin_login'),
    ('private.replay_platform_provider_operation(uuid,uuid,uuid,text,text,bytea)', 'tuturuuu_ai_provider_admin_login')
  ) as access(signature, allowed_login) loop
    if not has_function_privilege(entry.allowed_login, entry.signature, 'EXECUTE') then
      raise exception using errcode = '42501',
        message = 'platform_provider_login_role_access_missing';
    end if;

    foreach candidate in array array[
      'tuturuuu_ai_provider_admin_login',
      'tuturuuu_ai_provider_verify_login',
      'tuturuuu_ai_provider_runtime_login'
    ] loop
      if candidate <> entry.allowed_login
         and has_function_privilege(candidate, entry.signature, 'EXECUTE') then
        raise exception using errcode = '42501',
          message = 'platform_provider_login_role_access_excessive';
      end if;
    end loop;
  end loop;
end
$login_rpc_matrix$;

commit;
