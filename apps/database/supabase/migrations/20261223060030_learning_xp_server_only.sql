-- Learning XP, hearts and streaks change on the server only, so only the service
-- role may call these two functions or write the learner tables. Learners still
-- read their own rows. The app already writes with the service role, and no
-- mobile or browser client writes these tables.
-- Rollback: apps/database/rollbacks/20261223060030_learning_xp_server_only.rollback.sql

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

revoke all on function
  public.award_tulearn_xp(uuid, uuid, text, text, integer, text, jsonb)
from public, anon, authenticated;
revoke all on function public.lose_tulearn_heart(uuid, uuid)
from public, anon, authenticated;

grant execute on function
  public.award_tulearn_xp(uuid, uuid, text, text, integer, text, jsonb)
to service_role;
grant execute on function public.lose_tulearn_heart(uuid, uuid) to service_role;

revoke insert, update, delete, truncate on table
  public.tulearn_learner_state,
  public.tulearn_gamification_events
from anon, authenticated;

-- Stop, and undo everything above, unless the tables have exactly these policies,
-- client roles have no write access, and only the server may call every version
-- of the two functions.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  with expected (relation, policy, mode, command, roles) as (values
    ('tulearn_learner_state', 'Learners can insert own Tulearn state', 'PERMISSIVE', 'INSERT', '{authenticated}'),
    ('tulearn_learner_state', 'Learners can update own Tulearn state', 'PERMISSIVE', 'UPDATE', '{authenticated}'),
    ('tulearn_learner_state', 'Learners can view own Tulearn state', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('tulearn_learner_state', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('tulearn_gamification_events', 'Learners can view own Tulearn events', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('tulearn_gamification_events', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}')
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
    and c.relname in ('tulearn_learner_state', 'tulearn_gamification_events')
    and not c.relrowsecurity;
  if problem is not null then
    raise exception 'row security is off: %', problem;
  end if;

  select string_agg(format('%s %s %s', role_name, privilege, relation), '; ') into problem
  from unnest(array['anon', 'authenticated']) as role_name,
    unnest(array['public.tulearn_learner_state',
      'public.tulearn_gamification_events']) as relation,
    unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
  where has_table_privilege(role_name, relation, privilege)
    or case when privilege in ('INSERT', 'UPDATE')
      then has_any_column_privilege(role_name, relation, privilege) else false end;
  if problem is not null then
    raise exception 'unexpected access: %', problem;
  end if;

  select string_agg(p.oid::regprocedure::text, '; ') into problem
  from pg_catalog.pg_proc as p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in (
      'award_tulearn_xp',
      'lose_tulearn_heart'
    )
    and (
      has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('authenticated', p.oid, 'EXECUTE')
      or not has_function_privilege('service_role', p.oid, 'EXECUTE')
    );
  if problem is not null then
    raise exception 'unexpected function access: %', problem;
  end if;
end
$$;

commit;
