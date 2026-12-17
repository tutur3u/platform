set lock_timeout = '5s';
set statement_timeout = '30s';

-- Office item creation under a restricted folder.
--
-- A restricted ("Only me") item opens only for its explicit item members, and
-- `manage_documents` does not reach into it. Creation follows the same rule:
-- `manage_documents` counts at the root and under a folder that is not
-- restricted. Inside a restricted folder the creator needs the folder's editor
-- or admin role and becomes admin of the new item only as the folder's admin,
-- so only that admin can create an item shared beyond the workspace.
--
-- The parent row is read FOR SHARE, so a folder turning restricted either
-- waits for an in-flight create or is seen by it.

create or replace function private.office_create_item(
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
  v_member boolean;
  v_parent_role text;
  v_parent_restricted boolean := false;
  v_manages boolean;
begin
  perform 1
  from public.workspace_members membership
  where membership.ws_id = p_ws_id
    and membership.user_id = p_actor
    and membership.type = 'MEMBER'
  for share;
  v_member := found or exists (
    select 1 from public.workspaces workspace
    where workspace.id = p_ws_id and workspace.personal and workspace.creator_id = p_actor
  );

  if p_parent_id is not null then
    select parent.visibility = 'restricted' into v_parent_restricted
    from private.office_items parent
    where parent.id = p_parent_id
      and parent.ws_id = p_ws_id
    for share;
    v_parent_restricted := coalesce(v_parent_restricted, false);

    select member.role into v_parent_role
    from private.office_item_members member
    join private.office_items parent on parent.id = member.item_id
    where member.item_id = p_parent_id
      and member.user_id = p_actor
      and parent.ws_id = p_ws_id
    for share of member;
  end if;

  -- The same rule as the Web Office API: the root needs a member who manages
  -- documents; a folder needs its editor or admin role, or such a member when
  -- the folder is not restricted.
  v_manages := coalesce(v_parent_role = 'admin', false)
    or (
      v_member
      and not v_parent_restricted
      and coalesce(public.has_workspace_permission(p_ws_id, p_actor, 'manage_documents'), false)
    );
  if not v_manages and coalesce(v_parent_role, '') <> 'editor' then
    raise exception 'Office creator has no access to the destination' using errcode = '42501';
  end if;
  if not v_manages and p_visibility in ('authenticated', 'public') then
    raise exception 'Sharing beyond the workspace requires managing the destination'
      using errcode = '42501';
  end if;

  insert into private.office_items (
    ws_id, kind, parent_id, title, content, content_schema,
    content_schema_version, visibility, created_by, updated_by
  ) values (
    p_ws_id, p_kind, p_parent_id, p_title,
    case when p_kind <> 'folder' then coalesce(p_content, 'null'::jsonb) end,
    nullif(p_kind, 'folder'), p_content_schema_version, p_visibility, p_actor, p_actor
  ) returning * into v_item;

  insert into private.office_item_members (item_id, user_id, role)
    values (v_item.id, p_actor, case when v_manages then 'admin' else 'editor' end);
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

-- Counts only, for review: restricted items whose creator is still a member of
-- the item's workspace but holds no role on it. Such a creator no longer opens
-- the item anywhere; some roles were removed on purpose, so nothing is granted.
-- tuturuuu: reviewed(dynamic-sql-review): read-only count raised as a notice; static SQL, no EXECUTE, no GRANT/REVOKE.
do $$
declare
  v_count bigint;
begin
  select count(*) into v_count
  from private.office_items item
  where item.visibility = 'restricted'
    and item.archived_at is null
    and item.created_by is not null
    and not exists (
      select 1 from private.office_item_members member
      where member.item_id = item.id and member.user_id = item.created_by
    )
    and (
      exists (
        select 1 from public.workspace_members membership
        where membership.ws_id = item.ws_id
          and membership.user_id = item.created_by
          and membership.type = 'MEMBER'
      )
      or exists (
        select 1 from public.workspaces workspace
        where workspace.id = item.ws_id
          and workspace.personal
          and workspace.creator_id = item.created_by
      )
    );
  raise notice 'office restricted items whose member creator holds no role: %', v_count;
exception
  -- The count only informs review; it must never undo the function above.
  when query_canceled or lock_not_available then
    raise notice 'office restricted items whose member creator holds no role: not counted (%)', sqlstate;
end;
$$;
