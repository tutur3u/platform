-- Records which person scheduled a task's calendar event. In a shared
-- workspace two people can schedule the same task, and each schedule run may
-- replace only that person's own events.
--
-- Existing links keep null, because nothing recorded who made them. Links that
-- a service-role caller writes without the column also get null. Null means
-- "unknown": a schedule run in a shared workspace keeps such an event.
-- Rollback: apps/database/rollbacks/20261223060100_task_calendar_events_scheduled_by.rollback.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.task_calendar_events
  add column scheduled_by uuid
    constraint task_calendar_events_scheduled_by_fkey
    references public.users(id) on update cascade on delete set null;

comment on column public.task_calendar_events.scheduled_by is
  'The person who scheduled this event for the task. Null when unknown.';

-- Lets the foreign key find the links of a deleted user.
create index idx_task_calendar_events_scheduled_by
  on public.task_calendar_events (scheduled_by)
  where scheduled_by is not null;

-- A signed-in session always stores its own user and can't hand a link to
-- another person, task or event. Foreign key actions run as the table owner,
-- so deleting a user still clears the column.
create function private.task_calendar_events_assign_scheduled_by()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.scheduled_by := auth.uid();
  elsif new.scheduled_by is distinct from old.scheduled_by
    or new.task_id is distinct from old.task_id
    or new.event_id is distinct from old.event_id then
    raise exception 'The owner, task and event of a link cannot be changed'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.task_calendar_events_assign_scheduled_by()
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger)

create trigger task_calendar_events_assign_scheduled_by
  before insert or update of scheduled_by, task_id, event_id
  on public.task_calendar_events
  for each row
  execute function private.task_calendar_events_assign_scheduled_by();

commit;
