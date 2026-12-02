begin;
set local search_path = pg_catalog, pg_temp;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Meet Live audio requires current room and payer authority for every
-- provider dispatch. The existing general-purpose RPC remains available to
-- deployed callers while the Meet runtime switches to this admission.
create function public.admit_meet_workspace_live_key_mint(
  p_use_id uuid,
  p_ws_id uuid,
  p_meeting_id uuid,
  p_secret_id uuid,
  p_value_rev bigint,
  p_feature text,
  p_actor_user_id uuid,
  p_authorized_by uuid
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_host_id uuid;
  v_owner_id uuid;
begin
  if p_use_id is null or p_ws_id is null or p_meeting_id is null
    or p_actor_user_id is null or p_authorized_by is null
    or p_feature is null or p_feature not in ('meet_live_private', 'meet_room_voice')
  then
    return 'authority_revoked';
  end if;

  -- Use the same workspace lock as the existing credential admission.
  perform pg_advisory_xact_lock(hashtextextended('workspace_ai_provider_key_use:' || p_ws_id::text, 0));

  select m.creator_id, w.creator_id into v_host_id, v_owner_id
    from public.workspace_meetings m
    join public.workspaces w on w.id = m.ws_id
    where m.id = p_meeting_id and m.ws_id = p_ws_id
      and w.deleted is not true
    for share of m, w;
  if not found or (
    p_authorized_by is distinct from v_owner_id
    and p_authorized_by is distinct from v_host_id
  ) then
    return 'authority_revoked';
  end if;

  perform 1 from private.meet_ai_room_settings s
    where s.meeting_id = p_meeting_id and s.credit_source = 'workspace_key'
      and s.payer_ws_id = p_ws_id and s.authorized_by = p_authorized_by
    for share;
  if not found then return 'authority_revoked'; end if;

  perform 1 from public.workspace_members member
    where member.ws_id = p_ws_id and member.user_id = p_actor_user_id
      and member.type = 'MEMBER'
    for share;
  if not found then return 'authority_revoked'; end if;

  perform 1 from public.workspace_members member
    where member.ws_id = p_ws_id and member.user_id = p_authorized_by
      and member.type = 'MEMBER'
    for share;
  if not found then return 'authority_revoked'; end if;

  -- A receipt authorizes a single provider dispatch. A broker retry with a
  -- fresh dispatch ID consumes another slot in the existing limits.
  if exists (select 1 from private.workspace_ai_provider_key_uses u where u.id = p_use_id) then
    return 'attempt_used';
  end if;

  return public.admit_workspace_ai_provider_key_use(
    p_use_id, p_ws_id, 'google', p_secret_id, p_value_rev, 'meet',
    p_feature, p_actor_user_id
  );
end;
$$;

revoke all on function public.admit_meet_workspace_live_key_mint(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.admit_meet_workspace_live_key_mint(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)
  to service_role;

commit;
