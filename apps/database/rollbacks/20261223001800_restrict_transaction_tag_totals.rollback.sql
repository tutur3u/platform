-- Reverses 20261223001800_restrict_transaction_tag_totals.sql: signed-in members
-- with manage_finance can call the function again, and read totals that include
-- confidential amounts. Use only when a caller turns out to need it.
-- Independent of the other finance rollbacks. Safe to run again.
begin;
set local lock_timeout = '5s';

revoke all on function public.get_transaction_count_by_tag(uuid)
  from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.get_transaction_count_by_tag(uuid) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_transaction_count_by_tag(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
