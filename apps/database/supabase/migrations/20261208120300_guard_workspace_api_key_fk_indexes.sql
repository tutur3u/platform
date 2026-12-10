-- Assert only: reads pg_index and raises; it creates, drops and changes nothing,
-- and takes no lock beyond a catalog read.
-- IF NOT EXISTS can skip an INVALID index left by a failed concurrent build.
-- Do not continue while key revocation still depends on a table scan.
-- tuturuuu: reviewed(dynamic-sql-review): read-only pg_index validity guard; static SQL, no EXECUTE.
do $$
declare
  v_index text;
begin
  foreach v_index in array array[
    'public.idx_workspace_ai_executions_api_key_id',
    'public.idx_abuse_activity_signals_api_key_id',
    'public.idx_ai_credit_transactions_execution_id'
  ]
  loop
    if not exists (
      select 1
      from pg_catalog.pg_index
      where indexrelid = pg_catalog.to_regclass(v_index)
        and indisvalid
        and indisready
    ) then
      raise exception using
        errcode = '55000',
        message = format('API key foreign key index %s is missing or invalid', v_index),
        hint = 'Drop the invalid index concurrently outside a transaction, rebuild it, then retry pending migrations.';
    end if;
  end loop;
end;
$$;
