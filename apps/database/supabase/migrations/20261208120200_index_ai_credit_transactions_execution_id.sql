-- Keep this as the only statement: Supabase runs it outside its transaction batch.
-- Deleting a workspace API key cascades to workspace_ai_executions, and every
-- cascaded execution sets ai_credit_transactions.execution_id to NULL. Without
-- an index on the referencing column each cascaded row scans the whole ledger.
-- Partial: the foreign key lookup is an equality on a non-null execution id.
-- Locking: CREATE INDEX CONCURRENTLY takes SHARE UPDATE EXCLUSIVE on the table,
-- so reads and writes continue; it does not run inside a transaction, makes two
-- table scans and waits for transactions older than each scan to finish. It takes
-- no ACCESS EXCLUSIVE lock. If it is cancelled or fails it leaves an INVALID
-- index (see the guard migration 20261208120300), which must be dropped
-- concurrently before a retry. IF NOT EXISTS makes a re-run a no-op.
create index concurrently if not exists idx_ai_credit_transactions_execution_id
  on public.ai_credit_transactions (execution_id)
  where execution_id is not null;
