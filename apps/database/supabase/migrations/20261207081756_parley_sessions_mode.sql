set lock_timeout = '5s';
set statement_timeout = '60s';

alter table private.parley_sessions
  add column if not exists session_mode text not null default 'dedicated'
  constraint parley_sessions_session_mode_check
  check (session_mode in ('dedicated', 'activity'));

create or replace function private.parley_sessions_immutable_mode()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.meeting_id is distinct from old.meeting_id
    or new.session_mode is distinct from old.session_mode
    or new.scenario_id is distinct from old.scenario_id
    or new.scenario_revision is distinct from old.scenario_revision
    or new.snapshot is distinct from old.snapshot
    or new.created_by is distinct from old.created_by then
    raise exception 'parley_sessions mode and snapshot are immutable'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function private.parley_sessions_immutable_mode()
  from public, anon, authenticated;
grant execute on function private.parley_sessions_immutable_mode()
  to service_role;

drop trigger if exists parley_sessions_immutable_mode on private.parley_sessions;
create trigger parley_sessions_immutable_mode
  before update on private.parley_sessions
  for each row execute function private.parley_sessions_immutable_mode();

notify pgrst, 'reload schema';
