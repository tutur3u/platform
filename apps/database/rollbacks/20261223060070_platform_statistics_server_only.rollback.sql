-- Reverses apps/database/supabase/migrations/20261223060070_platform_statistics_server_only.sql.
-- It grants execute on the fifteen functions to signed-in users. Use it only if
-- a caller was missed, and move that caller to the server next.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

grant execute on function
  public.get_dau_count(),
  public.get_wau_count(),
  public.get_mau_count(),
  public.get_engagement_metrics_over_time(integer),
  public.get_active_sessions_count(),
  public.get_auth_session_statistics(),
  public.get_sessions_by_device(),
  public.get_auth_provider_stats(),
  public.get_sign_ins_by_provider(integer),
  public.get_workspace_statistics(),
  public.get_workspace_member_distribution(),
  public.get_recent_actions_summary(integer),
  public.get_action_frequency_by_hour(),
  public.get_activity_heatmap(),
  public.get_feature_adoption(text)
to authenticated;
commit;
