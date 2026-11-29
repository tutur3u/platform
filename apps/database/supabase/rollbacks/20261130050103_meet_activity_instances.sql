-- Disable activity-instance consumers and export any series state that must
-- be retained before dropping the persistence table.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

drop trigger if exists guard_meet_activity_instance_meeting_move on public.workspace_meetings;
drop function if exists private.update_meet_activity_instance_state(uuid, uuid, uuid, text, jsonb);
drop function if exists private.activate_meet_activity_instance(uuid, uuid, uuid);
drop function if exists private.upsert_meet_activity_instance(uuid, uuid, text, text, uuid, jsonb, text);
drop function if exists private.list_meet_activity_instances(uuid, uuid, text);
drop table if exists private.meet_activity_instances;
drop function if exists private.resolve_meet_series_key(uuid);
drop function if exists private.meet_activity_can_manage(uuid, uuid);
drop function if exists private.guard_meet_activity_instance_meeting_move();
drop function if exists private.guard_meet_activity_instance_scope();

commit;
