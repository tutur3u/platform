set lock_timeout = '5s';
set statement_timeout = '30s';

-- Replace only the known version, and remember its owner, rights and settings.
-- tuturuuu: reviewed(dynamic-sql-review): office-save-revision-check
do $$
declare
  p record;
begin
  select * into strict p from pg_catalog.pg_proc where oid =
    'private.office_save_item(uuid,uuid,integer,uuid,jsonb,integer,text,boolean,integer)'::regprocedure;
  if md5(p.prosrc) is distinct from '7400cd21428f63eb8c0af6de0f20ff09' then
    raise exception 'office_save_item is not the expected version; nothing was changed';
  end if;
  perform set_config('office_save.before', concat_ws('|', p.proowner, p.proacl, p.prosecdef, p.proconfig), false);
end
$$;

-- Every save takes the next revision and adds its own history row, so one
-- revision number always names one content. Arguments, statuses, locks and
-- grants stay the same. No table or stored row changes.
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
  v_now timestamptz;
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

  update private.office_items i set
    title = v_item.title,
    content = coalesce(p_content, 'null'::jsonb),
    content_schema_version = p_content_schema_version,
    revision = i.revision + 1,
    updated_by = p_actor,
    updated_at = v_now
  where i.id = p_item_id and i.ws_id = p_ws_id
  returning * into v_item;

  insert into private.office_item_revisions (
    item_id, revision, title, content, content_schema_version, message, created_by, created_at, is_checkpoint
  ) values (
    p_item_id, v_item.revision, v_item.title, v_item.content,
    v_item.content_schema_version, p_message, p_actor, v_now, coalesce(p_checkpoint, false)
  );

  return query select 'saved'::text, v_item.revision;
end;
$$;

revoke all on function private.office_save_item(uuid, uuid, integer, uuid, jsonb, integer, text, boolean, integer)
  from public, anon, authenticated;
grant execute on function private.office_save_item(uuid, uuid, integer, uuid, jsonb, integer, text, boolean, integer)
  to service_role;

-- Any difference beyond the function body fails the migration.
-- tuturuuu: reviewed(dynamic-sql-review): office-save-revision-check
do $$
declare
  p record;
begin
  select * into strict p from pg_catalog.pg_proc where oid =
    'private.office_save_item(uuid,uuid,integer,uuid,jsonb,integer,text,boolean,integer)'::regprocedure;
  if md5(p.prosrc) is distinct from 'c68b473440313643de6bb876f03c144e' then
    raise exception 'office_save_item was not replaced as expected';
  end if;
  if concat_ws('|', p.proowner, p.proacl, p.prosecdef, p.proconfig)
    is distinct from current_setting('office_save.before', true) then
    raise exception 'office_save_item owner, rights or settings changed';
  end if;
  perform set_config('office_save.before', '', false);
end
$$;

reset statement_timeout;
reset lock_timeout;
