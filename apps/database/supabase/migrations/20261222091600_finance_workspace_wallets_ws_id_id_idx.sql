-- NON-TRANSACTIONAL: keep this as the only statement; Supabase executes it outside its transaction batch.
-- Lock plan (GH-1681 §11.3): builds unique index concurrently with SHARE UPDATE EXCLUSIVE only,
-- without blocking reads or writes on private.workspace_wallets. Attached as a unique constraint
-- in 20261222091601_finance_instruments_schema.sql under lock_timeout = 5s.
create unique index concurrently if not exists workspace_wallets_ws_id_id_key
  on private.workspace_wallets (ws_id, id);
