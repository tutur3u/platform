-- Scheduled meetings resolve the workspace primary calendar from
-- private.workspace_calendars, where calendar source metadata lives since
-- 20260601013500_move_workspace_calendars_private. A reference to the public
-- schema raises "relation does not exist" at call time, so every scheduled
-- meeting failed.
--
-- The search path follows the definer rule from
-- 20261024025000_harden_owned_definer_search_paths: only schemas closed to
-- CREATE, with pg_temp last. Every relation in the body is schema-qualified.
-- The signature, grants and behavior are otherwise unchanged: service role
-- only, and callers authorize workspace membership and manage_calendar first.

create or replace function public.create_scheduled_workspace_meeting(
  p_meeting_id uuid,
  p_ws_id uuid,
  p_creator_id uuid,
  p_name text,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_encrypted_title text,
  p_encrypted_description text,
  p_encrypted_location text,
  p_is_encrypted boolean,
  p_meeting_url text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  meeting_row public.workspace_meetings;
  calendar_row public.workspace_calendar_events;
  primary_calendar_id uuid;
  creator jsonb;
begin
  if p_end_at <= p_start_at then
    raise exception 'meeting end time must be after its start time';
  end if;

  insert into public.workspace_meetings (id, ws_id, name, time, creator_id)
  values (p_meeting_id, p_ws_id, p_name, p_start_at, p_creator_id)
  returning * into meeting_row;

  select id into primary_calendar_id
  from private.workspace_calendars
  where ws_id = p_ws_id and calendar_type = 'primary'
  limit 1;

  if primary_calendar_id is null then
    raise exception 'workspace primary calendar not found';
  end if;

  insert into public.workspace_calendar_events (
    ws_id, title, description, location, start_at, end_at, color,
    is_encrypted, provider, scheduling_source, scheduling_metadata, sync_status,
    source_calendar_id
  )
  values (
    p_ws_id, p_encrypted_title, p_encrypted_description,
    p_encrypted_location, p_start_at, p_end_at, 'BLUE', p_is_encrypted,
    'tuturuuu', 'manual',
    jsonb_build_object(
      'type', 'tuturuuu_meeting',
      'meeting_id', p_meeting_id,
      'meeting_url', p_meeting_url
    ),
    'local_only', primary_calendar_id
  )
  returning * into calendar_row;

  select jsonb_build_object('display_name', display_name) into creator
  from public.users
  where id = p_creator_id;

  return jsonb_build_object(
    'meeting', to_jsonb(meeting_row) || jsonb_build_object('creator', creator),
    'calendar_event', to_jsonb(calendar_row)
  );
end;
$$;

revoke all on function public.create_scheduled_workspace_meeting(
  uuid, uuid, uuid, text, timestamptz, timestamptz,
  text, text, text, boolean, text
) from public, anon, authenticated;

grant execute on function public.create_scheduled_workspace_meeting(
  uuid, uuid, uuid, text, timestamptz, timestamptz,
  text, text, text, boolean, text
) to service_role;

comment on function public.create_scheduled_workspace_meeting(
  uuid, uuid, uuid, text, timestamptz, timestamptz,
  text, text, text, boolean, text
) is 'Atomically creates a Meet room and encrypted native Calendar event on the workspace primary calendar. Service role only; callers authorize access first.';
