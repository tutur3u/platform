-- Rolls back 20261130050102_meet_workspace_settings: drops the workspace Meet
-- defaults table and its revision trigger. Rooms that applied a revision keep
-- the presets they hold until they end.
begin;
set local lock_timeout = '5s';

drop trigger if exists workspace_meet_settings_bump_revision
  on private.workspace_meet_settings;
drop function if exists private.bump_workspace_meet_settings_revision();
drop table if exists private.workspace_meet_settings;

commit;
