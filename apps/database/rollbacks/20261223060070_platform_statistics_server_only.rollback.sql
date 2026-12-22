-- Reverses apps/database/supabase/migrations/20261223060070_platform_statistics_server_only.sql.
-- It grants execute on the fifteen functions to signed-in users. Use it only if
-- a caller was missed, and move that caller to the server next.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

grant execute on function
  -- tuturuuu: reviewed(function-grant): public.get_dau_count() review=platform-statistics-rollback
  public.get_dau_count(),
  -- tuturuuu: reviewed(function-grant): public.get_wau_count() review=platform-statistics-rollback
  public.get_wau_count(),
  -- tuturuuu: reviewed(function-grant): public.get_mau_count() review=platform-statistics-rollback
  public.get_mau_count(),
  -- tuturuuu: reviewed(function-grant): public.get_engagement_metrics_over_time(integer) review=platform-statistics-rollback
  public.get_engagement_metrics_over_time(integer),
  -- tuturuuu: reviewed(function-grant): public.get_active_sessions_count() review=platform-statistics-rollback
  public.get_active_sessions_count(),
  -- tuturuuu: reviewed(function-grant): public.get_auth_session_statistics() review=platform-statistics-rollback
  public.get_auth_session_statistics(),
  -- tuturuuu: reviewed(function-grant): public.get_sessions_by_device() review=platform-statistics-rollback
  public.get_sessions_by_device(),
  -- tuturuuu: reviewed(function-grant): public.get_auth_provider_stats() review=platform-statistics-rollback
  public.get_auth_provider_stats(),
  -- tuturuuu: reviewed(function-grant): public.get_sign_ins_by_provider(integer) review=platform-statistics-rollback
  public.get_sign_ins_by_provider(integer),
  -- tuturuuu: reviewed(function-grant): public.get_workspace_statistics() review=platform-statistics-rollback
  public.get_workspace_statistics(),
  -- tuturuuu: reviewed(function-grant): public.get_workspace_member_distribution() review=platform-statistics-rollback
  public.get_workspace_member_distribution(),
  -- tuturuuu: reviewed(function-grant): public.get_recent_actions_summary(integer) review=platform-statistics-rollback
  public.get_recent_actions_summary(integer),
  -- tuturuuu: reviewed(function-grant): public.get_action_frequency_by_hour() review=platform-statistics-rollback
  public.get_action_frequency_by_hour(),
  -- tuturuuu: reviewed(function-grant): public.get_activity_heatmap() review=platform-statistics-rollback
  public.get_activity_heatmap(),
  -- tuturuuu: reviewed(function-grant): public.get_feature_adoption(text) review=platform-statistics-rollback
  public.get_feature_adoption(text)
to authenticated;
commit;
