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
      update private.wiki_pages p set
        position = coalesce(p_position, p.position),
        excerpt = p_excerpt,
        search_title = p_search_title,
        search_body = p_search_body
      where p.id = v_page.id
        and (p.position, p.excerpt, p.search_title, p.search_body)
          is distinct from (coalesce(p_position, p.position), p_excerpt, p_search_title, p_search_body);
      status := 'unchanged';
    else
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
  end if;

  -- Reconcile the link set without rewriting links that still exist.
  with desired_links as (
    select distinct link ->> 'space' as target_space_slug, link ->> 'path' as target_path
    from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) as link
    where link ->> 'space' ~ '^[a-z0-9][a-z0-9-]{1,62}$'
      and char_length(link ->> 'path') between 1 and 807
  ), removed as (
    delete from private.wiki_page_links l
    where l.page_id = v_page.id and not exists (
      select 1 from desired_links d
      where d.target_space_slug = l.target_space_slug and d.target_path = l.target_path
    )
  )
  insert into private.wiki_page_links (page_id, target_space_slug, target_path)
  select v_page.id, d.target_space_slug, d.target_path
  from desired_links d
  on conflict do nothing;

  if status <> 'unchanged' then
    update private.wiki_spaces s set updated_at = now() where s.id = p_space_id;
  end if;
  page_id := v_page.id;
  revision := v_page.revision;
  return next;
end;
$$;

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

  -- A hard-deleted ancestor can leave a destination inside the prefix being rewritten.
  if v_old like p_to_path || '/%' then
    return query select 'path_taken'::text, v_old;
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

  -- The source and destination prefixes are disjoint and no target path
  -- is already occupied, so one statement is safe.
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
