-- get_or_create_external_calendar connects a provider calendar to a workspace.
-- Its arguments name no calendar account, so creating a connection needs
-- manage_calendar. Members still get the id of a calendar that is already
-- connected. The connection stores the calendar's name, which its table
-- requires. Signature, return type and rights stay as they are. search_path
-- names pg_catalog first, which Postgres searches first anyway.

set lock_timeout = '5s';
set statement_timeout = '30s';

create or replace function public.get_or_create_external_calendar(
  p_ws_id uuid,
  p_calendar_id text,
  p_calendar_name text,
  p_color text,
  p_provider public.calendar_provider
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private, pg_temp
as $$
declare
  v_calendar_id uuid;
  v_caller_id uuid;
begin
  v_caller_id := auth.uid();

  if v_caller_id is null then
    raise exception 'Unauthorized: No authenticated user';
  end if;

  if not public.is_org_member(v_caller_id, p_ws_id) then
    raise exception 'Forbidden: User is not a member of this workspace';
  end if;

  select wc.id into v_calendar_id
  from private.workspace_calendars wc
  join public.calendar_connections cc
    on cc.workspace_calendar_id = wc.id
  where cc.ws_id = p_ws_id
    and cc.calendar_id = p_calendar_id
    and cc.provider = p_provider::text
  limit 1;

  if v_calendar_id is null then
    if public.has_workspace_permission(
      p_ws_id,
      v_caller_id,
      'manage_calendar'
    ) is distinct from true then
      raise exception 'Forbidden: Connecting a calendar needs manage_calendar'
        using errcode = '42501';
    end if;

    insert into private.workspace_calendars (
      ws_id,
      name,
      color,
      calendar_type,
      is_system,
      position
    )
    values (
      p_ws_id,
      p_calendar_name,
      coalesce(p_color, 'BLUE'),
      'custom',
      false,
      100
    )
    returning id into v_calendar_id;

    insert into public.calendar_connections (
      ws_id,
      workspace_calendar_id,
      calendar_id,
      calendar_name,
      provider,
      is_enabled,
      created_at
    )
    values (
      p_ws_id,
      v_calendar_id,
      p_calendar_id,
      p_calendar_name,
      p_provider::text,
      true,
      now()
    );
  end if;

  return v_calendar_id;
end;
$$;

revoke all on function public.get_or_create_external_calendar(
  uuid,
  text,
  text,
  text,
  public.calendar_provider
) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.get_or_create_external_calendar(uuid,text,text,text,calendar_provider) review=calendar-connect-permission
grant execute on function public.get_or_create_external_calendar(
  uuid,
  text,
  text,
  text,
  public.calendar_provider
) to authenticated, service_role;

reset statement_timeout;
reset lock_timeout;
