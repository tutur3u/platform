-- Reverses part of apps/database/supabase/migrations/20261223060105_calendar_links_server_only.sql.
-- Use it only if a caller was missed, and move that caller to the server next.
--
-- It grants insert, update and delete on the two link tables to signed-in users;
-- their row rules still apply. Run it as it is only if signed-in users held all
-- three rights on both tables right before the migration. Compare with the rights
-- saved at that time, and leave out what they did not hold.
--
-- It does not give back truncate, references, trigger or maintain to signed-in
-- users, any right to anon or public, or rights on single columns. Reading and
-- the rights of the service role were not changed and stay as they are.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
grant insert, update, delete on table
  public.habit_calendar_events,
  public.task_calendar_events
to authenticated;
commit;
