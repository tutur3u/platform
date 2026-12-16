set lock_timeout = '5s';
set statement_timeout = '30s';

-- Office item roles and workspace membership.
--
-- Item roles are honoured without workspace membership so people outside the
-- workspace can be invited. Two gaps followed from that:
-- 1. Creating an item made its creator an item admin, and that role survived
--    the creator leaving the workspace. A removed member kept read, edit,
--    re-share and publish rights on everything they created.
-- 2. A folder editor who could not manage the folder still became admin of
--    each item they created there, and could then share it beyond the
--    workspace.
--
-- After this migration:
-- - Every item role a member holds in a workspace ends when that membership
--   ends (delete, move, or a change from MEMBER to another type). Roles of
--   people invited from outside the workspace are untouched.
-- - A creator becomes item admin only when they manage the destination: an
--   admin of the parent folder, or a member with `manage_documents`. Other
--   creators become editors and cannot create items shared beyond the
--   workspace.
-- - Ended roles are archived in private.office_item_role_revocations, never
--   discarded, so a manager can review and re-grant them.

create table private.office_item_role_revocations (
  id bigint generated always as identity primary key,
  item_id uuid not null references private.office_items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('viewer', 'editor', 'admin')),
  reason text not null check (reason in ('membership_ended', 'departed_creator_backfill')),
  revoked_at timestamptz not null default now()
);
create index office_item_role_revocations_item_idx
  on private.office_item_role_revocations (item_id, revoked_at desc);
create index office_item_role_revocations_user_idx
  on private.office_item_role_revocations (user_id);

alter table private.office_item_role_revocations enable row level security;
revoke all on private.office_item_role_revocations
  from public, anon, authenticated, authenticator, service_role;
grant select on private.office_item_role_revocations to service_role;

-- Ends every item role the old membership held in its workspace.
-- tuturuuu: no-grant (trigger)
create function private.office_revoke_departed_member_roles()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if old.type <> 'MEMBER' then
    return null;
  end if;
  if tg_op = 'UPDATE'
    and new.type = 'MEMBER'
    and (old.ws_id, old.user_id) is not distinct from (new.ws_id, new.user_id)
  then
    return null;
  end if;

  with revoked as (
    delete from private.office_item_members member
    using private.office_items item
    where member.item_id = item.id
      and item.ws_id = old.ws_id
      and member.user_id = old.user_id
    returning member.item_id, member.user_id, member.role
  )
  insert into private.office_item_role_revocations (item_id, user_id, role, reason)
  select revoked.item_id, revoked.user_id, revoked.role, 'membership_ended'
  from revoked
  -- Workspace and account deletes cascade to items and users; archive only
  -- roles whose item and account still exist.
  where exists (select 1 from private.office_items item where item.id = revoked.item_id)
    and exists (select 1 from auth.users account where account.id = revoked.user_id);
  return null;
end;
$$;

revoke all on function private.office_revoke_departed_member_roles()
  from public, anon, authenticated, authenticator, service_role;

create trigger office_revoke_departed_member_roles
after delete or update of ws_id, user_id, type on public.workspace_members
for each row execute function private.office_revoke_departed_member_roles();

-- The creator's role is decided here from locked membership and parent-role
-- facts, so a removal that races a create either waits for it (and then ends
-- the new role) or is seen by it.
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
    select member.role into v_parent_role
    from private.office_item_members member
    join private.office_items parent on parent.id = member.item_id
    where member.item_id = p_parent_id
      and member.user_id = p_actor
      and parent.ws_id = p_ws_id
    for share of member;
  end if;

  -- The same rule as the Web Office API: the root needs a member who manages
  -- documents; a folder needs its editor or admin role, or such a member.
  v_manages := coalesce(v_parent_role = 'admin', false)
    or (v_member and coalesce(public.has_workspace_permission(p_ws_id, p_actor, 'manage_documents'), false));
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

-- Existing rows: the creator admin role of creators who are no longer members
-- of the item's workspace. A creator who still holds a role on an ancestor
-- folder may be an invited outsider who created the item there, so that row
-- is kept. Each pass removes the outermost rows; repeating until nothing
-- changes reaches items nested under folders the same creator made. The
-- function stays (callable by no client or service role) so the database test
-- can exercise it.
-- tuturuuu: no-grant (internal)
create function private.office_backfill_departed_creator_roles()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_removed integer;
  v_total integer := 0;
  v_pass integer := 0;
begin
  loop
    v_pass := v_pass + 1;
    with recursive ancestors (item_id, ancestor_id) as (
      select item.id, item.parent_id
      from private.office_items item
      where item.parent_id is not null
      union
      select ancestors.item_id, parent.parent_id
      from ancestors
      join private.office_items parent on parent.id = ancestors.ancestor_id
      where parent.parent_id is not null
    ),
    revoked as (
      delete from private.office_item_members member
      using private.office_items item
      where member.item_id = item.id
        and member.user_id = item.created_by
        and member.role = 'admin'
        and not exists (
          select 1
          from public.workspace_members membership
          where membership.ws_id = item.ws_id
            and membership.user_id = member.user_id
            and membership.type = 'MEMBER'
        )
        and not exists (
          select 1
          from public.workspaces workspace
          where workspace.id = item.ws_id
            and workspace.personal
            and workspace.creator_id = member.user_id
        )
        and not exists (
          select 1
          from ancestors
          join private.office_item_members ancestor_role
            on ancestor_role.item_id = ancestors.ancestor_id
          where ancestors.item_id = item.id
            and ancestor_role.user_id = member.user_id
        )
      returning member.item_id, member.user_id, member.role
    )
    insert into private.office_item_role_revocations (item_id, user_id, role, reason)
    select item_id, user_id, role, 'departed_creator_backfill'
    from revoked;
    get diagnostics v_removed = row_count;
    v_total := v_total + v_removed;
    exit when v_removed = 0 or v_pass > 17;
  end loop;
  return v_total;
end;
$$;

revoke all on function private.office_backfill_departed_creator_roles()
  from public, anon, authenticated, authenticator, service_role;

select private.office_backfill_departed_creator_roles() as departed_creator_roles_removed;

reset statement_timeout;
reset lock_timeout;
