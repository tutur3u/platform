-- A same-name index can pass a validity check without supporting FK lookups.
-- Verify the shape of each index without changing any indexes during migration.
-- tuturuuu: reviewed(dynamic-sql-review): read-only index definition guard; static SQL, no EXECUTE.
do $$
declare
  expected record;
begin
  for expected in
    select * from (values
      ('public.idx_workspace_ai_executions_api_key_id',
        'public.workspace_ai_executions'::regclass, 'api_key_id', null::text),
      ('public.idx_abuse_activity_signals_api_key_id',
        'public.abuse_activity_signals'::regclass, 'api_key_id', '(api_key_id IS NOT NULL)'),
      ('public.idx_ai_credit_transactions_execution_id',
        'public.ai_credit_transactions'::regclass, 'execution_id', '(execution_id IS NOT NULL)')
    ) as definitions(index_name, table_oid, leading_column, predicate)
  loop
    if not exists (
      select 1
      from pg_catalog.pg_index as idx
      join pg_catalog.pg_attribute as leading_column
        on leading_column.attrelid = idx.indrelid
       and leading_column.attnum = idx.indkey[0]
       and leading_column.attnum > 0
       and not leading_column.attisdropped
      where idx.indexrelid = pg_catalog.to_regclass(expected.index_name)
        and idx.indrelid = expected.table_oid
        and idx.indisvalid
        and idx.indisready
        and leading_column.attname = expected.leading_column
        and pg_catalog.pg_get_expr(idx.indpred, idx.indrelid)
          is not distinct from expected.predicate
    ) then
      raise exception using
        errcode = '55000',
        message = pg_catalog.format(
          'API key foreign key index %s does not match the expected definition',
          expected.index_name
        ),
        detail = pg_catalog.format('Table %s, leading column %I, predicate %s.',
          expected.table_oid, expected.leading_column, coalesce(expected.predicate, 'none')),
        hint = 'Inspect the named index and repair it concurrently outside a transaction before retrying pending migrations.';
    end if;
  end loop;
end;
$$;
