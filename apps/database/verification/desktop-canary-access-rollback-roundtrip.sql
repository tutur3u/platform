-- Rollback proof for 20261229100043_desktop_canary_access.sql.
-- verify-task-board-database-contract.mjs runs it on a disposable local stack
-- after the rollback and before it applies the migration again.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

select is(
  (select count(*)::integer from pg_catalog.pg_class
    where relnamespace = 'private'::regnamespace and relname like 'canary\_%'),
  0, 'rollback removes the tables with their indexes');

select is(
  (select count(*)::integer from pg_catalog.pg_proc
    where pronamespace = 'private'::regnamespace and proname like 'canary\_%'),
  0, 'rollback removes every function');

select * from finish();
rollback;
