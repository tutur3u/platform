begin;

alter table public.shortened_links
  add column title text check (char_length(title) between 1 and 200),
  add column protected boolean not null default false;

-- TRUNCATE skips row triggers and RLS, so request and service roles use DELETE.
revoke truncate on public.shortened_links from public, anon, authenticated, service_role;

create table private.platform_shortener_link_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  slug text not null,
  action text not null check (action in ('create', 'update', 'delete')),
  protected boolean not null,
  before_metadata jsonb,
  after_metadata jsonb,
  created_at timestamptz not null default clock_timestamp()
);

alter table private.platform_shortener_link_audit enable row level security;
revoke all on private.platform_shortener_link_audit from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.platform_shortener_link_json(link_row public.shortened_links)
returns jsonb language sql stable set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'id', link_row.id, 'slug', link_row.slug, 'link', link_row.link,
    'domain', link_row.domain, 'title', link_row.title, 'protected', link_row.protected,
    'created_at', link_row.created_at, 'expires_at', link_row.expires_at
  )
$$;
revoke all on function private.platform_shortener_link_json(public.shortened_links)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.platform_shortener_link_audit_metadata(link_row public.shortened_links)
returns jsonb language sql stable set search_path = pg_catalog, pg_temp
as $$
  select case when link_row.id is not null then jsonb_build_object(
    'id', link_row.id, 'protected', link_row.protected,
    'has_title', link_row.title is not null, 'expires_at', link_row.expires_at
  ) end
$$;
revoke all on function private.platform_shortener_link_audit_metadata(public.shortened_links)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (trigger)
create function private.guard_platform_shortener_protection()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp
as $$
declare
  v_link_id uuid;
begin
  if tg_op <> 'INSERT' and old.protected then
    v_link_id := old.id;
  elsif tg_op <> 'DELETE' and new.protected then
    v_link_id := new.id;
  end if;

  if v_link_id is not null and (
    current_user <> pg_get_userbyid((
      select proowner from pg_proc
      where oid = 'private.manage_platform_shortener_links(uuid,text,jsonb)'::regprocedure
    ))
    or current_setting('ttr.shortener_write_id', true) is distinct from v_link_id::text
  ) then
    raise exception 'Protected short link requires the platform Shortener manager'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.guard_platform_shortener_protection()
  from public, anon, authenticated, service_role;

create function private.manage_platform_shortener_links(
  p_actor_id uuid, p_action text, p_input jsonb
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_root constant uuid := '00000000-0000-0000-0000-000000000000';
  v_slug text := p_input ->> 'slug';
  v_id uuid := (p_input ->> 'id')::uuid;
  v_url text := p_input ->> 'url';
  v_title text := p_input ->> 'title';
  v_protected boolean := (p_input -> 'protected') = 'true'::jsonb;
  v_dry_run boolean := coalesce(p_input -> 'dryRun' = 'true'::jsonb, false);
  v_duration integer := (p_input ->> 'expiresInSeconds')::integer;
  v_expiry timestamptz := (p_input ->> 'expiresAt')::timestamptz;
  v_before public.shortened_links;
  v_after public.shortened_links;
  v_matches jsonb;
  v_change boolean := true;
begin
  -- Recheck current privilege and both suspension systems in the transaction
  -- that reads or modifies the link. The caller binds the actor to a session.
  if p_actor_id is null
    or p_actor_id::text is distinct from (
      nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-ttr-audit-actor-id'
    )
    or not private.accounts_human_allowed(p_actor_id)
    or not exists (
      select from public.workspace_members
      where ws_id = v_root and user_id = p_actor_id and type = 'MEMBER'
    )
    or public.is_user_suspended(p_actor_id)
  then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if p_action = 'list' then
    select jsonb_build_object(
      'links', coalesce(jsonb_agg(link order by id) filter (where ordinal <= 50), '[]'::jsonb),
      'nextCursor', case when count(*) > 50 then (array_agg(id order by id))[50] end
    ) into v_matches
    from (
      select l.id, private.platform_shortener_link_json(l) as link,
        row_number() over (order by l.id) as ordinal
      from public.shortened_links l
      where l.ws_id = v_root and l.meet_meeting_id is null
        and (v_id is null or l.id > v_id)
        and (
          p_input ->> 'search' is null
          or strpos(lower(l.slug), lower(p_input ->> 'search')) > 0
          or strpos(lower(l.title), lower(p_input ->> 'search')) > 0
        )
      order by l.id limit 51
    ) page;
    return v_matches;
  end if;

  if p_action not in ('get', 'stats', 'create', 'update', 'delete') or p_action is null then
    raise exception 'Invalid input' using errcode = '22023';
  end if;

  if p_action = 'delete' and (p_input -> 'yes') is distinct from 'true'::jsonb then
    raise exception 'Invalid input' using errcode = '22023';
  end if;

  if p_action = 'create' then
    v_after.id := gen_random_uuid();
    v_after.created_at := statement_timestamp();
    v_after.slug := v_slug;
    v_after.link := v_url;
    v_after.domain := p_input ->> 'domain';
    v_after.ws_id := v_root;
    v_after.creator_id := p_actor_id;
    v_after.title := v_title;
    v_after.protected := coalesce(v_protected, false);
    v_after.expires_at := coalesce(v_expiry, v_after.created_at + make_interval(secs => v_duration));

    if not v_dry_run then
      perform set_config('ttr.shortener_write_id', v_after.id::text, true);
      insert into public.shortened_links
        (id, created_at, slug, link, domain, ws_id, creator_id, title, protected, expires_at)
      values (v_after.id, v_after.created_at, v_slug, v_url, v_after.domain,
        v_root, p_actor_id, v_title, v_after.protected, v_after.expires_at)
      on conflict (slug) do nothing returning * into v_before;
      perform set_config('ttr.shortener_write_id', '', true);
    end if;

    if v_before.id is not null then
      v_after := v_before;
      v_before := null;
    else
      -- The slug namespace is global. Collisions outside this manager return
      -- a conflict without disclosing the other link.
      select * into v_before from public.shortened_links where slug = v_slug;
      if found then
        if v_before.ws_id <> v_root or v_before.meet_meeting_id is not null
          or v_before.password_hash is not null or v_before.link is distinct from v_url
          or v_before.title is distinct from v_title
          or v_before.protected is distinct from v_after.protected
          or v_before.expires_at is distinct from
            coalesce(v_expiry, v_before.created_at + make_interval(secs => v_duration))
        then
          raise exception 'Slug already taken' using errcode = '23505';
        end if;
        v_after := v_before;
        v_change := false;
      elsif not v_dry_run then
        -- A competing row was deleted after the unique conflict.
        raise exception 'Concurrent change' using errcode = '40001';
      else
        v_after.id := null;
        v_after.created_at := null;
      end if;
    end if;
  else
    if p_action in ('update', 'delete') and not v_dry_run then
      select * into v_before from public.shortened_links
        where ws_id = v_root and meet_meeting_id is null
          and (slug = v_slug or id = v_id)
        for update;
    else
      select * into v_before from public.shortened_links
        where ws_id = v_root and meet_meeting_id is null
          and (slug = v_slug or id = v_id);
    end if;

    if v_before.id is null then
      raise exception 'Link not found' using errcode = 'P0002';
    end if;
    if p_action = 'get' then
      return private.platform_shortener_link_json(v_before);
    end if;
    if p_action = 'stats' then
      return (
        select jsonb_build_object('slug', v_before.slug, 'total_clicks', count(*),
          'first_click_at', min(clicked_at), 'last_click_at', max(clicked_at))
        from public.link_analytics where link_id = v_before.id
      );
    end if;
    if v_before.protected and (p_input -> 'forceProtected') is distinct from 'true'::jsonb then
      raise exception 'Protected short link requires explicit override' using errcode = '55000';
    end if;

    if p_action = 'update' then
      v_after := v_before;
      v_after.link := coalesce(v_url, v_before.link);
      v_after.domain := coalesce(p_input ->> 'domain', v_before.domain);
      v_after.title := coalesce(v_title, v_before.title);
      v_after.protected := coalesce(v_protected, v_before.protected);
    end if;
    if not v_dry_run then
      perform set_config('ttr.shortener_write_id', v_before.id::text, true);
      if p_action = 'delete' then
        delete from public.shortened_links where id = v_before.id;
      else
        update public.shortened_links set link = v_after.link, domain = v_after.domain,
          title = v_after.title, protected = v_after.protected
        where id = v_before.id returning * into v_after;
      end if;
      perform set_config('ttr.shortener_write_id', '', true);
    end if;
  end if;

  if not v_dry_run and v_change then
    insert into private.platform_shortener_link_audit
      (actor_id, slug, action, protected, before_metadata, after_metadata)
    values (
      p_actor_id, coalesce(v_after.slug, v_before.slug), p_action,
      coalesce(v_after.protected, v_before.protected),
      private.platform_shortener_link_audit_metadata(v_before)
        || jsonb_build_object('target_changed', v_before.link is distinct from v_after.link,
          'title_changed', v_before.title is distinct from v_after.title),
      private.platform_shortener_link_audit_metadata(v_after)
    );
  end if;

  if v_dry_run then
    return jsonb_build_object('dryRun', true, 'action', p_action, 'wouldChange', v_change,
      'before', case when v_before.id is not null then private.platform_shortener_link_json(v_before) end,
      'after', case when v_after.slug is not null then private.platform_shortener_link_json(v_after) end);
  end if;
  if p_action = 'delete' then
    return jsonb_build_object('deleted', true, 'slug', v_before.slug);
  end if;
  if p_action = 'create' then
    return jsonb_build_object('created', v_change, 'link', private.platform_shortener_link_json(v_after));
  end if;
  return private.platform_shortener_link_json(v_after);
end;
$$;

revoke all on function private.manage_platform_shortener_links(uuid, text, jsonb)
  from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant) service role only; rechecks the bound actor's current platform and root permissions
grant execute on function private.manage_platform_shortener_links(uuid, text, jsonb)
  to service_role;

create trigger guard_platform_shortener_protection
  before insert or update or delete on public.shortened_links
  for each row execute function private.guard_platform_shortener_protection();
alter table public.shortened_links enable always trigger guard_platform_shortener_protection;

commit;
