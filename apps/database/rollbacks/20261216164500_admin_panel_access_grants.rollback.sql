-- Reverses apps/database/supabase/migrations/20261216164500_admin_panel_access_grants.sql.
-- Deploy an Admin build without the scoped-access gate first: with the tables
-- gone every grantee is denied and root administrators keep their access.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
LOCK TABLE private.admin_panel_access_grants IN ACCESS EXCLUSIVE MODE;
LOCK TABLE private.admin_panel_access_audit IN ACCESS EXCLUSIVE MODE;
-- Retain the access audit trail until an operator has archived it.
SELECT CASE WHEN count(*) > 0 THEN 'admin_panel_access_audit_archive_required' ELSE '0' END::integer
FROM private.admin_panel_access_audit;
DROP FUNCTION private.admin_panel_revoke_access(uuid, uuid);
DROP FUNCTION private.admin_panel_grant_access(uuid, text, text, text[], boolean, timestamptz, text);
DROP FUNCTION private.admin_panel_active_grants(uuid, text);
DROP TABLE private.admin_panel_access_audit;
DROP TABLE private.admin_panel_access_grants;
DROP FUNCTION private.admin_panel_access_audit_append_only();
DROP FUNCTION private.admin_panel_access_grants_guard();
COMMIT;
