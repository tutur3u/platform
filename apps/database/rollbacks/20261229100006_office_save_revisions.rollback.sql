-- Restore the save function from 20261129100000_add_office_items.sql.
-- Replace it in place: dropping it first would lose its owner and grants.
-- Stored items and history rows stay valid and are not changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function private.office_save_item(
  p_ws_id uuid,
  p_item_id uuid,
  p_base_revision integer,
  p_actor uuid,
  p_content jsonb default null,
  p_content_schema_version integer default null,
  p_message text default null,
  p_checkpoint boolean default false,
  p_restore_revision integer default null
)
returns table (status text, revision integer)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_item private.office_items%rowtype;
  v_snapshot private.office_item_revisions%rowtype;
  v_latest private.office_item_revisions%rowtype;
  v_now timestamptz;
  v_coalesce boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('office-item:' || p_item_id::text, 0));
  select * into v_item from private.office_items i
  where i.ws_id = p_ws_id and i.id = p_item_id and i.archived_at is null
  for update;
  if not found then
    return query select 'not_found'::text, null::integer;
    return;
  end if;
  if v_item.kind = 'folder' then
    return query select 'invalid_kind'::text, null::integer;
    return;
  end if;
  if v_item.revision is distinct from p_base_revision then
    return query select 'conflict'::text, v_item.revision;
    return;
  end if;

  if p_restore_revision is not null then
    select * into v_snapshot from private.office_item_revisions r
    where r.item_id = p_item_id and r.revision = p_restore_revision;
    if not found then
      return query select 'not_found'::text, null::integer;
      return;
    end if;
    v_item.title := v_snapshot.title;
    p_content := v_snapshot.content;
    p_content_schema_version := v_snapshot.content_schema_version;
    p_checkpoint := true;
  end if;

  v_now := clock_timestamp();
  select * into v_latest from private.office_item_revisions r
  where r.item_id = p_item_id order by r.revision desc limit 1;

  -- Reuse only the same author's rolling row within its original window.
  v_coalesce := not coalesce(p_checkpoint, false)
    and not v_latest.is_checkpoint
    and v_latest.created_by is not distinct from p_actor
    and v_latest.created_at > v_now - interval '60 seconds';

  update private.office_items i set
    title = v_item.title,
    content = coalesce(p_content, 'null'::jsonb),
    content_schema_version = p_content_schema_version,
    revision = case when v_coalesce then i.revision else i.revision + 1 end,
    updated_by = p_actor,
    updated_at = v_now
  where i.id = p_item_id and i.ws_id = p_ws_id
  returning * into v_item;

  if v_coalesce then
    update private.office_item_revisions r set
      title = v_item.title,
      content = v_item.content,
      content_schema_version = v_item.content_schema_version,
      message = p_message
    where r.item_id = p_item_id and r.revision = v_latest.revision;
  else
    insert into private.office_item_revisions (
      item_id, revision, title, content, content_schema_version, message, created_by, created_at, is_checkpoint
    ) values (
      p_item_id, v_item.revision, v_item.title, v_item.content,
      v_item.content_schema_version, p_message, p_actor, v_now, coalesce(p_checkpoint, false)
    );
  end if;

  return query select 'saved'::text, v_item.revision;
end;
$$;

revoke all on function private.office_save_item(uuid, uuid, integer, uuid, jsonb, integer, text, boolean, integer)
  from public, anon, authenticated;
grant execute on function private.office_save_item(uuid, uuid, integer, uuid, jsonb, integer, text, boolean, integer)
  to service_role;

commit;
