-- Meet AI credit source "automatic": the room payer follows the meeting
-- host. A meeting created by verified Tuturuuu staff bills the root
-- workspace; any other meeting bills its own workspace. Like
-- host_workspace, it stores no payer workspace; the server derives the payer
-- from the creator's current account on every request.
begin;
set local search_path = pg_catalog, pg_temp;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table private.meet_ai_room_settings
  drop constraint meet_ai_room_settings_credit_source_check,
  add constraint meet_ai_room_settings_credit_source_check
    check (credit_source in (
      'automatic', 'host_workspace', 'personal', 'workspace', 'workspace_key'
    )),
  drop constraint meet_ai_room_settings_check,
  add constraint meet_ai_room_settings_check
    check ((credit_source in ('automatic', 'host_workspace')) = (payer_ws_id is null));

commit;
