-- Only the server calls the people audit functions. It checks the caller's
-- permissions first and leaves out contact details where needed. Signed-in
-- users no longer call them directly. The functions themselves do not change.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

revoke execute on function public.workspace_user_audit_filtered_feed(uuid, timestamptz, timestamptz, text, text, text, text) from public, anon, authenticated;
grant execute on function public.workspace_user_audit_filtered_feed(uuid, timestamptz, timestamptz, text, text, text, text) to service_role;

revoke execute on function public.list_workspace_user_audit_feed(uuid, timestamptz, timestamptz, text, text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.list_workspace_user_audit_feed(uuid, timestamptz, timestamptz, text, text, text, text, integer, integer) to service_role;

revoke execute on function public.summarize_workspace_user_audit_feed(uuid, timestamptz, timestamptz, text, text, text, text) from public, anon, authenticated;
grant execute on function public.summarize_workspace_user_audit_feed(uuid, timestamptz, timestamptz, text, text, text, text) to service_role;

revoke execute on function public.list_workspace_user_audit_bucket_counts(uuid, timestamptz, timestamptz, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.list_workspace_user_audit_bucket_counts(uuid, timestamptz, timestamptz, text, text, text, text, text) to service_role;

revoke execute on function public.get_workspace_user_audit_view(uuid, timestamptz, timestamptz, text, text, text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.get_workspace_user_audit_view(uuid, timestamptz, timestamptz, text, text, text, text, text, integer, integer) to service_role;

notify pgrst, 'reload schema';
