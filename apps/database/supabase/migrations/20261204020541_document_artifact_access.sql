set lock_timeout = '5s';
set statement_timeout = '30s';

create table private.document_access_grants (
  document_id uuid not null references public.workspace_documents(id) on delete cascade,
  account_id uuid not null references public.users(id) on update cascade on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  meeting_id uuid,
  interacted_at timestamptz,
  is_direct boolean not null default false,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (document_id, account_id)
);

create table private.document_access_settings (
  document_id uuid primary key references public.workspace_documents(id) on delete cascade,
  owner_id uuid references public.users(id) on update cascade on delete set null,
  link_hash bytea check (octet_length(link_hash) = 32)
);

alter table private.document_access_grants enable row level security;
alter table private.document_access_settings enable row level security;
revoke all on private.document_access_grants, private.document_access_settings
  from public, anon, authenticated;

create function private.document_access_owner(p_document_id uuid)
returns uuid
language sql stable
set search_path = ''
as $$
  select case
    when workspace.personal then workspace.creator_id
    when exists (
      select 1 from public.workspace_members member
      where member.ws_id = doc.ws_id
        and member.user_id = author.account_id
        and member.type = 'MEMBER'
    ) then author.account_id
  end
  from public.workspace_documents doc
  join public.workspaces workspace on workspace.id = doc.ws_id
  left join private.document_access_settings settings on settings.document_id = doc.id
  left join private.meeting_documents backing on backing.document_id = doc.id
  left join public.workspace_meetings meeting on meeting.id = backing.meeting_id
  cross join lateral (
    select coalesce(meeting.creator_id, doc.owner_id, settings.owner_id) as account_id
  ) author
  where doc.id = p_document_id
$$;

-- Inputs are fixed-length SHA-256 digests. Compare all 32 bytes without
-- short-circuiting on a mismatch.
create function private.document_link_hash_matches(p_stored bytea, p_candidate bytea)
returns boolean
language plpgsql immutable strict
set search_path = ''
as $$
declare
  v_difference integer := 0;
begin
  for i in 0..31 loop
    v_difference := v_difference | (get_byte(p_stored, i) # get_byte(p_candidate, i));
  end loop;
  return v_difference = 0;
end;
$$;

create function private.read_document_artifact_role(
  p_document_id uuid, p_account_id uuid, p_link_token text default null
)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object('role',
    case
      when p_account_id is null then null
      when private.document_access_owner(p_document_id) = p_account_id then 'owner'
      when grant_row.revoked_at is not null then null
      when grant_row.role is not null then grant_row.role
      when p_link_token ~ '^[A-Za-z0-9_-]{43}$' and
        private.document_link_hash_matches(link.link_hash, extensions.digest(p_link_token, 'sha256'))
        then 'viewer'
      else null
    end,
    'revoked', coalesce(grant_row.revoked_at is not null
      and private.document_access_owner(p_document_id) is distinct from p_account_id, false)
  )
  from (values (p_document_id)) as input(document_id)
  left join private.document_access_grants grant_row
    on grant_row.document_id = input.document_id and grant_row.account_id = p_account_id
  left join private.document_access_settings link on link.document_id = input.document_id
$$;

create function private.read_shared_document(
  p_document_id uuid, p_account_id uuid, p_link_token text default null,
  p_workspace_id uuid default null
)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object('data', jsonb_build_object(
    'id', doc.id, 'name', doc.name, 'content', doc.content, 'updated_at', doc.updated_at,
    'created_at', doc.created_at, 'is_public', doc.is_public
  ), 'role', access.role, 'realtime', false, 'meetingChannel',
    exists (select 1 from private.meeting_documents where document_id = doc.id))
  from public.workspace_documents doc
  cross join lateral (
    select private.read_document_artifact_role(p_document_id, p_account_id, p_link_token)->>'role' role
  ) access
  where doc.id = p_document_id and access.role is not null
    and (p_workspace_id is null or doc.ws_id = p_workspace_id)
$$;

create function private.read_shared_meeting_document_channel(
  p_document_id uuid, p_account_id uuid, p_link_token text default null
)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'meetingId', backing.meeting_id, 'workspaceId', meeting.ws_id,
    'ownerId', meeting.creator_id, 'version', backing.revision,
    'role', access.role, 'displayName', actor.display_name
  )
  from private.meeting_documents backing
  join public.workspace_meetings meeting on meeting.id = backing.meeting_id
  join public.users actor on actor.id = p_account_id
  cross join lateral (
    select private.read_document_artifact_role(p_document_id, p_account_id, p_link_token)->>'role' role
  ) access
  where backing.document_id = p_document_id and access.role is not null
$$;

-- Only the authenticated Meet server may attest to admission and a document
-- open. Match the canonical backing, not a raw tab or caller-supplied document.
create function private.record_meeting_document_interaction(
  p_meeting_id uuid, p_document_id uuid, p_account_id uuid, p_role text
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if p_role not in ('editor', 'viewer') or p_role is null then
    raise exception 'Invalid document role' using errcode = '22023';
  end if;

  perform 1
  from public.workspace_documents doc
  join private.meeting_documents backing on backing.document_id = doc.id
  where doc.id = p_document_id and backing.meeting_id = p_meeting_id
  for update of doc;
  if not found then
    raise exception 'Meeting document not found' using errcode = 'P0002';
  end if;

  if private.document_access_owner(p_document_id) = p_account_id then
    return false;
  end if;

  insert into private.document_access_settings (document_id, owner_id)
  values (p_document_id, private.document_access_owner(p_document_id))
  on conflict (document_id) do nothing;

  insert into private.document_access_grants as grants (
    document_id, account_id, role, meeting_id, interacted_at
  )
  values (p_document_id, p_account_id, p_role, p_meeting_id, now())
  on conflict (document_id, account_id) do update set
    meeting_id = excluded.meeting_id,
    interacted_at = coalesce(grants.interacted_at, excluded.interacted_at),
    role = case when grants.is_direct then grants.role else excluded.role end
  where grants.revoked_at is null
    and (grants.meeting_id is null or grants.meeting_id = excluded.meeting_id)
    and (grants.interacted_at is null or
      (not grants.is_direct and grants.role is distinct from excluded.role));
  return found;
end;
$$;

-- Document row locking orders this issuance decision against owner grant and
-- revoke operations. Resolve the role and preserve the interaction together.
create function private.authorize_meeting_document_join(
  p_meeting_id uuid, p_document_id uuid, p_account_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_grant jsonb;
  v_role text;
begin
  perform 1
  from public.workspace_documents doc
  join private.meeting_documents backing on backing.document_id = doc.id
  where doc.id = p_document_id and backing.meeting_id = p_meeting_id
  for update of doc;
  if not found then
    raise exception 'Meeting document not found' using errcode = 'P0002';
  end if;

  v_grant := private.read_document_artifact_role(p_document_id, p_account_id);
  if (v_grant->>'revoked')::boolean then
    return jsonb_build_object('state', 'revoked');
  end if;

  v_role := coalesce(v_grant->>'role', 'viewer');
  if v_role <> 'owner' then
    perform private.record_meeting_document_interaction(
      p_meeting_id, p_document_id, p_account_id, v_role
    );
  end if;

  return jsonb_build_object('state', 'authorized', 'role', v_role);
end;
$$;

create function private.manage_document_artifact_access(
  p_document_id uuid,
  p_actor_id uuid,
  p_action text,
  p_email text default null,
  p_role text default null,
  p_account_id uuid default null,
  p_link_enabled boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_owner uuid;
  v_target uuid;
  v_targets uuid[];
  v_email text;
  v_link_token text;
begin
  perform 1 from public.workspace_documents where id = p_document_id for update;
  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;

  v_owner := private.document_access_owner(p_document_id);
  if v_owner is null or v_owner is distinct from p_actor_id then
    raise exception 'Only the document owner can manage access' using errcode = '42501';
  end if;

  case p_action
    when 'list' then null;
    when 'grant' then
      if p_role not in ('editor', 'viewer') or p_role is null then
        raise exception 'Invalid document role' using errcode = '22023';
      end if;
      v_email := lower(btrim(p_email));
      select array(
        select u.id from auth.users u
        join public.users profile on profile.id = u.id
        where lower(u.email) = v_email and u.email_confirmed_at is not null
          and (u.banned_until is null or u.banned_until <= now())
        limit 2
      ) into v_targets;
      if cardinality(v_targets) <> 1 then
        raise exception 'Recipient account not found' using errcode = 'P0002';
      end if;
      v_target := v_targets[1];
      if v_target = v_owner then
        raise exception 'The owner role is immutable' using errcode = '22023';
      end if;
      insert into private.document_access_settings (document_id, owner_id)
      values (p_document_id, v_owner)
      on conflict (document_id) do nothing;

      insert into private.document_access_grants (document_id, account_id, role, is_direct)
      values (p_document_id, v_target, p_role, true)
      on conflict (document_id, account_id) do update
        set role = excluded.role, is_direct = true, granted_at = now(), revoked_at = null;
    when 'revoke' then
      if p_account_id is not distinct from v_owner or p_account_id is null then
        raise exception 'Invalid recipient' using errcode = '22023';
      end if;
      update private.document_access_grants set revoked_at = now()
        where document_id = p_document_id and account_id = p_account_id and revoked_at is null;
    when 'link' then
      if p_link_enabled is true then
        v_link_token := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
        insert into private.document_access_settings (document_id, owner_id, link_hash)
        values (p_document_id, v_owner, extensions.digest(v_link_token, 'sha256'))
        on conflict (document_id) do update set link_hash = excluded.link_hash;
      elsif p_link_enabled is false then
        update private.document_access_settings set link_hash = null
          where document_id = p_document_id;
      else
        raise exception 'Invalid link setting' using errcode = '22023';
      end if;
    else
      raise exception 'Invalid document access action' using errcode = '22023';
  end case;

  return jsonb_build_object(
    'ownerId', v_owner,
    'linkToken', v_link_token,
    'linkEnabled', coalesce((select link_hash is not null from private.document_access_settings
      where document_id = p_document_id), false),
    'grants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'accountId', access.account_id,
        'role', access.role,
        'meetingId', access.meeting_id,
        'grantedAt', coalesce(access.interacted_at, access.granted_at)
      ) order by access.granted_at, access.account_id)
      from private.document_access_grants access
      where access.document_id = p_document_id and access.revoked_at is null
    ), '[]'::jsonb)
  );
end;
$$;

-- The row lock serializes editor writes with revocation. Limit the editor to
-- content and keep parent, visibility, title and owner in owner/workspace APIs.
create function private.write_shared_document_content(
  p_document_id uuid, p_actor_id uuid, p_content jsonb, p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_updated_at timestamptz;
  v_role text;
begin
  perform 1 from public.workspace_documents where id = p_document_id for update;
  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  v_role := private.read_document_artifact_role(p_document_id, p_actor_id)->>'role';
  if v_role is distinct from 'editor' and v_role is distinct from 'owner' then
    raise exception 'Editor access required' using errcode = '42501';
  end if;
  if exists (select 1 from private.meeting_documents where document_id = p_document_id) then
    raise exception 'The meeting channel owns document content' using errcode = '40001';
  end if;
  if p_expected_updated_at is null or jsonb_typeof(p_content) is distinct from 'object'
    or p_content->>'type' is distinct from 'doc' then
    raise exception 'Invalid document content' using errcode = '22023';
  end if;

  update public.workspace_documents set content = p_content
  where id = p_document_id and updated_at = p_expected_updated_at
  returning updated_at into v_updated_at;
  if not found then
    raise exception 'Document changed' using errcode = '40001';
  end if;

  return jsonb_build_object('updatedAt', v_updated_at);
end;
$$;

revoke all on function private.document_access_owner(uuid),
  private.document_link_hash_matches(bytea, bytea),
  private.read_document_artifact_role(uuid, uuid, text),
  private.read_shared_document(uuid, uuid, text, uuid),
  private.read_shared_meeting_document_channel(uuid, uuid, text),
  private.record_meeting_document_interaction(uuid, uuid, uuid, text),
  private.authorize_meeting_document_join(uuid, uuid, uuid),
  private.manage_document_artifact_access(uuid, uuid, text, text, text, uuid, boolean),
  private.write_shared_document_content(uuid, uuid, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function private.document_access_owner(uuid),
  private.document_link_hash_matches(bytea, bytea),
  private.read_document_artifact_role(uuid, uuid, text),
  private.read_shared_document(uuid, uuid, text, uuid),
  private.read_shared_meeting_document_channel(uuid, uuid, text),
  private.record_meeting_document_interaction(uuid, uuid, uuid, text),
  private.authorize_meeting_document_join(uuid, uuid, uuid),
  private.manage_document_artifact_access(uuid, uuid, text, text, text, uuid, boolean),
  private.write_shared_document_content(uuid, uuid, jsonb, timestamptz)
  to service_role;
grant select, insert, update, delete on private.document_access_grants, private.document_access_settings
  to service_role;

reset statement_timeout;
reset lock_timeout;
