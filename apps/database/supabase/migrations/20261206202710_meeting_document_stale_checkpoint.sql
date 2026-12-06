-- A checkpoint signed with a version older than the stored revision raises
-- 40001, a conflict: returning without a write would read as a saved
-- checkpoint to the meeting room. Owner, scope and hash checks and the
-- grants match the definition in 20261204020542.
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
  if p_version < v_revision then raise exception 'Stale checkpoint' using errcode = '40001'; end if;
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

revoke all on function private.checkpoint_meeting_document(uuid, uuid, uuid, jsonb, jsonb, text, integer)
  from public, anon, authenticated;
grant execute on function private.checkpoint_meeting_document(uuid, uuid, uuid, jsonb, jsonb, text, integer)
  to service_role;
