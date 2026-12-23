-- Reverses apps/database/supabase/migrations/20261223060096_linked_method_email.sql.
-- No data is changed. Hosted postgres may create a trigger on auth.identities but doesn't own the
-- table, so the trigger goes together with its own function.
-- https://supabase.com/docs/guides/database/postgres/triggers#dropping-a-trigger
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP FUNCTION IF EXISTS private.require_linked_method_email() CASCADE;
COMMIT;
