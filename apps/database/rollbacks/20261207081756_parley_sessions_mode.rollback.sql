set lock_timeout = '5s';
set statement_timeout = '60s';

drop trigger if exists parley_sessions_immutable_mode on private.parley_sessions;
drop function if exists private.parley_sessions_immutable_mode();

alter table private.parley_sessions
  drop column if exists session_mode;

notify pgrst, 'reload schema';
