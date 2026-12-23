-- Platform-wide totals are for the admin dashboard, which reads them with its
-- server client, so only the service role may call these functions.
-- Rollback: apps/database/rollbacks/20261223060070_platform_statistics_server_only.rollback.sql

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

revoke all on function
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
from public, anon, authenticated;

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
to service_role;

-- Stop, and undo everything above, unless only the server may call every version
-- of these functions.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  select string_agg(p.oid::regprocedure::text, '; ') into problem
  from pg_catalog.pg_proc as p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in (
      'get_dau_count',
      'get_wau_count',
      'get_mau_count',
      'get_engagement_metrics_over_time',
      'get_active_sessions_count',
      'get_auth_session_statistics',
      'get_sessions_by_device',
      'get_auth_provider_stats',
      'get_sign_ins_by_provider',
      'get_workspace_statistics',
      'get_workspace_member_distribution',
      'get_recent_actions_summary',
      'get_action_frequency_by_hour',
      'get_activity_heatmap',
      'get_feature_adoption'
    )
    and (
      has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('authenticated', p.oid, 'EXECUTE')
      or not has_function_privilege('service_role', p.oid, 'EXECUTE')
    );
  if problem is not null then
    raise exception 'unexpected function access: %', problem;
  end if;
end
$$;

commit;
