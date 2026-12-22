-- Reverses apps/database/supabase/migrations/20261223060100_task_calendar_events_scheduled_by.sql.
-- First deploy Calendar and Tasks builds that don't read scheduled_by: a build
-- that reads it stops scheduling as soon as the column is gone.
-- The recorded owners are lost. After the migration is applied again every link
-- has an unknown owner, so shared workspaces keep those events.
-- Dropping the foreign key locks public.users completely, reads included. Run
-- this at a quiet time. After 2 seconds without the lock it stops unchanged.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '60s';

drop trigger task_calendar_events_assign_scheduled_by
  on public.task_calendar_events;
drop function private.task_calendar_events_assign_scheduled_by();
-- The index and the foreign key go with the column.
alter table public.task_calendar_events drop column scheduled_by;

commit;
