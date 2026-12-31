-- Workspace time tracking reads go through the server, which checks the
-- permission first. No app calls these functions as the signed-in person.
revoke execute on function public.get_time_tracking_sessions_paginated(uuid, text, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.get_time_tracking_sessions_paginated(uuid, text, integer, integer, text)
  to service_role;
revoke execute on function public.get_time_tracking_daily_activity(uuid, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.get_time_tracking_daily_activity(uuid, integer, uuid)
  to service_role;
revoke execute on function public.get_period_summary_stats(uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_period_summary_stats(uuid, text)
  to service_role;
revoke execute on function public.get_daily_activity_heatmap(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.get_daily_activity_heatmap(uuid, uuid, integer)
  to service_role;
