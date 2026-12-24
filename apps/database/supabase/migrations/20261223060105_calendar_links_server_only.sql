-- The planner links tasks and habits to calendar events on the server, with the
-- service role. No browser or mobile client writes these two tables. Reading is
-- unchanged. This file only takes rights away, it grants none.
-- Rollback: apps/database/rollbacks/20261223060105_calendar_links_server_only.rollback.sql

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- For a table, this also takes the same right on single columns. Maintain needs
-- Postgres 17; an older server refuses the statement and nothing changes.
revoke insert, update, delete, truncate, references, trigger, maintain on table
  public.habit_calendar_events,
  public.task_calendar_events
from public, anon, authenticated;

-- Stop, and undo everything above, unless row security is on, client roles hold
-- nothing but the right to read and the server keeps its access.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  select string_agg(c.relname, ', ') into problem
  from pg_catalog.pg_class as c
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('habit_calendar_events', 'task_calendar_events')
    and not c.relrowsecurity;
  if problem is not null then
    raise exception 'row security is off: %', problem;
  end if;

  select string_agg(format('%s %s %s', role_name, privilege, relation), '; ') into problem
  from unnest(array['anon', 'authenticated']) as role_name,
    unnest(array['public.habit_calendar_events',
      'public.task_calendar_events']) as relation,
    unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER',
      'MAINTAIN']) as privilege
  where has_table_privilege(role_name, relation, privilege)
    or case when privilege in ('INSERT', 'UPDATE', 'REFERENCES')
      then has_any_column_privilege(role_name, relation, privilege) else false end;
  if problem is not null then
    raise exception 'unexpected access: %', problem;
  end if;

  select string_agg(format('%s %s', privilege, relation), '; ') into problem
  from unnest(array['public.habit_calendar_events',
      'public.task_calendar_events']) as relation,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as privilege
  where not has_table_privilege('service_role', relation, privilege);
  if problem is not null then
    raise exception 'missing server access: %', problem;
  end if;
end
$$;

commit;
