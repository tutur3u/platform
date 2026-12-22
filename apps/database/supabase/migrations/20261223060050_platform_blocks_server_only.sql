-- Blocked IP addresses and the email blacklist are read and changed through
-- the admin routes only, which check platform permissions and use the service
-- role. Signed-in clients need no access to either table.
--
-- Deploy the admin application first.
-- Rollback: apps/database/rollbacks/20261223060050_platform_blocks_server_only.rollback.sql

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy "Allow root workspace users to manage blocked_ips"
on public.blocked_ips;
drop policy "Allow users from root workspace to manage the blacklist"
on public.email_blacklist;

revoke all on table public.blocked_ips, public.email_blacklist
from public, anon, authenticated;
grant select, insert, update, delete on table
  public.blocked_ips,
  public.email_blacklist
to service_role;

-- Stop, and undo everything above, unless the tables have exactly these policies
-- and client roles have no access.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  with expected (relation, policy, mode, command, roles) as (values
    ('blocked_ips', 'Allow service role to manage blocked_ips', 'PERMISSIVE', 'ALL', '{service_role}'),
    ('blocked_ips', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('email_blacklist', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}')
  ), actual as (
    select tablename::text, policyname::text, permissive, cmd, roles::text
    from pg_catalog.pg_policies
    where schemaname = 'public' and tablename in (select relation from expected)
  ), differences as (
    select 'missing' as state, missing.*
    from (table expected except table actual) as missing
    union all
    select 'unexpected', unexpected.*
    from (table actual except table expected) as unexpected
  )
  select string_agg(format('%s %s on %s (%s %s to %s)',
    state, policy, relation, mode, command, roles), '; ') into problem
  from differences;
  if problem is not null then
    raise exception 'policies differ: %', problem;
  end if;

  select string_agg(c.relname, ', ') into problem
  from pg_catalog.pg_class as c
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('blocked_ips', 'email_blacklist')
    and not c.relrowsecurity;
  if problem is not null then
    raise exception 'row security is off: %', problem;
  end if;

  select string_agg(format('%s %s %s', role_name, privilege, relation), '; ') into problem
  from unnest(array['anon', 'authenticated']) as role_name,
    unnest(array['public.blocked_ips',
      'public.email_blacklist']) as relation,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
  where has_table_privilege(role_name, relation, privilege)
    or case when privilege in ('SELECT', 'INSERT', 'UPDATE')
      then has_any_column_privilege(role_name, relation, privilege) else false end;
  if problem is not null then
    raise exception 'unexpected access: %', problem;
  end if;
end
$$;

commit;
