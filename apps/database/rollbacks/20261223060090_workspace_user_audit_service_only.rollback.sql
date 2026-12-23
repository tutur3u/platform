-- Reverses apps/database/supabase/migrations/20261223060090_workspace_user_audit_service_only.sql.
-- Signed-in users with the audit log permission can call the five functions
-- directly again. public, anon and service_role keep the rights they had
-- before and after the migration. No data is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
-- tuturuuu: reviewed(function-grant): public.workspace_user_audit_filtered_feed(uuid,timestamp with time zone,timestamp with time zone,text,text,text,text) review=iris-people-search-20261223
GRANT EXECUTE ON FUNCTION public.workspace_user_audit_filtered_feed(uuid, timestamptz, timestamptz, text, text, text, text) TO authenticated;
-- tuturuuu: reviewed(function-grant): public.list_workspace_user_audit_feed(uuid,timestamp with time zone,timestamp with time zone,text,text,text,text,integer,integer) review=iris-people-search-20261223
GRANT EXECUTE ON FUNCTION public.list_workspace_user_audit_feed(uuid, timestamptz, timestamptz, text, text, text, text, integer, integer) TO authenticated;
-- tuturuuu: reviewed(function-grant): public.summarize_workspace_user_audit_feed(uuid,timestamp with time zone,timestamp with time zone,text,text,text,text) review=iris-people-search-20261223
GRANT EXECUTE ON FUNCTION public.summarize_workspace_user_audit_feed(uuid, timestamptz, timestamptz, text, text, text, text) TO authenticated;
-- tuturuuu: reviewed(function-grant): public.list_workspace_user_audit_bucket_counts(uuid,timestamp with time zone,timestamp with time zone,text,text,text,text,text) review=iris-people-search-20261223
GRANT EXECUTE ON FUNCTION public.list_workspace_user_audit_bucket_counts(uuid, timestamptz, timestamptz, text, text, text, text, text) TO authenticated;
-- tuturuuu: reviewed(function-grant): public.get_workspace_user_audit_view(uuid,timestamp with time zone,timestamp with time zone,text,text,text,text,text,integer,integer) review=iris-people-search-20261223
GRANT EXECUTE ON FUNCTION public.get_workspace_user_audit_view(uuid, timestamptz, timestamptz, text, text, text, text, text, integer, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
