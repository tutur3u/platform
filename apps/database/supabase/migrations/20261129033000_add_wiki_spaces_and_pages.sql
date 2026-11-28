-- Tuturuuu Wiki: spaces, Markdown-source pages, revisions, backlinks,
-- redirects, stars and comments.
--
-- Every table lives in the private schema with RLS enabled and no policies,
-- and all privileges are revoked from anon/authenticated. Only service_role
-- (used by apps/web API routes and server pages after their membership,
-- permission and space-visibility checks) can read or write.

create table private.wiki_spaces (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  title text not null check (char_length(title) <= 256 and char_length(btrim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 2000),
  icon text check (icon is null or icon ~ '^[a-z0-9-]{0,64}$'),
  visibility text not null default 'workspace'
    check (visibility in ('workspace', 'restricted', 'authenticated', 'public')),
  share_token text unique
    check (share_token is null or share_token ~ '^[A-Za-z0-9_-]{32,64}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (ws_id, slug)
);

create table private.wiki_space_members (
  space_id uuid not null references private.wiki_spaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('viewer', 'editor', 'admin')),
  added_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (space_id, user_id)
);
create index wiki_space_members_user_idx on private.wiki_space_members (user_id);

create table private.wiki_pages (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references private.wiki_spaces (id) on delete cascade,
  path text not null check (
    char_length(path) <= 807
    and path ~ '^[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,7}$'
  ),
  title text not null check (char_length(title) <= 256 and char_length(btrim(title)) between 1 and 200),
  icon text check (icon is null or icon ~ '^[a-z0-9-]{0,64}$'),
  body_md text not null default '' check (octet_length(body_md) <= 1000000),
  excerpt text not null default '' check (char_length(excerpt) <= 400),
  position integer not null default 0,
  revision integer not null default 1 check (revision > 0),
  search_title text not null default '' check (char_length(search_title) <= 400),
  search_body text not null default '' check (char_length(search_body) <= 200000),
  fts tsvector generated always as (
    setweight(to_tsvector('simple'::regconfig, search_title), 'A')
    || setweight(to_tsvector('simple'::regconfig, search_body), 'B')
  ) stored,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (space_id, path)
);
create index wiki_pages_fts_idx on private.wiki_pages using gin (fts);
create index wiki_pages_space_updated_idx
  on private.wiki_pages (space_id, updated_at desc)
  where archived_at is null;

create table private.wiki_page_revisions (
  page_id uuid not null references private.wiki_pages (id) on delete cascade,
  revision integer not null check (revision > 0),
  path text not null,
  title text not null,
  body_md text not null,
  message text check (message is null or char_length(message) <= 500),
  agent_label text check (agent_label is null or char_length(agent_label) <= 100),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (page_id, revision)
);

-- Outgoing [[wikilinks]] by target space slug + path, so links to pages
-- that do not exist yet still produce backlinks once the page is created.
create table private.wiki_page_links (
  page_id uuid not null references private.wiki_pages (id) on delete cascade,
  target_space_slug text not null check (target_space_slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  target_path text not null check (char_length(target_path) <= 807),
  primary key (page_id, target_space_slug, target_path)
);
create index wiki_page_links_target_idx
  on private.wiki_page_links (target_space_slug, target_path);

-- Old paths keep resolving after a move.
create table private.wiki_page_redirects (
  space_id uuid not null references private.wiki_spaces (id) on delete cascade,
  from_path text not null check (char_length(from_path) <= 807),
  page_id uuid not null references private.wiki_pages (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (space_id, from_path)
);

create table private.wiki_page_stars (
  user_id uuid not null references auth.users (id) on delete cascade,
  page_id uuid not null references private.wiki_pages (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, page_id)
);

create table private.wiki_page_comments (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references private.wiki_pages (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  body_md text not null check (char_length(body_md) <= 12000 and char_length(btrim(body_md)) between 1 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index wiki_page_comments_page_idx
  on private.wiki_page_comments (page_id, created_at);

alter table private.wiki_spaces enable row level security;
revoke all on private.wiki_spaces from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_spaces to service_role;
alter table private.wiki_space_members enable row level security;
revoke all on private.wiki_space_members from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_space_members to service_role;
alter table private.wiki_pages enable row level security;
revoke all on private.wiki_pages from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_pages to service_role;
alter table private.wiki_page_revisions enable row level security;
revoke all on private.wiki_page_revisions from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_page_revisions to service_role;
alter table private.wiki_page_links enable row level security;
revoke all on private.wiki_page_links from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_page_links to service_role;
alter table private.wiki_page_redirects enable row level security;
revoke all on private.wiki_page_redirects from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_page_redirects to service_role;
alter table private.wiki_page_stars enable row level security;
revoke all on private.wiki_page_stars from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_page_stars to service_role;
alter table private.wiki_page_comments enable row level security;
revoke all on private.wiki_page_comments from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.wiki_page_comments to service_role;

-- Atomic create-or-update by path. Returns status:
--   created | updated | unchanged | conflict | parent_missing
-- A null p_base_revision makes the call idempotent (`ttr wiki put`).
create or replace function private.wiki_put_page(
  p_space_id uuid,
  p_path text,
  p_title text,
  p_body_md text,
  p_excerpt text,
  p_search_title text,
  p_search_body text,
  p_icon text,
  p_position integer,
  p_base_revision integer,
  p_message text,
  p_agent_label text,
  p_actor uuid,
  p_links jsonb,
  -- true: only create (placeholder parents). An existing live row returns
  -- 'unchanged' untouched; an existing archived row returns 'parent_missing'.
  p_create_only boolean default false
)
returns table (status text, page_id uuid, revision integer)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_page private.wiki_pages%rowtype;
  v_parent text;
begin
  -- Moves hold the space lock exclusively; puts share it and serialize per path.
  perform pg_advisory_xact_lock_shared(hashtextextended('wiki-space:' || p_space_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('wiki-path:' || p_space_id::text || ':' || p_path, 0));
  select * into v_page
  from private.wiki_pages p
  where p.space_id = p_space_id and p.path = p_path
  for update;

  if not found then
    if p_base_revision is not null then
      return query select 'conflict'::text, null::uuid, null::integer;
      return;
    end if;
    v_parent := nullif(regexp_replace(p_path, '/?[^/]+$', ''), '');
    if v_parent is not null and not exists (
      select 1 from private.wiki_pages p
      where p.space_id = p_space_id and p.path = v_parent and p.archived_at is null
    ) then
      return query select 'parent_missing'::text, null::uuid, null::integer;
      return;
    end if;
    insert into private.wiki_pages (
      space_id, path, title, icon, body_md, excerpt, position,
      search_title, search_body, created_by, updated_by
    ) values (
      p_space_id, p_path, p_title, p_icon, p_body_md, p_excerpt,
      coalesce(p_position, 0), p_search_title, p_search_body, p_actor, p_actor
    )
    returning * into v_page;
    insert into private.wiki_page_revisions (
      page_id, revision, path, title, body_md, message, agent_label, created_by
    ) values (
      v_page.id, 1, p_path, p_title, p_body_md, p_message, p_agent_label, p_actor
    );
    -- A page created where a redirect pointed takes that path back.
    delete from private.wiki_page_redirects r
    where r.space_id = p_space_id and r.from_path = p_path;
    status := 'created';
  elsif p_create_only then
    return query select
      (case when v_page.archived_at is null then 'unchanged' else 'parent_missing' end)::text,
      v_page.id, v_page.revision;
    return;
  else
    -- Restoring an archived page needs a live parent, as creating one does.
    if v_page.archived_at is not null then
      v_parent := nullif(regexp_replace(p_path, '/?[^/]+$', ''), '');
      if v_parent is not null and not exists (
        select 1 from private.wiki_pages p
        where p.space_id = p_space_id and p.path = v_parent and p.archived_at is null
      ) then
        return query select 'parent_missing'::text, v_page.id, v_page.revision;
        return;
      end if;
    end if;
    if p_base_revision is not null and p_base_revision <> v_page.revision then
      return query select 'conflict'::text, v_page.id, v_page.revision;
      return;
    end if;
    if v_page.title = p_title
      and v_page.body_md = p_body_md
      and v_page.icon is not distinct from p_icon
      and v_page.archived_at is null then
      if p_position is not null and p_position <> v_page.position then
        update private.wiki_pages p set position = p_position
        where p.id = v_page.id;
      end if;
      return query select 'unchanged'::text, v_page.id, v_page.revision;
      return;
    end if;
    update private.wiki_pages p set
      title = p_title,
      icon = p_icon,
      body_md = p_body_md,
      excerpt = p_excerpt,
      position = coalesce(p_position, p.position),
      search_title = p_search_title,
      search_body = p_search_body,
      revision = p.revision + 1,
      updated_by = p_actor,
      updated_at = now(),
      archived_at = null
    where p.id = v_page.id
    returning * into v_page;
    insert into private.wiki_page_revisions (
      page_id, revision, path, title, body_md, message, agent_label, created_by
    ) values (
      v_page.id, v_page.revision, p_path, p_title, p_body_md, p_message,
      p_agent_label, p_actor
    );
    status := 'updated';
  end if;

  delete from private.wiki_page_links l where l.page_id = v_page.id;
  insert into private.wiki_page_links (page_id, target_space_slug, target_path)
  select distinct v_page.id, link ->> 'space', link ->> 'path'
  from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) as link
  where link ->> 'space' ~ '^[a-z0-9][a-z0-9-]{1,62}$'
    and char_length(link ->> 'path') between 1 and 807
  on conflict do nothing;

  update private.wiki_spaces s set updated_at = now() where s.id = p_space_id;
  page_id := v_page.id;
  revision := v_page.revision;
  return next;
end;
$$;

-- Moves a live page and its whole subtree (archived descendants included, so
-- they restore in place) to a new path inside the same space, leaving
-- redirects for every live moved path and a revision for every live page.
-- Returns status: moved | conflict | not_found | path_taken | parent_missing | invalid
create or replace function private.wiki_move_page(
  p_space_id uuid,
  p_page_id uuid,
  p_to_path text,
  p_base_revision integer,
  p_actor uuid
)
returns table (status text, path text)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_page private.wiki_pages%rowtype;
  v_old text;
  v_parent text;
begin
  perform pg_advisory_xact_lock(hashtextextended('wiki-space:' || p_space_id::text, 0));

  select * into v_page from private.wiki_pages p
  where p.id = p_page_id and p.space_id = p_space_id and p.archived_at is null
  for update;
  if not found then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  v_old := v_page.path;
  if p_base_revision is null or v_page.revision <> p_base_revision then
    return query select 'conflict'::text, v_old;
    return;
  end if;
  if p_to_path is null
    or p_to_path = v_old
    or p_to_path like v_old || '/%'
    or char_length(p_to_path) > 807
    or p_to_path !~ '^[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,7}$' then
    return query select 'invalid'::text, v_old;
    return;
  end if;

  -- Subtree: rows at v_old or below it (archived ones too). Paths contain
  -- only [a-z0-9/-], so LIKE needs no escaping.
  if exists (
    select 1 from private.wiki_pages p
    where p.space_id = p_space_id
      and (p.path = v_old or p.path like v_old || '/%')
      and (
        array_length(string_to_array(
          p_to_path || substr(p.path, char_length(v_old) + 1), '/'), 1) > 8
        or char_length(p_to_path || substr(p.path, char_length(v_old) + 1)) > 807
      )
  ) then
    return query select 'invalid'::text, v_old;
    return;
  end if;
  if exists (
    select 1
    from private.wiki_pages p
    join private.wiki_pages t
      on t.space_id = p.space_id
      and t.path = p_to_path || substr(p.path, char_length(v_old) + 1)
    where p.space_id = p_space_id
      and (p.path = v_old or p.path like v_old || '/%')
      and not (t.path = v_old or t.path like v_old || '/%')
  ) then
    return query select 'path_taken'::text, v_old;
    return;
  end if;
  v_parent := nullif(regexp_replace(p_to_path, '/?[^/]+$', ''), '');
  if v_parent is not null and not exists (
    select 1 from private.wiki_pages p
    where p.space_id = p_space_id and p.path = v_parent and p.archived_at is null
  ) then
    return query select 'parent_missing'::text, v_old;
    return;
  end if;

  insert into private.wiki_page_redirects (space_id, from_path, page_id)
  select p.space_id, p.path, p.id from private.wiki_pages p
  where p.space_id = p_space_id
    and p.archived_at is null
    and (p.path = v_old or p.path like v_old || '/%')
  on conflict (space_id, from_path) do update
    set page_id = excluded.page_id, created_at = now();

  -- New paths never equal old subtree paths (the target is neither inside
  -- the subtree nor a live/archived row outside it), so one statement is safe.
  update private.wiki_pages p
  set path = p_to_path || substr(p.path, char_length(v_old) + 1),
    revision = case when p.archived_at is null then p.revision + 1 else p.revision end,
    updated_at = now(),
    updated_by = p_actor
  where p.space_id = p_space_id
    and (p.path = v_old or p.path like v_old || '/%');

  insert into private.wiki_page_revisions (
    page_id, revision, path, title, body_md, message, created_by
  )
  select p.id, p.revision, p.path, p.title, p.body_md,
    left('Moved from ' || v_old || substr(p.path, char_length(p_to_path) + 1), 500),
    p_actor
  from private.wiki_pages p
  where p.space_id = p_space_id
    and p.archived_at is null
    and (p.path = p_to_path or p.path like p_to_path || '/%');

  -- Redirects that now point at a live path would shadow real pages.
  delete from private.wiki_page_redirects r
  where r.space_id = p_space_id
    and exists (
      select 1 from private.wiki_pages p
      where p.space_id = r.space_id and p.path = r.from_path
    );

  return query select 'moved'::text, p_to_path;
end;
$$;

revoke all on function private.wiki_put_page(
  uuid, text, text, text, text, text, text, text, integer, integer, text, text,
  uuid, jsonb, boolean
) from public, anon, authenticated, authenticator;
grant execute on function private.wiki_put_page(
  uuid, text, text, text, text, text, text, text, integer, integer, text, text,
  uuid, jsonb, boolean
) to service_role;
revoke all on function private.wiki_move_page(uuid, uuid, text, integer, uuid)
  from public, anon, authenticated, authenticator;
grant execute on function private.wiki_move_page(uuid, uuid, text, integer, uuid)
  to service_role;

-- Wiki ships behind ENABLE_WIKI; turn it on for the root (staff) workspace
-- through the Vault-aware config writer. The second statement only inserts a
-- plain row if the writer declined the name (not a config-tier secret).
select c.status
from public.workspaces w
cross join lateral public.put_workspace_secret_config(w.id, 'ENABLE_WIKI', 'true') c
where w.id = '00000000-0000-0000-0000-000000000000'
  and not exists (
    select 1 from public.workspace_secrets s
    where s.ws_id = w.id and s.name = 'ENABLE_WIKI'
  );

insert into public.workspace_secrets (ws_id, name, value)
select w.id, 'ENABLE_WIKI', 'true'
from public.workspaces w
where w.id = '00000000-0000-0000-0000-000000000000'
  and not exists (
    select 1 from public.workspace_secrets s
    where s.ws_id = w.id and s.name = 'ENABLE_WIKI'
  );
