-- Reverses 20261223001500_finance_transaction_visibility_rule.sql, which only
-- added functions: there is no earlier body or grant to restore.
-- The category API answers without totals while its function is missing, so the
-- application can stay deployed.
-- Run last, after the rollbacks of 20261223001700 and 20261223001600. It stops
-- while any other function still reads through the rule, because PostgreSQL
-- does not track calls inside function bodies. Safe to run again.
begin;
set local lock_timeout = '5s';

-- tuturuuu: reviewed(dynamic-sql-review): FIN-TXN-VISIBILITY-01 read-only check, no dynamic statement
do $$
declare
  v_reader text;
begin
  select p.oid::regprocedure::text
  into v_reader
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where p.prosrc ~ 'private\.(visible_finance_transactions|finance_transaction_scope|get_transaction_categories_with_amount)\M'
    and not (
      n.nspname = 'private'
      and p.proname in (
        'visible_finance_transactions',
        'finance_transaction_scope',
        'get_transaction_categories_with_amount'
      )
    )
  limit 1;

  if v_reader is not null then
    raise exception 'Roll back % first: it reads through the visibility rule', v_reader;
  end if;
end;
$$;

drop function if exists private.get_transaction_categories_with_amount(uuid, uuid);
drop function if exists private.visible_finance_transactions(uuid, uuid, boolean);
drop function if exists private.finance_transaction_scope(uuid, uuid, boolean);

notify pgrst, 'reload schema';
commit;
