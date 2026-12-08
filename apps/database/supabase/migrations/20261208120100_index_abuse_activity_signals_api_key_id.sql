-- Keep this as the only statement: Supabase runs it outside its transaction batch.
-- Deleting a workspace API key sets abuse_activity_signals.api_key_id to NULL;
-- without an index on the referencing column Postgres scans every signal row.
-- Partial: the foreign key lookup is an equality on a non-null key id.
-- Locking: CREATE INDEX CONCURRENTLY takes SHARE UPDATE EXCLUSIVE on the table,
-- so reads and writes continue; it does not run inside a transaction, makes two
-- table scans and waits for transactions older than each scan to finish. It takes
-- no ACCESS EXCLUSIVE lock. If it is cancelled or fails it leaves an INVALID
-- index (see the guard migration 20261208120300), which must be dropped
-- concurrently before a retry. IF NOT EXISTS makes a re-run a no-op.
create index concurrently if not exists idx_abuse_activity_signals_api_key_id
  on public.abuse_activity_signals (api_key_id)
  where api_key_id is not null;
