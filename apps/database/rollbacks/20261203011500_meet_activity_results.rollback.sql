-- Removes Meet activity results (20261203011500 and 20261203011501).
-- Dropping the tables deletes every stored result and AI draft; export them
-- first if they must be kept.
set lock_timeout = '5s';
set statement_timeout = '60s';

begin;

drop function if exists private.save_meet_activity_result_ai_feedback(uuid, uuid, integer, text);
drop function if exists private.grade_meet_activity_result(uuid, uuid, integer, numeric, text);
drop function if exists private.release_meet_activity_attempt(uuid, uuid, uuid, boolean);
drop function if exists private.list_meet_activity_results(uuid, uuid);
drop function if exists private.record_meet_activity_results(uuid, text, uuid, uuid, text, integer, boolean, boolean, jsonb);

drop trigger if exists erase_meet_activity_results_account on auth.users;
drop function if exists private.erase_meet_activity_results_account();
drop trigger if exists guard_meet_activity_attempt_meeting_move on public.workspace_meetings;
drop function if exists private.guard_meet_activity_attempt_meeting_move();

drop table if exists private.meet_activity_result_ai_feedback;
drop table if exists private.meet_activity_results;
drop table if exists private.meet_activity_attempts;

drop function if exists private.guard_meet_activity_result_scope();
drop function if exists private.guard_meet_activity_attempt_scope();

commit;
