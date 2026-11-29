-- Office data is accessed through service-role APIs after workspace and item authorization.
create table private.office_items (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('folder', 'doc', 'slides', 'sheet')),
  parent_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200),
  content jsonb,
  content_schema text,
  content_schema_version integer not null default 1 check (content_schema_version >= 1),
  revision integer not null default 1 check (revision >= 1),
  visibility text not null default 'workspace'
    check (visibility in ('workspace', 'restricted', 'authenticated', 'public')),
  share_token text unique check (share_token is null or (
    visibility = 'public' and share_token ~ '^[A-Za-z0-9_-]{43}$'
  )),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (ws_id, id),
  foreign key (ws_id, parent_id) references private.office_items (ws_id, id),
  check (
    (kind = 'folder' and content_schema is null and content is null)
    or (kind <> 'folder' and content_schema is not null and content_schema = kind and content is not null)
  )
);
create index office_items_parent_idx on private.office_items (ws_id, parent_id, id);
create index office_items_live_kind_idx on private.office_items (ws_id, kind, id)
  where archived_at is null;

create table private.office_item_revisions (
  item_id uuid not null references private.office_items (id) on delete cascade,
  revision integer not null check (revision >= 1),
  title text not null,
  content jsonb not null,
  content_schema_version integer not null check (content_schema_version >= 1),
  is_checkpoint boolean not null default false,
  message text check (char_length(message) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (item_id, revision)
);

create table private.office_item_members (
  item_id uuid not null references private.office_items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('viewer', 'editor', 'admin')),
  primary key (item_id, user_id)
);
create index office_item_members_user_idx on private.office_item_members (user_id, item_id);

alter table private.office_items enable row level security;
revoke all on private.office_items from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.office_items to service_role;
alter table private.office_item_revisions enable row level security;
revoke all on private.office_item_revisions from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.office_item_revisions to service_role;
alter table private.office_item_members enable row level security;
revoke all on private.office_item_members from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.office_item_members to service_role;

create function private.office_check_tree()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ancestor private.office_items%rowtype;
  v_parent uuid := new.parent_id;
  v_depth integer := 0;
  v_subtree_depth integer := 0;
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.ws_id <> old.ws_id or new.kind <> old.kind then
      raise exception 'Office item identity is immutable' using errcode = '23514';
    end if;
    if new.parent_id is not distinct from old.parent_id
      and new.archived_at is not distinct from old.archived_at then
      return new;
    end if;
  end if;

  -- Serialize tree changes within a workspace, including inserts and archives.
  perform pg_advisory_xact_lock(hashtextextended('office-tree:' || new.ws_id::text, 0));

  if new.archived_at is not null and exists (
    select 1 from private.office_items i
    where i.ws_id = new.ws_id and i.parent_id = new.id and i.archived_at is null
  ) then
    raise exception 'Office folder has live children' using errcode = '23514', constraint = 'office_folder_not_empty';
  end if;

  while v_parent is not null loop
    v_depth := v_depth + 1;
    if v_parent = new.id or v_depth > 16 then
      raise exception 'Invalid Office folder tree' using errcode = '23514', constraint = 'office_tree_depth_or_cycle';
    end if;
    select * into v_ancestor from private.office_items i
    where i.ws_id = new.ws_id and i.id = v_parent and i.kind = 'folder'
      and (new.archived_at is not null or i.archived_at is null);
    if not found then
      raise exception 'Invalid Office parent' using errcode = '23514', constraint = 'office_tree_parent';
    end if;
    v_parent := v_ancestor.parent_id;
  end loop;

  if tg_op = 'UPDATE' and new.kind = 'folder' and new.parent_id is distinct from old.parent_id then
    -- Include archived descendants so every stored path obeys the depth limit.
    with recursive subtree(id, depth) as (
      select new.id, 0
      union all
      select i.id, s.depth + 1 from subtree s
      join private.office_items i on i.ws_id = new.ws_id and i.parent_id = s.id
    )
    select max(depth) into v_subtree_depth from subtree;
    if v_depth + v_subtree_depth > 16 then
      raise exception 'Office folder tree is too deep' using errcode = '23514', constraint = 'office_tree_depth_or_cycle';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.office_check_tree() from public, anon, authenticated, authenticator, service_role;
grant execute on function private.office_check_tree() to service_role;

create trigger office_check_tree
before insert or update of id, ws_id, kind, parent_id, archived_at on private.office_items
for each row execute function private.office_check_tree();

create function private.office_create_item(
  p_ws_id uuid,
  p_kind text,
  p_parent_id uuid,
  p_title text,
  p_content jsonb,
  p_content_schema_version integer,
  p_visibility text,
  p_actor uuid
)
returns setof private.office_items
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item private.office_items%rowtype;
begin
  insert into private.office_items (
    ws_id, kind, parent_id, title, content, content_schema,
    content_schema_version, visibility, created_by, updated_by
  ) values (
    p_ws_id, p_kind, p_parent_id, p_title,
    case when p_kind <> 'folder' then coalesce(p_content, 'null'::jsonb) end,
    nullif(p_kind, 'folder'), p_content_schema_version, p_visibility, p_actor, p_actor
  ) returning * into v_item;

  insert into private.office_item_members (item_id, user_id, role)
    values (v_item.id, p_actor, 'admin');
  if v_item.kind <> 'folder' then
    insert into private.office_item_revisions (
      item_id, revision, title, content, content_schema_version, created_by, is_checkpoint
    ) values (
      v_item.id, v_item.revision, v_item.title, v_item.content,
      v_item.content_schema_version, p_actor, true
    );
  end if;
  return next v_item;
end;
$$;

revoke all on function private.office_create_item(uuid, text, uuid, text, jsonb, integer, text, uuid)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.office_create_item(uuid, text, uuid, text, jsonb, integer, text, uuid)
  to service_role;

create function private.office_save_item(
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
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.office_save_item(uuid, uuid, integer, uuid, jsonb, integer, text, boolean, integer)
  to service_role;

-- Apply browse permissions in SQL before taking the page, so private rows never
-- affect cursors or page lengths. Authenticated visibility and share links
-- permit direct reads; external viewers only discover explicitly shared items.
create function private.office_list_items(
  p_ws_id uuid,
  p_actor uuid,
  p_workspace_member boolean,
  p_can_manage boolean,
  p_kinds text[],
  p_filter_parent boolean,
  p_parent_id uuid,
  p_query text,
  p_cursor uuid
)
returns table (
  id uuid, ws_id uuid, kind text, parent_id uuid, title text,
  content_schema text, content_schema_version integer, revision integer,
  visibility text, has_share_link boolean, created_by uuid, updated_by uuid,
  created_at timestamptz, updated_at timestamptz, archived_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select i.id, i.ws_id, i.kind, i.parent_id, i.title,
    i.content_schema, i.content_schema_version, i.revision,
    i.visibility, i.share_token is not null, i.created_by, i.updated_by,
    i.created_at, i.updated_at, i.archived_at
  from private.office_items i
  left join private.office_item_members m on m.item_id = i.id and m.user_id = p_actor
  where i.ws_id = p_ws_id and i.archived_at is null and i.kind = any(p_kinds)
    and p_actor is not null
    and (m.user_id is not null or (p_workspace_member and (p_can_manage or i.visibility <> 'restricted')))
    and (not p_filter_parent or i.parent_id is not distinct from p_parent_id)
    and (p_query is null or strpos(lower(i.title), lower(p_query)) > 0)
    and (p_cursor is null or i.id > p_cursor)
  order by i.id
  limit 51;
$$;

revoke all on function private.office_list_items(uuid, uuid, boolean, boolean, text[], boolean, uuid, text, uuid)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.office_list_items(uuid, uuid, boolean, boolean, text[], boolean, uuid, text, uuid)
  to service_role;
