-- A host-set meeting AI credit cap applies only to spend billed to the payer
-- it was set for.
--
-- set_meet_ai_credit_cap receives the room payer the host's authority was
-- checked against. The cap row records that payer, and the cap state reads a
-- row only when its payer is the workspace the spend bills. A cap raised or
-- turned off while one workspace paid therefore never carries over to a
-- different payer, such as the root workspace after the room switches to a
-- staff-funded source: that payer's default rule applies until a host sets a
-- cap for it.
--
-- Rows written before this migration have no payer and are ignored, so their
-- meetings fall back to the default rule. "default" removes the row whatever
-- payer it carries. The function signatures stay the same, so callers need no
-- change.

set lock_timeout = '5s';
set statement_timeout = '30s';

-- Adding a nullable column without a default is a catalog-only change.
alter table private.meet_ai_credit_caps
  add column if not exists payer_ws_id uuid;
comment on column private.meet_ai_credit_caps.payer_ws_id is
  'The room payer the cap was set for; the cap applies only to spend billed to it.';

create or replace function private.meet_ai_credit_cap_state(
  p_meeting_id uuid,
  p_billing_ws_id uuid
)
returns table (
  cap numeric,
  used numeric,
  remaining numeric,
  mode text,
  default_applies boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row private.meet_ai_credit_caps;
  v_default boolean := private.meet_ai_credit_cap_default_applies(p_meeting_id, p_billing_ws_id);
  v_used numeric := private.meet_ai_credit_used(p_meeting_id);
  v_cap numeric;
  v_mode text;
begin
  -- A cap set for another payer, or for no recorded payer, does not apply.
  select * into v_row
    from private.meet_ai_credit_caps c
   where c.meeting_id = p_meeting_id
     and c.payer_ws_id = p_billing_ws_id;
  if v_row.meeting_id is null then
    v_mode := 'default';
    v_cap := case when v_default then private.meet_ai_credit_cap_default() end;
  elsif v_row.cap is not null then
    v_mode := 'custom';
    v_cap := v_row.cap;
  elsif v_default then
    -- A stored "off" never removes a cap the default requires.
    v_mode := 'default';
    v_cap := private.meet_ai_credit_cap_default();
  else
    v_mode := 'off';
    v_cap := null;
  end if;
  return query select v_cap, v_used,
    case when v_cap is null then null else greatest(v_cap - v_used, 0) end,
    v_mode, v_default;
end;
$$;

-- Host writes. The caller authorizes the host against p_room_payer_ws_id;
-- this enforces the bounds, refuses turning the cap off where the default
-- applies, and binds the cap to that payer.
create or replace function private.set_meet_ai_credit_cap(
  p_meeting_id uuid,
  p_room_payer_ws_id uuid,
  p_mode text,
  p_cap numeric,
  p_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor_id is null then
    raise exception 'Actor required' using errcode = '22023';
  end if;
  if p_mode = 'default' then
    delete from private.meet_ai_credit_caps where meeting_id = p_meeting_id;
    return;
  end if;
  if p_room_payer_ws_id is null then
    raise exception 'Payer required' using errcode = '22023';
  end if;
  if p_mode = 'custom' then
    if p_cap is null or p_cap < 500 or p_cap > 1000000 then
      raise exception 'MEETING_CREDIT_CAP_OUT_OF_RANGE' using errcode = '22023';
    end if;
    insert into private.meet_ai_credit_caps (meeting_id, cap, set_by, payer_ws_id)
    values (p_meeting_id, p_cap, p_actor_id, p_room_payer_ws_id)
    on conflict (meeting_id) do update
      set cap = excluded.cap, set_by = excluded.set_by,
          payer_ws_id = excluded.payer_ws_id, updated_at = now();
  elsif p_mode = 'off' then
    if private.meet_ai_credit_cap_default_applies(p_meeting_id, p_room_payer_ws_id) then
      raise exception 'MEETING_CREDIT_CAP_REQUIRED' using errcode = '22023';
    end if;
    insert into private.meet_ai_credit_caps (meeting_id, cap, set_by, payer_ws_id)
    values (p_meeting_id, null, p_actor_id, p_room_payer_ws_id)
    on conflict (meeting_id) do update
      set cap = null, set_by = excluded.set_by,
          payer_ws_id = excluded.payer_ws_id, updated_at = now();
  else
    raise exception 'Invalid cap mode' using errcode = '22023';
  end if;
end;
$$;

revoke all on function
  private.meet_ai_credit_cap_state(uuid, uuid),
  private.set_meet_ai_credit_cap(uuid, uuid, text, numeric, uuid)
  from public, anon, authenticated;
grant execute on function
  private.meet_ai_credit_cap_state(uuid, uuid),
  private.set_meet_ai_credit_cap(uuid, uuid, text, numeric, uuid)
  to service_role;

reset lock_timeout;
reset statement_timeout;
