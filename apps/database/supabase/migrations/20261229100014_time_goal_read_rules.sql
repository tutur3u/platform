set lock_timeout = '5s';
set statement_timeout = '30s';

-- Members read their own time goals, the same rule as for changing them.
alter policy "Allow users to read their own goals"
on public.time_tracking_goals
using (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.workspace_members wm
    where wm.ws_id = time_tracking_goals.ws_id
      and wm.user_id = (select auth.uid())
  )
);
