set lock_timeout = '5s';
set statement_timeout = '30s';

alter table private.meeting_documents
  add column tab_id text not null default 'primary',
  drop constraint meeting_documents_pkey,
  add primary key (meeting_id, tab_id),
  add constraint meeting_document_tab_matches_document
    check (tab_id = 'primary' or tab_id = document_id::text);

-- The calling server proves room admission and that this tab exists.
create function private.read_meeting_document_tab(
  p_meeting_id uuid, p_tab_id uuid, p_title text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_meeting public.workspace_meetings;
  v_tab private.meeting_documents;
begin
  if p_tab_id is null or length(p_title) > 80 then
    raise exception 'Invalid document tab' using errcode = '22023';
  end if;

  select * into v_meeting from public.workspace_meetings
    where id = p_meeting_id for update;
  if not found then
    raise exception 'Meeting missing' using errcode = 'P0002';
  end if;

  select * into v_tab from private.meeting_documents
    where meeting_id = p_meeting_id and tab_id = p_tab_id::text;
  if not found then
    insert into public.workspace_documents (id, ws_id, owner_id, name, is_public, content)
    values (
      p_tab_id, v_meeting.ws_id, v_meeting.creator_id,
      coalesce(nullif(btrim(p_title), ''), v_meeting.name), false,
      '{"type":"doc","content":[]}'::jsonb
    );
    insert into private.meeting_documents (meeting_id, tab_id, document_id)
      values (p_meeting_id, p_tab_id::text, p_tab_id)
      returning * into v_tab;
  end if;

  return jsonb_build_object('documentId', v_tab.document_id,
    'revision', v_tab.revision, 'state', v_tab.yjs_state);
end;
$$;
revoke all on function private.read_meeting_document_tab(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function private.read_meeting_document_tab(uuid, uuid, text)
  to service_role;

create or replace function private.read_meeting_document(p_meeting_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_meeting public.workspace_meetings; v_doc uuid; v_result jsonb;
begin
  select * into v_meeting from public.workspace_meetings where id = p_meeting_id for update;
  if v_meeting.id is null then raise exception 'Meeting missing' using errcode = 'P0002'; end if;
  select document_id into v_doc from private.meeting_documents where meeting_id = p_meeting_id and tab_id = 'primary';
  if v_doc is null then
    insert into public.workspace_documents(ws_id, owner_id, name, is_public, content)
      values(v_meeting.ws_id, v_meeting.creator_id, v_meeting.name, false, '{"type":"doc","content":[]}'::jsonb) returning id into v_doc;
    insert into private.meeting_documents(meeting_id,document_id) values(p_meeting_id,v_doc);
  end if;
  select jsonb_build_object('documentId',document_id,'revision',revision,'state',yjs_state)
    into v_result from private.meeting_documents where meeting_id = p_meeting_id and tab_id = 'primary';
  return v_result;
end $$;
create or replace function private.checkpoint_meeting_document(p_meeting_id uuid,p_document_id uuid,p_owner_id uuid,p_state jsonb,p_content jsonb,p_hash text,p_version integer)
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_revision integer; v_expected jsonb; v_current jsonb;
begin
  if jsonb_typeof(p_state) <> 'array' or jsonb_array_length(p_state) > 524288
    or jsonb_typeof(p_content) <> 'object' or p_content->>'type' <> 'doc'
    or length(p_hash) <> 64 then raise exception 'Invalid checkpoint' using errcode = '22023'; end if;
  if not exists(select 1 from public.workspace_meetings where id = p_meeting_id and creator_id = p_owner_id)
    then raise exception 'Invalid owner' using errcode = '42501'; end if;
  select revision into v_revision from private.meeting_documents where meeting_id = p_meeting_id and document_id = p_document_id for update;
  if v_revision is null then raise exception 'Document missing' using errcode = 'P0002'; end if;
  if p_version < v_revision then return v_revision; end if;
  if p_version = v_revision and exists(select 1 from private.meeting_documents where meeting_id = p_meeting_id and document_id = p_document_id and checkpoint_hash is not null and checkpoint_hash <> p_hash) then raise exception 'Conflicting checkpoint' using errcode = '40001'; end if;
  if exists(select 1 from private.meeting_documents where meeting_id = p_meeting_id and document_id = p_document_id and checkpoint_hash = p_hash) then return v_revision; end if;
  select checkpoint_content into v_expected from private.meeting_documents where meeting_id = p_meeting_id and document_id = p_document_id;
  select content into v_current from public.workspace_documents where id = p_document_id for update;
  if v_current is distinct from v_expected then raise exception 'Document changed outside room' using errcode = '40001'; end if;
  update public.workspace_documents d set content = p_content
    from public.workspace_meetings m where d.id = p_document_id and m.id = p_meeting_id and d.ws_id = m.ws_id;
  if not found then raise exception 'Document scope mismatch' using errcode = '42501'; end if;
  update private.meeting_documents set yjs_state = p_state, checkpoint_hash = p_hash, checkpoint_content = p_content, revision = p_version, updated_at = now()
    where meeting_id = p_meeting_id and document_id = p_document_id returning revision into v_revision;
  return v_revision;
end $$;

revoke all on function private.read_meeting_document(uuid)
  from public, anon, authenticated;
revoke all on function private.checkpoint_meeting_document(uuid, uuid, uuid, jsonb, jsonb, text, integer)
  from public, anon, authenticated;
grant execute on function private.read_meeting_document(uuid),
  private.checkpoint_meeting_document(uuid, uuid, uuid, jsonb, jsonb, text, integer)
  to service_role;

create or replace function private.read_shared_meeting_document_channel(
  p_document_id uuid, p_account_id uuid, p_link_token text default null
)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'meetingId', backing.meeting_id, 'workspaceId', meeting.ws_id,
    'ownerId', meeting.creator_id, 'version', backing.revision,
    'role', access.role, 'displayName', actor.display_name, 'tabId', backing.tab_id
  )
  from private.meeting_documents backing
  join public.workspace_meetings meeting on meeting.id = backing.meeting_id
  join public.users actor on actor.id = p_account_id
  cross join lateral (
    select private.read_document_artifact_role(p_document_id, p_account_id, p_link_token)->>'role' role
  ) access
  where backing.document_id = p_document_id and access.role is not null
$$;

revoke all on function private.read_shared_meeting_document_channel(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function private.read_shared_meeting_document_channel(uuid, uuid, text)
  to service_role;

-- This RPC returns the primary identity to the trusted Meet server, which
-- checks workspace or artifact access separately. Additional links are scoped.
create function private.meeting_document_links(p_meeting_id uuid, p_account_id uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'primaryId', (
      select document_id from private.meeting_documents
      where meeting_id = p_meeting_id and tab_id = 'primary'
    ),
    'tabs', coalesce((
      select jsonb_agg(jsonb_build_object('documentId', doc.id, 'name', doc.name)
        order by doc.created_at, doc.id)
      from private.meeting_documents backing
      join public.workspace_documents doc on doc.id = backing.document_id
      where backing.meeting_id = p_meeting_id and backing.tab_id <> 'primary'
        and private.read_document_artifact_role(doc.id, p_account_id)->>'role' is not null
    ), '[]'::jsonb)
  )
$$;
revoke all on function private.meeting_document_links(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.meeting_document_links(uuid, uuid)
  to service_role;

reset statement_timeout;
reset lock_timeout;
