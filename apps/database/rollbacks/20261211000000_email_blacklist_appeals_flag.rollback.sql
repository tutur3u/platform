-- Run after apps/database/rollbacks/20261211000100_email_blacklist_appeals.rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
-- Removes only the flag rows this feature recorded. Any other secret under the
-- name, encrypted or plaintext, stays as it is.
DELETE FROM public.workspace_secrets s USING private.email_appeal_flag_rows f WHERE s.id = f.secret_id;
DROP POLICY email_appeal_flag_server_only ON public.workspace_secrets;
DROP TRIGGER email_appeal_flag_insert ON public.workspace_secrets;
DROP TRIGGER email_appeal_flag_update ON public.workspace_secrets;
DROP TRIGGER email_appeal_flag_record ON public.workspace_secrets;
DROP FUNCTION public.email_appeal_is_enabled(uuid);
DROP FUNCTION private.email_appeal_enabled(uuid);
DROP FUNCTION private.email_appeal_flag_record();
DROP FUNCTION private.email_appeal_flag_guard();
DROP TABLE private.email_appeal_flag_rows;
DELETE FROM private.workspace_secret_name_tiers WHERE priority = 360 AND kind = 'exact' AND match = 'email_blacklist_appeals';
COMMIT;
